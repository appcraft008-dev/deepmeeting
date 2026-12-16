import { useEffect, useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n";
import styles from "./result.module.css";

export type Delivery = { email: string; status: "PENDING" | "SENDING" | "SENT" | "FAILED" };
const savedEmailKey = "dm.result-email";

export default function ResultDelivery({
  meetingId, delivery, ready, onUpdate, updatingMinutes,
}: {
  meetingId: string;
  delivery?: Delivery | null;
  ready: boolean;
  onUpdate: (delivery: Delivery) => void;
  updatingMinutes: boolean;
}) {
  const { lang } = useI18n();
  const tr = (en: string, zh: string) => lang === "zh" ? zh : en;
  const pendingEmailKey = `dm.result-email.pending.${meetingId}`;
  const [email, setEmail] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = localStorage.getItem(savedEmailKey);
        setEmail(sessionStorage.getItem(pendingEmailKey) || saved || "");
        setRemember(Boolean(saved));
      } catch {
        // Email delivery works without browser storage.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingEmailKey]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/meetings/${meetingId}/delivery`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(delivery ? { resend: true } : { email: email.trim() }),
      });
      const data = await response.json();
      if (!response.ok || !data.delivery) {
        setError(response.status === 429
          ? tr("Wait a minute before resending.", "请等待一分钟再重新发送。")
          : tr("Couldn’t request email delivery. Try again.", "无法请求邮件发送，请重试。"));
        return;
      }
      onUpdate(data.delivery);
      if (!delivery) {
        try {
          if (remember) localStorage.setItem(savedEmailKey, data.delivery.email);
          else localStorage.removeItem(savedEmailKey);
          sessionStorage.removeItem(pendingEmailKey);
        } catch {
          // The delivery request has already succeeded.
        }
      }
    } catch {
      setError(tr("Couldn’t request email delivery. Try again.", "无法请求邮件发送，请重试。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.deliveryForm} onSubmit={send}>
      {delivery ? (
        <div className={styles.deliveryStatus} role="status">
          {delivery.status === "FAILED"
            ? tr(`Email couldn’t be sent to ${delivery.email}.`, `无法向 ${delivery.email} 发送邮件。`)
            : delivery.status === "SENT"
              ? tr(`Results sent to ${delivery.email}.`, `结果已发送至 ${delivery.email}。`)
              : ready
                ? tr(`Email is queued for ${delivery.email}.`, `发往 ${delivery.email} 的邮件已排队。`)
                : tr(`We’ll email ${delivery.email} when your results are ready.`, `结果生成后将发送至 ${delivery.email}。`)}
        </div>
      ) : (
        <>
          <label htmlFor="meeting-result-email">{tr("Email address", "电子邮箱")}</label>
          <div className={styles.deliveryInput}>
            <input id="meeting-result-email" className="dm-field" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            <button type="submit" className="dm-primary" disabled={busy}>
              {busy ? tr("Requesting…", "请求中…") : ready ? tr("Send Word attachments", "发送 Word 附件") : tr("Email both Word files when ready", "生成后发送两个 Word 附件")}
            </button>
          </div>
          <label className={styles.remember}>
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            {tr("Remember email", "记住邮箱")}
          </label>
        </>
      )}
      {ready && (delivery?.status === "FAILED" || delivery?.status === "SENT") && (
        <button type="submit" className="dm-button" disabled={busy || updatingMinutes}>
          {busy ? tr("Requesting…", "请求中…") : delivery.status === "FAILED" ? tr("Retry email", "重试发送邮件") : tr("Send updated version", "发送更新版本")}
        </button>
      )}
      {error && <p className="text-sm" role="alert">{error}</p>}
    </form>
  );
}
