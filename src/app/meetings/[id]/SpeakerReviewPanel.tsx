import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n";
import { parseNames, type SpeakerReview, type SpeakerRow } from "@/lib/speakerReview";
import { formatTime } from "./ResultMinutes";
import styles from "./result.module.css";

export default function SpeakerReviewPanel({ review, path, refresh }: {
  review: SpeakerReview; path: string; refresh: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const tr = (en: string, zh: string) => lang === "zh" ? zh : en;
  const router = useRouter();
  const { rows, token } = review;
  const draft = path + ":" + token;
  const [names, setNames] = useState<Record<string, string>>(() => {
    const initial = Object.fromEntries(rows.map(row => [row.key, row.name]));
    try { return parseNames(rows, JSON.parse(sessionStorage.getItem(draft) || "null")) || initial; }
    catch { return initial; }
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const stop = useRef(0);

  function rename(key: string, name: string) {
    const next = { ...names, [key]: name };
    setNames(next);
    try { sessionStorage.setItem(draft, JSON.stringify(next)); } catch { /* Device storage disabled */ }
  }

  async function save(confirm: boolean) {
    setSaving(true);
    setError("");
    audio.current?.pause();
    try {
      const result = await fetch(path + "/speakers", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, names, confirm }),
      });
      if (result.status === 409) {
        setError(tr("This review changed. Reload to see the latest version.", "确认内容已变化，请刷新查看最新版本。"));
        return;
      }
      if (!result.ok) throw new Error();
      try { sessionStorage.removeItem(draft); } catch { /* Device storage disabled */ }
      if (confirm) await refresh();
      else router.push("/");
    } catch {
      setError(tr("Could not save your changes. Try again.", "保存失败，请重试。"));
    } finally {
      setSaving(false);
    }
  }

  function play(start: number, end: number) {
    const player = audio.current!;
    player.currentTime = start;
    stop.current = Math.min(end, start + 8);
    void player.play().catch(() => setError(tr("Audio unavailable. You can still confirm.", "暂时无法回听，仍可确认。")));
  }

  function speaker(row: SpeakerRow) {
    const { key, sample } = row;
    const label = tr(key, key.replace("Speaker", "发言人"));
    return <fieldset key={key} className={styles.speaker} disabled={saving}>
      <legend>{label}</legend>
      <p><button className={styles.timestamp} type="button" onClick={() => play(sample.startSec, sample.endSec)}>
        {tr("Listen", "回听")} {formatTime(sample.startSec)}
      </button> {sample.text}</p>
      {row.suggestions.map(s => <p key={s.name}>
        <button className="dm-link" type="button" onClick={() => rename(key, s.name)}>{tr("Use", "采用")} {s.name}</button>
        {" · "}{formatTime(s.startSec)} “{s.evidence}”
      </p>)}
      <input className="dm-field" aria-label={label} maxLength={80} value={names[key]}
        placeholder={tr("Name (optional)", "姓名（选填）")} onChange={event => rename(key, event.target.value)} />
    </fieldset>;
  }

  const other = rows.filter(row => !row.uncertain);
  return <section className={styles.recovery} aria-labelledby="speakers-heading">
    <h2 className="dm-section-title" id="speakers-heading">{tr("Confirm speakers", "确认发言人")}</h2>
    <p>{tr("Check the suggestions or enter names. Leave a name blank to keep the speaker number.",
      "请核对建议或填写姓名。留空会保留发言人编号。")}</p>
    <audio ref={audio} preload="metadata" src={path + "/audio"} onTimeUpdate={({ currentTarget }) => {
      if (currentTarget.currentTime >= stop.current) currentTarget.pause();
    }} />
    {rows.filter(row => row.uncertain).map(speaker)}
    {!!other.length && <details><summary>{tr("Other speakers", "其他发言人")} ({other.length})</summary>{other.map(speaker)}</details>}
    {error && <p role="alert">{error}</p>}
    <div className={styles.actions}>
      <button className="dm-primary" type="button" disabled={saving} onClick={() => void save(true)}>{tr("Confirm and generate", "确认并生成")}</button>
      <button className="dm-link" type="button" disabled={saving} onClick={() => void save(false)}>{tr("Save for later", "稍后确认")}</button>
    </div>
  </section>;
}
