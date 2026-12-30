import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import transcriptCopy from "./transcriptCopy.json";
import { useI18n } from "@/lib/i18n";
import { actionCsv, exportLayout, plainText, subtitles, type Layout } from "@/lib/launchExport";
import { minutesExportText } from "@/lib/minutesBlocks";
import { transcriptText } from "@/lib/meetingShare";
import type { EditableTranscriptSegment } from "@/lib/transcriptSegments";
import copy from "../../launchCopy.json";
import styles from "./result.module.css";

type View = "minutes" | "brief" | "transcript";
const formats = {
  minutes: ["Word","PDF","TXT","Markdown"],
  brief: ["Word","PDF","TXT","Markdown"],
  transcript: ["Word","TXT","Markdown","SRT","VTT"],
};
const defaults = exportLayout(new URLSearchParams());
function presetLayout(key?: string, custom?: string): Layout {
  if (key === "custom" && custom) return JSON.parse(custom);
  if (key === "formal") return { ...defaults, margin:25, size:12, line:1.5, pages:true };
  if (key === "compact") return { ...defaults, margin:12, size:10, line:1 };
  return defaults;
}

export default function WordExport({ preset, path, view, minutes, brief, segments, title, disabled }: {
  preset?: string; path: string; view: View; minutes: string; brief?: string; segments: EditableTranscriptSegment[]; title: string; disabled: boolean;
}) {
  const { locale } = useI18n();
  const t = copy[locale];
  const {data: session, update} = useSession();
  const account = session?.user;
  const initial = presetLayout(preset,account?.customLayout);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState(view);
  const [layout, setLayout] = useState(initial);
  const [preferred, setPreferred] = useState(() => {
    try { return localStorage.getItem("dm.export.format") || "Word"; } catch { return "Word"; }
  });
  const [copies,setCopies] = useState<Partial<Record<View,string>>>({});
  const [editing,setEditing] = useState(false);
  const [template,setTemplate] = useState<Layout>();
  const [advanced,setAdvanced] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const labels = { minutes:t["meeting.minutes"], brief:t["trial.summary"], transcript:t["meeting.transcript"] };
  const views: View[] = brief ? ["minutes","brief","transcript"] : ["minutes","transcript"];
  const csv = view === "minutes" && (open || preferred === "CSV") ? actionCsv(minutes) : "";
  const available = csv ? [...formats[view],"CSV"] : formats[view];
  const active = available.includes(preferred) ? preferred : "Word";
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function url(kind: View, format: string, custom = false) {
    const params = new URLSearchParams();
    if (kind === "brief") params.set("content","summary");
    for (const [key,value] of Object.entries(custom ? layout : preset && preset !== "normal" ? initial : {})) {
      params.set(key,typeof value === "boolean" ? String(Number(value)) : String(value));
    }
    return path + (kind === "transcript" ? "/transcript" : "/minutes") + (format === "PDF" ? ".pdf" : ".docx")
      + (params.size ? "?" + params : "");
  }
  function remember(format: string) {
    setPreferred(format);
    try { localStorage.setItem("dm.export.format",format); } catch { /* Session only. */ }
    setOpen(false);
  }
  function saveFile(blob: Blob, kind: View, extension: string) {
    const link = document.createElement("a");
    link.download = title+"."+kind+"."+extension;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),30000);
  }
  function download(kind: View, format: string, label: string, custom = false) {
    if (format === "Word" || format === "PDF") return <a key={kind+format} className="dm-button" download
      href={url(kind,format,custom)} onClick={() => remember(format)}>{label}</a>;
    return <button key={format} className="dm-button" onClick={() => {
      const text = kind === "transcript" ? transcriptText(segments) : kind === "brief" ? brief! : minutes;
      const data = format === "CSV" ? csv : format === "SRT" || format === "VTT" ? subtitles(segments,format === "SRT" ? "srt" : "vtt") :
        kind === "transcript" ? text : format === "TXT" ? plainText(text) : minutesExportText(text);
      const type = format==="CSV" ? "text/csv" : "text/plain";
      saveFile(new Blob([data],{type:type+";charset=utf-8"}), kind, format==="Markdown"?"md":format.toLowerCase());
      remember(format);
    }}>{label}</button>;
  }
  const text = !advanced ? "" : copies[current] ?? (current === "transcript" ? transcriptText(segments) : current === "brief" ? brief ?? "" : minutes);
  async function renderCopy(format: "Word" | "PDF", show = false) {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(url(current,format,true),{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({content:text}),
      });
      if (!response.ok || (format === "PDF" && !response.headers.get("content-type")?.startsWith("application/pdf"))) throw new Error();
      const blob = await response.blob();
      if (!dialog.current?.open) return;
      if (show) {
        setEditing(false);
        setPreview(URL.createObjectURL(blob));
      } else {
        saveFile(blob,current,format==="PDF"?"pdf":"docx");
        remember(format);
      }
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  async function saveTemplate() {
    setBusy(true);
    setError(false);
    try {
      const customLayout = new URL(url("minutes","Word",true),location.origin).search;
      if (account) {
        const response = await fetch("/api/preferences", {
          method:"PUT", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({owner:account.id,customLayout}),
        });
        if (!response.ok) throw new Error();
        await update();
      } else localStorage.setItem("dm.export.template",customLayout);
      setTemplate(layout);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  const fields = { font:["Arial","Times New Roman"], paper:["A4","Letter"], margin:[12,16,20,25], size:[10,11,12,14], line:[1,1.15,1.5,2] };
  const names = { font:t["options.font"], paper:t["options.paper"], margin:t["options.margin"]+" (mm)", size:t["options.size"]+" (pt)", line:t["options.spacing"] };
  return <div className={styles.export} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === "Escape" && open) { setOpen(false); toggle.current?.focus(); }
  }}>
    {disabled ? <button className="dm-button" disabled>{transcriptCopy[locale].waitSave}</button> :
      download(view,active,t["meeting.export"]+" "+labels[view]+" · "+active)}
    <button ref={toggle} type="button" className="dm-button" disabled={disabled}
      aria-label={locale === "en" ? "Choose export content" : t["meeting.export"]+" · "+t["export.content"]}
      aria-expanded={open} onClick={() => setOpen(!open)}>⌄</button>
    {open && !disabled && <div>
      {available.map(format => download(view,format,format))}
      <button className="dm-primary" onClick={() => {
        try {
          if (account) setTemplate(account.customLayout ? JSON.parse(account.customLayout) : undefined);
          else {
            const saved = localStorage.getItem("dm.export.template");
            if (saved) setTemplate(exportLayout(new URLSearchParams(saved)));
          }
        } catch { /* Device storage disabled */ }
        setLayout(initial);
        setAdvanced(true); setCurrent(view); setOpen(false); setError(false); toggle.current?.focus(); dialog.current?.showModal();
      }}>{t["export.advanced"]}</button>
      {views.filter(kind=>kind!==view).map(kind=>download(kind,"Word",labels[kind]+" · Word"))}
    </div>}
    <dialog ref={dialog} className={styles.layoutDialog} aria-labelledby="export-heading"
      onClose={() => {setAdvanced(false); setCopies({}); setEditing(false); setPreview(""); toggle.current?.focus();}}>
      {advanced && <><header><h2 id="export-heading">{t["export.advanced"]}</h2>
        <button className="dm-button" onClick={()=>dialog.current?.close()}>{t["common.close"]}</button></header>
      <fieldset disabled={busy || disabled} onChange={()=>{setPreview(""); setError(false);}}>
        <label>{t["export.content"]}<select value={current} onChange={e=>{setEditing(false);setCurrent(e.target.value as View);}}>
          {views.map(kind=><option key={kind} value={kind}>{labels[kind]}</option>)}
        </select></label>
        <div className={styles.actions}>{(["normal","formal","compact"] as const).map(key=>
          <button className="dm-button" key={key} onClick={()=>{
            setPreview(""); setLayout(presetLayout(key));
          }}>{t["export."+key as keyof typeof t]}</button>)}</div>
        {(Object.keys(fields) as (keyof typeof fields)[]).map(key=>
          <label key={key}>{names[key]}<select name={key} value={layout[key]}
            onChange={e=>setLayout({...layout,[key]:key==="paper" || key==="font"?e.target.value:Number(e.target.value)})}>
            {fields[key].map(v=><option key={v}>{v}</option>)}
          </select></label>)}
        {(["stamps","pages"] as const).map(key=><label key={key}>{key==="pages"?t["options.pages"]:t["export.stamps"]}
          <input type="checkbox" checked={layout[key]} onChange={e=>setLayout({...layout,[key]:e.target.checked})}/></label>)}
        <div className={styles.actions}>
          <button className="dm-button" onClick={saveTemplate}>{t["export.save"]}</button>
          {template && <button className="dm-button" onClick={()=>{setLayout(template);setPreview("");}}>{t["export.custom"]}</button>}
        </div>
        {current!=="transcript" && <button className="dm-button" disabled={!text.trim()} onClick={()=>renderCopy("PDF",true)}>{busy?"…":t["export.preview"]+" · PDF"}</button>}
        {error && <p role="alert">{t["status.network"]}</p>}
        {!disabled && <div className={styles.actions}>{current==="transcript" ? download(current,"Word","↓ Word",true) :
          (["Word","PDF"] as const).map(format=><button key={format} className="dm-primary"
            disabled={!text.trim()} onClick={()=>renderCopy(format)}>↓ {format}</button>)}</div>}
      </fieldset>
      <div className={styles.proof}>
        {current!=="transcript" && <button className="dm-link" disabled={busy} onClick={()=>{setPreview("");setEditing(!editing);}}>
          {editing ? t["export.preview"] : t["export.edit"]}
        </button>}
        {preview ? <iframe title={t["export.preview"]} src={preview}/> :
          editing ? <textarea aria-label={t["export.content"]} disabled={busy} maxLength={500000} className="dm-field"
            value={text} onChange={e=>setCopies({...copies,[current]:e.target.value})}/> :
          <article onClick={()=>{if (current!=="transcript" && !busy) setEditing(true);}} style={{padding:layout.margin+"mm",fontSize:layout.size+"pt",lineHeight:layout.line,fontFamily:layout.font}}>
            <strong>{title}</strong>{"\n\n"}{current==="transcript" ? text : plainText(layout.stamps ? text : text.replace(/\{\{t:[\d.]+\}\}/g,""))}
          </article>}
      </div></>}
    </dialog>
  </div>;
}
