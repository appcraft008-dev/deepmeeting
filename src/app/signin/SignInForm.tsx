"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n";
import { signinDestination } from "@/lib/signinDestination";
import Link from "next/link";
import { Brand, StatusPanel } from "../PageFrame";
import labels from "./signinCopy.json";

function SignInInner({ googleEnabled }: { googleEnabled: boolean }) {
  const { locale } = useI18n();
  const copy = labels[locale];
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
        body: JSON.stringify({ email, lang:locale }),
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
    <section className="dm-status">
      <Link href={destination} className="dm-close" aria-label={copy.close}>×</Link>
      <Brand />
      <h1>{challenge ? copy.code : copy.heading}</h1>
      <p role={challenge ? "status" : undefined}>{challenge ? email.trim() + " · " + copy.valid : copy.description}</p>

      {googleEnabled && !challenge && <>
        <button className="dm-button mt-6 w-full" onClick={() => signIn("google", { callbackUrl: destination })} type="button" disabled={!!pending}>
          {copy.google}
        </button>
        <div className="dm-divider">{copy.or}</div>
      </>}
      <form className="mt-4 grid gap-3" onSubmit={submit}>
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
            <span className="sr-only">{copy.email}</span>
            <input
              className="dm-field"
              type="email"
              autoComplete="email"
              placeholder={copy.email}
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        )}
        <button className="dm-primary w-full" type="submit" disabled={!!pending || (challenge ? code.length !== 6 : !email.trim())}>
          {pending ? "…" : challenge ? copy.title : copy.send}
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

    </section>
  );
}

export default function SignInForm({ googleEnabled }: { googleEnabled: boolean }) {
  const { locale } = useI18n();
  return (
    <main className="dm-auth">
      <Suspense fallback={<StatusPanel title={labels[locale].title} />}>
        <SignInInner googleEnabled={googleEnabled} />
      </Suspense>
    </main>
  );
}
