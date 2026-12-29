"use client";

import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { WaveMark } from "./PageFrame";
import { useRouter } from "next/navigation";
import { captureRecording } from "@/lib/captureRecording";
import { listRecordings, loadRecording, sampleRate, saveRecording, type Recording } from "@/lib/localRecording";
import { systemLanguage, type Language } from "@/lib/workspaceLanguage";
import copy from "./workspaceCopy.json";
import s from "./recorder.module.css";

type Session = Awaited<ReturnType<typeof captureRecording>>;
type Controls = {
  start: (details: Record<string, string>, locale: Language) => void;
  open: (item: Recording, locale: Language) => void;
  busy: boolean;
  activeId?: string;
  items: Recording[];
};

const Context = createContext<Controls | null>(null);
export const useRecorder = () => useContext(Context)!;
export const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19);

export function RecordingNotes({ item, locale }: { item: Recording; locale: Language }) {
  return <>
    {item.gaps.map(gap => <p key={gap.to}>{copy[locale].gap} · {clock(gap.at)} · {new Date(gap.from).toLocaleString(locale)} – {new Date(gap.to).toLocaleString(locale)}</p>)}
    {item.marks.length > 0 && <p>⚑ {item.marks.map(clock).join(" · ")}</p>}
    {item.notes && <p style={{ whiteSpace: "pre-wrap" }}>{item.notes}</p>}
  </>;
}

export function LocalRecorder({ children }: { children: ReactNode }) {
  const { data } = useSession();
  return <Recorder key={data?.user?.id} owner={data?.user?.id}>{children}</Recorder>;
}

