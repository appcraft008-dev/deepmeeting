import { forgetFile, uploadBatchFile } from "@/lib/batchRecovery";
import { useState } from "react";
import { canPayTopUp, allocateBatch, defaultSelection, type Balance } from "@/lib/batch";
import type { Language } from "@/lib/workspaceLanguage";
import copy from "./batchCopy.json";
import workspace from "./workspaceCopy.json";
import quota from "./quotaCopy.json";
import s from "./workspace.module.css";

type Entry = { file: File; key: string; minutes: number; checked: boolean; id?: string; failed?: boolean };

async function measure(file: File) {
  const audio = new Audio();
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      audio.onloadedmetadata = () => resolve();
      audio.onerror = reject;
      audio.preload = "metadata";
      audio.src = url;
    });
    return Number.isFinite(audio.duration) ? Math.ceil(audio.duration / 60) : 0;
  } catch { return 0; }
  finally { URL.revokeObjectURL(url); }
}

export default function BatchUpload({ owner, locale, initial, single, accept, onBusy }: {
  owner: string; locale: Language; initial: Balance; single: (file: File) => void; accept: string; onBusy: (busy: boolean) => void;
}) {
  const [balance, setBalance] = useState(initial);
  const [files, setFiles] = useState<Entry[]>([]);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = copy[locale], w = workspace[locale], q = quota[locale];
  const short = files.reduce((n,f) => n + f.minutes, 0) > balance.free;
  const selected = files.filter(f => f.minutes && (!short || f.checked));
  const minutes = selected.map(f => f.minutes);
  const total = minutes.reduce((a,b) => a+b, 0);
  const parts = allocateBatch(minutes,balance);
  const extra = Math.max(0, total - balance.free);
  const amount = new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"}).format(extra * (balance.rate ?? 0) / 100);
  const time = (n: number) => new Intl.NumberFormat(locale,{style:"unit",unit:"minute"}).format(n);
  function working(value: boolean) { setBusy(value); onBusy(value); }
  async function add(list: File[]) {
    if (!list.length || busy) return;
    if (!files.length && list.length === 1) return single(list[0]);
    working(true);
    const durations = await Promise.all(list.map(measure));
    const checks = defaultSelection(durations, balance.free - total);
    setFiles([...files,...list.map((file,i)=>({file,key:crypto.randomUUID(),minutes:durations[i],checked:checks[i]}))]);
    working(false);
  }
  async function submit() {
    working(true);
    setError("");
    const next = new Map<string,Entry>();
    try {
      for (const f of selected) {
        if (f.id) { next.set(f.key,f); continue; }
        const result = await uploadBatchFile({owner,key:f.key,file:f.file});
        if (!result.id && !result.saved) setError(w.local+" · "+w.unavailable);
        next.set(f.key,{...f,id:result.id,failed:!result.id});
        setFiles(files.map(item=>next.get(item.key) ?? item));
      }
      const ids = [...next.values()].map(f=>f.id);
      if (ids.some(id=>!id)) { setReview(false); return; }
      const res = await fetch("/api/meetings/batch",{method:"POST",body:JSON.stringify({owner,ids,minutes,...balance})});
      const data = await res.json();
      if (res.ok) { location.assign(data.url || "/my-meetings"); return; }
      if (data.balance) {
        setBalance(data.balance);
        setFiles(files.map(f=>next.has(f.key) ? {...next.get(f.key)!,minutes:data.minutes[selected.indexOf(f)]} : f));
        setError(t.review);
      } else setError(w.failed);
      setReview(false);
    } catch { setError(w.failed); }
    finally { working(false); }
  }
  return <section className={s.batch}>
    {!review && <>
      <label className={s.drop} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault(); void add([...e.dataTransfer.files]);}}>
        {w.dropFiles}
        <small>{w["share.audio"]} · MP3 · M4A · WAV · OGG · WebM · FLAC</small>
        <span className={s.primary}>{w.pickFiles}</span>
        <input type="file" multiple accept={accept} disabled={busy} onChange={e=>{void add([...e.target.files ?? []]);e.target.value="";}}/>
      </label>
      {short && <><p>{t.skip}</p><button disabled={busy} onClick={()=>setFiles(files.map(f=>({...f,checked:true})))}>{t.all}</button></>}
    </>}
    {(review ? selected : files).map((f,i)=><div key={f.key}>
      {short && !review && <input type="checkbox" aria-label={f.file.name} disabled={busy || !f.minutes}
        checked={f.checked} onChange={()=>setFiles(files.map(a=>a===f ? {...f,checked:!f.checked} : a))}/>}
      <span>{f.file.name}<small>{Math.ceil(f.file.size/1024)} KB · {f.minutes ? time(f.minutes) : w.unavailable}
        {f.failed && " · "+w["capture.failed"]}{f.id && " ✓"}{review && " · "+q.extra+" "+time(parts[i].extra)}</small></span>
      {!review && <button aria-label={t.remove+" "+f.file.name} disabled={busy} onClick={()=>{
        if (f.failed) void forgetFile(owner,f.key).catch(()=>{});
        setFiles(files.filter(a=>a!==f));
      }}>×</button>}
    </div>)}
    {files.length>0 && <>
      <p aria-live="polite">{q.duration} · {time(total)}<br/>{q.left.replace("{n}",String(balance.free))} · {q.extra} {time(extra)}</p>
      {review && <p>{q.due} · {amount}<br/>{q.only}</p>}
      {error && <p role="alert">{error}</p>}
      {!!extra && !canPayTopUp(extra,balance.rate) && <p role="status">{w.unavailable}</p>}
      <button className={s.primary} disabled={busy || !total || files.some(f=>!f.minutes) || (!!extra && !canPayTopUp(extra, balance.rate))}
        onClick={()=>extra && !review ? setReview(true) : submit()}>
        {busy ? w["capture.uploading"] : review ? q.pay+" · "+amount : extra ? q.confirm : selected.some(f=>f.failed) ? t.retry : w["common.upload"]}
      </button>
      {review && <button disabled={busy} onClick={()=>setReview(false)}>{q.back}</button>}
    </>}
  </section>;
}
