"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useI18n } from "@/lib/i18n";
import { Brand } from "./PageFrame";
import RecordingDownload from "./RecordingDownload";
import { toRecordingWav } from "@/lib/recordingWav";
import styles from "./home.module.css";

type CaptureState = "idle" | "requesting" | "recording" | "stopping" | "uploading";
type AudioSubmission = { file: File; startedAt: Date; recording?: "wav" | "original"; resultEmail?: string };
type CaptureError = "emptyAudio" | "uploadError" | "unsupported" | "micStopped" | "micDenied" | "micUnavailable";

const emailKey = "dm.result-email";

const copy = {
  en: {
    myMeetings: "My meetings",
    title: "Turn conversations into meeting notes.",
    description: "Record a meeting or upload audio to get an editable transcript and meeting minutes.",
    price: "Free 5-minute preview · €3.99 to unlock a meeting",
    start: "Start recording",
    stop: "Stop recording",
    upload: "Upload audio",
    recording: "Recording",
    requesting: "Waiting for microphone access…",
    stopping: "Preparing recording…",
    uploading: "Uploading audio…",
    retry: "Retry upload",
    emptyAudio: "This audio is empty. Choose another file or make a new recording.",
    uploadError: "Couldn’t upload the audio. Check your connection and retry.",
    unsupported: "Microphone recording requires a supported browser and a secure connection. You can upload an audio file here.",
    micStopped: "The microphone stopped unexpectedly. Try recording again.",
    micDenied: "Allow microphone access in your browser to record, or upload an audio file.",
    micUnavailable: "Couldn’t start recording. Check that a microphone is available or upload an audio file.",
    recordingTitle: "Meeting recording",
    uploadedTitle: "Uploaded recording",
    email: "Email address",
    emailHelp: "Get a link to this meeting when it’s ready.",
    remember: "Remember on this device",
    confirm: "Email me when ready",
    change: "Change",
    cancel: "Cancel",
    recipient: "Send results to",
  },
  zh: {
    myMeetings: "我的会议",
    title: "把会议对话变成纪要。",
    description: "录制会议或上传音频，即可获得可编辑的逐字稿和会议纪要。",
    price: "免费预览前 5 分钟 · 每场会议 €3.99 解锁",
    start: "开始录音",
    stop: "停止录音",
    upload: "上传音频",
    recording: "录音中",
    requesting: "正在请求麦克风权限…",
    stopping: "正在准备录音…",
    uploading: "正在上传音频…",
    retry: "重试上传",
    emptyAudio: "音频为空。请选择其他文件或重新录音。",
    uploadError: "无法上传音频。请检查网络连接后重试。",
    unsupported: "录音需要浏览器支持，并且需要安全连接。你也可以直接上传音频文件。",
    micStopped: "麦克风意外停止。请重新录音。",
    micDenied: "请在浏览器中允许麦克风访问，或直接上传音频文件。",
    micUnavailable: "无法开始录音。请检查麦克风是否可用，或直接上传音频文件。",
    recordingTitle: "会议录音",
    uploadedTitle: "上传的录音",
    email: "电子邮箱",
    emailHelp: "结果生成后，我们会把会议链接发送给你。",
    remember: "在此设备上记住邮箱",
    confirm: "结果生成后发邮件给我",
    change: "更改",
    cancel: "取消",
    recipient: "结果将发送至",
  },
};

