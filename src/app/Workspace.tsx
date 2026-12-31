"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "next-auth";
import { meetingLanguages, minutesLanguages } from "@/lib/minutesModes";
import settingsCopy from "./settingsCopy.json";
import { WaveMark } from "./PageFrame";
import Icon from "./LibraryIcon";
import WorkspaceNav from "./WorkspaceNav";
import AccountFields, { Avatar } from "./AccountFields";
import ShareDuration from "./ShareDuration";
import { displayName, readingSizes } from "@/lib/readingPreferences";
import { signOut, useSession } from "next-auth/react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n";
import { languages, systemLanguage, type Language } from "@/lib/workspaceLanguage";
import quotaCopy from "./quotaCopy.json";
import BatchUpload from "./BatchUpload";
import type { Balance } from "@/lib/batch";
import AccountUsage from "./AccountUsage";
import { chapters, clips, sampleTitle } from "@/lib/sampleMeeting";
import launchCopy from "./launchCopy.json";
import copy from "./workspaceCopy.json";
import { sampleRate } from "@/lib/localRecording";
import { clock, useRecorder } from "./LocalRecorder";
import s from "./workspace.module.css";

const settingsSections = { settings: "user", ai: "star", recording: "mic", privacy: "lock", usage: "card" } as const;
type SettingsSection = keyof typeof settingsSections;

type Item = { id: string; createdAt: string; title: string; status: string; durationMinutes: number | null };
type Props = {
  user: NonNullable<Session["user"]>;
  busy: boolean; uploading: boolean; uploadView: boolean; uploadAccept: string;
  progress: number; filename: string; error: string | null; price: string | null;
  details: (labels: typeof copy.en) => ReactNode; feedback: ReactNode;
  selectFile: (file: File) => void; recordingDetails: Record<string, string>;
  cancel: () => void; retry: (() => void) | null;
};

const complete = (item: Item) => ["QUOTA_REQUIRED", "DONE", "BRIEF_READY", "PREVIEW_DONE", "PREVIEW_EXPIRED"].includes(item.status);

function statusText(item: Item, t: typeof copy.en) {
  switch (item.status) {
    case "DONE": case "BRIEF_READY": case "PREVIEW_DONE": return "";
    case "ERROR": case "FAILED": return t.failed;
    case "PREVIEW_EXPIRED": case "PREVIEW_LIMIT": return t.unavailable;
    case "SPEAKER_REVIEW": return t["library.review"];
    case "MINUTES_QUEUED": case "GENERATING": case "SUMMARIZING": case "PARTIAL_SUMMARIZING": return t.generating;
    case "TRANSCRIBING": case "NORMALIZING": case "REPAIRING": return t["library.transcribing"];
    default: return t["common.processing"];
  }
}

