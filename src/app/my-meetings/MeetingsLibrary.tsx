"use client";

import { forgetFile, pendingFiles, uploadBatchFile, type PendingFile } from "@/lib/batchRecovery";
import { hasFullResults } from "@/lib/meetingPayments";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRecorder } from "../LocalRecorder";
import { Avatar } from "../AccountFields";
import settings from "../settingsCopy.json";
import WorkspaceNav from "../WorkspaceNav";
import Icon from "../LibraryIcon";
import { Brand } from "../PageFrame";
import LanguageToggle from "../LanguageToggle";
import ThemeToggle from "../ThemeToggle";
import meetingCopy from "../meetings/[id]/meetingCopy.json";
import workspaceCopy from "../workspaceCopy.json";
import batchCopy from "../batchCopy.json";
import shareCopy from "../share/shareCopy.json";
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
  transcript?: {durationSec:number | null} | null;
  minutes?: { outputLang: string } | null;
  durationMinutes: number | null;
  status: string;
  batchId?: string;
  createdAt: string;
  archivedAt: string | null;
  payStatus: string;
  saved: boolean;
  canSave: boolean;
};

function seconds(row: MeetingRow) {
  return row.transcript?.durationSec ?? (row.durationMinutes == null ? null : row.durationMinutes * 60);
}

function lengthText(row: MeetingRow) {
  const value = seconds(row);
  if (value == null) return "—";
  const total = Math.round(value);
  return Math.floor(total/60) + ":" + String(total%60).padStart(2,"0");
}

function stateOf(meeting: MeetingRow) {
  if (meeting.status === "QUOTA_REQUIRED") return "quota";
  if (meeting.status === "QUOTA_PENDING") return "pending";
  if (meeting.status === "SPEAKER_REVIEW") return "review";
  if (meeting.status === "ERROR" || meeting.status === "FAILED") return "failed";
  if (meeting.status === "PREVIEW_EXPIRED") return "expired";
  if (meeting.status === "PREVIEW_LIMIT") return "previewUnavailable";
  if (["DONE", "BRIEF_READY"].includes(meeting.status) && hasFullResults(meeting.payStatus)) return "ready";
  if (meeting.status==="TRANSCRIBING") return "processing";
  if (hasFullResults(meeting.payStatus)) return "preparing";
  if (meeting.status === "PREVIEW_DONE" || meeting.status === "DONE") return "preview";
  return "processing";
}

type Panel = "menu" | "account" | "create" | "folder" | "actions" | "move" | "rename" | "organize";