function Recorder({ children, owner }: { children: ReactNode; owner?: string }) {
  const router = useRouter();
  const [locale, setLocale] = useState<Language>("en");
  const t = copy[locale];
  const [items, setItems] = useState<Recording[]>([]);
  const [current, setCurrent] = useState<Recording>();
  const [playback, setPlayback] = useState<File>();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [tail, setTail] = useState<Int16Array<ArrayBuffer>[]>([]);
  const [online, setOnline] = useState(true);
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState(false);
  const [paused, setPaused] = useState(false);
  const [mini, setMini] = useState(false);
  const [edit, setEdit] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [microphone, setMicrophone] = useState("");
  const [silent, setSilent] = useState(false);
  const active = useRef<Session | null>(null);
  const mounted = useRef(false);
  const working = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = pending || !!current;

  async function reload() {
    if (!owner) return;
    const records = await listRecordings(owner);
    if (mounted.current) setItems(records.sort((a, b) => b.started - a.started));
  }

  const initialize = useEffectEvent(async () => {
    setLocale(systemLanguage(navigator.language));
    setOnline(navigator.onLine);
    await reload().catch(() => setError(t.storageError));
  });

  useEffect(() => {
    mounted.current = true;
    void initialize();
    return () => {
      mounted.current = false;
      active.current?.leave();
    };
  }, []);

  useEffect(() => {
    if (!playback) return;
    const href = URL.createObjectURL(playback);
    setUrl(href);
    return () => URL.revokeObjectURL(href);
  }, [playback]);

  useEffect(() => {
    if (current && !mini) dialog.current?.showModal();
    else dialog.current?.close();
  }, [current, mini]);

  function close() {
    setPlayback(undefined);
    setTail([]);
    setCurrent(undefined);
    setMini(false);
    setEdit(false);
  }

  async function run(action: () => Promise<unknown>) {
    if (working.current) return;
    working.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch {
      setError(t.storageError);
    } finally {
      setSending(false);
      working.current = false;
      setPending(false);
    }
  }

  async function update(item: Recording, state: Recording["state"]) {
    const next = { ...item, state };
    await saveRecording(next);
    await reload();
    return next;
  }

  async function upload(item: Recording, automatic = false) {
    setSending(true);
    const file = await loadRecording(item);
    if (!automatic && item.state === "local") {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
    const form = new FormData();
    for (const [key, value] of Object.entries(item.details)) if (value.trim()) form.set(key, value.trim());
    if (item.details.title.trim()) form.set("customTitle", "1");
    if (item.details.meetingAt) form.set("customDate", "1");
    form.set("title", item.details.title.trim() || file.name.replace(/\.wav$/, ""));
    form.set("meetingAt", new Date(item.details.meetingAt || item.started).toISOString());
    form.set("asrOutputLang", "auto");
    form.set("uploadId", item.id);
    form.set("owner", item.owner);
    form.set("file", file);
    let id: string;
    try {
      const res = await fetch("/api/meetings", { method: "POST", body: form });
      if (!res.ok) throw new Error();
      id = (await res.json()).id;
      if (!id) throw new Error();
    } catch {
      const failed = await update(item, "failed");
      if (!automatic) {
        setCurrent(failed);
        setPlayback(file);
      }
      setError(t["capture.failed"]);
      return;
    }
    await saveRecording({ ...item, meetingId: id });
    await reload();
    close();
    if (mounted.current && (!automatic || location.pathname === "/")) router.push("/meetings/" + id + (!automatic && item.state === "local" ? "?localRecording=wav" : ""));
  }

  const reconnect = useEffectEvent(() => {
    const waiting = items.find(item => !item.meetingId && item.state === "waiting");
    if (waiting && navigator.onLine && !busy && !error) void run(() => upload(waiting, true));
  });
  useEffect(() => {
    const change = () => {
      setOnline(navigator.onLine);
      reconnect();
    };
    reconnect();
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, [items, busy, error]);

  async function finish(mode: "stop" | "interrupt" | "discard", disconnected = false, language = locale) {
    const session = active.current;
    if (!session) return;
    const item = session.draft;
    const unsaved = await session.stop();
    active.current = null;
    setMini(false);
    if (unsaved.length) {
      setTail(unsaved);
      setPlayback(await loadRecording(item, unsaved));
      setError(copy[language].storageError);
      return;
    }
    if (!item.frames || mode === "discard") {
      if (!item.frames && mode !== "discard") setError(copy[language].interrupted);
      if (item.frames) await saveRecording(item, undefined, true);
      close();
      await reload();
      return;
    }
    const next = await update(item, mode === "interrupt" ? "interrupted" : "local");
    setCurrent(next);
    if (disconnected && mounted.current) {
      const backup = localStorage.getItem("dm.backup." + owner);
      if (backup && backup !== session.device && navigator.permissions) {
        const permission = await navigator.permissions.query({ name: "microphone" as PermissionName }).catch(() => null);
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (mounted.current && permission?.state === "granted" &&
          devices.some(d => d.kind === "audioinput" && d.deviceId === backup && d.label)) {
          if (await start(next, language, backup)) return;
        }
      }
    }
    if (mode === "stop" && navigator.onLine) await upload(next);
    else setPlayback(await loadRecording(next));
  }

  async function start(item: Recording, language: Language, deviceId?: string) {
    if (active.current || !owner || item.owner !== owner) return;
    setLocale(language);
    setPaused(false);
    setLevels([]);
    setSilent(false);
    setSeconds(item.frames / sampleRate);
    const interrupted = (lost: boolean) => void run(() => finish("interrupt", lost, language));
    try {
      const draft = structuredClone(item);
      const session = await captureRecording(draft, (frames, peak, silent) => {
        setSeconds(frames / sampleRate);
        setLevels(old => [...old.slice(-119), peak]);
        setSilent(silent);
      }, interrupted, deviceId, localStorage.getItem("dm.mic." + owner));
      if (!mounted.current) return session.leave();
      active.current = session;
      setMicrophone(session.label);
      setCurrent(draft);
      setPlayback(undefined);
      return true;
    } catch {
      setError(copy[language]["common.record"] + " · " + copy[language].unavailable);
    }
  }

  const controls: Controls = {
    busy, items, activeId: current?.id,
    start(details, language) {
      if (!owner || busy) return;
      const started = Date.now();
      void run(() => start({
        id: crypto.randomUUID(), owner, details, started, frames: 0, savedAt: started,
        state: "interrupted", marks: [], notes: "", gaps: [],
      }, language));
    },
    open(item, language) {
      if (busy) return;
      setLocale(language);
      void run(async () => {
        setPlayback(await loadRecording(item));
        setCurrent(item);
      });
    },
  };

  function discard() {
    if (!current || !window.confirm(t.discard + "？")) return;
    void run(async () => {
      if (!playback) return finish("discard");
      await saveRecording(current, undefined, true);
      close();
      await reload();
    });
  }

  const status = <strong className={paused ? s.paused : s.live}>{paused ? "Ⅱ " + t["capture.paused"] : "● " + t["capture.live"]}</strong>;
  const pause = <button disabled={pending} onClick={() => run(async () => {
    await active.current?.pause(!paused);
    if (active.current?.interrupted) await finish("interrupt");
    else { setSilent(false); setPaused(!paused); }
  })}>{paused ? t["capture.resume"] : t["capture.pause"]}</button>;
  const stop = <button className={s.stop} disabled={pending} onClick={() => run(() => finish("stop"))}>{t["capture.finish"]}</button>;

  return <Context.Provider value={controls}>
    {children}
    {error && !current && <div role="alert" className={s.bar}>{error}<button onClick={() => setError("")}>{t["common.close"]}</button></div>}
    {mini && current && <div className={s.bar}>
      <button onClick={() => setMini(false)}>{status}　{clock(seconds)}</button>{pause}{stop}
      {silent && <span role="status">{t.silence}</span>}
    </div>}
    <dialog ref={dialog} className={s.panel} lang={locale} onCancel={e => {
      e.preventDefault();
      if (!pending && !tail.length) { if (playback) close(); else setMini(true); }
    }}>
      {sending && !playback && <p role="status">{t["capture.uploading"]}</p>}
      {current && (playback ? <>
        <h2>{current.details.title || playback.name}</h2>
        <p>{current.state === "failed" ? t["capture.failed"] : t[current.state]} · {clock(current.frames / sampleRate)}</p>
        <audio controls src={url} />
        <RecordingNotes item={current} locale={locale}/>
        <a download={playback.name} href={url}>{t.download}</a>
        {tail.length ? <button className={s.primary} disabled={pending} onClick={() => run(async () => {
          const samples = new Int16Array(tail.reduce((n, part) => n + part.length, 0));
          let offset = 0;
          for (const part of tail) {
            samples.set(part, offset);
            offset += part.length;
          }
          await saveRecording(current, samples);
          setTail([]);
          await reload();
        })}>{t.saveAgain}</button> : <div>
          {current.state === "interrupted" && <button disabled={pending} onClick={() => run(() => start(current, locale))}>{t["capture.resume"]}</button>}
          <button disabled={pending} className={s.primary} onClick={() => run(async () => {
            if (navigator.onLine) await upload(current);
            else { await update(current, "waiting"); close(); }
          })}>{pending ? t["capture.uploading"] : !online ? t.uploadLater : current.state === "failed" ? t["capture.retry"] : t["common.upload"]}</button>
          <button disabled={pending} onClick={() => run(async () => {
            if (current.state === "waiting") await update(current, "local");
            close();
          })}>{t.later}</button>
          <button disabled={pending} onClick={discard}>{t.discard}</button>
        </div>}
      </> : sending ? null : <>
        <header><span className="dm-brand"><WaveMark />DeepMeeting</span>
        <input aria-label={t.title} placeholder={t.title} maxLength={200} defaultValue={current.details.title}
          onChange={event => { current.details.title = event.target.value; }}/>
          <button disabled={pending} onClick={() => setMini(true)}>− {t["capture.minimize"]}</button>
          <button disabled={pending} onClick={discard}>{t.discard}</button>
        </header>
        {status}
        <time>{clock(seconds)}</time>
        <div className={s.wave} data-paused={paused}>{levels.map((level, index) =>
          <i key={index} style={{ height: Math.max(4, Math.min(100, level * 300)) + "%" }}/>)}</div>
        <p>{microphone}</p>
        <div><button disabled={pending} onClick={() => { current.marks.push(seconds); setEdit(true); }}>⚑ {t["capture.mark"]}</button>
          <button onClick={() => setEdit(true)}>{t["capture.note"]}</button></div>
        {(edit || current.notes) && <textarea aria-label={t["capture.note"]} placeholder={t["capture.idea"]} defaultValue={current.notes}
          onChange={event => { current.notes = event.target.value; }}/>}
        <div className={s.controls}>{pause}{stop}</div>
        <p role="status">{silent ? t.silence : t["capture.keep"]}</p>
        <RecordingNotes item={{ ...current, notes: "" }} locale={locale}/>
      </>)}
      {error && <p role="alert">{error}</p>}
    </dialog>
  </Context.Provider>;
}
