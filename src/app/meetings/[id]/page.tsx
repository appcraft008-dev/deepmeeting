"use client";

import { hasFullResults } from "@/lib/meetingPayments";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { PageFrame, StatusPanel } from "../../PageFrame";
import { useRecorder, RecordingNotes } from "../../LocalRecorder";
import RecordingDownload from "../../RecordingDownload";
import MeetingSave from "../../MeetingSave";
import { partialMinutesFailure, partialMinutesProcessing, partialMinutesRequested } from "@/lib/partialTranscript";
import { attendeesDisplayString } from "@/lib/attendees";
import launchCopy from "../../launchCopy.json";
import { useSession } from "next-auth/react";
import { useI18n } from "@/lib/i18n";
import { defaultMinutesLanguage, isMinutesLanguage, minutesLanguages, type MinutesJson } from "@/lib/minutesModes";
import type { EditableTranscriptSegment } from "@/lib/transcriptSegments";
import MeetingDetails, { type MeetingMetadata } from "./MeetingDetails";
import ResultDelivery, { type Delivery } from "./ResultDelivery";
import ResultMinutes, { formatTime } from "./ResultMinutes";
import { minutesExportText } from "@/lib/minutesBlocks";
import { systemLanguage } from "@/lib/workspaceLanguage";
import workspaceCopy from "../../workspaceCopy.json";
import type { SpeakerReview } from "@/lib/speakerReview";
import SpeakerReviewPanel from "./SpeakerReviewPanel";
import PrivateNotes from "./PrivateNotes";
import { transcriptText } from "@/lib/meetingShare";
import ShareDialog from "./ShareDialog";
import WordExport from "./WordExport";
import MinutesEditor from "./MinutesEditor";
import TranscriptEditor from "./TranscriptEditor";
import Settlement, { type SettlementRow } from "../../Settlement";
import QuotaDialog, { type QuotaMeeting } from "./QuotaDialog";
import styles from "./result.module.css";

type Meeting = QuotaMeeting & MeetingMetadata & {
  id: string;
  status: string;
  speakerReview?: SpeakerReview;
  briefText?: string;
  trialState?: string;
  cancelRevision?: number;
  trial?: { language?: string | null; eligible: boolean; maxSeconds: number; revision: number };
  partialTranscript?: { lastEndSec: number; tailGapSec: number | null } | null;
  canSave: boolean;
  saved: boolean;
  archivedAt?: string | null;
  signedIn: boolean;
  payStatus?: string;
  paymentsEnabled: boolean;
  canUpgradePreview: boolean;
  createdAt: string;
  settlement?: SettlementRow & { language?: string };
  expiresAt?: string | null;
  previewExpired?: boolean;
  minutesPreview?: string;
  minutesOutputLang?: string;
  audioFilename: string;
  transcript?: {
    id?: string;
    revision?: number;
    rawJson?: { segments?: EditableTranscriptSegment[]; previewSec?: number };
    editedJson?: {
      segments?: EditableTranscriptSegment[];
      userSegments?: EditableTranscriptSegment[];
      meta?: { composedHash?: string };
    } | null;
  } | null;
  minutes?: { revision: number; minutesText?: string; minutesJson?: MinutesJson; mode?: string; detailLevel?: string; sourceHash?: string } | null;
  delivery?: Delivery | null;
  error?: string | null;
  queueAheadPaid?: number;
};

type Quality = { largestGapSec: number; segGaps: number; noWords: number };

const stages: Record<string, [string, string]> = {
  UPLOADED: ["Recording uploaded", "录音已上传"],
  RETRANSCRIBE_REQUESTED: ["Waiting to transcribe", "等待转写"],
  TRANSCRIBING: ["Transcribing audio", "正在转写录音"],
  NORMALIZING: ["Aligning the transcript", "正在整理转写稿"],
  REPAIRING: ["Checking the transcript", "正在检查转写稿"],
  TRANSCRIBED: ["Transcript ready", "转写稿已生成"],
  MINUTES_QUEUED: ["Waiting to generate results", "等待生成结果"],
  GENERATING: ["Writing summary and minutes", "正在生成总结和纪要"],
  SUMMARIZING: ["Writing minutes", "正在生成纪要"],
};

