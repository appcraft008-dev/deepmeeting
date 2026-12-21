"use client";

import { forgetFile, pendingFiles, uploadBatchFile, type PendingFile } from "@/lib/batchRecovery";
import { hasFullResults } from "@/lib/meetingPayments";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRecorder } from "../LocalRecorder";
import libraryCopy from "./libraryCopy.json";
import launchCopy from "../launchCopy.json";
import styles from "./library.module.css";
import MeetingSave from "../MeetingSave";
import { useI18n } from "@/lib/i18n";

type MeetingRow = {
  id: string;
  title: string;
  favorite: boolean;
  organization?: {folder:string; tags:string};
  durationMinutes: number | null;
  status: string;
  batchId?: string;
  createdAt: string;
  archivedAt: string | null;
  payStatus: string;
  saved: boolean;
  canSave: boolean;
};

function stateOf(meeting: MeetingRow) {
  if (meeting.status === "QUOTA_REQUIRED") return "quota";
  if (meeting.status === "QUOTA_PENDING") return "pending";
  if (meeting.status === "SPEAKER_REVIEW") return "review";
  if (meeting.status === "ERROR" || meeting.status === "FAILED") return "failed";
  if (meeting.status === "PREVIEW_EXPIRED") return "expired";
  if (meeting.status === "PREVIEW_LIMIT") return "previewUnavailable";
  if (["DONE", "BRIEF_READY"].includes(meeting.status) && hasFullResults(meeting.payStatus)) return "ready";
  if (hasFullResults(meeting.payStatus)) return "preparing";
  if (meeting.status === "PREVIEW_DONE" || meeting.status === "DONE") return "preview";
  return "processing";
}

