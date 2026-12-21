"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { PageFrame } from "../../PageFrame";
import ResultMinutes from "../../meetings/[id]/ResultMinutes";
import styles from "../../meetings/[id]/result.module.css";

type Snapshot = { title: string; content: string; kind: string; expiresAt: string; transcript?: string; audioExpiresAt?: string; audioAvailable?: boolean; download?: boolean };

function VerifyInvite({ url, refresh }: { url: string; refresh: () => void }) {
  const { lang } = useI18n();
  const tr = (en: string, cn: string) => lang === "zh" ? cn : en;
  const [email,setEmail] = useState("");
  const [challenge,setChallenge] = useState("");
  const [code,setCode] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");

  async function submit(action: "send" | "verify") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url,{ method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ action,email,challenge,code,lang }) });
      if (response.status === 410) return refresh();
      if (response.status === 403) return setMessage(tr("This email does not have access.","此邮箱没有访问权限。"));
      if (response.status === 429) return setMessage(tr("Please wait before requesting another code.","请稍后再获取验证码。"));
      if (response.status === 400) return setMessage(tr("Invalid or expired code.","验证码有误或已过期。"));
      if (!response.ok) throw new Error();
      if (action === "verify") return refresh();
      setChallenge((await response.json()).challenge);
      setCode("");
      setMessage(tr("Code sent. It expires in 10 minutes.","验证码已发送，10 分钟内有效。"));
    } catch { setMessage(tr("Could not verify access. Try again.","暂时无法验证，请重试。")); }
    finally { setBusy(false); }
  }
  return <form className={styles.settingsForm} onSubmit={e=>{ e.preventDefault(); void submit(challenge ? "verify" : "send"); }}>
    <h1 className="dm-section-title">{tr("Verify your invitation","验证受邀邮箱")}</h1>
    <p>{tr("Read this link without creating an account.","仅用于阅读此链接，无需注册。")}</p>
    <label>{tr("Invited email","受邀邮箱")}<input className="dm-field" type="email" autoComplete="email" required
      maxLength={254} disabled={busy || !!challenge} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    {challenge && <label>{tr("Verification code","验证码")}<input autoComplete="one-time-code" inputMode="numeric"
      className="dm-field" required pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>}
    {message && <p role="status">{message}</p>}
    <button className="dm-primary" disabled={busy}>{challenge ? tr("Verify and read","验证并阅读") : tr("Send code","发送验证码")}</button>
    {challenge && <div className={styles.actions}>
      <button type="button" className="dm-button" disabled={busy} onClick={()=>void submit("send")}>{tr("Resend code","重新发送")}</button>
      <button type="button" className="dm-button" disabled={busy} onClick={()=>{setChallenge("");setMessage("");setCode("");}}>{tr("Change email","更换邮箱")}</button>
    </div>}
  </form>;
}

export default function SharedReading() {
  const { token } = useParams<{ token: string }>();
  const zh = useI18n().lang === "zh";
  const [result, setResult] = useState<{ token: string; data?: Snapshot; status: number; reason?: string | null; guest?: boolean }>();
  const url = "/api/share/" + encodeURIComponent(token);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: number;
    async function check() {
      clearTimeout(timer);
      request?.abort();
      const controller = request = new AbortController();
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        const data = response.ok ? await response.json() as Snapshot : undefined;
        if (controller.signal.aborted) return;
        if (data?.audioExpiresAt) data.audioAvailable = Date.parse(data.audioExpiresAt)>Date.now();
        setResult({ token, data, status: response.status, reason: response.headers.get("X-Share-State"),
          guest: response.headers.get("X-Share-Guest") === "1" });
        if (data) {
          const until = Math.min(Date.parse(data.expiresAt), data.audioAvailable ? Date.parse(data.audioExpiresAt!) : Infinity);
          timer = window.setTimeout(check, Math.min(15000, Math.max(1000, until - Date.now())));
        }
      } catch {
        if (!controller.signal.aborted) setResult({ token, status: 503 });
      }
    }
    void check();
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("dm-share");
    if (channel) channel.onmessage = event => { if (event.data === token) void check(); };
    window.addEventListener("pageshow",check);
    window.addEventListener("focus", check);
    return () => { channel?.close(); window.removeEventListener("pageshow",check); request?.abort(); clearTimeout(timer); window.removeEventListener("focus", check); };
  }, [token, attempt, url]);
  const refresh = () => setAttempt(n=>n+1);
  const status = result?.token === token ? result.status : 0;
  const data = result?.token === token ? result.data : undefined;
  return <PageFrame wide><article className={styles.result}>
    {data ? <>
      <header className={styles.heading}>
        <p>{data.kind === "brief" ? (zh ? "会议总结" : "Summary") : (zh ? "会议纪要" : "Minutes")} · {zh ? "只读" : "Read only"}</p>
        <h1 className={styles.meetingTitle}>{data.title}</h1>
      </header>
      <section className={styles.minutes}><ResultMinutes text={data.content} segments={[]} /></section>
      {data.transcript && <section className={styles.minutes}><h2>{zh ? "逐字稿" : "Transcript"}</h2>
        <p className={styles.minutesText}>{data.transcript}</p></section>}
      {data.audioExpiresAt && (data.audioAvailable
        ? <audio controls controlsList={data.download ? undefined : "nodownload"} preload="none" src={url+"?resource=audio"} />
        : <p>{zh ? "录音已过期，文字仍可阅读。" : "Audio expired. The text is still available."}</p>)}
      {data.download && <a className="dm-button" download href={url+"?resource=download"}>{zh ? "下载文字" : "Download text"}</a>}
      {data.download && data.audioAvailable && <a className="dm-button" download href={url+"?resource=audio&download=1"}>{zh ? "下载录音" : "Download recording"}</a>}
      {result?.guest && <Link className="dm-primary" href="/">{zh ? "免费开始使用" : "Get started for free"}</Link>}
    </> : <section className={styles.minutes}>
      {status === 410 ? <p role="alert">{result?.reason === "expired" ? (zh ? "链接已过期，请联系分享人。" : "This link has expired. Contact the sender.")
        : result?.reason === "revoked" ? (zh ? "分享已撤销，请联系分享人。" : "Sharing was revoked. This link is unavailable.")
        : (zh ? "链接已失效。" : "This link is unavailable.")}</p>
        : status === 401 || status === 403 ? <>
          {status === 403 && <p>{zh ? "此账号没有查看权限。" : "This account does not have access."}</p>}
          <VerifyInvite key={token} url={url} refresh={refresh}/>
        </> : status ? <button className="dm-button" onClick={refresh}>{zh ? "重试" : "Retry"}</button> : "…"}
    </section>}
  </article></PageFrame>;
}