export default function Home({ paymentsEnabled }: { paymentsEnabled: boolean }) {
  const { lang } = useI18n();
  const t = copy[lang];
  const { status: authStatus } = useSession();

  const [capture, setCapture] = useState<CaptureState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [uploadError, setUploadError] = useState<CaptureError | null>(null);
  const [failedUpload, setFailedUpload] = useState<AudioSubmission | null>(null);
  const [localRecording, setLocalRecording] = useState<{ filename: string; href: string } | null>(null);
  const [recipient, setRecipient] = useState("");
  const [rememberedEmail, setRememberedEmail] = useState("");
  const [editingEmail, setEditingEmail] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureRef = useRef<CaptureState>("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAtRef = useRef(0);
  const mounted = useRef(false);
  const defaultRecipient = useRef("");
  const activeUpload = useRef<AudioSubmission | null>(null);
  const recordingUrl = useRef<string | null>(null);

  function setCaptureState(state: CaptureState) {
    captureRef.current = state;
    setCapture(state);
  }

  useEffect(() => {
    mounted.current = true;
    const restoreEmail = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(emailKey);
        if (!saved) return;
        defaultRecipient.current = saved;
        setRememberedEmail(saved);
        setRecipient(saved);
      } catch {
        // Storage is optional.
      }
    }, 0);

    return () => {
      mounted.current = false;
      window.clearTimeout(restoreEmail);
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
    if (authStatus !== "authenticated") return;
    const guestClaimStorage = "dm_claimed_guest_meetings_v1";

    async function claimGuestMeetings() {
      try {
        if (window.localStorage.getItem(guestClaimStorage) === "1") return;
        const res = await fetch("/api/auth/claim-guest", { method: "POST" });
        if (res.ok) window.localStorage.setItem(guestClaimStorage, "1");
      } catch {
        // Guest claims are best-effort.
      }
    }

    void claimGuestMeetings();
  }, [authStatus]);

  function confirmEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "").trim().toLowerCase();
    if (!email) return;

    const remember = form.has("remember");
    const submission = activeUpload.current;
    if (submission) submission.resultEmail = email;
    if (remember || !submission) defaultRecipient.current = email;
    else if (rememberedEmail) defaultRecipient.current = "";
    setRecipient(email);
    setRememberedEmail(remember ? email : "");
    setEditingEmail(false);

    try {
      if (remember) window.localStorage.setItem(emailKey, email);
      else window.localStorage.removeItem(emailKey);
    } catch {
      // The confirmed address still applies to this upload.
    }
  }

  async function submitAudio(submission: AudioSubmission) {
    if (captureRef.current !== "idle") return;
    const { file, startedAt, recording } = submission;
    if (file.size === 0) {
      setUploadError("emptyAudio");
      return;
    }

    const initialEmail = submission.resultEmail ?? defaultRecipient.current;
    submission.resultEmail = initialEmail;
    activeUpload.current = submission;
    setRecipient(initialEmail);
    setEditingEmail(false);
    setUploadError(null);
    setFailedUpload(null);
    setCaptureState("uploading");

    let id: string;
    try {
      const fd = new FormData();
      const fileTitle = file.name.replace(/\.[^.]+$/, "").trim();
      const date = startedAt.toLocaleDateString(lang === "zh" ? "zh-CN" : "en-US", { dateStyle: "medium" });
      fd.append("title", recording ? `${t.recordingTitle} · ${date}` : fileTitle || t.uploadedTitle);
      fd.append("meetingAt", startedAt.toISOString());
      fd.append("file", file);
      fd.append("asrOutputLang", "auto");
      if (initialEmail) fd.append("resultEmail", initialEmail);

      const res = await fetch("/api/meetings", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { id?: string };
      if (!res.ok || !data.id) throw new Error("Audio upload failed.");
      id = data.id;
    } catch {
      if (!mounted.current) return;
      setFailedUpload(submission);
      setUploadError("uploadError");
      setCaptureState("idle");
      return;
    }

    if (!mounted.current) return;
    const email = submission.resultEmail;
    if (email && email !== initialEmail) {
      try {
        const res = await fetch(`/api/meetings/${id}/delivery`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error("Email delivery could not be queued.");
      } catch {
        try {
          window.sessionStorage.setItem(`${emailKey}.pending.${id}`, email);
        } catch {
          // The result page still offers email delivery.
        }
      }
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
        void submitAudio({ file, startedAt, recording });
      };
      recorder.start();
      recorderRef.current = recorder;
      startedAtRef.current = startedAt.getTime();
      setElapsed(0);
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
  const showEmailForm = editingEmail || (isUploading && !recipient);
  const recordingTime = new Date(elapsed * 1000).toISOString().slice(11, 19).replace(/^00:/, "");

  return (
    <div className={styles.page} lang={lang}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Brand />
          <Link className={styles.myMeetings} href="/my-meetings">{t.myMeetings}</Link>
        </div>
      </header>

      <main className={styles.capture}>
        <h1>{t.title}</h1>
        <p className={styles.description}>{t.description}</p>

        {!isUploading && (
          <div className={styles.actions}>
            <button type="button" className="dm-primary" disabled={capture !== "idle" && !isRecording} onClick={toggleRecording}>
              <span className={isRecording ? styles.stopMark : styles.recordMark} aria-hidden="true" />
              {isRecording ? t.stop : t.start}
            </button>
            <button type="button" className="dm-button" disabled={capture !== "idle"} onClick={() => fileInputRef.current?.click()}>
              {t.upload}
            </button>
          </div>
        )}
        <input
          ref={fileInputRef}
          hidden
          type="file"
          accept="audio/*,.webm,.m4a,.mp3,.wav,.ogg"
          disabled={capture !== "idle"}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void submitAudio({ file, startedAt: new Date() });
          }}
        />

        <div className={styles.status} role="status">
          {capture === "idle" ? null : isRecording ? (
            <>{t.recording} <time aria-hidden="true">{recordingTime}</time></>
          ) : isUploading ? t.uploading : t[capture]}
        </div>
        {uploadError && <p className={styles.error} role="alert">{t[uploadError]}</p>}
        {failedUpload && capture === "idle" && (
          <button type="button" className="dm-button" onClick={() => void submitAudio(failedUpload)}>{t.retry}</button>
        )}
        {localRecording && <div className={styles.recordingDownload}><RecordingDownload {...localRecording} /></div>}

        {showEmailForm ? (
          <form className={styles.emailForm} onSubmit={confirmEmail}>
            <p>{t.emailHelp}</p>
            <label className={styles.emailField}>
              {t.email}
              <input
                className="dm-field"
                type="email"
                name="email"
                autoComplete="email"
                defaultValue={recipient}
                maxLength={254}
                pattern="[^@\s]+@[^@\s]+\.[^@\s]+"
                required
              />
            </label>
            <label className={styles.remember}>
              <input type="checkbox" name="remember" defaultChecked={Boolean(rememberedEmail)} />
              {t.remember}
            </label>
            <div className={styles.emailActions}>
              <button type="submit" className="dm-primary">{t.confirm}</button>
              {editingEmail && <button type="button" className="dm-link" onClick={() => setEditingEmail(false)}>{t.cancel}</button>}
            </div>
          </form>
        ) : recipient ? (
          <div className={styles.recipient}>
            <span>{t.recipient} <strong>{recipient}</strong></span>
            {capture === "idle" && (
              <button type="button" className="dm-link" onClick={() => setEditingEmail(true)}>{t.change}</button>
            )}
          </div>
        ) : null}
        {paymentsEnabled && <p className={styles.price}>{t.price}</p>}
      </main>
    </div>
  );
}
