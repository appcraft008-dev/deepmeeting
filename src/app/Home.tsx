"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import copy from "./flowCopy.json";
import { AttendeePicker } from "./AccountFields";
import { useI18n } from "@/lib/i18n";
import { Brand } from "./PageFrame";
import RecordingDownload from "./RecordingDownload";
import { toRecordingWav } from "@/lib/recordingWav";
import { detectRecordingFileFormat } from "@/lib/recordingFileFormat";
import MeetingDemo from "./MeetingDemo";
import Workspace from "./Workspace";
import { SiteNavigation, SiteSections, type SiteGrant } from "./HomeSite";
import { homeOffer } from "@/lib/homeOffer";
import siteCopy from "./siteCopy.json";
import workspaceCopy from "./workspaceCopy.json";
import styles from "./home.module.css";

type CaptureState = "idle" | "requesting" | "recording" | "stopping" | "uploading";
const emptyDetails = { title: "", meetingAt: "", attendees: "", location: "", meetingBackground: "", recognitionTerms: "" };
type AudioSubmission = { file: File; startedAt: Date; details: typeof emptyDetails; recording?: "wav" | "original"; uploadId?: string; owner?: string };
type CaptureError = "emptyAudio" | "invalidAudio" | "unreadableAudio" | "uploadError" | "unsupported" | "micStopped" | "micDenied" | "micUnavailable";

const audioFileExtension = /\.(aac|aif|aiff|amr|caf|flac|m4a|m4b|mp3|mp4|oga|ogg|opus|wav|webm|wma|3gp)$/i;
const waveHeights = [10, 15, 11, 24, 31, 23, 38, 51, 42, 64, 54, 38, 69, 82, 45, 59, 32, 54, 43, 21, 31, 18, 12, 15, 8];