async function request(path: string, method: "POST" | "GET", body?: unknown) {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

export default function MeetingPage() {
  const { t, lang, locale } = useI18n();
  const { data: session } = useSession();
  const labels = launchCopy[locale];
  const tr = (en: string, zh: string) => lang === "zh" ? zh : en;
  const { id } = useParams<{ id: string }>();
  const localNotes = useRecorder().items.find(item => item.meetingId === id);
  const searchParams = useSearchParams();
  const paidFlag = searchParams.get("paid") === "1";
  const canceledFlag = searchParams.get("canceled") === "1";
  const localRecordingFormat = searchParams.get("localRecording");
  const savedAsWav = localRecordingFormat === "wav";
  const localRecording = savedAsWav || localRecordingFormat === "1";
  const path = `/api/meetings/${id}`;

  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [showPartial, setShowPartial] = useState(false);
  const [selectedView, setView] = useState<"brief" | "minutes" | "transcript" | "notes">("brief");
  const view = selectedView === "brief" && !meeting?.briefText ? "minutes" : selectedView;
  const [notesOpened, setNotesOpened] = useState(false);
  const [notesDirty, setNotesDirty] = useState(false);
  const [minutesDirty, setMinutesDirty] = useState(false);
  const [quote, setQuote] = useState("");
  const [selection, setSelection] = useState("");
  const [writing, setWriting] = useState(false);
  const [initialSpeaker, setInitialSpeaker] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [working, setWorking] = useState("");
  const [audioTime, setAudioTime] = useState(-1);
  const [audioError, setAudioError] = useState(false);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const audio = useRef<HTMLAudioElement>(null);
  const transcriptHeading = useRef<HTMLHeadingElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const [transcriptDirty, setTranscriptDirty] = useState(false);
  const dirty = useRef(false);
  const latestLoad = useRef(0);

  const refresh = useCallback(async () => {
    const loadNumber = ++latestLoad.current;
    try {
      const response = await fetch(paidFlag ? `${path}?paid=1` : path, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.meeting) throw new Error();
      if (loadNumber === latestLoad.current) {
        setMeeting(data.meeting);
        setLoadError(false);
      }
    } catch {
      if (loadNumber === latestLoad.current) setLoadError(true);
    }
  }, [path, paidFlag]);

  const stage = meeting ? stages[meeting.status] : undefined;
  const generating = !!meeting && ["SUMMARIZING", "GENERATING", "MINUTES_QUEUED"].includes(meeting.status);
  const paid = meeting?.payStatus === "PAID";
  const fullAccess = hasFullResults(meeting?.payStatus);
  const expired = meeting?.previewExpired || meeting?.status === "PREVIEW_EXPIRED";
  const overLimit = meeting?.status === "PREVIEW_LIMIT";
  const failed = meeting?.status === "ERROR";
  const partial = meeting?.partialTranscript;
  const partialBusy = meeting?.status === partialMinutesRequested || meeting?.status === partialMinutesProcessing;
  const partialAudioAvailable = Boolean(partial && (!meeting?.expiresAt || new Date(meeting.expiresAt).getTime() > now));
  const previewReady = !fullAccess && meeting?.status === "PREVIEW_DONE" && !expired;
  const fullReady = fullAccess && meeting?.status === "DONE";
  const briefReady = fullAccess && meeting?.status === "BRIEF_READY";
  const trial = meeting?.trial;
  const trialLocale = trial ? systemLanguage(trial.language && trial.language !== "system" ? trial.language : navigator.language)
    : lang === "zh" ? "zh-CN" : "en";
  const trialLabels = workspaceCopy[trialLocale];
  const ready = previewReady || fullReady || briefReady;
  const upgrading = fullAccess && meeting?.status === "PREVIEW_DONE";
  const pendingMail = meeting?.delivery?.status === "PENDING" || meeting?.delivery?.status === "SENDING";
  const shouldPoll = ["QUEUED","PENDING"].includes(meeting?.settlement?.refund ?? "") || meeting?.status === "QUOTA_PENDING" || partialBusy || !meeting?.speakerReview && (!failed && !expired && !overLimit && Boolean(stage || upgrading || pendingMail || (paidFlag && !paid)));
  const audioAvailable = previewReady || Boolean((fullReady || briefReady) && (!meeting?.expiresAt || new Date(meeting.expiresAt).getTime() > now));
  const segments = useMemo(() => {
    const transcript = meeting?.transcript;
    // The composed view takes precedence over stored segments, so repairs and speaker names are visible.
    return transcript?.editedJson?.segments ?? transcript?.editedJson?.userSegments ?? transcript?.rawJson?.segments ?? [];
  }, [meeting?.transcript]);

  const invalidateRequests = useCallback(() => { latestLoad.current++; }, []);

  useEffect(() => {
    void refresh();
    return invalidateRequests;
  }, [refresh, invalidateRequests]);

  useEffect(() => {
    if (!shouldPoll) return;
    const timer = window.setInterval(() => { void refresh(); }, 2500);
    return () => window.clearInterval(timer);
  }, [refresh, shouldPoll]);

  useEffect(() => {
    if (!stage && !meeting?.expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), stage ? 1000 : 60000);
    return () => window.clearInterval(timer);
  }, [stage, meeting?.expiresAt]);

  function onMetadataSaved(metadata: MeetingMetadata) {
    latestLoad.current++;
    setMeeting((current) => current && { ...current, ...metadata });
  }

  function onDeliveryUpdated(delivery: Delivery) {
    latestLoad.current++;
    setMeeting((current) => current && { ...current, delivery });
  }

  function openView(next: "brief" | "minutes" | "transcript" | "notes") {
    if (editing && next !== "transcript") {
      if (dirty.current && !window.confirm(tr("Discard unsaved transcript edits?", "放弃未保存的转写稿修改？"))) return;
      dirty.current = false;
      setTranscriptDirty(false);
      setEditing(false);
    }
    if (next === "notes") setNotesOpened(true);
    setSelection("");
    setView(next);
  }

  function captureSelection() {
    if (!meeting?.saved || view === "notes") return;
    const selected = window.getSelection();
    const parent = selected?.anchorNode?.parentElement;
    const source = parent?.closest("#meeting-minutes, #meeting-transcript, [aria-labelledby=brief-heading]");
    if (!selected?.focusNode || !source?.contains(selected.focusNode)) return setSelection("");
    const start = parent?.closest("li[data-time]")?.getAttribute("data-time");
    const text = selected.toString().trim();
    setSelection(text ? (start ? "{{t:" + start + "}} " : "") + text : "");
  }

  function changeEditing(next: boolean, speaker?: string) {
    if (!next && dirty.current && !window.confirm(tr("Discard unsaved transcript edits?", "放弃未保存的转写稿修改？"))) return;
    dirty.current = false;
    setTranscriptDirty(false);
    audio.current?.pause();
    setInitialSpeaker(speaker);
    setEditing(next);
    if (!next) void refresh();
    if (!speaker) window.requestAnimationFrame(() => (next ? editorHeading.current : transcriptHeading.current)?.focus());
  }

  function listen(time: number, revealTranscript = false) {
    const player = audio.current;
    if (!player) return;
    setAudioError(false);
    player.currentTime = Math.max(0, time);
    player.play().catch(() => setAudioError(true));
    if (revealTranscript) {
      setView("transcript");
      const index = segments.findIndex((segment) => time >= segment.startSec && time < segment.endSec);
      window.requestAnimationFrame(() => {
        const timestamp = index < 0 ? null : document.getElementById(`transcript-timestamp-${index}`);
        (timestamp ?? transcriptHeading.current)?.focus();
      });
    }
  }

  function pay() {
    const url = `/checkout/start?meetingId=${encodeURIComponent(id)}`;
    const popup = window.open(url, "stripe_checkout", "width=520,height=720");
    if (!popup) {
      window.location.href = url;
      return;
    }
    setNotice({ text: tr("Checkout opened in a new window.", "付款页面已在新窗口打开。") });
    // The opener reload on success is also used by the existing checkout flow.
  }

  async function runAction(action: string, suffix: string, success: string, error: string, body?: unknown) {
    setWorking(action);
    setNotice(null);
    try {
      await request(`${path}/${suffix}`, "POST", body);
      await refresh();
      if (success) setNotice({ text: success });
    } catch (reason) {
      if (action === "trial") await refresh();
      setNotice({ text: `${error} ${reason instanceof Error ? reason.message : ""}`.trim(), error: true });
    } finally {
      setWorking("");
    }
  }

  async function scanQuality() {
    try {
      setQuality(await request(`${path}/quality`, "GET"));
    } catch {
      setNotice({ text: tr("Couldn’t check transcript quality. Try again.", "无法检查转写稿质量，请重试。"), error: true });
    }
  }

  function refreshMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (meeting?.saved && fullReady && !window.confirm(tr("Regenerate and keep the current minutes as the previous version?", "重新生成并将当前纪要保留为上一版？"))) return;
    const fields = new FormData(event.currentTarget);
    void runAction("minutes", "minutes/regenerate",
      tr("Minutes updated from the saved transcript.", "已根据保存的转写稿更新纪要。"),
      tr("Couldn’t update minutes.", "无法更新纪要。"),
      { ...Object.fromEntries(fields.entries()), revision: meeting?.minutes?.revision },
    );
  }

  if (!meeting || meeting.id !== id) {
    return (
      <PageFrame>
        <StatusPanel title={loadError ? tr("Meeting unavailable", "无法打开会议") : t("common.loading")}>
          {loadError && <>
            <p>{tr("Open a meeting from your list or try loading this one again.", "请从会议列表打开会议，或重新加载本页。")}</p>
            <div className={`${styles.actions} mt-4`}>
              <Link className="dm-primary" href="/my-meetings">{tr("My meetings", "我的会议")}</Link>
              <button type="button" className="dm-button" onClick={refresh}>{tr("Try again", "重试")}</button>
            </div>
          </>}
        </StatusPanel>
      </PageFrame>
    );
  }

  if (meeting.status === "FAILED") {
    const row = meeting.settlement;
    const locale = systemLanguage(row?.language && row.language !== "system" ? row.language : navigator.language);
    return <PageFrame><StatusPanel title={workspaceCopy[locale].failed}>
      <p>{meeting.title}</p>
      {row && <><div className={styles.actions} role="status"><Settlement row={row} locale={locale}/></div>
        <a className="dm-primary" href={"/?usage="+id+"&month="+meeting.createdAt.slice(0,7)}>{workspaceCopy[locale]["usage.title"]}</a></>}
      <Link className="dm-button" href="/my-meetings">{workspaceCopy[locale]["common.library"]}</Link>
    </StatusPanel></PageFrame>;
  }
  if (meeting.status === "QUOTA_REQUIRED" && (!meeting.quota || (meeting.expiresAt && new Date(meeting.expiresAt).getTime() <= now))) {
    return <PageFrame><StatusPanel title={tr("Recording unavailable", "录音已不可用")}>
      <Link className="dm-primary" href="/#upload">{tr("Upload again", "重新上传")}</Link>
    </StatusPanel></PageFrame>;
  }
  if (meeting.quota || meeting.status === "QUOTA_PENDING" || (meeting.transcriptionPaid && searchParams.has("transcription"))) {
    return <PageFrame><QuotaDialog meeting={meeting} refresh={refresh} /></PageFrame>;
  }

  const composed = meeting.transcript?.editedJson?.meta?.composedHash;
  const minutesOutdated = Boolean(composed && meeting.minutes?.sourceHash && composed !== meeting.minutes.sourceHash);
  const minutesFocus = meeting.minutes?.minutesJson?.meta?.focus;
  const updateMinutesButton = <button type="submit" className="dm-button" disabled={Boolean(working) || notesDirty}>
    {working === "minutes" ? tr("Updating minutes…", "正在更新纪要…") : tr("Update minutes", "更新纪要")}
  </button>;
  const previewLength = meeting.transcript?.rawJson?.previewSec;
  const elapsed = formatTime((now - new Date(meeting.createdAt).getTime()) / 1000);

  return (
    <PageFrame wide>
      <article className={styles.result} data-reading-size={session?.user?.readingSize}>
        <Link onNavigate={event => {
          if ((minutesDirty || notesDirty || dirty.current) && !window.confirm(tr("Leave without saving changes?", "放弃尚未保存的修改并离开？"))) event.preventDefault();
        }} className={`dm-link ${styles.back}`} href={meeting.saved ? "/" : "/my-meetings"}>← {meeting.saved ? tr("Home", "首页") : tr("My meetings", "我的会议")}</Link>
        <header className={styles.heading}>
          <div className={styles.headingMeta}>
            <time dateTime={meeting.meetingAt}>{new Date(meeting.meetingAt).toLocaleDateString(locale, { timeZone:session?.user?.timeZone ?? undefined, month: "short", day: "numeric", year: "numeric" })}</time>
            {ready && <span className={styles.status}>{briefReady ? tr("Summary and transcript", "总结与逐字稿") : fullReady ? tr("Full results", "完整结果") : tr("Free preview", "免费预览")}</span>}
          </div>
          <h1 className={styles.meetingTitle}>{meeting.title}</h1>
          {(fullReady || briefReady) && view !== "notes" && <div className={styles.actions}>
            {meeting.saved && !meeting.archivedAt && (meeting.minutes?.minutesText || meeting.briefText) && <ShareDialog defaultDays={session?.user?.shareDays ?? 7} transcript={transcriptText(segments)} audioAvailable={audioAvailable} path={path} title={meeting.title}
              minutes={meeting.minutes?.minutesText ?? ""} brief={meeting.briefText}
              initial={briefReady || view === "brief" ? "brief" : "minutes"} disabled={minutesDirty || transcriptDirty || Boolean(working)} />}
            {fullReady && <WordExport path={path} view={view} brief={meeting.briefText} minutes={meeting.minutes?.minutesText ?? ""} segments={segments} title={meeting.title}
              disabled={minutesDirty || transcriptDirty || Boolean(working)} />}
          </div>}
          {ready && meeting.canSave && (
            <div className="mt-4 grid justify-items-start gap-2">
              <MeetingSave key={meeting.id + String(meeting.signedIn)} meetingId={meeting.id} signedIn={meeting.signedIn}
                openOnReturn={searchParams.get("save") === "1"} onSaved={() => { void refresh(); }} />
              <p className="text-sm text-dm-muted">{tr("Save it to find this meeting on another device.", "保存后，换手机或电脑也能找回。")}</p>
            </div>
          )}
          {ready && meeting.saved && <p className="mt-2 text-sm text-dm-muted">{tr("Saved to my meetings", "已保存到我的会议")}</p>}
        </header>

        {loadError && <p className="dm-alert text-sm" role="alert">{tr("Couldn’t refresh this meeting.", "无法刷新会议。")} <button type="button" className="dm-link" onClick={refresh}>{tr("Try again", "重试")}</button></p>}
        {meeting.prefixMinutes && <p className="dm-alert">{tr("Transcribed from the start (minutes)", "已转写开头部分（分钟）")} · {meeting.prefixMinutes}</p>}
        {paidFlag && !paid && <p className="dm-alert text-sm" role="status">{t("meeting.paymentSucceeded")}</p>}
        {canceledFlag && !paid && <p className="dm-alert text-sm" role="status">{t("meeting.paymentCanceled")}</p>}
        {notice && <p className="dm-alert text-sm" data-tone={notice.error ? "error" : undefined} role={notice.error ? "alert" : "status"}>{notice.text}</p>}

        {localNotes && !ready && <details className="dm-alert">
          <summary>{tr("Private recording notes · This device only", "录音私人笔记 · 仅本机")}</summary>
          <RecordingNotes item={localNotes} locale={lang === "zh" ? "zh-CN" : "en"} />
        </details>}

        {localRecording && (
          <RecordingDownload
            filename={savedAsWav ? meeting.audioFilename.replace(/\.[^.]+$/, ".wav") : meeting.audioFilename}
            originalFilename={savedAsWav ? meeting.audioFilename : undefined}
            href={!expired && !overLimit && ((!paid && !meeting.expiresAt) || (meeting.expiresAt && new Date(meeting.expiresAt).getTime() > now))
              ? path + "/audio?download=1" : undefined}
          />
        )}

        {meeting.status === "SPEAKER_REVIEW" && (meeting.speakerReview
          ? <SpeakerReviewPanel key={meeting.speakerReview.token} review={meeting.speakerReview} path={path} refresh={refresh} />
          : <p role="status">{tr("Waiting for the owner to confirm speakers.", "等待会议所有者确认发言人。")}</p>)}

        {(stage || upgrading) && (
          <section className={styles.processing} aria-labelledby="processing-heading">
            <div className={styles.processBody}>
              <h2 className="dm-section-title" id="processing-heading">{tr("Preparing your results", "正在生成会议结果")}</h2>
              <ol className={styles.processingSteps} aria-label={tr("Processing steps", "处理步骤")}>
                <li data-state="done">{tr("Upload audio", "上传音频")}</li>
                <li data-state={generating ? "done" : "active"}>{tr("Transcribe audio", "转录逐字稿")}</li>
                <li data-state={generating ? "active" : undefined}>{tr("Generate minutes", "生成会议纪要")}</li>
              </ol>
              <div className={styles.progressLabel} role="status">
                <span>{stage?.[lang === "zh" ? 1 : 0] || tr("Preparing the full recording", "正在处理完整录音")}</span>
                <span>{elapsed}</span>
              </div>
              {Boolean(meeting.queueAheadPaid) && <p className="text-sm text-dm-muted">{meeting.queueAheadPaid} {t("meeting.queueAhead")}</p>}
            </div>
            {meeting.cancelRevision !== undefined && <button className="dm-button" disabled={!!working} onClick={() =>
              void runAction("trial", "trial", "", tr("Could not cancel. Check the latest result.", "未能取消，请查看最新结果。"),
                { action: "cancel", revision: meeting.cancelRevision })}>
              {tr("Cancel and keep trial", "取消生成并保留体验")}
            </button>}
            {(!meeting.trialState || meeting.trialState === "USED") && <ResultDelivery meetingId={meeting.id} delivery={meeting.delivery} ready={false} updatingMinutes={false} onUpdate={onDeliveryUpdated} />}
          </section>
        )}

        {partial ? (
          <section className={styles.recovery} aria-labelledby="partial-results">
            <div className={styles.recoveryHeader}>
              <span className={styles.recoveryBadge}>{tr("Incomplete", "转录不完整")}</span>
              <h2 id="partial-results">{tr("Review the available transcript", "先核对已有逐字稿")}</h2>
              <p>{tr("Some content may be missing or inaccurate. Listen to the recording before using it.", "逐字稿可能有遗漏或错字。使用前，可以对照原录音核对。")}</p>
            </div>

            {partial.tailGapSec !== null && (
              <div className={styles.coverage}>
                <span>{tr("Transcript ends at", "逐字稿结束于")} <strong>{formatTime(partial.lastEndSec)}</strong></span>
                <span>{tr("Unconfirmed audio", "末尾未确认")} <strong>{formatTime(partial.tailGapSec)}</strong></span>
              </div>
            )}

            <div className={styles.recoveryActions}>
              <button type="button" className="dm-primary" aria-expanded={showPartial} aria-controls="available-transcript"
                onClick={() => setShowPartial((open) => !open)}>
                {showPartial ? tr("Hide available transcript", "收起已有逐字稿") : tr("View available transcript", "查看已有逐字稿")}
              </button>
              <a className="dm-button" href={`${path}/transcript.docx`}>{tr("Download transcript", "下载逐字稿")}</a>
            </div>

            <div id="available-transcript" hidden={!showPartial}>
              {showPartial && <div className={styles.recoveryTranscript}>
                {partialAudioAvailable && <audio ref={audio} src={`${path}/audio`} controls preload="metadata"
                  aria-label={tr("Meeting recording", "会议录音")} onError={() => setAudioError(true)} />}
                {audioError && <p className="text-sm" role="status">{tr("Could not play audio.", "无法播放录音。")}</p>}
                <ol className={styles.transcriptList}>
                  {segments.map((segment, index) => <li key={index}>
                    {partialAudioAvailable
                      ? <button className={styles.timestamp} type="button" onClick={() => listen(segment.startSec)}>{formatTime(segment.startSec)}</button>
                      : <span className={styles.timestamp}>{formatTime(segment.startSec)}</span>}
                    <div><h3>{segment.nameEdited || segment.speakerEdited || segment.speakerRaw}</h3><p>{segment.text}</p></div>
                  </li>)}
                </ol>
              </div>}
            </div>

            {meeting.minutes && (
              <div className={styles.recoveryMinutes}>
                <h3 className="dm-section-title">{tr("Minutes from the partial transcript", "基于部分逐字稿的纪要")}</h3>
                <p className="text-sm text-dm-muted">{tr("These minutes cover only what was transcribed.", "这份纪要只基于已转录的内容。")}</p>
                <ResultMinutes text={meeting.minutes.minutesText} segments={segments} />
              </div>
            )}
            {partialBusy && <p role="status" className="text-sm">{tr("Generating minutes from the partial transcript…", "正在用已有逐字稿生成纪要…")}</p>}
            {!partialBusy && meeting.error?.includes(partialMinutesFailure) && <p role="alert" className="text-sm">{tr("Could not generate these minutes. Try again.", "纪要生成失败，可以再试一次。")}</p>}
            <details className={styles.disclosure}>
              <summary>{tr("More actions", "更多操作")}</summary>
              <div className={styles.recoveryActions}>
                {!meeting.minutes && <button type="button" className="dm-button" disabled={partialBusy || Boolean(working)}
                  onClick={() => void runAction("partial-minutes", "partial-minutes", tr("Minutes request queued.", "已开始处理纪要。"), tr("Could not request minutes.", "无法请求生成纪要。"))}>
                  {tr("Generate minutes from available text", "用已有逐字稿生成纪要")}
                </button>}
                {meeting.minutes && <a className="dm-button" href={`${path}/minutes.docx`}>{tr("Download these minutes", "下载这份纪要")}</a>}
                <button type="button" className="dm-button" disabled={partialBusy || Boolean(working)}
                  onClick={() => void runAction("retry", "retry", tr("Processing restarted.", "已重新开始处理。"), tr("Couldn’t restart processing.", "无法重新开始处理。"))}>
                  {tr("Retry full transcription", "重试整段转录")}
                </button>
              </div>
            </details>
          </section>
        ) : failed && (
          <section className={styles.recovery} aria-labelledby="failed-results">
            <div className={styles.recoveryHeader}>
              <h2 id="failed-results">{tr("Processing stopped", "处理已停止")}</h2>
              <p>{tr("This recording could not be processed. You can try again.", "这段录音暂时无法处理，你可以重试。")}</p>
            </div>
            <div className={styles.recoveryActions}>
              <button type="button" className="dm-primary" disabled={Boolean(working)} onClick={() => runAction("retry", "retry", tr("Processing restarted.", "已重新开始处理。"), tr("Couldn’t restart processing.", "无法重新开始处理。"))}>{tr("Retry processing", "重试处理")}</button>
            </div>
            {meeting.error && <details className={styles.disclosure}>
              <summary>{tr("Technical details", "技术详情")}</summary>
              <p className="text-sm text-dm-muted wrap-anywhere">{meeting.error}</p>
            </details>}
          </section>
        )}

        {(expired || overLimit) && (
          <section className="dm-panel space-y-3">
            <h2 className="dm-section-title">{expired ? tr("Preview expired", "预览已到期") : tr("Daily preview limit reached", "已达到每日预览上限")}</h2>
            <p className="text-sm text-dm-muted">{expired ? tr("Upload the recording again to start a new preview.", "再次上传录音以生成新预览。") : tr("Come back tomorrow to start another preview.", "请明天再来生成新的预览。")}</p>
            {expired && <Link className="dm-primary" href="/#upload">{tr("Upload again", "重新上传")}</Link>}
          </section>
        )}

        {ready && <div className={styles.resultsGrid}>
          <div className={styles.resultContent} onMouseUp={captureSelection} onKeyUp={captureSelection}>
          <div className={styles.tabs} role="group" aria-label={tr("Meeting results", "会议结果")}>
            {meeting.briefText && <button type="button" aria-pressed={view === "brief"} onClick={() => openView("brief")}>{labels["trial.summary"]}</button>}
            {!briefReady && <button type="button" aria-pressed={view === "minutes"} aria-controls={view === "minutes" ? "meeting-minutes" : undefined} onClick={() => openView("minutes")}>{labels["meeting.minutes"]}</button>}
            <button type="button" aria-pressed={view === "transcript"} aria-controls={editing ? "editor-heading" : "meeting-transcript"} onClick={() => openView("transcript")}>{labels["meeting.transcript"]}</button>
            {meeting.saved && <button type="button" aria-pressed={view === "notes"} onClick={() => openView("notes")}>{labels["meeting.notes"]}</button>}
          </div>
          {meeting.saved && selection && view !== "notes" && <button type="button" className="dm-button"
            onMouseDown={event => event.preventDefault()} onClick={() => { setQuote(selection); openView("notes"); }}>
            {tr("Add selection to notes", "选中文字添加到笔记")}
          </button>}

          {view === "brief" && meeting.briefText && (
            <section className={styles.minutes} aria-labelledby="brief-heading">
              <div className={styles.sectionHeading}>
                <h2 className="dm-section-title" id="brief-heading">{tr("Meeting summary", "会议总结")}</h2>
                <button type="button" className="dm-link" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(minutesExportText(meeting.briefText!));
                    setNotice({ text: tr("Summary copied.", "总结已复制。") });
                  } catch { setNotice({ text: tr("Could not copy. Select the text to copy it.", "复制失败，请选中文字复制。"), error: true }); }
                }}>{tr("Copy summary", "复制总结")}</button>
              </div>
              {previewReady && <p>{tr("Based on the first five minutes only.", "仅根据前五分钟生成。")}</p>}
              {minutesOutdated && <p>{tr("Transcript changed. Update the minutes to refresh this summary.", "逐字稿有变动，请更新会议纪要以刷新总结。")}</p>}
              <ResultMinutes text={meeting.briefText} segments={segments} onListen={audioAvailable ? time => listen(time, true) : undefined} />
              {briefReady && trial && <div lang={trialLocale} className="dm-alert">
                {meeting.trialState === "FAILED" && <p role="alert">{tr("Generation failed. Your trial is still available.", "生成失败，体验次数已保留。")}</p>}
                {meeting.trialState === "LATER" ? <p>{trialLabels["trial.save"]}</p> : <>
                  <strong>{trialLabels["trial.homeHint"]} · ≤ {new Intl.NumberFormat(trialLocale, { style: "unit", unit: "minute" }).format(trial.maxSeconds / 60)}</strong>
                  <p>{trialLabels["options.trialUse"]}</p>
                </>}
                {!trial.eligible ? <p>{tr("Choose a meeting within the time limit.", "请选择时长符合条件的会议。")}</p> :
                  <div className={styles.actions}>
                    <button className="dm-primary" disabled={!!working || notesDirty || transcriptDirty} onClick={() =>
                      void runAction("trial", "trial", "", tr("Refresh and try again.", "请刷新后重试。"), { action: "generate", revision: trial.revision })}>
                      {meeting.trialState === "LATER" ? trialLabels["trial.use"] : trialLabels["trial.generate"]}
                    </button>
                    {meeting.trialState !== "LATER" && <button className="dm-button" disabled={!!working} onClick={() =>
                      void runAction("trial", "trial", "", tr("Could not save your choice.", "未能保存选择。"), { action: "later", revision: trial.revision })}>
                      {trialLabels["trial.later"]}
                    </button>}
                  </div>}
              </div>}
              {fullReady && meeting.trialState === "USED" && <button className="dm-button" onClick={() => openView("minutes")}>
                {trialLabels["trial.ready"]} →
              </button>}
            </section>
          )}
          {writing && meeting.minutes && <div hidden={view !== "minutes"}>
            <MinutesEditor onDirty={setMinutesDirty} path={path} initial={meeting.minutes.minutesText || ""} revision={meeting.minutes.revision}
              previous={meeting.minutes.minutesJson?.meta?.previousText}
              onSaved={(minutesText, revision) => setMeeting(current => current?.minutes ? {
                ...current, minutes: { ...current.minutes, minutesText, revision },
              } : current)}
              onClose={() => setWriting(false)} />
          </div>}
          {view === "minutes" && !writing && (
            <section id="meeting-minutes" className={styles.minutes} aria-labelledby="minutes-heading">
              <div className={styles.sectionHeading}>
              <h2 className="dm-section-title" id="minutes-heading">{previewReady ? tr("Minutes preview", "纪要预览") : tr("Meeting minutes", "会议纪要")}</h2>
              {meeting.saved && fullReady && meeting.minutes?.minutesText && !meeting.minutes.minutesJson?.sections?.length &&
                <button className="dm-button" type="button" disabled={!!working} onClick={() => setWriting(true)}>{tr("Edit minutes", "编辑纪要")}</button>}
              </div>
              {meeting.saved && !meeting.briefText && (!meeting.minutes?.mode || meeting.minutes.mode === "meeting") &&
                <p className="text-sm text-dm-muted">{tr("Summary unavailable. Update meeting minutes to generate it.", "暂无总结，可更新会议纪要重新生成。")}</p>}
              <ResultMinutes
                minutes={fullReady ? meeting.minutes?.minutesJson : undefined}
                text={fullReady ? meeting.minutes?.minutesText : meeting.minutesPreview}
                segments={segments}
                onListen={audioAvailable ? (time) => listen(time, true) : undefined}
              />
              {(meeting.saved || meeting.canSave) && segments.length > 0 && (
                <form className={styles.minutesActions} onSubmit={refreshMinutes} key={`${meeting.id}:${meeting.minutes?.sourceHash || ""}:${meeting.minutesOutputLang || ""}`}>
                  {minutesOutdated && <>
                    <p className="text-sm text-dm-muted">{tr("The transcript has changed since these minutes were written.", "自生成此纪要以来，转写稿已有修改。")}</p>
                    {updateMinutesButton}
                  </>}
                  <details className={styles.disclosure}>
                    <summary>{tr("Minutes options", "纪要选项")}</summary>
                    <div className={styles.settingsForm}>
                      <label>{tr("Minutes language", "纪要语言")}
                        <select className="dm-field" name="outputLang" defaultValue={isMinutesLanguage(meeting.minutesOutputLang) ? meeting.minutesOutputLang : defaultMinutesLanguage}>
                          {Object.entries(minutesLanguages).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                        </select>
                      </label>
                      {fullReady && <>
                        <label>{tr("Format", "格式")}
                          <select className="dm-field" name="mode" defaultValue={meeting.minutes?.mode || "meeting"}>
                            <option value="meeting">{tr("Meeting", "会议")}</option>
                            <option value="keynote">{tr("Keynote", "演讲")}</option>
                            <option value="interview">{tr("Interview", "访谈")}</option>
                            <option value="panel">{tr("Panel", "小组讨论")}</option>
                          </select>
                        </label>
                        <label>{tr("Detail", "详细程度")}
                          <select className="dm-field" name="detailLevel" defaultValue={meeting.minutes?.detailLevel || "detailed"}>
                            <option value="short">{tr("Short", "简短")}</option>
                            <option value="detailed">{tr("Detailed", "详细")}</option>
                          </select>
                        </label>
                        <label>{tr("Focus (optional)", "关注重点（选填）")}
                          <input className="dm-field" name="focus" defaultValue={typeof minutesFocus === "string" ? minutesFocus : ""} maxLength={200} />
                        </label>
                      </>}
                    </div>
                    {!minutesOutdated && <div className={styles.minutesOptionAction}>{updateMinutesButton}</div>}
                  </details>
                </form>
              )}
            </section>
          )}

          <section id="meeting-transcript" hidden={(view !== "transcript" && view !== "notes") || editing} className={styles.transcript} aria-labelledby={view === "notes" ? "notes-heading" : "transcript-heading"}>
            {view !== "notes" && <div className={styles.sectionHeading}>
              <div>
                <h2 ref={transcriptHeading} tabIndex={-1} className="dm-section-title" id="transcript-heading">{previewReady ? tr("Transcript preview", "转写预览") : labels["meeting.transcript"]}</h2>
                {previewReady && <p>{tr("From the first five minutes of your recording.", "显示录音前五分钟内的内容。")}</p>}
              </div>
              {(meeting.saved || meeting.canSave) && segments.length > 0 && <button type="button" className="dm-button" onClick={() => changeEditing(true)} disabled={Boolean(working)}>{tr("Edit transcript", "编辑转写稿")}</button>}
            </div>}
            {audioAvailable ? (
              <div className={styles.player}>
                <audio
                  ref={audio}
                  controls
                  preload={view === "transcript" ? "metadata" : "none"}
                  src={`${path}/audio`}
                  aria-label={tr("Meeting recording", "会议录音")}
                  onError={() => setAudioError(true)}
                  onTimeUpdate={({ currentTarget }) => {
                    setAudioTime(currentTarget.currentTime);
                    if (previewReady && typeof previewLength === "number" && currentTarget.currentTime > previewLength) currentTarget.pause();
                  }}
                />
                {audioError && <p className="text-sm text-dm-muted" role="status">{tr("Couldn’t play the recording. Try the audio controls again.", "无法播放录音，请重试。")}</p>}
              </div>
            ) : <p className="text-sm text-dm-muted">{tr("Recording playback has expired.", "录音播放已到期。")}</p>}
            {view === "transcript" && !editing && (segments.length ? (
              <ol className={styles.transcriptList}>
                {segments.map((segment, index) => {
                  const time = formatTime(segment.startSec);
                  const label = segment.nameEdited || segment.speakerEdited || segment.speakerRaw;
                  const active = audioTime >= segment.startSec && audioTime < segment.endSec;
                  return (
                    <li key={`${segment.startSec}:${index}`} data-time={segment.startSec} data-active={active || undefined}>
                      {audioAvailable
                        ? <button id={`transcript-timestamp-${index}`} className={styles.timestamp} type="button" onClick={() => listen(segment.startSec)} aria-label={tr(`Play from ${time}`, `从 ${time} 播放`)}>{time}</button>
                        : <span className={styles.timestamp}>{time}</span>}
                      <div><h3>{meeting.saved ? <button className="dm-link" type="button"
                        onClick={() => changeEditing(true, segment.speakerEdited || segment.speakerRaw)}>{label}</button>
                        : label || tr("Speaker", "发言人")}</h3><p>{segment.text}</p></div>
                    </li>
                  );
                })}
              </ol>
            ) : <p className="text-sm text-dm-muted">{tr("Transcript isn’t available yet.", "暂无转写稿。")}</p>)}
          </section>

          {meeting.saved && notesOpened && <div hidden={view !== "notes"}>
            <PrivateNotes path={path} local={localNotes} time={audioAvailable ? Math.max(0, audioTime) : -1}
              play={audioAvailable ? time => listen(time) : undefined} onDirty={setNotesDirty}
              quote={quote} clearQuote={() => setQuote("")} />
          </div>}

          {editing && (
            <section className={styles.editor} aria-labelledby="editor-heading">
              <div className={styles.sectionHeading}>
                <h2 className="dm-section-title" ref={editorHeading} tabIndex={-1} id="editor-heading">{tr("Edit transcript", "编辑转写稿")}</h2>
                <button type="button" className="dm-button" onClick={() => changeEditing(false)}>{tr("Back to transcript", "返回转写稿")}</button>
              </div>
              <TranscriptEditor
                initialSpeaker={initialSpeaker}
                key={meeting.transcript?.id || meeting.id}
                meeting={{ id: meeting.id, attendees: attendeesDisplayString(meeting.attendees), transcript: meeting.transcript ?? undefined }}
                audioSrc={audioAvailable ? `${path}/audio` : ""}
                onSaved={() => { void refresh(); }}
                onDirtyChange={(isDirty) => { dirty.current = isDirty; setTranscriptDirty(isDirty); }}
              />
              <details className={styles.disclosure} onToggle={(event) => {
                if (event.currentTarget.open && quality === null) void scanQuality();
              }}>
                <summary>{tr("Transcript repair", "修复转写稿")}</summary>
                <div className={styles.detailsBody}>
                  {quality && <p className="text-sm text-dm-muted">{tr(`Largest gap: ${quality.largestGapSec.toFixed(1)}s. Gaps: ${quality.segGaps}. Sections without words: ${quality.noWords}.`, `最长间隔：${quality.largestGapSec.toFixed(1)} 秒。间隔：${quality.segGaps}。无词语的片段：${quality.noWords}。`)}</p>}
                  <div className={styles.actions}>
                    <button type="button" className="dm-button" disabled={Boolean(working)} onClick={() => runAction("repair", "repair/recommend", tr("Transcript repair queued.", "转写稿修复已排队。"), tr("Couldn’t request transcript repair.", "无法请求修复转写稿。"))}>{tr("Run repair", "执行修复")}</button>
                    <button type="button" className="dm-button" disabled={Boolean(working)} onClick={async () => { await refresh(); await scanQuality(); }}>{t("common.refresh")}</button>
                    {fullReady && <button type="button" className="dm-button" disabled={Boolean(working) || minutesDirty || notesDirty || writing} onClick={() => {
                      if (window.confirm(tr("Re-run full transcription? This may overwrite transcript edits.", "重新转写整段录音？现有修改可能会被覆盖。"))) {
                        void runAction("retranscribe", "transcript/regenerate", tr("Full transcription queued.", "完整转写已排队。"), tr("Couldn’t request transcription.", "无法请求转写。"));
                      }
                    }}>{tr("Retranscribe full recording", "重新转写完整录音")}</button>}
                  </div>
                </div>
              </details>
            </section>
          )}

          </div>
          {!briefReady && <aside className={styles.resultTools}>
          <details className={styles.disclosure} open={!meeting.delivery || pendingMail || meeting.delivery.status === "FAILED" ? true : undefined}>
            <summary>{tr("Email minutes and transcript", "邮件发送纪要和逐字稿")}</summary>
            <ResultDelivery meetingId={meeting.id} delivery={meeting.delivery} ready updatingMinutes={Boolean(working)} onUpdate={onDeliveryUpdated} />
          </details>

          {fullReady && audioAvailable && <a className="dm-button" href={path + "/audio?format=mp3"} download>
            {tr("Audio (MP3)", "音频（MP3）")}
          </a>}
          </aside>}
        </div>}

        {meeting.paymentsEnabled && (previewReady || (!fullAccess && meeting.status === "DONE")) && (
          <section className={styles.unlock}>
            <p>{localRecording
              ? tr("Unlock the full transcript, minutes and Word downloads.", "解锁完整转写稿、纪要和 Word 下载。")
              : tr("Unlock the full recording, transcript, minutes and Word downloads.", "解锁完整录音、转写稿、纪要和 Word 下载。")}</p>
            <button type="button" className="dm-primary" onClick={pay}>{t("meeting.pay")}</button>
          </section>
        )}
        {!meeting.paymentsEnabled && previewReady && (meeting.canUpgradePreview ? (
          <button type="button" className="dm-primary" disabled={Boolean(working)}
            onClick={() => runAction("upgrade", "retry", tr("Processing the full recording.", "正在处理完整录音。"), tr("Couldn’t start processing.", "无法开始处理。"))}>
            {tr("Process full recording", "处理完整录音")}
          </button>
        ) : <Link className="dm-primary" href="/#upload">{tr("Upload again for full results", "重新上传以获取完整结果")}</Link>)}
        {(meeting.saved || meeting.canSave) && <MeetingDetails key={meeting.id} meeting={meeting} onSaved={onMetadataSaved} />}
      </article>
    </PageFrame>
  );
}
