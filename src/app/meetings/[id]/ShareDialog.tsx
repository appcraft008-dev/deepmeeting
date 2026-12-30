import ShareDuration, { durationText } from "../../ShareDuration";
import copy from "../../share/shareCopy.json";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { shareText, type ShareLink, type ShareKind, type SharePermissions } from "@/lib/meetingShare";
import ResultMinutes from "./ResultMinutes";
import styles from "./result.module.css";

type Props = {
  publicDefault: boolean; downloadDefault: boolean; defaultDays: number; path: string; title: string; minutes: string; brief?: string;
  transcript: string; audioAvailable: boolean; initial: ShareKind; disabled: boolean;
};

export default function ShareDialog({ publicDefault, downloadDefault, defaultDays, path, title, minutes, brief, initial, disabled, transcript, audioAvailable }: Props) {
  const { locale } = useI18n();
  const [days, setDays] = useState(defaultDays);
  const t = copy[locale];
  const events = useRef<BroadcastChannel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get("share") !== "1") return;
    url.searchParams.delete("share");
    history.replaceState(history.state, "", url);
    trigger.current?.click();
  }, []);
  const [recipient, setRecipient] = useState("");
  const [allowPublic, setAllowPublic] = useState(false);
  const [publicRead, setPublicRead] = useState(false);
  const [audio,setAudio] = useState(false);
  const [download,setDownload] = useState(false);
  const [includeTranscript,setIncludeTranscript] = useState(false);
  const [notify,setNotify] = useState(false);
  const everyone = t.public;
  const [kind, setKind] = useState<ShareKind>(initial);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [review, setReview] = useState<SharePermissions & { link?: ShareLink; recipient: string; kind: ShareKind; title: string; content: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<keyof typeof t | "">("");
  const [fallback, setFallback] = useState("");
  const url = path + "/shares";
  const labels = { brief: t.summary, minutes: t.minutes };

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = events.current = new BroadcastChannel("dm-share");
    channel.onmessage = event => {
      if (!links.some(link=>link.id === event.data)) return;
      setLinks(items=>items.filter(link=>link.id !== event.data));
      setReview(previous=>previous?.link?.id === event.data ? undefined : previous);
      setFallback("");
      setMessage("tabChanged");
    };
    return () => { channel.close(); events.current = null; };
  }, [links]);

  async function load() {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error();
    const available = response.headers.get("X-Public-Shares") === "true";
    setAllowPublic(available);
    if (!available) setPublicRead(false);
    setLinks(await response.json());
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setFallback("");
    try { await action(); }
    catch { setMessage("refresh"); }
    finally { setBusy(false); }
  }

  function preview(link?: ShareLink) {
    const selected = link?.kind ?? kind;
    setNotify(false);
    setReview({ link, kind: selected, recipient: link?.recipient ?? (publicRead ? "" : recipient.trim()), title,
      publicRead: link?.publicRead ?? publicRead, audio: link?.audio ?? audio, download: link?.download ?? download,
      transcript: (link ? link.transcript !== null : includeTranscript) ? transcript : null,
      content: shareText(selected === "brief" ? brief : minutes) });
    setMessage("");
    setFallback("");
    dialog.current?.scrollTo(0,0);
  }

  async function confirm() {
    if (!review) return;
    const { link, ...snapshot } = review;
    const response = await fetch(url, {
      method: link ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...snapshot, days: link ? undefined : days, notify, lang: locale, id: link?.id, revision: link?.revision }),
    });
    if (!response.ok) {
      setMessage(response.status === 400 ? "invalidEmail" : "refresh");
      return;
    }
    const result = await response.json();
    if (link) events.current?.postMessage(link.id);
    setReview(undefined);
    setPublicRead(false);
    setAudio(false);
    setIncludeTranscript(false);
    setDownload(false);
    setRecipient("");
    await load();
    if (link && notify && !result.notified) {
      setMessage("notifyFailed");
      return;
    }
    setMessage(link ? "updatedDone" : "ready");
  }

  async function restrict(link: ShareLink, remove: string) {
    const email = remove === "public" ? window.prompt(t.email)?.trim() : undefined;
    if (remove === "public" && !email) return;
    const res = await fetch(url, { method: "PUT", headers: { "Content-Type":"application/json" },
      body: JSON.stringify({ id:link.id, revision:link.revision, remove, recipient:email }) });
    if (!res.ok) throw new Error();
    events.current?.postMessage(link.id);
    await load();
  }

  async function revoke(id: string) {
    if (!window.confirm(t.confirmRevoke)) return;
    const response = await fetch(url, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    if (!response.ok) throw new Error();
    events.current?.postMessage(id);
    await load();
    setMessage("revokedDone");
  }

  return <>
    <button ref={trigger} className="dm-button" type="button" disabled={disabled || busy} onClick={() => {
      setLinks([]);
      setReview(undefined);
      setPublicRead(publicDefault);
      setAudio(false);
      setDownload(downloadDefault);
      setIncludeTranscript(false);
      setKind(initial);
      setDays(defaultDays);
      dialog.current?.showModal();
      void run(load);
    }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M14 4h6v6M20 4l-10 10M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/>
      </svg>
      {t.share}
    </button>
    <dialog data-preview={!!review} className={styles.share} ref={dialog} aria-labelledby="share-title">
      <div className={styles.sectionHeading}>
        <h2 className="dm-section-title" id="share-title">{review ? t.preview : t.ownerTitle}</h2>
        <button className="dm-link" onClick={() => dialog.current?.close()}>{t.close}</button>
      </div>
      <p className="text-sm text-dm-muted">{title} · {labels[kind]}</p>
      <p className={styles.shareHint}>{t.privacy}</p>
      {message && <p role="status">{t[message]}</p>}
      {fallback && <input readOnly className="dm-field" value={fallback} aria-label={t.link} onFocus={e => e.currentTarget.select()} />}
      {review ? <>
        <strong>{review.publicRead ? everyone : review.recipient} · {labels[review.kind]} · {review.link
          ? t.savedExpiry : durationText(locale, days)}</strong>
        {review.link?.previous && <section>
          <h3>{t.previous} · {review.link.previous.title}</h3>
          <ResultMinutes text={review.link.previous.content} segments={[]} />
          {review.link.transcript && <p className={styles.minutesText}>{review.link.transcript}</p>}
          <h3>{t.updated}</h3>
        </section>}
        <h3 className="dm-section-title">{review.title}</h3>
        <ResultMinutes text={review.content} segments={[]} />
        {review.transcript && <p className={styles.minutesText}>{review.transcript}</p>}
        {review.audio && <audio controls preload="none" src={path+"/audio"} />}
        <p>{review.download ? t.allowed : t.noDownload}</p>
        {review.link && !review.publicRead && <label className={styles.permission}>
          <input type="checkbox" checked={notify} onChange={e=>setNotify(e.target.checked)}/>
          {t.notify}</label>}
        <div className={styles.actions}>
          <button className="dm-button" disabled={busy} onClick={() => setReview(undefined)}>{t.back}</button>
          <button className="dm-primary" disabled={busy || disabled || !review.content} onClick={() => void run(confirm)}>
            {review.link ? t.confirmUpdate : t.create}
          </button>
        </div>
      </> : <>
        <form className={styles.settingsForm} onSubmit={e => { e.preventDefault(); preview(); }}>
          {allowPublic && <label className={styles.permission}><input type="checkbox" checked={publicRead}
            onChange={e=>setPublicRead(e.target.checked)}/>{everyone}</label>}
          {!publicRead && <label>{t.email}<input type="email" required maxLength={254} className="dm-field"
            value={recipient} onChange={e => setRecipient(e.target.value)} /></label>}
          <label>{t.scope}<select className="dm-field" value={kind} onChange={e => setKind(e.target.value as ShareKind)}>
            {brief && <option value="brief">{labels.brief}</option>}
            {minutes && <option value="minutes">{labels.minutes}</option>}
          </select></label>
          <ShareDuration locale={locale} days={days} disabled={busy} onChange={setDays} />
          {transcript && <label className={styles.permission}><input type="checkbox" checked={includeTranscript}
            onChange={e=>setIncludeTranscript(e.target.checked)}/>{t.transcript}</label>}
          {audioAvailable && <label className={styles.permission}><input type="checkbox" checked={audio}
            onChange={e=>setAudio(e.target.checked)}/>{t.play}</label>}
          <label className={styles.permission}><input type="checkbox" checked={download}
            onChange={e=>setDownload(e.target.checked)}/>{t.allow}</label>
          <button className="dm-primary" type="submit" disabled={busy}>{t.preview} · {durationText(locale, days)}</button>
        </form>
        {links.map(link => <section key={link.id}>
          <strong>{link.publicRead ? everyone : link.recipient} · {labels[link.kind]}</strong>
          <p>{t.expires} {new Date(link.expiresAt).toLocaleString(locale)}</p>
          {link.changed && <p>{t.changed}</p>}
          <div className={styles.actions}>
            <button type="button" className="dm-button" disabled={busy} onClick={async () => {
              const address = location.origin + "/share/" + link.id;
              try { await navigator.clipboard.writeText(address); setMessage("copied"); }
              catch { setFallback(address); }
            }}>{t.copy}</button>
            {link.changed && (link.kind === "minutes" || brief) && <button className="dm-button" disabled={busy}
              onClick={() => preview(link)}>{t.update}</button>}
            {link.publicRead && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"public"))}>{t.restrict}</button>}
            {link.audio && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"audio"))}>{t.removeAudio}</button>}
            {link.transcript && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"transcript"))}>{t.removeTranscript}</button>}
            {link.download && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"download"))}>{t.disableDownload}</button>}
            <button className="dm-link" disabled={busy} onClick={() => void run(() => revoke(link.id))}>{t.revoke}</button>
          </div>
        </section>)}
      </>}
    </dialog>
  </>;
}
