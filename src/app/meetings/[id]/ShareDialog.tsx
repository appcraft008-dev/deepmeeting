import { useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { shareText, type ShareLink, type ShareKind } from "@/lib/meetingShare";
import ResultMinutes from "./ResultMinutes";
import styles from "./result.module.css";

type Props = {
  path: string; title: string; minutes: string; brief?: string;
  initial: ShareKind; disabled: boolean;
};

export default function ShareDialog({ path, title, minutes, brief, initial, disabled }: Props) {
  const zh = useI18n().lang === "zh";
  const tr = (en: string, cn: string) => zh ? cn : en;
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipient, setRecipient] = useState("");
  const [kind, setKind] = useState<ShareKind>(initial);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [review, setReview] = useState<{ link?: ShareLink; recipient: string; kind: ShareKind; title: string; content: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [fallback, setFallback] = useState("");
  const url = path + "/shares";
  const labels = { brief: tr("Summary", "总结"), minutes: tr("Minutes", "纪要") };

  async function load() {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error();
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
    setReview({ link, kind: selected, recipient: link?.recipient || recipient.trim(), title,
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
      body: JSON.stringify({ ...snapshot, id: link?.id, revision: link?.revision }),
    });
    if (!response.ok) {
      setMessage(response.status === 400 ? tr("Check the email address.", "请检查邮箱地址。")
        : tr("Content or access changed. Refresh and review again.", "正文或权限已变化，请刷新后重新核对。"));
      return;
    }
    setReview(undefined);
    setRecipient("");
    await load();
    setMessage(link ? tr("Updated the same link.", "已更新原链接。") : tr("Link ready. Copy it below.", "链接已生成，请在下方复制。"));
  }

  async function revoke(id: string) {
    if (!window.confirm(tr("Revoke this link permanently?", "永久撤销此链接？"))) return;
    const response = await fetch(url, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    if (!response.ok) throw new Error();
    await load();
    setMessage(tr("Link revoked.", "已撤销链接。"));
  }

  return <>
    <button className="dm-primary" type="button" disabled={disabled || busy} onClick={() => {
      setLinks([]);
      setReview(undefined);
      setKind(initial);
      dialog.current?.showModal();
      void run(load);
    }}>{tr("Share", "分享")}</button>
    <dialog className={styles.share} ref={dialog} aria-labelledby="share-title">
      <div className={styles.sectionHeading}>
        <h2 className="dm-section-title" id="share-title">{review ? tr("Recipient preview", "收件人预览") : tr("Share a read-only link", "分享只读链接")}</h2>
        <button className="dm-link" onClick={() => dialog.current?.close()}>{tr("Close", "关闭")}</button>
      </div>
      <p className="text-sm text-dm-muted">{tr("Only the invited verified account can read this copy. No audio, transcript, notes or downloads. No email will be sent.",
        "仅受邀邮箱验证过的账号可读。不含音频、逐字稿和笔记，不提供下载，不发送邮件。")}</p>
      {message && <p role="status">{message}</p>}
      {fallback && <input readOnly className="dm-field" value={fallback} aria-label={tr("Link","链接")} onFocus={e => e.currentTarget.select()} />}
      {review ? <>
        <strong>{review.recipient} · {labels[review.kind]} · {review.link
          ? tr("Original expiry retained", "保留原有效期") : tr("7 days", "7 天")}</strong>
        <h3 className="dm-section-title">{review.title}</h3>
        <ResultMinutes text={review.content} segments={[]} />
        <div className={styles.actions}>
          <button className="dm-button" disabled={busy} onClick={() => setReview(undefined)}>{tr("Back", "返回修改")}</button>
          <button className="dm-primary" disabled={busy || disabled || !review.content} onClick={() => void run(confirm)}>
            {review.link ? tr("Confirm update", "确认更新") : tr("Create link", "创建链接")}
          </button>
        </div>
      </> : <>
        <form className={styles.settingsForm} onSubmit={e => { e.preventDefault(); preview(); }}>
          <label>{tr("Invited email", "受邀邮箱")}<input type="email" required maxLength={254} className="dm-field"
            value={recipient} onChange={e => setRecipient(e.target.value)} /></label>
          <label>{tr("Include only", "仅分享以下内容")}<select className="dm-field" value={kind} onChange={e => setKind(e.target.value as ShareKind)}>
            {brief && <option value="brief">{labels.brief}</option>}
            <option value="minutes">{labels.minutes}</option>
          </select></label>
          <button className="dm-primary" type="submit" disabled={busy}>{tr("Preview · 7 days", "预览 · 有效期 7 天")}</button>
        </form>
        {links.map(link => <section key={link.id}>
          <strong>{link.recipient} · {labels[link.kind]}</strong>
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
            <button className="dm-link" disabled={busy} onClick={() => void run(() => revoke(link.id))}>{tr("Revoke", "撤销")}</button>
          </div>
        </section>)}
      </>}
    </dialog>
  </>;
}
