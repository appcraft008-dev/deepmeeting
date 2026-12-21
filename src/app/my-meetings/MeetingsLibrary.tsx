"use client";

import { forgetFile, pendingFiles, uploadBatchFile, type PendingFile } from "@/lib/batchRecovery";
import { hasFullResults } from "@/lib/meetingPayments";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRecorder } from "../LocalRecorder";
import styles from "./library.module.css";
import MeetingSave from "../MeetingSave";
import { useI18n } from "@/lib/i18n";

type MeetingRow = {
  id: string;
  title: string;
  favorite: boolean;
  durationMinutes: number | null;
  status: string;
  batchId?: string;
  createdAt: string;
  archivedAt: string | null;
  payStatus: string;
  saved: boolean;
  canSave: boolean;
};

const labels = {
  en: {
    title: "Library", signOut: "Sign out", newMeeting: "New meeting", loading: "Loading meetings…",
    signIn: "Sign in", browserMeetings: "Meetings on this browser", keepMeetings: "Sign in to find your saved meetings on other devices.",
    syncMeetings: "These recordings were made as a guest. Sync them to find them on your other devices.",
    loadError: "Could not load your meetings.", retry: "Try again", empty: "Your meetings will appear here when you record or upload audio.",
    quota: "Choose transcription length", pending: "Confirming payment",
    review: "Confirm speakers", archived: "Archived", ready: "Ready", preview: "Preview ready", expired: "Preview expired", processing: "Processing", failed: "Needs attention",
    previewUnavailable: "Preview unavailable", preparing: "Preparing full results",
  },
  zh: {
    title: "资料库", signOut: "退出登录", newMeeting: "新会议", loading: "正在加载会议…",
    signIn: "登录", browserMeetings: "此浏览器的会议", keepMeetings: "登录后，可在其他设备找回已保存的会议。",
    syncMeetings: "这些录音是在访客模式下创建的。同步到账号后，其他设备也能看到。",
    loadError: "无法加载你的会议。", retry: "重试", empty: "录制或上传音频后，你的会议会显示在这里。",
    quota: "选择转写范围", pending: "正在确认支付",
    review: "待确认发言人", archived: "已归档", ready: "已完成", preview: "可查看预览", expired: "预览已过期", processing: "正在处理", failed: "处理失败",
    previewUnavailable: "无法预览", preparing: "正在生成完整结果",
  },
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

export default function MeetingsLibrary({ owner, email, signedIn, openSave }: { owner?: string; email?: string | null; signedIn: boolean; openSave: boolean }) {
  const { lang } = useI18n();
  const copy = labels[lang];
  const tr = (en: string, zh: string) => lang === "zh" ? zh : en;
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
  const date = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", { dateStyle: "medium" });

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
  const visible = scope.filter(item => {
    if (!item.title.toLowerCase().includes(query.trim().toLowerCase())) return false;
    const state = stateOf(item);
    const category = state === "expired" || state === "previewUnavailable" ? "failed" : state === "preparing" ? "processing" : state;
    if (status && status !== category) return false;
    if (duration && (item.durationMinutes == null || (duration === "short") !== (item.durationMinutes < 30))) return false;
    const created = new Date(item.createdAt);
    return !day || new Date(created.getTime() - created.getTimezoneOffset()*60000).toISOString().slice(0,10) === day;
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
  const filtering = !!(status || duration || day);
  function reset() { setQuery(""); setStatus(""); setDuration(""); setDay(""); }
  async function change(item: MeetingRow, action: "favorite" | "archive" | "restore") {
    if (action === "archive" && !window.confirm(tr("Move to trash and revoke read-only share links? Restoring won't reactivate those links.",
      "移入回收站并撤销只读分享链接？恢复会议不会重新启用旧链接。"))) return;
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
          <h1>{copy.title}</h1>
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
        <span className="break-all">{f.file.name} · {tr("Upload interrupted · on this device","上传中断 · 本机可用")}</span>
        <button className="dm-button" disabled={!!working} onClick={async ()=>{
          setWorking(f.key);
          const result = await uploadBatchFile(f);
          setWorking("");
          if (result.id) location.assign("/meetings/"+result.id);
          else setError(true);
        }}>{tr("Retry upload","重试上传")}</button>
        <button className="dm-button" disabled={!!working} onClick={async ()=>{
          await forgetFile(f.owner,f.key);
          await load();
        }}>{tr("Remove local copy","移除本机副本")}</button>
      </div>)}
      {guestCount > 0 && (
        <div className="dm-panel grid justify-items-start gap-3">
          <p className="text-sm text-dm-muted">{signedIn ? copy.syncMeetings : copy.keepMeetings}</p>
          <MeetingSave signedIn={signedIn} guestCount={guestCount} openOnReturn={openSave} onSaved={() => { void load(); }} />
        </div>
      )}

      {error && <p className="dm-alert" role="alert">{tr("Could not update this meeting. Try again.", "无法更新会议，请重试。")}</p>}
      {rows === null ? <p className="dm-panel text-dm-muted" role="status">{copy.loading}</p>
        : rows === "error" ? <div className="dm-alert" role="alert">{copy.loadError}
          <button className="dm-button" type="button" onClick={() => void load()}>{copy.retry}</button>
        </div> : <>
          {owner && <div className={styles.tabs} role="group" aria-label={copy.title}>
            {(["all","favorites","trash"] as const).map(key => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); reset(); }}>
                {{ all: tr("All items", "全部内容"), favorites: tr("Favorites", "收藏"), trash: tr("Trash", "回收站") }[key]}
              </button>))}
          </div>}
          {!!scope.length && <>
            {!!retryable.length && <button className="dm-button" disabled={!!working} onClick={retryFailed}>
              {tr("Retry failed files","重试失败项")} · {retryable.length}
            </button>}
            <div className={styles.tools}>
              <input type="search" className="dm-field" placeholder={tr("Search library", "搜索资料库")}
                aria-label={tr("Search library", "搜索资料库")} value={query} onChange={e => setQuery(e.target.value)} />
              <button className="dm-button" aria-expanded={filters} onClick={() => setFilters(!filters)}>
                {tr("Filter","筛选")}{filtering && " · " + [status,day,duration].filter(Boolean).length}
              </button>
              <select className="dm-field" aria-label={tr("Sort", "排序")} value={order} onChange={e => setOrder(e.target.value)}>
                <option value="newest">{tr("Newest", "最新创建")}</option>
                <option value="oldest">{tr("Oldest", "最早创建")}</option>
                <option value="longest">{tr("Longest", "时长最长")}</option>
              </select>
              <button className="dm-button" onClick={() => {
                setGrid(!grid);
                try { localStorage.setItem(preference,grid ? "0" : "1"); } catch { /* Device storage disabled */ }
              }}>{grid ? tr("List","列表") : tr("Grid","网格")}</button>
              {(filtering || query) && <button className="dm-link" onClick={reset}>{tr("Clear all","清除全部")}</button>}
            </div>
            {filters && <div className={styles.filters}>
              <label>{tr("Status","状态")}<select className="dm-field" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="">{tr("Any","不限")}</option>
                {Object.entries(options).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>{tr("Duration","时长")}<select className="dm-field" value={duration} onChange={e => setDuration(e.target.value)}>
                <option value="">{tr("Any","不限")}</option>
                <option value="short">{tr("Under 30 min","不到 30 分钟")}</option>
                <option value="long">{tr("30 min or more","30 分钟及以上")}</option>
              </select></label>
              <label>{tr("Created","创建日期")}<input type="date" className="dm-field" value={day} onChange={e => setDay(e.target.value)} /></label>
            </div>}
          </>}
          {!visible.length && !pending.length ? <section className={styles.empty}>
            {scope.length ? <h2>{tr("No matching results", "没有匹配的结果")}</h2>
              : tab === "trash" ? <p>{tr("Meetings you move to trash appear here for recovery.", "移入回收站的会议可在这里恢复。")}</p>
              : tab === "favorites" ? <p>{tr("Star a meeting to find it here.", "为会议加星后可在这里找到。")}</p>
              : owner ? <>
                <h2>{tr("Your library is empty","资料库里还没有内容")}</h2>
                <p>{tr("Your recordings and uploads will appear here.","录音和上传的文件会显示在这里。")}</p>
                <div className={styles.actions}>
                  <button className="dm-primary" disabled={recorder.busy} onClick={() => recorder.start({title:"",meetingAt:""},lang === "zh" ? "zh-CN" : "en")}>
                    {tr("Start recording","开始录音")}
                  </button>
                  <Link className="dm-button" href="/#upload">{tr("Upload files","上传文件")}</Link>
                </div>
              </> : <p>{copy.empty}</p>}
          </section> : <ul className={styles.items} data-grid={grid}>
            {visible.map(item => <li key={item.id}>
              <Link href={"/meetings/"+item.id}>
                <strong title={item.title}>{item.title}</strong>
                <small>{tr("Audio","音频")} · {item.archivedAt ? copy.archived : copy[stateOf(item)]}
                  {item.durationMinutes != null && " · " + item.durationMinutes + tr(" min"," 分钟")} · <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
                  {signedIn && item.canSave && " · " + copy.browserMeetings}
                </small>
              </Link>
              {item.saved && <div className={styles.actions}>
                {item.archivedAt ? <button disabled={!!working} onClick={() => void change(item,"restore")}>{tr("Restore","恢复")}</button> :
                  <>
                    <button aria-pressed={item.favorite} aria-label={tr("Favorite ","收藏 ") + item.title} disabled={!!working}
                      onClick={() => void change(item,"favorite")}>{item.favorite ? "★" : "☆"}</button>
                    <button disabled={!!working} onClick={() => void change(item,"archive")}>{tr("Move to trash","移入回收站")}</button>
                  </>}
              </div>}
            </li>)}
          </ul>}
        </>}
    </>
  );
}