export default function MeetingsLibrary({ timeZone, owner, name, email, signedIn, openSave, initialFolder, newFolder }: {
  timeZone?: string; owner?: string; name?: string | null; email?: string | null;
  signedIn: boolean; openSave: boolean; initialFolder: string; newFolder: boolean;
}) {
  const { locale } = useI18n();
  const t = launchCopy[locale];
  const w = workspaceCopy[locale];
  const [panel,setPanel] = useState<Panel | null>(owner && newFolder ? "folder" : null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [current,setCurrent] = useState("");
  const [selected,setSelected] = useState<string[]>([]);
  const [collapsed,setCollapsed] = useState(false);
  const [folder,setFolder] = useState(owner ? initialFolder : "");
  const [paths,setPaths] = useState<string[]>([]);
  const [language,setLanguage] = useState("");
  const [type,setType] = useState("");
  const [duplicate,setDuplicate] = useState(false);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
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
  const time = new Intl.DateTimeFormat(locale, {timeZone, timeStyle:"short"});
  const calendarDay = new Intl.DateTimeFormat("sv-SE", { timeZone });

  const today = calendarDay.format(new Date());
  const yesterday = new Date(today+"T00:00:00Z");
  yesterday.setUTCDate(yesterday.getUTCDate()-1);
  function createdAt(value:string) {
    const created = new Date(value);
    const day = calendarDay.format(created);
    if (day === today) return copy["common.today"]+" "+time.format(created);
    if (day === yesterday.toISOString().slice(0,10)) return copy["common.yesterday"]+" "+time.format(created);
    return date.format(created);
  }

  const load = useCallback(async (signal?: AbortSignal) => {
    if (owner) void pendingFiles(owner).then(files=>{ if (!signal?.aborted) setPending(files); }).catch(()=>{});
    try {
      const response = await fetch("/api/meetings?includeArchived=1", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load meetings");
      const result = await response.json() as { meetings: MeetingRow[]; folders?: string[] };
      if (!signal?.aborted) {
        setRows(result.meetings);
        setPaths(result.folders ?? []);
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
  const scope = items.filter(item => !owner || (tab === "trash" ? item.saved && item.archivedAt :
    !item.archivedAt && (tab !== "favorites" || item.favorite)));
  const options = { ready: copy.ready, preview: copy.preview, review: copy.review, processing: copy.processing, failed: copy.failed };
  const folders = [...new Set(paths.flatMap(path=>path.split("/").map((_,i)=>path.split("/").slice(0,i+1).join("/"))))].sort();
  const children = folders.filter(path=>path.split("/").slice(0,-1).join("/")===folder);
  const languages = [...new Set(scope.flatMap(item=>item.minutes?.outputLang ? [item.minutes.outputLang] : []))];
  const languageNames = new Intl.DisplayNames(locale, {type:"language",languageDisplay:"standard"});
  const languageName = (code:string) => /^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(code) ? languageNames.of(code) : code;
  const visible = scope.filter(item => {
    if (folder && folder !== item.organization?.folder && !item.organization?.folder.startsWith(folder+"/")) return false;
    if (language && language !== item.minutes?.outputLang) return false;
    if (![item.title,item.organization?.folder,item.organization?.tags].some(text=>text?.toLowerCase().includes(query.trim().toLowerCase()))) return false;
    const state = stateOf(item);
    const category = state === "expired" || state === "previewUnavailable" ? "failed" : state === "preparing" ? "processing" : state;
    if (status && status !== category) return false;
    const length = seconds(item);
    if (duration && (length == null || (duration === "short") !== (length < 1800))) return false;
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
  if (order === "longest") visible.sort((a,b) => (seconds(b) ?? 0) - (seconds(a) ?? 0));
  if (order === "name") visible.sort((a,b)=>a.title.localeCompare(b.title,locale));
  const chips = [
    { value: folder, label: folder, clear: setFolder },
    { value: type, label: copy.audio, clear: setType },
    { value: status, label: options[status as keyof typeof options], clear: setStatus },
    { value: language, label: languageName(language), clear: setLanguage },
    { value: day, label: day, clear: setDay },
    { value: duration, label: duration === "short" ? copy.short : copy.long, clear: setDuration },
  ].filter(chip=>chip.value);
  const active = items.find(row=>row.id===current);
  const selectable = visible.filter(item=>item.saved);
  const chosen = selectable.filter(item=>selected.includes(item.id));
  const all = !!chosen.length && chosen.length===selectable.length;
  function reset() {
    setFolder(""); setLanguage(""); setType(""); setQuery(""); setStatus(""); setDuration(""); setDay(""); setSelected([]);
  }
  function browse(path: string) {
    reset(); setFolder(path); setTab("all"); setPanel(null);
  }
  function open(next: Panel, item?: MeetingRow) {
    setCurrent(item?.id ?? ""); setError(false); setDuplicate(false); setPanel(next);
  }
  async function run(task: () => Promise<void>) {
    setError(false); setWorking("library");
    try {
      await task();
      setPanel(null); setSelected([]);
    } catch { setError(true); }
    finally { await load(); setWorking(""); }
  }
  async function send(url: string, method: string, body?: object) {
    const response = await fetch(url,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if (!response.ok) throw new Error();
  }
  const trash = settings[locale];
  function purge(targets: MeetingRow[]) {
    if (!targets.length || !window.confirm(trash.confirmPurge.replace("{count}",String(targets.length)))) return;
    const items = targets.map(({id,archivedAt})=>({id,archivedAt}));
    void run(()=>send("/api/library/trash","DELETE",{owner,items}));
  }
  function change(targets: MeetingRow[], action: "favorite" | "archive" | "restore") {
    if (action === "archive" && !window.confirm(copy.confirm)) return;
    const favorite = !targets.every(item=>item.favorite);
    void run(async()=>{
      for (const row of targets) await send("/api/meetings/"+row.id+"/"+action,
        action==="favorite" ? "PUT" : "POST",action==="favorite" ? {favorite} : undefined);
    });
  }
  function save(form: FormData) {
    const value = String(form.get("folder") ?? "").trim();
    if (panel==="folder") {
      if (!value) return setError(true);
      const path = folder ? folder+"/"+value : value;
      if (folders.includes(path)) return setDuplicate(true);
      void run(async()=>{
        await send("/api/library/folders","POST",{owner,path});
        setCollapsed(false);
      });
    } else if (panel==="rename" && active) {
      void run(()=>send("/api/meetings/"+active.id+"/organization","PATCH",{title:form.get("title")}));
    } else {
      void run(async()=>{
        for (const item of active ? [active] : chosen) {
          await send("/api/meetings/"+item.id+"/organization","PUT",{folder:value,tags:form.get("tags") ?? item.organization?.tags ?? ""});
        }
      });
    }
  }
  function download() {
    void run(async()=>{
      const {default:JSZip} = await import("jszip");
      const zip = new JSZip();
      for (const [index,item] of chosen.entries()) {
        const response = await fetch("/api/meetings/"+item.id+"/minutes.docx");
        if (!response.ok) throw new Error();
        zip.file((index+1)+"-"+item.title.replace(/[^\p{L}\p{N} _.-]/gu,"_").slice(0,60)+".docx",await response.blob());
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await zip.generateAsync({type:"blob"}));
      link.download = "DeepMeeting.zip";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
  }
  const sort = <select aria-label={copy.sort} value={order} onChange={e=>setOrder(e.target.value)}>
    <option value="newest">{t["library.newest"]}</option>
    <option value="oldest">{copy.oldest}</option>
    <option value="longest">{copy.longest}</option>
    <option value="name">{copy["common.name"]}</option>
  </select>;
  const guestCount = items.filter(meeting => meeting.canSave).length;
  const nav = (mobile = false) => <WorkspaceNav mobile={mobile} locale={locale} account={signedIn ? name || email : null}
    folders={folders} onCreate={()=>open("create")} onAccount={()=>open("account")} onFolder={browse}
    onNewFolder={()=>open("folder")} />;
  const create = <div className={styles.actions}>
    {owner ? <button className="dm-primary" disabled={recorder.busy} onClick={()=>{
      setPanel(null); recorder.start({title:"",meetingAt:""},locale);
    }}><Icon name="mic"/>{copy.record}</button>
      : <Link className="dm-primary" href="/#start"><Icon name="mic"/>{copy.record}</Link>}
    <Link className="dm-button" href="/#upload"><Icon name="upload"/>{t["common.upload"]}</Link>
  </div>;
  const tabs = { all:t["library.all"], favorites:t["library.favorites"], trash:t["library.trash"] };
  const canExport = (item:MeetingRow) => item.status==="DONE" && !!item.minutes && hasFullResults(item.payStatus);
  const titles = { folder:copy["library.folder"], move:copy.move, organize:t.organize, rename:copy.rename,
    actions:active?.title, account:email, create:w["common.create"], menu:t["common.library"] };

  return <div className={styles.library}>
    {nav()}
    <main>
      <div className={styles.mobile}>
        <button aria-label={w["common.more"]} onClick={()=>open("menu")}><Icon name="menu"/></button>
        <Brand/>
        {signedIn && <button className={styles.avatar} aria-label={email || w.settings} onClick={()=>open("account")}>
          <Avatar name={name || email || "D"}/>
        </button>}
      </div>
      <header>
        <h1>{t["common.library"]}</h1>
        {owner && tab==="all" && <button className="dm-button" onClick={()=>open("folder")}><Icon name="plus"/>{copy["library.folder"]}</button>}
        {!owner && <Link className="dm-button" href="/signin?callbackUrl=%2Fmy-meetings">{copy.signIn}</Link>}
      </header>
      {!signedIn && <small>{copy.browserMeetings}</small>}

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

      {error && !panel && <p className="dm-alert" role="alert">{copy.updateError}</p>}
      {rows === null ? <p className="dm-panel text-dm-muted" role="status">{copy.loading}</p>
        : rows === "error" ? <div className="dm-alert" role="alert">{copy.loadError}
          <button className="dm-button" type="button" onClick={() => void load()}>{copy.retry}</button>
        </div> : <>
          {owner && <div className={styles.tabs} role="group" aria-label={t["common.library"]}>
            {(["all","favorites","trash"] as const).map(key => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); reset(); }}>
                <Icon name={key==="all"?"library":key==="favorites"?"star":"trash"}/>{tabs[key]}
              </button>))}
          </div>}
          {tab==="trash" && scope.length>0 && <button className="dm-button" disabled={!!working}
            onClick={()=>purge(scope)}>{trash.empty} · {scope.length}</button>}
          {!!scope.length && <>
            {!!retryable.length && <button className="dm-button" disabled={!!working} onClick={retryFailed}>
              {copy.retryFiles} · {retryable.length}
            </button>}
            <div className={styles.tools}>
              <label className={styles.search}><Icon name="search"/>
                <input type="search" placeholder={t["library.search"]} aria-label={t["library.search"]}
                  value={query} onChange={e => { setQuery(e.target.value); setSelected([]); }} />
              </label>
              <button className="dm-button" aria-expanded={filters} onClick={() => setFilters(!filters)}>
                <Icon name="filter"/>{t["library.filter"]}{chips.length ? " · "+chips.length : ""}
              </button>
              <details className={styles.view} onKeyDown={e=>{if(e.key==="Escape") e.currentTarget.open=false;}}
                onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open=false;}}>
                <summary className="dm-button" aria-label={copy["library.view"]}><Icon name={grid?"grid":"list"}/><span>{copy["library.view"]}</span><Icon name="down"/></summary>
                <div>
                  {(["list","grid"] as const).map(key=><button key={key} aria-pressed={grid===(key==="grid")} onClick={e=>{
                    setGrid(key==="grid");
                    try { localStorage.setItem(preference,key==="grid"?"1":"0"); } catch { /* Device storage disabled */ }
                    e.currentTarget.closest("details")!.open=false;
                  }}><Icon name={key}/>{copy[key]}</button>)}
                  {sort}
                </div>
              </details>
            </div>
            {filters && <div className={styles.filters} onChange={()=>setSelected([])}>
              <label>{copy.status}<select className="dm-field" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="">{copy.any}</option>
                {Object.entries(options).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>{copy.type}<select className="dm-field" value={type} onChange={e=>setType(e.target.value)}>
                <option value="">{copy.any}</option><option value="audio">{copy.audio}</option>
              </select></label>
              <label>{meetingCopy[locale].language}<select className="dm-field" value={language} onChange={e=>setLanguage(e.target.value)}>
                <option value="">{copy.any}</option>
                {languages.map(code=><option key={code} value={code}>{languageName(code)}</option>)}
              </select></label>
              <label>{t["common.duration"]}<select className="dm-field" value={duration} onChange={e => setDuration(e.target.value)}>
                <option value="">{copy.any}</option>
                <option value="short">{copy.short}</option>
                <option value="long">{copy.long}</option>
              </select></label>
              {owner && (folders.length > 0 || folder) && <label>{t.folder}<select className="dm-field" name="folderFilter" value={folder} onChange={e=>setFolder(e.target.value)}>
                <option value="">{t["library.all"]}</option>
                {folders.map(path=><option key={path}>{path}</option>)}
              </select></label>}
              <label>{t["library.created"]}<input type="date" className="dm-field" value={day} onChange={e => setDay(e.target.value)} /></label>
            </div>}
          </>}
          {(chips.length>0 || query) && <div className={styles.actions}>
            {chips.map((chip,i)=><button className={styles.chip} key={i} onClick={()=>{chip.clear("");setSelected([]);}}>{chip.label} ×</button>)}
            <button className="dm-link" onClick={reset}>{copy.clear}</button>
          </div>}
          {tab==="all" && folder && <nav className={styles.breadcrumb} aria-label={t.folder}>
            <button onClick={()=>browse("")}>{t["library.all"]}</button>
            {folder.split("/").map((part,i,parts)=><button key={i} onClick={()=>browse(parts.slice(0,i+1).join("/"))}>› {part}</button>)}
          </nav>}
          {tab==="all" && children.length>0 && !query && chips.every(c=>c.value===folder) && <section>
            <header><h2>{copy["common.folders"]}</h2>
              <button className={styles.fold} aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>
                {collapsed?copy.expand:copy.collapse}<Icon name="down"/>
              </button>
            </header>
            {!collapsed && <div className={styles.folders}>{children.map(path=>
              <button key={path} onClick={()=>browse(path)} title={path}><i aria-hidden="true"/>
                <span>{path.split("/").at(-1)}
                  <small>{scope.filter(item=>item.organization?.folder===path || item.organization?.folder.startsWith(path+"/")).length}</small>
                </span>
              </button>)}</div>}
          </section>}
          {!visible.length && !pending.length ? <section className={styles.empty}>
            <span><Icon name={tab==="trash"?"trash":tab==="favorites"?"star":folder?"folder":"library"}/></span>
            {scope.length && (query || chips.some(chip=>chip.value!==folder)) ? <h2>{t["common.empty"]}</h2>
              : tab === "trash" ? <p>{copy.trashHint}</p>
              : tab === "favorites" ? <p>{copy.starHint}</p>
              : folder ? <h2>{folder}</h2> : <>
                <h2>{copy.emptyLibrary}</h2><p>{signedIn ? copy.emptyHint : copy.empty}</p>{create}
              </>}
          </section> : !!visible.length && <section>
            <header className={styles.listTitle}><h2>{folder || tabs[tab]} <small>{visible.length}</small></h2>
              {sort}
            </header>
            <div className={styles.columns} data-grid={grid}>
              {selectable.length>0 ? <label><input type="checkbox" aria-label={batchCopy[locale].all} checked={all}
                ref={el=>{ if(el) el.indeterminate=chosen.length>0&&!all; }}
                onChange={()=>setSelected(all?[]:selectable.map(item=>item.id))}/></label> : <span/>}
              {chosen.length ? <div className={styles.actions}>
                <strong>{copy.selected} · {chosen.length}</strong>
                {tab==="trash" ? <>
                  <button disabled={!!working} onClick={()=>change(chosen,"restore")}>{copy.restore}</button>
                  <button disabled={!!working} onClick={()=>purge(chosen)}>{trash.purge}</button>
                </> : <>
                  <button disabled={!!working} onClick={()=>open("move")}>{copy.move}</button>
                  <button disabled={!!working} onClick={()=>change(chosen,"favorite")}>{chosen.every(item=>item.favorite)?copy.unfavorite:copy.favorite}</button>
                  <button disabled={!!working || !chosen.every(canExport)} onClick={download}>{t["meeting.export"]} · Word</button>
                  <button disabled={!!working} onClick={()=>change(chosen,"archive")}>{copy.trash}</button>
                </>}
              </div> : <><span>{copy["common.name"]}</span><span>{t["common.duration"]}</span><span>{t["library.created"]}</span></>}
            </div>
            <ul className={styles.items} data-grid={grid}>
              {visible.map(item => <li key={item.id}>
                {item.saved ? <label><input type="checkbox" aria-label={item.title} checked={selected.includes(item.id)}
                  onChange={e=>setSelected(e.target.checked?[...selected,item.id]:selected.filter(id=>id!==item.id))}/></label> : <span/>}
                <Link href={"/meetings/"+item.id}>
                  <span className={styles.title}>
                    <i aria-label={copy.audio}><Icon name="sound"/></i>
                    <span><strong title={item.title}>{item.title}</strong>
                      {item.organization?.tags && <small>{[item.organization.folder,item.organization.tags].filter(Boolean).join(" · ")}</small>}
                      {signedIn && item.canSave && <small>{copy.browserMeetings}</small>}
                    </span>
                    {stateOf(item)!=="ready" && !item.archivedAt && <small className={styles.badge} data-state={stateOf(item)}>{item.status==="TRANSCRIBING"?w["library.transcribing"]:copy[stateOf(item)]}</small>}
                    {item.favorite && <b aria-label={copy.favorite}>★</b>}
                  </span>
                  <span>{lengthText(item)}</span>
                  <time dateTime={item.createdAt}>{createdAt(item.createdAt)}</time>
                </Link>
                {item.saved && (item.archivedAt ? <button aria-label={copy.restore} disabled={!!working} onClick={()=>change([item],"restore")}>↶</button>
                  : <button aria-label={w["common.more"]+" "+item.title} onClick={()=>open("actions",item)}><Icon name="more"/></button>)}
              </li>)}
            </ul>
          </section>}
        </>}
    </main>
    <dialog ref={dialog} onClose={()=>setPanel(null)} aria-labelledby="library-panel">
      {panel && <>
        <header><h2 id="library-panel">{titles[panel]}</h2><button aria-label={t["common.close"]} onClick={()=>setPanel(null)}>×</button></header>
        {panel==="menu" && nav(true)}
        {panel==="create" && create}
        {panel==="account" && <div className={styles.menu}>
          <LanguageToggle/><ThemeToggle/>
          <Link href="/?settings">{w.settings}</Link><Link href="/?usage">{w["usage.title"]}</Link>
          <button onClick={()=>signOut({callbackUrl:"/"})}>{copy.signOut}</button>
        </div>}
        {panel==="actions" && active && <div className={styles.menu}>
          <Link href={"/meetings/"+active.id}>{meetingCopy[locale].details}</Link>
          <button onClick={()=>open("rename",active)}>{copy.rename}</button>
          <button onClick={()=>open("organize",active)}>{t.organize}</button>
          <button aria-pressed={active.favorite} onClick={()=>change([active],"favorite")}>{active.favorite?copy.unfavorite:copy.favorite}</button>
          {canExport(active) && <a download href={"/api/meetings/"+active.id+"/minutes.docx"}>{t["meeting.export"]} · Word</a>}
          {(canExport(active)||active.status==="BRIEF_READY") && <Link href={"/meetings/"+active.id+"?share=1"}>{shareCopy[locale].share}</Link>}
          <button onClick={()=>change([active],"archive")}>{copy.trash}</button>
        </div>}
        {["folder","move","organize","rename"].includes(panel) && <form key={panel} onSubmit={event=>{event.preventDefault();save(new FormData(event.currentTarget));}}>
          {panel==="rename" ? <label>{copy["common.name"]}<input className="dm-field" name="title" defaultValue={active?.title} maxLength={200} required/></label> : <>
            <label>{panel==="folder"?copy["common.name"]:t.folder}
              <input className="dm-field" name="folder" list={panel==="folder"?undefined:"folders"}
                required={panel==="folder"} pattern={panel==="folder"?"[^/]+":undefined}
                maxLength={panel==="folder" && folder ? Math.max(0,59-folder.length) : 60}
                onChange={()=>setDuplicate(false)} defaultValue={active?.organization?.folder}/>
            </label>
            <datalist id="folders">{folders.map(path=><option key={path}>{path}</option>)}</datalist>
            {panel==="organize" && <label>{t.tags}<input className="dm-field" name="tags" maxLength={240} defaultValue={active?.organization?.tags}/></label>}
          </>}
          {duplicate && <p role="alert">{copy.duplicate}</p>}
          <div className={styles.actions}><button type="button" className="dm-button" onClick={()=>setPanel(null)}>{t.cancel}</button>
            <button className="dm-primary" disabled={!!working}>{t.save}</button></div>
        </form>}
        {error && <p role="alert">{copy.updateError}</p>}
      </>}
    </dialog>
  </div>;
}
