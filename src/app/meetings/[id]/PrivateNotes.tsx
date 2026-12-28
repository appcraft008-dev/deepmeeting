import { useEffect, useRef, useState } from "react";
import readerCopy from "./readerCopy.json";
import { useI18n } from "@/lib/i18n";
import type { Recording } from "@/lib/localRecording";
import { minutesEmphasis, minutesExportText } from "@/lib/minutesBlocks";
import { RecordingNotes } from "../../LocalRecorder";
import { formatTime } from "./ResultMinutes";
import { useDraft } from "./useDraft";
import styles from "./result.module.css";

type Props = {
  path: string; local?: Recording; time: number; play?: (time: number) => void;
  onDirty: (dirty: boolean) => void;
  quote: string; clearQuote: () => void;
};
type Note = { content: string; revision: number };

export default function PrivateNotes(props: Props) {
  const [note, setNote] = useState<Note>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { locale } = useI18n();
  const reader = readerCopy[locale];
  useEffect(() => {
    const controller = new AbortController();
    fetch(props.path + "/notes", { cache: "no-store", signal: controller.signal }).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!controller.signal.aborted) setNote(data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [props.path, attempt]);
  if (error) return <button className="dm-button" onClick={() => { setError(false); setAttempt(attempt + 1); }}>
    {reader.loadError}</button>;
  if (!note) return <p role="status">{reader.loading}</p>;
  return <Editor {...props} note={note} />;
}

function Editor({ note, path, local, time, play, quote, clearQuote, onDirty }: Props & { note: Note }) {
  const { locale } = useI18n();
  const reader = readerCopy[locale];
  const { text, setText, dirty, status } = useDraft(path + "/notes", note.content, note.revision);
  const input = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  function append(value: string) {
    setText(current => current ? current + "\n" + value : value);
    setPreview(false);
  }
  function bold() {
    const el = input.current!;
    const start = el.selectionStart, end = el.selectionEnd;
    setText(text.slice(0,start) + "**" + text.slice(start,end) + "**" + text.slice(end));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start+2,end+2); });
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([minutesExportText(text)], { type: "text/markdown;charset=utf-8" }));
    link.download = "private-notes.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const lines = text.split("\n");
  const marks = [...text.matchAll(/\{\{t:(\d+(?:\.\d+)?)\}\}/g)];
  return <section className={styles.minutes} aria-labelledby="notes-heading">
    <div className={styles.sectionHeading}>
      <h2 className="dm-section-title" id="notes-heading">{reader.notes}</h2>
      {status}
    </div>
    <p className="text-sm text-dm-muted">{reader.privacy}</p>
    {local && <details>
      <summary>{reader.local}</summary>
      <RecordingNotes item={local} locale={locale} />
      {(local.notes || local.marks.length > 0) && <button className="dm-button" onClick={() =>
        append([local.notes,...local.marks.map(t => "{{t:"+t+"}}")].filter(Boolean).join("\n"))}>
        {reader.importNotes}</button>}
    </details>}
    {quote && <blockquote className={styles.minutesCallout}>
      {quote}
      <button className="dm-button" onClick={() => { append("> " + quote); clearQuote(); }}>{reader.quote}</button>
      <button className="dm-link" onClick={clearQuote}>{reader.cancel}</button>
    </blockquote>}
    <div className={styles.actions}>
      <button className="dm-button" onClick={() => setPreview(!preview)}>{preview ? reader.edit : reader.preview}</button>
      {!preview && <button className="dm-button" onClick={bold}><strong>{reader.bold}</strong></button>}
      <button className="dm-button" onClick={() => append("- [ ] ")}>{reader.task}</button>
      {time >= 0 && <button className="dm-button" onClick={() => append("{{t:"+Math.floor(time)+"}} ")}>{reader.mark} {formatTime(time)}</button>}
      <button className="dm-link" disabled={!text} onClick={download}>{reader.exportNotes}</button>
    </div>
    {!preview ? <textarea className={styles.draft} ref={input} aria-label={reader.noteText}
      placeholder={reader.placeholder}
      value={text} maxLength={200000} onChange={event => setText(event.target.value)} />
      : <div className={styles.minutesText}>{lines.map((line,i) => {
        const task = /^- \[([ x])\] /.exec(line);
        const body = minutesEmphasis(minutesExportText(line.slice(task?.[0].length || 0))).map((part,j) =>
          part.bold ? <strong key={j}>{part.text}</strong> : part.text);
        if (line.startsWith("> ")) return <blockquote className={styles.minutesCallout} key={i}>{body}</blockquote>;
        return <p key={i}>{task ? <label><input type="checkbox" checked={task[1] === "x"} onChange={() => {
          lines[i] = (task[1] === "x" ? "- [ ] " : "- [x] ") + line.slice(6);
          setText(lines.join("\n"));
        }} /> {body}</label> : body}</p>;
      })}</div>}
    {!!marks.length && <div className={styles.actions}>
      <h3>{reader.marks}</h3>
      {marks.map(([marker, seconds], i) => <button key={marker+i} className={styles.timestamp} disabled={!play}
        onClick={() => play?.(Number(seconds))}>{formatTime(Number(seconds))}</button>)}
    </div>}
  </section>;
}
