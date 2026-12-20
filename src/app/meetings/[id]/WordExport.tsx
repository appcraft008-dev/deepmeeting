import { useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import styles from "./result.module.css";

type View = "minutes" | "brief" | "transcript";

export default function WordExport({ path, view, hasBrief, disabled }: {
  path: string; view: View; hasBrief: boolean; disabled: boolean;
}) {
  const zh = useI18n().lang === "zh";
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const choices = {
    minutes: [zh ? "纪要" : "Minutes", "/minutes.docx"],
    brief: [zh ? "总结" : "Summary", "/minutes.docx?content=summary"],
    transcript: [zh ? "逐字稿" : "Transcript", "/transcript.docx"],
  };
  return <div className={styles.export} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === "Escape") { setOpen(false); toggle.current?.focus(); }
  }}>
    {disabled ? <button className="dm-button" disabled>{zh ? "等待保存" : "Awaiting save"}</button> :
      <a className="dm-button" href={path + choices[view][1]} download>{zh ? "导出" : "Export "}{choices[view][0]} · Word</a>}
    <button ref={toggle} type="button" className="dm-button" disabled={disabled}
      aria-label={zh ? "选择导出内容" : "Choose export content"} aria-expanded={open} onClick={() => setOpen(!open)}>⌄</button>
    {open && !disabled && <div>
      {Object.entries(choices).map(([key,[label,suffix]]) => (key !== "brief" || hasBrief) &&
        <a key={key} href={path + suffix} download onClick={() => setOpen(false)}>{label} · Word</a>)}
    </div>}
  </div>;
}
