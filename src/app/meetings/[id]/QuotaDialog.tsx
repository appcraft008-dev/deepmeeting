import { useEffect, useRef, useState } from "react";
import type { quoteMinutes } from "@/lib/transcriptionQuota";
import { useI18n } from "@/lib/i18n";
import copy from "../../quotaCopy.json";
import workspace from "../../workspaceCopy.json";
import Icon from "../../LibraryIcon";
import s from "./result.module.css";

export type QuotaMeeting = {
  id: string; audioFilename: string; quotaLanguage?: string; transcriptionPaid?: boolean; batch?: boolean;
  quota?: ReturnType<typeof quoteMinutes>; prefixMinutes?: number;
};

export default function QuotaDialog({ meeting, refresh }: { meeting: QuotaMeeting; refresh: () => Promise<void> }) {
  const { quota: q, transcriptionPaid: paid, id } = meeting;
  const { locale: lang } = useI18n();
  const t = copy[lang];
  const labels = workspace[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const minute = (n: number) => new Intl.NumberFormat(lang, { style: "unit", unit: "minute" }).format(n);
  const amount = q?.cents && new Intl.NumberFormat(lang, { style: "currency", currency: "EUR" }).format(q.cents / 100);
  const choice = q && q.free > 0 && q.extra > 0 && !confirm;

  useEffect(() => {
    dialog.current?.showModal();
    if (!paid) return;
    const timer = setTimeout(() => location.replace(meeting.batch ? "/my-meetings" : "/meetings/" + id), 2000);
    return () => clearTimeout(timer);
  }, [id, paid, meeting.batch]);

  async function submit(action: string) {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch("/api/meetings/" + id + "/quota", { method: "POST",
        body: JSON.stringify({ action, month: q?.month, free: q?.free, cents: q?.cents }) });
      if (!res.ok) throw new Error();
      const { url } = await res.json();
      if (url) { location.assign(url); return; }
      if (!q) history.replaceState(null, "", "/meetings/" + id + "?transcription=return");
    } catch { setError(true); }
    setConfirm(false);
    await refresh();
    setBusy(false);
  }

  return <dialog ref={dialog} className={s.quota} lang={lang} aria-labelledby="quota-title" onClose={() => location.assign("/")}>
    <h2 id="quota-title" className="dm-section-title" aria-live="polite">
      {paid ? t.success : !q ? t.pending : !q.extra ? t.all : !q.free ? t.empty : choice ? t.left.replace("{n}", String(q.free)) : t.confirm}
    </h2>
    <p className={s.quotaFile}><Icon name="sound"/>{meeting.audioFilename}</p>
    {q ? <>
      {!q.free && <p>{t.reset} · {new Date(q.reset).toLocaleDateString(lang, { dateStyle: "long", timeZone: "UTC" })} · {minute(q.monthly)}</p>}
      {choice && <progress aria-label={t.free} max={q.minutes} value={q.free}/>}
      <dl>
        <div><dt>{q.free ? t.duration : t.paid}</dt><dd>{minute(q.minutes)}</dd></div>
        {!!q.extra && !!q.free && <>
          <div><dt>{t.free}</dt><dd>−{minute(q.free)}</dd></div>
          <div><dt>{t.extra}</dt><dd>{minute(q.extra)}</dd></div>
        </>}
        {!choice && !!amount && <div><dt>{t.due}</dt><dd><strong>{amount}</strong></dd></div>}
      </dl>
      {choice && !!amount && <p>{t.file}</p>}
      {!choice && !!q.extra && <p>{amount ? t.only : labels.unavailable}</p>}
      {choice && <button className="dm-primary" disabled={busy} onClick={() => submit("prefix")}>{t.partial.replace("{n}", String(q.free))}</button>}
      {(!q.extra || !!amount) && <button className={choice ? "dm-button" : "dm-primary"} disabled={busy}
        onClick={() => choice ? setConfirm(true) : submit("full")}>{choice || !q.extra ? t.all : t.pay + " · " + amount}</button>}
      {confirm && <button className="dm-button" disabled={busy} onClick={() => setConfirm(false)}>{t.back}</button>}
    </> : !paid && <>
      <button className="dm-button" disabled={busy} onClick={() => submit("resume")}>{t.check}</button>
      {new URLSearchParams(location.search).get("transcription") === "cancel" &&
        <button className="dm-button" disabled={busy} onClick={() => submit("cancel")}>{t.back}</button>}
    </>}
    {error && <p role="alert">{labels.failed}</p>}
    <button className="dm-button" onClick={() => dialog.current?.close()}>{q ? t.later : labels["common.close"]}</button>
  </dialog>;
}
