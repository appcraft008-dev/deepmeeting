import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { shareText, type ShareLink, type ShareKind, type SharePermissions } from "@/lib/meetingShare";
import ResultMinutes from "./ResultMinutes";
import styles from "./result.module.css";

type Props = {
  path: string; title: string; minutes: string; brief?: string;
  transcript: string; audioAvailable: boolean; initial: ShareKind; disabled: boolean;
};

export default function ShareDialog({ path, title, minutes, brief, initial, disabled, transcript, audioAvailable }: Props) {
  const zh = useI18n().lang === "zh";
  const tr = (en: string, cn: string) => zh ? cn : en;
  const events = useRef<BroadcastChannel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipient, setRecipient] = useState("");
  const [allowPublic, setAllowPublic] = useState(false);
  const [publicRead, setPublicRead] = useState(false);
  const [audio,setAudio] = useState(false);
  const [download,setDownload] = useState(false);
  const [includeTranscript,setIncludeTranscript] = useState(false);
  const [notify,setNotify] = useState(false);
  const everyone = tr("Anyone with the link", "任何持链接的人");
  const [kind, setKind] = useState<ShareKind>(initial);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [review, setReview] = useState<SharePermissions & { link?: ShareLink; recipient: string; kind: ShareKind; title: string; content: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [fallback, setFallback] = useState("");
  const url = path + "/shares";
  const labels = { brief: tr("Summary", "总结"), minutes: tr("Minutes", "纪要") };

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = events.current = new BroadcastChannel("dm-share");
    channel.onmessage = event => {
      if (!links.some(link=>link.id === event.data)) return;
      setLinks(items=>items.filter(link=>link.id !== event.data));
      setReview(previous=>previous?.link?.id === event.data ? undefined : previous);
      setFallback("");
      setMessage(zh ? "分享已在其他窗口更改，请重新打开核对。" : "Sharing changed in another tab. Reopen to review.");
    };
    return () => { channel.close(); events.current = null; };
  }, [links, zh]);

  async function load() {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error();
    setAllowPublic(response.headers.get("X-Public-Shares") === "true");
    setLinks(await response.json());
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setFallback("");
    try { await action(); }
    catch { setMessage(tr("Request failed. Reopen sharing to check the latest links.", "请求失败，请重新打开分享检查最新链接。")); }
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
      body: JSON.stringify({ ...snapshot, notify, lang: zh ? "zh" : "en", id: link?.id, revision: link?.revision }),
    });
    if (!response.ok) {
      setMessage(response.status === 400 ? tr("Check the email address.", "请检查邮箱地址。")
        : tr("Content or access changed. Refresh and review again.", "正文或权限已变化，请刷新后重新核对。"));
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
      setMessage(tr("Link updated. Email could not be sent.", "链接已更新，邮件未发出。"));
      return;
    }
    setMessage(link ? tr("Updated the same link.", "已更新原链接。") : tr("Link ready. Copy it below.", "链接已生成，请在下方复制。"));
  }

  async function restrict(link: ShareLink, remove: string) {
    const email = remove === "public" ? window.prompt(tr("Only allow this email", "仅允许此邮箱访问"))?.trim() : undefined;
    if (remove === "public" && !email) return;
    const res = await fetch(url, { method: "PUT", headers: { "Content-Type":"application/json" },
      body: JSON.stringify({ id:link.id, revision:link.revision, remove, recipient:email }) });
    if (!res.ok) throw new Error();
    events.current?.postMessage(link.id);
    await load();
  }

  async function revoke(id: string) {
    if (!window.confirm(tr("Revoke this link permanently?", "永久撤销此链接？"))) return;
    const response = await fetch(url, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    if (!response.ok) throw new Error();
    events.current?.postMessage(id);
    await load();
    setMessage(tr("Link revoked.", "已撤销链接。"));
  }

  return <>
    <button className="dm-primary" type="button" disabled={disabled || busy} onClick={() => {
      setLinks([]);
      setReview(undefined);
      setPublicRead(false);
      setAudio(false);
      setDownload(false);
      setIncludeTranscript(false);
      setKind(initial);
      dialog.current?.showModal();
      void run(load);
    }}>{tr("Share", "分享")}</button>
    <dialog className={styles.share} ref={dialog} aria-labelledby="share-title">
      <div className={styles.sectionHeading}>
        <h2 className="dm-section-title" id="share-title">{review ? tr("Recipient preview", "收件人预览") : tr("Share a read-only link", "分享只读链接")}</h2>
        <button className="dm-link" onClick={() => dialog.current?.close()}>{tr("Close", "关闭")}</button>
      </div>
      <p className="text-sm text-dm-muted">{tr("Private notes are never shared. Downloaded copies cannot be recalled.",
        "私人笔记始终不分享。已下载的文件无法收回。")}</p>
      {message && <p role="status">{message}</p>}
      {fallback && <input readOnly className="dm-field" value={fallback} aria-label={tr("Link","链接")} onFocus={e => e.currentTarget.select()} />}
      {review ? <>
        <strong>{review.publicRead ? everyone : review.recipient} · {labels[review.kind]} · {review.link
          ? tr("Original expiry retained", "保留原有效期") : tr("7 days", "7 天")}</strong>
        {review.link?.previous && <section>
          <h3>{tr("Previously shared","上次分享")} · {review.link.previous.title}</h3>
          <ResultMinutes text={review.link.previous.content} segments={[]} />
          {review.link.transcript && <p className={styles.minutesText}>{review.link.transcript}</p>}
          <h3>{tr("Updated version","更新后")}</h3>
        </section>}
        <h3 className="dm-section-title">{review.title}</h3>
        <ResultMinutes text={review.content} segments={[]} />
        {review.transcript && <p className={styles.minutesText}>{review.transcript}</p>}
        {review.audio && <audio controls preload="none" src={path+"/audio"} />}
        <p>{review.download ? tr("Downloads allowed","允许下载") : tr("No downloads","禁止下载")}</p>
        {review.link && !review.publicRead && <label className={styles.permission}>
          <input type="checkbox" checked={notify} onChange={e=>setNotify(e.target.checked)}/>
          {tr("Also notify recipient by email (1)","同时邮件通知收件人（1 人）")}</label>}
        <div className={styles.actions}>
          <button className="dm-button" disabled={busy} onClick={() => setReview(undefined)}>{tr("Back", "返回修改")}</button>
          <button className="dm-primary" disabled={busy || disabled || !review.content} onClick={() => void run(confirm)}>
            {review.link ? tr("Confirm update", "确认更新") : tr("Create link", "创建链接")}
          </button>
        </div>
      </> : <>
        <form className={styles.settingsForm} onSubmit={e => { e.preventDefault(); preview(); }}>
          {allowPublic && <label className={styles.permission}><input type="checkbox" checked={publicRead}
            onChange={e=>setPublicRead(e.target.checked)}/>{everyone}</label>}
          {!publicRead && <label>{tr("Invited email", "受邀邮箱")}<input type="email" required maxLength={254} className="dm-field"
            value={recipient} onChange={e => setRecipient(e.target.value)} /></label>}
          <label>{tr("Include only", "仅分享以下内容")}<select className="dm-field" value={kind} onChange={e => setKind(e.target.value as ShareKind)}>
            {brief && <option value="brief">{labels.brief}</option>}
            {minutes && <option value="minutes">{labels.minutes}</option>}
          </select></label>
          {transcript && <label className={styles.permission}><input type="checkbox" checked={includeTranscript}
            onChange={e=>setIncludeTranscript(e.target.checked)}/>{tr("Include transcript","包含逐字稿")}</label>}
          {audioAvailable && <label className={styles.permission}><input type="checkbox" checked={audio}
            onChange={e=>setAudio(e.target.checked)}/>{tr("Allow playback","允许播放录音")}</label>}
          <label className={styles.permission}><input type="checkbox" checked={download}
            onChange={e=>setDownload(e.target.checked)}/>{tr("Allow downloads","允许下载")}</label>
          <button className="dm-primary" type="submit" disabled={busy}>{tr("Preview · 7 days", "预览 · 有效期 7 天")}</button>
        </form>
        {links.map(link => <section key={link.id}>
          <strong>{link.publicRead ? everyone : link.recipient} · {labels[link.kind]}</strong>
          <p>{tr("Expires ", "到期时间 ")}{new Date(link.expiresAt).toLocaleString(zh ? "zh-CN" : "en")}</p>
          {link.changed && <p>{tr("Edits have not been shared.", "修改尚未同步给收件人。")}</p>}
          <div className={styles.actions}>
            <button type="button" className="dm-button" disabled={busy} onClick={async () => {
              const address = location.origin + "/share/" + link.id;
              try { await navigator.clipboard.writeText(address); setMessage(tr("Link copied.", "链接已复制。")); }
              catch { setFallback(address); }
            }}>{tr("Copy link", "复制链接")}</button>
            {link.changed && (link.kind === "minutes" || brief) && <button className="dm-button" disabled={busy}
              onClick={() => preview(link)}>{tr("Review update", "核对更新")}</button>}
            {link.publicRead && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"public"))}>{tr("Restrict to email","改为指定邮箱")}</button>}
            {link.audio && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"audio"))}>{tr("Remove playback","关闭播放")}</button>}
            {link.transcript && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"transcript"))}>{tr("Remove transcript","移除逐字稿")}</button>}
            {link.download && <button className="dm-button" disabled={busy} onClick={()=>void run(()=>restrict(link,"download"))}>{tr("Disable downloads","禁止下载")}</button>}
            <button className="dm-link" disabled={busy} onClick={() => void run(() => revoke(link.id))}>{tr("Revoke", "撤销")}</button>
          </div>
        </section>)}
      </>}
    </dialog>
  </>;
}