export default function Home({ grant, previewSeconds, uploadAccept }: { grant: SiteGrant; previewSeconds: number | null; uploadAccept: string }) {
  const { locale } = useI18n();
  const site = siteCopy[locale];
  const labels = workspaceCopy[locale];
  const paymentsEnabled = previewSeconds !== null;
  const offer = homeOffer(site, locale, previewSeconds) + (paymentsEnabled ? " " + site["site.once"] : "");
  const t = copy[locale];
  const legacyLabels = locale === "en" || locale === "zh-CN";
  const { status: authStatus, data: session } = useSession();
  const user = session?.user;
  const [progress, setProgress] = useState(0);
  const [filename, setFilename] = useState("");
  const request = useRef<XMLHttpRequest | null>(null);

  const [capture, setCapture] = useState<CaptureState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [uploadError, setUploadError] = useState<CaptureError | null>(null);
  const [failedUpload, setFailedUpload] = useState<AudioSubmission | null>(null);
  const [localRecording, setLocalRecording] = useState<{ filename: string; href: string } | null>(null);
  const [lastMeeting, setLastMeeting] = useState<{ id: string; title: string } | null>(null);
  const [uploadView, setUploadView] = useState(false);
  const [details, setDetails] = useState(emptyDetails);
  const [level, setLevel] = useState(0);
  const [screenAwake, setScreenAwake] = useState(false);
  const [recordingInterrupted, setRecordingInterrupted] = useState(false);

  const captureRef = useRef<CaptureState>("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAtRef = useRef(0);
  const mounted = useRef(false);
  const audioMeter = useRef<{ context: AudioContext; frame: number } | null>(null);
  const recordingUrl = useRef<string | null>(null);

  function setCaptureState(state: CaptureState) {
    captureRef.current = state;
    setCapture(state);
  }

  useEffect(() => {
    mounted.current = true;
    const syncUploadView = () => setUploadView(location.hash === "#upload");
    syncUploadView();
    window.addEventListener("hashchange", syncUploadView);

    return () => {
      mounted.current = false;
      window.removeEventListener("hashchange", syncUploadView);
      stopMeter();
      if (recordingUrl.current) URL.revokeObjectURL(recordingUrl.current);
      const recorder = recorderRef.current;
      if (!recorder) return;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
      recorder.stream.getTracks().forEach((track) => track.stop());
      recorderRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (capture !== "recording") return;
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [capture]);

  useEffect(() => {
    if (capture !== "recording") return;
    const track = recorderRef.current?.stream.getAudioTracks()[0];
    let active = true;
    let requesting = false;
    let lock: WakeLockSentinel | undefined;

    const markInterruption = () => setRecordingInterrupted(true);
    async function keepScreenAwake() {
      if (!navigator.wakeLock || document.hidden || requesting || (lock && !lock.released)) return;
      requesting = true;
      try {
        const acquired = await navigator.wakeLock.request("screen");
        if (!active || document.hidden) {
          await acquired.release();
          return;
        }
        lock = acquired;
        setScreenAwake(!acquired.released);
        acquired.addEventListener("release", () => {
          if (active && lock === acquired) setScreenAwake(false);
        }, { once: true });
      } catch {
        if (active) setScreenAwake(false);
      } finally {
        requesting = false;
      }
    }

    function handleVisibility() {
      if (document.hidden) {
        markInterruption();
      } else {
        void keepScreenAwake();
      }
    }

    track?.addEventListener("mute", markInterruption);
    if (track?.muted) markInterruption();
    document.addEventListener("visibilitychange", handleVisibility);
    handleVisibility();
    return () => {
      active = false;
      track?.removeEventListener("mute", markInterruption);
      document.removeEventListener("visibilitychange", handleVisibility);
      void lock?.release().catch(() => undefined);
    };
  }, [capture]);

  useEffect(() => {
    if (authStatus !== "unauthenticated") return;
    const controller = new AbortController();
    fetch("/api/meetings?latest=1", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as { meetings: { id: string; title: string }[] };
        if (!controller.signal.aborted) setLastMeeting(data.meetings[0] ?? null);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [authStatus]);

  function stopMeter() {
    const meter = audioMeter.current;
    if (!meter) return;
    audioMeter.current = null;
    cancelAnimationFrame(meter.frame);
    void meter.context.close().catch(() => undefined);
  }

  function startMeter(stream: MediaStream) {
    try {
      const context = new AudioContext();
      const meter = { context, frame: 0 };
      audioMeter.current = meter;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      void context.resume().catch(() => undefined);
      const samples = new Float32Array(analyser.fftSize);
      let lastUpdate = 0;
      const measure = (now: number) => {
        if (now - lastUpdate >= 100) {
          analyser.getFloatTimeDomainData(samples);
          const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
          setLevel(Math.min(100, Math.round(Math.sqrt(power) * 400)));
          lastUpdate = now;
        }
        meter.frame = requestAnimationFrame(measure);
      };
      meter.frame = requestAnimationFrame(measure);
    } catch {
      stopMeter();
    }
  }

  async function submitAudio(submission: AudioSubmission) {
    if (captureRef.current !== "idle") return;
    const { file, startedAt, recording, details } = submission;
    request.current = null;
    setFilename(file.name);
    setProgress(0);
    if (file.size === 0) {
      setUploadError("emptyAudio");
      setFailedUpload(null);
      return;
    }

    setUploadError(null);
    setFailedUpload(null);
    setCaptureState("uploading");

    let uploadFile = file;
    if (!recording && !audioFileExtension.test(file.name)) {
      try {
        const format = await detectRecordingFileFormat(file);
        if (format) {
          uploadFile = new File([file], `recording.${format.extension}`, { type: format.mime });
        } else if (!file.type.startsWith("audio/")) {
          setUploadError("invalidAudio");
          setCaptureState("idle");
          return;
        }
      } catch {
        setUploadError("unreadableAudio");
        setCaptureState("idle");
        return;
      }
    }

    let id: string;
    try {
      const fd = new FormData();
      const fileTitle = uploadFile === file ? file.name.replace(/\.[^.]+$/, "").trim() : "";
      const date = startedAt.toLocaleDateString(locale, { dateStyle: "medium" });
      const meetingAt = details.meetingAt ? new Date(details.meetingAt) : startedAt;
      fd.append("title", details.title.trim() || (recording ? `${t.recordingTitle} · ${date}` : fileTitle || t.uploadedTitle));
      fd.append("meetingAt", meetingAt.toISOString());
      if (details.title.trim()) fd.append("customTitle", "1");
      if (details.meetingAt) fd.append("customDate", "1");
      for (const field of ["attendees", "location", "meetingBackground", "recognitionTerms"] as const) {
        if (details[field].trim()) fd.append(field, details[field].trim());
      }
      fd.append("file", uploadFile);
      fd.append("asrOutputLang", "auto");

      if (submission.uploadId && submission.owner) {
        fd.append("uploadId", submission.uploadId);
        fd.append("owner", submission.owner);
        id = await new Promise<string>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          request.current = xhr;
          xhr.open("POST", "/api/meetings");
          xhr.responseType = "json";
          xhr.upload.onprogress = e => {
            if (e.lengthComputable) setProgress(Math.floor(e.loaded * 100 / e.total));
          };
          xhr.onload = () => xhr.status === 200 && xhr.response?.id ? resolve(xhr.response.id) : reject();
          xhr.onerror = reject;
          xhr.onabort = () => reject(new DOMException("Canceled", "AbortError"));
          xhr.send(fd);
        });
      } else {
        const res = await fetch("/api/meetings", { method: "POST", body: fd });
        const data = (await res.json().catch(() => ({}))) as { id?: string };
        if (!res.ok || !data.id) throw new Error("Audio upload failed.");
        id = data.id;
      }
    } catch (error) {
      if (!mounted.current) return;
      setFailedUpload(submission);
      setUploadError(error instanceof DOMException && error.name === "AbortError" ? null : "uploadError");
      setCaptureState("idle");
      return;
    }

    if (mounted.current) window.location.href = "/meetings/" + id + (recording ? `?localRecording=${recording === "wav" ? "wav" : "1"}` : "");
  }

  async function startRecording() {
    if (captureRef.current !== "idle") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setUploadError("unsupported");
      return;
    }

    setUploadError(null);
    setCaptureState("requesting");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      const startedAt = new Date();
      const release = () => {
        stopMeter();
        recorder.stream.getTracks().forEach((track) => track.stop());
        recorderRef.current = null;
      };
      recorder.ondataavailable = ({ data }) => {
        if (data.size > 0) chunks.push(data);
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        release();
        setUploadError("micStopped");
        setCaptureState("idle");
      };
      recorder.onstop = async () => {
        release();
        const type = (recorder.mimeType || chunks[0]?.type || "audio/webm").split(";")[0];
        const extension = type === "audio/mp4" ? "m4a" : type.split("/")[1];
        const name = `meeting-recording-${startedAt.getTime()}.${extension}`;
        const file = new File(chunks, name, { type });
        let recording: AudioSubmission["recording"] = "original";
        if (file.size > 0) {
          const saved = await toRecordingWav(file).catch(() => file);
          if (!mounted.current) return;
          if (saved !== file) recording = "wav";
          try {
            if (recordingUrl.current) URL.revokeObjectURL(recordingUrl.current);
            const href = URL.createObjectURL(saved);
            recordingUrl.current = href;
            setLocalRecording({ filename: saved.name, href });

            const link = document.createElement("a");
            link.href = href;
            link.download = saved.name;
            link.hidden = true;
            document.body.append(link);
            try {
              link.click();
            } finally {
              link.remove();
            }
          } catch {
            // A blocked download must not cancel the upload.
          }
        }
        setCaptureState("idle");
        void submitAudio({ file, startedAt, recording, details });
      };
      recorder.start();
      recorderRef.current = recorder;
      startedAtRef.current = startedAt.getTime();
      setElapsed(0);
      setLevel(0);
      setScreenAwake(false);
      setRecordingInterrupted(false);
      startMeter(stream);
      setCaptureState("recording");
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (!mounted.current) return;
      setUploadError(error instanceof DOMException && error.name === "NotAllowedError" ? "micDenied" : "micUnavailable");
      setCaptureState("idle");
    }
  }

  function toggleRecording() {
    if (captureRef.current !== "recording") {
      void startRecording();
      return;
    }

    const recorder = recorderRef.current;
    if (recorder?.state !== "recording") return;
    setCaptureState("stopping");
    recorder.stop();
    recorder.stream.getTracks().forEach((track) => track.stop());
  }

  const isRecording = capture === "recording";
  const isUploading = capture === "uploading";
  const inCapture = isRecording || capture === "stopping";
  const recordingTime = new Date(elapsed * 1000).toISOString().slice(11, 19).replace(/^00:/, "");

  useEffect(() => {
    if (user || uploadView || authStatus === "loading") return;
    if (inCapture) window.scrollTo(0, 0);
    else if (uploadError || localRecording || isUploading) {
      document.getElementById("capture-feedback")?.scrollIntoView({ block: "center" });
    } else if (location.hash === "#start") document.getElementById("start")?.scrollIntoView();
  }, [authStatus, user, uploadView, inCapture, uploadError, localRecording, isUploading]);

  function wave() {
    return <div className={styles.wave} aria-hidden="true">
      {waveHeights.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}
    </div>;
  }

  const feedback = <>
    <div className={styles.status} role="status">
      {capture === "idle" || isRecording ? null : isUploading ? t.uploading : capture === "requesting" ? t.requestingMic : t.stopping}
    </div>
    {uploadError && <p className={styles.error} role="alert">{t[uploadError]}</p>}
    {failedUpload && capture === "idle" && (
      <button type="button" className="dm-button" onClick={() => void submitAudio(failedUpload)}>{t.retryUpload}</button>
    )}
    {localRecording && <div className={styles.recordingDownload}><RecordingDownload {...localRecording} /></div>}
  </>;

  const meetingDetails = (labels: typeof workspaceCopy.en) => <details className={styles.captureDetails}>
    <summary>{labels.details}</summary>
    <fieldset disabled={capture !== "idle"}>
      <label>{labels.title}<input className="dm-field" maxLength={200} value={details.title}
        onChange={(event) => setDetails({ ...details, title: event.target.value })} /></label>
      <label>{labels.meetingBackground}<textarea className="dm-field" rows={3} maxLength={1200} value={details.meetingBackground}
        onChange={(event) => setDetails({ ...details, meetingBackground: event.target.value })} /><small>{t.contextHelp}</small></label>
      <label>{labels.recognitionTerms}<textarea className="dm-field" rows={2} maxLength={500} value={details.recognitionTerms}
        onChange={(event) => setDetails({ ...details, recognitionTerms: event.target.value })} /><small>{t.termsHelp}</small></label>
      <AttendeePicker locale={locale} value={details.attendees} change={attendees=>setDetails({...details,attendees})}/>
      <label>{labels.attendees}<textarea className="dm-field" rows={2} maxLength={2000} value={details.attendees}
        onChange={(event) => setDetails({ ...details, attendees: event.target.value })} /></label>
      <label>{labels.meetingAt}<input className="dm-field" type="datetime-local" value={details.meetingAt}
        onChange={(event) => setDetails({ ...details, meetingAt: event.target.value })} /></label>
      <label>{labels.location}<input className="dm-field" maxLength={250} value={details.location}
        onChange={(event) => setDetails({ ...details, location: event.target.value })} /></label>
    </fieldset>
  </details>;

  if (authStatus === "loading" && !user && capture === "idle") {
    return <div className="dm-centered" aria-busy="true">
      <Brand />
      {paymentsEnabled && <p className={styles.price}>{offer}</p>}
    </div>;
  }
  if (user && !inCapture) {
    return <Workspace key={user.id} user={user} uploadAccept={uploadAccept} uploadView={uploadView}
      busy={capture !== "idle"} uploading={isUploading} progress={progress} filename={filename}
      recordingDetails={details} details={meetingDetails} price={paymentsEnabled ? offer : null}
      feedback={!uploadView && feedback} error={uploadError && t[uploadError]}
      retry={failedUpload && (() => void submitAudio(failedUpload))}
      cancel={() => request.current?.abort()}
      selectFile={file => void submitAudio({ file, startedAt: new Date(), details, owner: user.id, uploadId: crypto.randomUUID() })} />;
  }

  return (
    <div id="top" className={styles.page} lang={locale}>
      <header>
        <div className={styles.headerInner}>
          <Brand />
          {!uploadView && capture === "idle" && <SiteNavigation />}
          <nav className={styles.navigation}>
            <Link className={styles.myMeetings} href="/my-meetings">{legacyLabels ? t.myMeetings : labels["common.library"]}</Link>
            {authStatus === "unauthenticated" && <Link className={styles.myMeetings} href="/signin?callbackUrl=/">{site["auth.login"]}</Link>}
            {!uploadView && capture === "idle" && <a className="dm-primary" href="#start">{site["site.start"]}</a>}
          </nav>
        </div>
      </header>

      {uploadView ? (
        <main className={styles.task}>
          <a className="dm-link" href="#" aria-label={t.back}>{t.back}</a>
          <h1>{t.upload}</h1>
          <section className={styles.panel}>
            <label className={styles.drop} htmlFor="upload-audio" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
              event.preventDefault();
              const file = event.dataTransfer.files[0];
              if (file) void submitAudio({ file, startedAt: new Date(), details });
            }}>
              {t.selectFile}<small>{t.fileLocation}</small><small>{t.formats}</small>
              <input id="upload-audio" className="sr-only" type="file" accept={uploadAccept}
                aria-label={t.selectFile} disabled={capture !== "idle"} onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void submitAudio({ file, startedAt: new Date(), details });
                }} />
            </label>
            {meetingDetails(labels)}
            {feedback}
          </section>
        </main>
      ) : inCapture ? (
        <main className={`${styles.task} ${styles.recording}`}>
          <section className={styles.panel} aria-label={t.recording}>
            <p className={styles.recordingLabel}>{t.recording}</p>
            <time className={styles.timer}>{recordingTime}</time>
            {wave()}
            <label className={styles.meter}>
              {t.microphoneLevel}
              <meter min={0} max={100} value={level} />
            </label>
            {isRecording && <p className={styles.status}>{screenAwake ? t.screenStaysOn : t.keepScreenOn}</p>}
            {recordingInterrupted && <p className={styles.error} role="status">{t.recordingInterrupted}</p>}
            <button type="button" className={`dm-primary ${styles.stop}`} disabled={!isRecording} onClick={toggleRecording}>
              <span className={styles.stopMark} aria-hidden="true" />{t.stop}
            </button>
            {feedback}
          </section>
        </main>
      ) : (
        <main>
          <div className={styles.hero}>
            <h1>{site["site.focus"]} <span>{site["site.notes"]}</span></h1>
            <p>{site["site.record"]} <span>{site["site.replay"]}</span></p>
            <a className="dm-primary" href="#start">{site["site.start"]}</a>
          </div>
          <MeetingDemo>
            <section id="start" tabIndex={-1} className={styles.capture}>
              <h2>{site["info.capture"]}</h2>
              <div className={styles.actions}>
                <div>
                  <div className={styles.preview} aria-hidden="true">
                    <div><small>● {t.recording}</small><b>00:18:42</b>{wave()}</div>
                  </div>
                  <h3>{site["info.live"]}</h3>
                  <p>{site["info.device"]}</p>
                  <button type="button" className="dm-primary" disabled={capture !== "idle"} onClick={toggleRecording}>
                    {legacyLabels ? t.start : labels["common.record"]}<span aria-hidden="true">›</span>
                  </button>
                </div>
                <div>
                  <div className={styles.preview} aria-hidden="true">
                    <div lang="zh-CN">产品设计周会.m4a <time>38:24</time></div>
                  </div>
                  <h3>{site["info.existing"]}</h3>
                  <p>{site["info.convert"]}</p>
                  <a className="dm-button" href="#upload" aria-disabled={capture !== "idle"}
                    onClick={(event) => { if (captureRef.current !== "idle") event.preventDefault(); }}>
                    {legacyLabels ? t.upload : labels["common.upload"]}<span aria-hidden="true">›</span>
                  </a>
                </div>
              </div>
              {meetingDetails(labels)}
              <div id="capture-feedback">{feedback}</div>
              {lastMeeting && capture === "idle" && <div className={styles.recent}>
                <Link className="dm-link" href={`/meetings/${lastMeeting.id}`}>{t.lastMeeting}</Link>
                <span>{lastMeeting.title}</span>
              </div>}
              {paymentsEnabled && <p className={styles.price}>{offer}</p>}
            </section>
          </MeetingDemo>
          {capture === "idle" && <SiteSections grant={grant} offer={offer} paymentsEnabled={paymentsEnabled} />}
        </main>
      )}
    </div>
  );
}