export default function Workspace(props: Props) {
  const { user, uploadView, uploading } = props;
  const { update } = useSession();
  const [draftName, setDraftName] = useState(user.name ?? "");
  const recorder = useRecorder();
  const [batch,setBatch] = useState<Balance | null>(null);
  const [batchBusy,setBatchBusy] = useState(false);
  const busy = batchBusy || props.busy || recorder.busy;
  const { setLang } = useI18n();
  const [speakerMode, setSpeakerMode] = useState(user.speakerMode || "exceptions");
  const [zone,setZone] = useState(user.timeZone || "system");
  const timeZone = zone === "system" ? undefined : zone;
  const [language, setLanguage] = useState(user.uiLanguage || "system");
  const [device, setDevice] = useState(() => systemLanguage(navigator.language));
  const locale = Object.hasOwn(languages, language) ? language as Language : device;
  const t = copy[locale];
  const settings = settingsCopy[locale];
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "system");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [trialSeconds, setTrialSeconds] = useState<number | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  const [items, setItems] = useState<Item[]>();
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const local = recorder.items.filter(item => !item.meetingId && item.id !== recorder.activeId &&
    item.details.title.toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale)));
  const hideKey = "dm.sample.hidden." + user.id;
  const [hidden, setHidden] = useState(() => localStorage.getItem(hideKey) === "1");
  const [panel, setPanel] = useState<"menu" | "account" | SettingsSection | "sample" | "rules" | "create" | undefined>(() => new URLSearchParams(location.search).has("usage") ? "usage" : new URLSearchParams(location.search).has("settings") ? "settings" : undefined);
  const section = panel && Object.hasOwn(settingsSections, panel) ? panel as SettingsSection : null;
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (panel !== "recording" || !navigator.mediaDevices) return;
    void navigator.mediaDevices.enumerateDevices().then(list => {
      setDevices(list.filter(d => d.kind === "audioinput" && d.label && d.deviceId && !["default", "communications"].includes(d.deviceId)));
    }).catch(() => setDevices([]));
  }, [panel]);
  const modal = useRef<HTMLDialogElement>(null);
  const upload = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [multiple, setMultiple] = useState(false);
  const [clip, setClip] = useState(0);
  const player = useRef<HTMLAudioElement>(null);
  const first = items && !items.some(complete);
  const matches = items?.filter(item => item.title.toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale)));
  const example = first && !hidden && !search.trim();

  useEffect(() => {
    const changed = () => setDevice(systemLanguage(navigator.language));
    window.addEventListener("languagechange", changed);
    return () => window.removeEventListener("languagechange", changed);
  }, []);

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && media.matches));
      window.dispatchEvent(new Event("deepmeeting:theme"));
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const res = await fetch("/api/meetings?workspace=" + encodeURIComponent(user.id), { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data: { folders: string[]; batch: Balance | null; meetings: Item[]; trialSeconds: number | null } = await res.json();
        if (controller.signal.aborted) return;
        setBatch(data.batch);
        setItems(data.meetings);
        setFolders(data.folders);
        setTrialSeconds(data.trialSeconds);
        setLoadError(false);
        if (data.meetings.some(item => !complete(item) && !["SPEAKER_REVIEW", "ERROR", "FAILED", "PREVIEW_LIMIT"].includes(item.status))) {
          timer = window.setTimeout(refresh, 4000);
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    void refresh();
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        clearTimeout(timer);
        void refresh();
      }
    }
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("pageshow", restore);
    };
  }, [user.id, reload]);

  useEffect(() => {
    if (uploadView || (uploading && upload.current?.open)) upload.current?.showModal();
    else upload.current?.close();
  }, [uploadView, uploading]);

  useEffect(() => {
    if (panel) modal.current?.showModal();
    else modal.current?.close();
  }, [panel]);

  async function changePreference(key: "language" | "speakerMode" | "timeZone" | "name" | "readingSize" | "shareDays" | "meetingLanguage" | "minutesLanguage", value: string) {
    setSaving(true);
    setSaveError(false);
    try {
      const response = await fetch("/api/preferences", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner: user.id, [key]: key === "readingSize" || key === "shareDays" ? Number(value) : value }),
      });
      if (!response.ok) throw new Error();
      if (key === "name" || key === "readingSize" || key === "shareDays" || key === "meetingLanguage" || key === "minutesLanguage") {
        if (!await update()) throw new Error();
        if (key === "name") setDraftName(value.trim());
        return;
      }
      if (key === "timeZone") return setZone(value);
      if (key === "speakerMode") return setSpeakerMode(value);
      setLanguage(value);
      setLang(value === "system" ? device : systemLanguage(value));
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  function listen(index: number) {
    const audio = player.current!;
    setClip(index);
    audio.src = "/workspace/sample-" + index + ".mp3";
    void audio.play();
  }

  const nav = (mobile = false) => <WorkspaceNav mobile={mobile} locale={locale} account={user.name || user.email}
    folders={folders} onHome={() => setPanel(undefined)} onAccount={() => setPanel("account")} onCreate={() => setPanel("create")} />;
  const actions = <div className={s.cards}>
    <button disabled={busy} onClick={() => { setPanel(undefined); recorder.start(props.recordingDetails, locale); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/></svg>
      <strong>{t["common.record"]}</strong><small>{t["common.onsite"]}</small>
    </button>
    <button disabled={busy} onClick={() => { setPanel(undefined); location.hash = "upload"; }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-6 6 6-6 6 6M3 15v5h18v-5"/></svg>
      <strong>{t["common.upload"]}</strong><small>{t["share.audio"]} · MP3, WAV, M4A</small>
    </button>
  </div>;

  return <div className={s.workspace} lang={locale}>
    {nav()}
    <main>
      <header>
        <button className={s.menu} aria-label={t["common.more"]} onClick={() => setPanel("menu")}><Icon name="menu"/></button>
        <h1>{t["common.home"]}</h1>
        {batch && <button className={s.link} onClick={() => setPanel("usage")}>{quotaCopy[locale].left.replace("{n}",new Intl.NumberFormat(locale).format(batch.free))}</button>}
        {((first && !batch) || trialSeconds) && <button className={s.link} onClick={() => setPanel("rules")}>{trialSeconds ? "🎁 " + t["trial.homeHint"] : t["trial.rules"]}</button>}
        <input type="search" aria-label={t["common.search"]} placeholder={t["common.search"]} value={search} onChange={e => setSearch(e.target.value)} />
      </header>
      {actions}
      {props.details(t)}
      {props.feedback}
      {props.price && <small>{props.price}</small>}
      <header className={s.recent}><h2>{t["common.recent"]}</h2><Link className={s.link} href="/my-meetings">{t["common.all"]} →</Link></header>
      {local.map(item =>
        <button key={item.id} className={s.item} style={{ width: "100%", textAlign: "left" }} disabled={busy}
          data-recording={item.state} onClick={() => recorder.open(item, locale)}>
          <strong>{item.details.title || t["share.audio"] + " · " + new Date(item.started).toLocaleDateString(locale,{ timeZone })}</strong>
          <span>{item.state === "failed" ? t["capture.failed"] : item.state === "interrupted" ? t.interrupted + " · " + t.local : t[item.state]}</span>
          <small>{clock(item.frames / sampleRate)}</small>
          <time>{new Date(item.started).toLocaleString(locale, { timeZone, dateStyle: "medium", timeStyle: "short" })}</time>
        </button>)}
      {loadError && <p role="alert">{t.unavailable} <button className={s.link} onClick={() => setReload(reload + 1)}>{t["capture.retry"]}</button></p>}
      {!items && !loadError && <p role="status">…</p>}
      {matches?.slice(0, 10).map(item => <Link className={s.item} href={"/meetings/" + item.id} key={item.id}>
        <strong><Icon name="sound"/>{item.title}</strong><span>{item.status === "QUOTA_REQUIRED" ? quotaCopy[locale].choose : item.status === "QUOTA_PENDING" ? quotaCopy[locale].pending : statusText(item, t)}</span>
        <small>{item.durationMinutes ? new Intl.NumberFormat(locale, { style: "unit", unit: "minute" }).format(item.durationMinutes) : "—"}</small>
        <time>{new Date(item.createdAt).toLocaleString(locale, { timeZone, dateStyle: "medium", timeStyle: "short" })}</time>
      </Link>)}
      {example && <section className={s.example}>
        <small>{t["library.sample"]}</small><h2>{sampleTitle}</h2>
        <p>{t["library.free"]}</p>
        <button className={s.link} onClick={() => setPanel("sample")}>{t["library.open"]} →</button>
        <button onClick={() => { setPanel("sample"); listen(0); }}>▷ {t["library.listen"]}</button>
        <button onClick={() => { localStorage.setItem(hideKey, "1"); setHidden(true); }}>{t["library.hide"]}</button>
      </section>}
      {!loadError && !example && !local.length && matches?.length === 0 && <p>{search.trim() ? t["common.empty"] : t["library.empty"]}</p>}
    </main>
    <dialog className={s.upload} ref={upload} aria-label={t["common.upload"]} onCancel={e => { if (uploading || batchBusy) e.preventDefault(); }}
      onClose={() => { if (location.hash === "#upload") location.hash = ""; }}>
      <header><h2>{t["common.upload"]}</h2><button className={s.link} onClick={() => setPanel("account")}>{languages[locale]}</button>
        <button disabled={uploading || batchBusy} aria-label={t["common.close"]} onClick={() => upload.current?.close()}>×</button></header>
      {batch && !uploading ? <BatchUpload initial={batch} owner={user.id} locale={locale} single={props.selectFile}
        accept={props.uploadAccept} onBusy={setBatchBusy}/> : <>
      <button className={s.drop} disabled={busy} onClick={() => file.current?.click()} onDragOver={e => e.preventDefault()}
        onDrop={e => {
          e.preventDefault();
          setMultiple(e.dataTransfer.files.length !== 1);
          if (!busy && e.dataTransfer.files.length === 1) props.selectFile(e.dataTransfer.files[0]);
        }}>{t.dropFiles}<small>{t.single} · MP3 · M4A · WAV · OGG · WebM · FLAC</small><span className={s.primary}>{t.pickFiles}</span></button>
      <input hidden ref={file} type="file" accept={props.uploadAccept} onChange={e => {
        const selected = e.target.files?.[0];
        e.target.value = "";
        if (selected) { setMultiple(false); props.selectFile(selected); }
      }}/>
      {multiple && <p role="alert">{t.single}</p>}
      </>}
      {props.filename && <p>{props.filename}</p>}
      {uploading && <><p role="status">{t["capture.uploading"]} {props.progress}%</p>
        <progress value={props.progress} max={100}/><button onClick={props.cancel}>{t["capture.cancel"]}</button></>}
      {props.error && <p role="alert">{props.retry ? t["capture.failed"] : props.error}</p>}
      {props.retry && <button className={s.primary} onClick={props.retry}>{t["capture.retry"]}</button>}
    </dialog>
    <dialog className={section ? s.settings : undefined} ref={modal} aria-label={section ? t.settings : t["common.more"]} onClose={() => { player.current?.pause(); setPanel(undefined); }}>
      {section && <div className={s.rail}>
        <button aria-label="DeepMeeting" onClick={() => setPanel(undefined)}><WaveMark /></button>
        <button className={s.primary} aria-label={t["common.create"]} onClick={() => setPanel("create")}><Icon name="plus" /></button>
        <button aria-label={t["common.home"]} onClick={() => setPanel(undefined)}><Icon name="home" /></button>
        <Link aria-label={t["common.library"]} href="/my-meetings"><Icon name="library" /></Link>
        <button className={s.account} aria-label={user.email ?? t.settings} onClick={() => setPanel("account")}>
          <Avatar name={user.name || user.email || ""}/>
        </button>
      </div>}
      {section && <nav aria-label={t.settings}>
        <h2>{t.settings}</h2>
        {(Object.keys(settingsSections) as SettingsSection[]).map(key =>
          <button key={key} data-section={key} aria-current={section === key ? "page" : undefined}
            onClick={() => { setPanel(key); modal.current?.scrollTo(0, 0); }}>
            <Icon name={settingsSections[key]} />{settings[key]}
          </button>)}
      </nav>}
      <header><h2>{section ? settings[section] : panel === "sample" ? sampleTitle : panel === "rules" ? t["trial.rules"] : panel === "create" ? t["common.create"] : user.email}</h2>
        <button aria-label={t["common.close"]} onClick={() => modal.current?.close()}>×</button></header>
      {panel === "menu" && nav(true)}
      {panel === "create" && actions}
      {panel === "usage" && <AccountUsage owner={user.id} locale={locale} />}
      {saveError && <p role="alert">{t.unavailable}</p>}
      {panel === "settings" && <>
        <p className="text-dm-muted">{settings.profileHelp}</p>
        <h3>{settings.profile}</h3>
        <form onSubmit={event => { event.preventDefault(); void changePreference("name", draftName); }}>
          <small>{user.email}</small>
          <label>{launchCopy[locale].profileName}
            <input className="dm-field" name="name" maxLength={80} value={draftName} disabled={saving}
              onChange={event => setDraftName(event.target.value)} />
          </label>
          <button type="submit" disabled={saving || !displayName(draftName) || draftName.trim() === user.name}>
            {launchCopy[locale].save}
          </button>
        </form>
        <AccountFields section="profile" locale={locale}/>
        <h3>{settings.general}</h3>
      </>}
      {(panel === "account" || panel === "settings") && <div className={section ? s.group : undefined}>
        <label>{t.language}<select name="language" value={language} disabled={saving} onChange={e => void changePreference("language", e.target.value)}>
          <option value="system">{t["common.system"]} · {languages[device]}</option>
          {Object.entries(languages).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select></label>
        {section && <label>{launchCopy[locale].zone}
          <select name="timeZone" value={zone} disabled={saving} onChange={e=>void changePreference("timeZone",e.target.value)}>
            <option value="system">{t["common.system"]} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</option>
            {["UTC",...Intl.supportedValuesOf("timeZone")].map(name=><option key={name}>{name}</option>)}
          </select>
          <small>{new Intl.DateTimeFormat(locale,{timeZone,timeZoneName:"longOffset",hour:"2-digit",minute:"2-digit"}).format(new Date())}</small>
        </label>}
        <label>{t["common.appearance"]}<select name="theme" value={theme} onChange={e => { localStorage.setItem("theme", e.target.value); setTheme(e.target.value); }}>
          <option value="system">{t["common.system"]}</option><option value="light">{t["common.light"]}</option><option value="dark">{t["common.dark"]}</option>
        </select></label>
        {section && <>
          <label>{launchCopy[locale].readingSize}
            <select name="readingSize" value={user.readingSize ?? 16} disabled={saving}
              onChange={event => void changePreference("readingSize", event.target.value)}>
              {readingSizes.map(size => <option key={size} value={size}>{size} px</option>)}
            </select>
          </label>
        </>}
      </div>}
      {panel === "ai" && <>
        <h3>{settings.transcription}</h3>
        <div className={s.group}>
          <label>{settings.meeting}
            <select name="meetingLanguage" value={user.meetingLanguage ?? "auto"} disabled={saving}
              onChange={e => void changePreference("meetingLanguage", e.target.value)}>
              <option value="auto">{settings.auto}</option>
              {Object.entries(meetingLanguages).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
          <label>{settings.fallback}
            <select name="minutesLanguage" value={user.minutesLanguage ?? "auto"} disabled={saving}
              onChange={e => void changePreference("minutesLanguage", e.target.value)}>
              <option value="auto">{t.language}</option>
              {Object.entries(minutesLanguages).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        </div>
        <AccountFields section="ai" locale={locale}>
          <h3>{settings.speakers}</h3>
          <div className={s.group}>
            <label>{t.reviewMode}
              <select value={speakerMode} disabled={saving} onChange={e => void changePreference("speakerMode", e.target.value)}>
                <option value="exceptions">{t.exceptions}</option>
                <option value="always">{t.always}</option>
                <option value="automatic">{t.automatic}</option>
              </select>
            </label>
          </div>
        </AccountFields>
      </>}
      {panel === "privacy" && <AccountFields section="privacy" locale={locale}>
        <h3>{settings.sharing}</h3>
        <div className={s.group}>
          <ShareDuration locale={locale} days={user.shareDays ?? 7} disabled={saving}
            onChange={days => void changePreference("shareDays", String(days))} />
        </div>
      </AccountFields>}
      {panel === "recording" && <>
        <h3>{settings.recordings}</h3>
        <div className={s.group}>
          <label>{settings.mic}
            <select name="microphone" key={devices.length} defaultValue={localStorage.getItem("dm.mic." + user.id) || ""}
              onChange={event => localStorage.setItem("dm.mic." + user.id, event.target.value)}>
              <option value="">{settings.defaultMic}</option>
              {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
            </select>
          </label>
          {devices.length > 0 && <label>{t.backup}
            <select key={devices.length} defaultValue={localStorage.getItem("dm.backup." + user.id) || ""}
              onChange={event => localStorage.setItem("dm.backup." + user.id, event.target.value)}>
              <option value="">{t.off}</option>
              {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
            </select>
          </label>}
        </div>
      </>}
      {panel === "account" && <nav>
        <button onClick={() => setPanel("settings")}>{t.settings}</button>
        <button onClick={() => setPanel("usage")}>{t["usage.title"]}</button>
        <button onClick={() => setPanel("sample")}>{t["library.open"]}</button>
        {!busy && !uploadView && <button onClick={() => signOut({ callbackUrl: "/" })}>{t.signOut}</button>}
      </nav>}
      {panel === "rules" && <p>{t["library.free"]} {trialSeconds ? t["trial.homeHint"] + " (≤ " + new Intl.NumberFormat(locale, { style: "unit", unit: "minute" }).format(trialSeconds / 60) + "). " + t["options.trialUse"] : t.rules} {props.price}</p>}
      {panel === "sample" && <section lang="zh-CN">
        <h2>{t["meeting.minutes"]}</h2>
        {chapters.map(({ title, body, sources }) => <p key={title}>{title}　{body}
          {sources.map(i => <button key={i} className={s.link} onClick={() => listen(i)}>［{clips[i][0]}］</button>)}
        </p>)}
        <a className={s.link} href="/sample/minutes.docx" download>↓ Word (.docx)</a>
        <h2>{t["meeting.transcript"]}</h2>
        {clips.map(([time, speaker, text], index) => <p key={time}><button className={s.link} onClick={() => listen(index)}>▷ {time}</button> {speaker}　{text}</p>)}
        <small lang={locale}>{t.sampleAudio} · {clips[clip][0]}</small>
      </section>}
      <audio hidden={panel !== "sample"} ref={player} controls preload="none" src="/workspace/sample-0.mp3"/>
    </dialog>
  </div>;
}
