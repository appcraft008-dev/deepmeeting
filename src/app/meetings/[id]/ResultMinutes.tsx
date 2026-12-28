import { useMemo, useState } from "react";
import readerCopy from "./readerCopy.json";
import { useI18n } from "@/lib/i18n";
import { buildSentenceRefs, type MinutesJson } from "@/lib/minutesModes";
import { minutesEmphasis, parseMinutesBlocks } from "@/lib/minutesBlocks";
import type { EditableTranscriptSegment } from "@/lib/transcriptSegments";
import styles from "./result.module.css";

export function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

export default function ResultMinutes({
  minutes, text, segments, onListen, outline,
}: {
  outline?: boolean;
  minutes?: MinutesJson;
  text?: string;
  segments: EditableTranscriptSegment[];
  onListen?: (start: number) => void;
}) {
  const reader = readerCopy[useI18n().locale];
  const [openRef, setOpenRef] = useState<string | null>(null);
  const quotes = useMemo(() => new Map(
    buildSentenceRefs(segments, { maxSentences: 800 }).map((quote) => [quote.key, quote]),
  ), [segments]);

  if (!Array.isArray(minutes?.sections) || !minutes.sections.length) {
    if (!text) return <div className={styles.minutesText}>{reader.noMinutes}</div>;
    if (!/^#{1,4}\s/m.test(text) && !text.includes("{{t:")) return <div className={styles.minutesText}>{text}</div>;
    function renderText(value: string) {
      return value.split(/\{\{t:(\d+(?:\.\d+)?)\}\}/).map((part, index) => {
        if (index % 2 === 0) return minutesEmphasis(part).map(({ text, bold }, offset) =>
          bold ? <strong key={`${index}:${offset}`}>{text}</strong> : text);
        const time = Number(part);
        if (!onListen) return <span key={index}>{formatTime(time)}</span>;
        if (!segments.some((segment) => time >= segment.startSec && time < segment.endSec)) return null;
        return <button key={index} type="button" className={styles.timestamp} onClick={() => onListen(time)}
          aria-label={reader.evidence.replace("{time}", formatTime(time))}>{formatTime(time)}</button>;
      });
    }
    const blocks = parseMinutesBlocks(text);
    const sections: { title?: string; content: typeof blocks }[] = [{ content: [] }];
    for (const block of blocks) {
      if (block.kind === "heading") sections.push({ title: block.text, content: [] });
      else sections.at(-1)!.content.push(block);
    }
    function renderBlocks(content: typeof blocks) {
      return content.map((block, index) => {
        if (block.kind === "table") {
          return <div key={index} className={styles.minutesTable}>
            <table>
              <thead><tr>{block.headers.map((header, i) => <th key={i} scope="col">{renderText(header)}</th>)}</tr></thead>
              <tbody>{block.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{renderText(cell)}</td>)}</tr>)}</tbody>
            </table>
          </div>;
        }
        if (block.kind === "subheading") return <h4 key={index}>{renderText(block.text)}</h4>;
        if (block.kind === "quote") return <blockquote key={index} className={styles.minutesCallout}>{renderText(block.text)}</blockquote>;
        if (block.kind === "bullet") {
          return <p key={index} className={styles.minutesBullet} style={{ marginInlineStart: `${block.indent ?? 0}rem` }}>{renderText(block.text)}</p>;
        }
        return <p key={index}>{renderText(block.text)}</p>;
      });
    }
    return <div className={styles.minutesDocument}>
      {outline && sections.length > 2 && <nav className={styles.jump} aria-label={reader.outline}>
        <strong>{reader.outline}</strong>
        {sections.map(({ title }, index) => title && <button key={index} onClick={event => {
          const chapter = event.currentTarget.closest("nav")?.parentElement?.querySelectorAll("details")[index - 1];
          if (chapter) {
            chapter.open = true;
            chapter.querySelector("summary")?.focus({ preventScroll: true });
            chapter.scrollIntoView();
          }
        }}>{title} ↓</button>)}
      </nav>}
      {sections.map(({ title, content }, index) => title
        ? <details key={index} data-chapter open className={styles.chapter}>
            <summary>{renderText(title)}</summary>
            <div className={styles.minutesDocument}>{renderBlocks(content)}</div>
          </details>
        : renderBlocks(content))}
    </div>;
  }

  return (
    <div className={styles.minutesSections}>
      {minutes.sections.map((section) => (
        <section key={section.key}>
          <h3 tabIndex={-1}>{section.title}</h3>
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
                      {onListen && <button type="button" className={styles.timestamp} onClick={() => onListen(first.fromSec)} aria-label={reader.evidence.replace("{time}", formatTime(first.fromSec))}>
                        {formatTime(first.fromSec)}–{formatTime(first.toSec)}
                      </button>}
                      <button type="button" className="dm-link" aria-expanded={openRef === key} onClick={() => setOpenRef(openRef === key ? null : key)}>
                        {reader.quotes}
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
