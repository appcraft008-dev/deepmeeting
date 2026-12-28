import { useEffect, useState, type FormEvent } from "react";
import copy from "./meetingCopy.json";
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
  const { locale } = useI18n();
  const ui = copy[locale];
  const pendingEmailKey = `dm.result-email.pending.${meetingId}`;
  const [email, setEmail] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"wait" | "mailError" | "">("");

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
          ? "wait"
          : "mailError");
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
      setError("mailError");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.deliveryForm} onSubmit={send}>
      {delivery ? (
        <div className={styles.deliveryStatus} role="status">
          {delivery.status === "FAILED"
            ? ui.mailFailed.replace("{email}", () => delivery.email)
            : delivery.status === "SENT"
              ? ui.mailSent.replace("{email}", () => delivery.email)
              : ready
                ? ui.mailQueued.replace("{email}", () => delivery.email)
                : ui.mailLater.replace("{email}", () => delivery.email)}
        </div>
      ) : (
        <>
          <label htmlFor="meeting-result-email">{ui.email}</label>
          <div className={styles.deliveryInput}>
            <input id="meeting-result-email" className="dm-field" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            <button type="submit" className="dm-primary" disabled={busy}>
              {busy ? ui.requesting : ready ? ui.send : ui.sendLater}
            </button>
          </div>
          <label className={styles.remember}>
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            {ui.remember}
          </label>
        </>
      )}
      {ready && (delivery?.status === "FAILED" || delivery?.status === "SENT") && (
        <button type="submit" className="dm-button" disabled={busy || updatingMinutes}>
          {busy ? ui.requesting : delivery.status === "FAILED" ? ui.retryMail : ui.sendUpdate}
        </button>
      )}
      {error && <p className="text-sm" role="alert">{ui[error]}</p>}
    </form>
  );
}
