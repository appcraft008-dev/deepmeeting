import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import readerCopy from "./readerCopy.json";
import { useI18n } from "@/lib/i18n";
import { parseNames, type SpeakerReview, type SpeakerRow } from "@/lib/speakerReview";
import { formatTime } from "./ResultMinutes";
import MinutesLanguage from "./MinutesLanguage";
import styles from "./result.module.css";

export default function SpeakerReviewPanel({ review, path, refresh }: {
  review: SpeakerReview; path: string; refresh: () => Promise<void>;
}) {
  const reader = readerCopy[useI18n().locale];
  const router = useRouter();
  const { rows, token } = review;
  const draft = path + ":" + token;
  const [names, setNames] = useState<Record<string, string>>(() => {
    const initial = Object.fromEntries(rows.map(row => [row.key, row.name]));
    try { return parseNames(rows, JSON.parse(sessionStorage.getItem(draft) || "null")) || initial; }
    catch { return initial; }
  });
  const [outputLang, setOutputLang] = useState(review.outputLang);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<keyof typeof reader | "">("");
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
        body: JSON.stringify({ token, names, confirm, outputLang }),
      });
      if (result.status === 409) {
        setError("reviewChanged");
        return;
      }
      if (!result.ok) throw new Error();
      try { sessionStorage.removeItem(draft); } catch { /* Device storage disabled */ }
      if (confirm) await refresh();
      else router.push("/");
    } catch {
      setError("saveError");
    } finally {
      setSaving(false);
    }
  }

  function play(start: number, end: number) {
    const player = audio.current!;
    player.currentTime = start;
    stop.current = Math.min(end, start + 8);
    void player.play().catch(() => setError("audioError"));
  }

  function speaker(row: SpeakerRow) {
    const { key, sample } = row;
    const label = reader.speaker.replace("{number}", key.slice("Speaker ".length));
    return <fieldset key={key} className={styles.speaker} disabled={saving}>
      <legend>{label}</legend>
      <p><button className={styles.timestamp} type="button" onClick={() => play(sample.startSec, sample.endSec)}>
        {reader.listen} {formatTime(sample.startSec)}
      </button> {sample.text}</p>
      {row.suggestions.map(s => <p key={s.name}>
        <button className="dm-link" type="button" onClick={() => rename(key, s.name)}>{reader.useName} {s.name}</button>
        {" · "}{formatTime(s.startSec)} “{s.evidence}”
      </p>)}
      <input className="dm-field" aria-label={label} maxLength={80} value={names[key]}
        placeholder={reader.optionalName} onChange={event => rename(key, event.target.value)} />
    </fieldset>;
  }

  const other = rows.filter(row => !row.uncertain);
  return <section className={styles.recovery} aria-labelledby="speakers-heading">
    <h2 className="dm-section-title" id="speakers-heading">{reader.review}</h2>
    <p>{reader.reviewHint}</p>
    <audio ref={audio} preload="metadata" src={path + "/audio"} onTimeUpdate={({ currentTarget }) => {
      if (currentTarget.currentTime >= stop.current) currentTarget.pause();
    }} />
    {rows.filter(row => row.uncertain).map(speaker)}
    {!!other.length && <details><summary>{reader.other} ({other.length})</summary>{other.map(speaker)}</details>}
    <MinutesLanguage initial={review.outputLang} onChange={setOutputLang} />
    {error && <p role="alert">{reader[error]}</p>}
    <div className={styles.actions}>
      <button className="dm-primary" type="button" disabled={saving} onClick={() => void save(true)}>{reader.confirm}</button>
      <button className="dm-link" type="button" disabled={saving} onClick={() => void save(false)}>{reader.later}</button>
    </div>
  </section>;
}
