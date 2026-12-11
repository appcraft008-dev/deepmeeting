"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n";
import { signinDestination } from "@/lib/signinDestination";
import { PageFrame, StatusPanel } from "../PageFrame";

const labels = {
  en: {
    title: "Sign in",
    description: "Open My Meetings to find your recordings, transcripts, and minutes.",
    email: "Email address",
    send: "Send sign-in code",
    sending: "Sending…",
    code: "6-digit code",
    sent: (email: string) => `Enter the code we sent to ${email}. It expires in 10 minutes.`,
    verify: "Sign in",
    verifying: "Signing in…",
    change: "Change email",
    resend: "Resend code",
    google: "Continue with Google",
    googleError: "Google sign-in failed. Try again or use your email address.",
    invalidEmail: "Enter a valid email address.",
    invalidCode: "This code is incorrect, expired, or used. Check the code or request another one.",
    limit: "Too many code requests. Wait before requesting another one.",
    unavailable: "Email sign-in is unavailable right now. Try again shortly.",
  },
  zh: {
    title: "登录",
    description: "在「我的会议」中查看录音、转写和会议纪要。",
    email: "电子邮箱",
    send: "发送登录验证码",
    sending: "正在发送…",
    code: "6 位验证码",
    sent: (email: string) => `请输入发送至 ${email} 的验证码，10 分钟内有效。`,
    verify: "登录",
    verifying: "正在登录…",
    change: "更换邮箱",
    resend: "重新发送",
    google: "使用 Google 账号继续",
    googleError: "Google 登录失败，请重试或使用邮箱登录。",
    invalidEmail: "请输入有效的邮箱地址。",
    invalidCode: "验证码错误、已过期或已使用。请检查验证码或重新发送。",
    limit: "验证码请求过多，请稍后再试。",
    unavailable: "邮箱登录暂时无法使用，请稍后重试。",
  },
};

function SignInInner({ googleEnabled }: { googleEnabled: boolean }) {
  const { lang } = useI18n();
  const copy = labels[lang];
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState("");
  const sp = useSearchParams();
  const destination = signinDestination(sp.get("callbackUrl"));
  const message = error === "invalid_email" ? copy.invalidEmail
    : error === "invalid_code" ? copy.invalidCode
    : error === "rate_limited" ? copy.limit
    : error ? copy.unavailable
    : sp.has("error") ? copy.googleError : null;

  async function sendCode() {
    setPending("send");
    setError("");
    try {
      const response = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, lang }),
      });
      const result = await response.json() as { challenge?: string; error?: string };
      if (response.ok && result.challenge) {
        setChallenge(result.challenge);
        setCode("");
      } else {
        setError(result.error || "unavailable");
      }
    } catch {
      setError("unavailable");
    } finally {
      setPending(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return sendCode();

    setPending("verify");
    setError("");
    try {
      const response = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, challenge, code }),
      });
      if (response.ok) {
        window.location.assign(destination);
        return;
      }
      const result = await response.json() as { error?: string };
      setError(result.error || "unavailable");
    } catch {
      setError("unavailable");
    }
    setPending(null);
  }

  return (
    <StatusPanel title={copy.title}>
      <p role={challenge ? "status" : undefined}>{challenge ? copy.sent(email.trim()) : copy.description}</p>

      <form className="mt-6 grid gap-3" onSubmit={submit}>
        {message ? <div role="alert" className="dm-alert text-sm" data-tone="error">{message}</div> : null}
        {challenge ? (
          <label className="grid gap-2 text-sm font-medium">
            {copy.code}
            <input
              key={challenge}
              className="dm-field font-mono tracking-widest"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            />
          </label>
        ) : (
          <label className="grid gap-2 text-sm font-medium">
            {copy.email}
            <input
              className="dm-field"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        )}
        <button className="dm-primary w-full" type="submit" disabled={!!pending || (challenge ? code.length !== 6 : !email.trim())}>
          {pending === "verify" ? copy.verifying : pending === "send" ? copy.sending : challenge ? copy.verify : copy.send}
        </button>
        {challenge ? (
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <button type="button" className="dm-link disabled:opacity-50" disabled={!!pending} onClick={() => { setChallenge(""); setCode(""); setError(""); }}>
              {copy.change}
            </button>
            <button type="button" className="dm-link disabled:opacity-50" disabled={!!pending} onClick={sendCode}>{copy.resend}</button>
          </div>
        ) : null}
      </form>

      {googleEnabled && <div className="mt-5 border-t border-dm-line pt-5">
        <button className="dm-button w-full" onClick={() => signIn("google", { callbackUrl: destination })} type="button" disabled={!!pending}>
          {copy.google}
        </button>
      </div>}
    </StatusPanel>
  );
}

export default function SignInForm({ googleEnabled }: { googleEnabled: boolean }) {
  const { lang } = useI18n();
  return (
    <PageFrame>
      <Suspense fallback={<StatusPanel title={labels[lang].title} />}>
        <SignInInner googleEnabled={googleEnabled} />
      </Suspense>
    </PageFrame>
  );
}