export default function MeetingsLibrary({ timeZone, owner, email, signedIn, openSave }: { timeZone?: string; owner?: string; email?: string | null; signedIn: boolean; openSave: boolean }) {
  const { locale } = useI18n();
  const t = launchCopy[locale];
  const [organizing,setOrganizing] = useState("");
  const [folder,setFolder] = useState("");
  const copy = libraryCopy[locale];
  const recorder = useRecorder();
  const [tab, setTab] = useState<"all" | "favorites" | "trash">("all");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [day, setDay] = useState("");
  const [duration, setDuration] = useState("");
  const [filters, setFilters] = useState(false);
  const [order, setOrder] = useState("newest");
  const [grid, setGrid] = useState(false);
  const [working, setWorking] = useState("");
  const [error, setError] = useState(false);
  const preference = "dm.library.grid." + (owner || "guest");
  const [pending,setPending] = useState<PendingFile[]>([]);
  const [rows, setRows] = useState<MeetingRow[] | "error" | null>(null);
  const date = new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium" });
  const minutes = new Intl.NumberFormat(locale,{style:"unit",unit:"minute",unitDisplay:"short"});
  const calendarDay = new Intl.DateTimeFormat("sv-SE", { timeZone });

  const load = useCallback(async (signal?: AbortSignal) => {
    if (owner) void pendingFiles(owner).then(files=>{ if (!signal?.aborted) setPending(files); }).catch(()=>{});
    try {
      const response = await fetch("/api/meetings?includeArchived=1", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load meetings");
      const result = await response.json() as { meetings: MeetingRow[] };
      if (!signal?.aborted) {
        setRows(result.meetings);
        try { setGrid(localStorage.getItem(preference) === "1"); } catch { /* Device storage disabled */ }
      }
    } catch {
      if (!signal?.aborted) setRows("error");
    }
  }, [preference,owner]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (!document.hidden) void load(controller.signal);
    };
    void load(controller.signal);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  const items = Array.isArray(rows) ? rows : [];
  const scope = items.filter(item => !owner || (tab === "trash" ? item.archivedAt :
    !item.archivedAt && (tab !== "favorites" || item.favorite)));
  const options = { ready: copy.ready, preview: copy.preview, review: copy.review, processing: copy.processing, failed: copy.failed };
  const folders = [...new Set(scope.map(item=>item.organization?.folder).filter(Boolean))].sort();
  const visible = scope.filter(item => {
    if (folder && folder !== item.organization?.folder) return false;
    if (![item.title,item.organization?.folder,item.organization?.tags].some(text=>text?.toLowerCase().includes(query.trim().toLowerCase()))) return false;
    const state = stateOf(item);
    const category = state === "expired" || state === "previewUnavailable" ? "failed" : state === "preparing" ? "processing" : state;
    if (status && status !== category) return false;
    if (duration && (item.durationMinutes == null || (duration === "short") !== (item.durationMinutes < 30))) return false;
    const created = new Date(item.createdAt);
    return !day || calendarDay.format(created) === day;
  });
  const retryable = visible.filter(item=>item.batchId && item.status === "ERROR" && !item.archivedAt);
  async function retryFailed() {
    setWorking("retry");
    setError(false);
    try {
      for (const item of retryable) {
        const res = await fetch("/api/meetings/"+item.id+"/retry", {method:"POST"});
        if (!res.ok) setError(true);
      }
    } catch { setError(true); }
    finally { await load(); setWorking(""); }
  }
  if (order === "oldest") visible.reverse();
  if (order === "longest") visible.sort((a,b) => (b.durationMinutes || 0) - (a.durationMinutes || 0));
  const filtering = !!(status || duration || day || folder);
  function reset() { setFolder(""); setOrganizing(""); setQuery(""); setStatus(""); setDuration(""); setDay(""); }
  async function organize(item: MeetingRow, form: FormData) {
    setError(false);
    setWorking(item.id);
    try {
      const result = await fetch("/api/meetings/"+item.id+"/organization",{
        method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(Object.fromEntries(form)),
      });
      if (!result.ok) throw new Error();
      setOrganizing("");
      setFolder("");
      await load();
    } catch { setError(true); }
    finally { setWorking(""); }
  }
  async function change(item: MeetingRow, action: "favorite" | "archive" | "restore") {
    if (action === "archive" && !window.confirm(copy.confirm)) return;
    setWorking(item.id);
    setError(false);
    try {
      const response = await fetch("/api/meetings/" + item.id + "/" + action, action === "favorite"
        ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({favorite: !item.favorite}) }
        : { method: "POST" });
      if (!response.ok) throw new Error();
      await load();
    } catch { setError(true); }
    finally { setWorking(""); }
  }

  const guestCount = items.filter(meeting => meeting.canSave).length;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1>{t["common.library"]}</h1>
          <p className="mt-2 break-all text-sm text-dm-muted">{email || copy.browserMeetings}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="dm-primary" href="/">{copy.newMeeting}</Link>
          {signedIn
            ? <button className="dm-button" type="button" onClick={() => signOut({ callbackUrl: "/" })}>{copy.signOut}</button>
            : <Link className="dm-button" href="/signin?callbackUrl=%2Fmy-meetings">{copy.signIn}</Link>}
        </div>
      </div>

      {tab === "all" && pending.filter(f=>f.owner===owner).map(f=><div className="dm-panel flex flex-wrap items-center gap-2" key={f.key}>
        <span className="break-all">{f.file.name} · {copy.interrupted}</span>
        <button className="dm-button" disabled={!!working} onClick={async ()=>{
          setWorking(f.key);
          const result = await uploadBatchFile(f);
          setWorking("");
          if (result.id) location.assign("/meetings/"+result.id);
          else setError(true);
        }}>{copy.retryUpload}</button>
        <button className="dm-button" disabled={!!working} onClick={async ()=>{
          await forgetFile(f.owner,f.key);
          await load();
        }}>{copy.removeLocal}</button>
      </div>)}
      {guestCount > 0 && (
        <div className="dm-panel grid justify-items-start gap-3">
          <p className="text-sm text-dm-muted">{signedIn ? copy.syncMeetings : copy.keepMeetings}</p>
          <MeetingSave signedIn={signedIn} guestCount={guestCount} openOnReturn={openSave} onSaved={() => { void load(); }} />
        </div>
      )}

      {error && <p className="dm-alert" role="alert">{copy.updateError}</p>}
      {rows === null ? <p className="dm-panel text-dm-muted" role="status">{copy.loading}</p>
        : rows === "error" ? <div className="dm-alert" role="alert">{copy.loadError}
          <button className="dm-button" type="button" onClick={() => void load()}>{copy.retry}</button>
        </div> : <>
          {owner && <div className={styles.tabs} role="group" aria-label={t["common.library"]}>
            {(["all","favorites","trash"] as const).map(key => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); reset(); }}>
                {{ all: t["library.all"], favorites: t["library.favorites"], trash: t["library.trash"] }[key]}
              </button>))}
          </div>}
          {!!scope.length && <>
            {!!retryable.length && <button className="dm-button" disabled={!!working} onClick={retryFailed}>
              {copy.retryFiles} · {retryable.length}
            </button>}
            <div className={styles.tools}>
              <input type="search" className="dm-field" placeholder={t["library.search"]}
                aria-label={t["library.search"]} value={query} onChange={e => setQuery(e.target.value)} />
              <button className="dm-button" aria-expanded={filters} onClick={() => setFilters(!filters)}>
                {t["library.filter"]}{filtering && " · " + [status,day,duration,folder].filter(Boolean).length}
              </button>
              <select className="dm-field" aria-label={copy.sort} value={order} onChange={e => setOrder(e.target.value)}>
                <option value="newest">{t["library.newest"]}</option>
                <option value="oldest">{copy.oldest}</option>
                <option value="longest">{copy.longest}</option>
              </select>
              <button className="dm-button" onClick={() => {
                setGrid(!grid);
                try { localStorage.setItem(preference,grid ? "0" : "1"); } catch { /* Device storage disabled */ }
              }}>{grid ? copy.list : copy.grid}</button>
              {(filtering || query) && <button className="dm-link" onClick={reset}>{copy.clear}</button>}
            </div>
            {filters && <div className={styles.filters}>
              <label>{copy.status}<select className="dm-field" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="">{copy.any}</option>
                {Object.entries(options).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>{t["common.duration"]}<select className="dm-field" value={duration} onChange={e => setDuration(e.target.value)}>
                <option value="">{copy.any}</option>
                <option value="short">{copy.short}</option>
                <option value="long">{copy.long}</option>
              </select></label>
              {owner && (folders.length > 0 || folder) && <label>{t.folder}<select className="dm-field" name="folderFilter" value={folder} onChange={e=>setFolder(e.target.value)}>
                <option value="">{t["library.all"]}</option>
                {folders.map(name=><option key={name}>{name}</option>)}
              </select></label>}
              <label>{t["library.created"]}<input type="date" className="dm-field" value={day} onChange={e => setDay(e.target.value)} /></label>
            </div>}
          </>}
          {!visible.length && !pending.length ? <section className={styles.empty}>
            {scope.length ? <h2>{t["common.empty"]}</h2>
              : tab === "trash" ? <p>{copy.trashHint}</p>
              : tab === "favorites" ? <p>{copy.starHint}</p>
              : owner ? <>
                <h2>{copy.emptyLibrary}</h2>
                <p>{copy.emptyHint}</p>
                <div className={styles.actions}>
                  <button className="dm-primary" disabled={recorder.busy} onClick={() => recorder.start({title:"",meetingAt:""},locale)}>
                    {copy.record}
                  </button>
                  <Link className="dm-button" href="/#upload">{t["common.upload"]}</Link>
                </div>
              </> : <p>{copy.empty}</p>}
          </section> : <ul className={styles.items} data-grid={grid}>
            {visible.map(item => <li key={item.id}>
              <Link href={"/meetings/"+item.id}>
                <strong title={item.title}>{item.title}</strong>
                {item.organization && <small>{[item.organization.folder,item.organization.tags].filter(Boolean).join(" · ")}</small>}
                <small>{copy.audio} · {item.archivedAt ? copy.archived : copy[stateOf(item)]}
                  {item.durationMinutes != null && " · " + minutes.format(item.durationMinutes)} · <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
                  {signedIn && item.canSave && " · " + copy.browserMeetings}
                </small>
              </Link>
              {item.saved && <div className={styles.actions}>
                {item.archivedAt ? <button disabled={!!working} onClick={() => void change(item,"restore")}>{copy.restore}</button> :
                  <>
                    <button disabled={!!working} aria-label={t.organize+" "+item.title} aria-expanded={organizing===item.id}
                      onClick={()=>setOrganizing(organizing===item.id?"":item.id)}>{t.organize}</button>
                    <button aria-pressed={item.favorite} aria-label={copy.favorite+" " + item.title} disabled={!!working}
                      onClick={() => void change(item,"favorite")}>{item.favorite ? "★" : "☆"}</button>
                    <button disabled={!!working} onClick={() => void change(item,"archive")}>{copy.trash}</button>
                  </>}
              </div>}
              {organizing===item.id && item.saved && !item.archivedAt && <form className={styles.organize}
                onSubmit={e=>{ e.preventDefault(); void organize(item,new FormData(e.currentTarget)); }}>
                <label>{t.folder}<input className="dm-field" name="folder" list="folders" maxLength={60} defaultValue={item.organization?.folder}/></label>
                <datalist id="folders">{folders.map(name=><option key={name} value={name}/>)}</datalist>
                <label>{t.tags}<input className="dm-field" name="tags" maxLength={240} defaultValue={item.organization?.tags}/></label>
                <div className={styles.actions}><button type="submit" disabled={!!working}>{t.save}</button>
                  <button type="button" disabled={!!working} onClick={()=>setOrganizing("")}>{t.cancel}</button></div>
              </form>}
            </li>)}
          </ul>}
        </>}
    </>
  );
}
