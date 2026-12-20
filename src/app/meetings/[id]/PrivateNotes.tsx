import { useEffect, useRef, useState } from "react";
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
  const zh = useI18n().lang === "zh";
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
    {zh ? "读取笔记失败，重试" : "Could not load notes. Retry"}</button>;
  if (!note) return <p role="status">{zh ? "正在读取笔记…" : "Loading notes…"}</p>;
  return <Editor {...props} note={note} />;
}

function Editor({ note, path, local, time, play, quote, clearQuote, onDirty }: Props & { note: Note }) {
  const zh = useI18n().lang === "zh";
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
      <h2 className="dm-section-title" id="notes-heading">{zh ? "私人笔记" : "Private notes"}</h2>
      {status}
    </div>
    <p className="text-sm text-dm-muted">{zh ? "仅自己可见。不会加入 AI 总结、会议导出或分享。" : "Only you can see these. Excluded from AI, meeting exports and sharing."}</p>
    {local && <details>
      <summary>{zh ? "录音笔记与标记 · 仅本机" : "Recording notes and marks · This device only"}</summary>
      <RecordingNotes item={local} locale={zh ? "zh-CN" : "en"} />
      {(local.notes || local.marks.length > 0) && <button className="dm-button" onClick={() =>
        append([local.notes,...local.marks.map(t => "{{t:"+t+"}}")].filter(Boolean).join("\n"))}>
        {zh ? "导入账号私人笔记" : "Import into private account notes"}</button>}
    </details>}
    {quote && <blockquote className={styles.minutesCallout}>
      {quote}
      <button className="dm-button" onClick={() => { append("> " + quote); clearQuote(); }}>{zh ? "插入引用" : "Insert quote"}</button>
      <button className="dm-link" onClick={clearQuote}>{zh ? "取消" : "Cancel"}</button>
    </blockquote>}
    <div className={styles.actions}>
      <button className="dm-button" onClick={() => setPreview(!preview)}>{preview ? (zh ? "编辑" : "Edit") : (zh ? "预览" : "Preview")}</button>
      {!preview && <button className="dm-button" onClick={bold}><strong>{zh ? "加粗" : "Bold"}</strong></button>}
      <button className="dm-button" onClick={() => append("- [ ] ")}>{zh ? "添加待办" : "Add task"}</button>
      {time >= 0 && <button className="dm-button" onClick={() => append("{{t:"+Math.floor(time)+"}} ")}>{zh ? "标记" : "Bookmark"} {formatTime(time)}</button>}
      <button className="dm-link" disabled={!text} onClick={download}>{zh ? "单独导出笔记" : "Export notes"}</button>
    </div>
    {!preview ? <textarea className={styles.draft} ref={input} aria-label={zh ? "笔记正文" : "Note text"}
      placeholder={zh ? "记下想法或待办…" : "Write down an idea or a task…"}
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
      <h3>{zh ? "书签" : "Bookmarks"}</h3>
      {marks.map(([marker, seconds], i) => <button key={marker+i} className={styles.timestamp} disabled={!play}
        onClick={() => play?.(Number(seconds))}>{formatTime(Number(seconds))}</button>)}
    </div>}
  </section>;
}
