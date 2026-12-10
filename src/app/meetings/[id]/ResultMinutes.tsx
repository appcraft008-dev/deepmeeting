import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { buildSentenceRefs, type MinutesJson } from "@/lib/minutesModes";
import type { EditableTranscriptSegment } from "@/lib/transcriptSegments";
import styles from "./result.module.css";

export function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

export default function ResultMinutes({
  minutes, text, segments, onListen,
}: {
  minutes?: MinutesJson;
  text?: string;
  segments: EditableTranscriptSegment[];
  onListen?: (start: number) => void;
}) {
  const { lang } = useI18n();
  const [openRef, setOpenRef] = useState<string | null>(null);
  const quotes = useMemo(() => new Map(
    buildSentenceRefs(segments, { maxSentences: 800 }).map((quote) => [quote.key, quote]),
  ), [segments]);

  if (!Array.isArray(minutes?.sections) || !minutes.sections.length) {
    return <div className={styles.minutesText}>{text || (lang === "zh" ? "暂无会议纪要。" : "Minutes aren’t available yet.")}</div>;
  }

  return (
    <div className={styles.minutesSections}>
      {minutes.sections.map((section) => (
        <section key={section.key}>
          <h3>{section.title}</h3>
          <ul>
            {section.items.map((item) => {
              const key = `${section.key}:${item.id}`;
              const references = (item.refs || []).slice(0, 3);
              const first = references[0];
              return (
                <li key={key}>
                  <p>{item.text}</p>
                  {first && (
                    <div className={styles.evidence}>
                      {onListen && <button type="button" className={styles.timestamp} onClick={() => onListen(first.fromSec)} aria-label={lang === "zh" ? `播放依据 ${formatTime(first.fromSec)}` : `Play evidence at ${formatTime(first.fromSec)}`}>
                        {formatTime(first.fromSec)}–{formatTime(first.toSec)}
                      </button>}
                      <button type="button" className="dm-link" aria-expanded={openRef === key} onClick={() => setOpenRef(openRef === key ? null : key)}>
                        {lang === "zh" ? "引文" : "Quotes"}
                      </button>
                    </div>
                  )}
                  {openRef === key && (
                    <div className={styles.quotes}>
                      {references.flatMap((ref) => ref.sentenceKeys).slice(0, 5).map((quoteKey) => {
                        const quote = quotes.get(quoteKey);
                        return quote && <blockquote key={quoteKey}><strong>{quote.speaker} · {formatTime(quote.startSec)}</strong> {quote.text}</blockquote>;
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
