"use client";

import { signOut } from "next-auth/react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { PageFrame } from "../../PageFrame";
import ResultMinutes from "../../meetings/[id]/ResultMinutes";
import styles from "../../meetings/[id]/result.module.css";

type Snapshot = { title: string; content: string; kind: string; expiresAt: string };

export default function SharedReading() {
  const { token } = useParams<{ token: string }>();
  const zh = useI18n().lang === "zh";
  const [result, setResult] = useState<{ token: string; data?: Snapshot; status: number }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: number;
    async function check() {
      clearTimeout(timer);
      request?.abort();
      const controller = request = new AbortController();
      try {
        const response = await fetch("/api/share/" + encodeURIComponent(token), { cache: "no-store", signal: controller.signal });
        const data = response.ok ? await response.json() as Snapshot : undefined;
        if (controller.signal.aborted) return;
        setResult({ token, data, status: response.status });
        if (data) timer = window.setTimeout(check, Math.min(30000, Math.max(1000, Date.parse(data.expiresAt) - Date.now())));
      } catch {
        if (!controller.signal.aborted) setResult({ token, status: 503 });
      }
    }
    void check();
    window.addEventListener("focus", check);
    return () => { request?.abort(); clearTimeout(timer); window.removeEventListener("focus", check); };
  }, [token, attempt]);
  const login = "/signin?callbackUrl=" + encodeURIComponent("/share/" + token);
  const status = result?.token === token ? result.status : 0;
  const data = result?.token === token ? result.data : undefined;
  return <PageFrame wide><article className={styles.result}>
    {data ? <>
      <header className={styles.heading}>
        <p>{data.kind === "brief" ? (zh ? "会议总结" : "Summary") : (zh ? "会议纪要" : "Minutes")} · {zh ? "只读" : "Read only"}</p>
        <h1 className={styles.meetingTitle}>{data.title}</h1>
      </header>
      <section className={styles.minutes}><ResultMinutes text={data.content} segments={[]} /></section>
    </> : <section role="status" className={styles.minutes}>
      {status === 410 ? (zh ? "链接已失效或已撤销。" : "This link is expired or unavailable.")
        : status === 401 ? <a className="dm-primary" href={login}>{zh ? "使用受邀邮箱登录" : "Sign in with the invited email"}</a>
        : status === 403 ? <><p>{zh ? "此账号没有查看权限。" : "This account does not have access."}</p>
          <button className="dm-button" onClick={() => void signOut({ callbackUrl: login })}>{zh ? "切换账号" : "Switch account"}</button></>
        : status ? <button className="dm-button" onClick={() => setAttempt(attempt+1)}>{zh ? "重试" : "Retry"}</button> : "…"}
    </section>}
  </article></PageFrame>;
}
