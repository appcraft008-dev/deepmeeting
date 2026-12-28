"use client";

import copy from "../shareCopy.json";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { Brand } from "../../PageFrame";
import Icon from "../../LibraryIcon";
import s from "./reader.module.css";
import ResultMinutes from "../../meetings/[id]/ResultMinutes";
import styles from "../../meetings/[id]/result.module.css";

type Snapshot = { title: string; content: string; kind: string; expiresAt: string; transcript?: string; audioExpiresAt?: string; audioAvailable?: boolean; download?: boolean };

function VerifyInvite({ url, refresh }: { url: string; refresh: () => void }) {
  const { locale } = useI18n();
  const t = copy[locale];
  const [email,setEmail] = useState("");
  const [challenge,setChallenge] = useState("");
  const [code,setCode] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState<keyof typeof t | "">("");

  async function submit(action: "send" | "verify") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url,{ method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ action,email,challenge,code,lang:locale }) });
      if (response.status === 410) return refresh();
      if (response.status === 403) return setMessage("denied");
      if (response.status === 429) return setMessage("wait");
      if (response.status === 400) return setMessage("invalid");
      if (!response.ok) throw new Error();
      if (action === "verify") return refresh();
      setChallenge((await response.json()).challenge);
      setCode("");
      setMessage("sent");
    } catch { setMessage("error"); }
    finally { setBusy(false); }
  }
  return <form className={styles.settingsForm} onSubmit={e=>{ e.preventDefault(); void submit(challenge ? "verify" : "send"); }}>
    <h1 className="dm-section-title">{t.invite}</h1>
    <p>{t.noSignup}</p>
    <label>{t.email}<input className="dm-field" type="email" autoComplete="email" required
      maxLength={254} disabled={busy || !!challenge} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    {challenge && <label>{t.code}<input autoComplete="one-time-code" inputMode="numeric"
      className="dm-field" required pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>}
    {message && <p role="status">{t[message]}</p>}
    <button className="dm-primary" disabled={busy}>{challenge ? t.verify : t.send}</button>
    {challenge && <div className={styles.actions}>
      <button type="button" className="dm-button" disabled={busy} onClick={()=>void submit("send")}>{t.resend}</button>
      <button type="button" className="dm-button" disabled={busy} onClick={()=>{setChallenge("");setMessage("");setCode("");}}>{t.change}</button>
    </div>}
  </form>;
}

export default function SharedReading() {
  const { data: session } = useSession();
  const { token } = useParams<{ token: string }>();
  const { locale } = useI18n();
  const t = copy[locale];
  const [result, setResult] = useState<{ token: string; data?: Snapshot; status: number; reason?: string | null; publicRead?: boolean; guest?: boolean }>();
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
          publicRead: response.headers.get("X-Share-Public") === "1",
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
  const isPublic = data && result?.publicRead;
  return <div className={s.page}>
    <header><Brand />
      <span>{!isPublic && <Icon name="lock"/>}{isPublic ? t.public : t.link}{data && " · " + t.readonly}</span>
    </header>
    <main>
    <article className={data ? styles.result + " " + s.reader : s.gate} data-reading-size={session?.user?.readingSize}>
    {data ? <>
      <header>
        <strong>{data.kind === "brief" ? t.summary : t.minutes}</strong>
        <h1 className={styles.meetingTitle}>{data.title}</h1>
        <small>{t.expires} · {new Date(data.expiresAt).toLocaleString(locale)}</small>
      </header>
      <section className={styles.minutes}><ResultMinutes outline text={data.content} segments={[]} /></section>
      {data.transcript && <section className={styles.minutes}><h2>{t.transcript}</h2>
        <p className={styles.minutesText}>{data.transcript}</p></section>}
      {data.audioExpiresAt && (data.audioAvailable
        ? <audio controls controlsList={data.download ? undefined : "nodownload"} preload="none" src={url+"?resource=audio"} />
        : <p>{t.audioExpired}</p>)}
      {data.download && <a className="dm-button" download href={url+"?resource=download"}>{t.textDownload}</a>}
      {data.download && data.audioAvailable && <a className="dm-button" download href={url+"?resource=audio&download=1"}>{t.audioDownload}</a>}
      {result?.guest && <Link className="dm-primary" href="/">{t.start}</Link>}
    </> : <section className={styles.minutes}>
      <span className={s.symbol}><Icon name={status === 401 ? "mail" : result?.reason === "expired" ? "clock" : "lock"}/></span>
      {status === 410 ? <p role="alert">{result?.reason === "expired" ? t.expired
        : result?.reason === "revoked" ? t.revoked
        : t.unavailable}</p>
        : status === 401 || status === 403 ? <>
          {status === 403 && <p>{t.account}</p>}
          <VerifyInvite key={token} url={url} refresh={refresh}/>
        </> : status ? <button className="dm-button" onClick={refresh}>{t.retry}</button> : "…"}
    </section>}
  </article></main>
  </div>;
}
