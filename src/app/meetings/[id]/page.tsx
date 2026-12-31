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
import { speakerLabel } from "./speakerLabel";
import transcriptCopy from "./transcriptCopy.json";
import readerCopy from "./readerCopy.json";
import copy from "./meetingCopy.json";
import { useI18n } from "@/lib/i18n";
import billingCopy from "../../billingCopy.json";
import settingsCopy from "../../settingsCopy.json";
import SinglePro, { type Quote } from "./SinglePro";
import MinutesLanguage from "./MinutesLanguage";
import { meetingLanguages, type MinutesJson } from "@/lib/minutesModes";
import type { EditableTranscriptSegment } from "@/lib/transcriptSegments";
import MeetingDetails, { type MeetingMetadata } from "./MeetingDetails";
import ResultDelivery, { type Delivery } from "./ResultDelivery";
import ResultMinutes, { formatTime } from "./ResultMinutes";
import { minutesExportText, parseMinutesBlocks } from "@/lib/minutesBlocks";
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
  credits?: number;
  pro?: Quote;
  creditRevision?: number;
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
  meetingLanguage: string;
  canSpecifySpeakers: boolean;
  correctionFailed?: boolean;
  correction?: { id: string; undo: boolean; language: string; segments?: EditableTranscriptSegment[] };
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

const stages: Record<string, keyof typeof copy.en> = {
  UPLOADED: "uploaded",
  RETRANSCRIBE_REQUESTED: "waiting",
  TRANSCRIBING: "transcribing",
  NORMALIZING: "aligning",
  REPAIRING: "checking",
  TRANSCRIBED: "transcribed",
  MINUTES_QUEUED: "queuedResults",
  GENERATING: "generating",
  SUMMARIZING: "writing",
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
  const { locale } = useI18n();
  const settings = settingsCopy[locale];
  const ui = copy[locale];
  const { data: session } = useSession();
  const labels = launchCopy[locale];
  const reader = readerCopy[locale];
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
  const [compactPro,setCompactPro] = useState(false);
  const [selectedView, setView] = useState<"brief" | "minutes" | "transcript" | "notes">("brief");
  const view = selectedView === "brief" && !meeting?.briefText ? "minutes" : selectedView;
  const [notesOpened, setNotesOpened] = useState(false);
  const [notesDirty, setNotesDirty] = useState(false);
  const [minutesDirty, setMinutesDirty] = useState(false);
  const [quote, setQuote] = useState("");
  const [selection, setSelection] = useState("");
  const [writing, setWriting] = useState(false);
  const [initialSpeaker, setInitialSpeaker] = useState<string>();
  const [trialLanguage, setTrialLanguage] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<{ key: keyof typeof ui | "copied" | "manualCopy"; error?: boolean } | null>(null);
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
  const chapters = useMemo(() => {
    if (!fullReady || writing || view !== "minutes") return [];
    const minutes = meeting?.minutes;
    if (minutes?.minutesJson?.sections?.length) return minutes.minutesJson.sections.map(section => section.title);
    return parseMinutesBlocks(minutes?.minutesText ?? "").flatMap(block =>
      block.kind === "heading" ? [minutesExportText(block.text)] : []);
  }, [fullReady, writing, view, meeting?.minutes]);
  const briefReady = fullAccess && meeting?.status === "BRIEF_READY";
  const trial = meeting?.trial;
  const trialLabels = workspaceCopy[locale];
  const correction = meeting?.correction;
  const reviewing = Boolean(correction?.segments);
  const correctionBusy = Boolean(working) || minutesDirty || notesDirty || transcriptDirty || writing;
  const proControl = meeting?.pro && <SinglePro id={id} title={meeting.title} offer={meeting.pro}
    compact={compactPro} view={view} disabled={correctionBusy || reviewing} refresh={refresh}
    toggle={() => {
      if (compactPro && view !== "brief") openView("brief");
      setCompactPro(!compactPro);
    }} />;
  function decide(action: "apply" | "discard" | "undo") {
    void runAction("correction", "transcript/regenerate", "", "transcriptionFailed",
      { action, id: correction?.id, revision: meeting?.transcript?.revision });
  }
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
      if (dirty.current && !window.confirm(reader.discard)) return;
      dirty.current = false;
      setTranscriptDirty(false);
      setEditing(false);
    }
    if (next === "notes") setNotesOpened(true);
    setSelection("");
    setView(next);
  }

  useEffect(() => {
    const action = searchParams.get("pro");
    if (!session?.user?.id || meeting?.id !== id || (action !== "cancel" && action !== "return")) return;
    const key = "pro-"+id;
    const saved = sessionStorage.getItem(key);
    if (!saved) return;
    const {view,compact,y,revision} = JSON.parse(saved);
    if (String(revision) !== searchParams.get("revision")) return;
    sessionStorage.removeItem(key);
    const url = new URL(location.href);
    url.searchParams.delete("pro");
    url.searchParams.delete("revision");
    window.history.replaceState(window.history.state,"",url);
    void (async () => {
      if (meeting.pro?.action === "resume") {
        try {
          await fetch(path+"/pro",{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({action,revision})});
        } catch { setLoadError(true); }
        await refresh();
      }
      if (action === "cancel") {
        setCompactPro(compact);
        if (view === "notes") setNotesOpened(true);
        if (["brief","notes","transcript"].includes(view)) setView(view);
        requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo(0,y)));
      }
    })();
  },[id,meeting,path,refresh,searchParams,session?.user?.id]);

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
    if (!next && dirty.current && !window.confirm(reader.discard)) return;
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
    setNotice({ key: "checkout" });
    // The opener reload on success is also used by the existing checkout flow.
  }

  async function runAction(action: string, suffix: string, success: keyof typeof ui | "", error: keyof typeof ui, body?: unknown) {
    setWorking(action);
    setNotice(null);
    try {
      await request(`${path}/${suffix}`, "POST", body);
      await refresh();
      if (success) setNotice({ key: success });
    } catch {
      if (action === "trial" || action === "correction") await refresh();
      setNotice({ key: error, error: true });
    } finally {
      setWorking("");
    }
  }

  async function scanQuality() {
    try {
      setQuality(await request(`${path}/quality`, "GET"));
    } catch {
      setNotice({ key: "scanFailed", error: true });
    }
  }

  function refreshMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (meeting?.saved && fullReady && !window.confirm(ui.regenerate)) return;
    const fields = new FormData(event.currentTarget);
    void runAction("minutes", "minutes/regenerate",
      "updated",
      "updateFailed",
      { ...Object.fromEntries(fields.entries()), revision: meeting?.minutes?.revision },
    );
  }

  if (!meeting || meeting.id !== id) {
    return (
      <PageFrame>
        <StatusPanel title={loadError ? ui.unavailable : ui.loading}>
          {loadError && <>
            <p>{ui.openHint}</p>
            <div className={`${styles.actions} mt-4`}>
              <Link className="dm-primary" href="/my-meetings">{ui.library}</Link>
              <button type="button" className="dm-button" onClick={refresh}>{ui.retry}</button>
            </div>
          </>}
        </StatusPanel>
      </PageFrame>
    );
  }

  if (meeting.status === "FAILED") {
    const row = meeting.settlement;
    return <PageFrame><StatusPanel title={workspaceCopy[locale].failed}>
      <p>{meeting.title}</p>
      {row && <><div className={styles.actions} role="status"><Settlement row={row} locale={locale}/></div>
        <a className="dm-primary" href={"/?usage="+id+"&month="+meeting.createdAt.slice(0,7)}>{workspaceCopy[locale]["usage.title"]}</a></>}
      <Link className="dm-button" href="/my-meetings">{workspaceCopy[locale]["common.library"]}</Link>
    </StatusPanel></PageFrame>;
  }
  if (meeting.status === "QUOTA_REQUIRED" && (!meeting.quota || (meeting.expiresAt && new Date(meeting.expiresAt).getTime() <= now))) {
    return <PageFrame><StatusPanel title={ui.recordingUnavailable}>
      <Link className="dm-primary" href="/#upload">{ui.reupload}</Link>
    </StatusPanel></PageFrame>;
  }
  if (meeting.quota || meeting.status === "QUOTA_PENDING" || (meeting.transcriptionPaid && searchParams.has("transcription"))) {
    return <PageFrame><QuotaDialog meeting={meeting} refresh={refresh} /></PageFrame>;
  }

  const composed = meeting.transcript?.editedJson?.meta?.composedHash;
  const minutesOutdated = Boolean(composed && meeting.minutes?.sourceHash && composed !== meeting.minutes.sourceHash);
  const minutesFocus = meeting.minutes?.minutesJson?.meta?.focus;
  const updateMinutesButton = <button type="submit" className="dm-button" disabled={Boolean(working) || notesDirty}>
    {working === "minutes" ? ui.updating : ui.update}
  </button>;
  const previewLength = meeting.transcript?.rawJson?.previewSec;
  const elapsed = formatTime((now - new Date(meeting.createdAt).getTime()) / 1000);

  const guard = (event: { preventDefault(): void }) => {
    if ((minutesDirty || notesDirty || dirty.current) && !window.confirm(reader.leave)) event.preventDefault();
  };
  const seconds = new Intl.NumberFormat(locale, { style: "unit", unit: "second", signDisplay: "always" });
  return (
    <main className={styles.workspace}>
      <nav className={styles.rail}>
        <Link href="/" onNavigate={guard} aria-label="DeepMeeting" className={styles.brand}>DeepMeeting</Link>
        <Link href="/#upload" onNavigate={guard} title={trialLabels["common.upload"]} aria-label={trialLabels["common.upload"]} className={styles.create}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>
        </Link>
        <Link href="/" onNavigate={guard} title={ui.home} aria-label={ui.home}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10H15v-7H9v7H3z"/></svg>
        </Link>
        <Link href="/my-meetings" onNavigate={guard} title={ui.library} aria-label={ui.library}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v16M9 4v16M14 4v16M17 5l4 14"/></svg>
        </Link>
      </nav>
      <article className={styles.result} data-reading-size={session?.user?.readingSize}>
        <header className={styles.heading}>
          <h1 className={styles.meetingTitle}>{meeting.title}</h1>
          <div className={styles.headingMeta}>
            <time dateTime={meeting.meetingAt}>{new Date(meeting.meetingAt).toLocaleDateString(locale, { timeZone:session?.user?.timeZone ?? undefined, month: "short", day: "numeric", year: "numeric" })}</time>
            {ready && meeting.saved && <span>{ui.saved}</span>}
            {ready && <span className={styles.status}>{briefReady ? ui.brief : fullReady ? ui.full : ui.preview}</span>}
          </div>
          {((fullReady || briefReady) && view !== "notes" || (compactPro && meeting.pro)) && <div className={styles.actions}>
            {compactPro && proControl}
            {view !== "notes" && meeting.saved && !meeting.archivedAt && (meeting.minutes?.minutesText || meeting.briefText) && <ShareDialog
              publicDefault={!!session?.user?.publicDefault && !!session.user.publicAvailable}
              downloadDefault={!!session?.user?.downloadDefault} defaultDays={session?.user?.shareDays ?? 7} transcript={transcriptText(segments)} audioAvailable={audioAvailable} path={path} title={meeting.title}
              minutes={meeting.minutes?.minutesText ?? ""} brief={meeting.briefText}
              initial={briefReady || view === "brief" ? "brief" : "minutes"} disabled={minutesDirty || transcriptDirty || Boolean(working)} />}
            {view !== "notes" && fullReady && <WordExport preset={session?.user?.exportTemplate} path={path} view={view} brief={meeting.briefText} minutes={meeting.minutes?.minutesText ?? ""} segments={segments} title={meeting.title}
              disabled={minutesDirty || transcriptDirty || Boolean(working)} />}
          </div>}
          {ready && meeting.canSave && (
            <div className="mt-4 grid justify-items-start gap-2">
              <MeetingSave key={meeting.id + String(meeting.signedIn)} meetingId={meeting.id} signedIn={meeting.signedIn}
                openOnReturn={searchParams.get("save") === "1"} onSaved={() => { void refresh(); }} />
              <p className="text-sm text-dm-muted">{ui.saveHint}</p>
            </div>
          )}
          {(meeting.saved || meeting.canSave) && <MeetingDetails key={meeting.id} meeting={meeting} onSaved={onMetadataSaved} />}
        </header>

        {reviewing && view !== "transcript" && <div role="status" className="dm-alert">
          <button type="button" className="dm-link" onClick={() => openView("transcript")}>{settings.previewCorrection}</button>
        </div>}
        {loadError && <p className="dm-alert text-sm" role="alert">{ui.refreshFailed} <button type="button" className="dm-link" onClick={refresh}>{ui.retry}</button></p>}
        {meeting.prefixMinutes && <p className="dm-alert">{ui.fromStart} · {meeting.prefixMinutes}</p>}
        {paidFlag && !paid && <p className="dm-alert text-sm" role="status">{ui.paid}</p>}
        {canceledFlag && !paid && <p className="dm-alert text-sm" role="status">{ui.canceled}</p>}
        {notice && !(notice.key === "transcriptionQueued" && ready) && <p className="dm-alert text-sm" data-tone={notice.error ? "error" : undefined} role={notice.error ? "alert" : "status"}>{notice.key === "copied" || notice.key === "manualCopy" ? reader[notice.key] : ui[notice.key]}</p>}

        {localNotes && !ready && <details className="dm-alert">
          <summary>{reader.local}</summary>
          <RecordingNotes item={localNotes} locale={locale} />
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
          : <p role="status">{ui.ownerReview}</p>)}

        {(stage || upgrading) && (
          <section className={styles.processing} aria-labelledby="processing-heading">
            <div className={styles.processBody}>
              <h2 className="dm-section-title" id="processing-heading">{stage ? ui[stage] : ui.preparingFull}</h2>
              <ol className={styles.processingSteps} aria-label={ui.steps}>
                <li data-state="done">{ui.upload}</li>
                <li data-state={generating ? "done" : "active"}>{ui.transcribe}</li>
                <li data-state={generating ? "active" : undefined}>{ui.generate}</li>
              </ol>
              <div className={styles.progressLabel} role="status">
                <span>{ui.preparing}</span>
                <span>{elapsed}</span>
              </div>
              {Boolean(meeting.queueAheadPaid) && <p className="text-sm text-dm-muted">{ui.ahead} · {meeting.queueAheadPaid?.toLocaleString(locale)}</p>}
            </div>
            {meeting.cancelRevision !== undefined && <button className="dm-button" disabled={!!working} onClick={() =>
              void runAction("trial", "trial", "", "cancelFailed",
                { action: "cancel", revision: meeting.cancelRevision })}>
              {ui.cancelTrial}
            </button>}
            {(!meeting.trialState || meeting.trialState === "USED") && <ResultDelivery meetingId={meeting.id} delivery={meeting.delivery} ready={false} updatingMinutes={false} onUpdate={onDeliveryUpdated} />}
          </section>
        )}

        {partial ? (
          <section className={styles.recovery} aria-labelledby="partial-results">
            <div className={styles.recoveryHeader}>
              <span className={styles.recoveryBadge}>{ui.incomplete}</span>
              <h2 id="partial-results">{ui.reviewPartial}</h2>
              <p>{ui.partialWarning}</p>
            </div>

            {partial.tailGapSec !== null && (
              <div className={styles.coverage}>
                <span>{ui.end} <strong>{formatTime(partial.lastEndSec)}</strong></span>
                <span>{ui.unconfirmed} <strong>{formatTime(partial.tailGapSec)}</strong></span>
              </div>
            )}

            <div className={styles.recoveryActions}>
              <button type="button" className="dm-primary" aria-expanded={showPartial} aria-controls="available-transcript"
                onClick={() => setShowPartial((open) => !open)}>
                {showPartial ? ui.hideTranscript : ui.showTranscript}
              </button>
              <a className="dm-button" href={`${path}/transcript.docx`}>{ui.downloadTranscript}</a>
            </div>

            <div id="available-transcript" hidden={!showPartial}>
              {showPartial && <div className={styles.recoveryTranscript}>
                {partialAudioAvailable && <audio ref={audio} src={`${path}/audio`} controls preload="metadata"
                  aria-label={reader.recording} onError={() => setAudioError(true)} />}
                {audioError && <p className="text-sm" role="status">{ui.playFailed}</p>}
                <ol className={styles.transcriptList}>
                  {segments.map((segment, index) => <li key={index}>
                    {partialAudioAvailable
                      ? <button className={styles.timestamp} type="button" onClick={() => listen(segment.startSec)}>{formatTime(segment.startSec)}</button>
                      : <span className={styles.timestamp}>{formatTime(segment.startSec)}</span>}
                    <div><h3>{segment.nameEdited || speakerLabel(segment.speakerEdited || segment.speakerRaw, locale)}</h3><p>{segment.text}</p></div>
                  </li>)}
                </ol>
              </div>}
            </div>

            {meeting.minutes && (
              <div className={styles.recoveryMinutes}>
                <h3 className="dm-section-title">{ui.partialMinutes}</h3>
                <p className="text-sm text-dm-muted">{ui.partialOnly}</p>
                <ResultMinutes text={meeting.minutes.minutesText} segments={segments} />
              </div>
            )}
            {partialBusy && <p role="status" className="text-sm">{ui.partialBusy}</p>}
            {!partialBusy && meeting.error?.includes(partialMinutesFailure) && <p role="alert" className="text-sm">{ui.generateFailed}</p>}
            <details className={styles.disclosure}>
              <summary>{ui.actions}</summary>
              <div className={styles.recoveryActions}>
                {!meeting.minutes && <button type="button" className="dm-button" disabled={partialBusy || Boolean(working)}
                  onClick={() => void runAction("partial-minutes", "partial-minutes", "queued", "requestFailed")}>
                  {ui.generatePartial}
                </button>}
                {meeting.minutes && <a className="dm-button" href={`${path}/minutes.docx`}>{ui.downloadMinutes}</a>}
                <button type="button" className="dm-button" disabled={partialBusy || Boolean(working)}
                  onClick={() => void runAction("retry", "retry", "restarted", "restartFailed")}>
                  {ui.retryFull}
                </button>
              </div>
            </details>
          </section>
        ) : failed && (
          <section className={styles.recovery} aria-labelledby="failed-results">
            <div className={styles.recoveryHeader}>
              <h2 id="failed-results">{ui.stopped}</h2>
              <p>{ui.failed}</p>
            </div>
            <div className={styles.recoveryActions}>
              <button type="button" className="dm-primary" disabled={Boolean(working)} onClick={() => runAction("retry", "retry", "restarted", "restartFailed")}>{ui.retryProcessing}</button>
            </div>
            {meeting.error && <details className={styles.disclosure}>
              <summary>{ui.technical}</summary>
              <p className="text-sm text-dm-muted wrap-anywhere">{meeting.error}</p>
            </details>}
          </section>
        )}

        {(expired || overLimit) && (
          <section className="dm-panel space-y-3">
            <h2 className="dm-section-title">{expired ? ui.expired : ui.daily}</h2>
            <p className="text-sm text-dm-muted">{expired ? ui.newPreview : ui.tomorrow}</p>
            {expired && <Link className="dm-primary" href="/#upload">{ui.reupload}</Link>}
          </section>
        )}

        {ready && <div className={styles.resultsGrid}>
          <div className={styles.resultContent} onMouseUp={captureSelection} onKeyUp={captureSelection}>
          <div className={styles.tabs} role="group" aria-label={reader.results}>
            {meeting.briefText && <button type="button" aria-pressed={view === "brief"} onClick={() => openView("brief")}>{labels["trial.summary"]}</button>}
            {!briefReady && <button type="button" aria-pressed={view === "minutes"} aria-controls={view === "minutes" ? "meeting-minutes" : undefined} onClick={() => openView("minutes")}>{labels["meeting.minutes"]}</button>}
            <button type="button" aria-pressed={view === "transcript"} aria-controls={editing ? "editor-heading" : "meeting-transcript"} onClick={() => openView("transcript")}>{labels["meeting.transcript"]}</button>
            {meeting.saved && <button type="button" aria-pressed={view === "notes"} onClick={() => openView("notes")}>{labels["meeting.notes"]}</button>}
          </div>
          {meeting.saved && selection && view !== "notes" && <button type="button" className="dm-button"
            onMouseDown={event => event.preventDefault()} onClick={() => { setQuote(selection); openView("notes"); }}>
            {reader.selection}
          </button>}

          {view === "brief" && meeting.briefText && (
            <section className={styles.minutes} aria-labelledby="brief-heading">
              <div className={styles.sectionHeading}>
                <h2 className="dm-section-title" id="brief-heading">{reader.summary}</h2>
                <button type="button" className="dm-link" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(minutesExportText(meeting.briefText!));
                    setNotice({ key: "copied" });
                  } catch { setNotice({ key: "manualCopy", error: true }); }
                }}>{reader.copySummary}</button>
              </div>
              {previewReady && <p>{reader.previewOnly}</p>}
              {minutesOutdated && <p>{reader.outdated}</p>}
              <ResultMinutes text={meeting.briefText} segments={segments} onListen={audioAvailable ? time => listen(time, true) : undefined} />
              {meeting.trialState === "PRO_REFUND" && meeting.settlement && <div role="status" className={styles.trial}>
                <strong>{billingCopy[locale].singleFailed}</strong>
                <Settlement row={meeting.settlement} locale={locale}/>
                <a className="dm-link" href={"/?usage="+id+"&month="+meeting.createdAt.slice(0,7)}>{trialLabels["usage.title"]}</a>
              </div>}
              {briefReady && trial && meeting.pro?.action === "buy" && !trial.eligible && <p>
                {trialLabels["trial.homeHint"]} · ≤ {new Intl.NumberFormat(locale,{style:"unit",unit:"minute"}).format(trial.maxSeconds/60)} · {ui.shorter}
              </p>}
              {!compactPro && proControl}
              {briefReady && trial && !meeting.pro && <div lang={locale} className={styles.trial}>
                {meeting.trialState === "FAILED" && <p role="alert">{ui.trialFailed}</p>}
                {meeting.trialState === "LATER" ? <p>{trialLabels["trial.save"]}</p> : <>
                  <strong>{trialLabels["trial.homeHint"]} · ≤ {new Intl.NumberFormat(locale, { style: "unit", unit: "minute" }).format(trial.maxSeconds / 60)}</strong>
                  <p>{trialLabels["options.trialUse"]}</p>
                </>}
                {trial.eligible && <MinutesLanguage initial={meeting.minutesOutputLang} onChange={setTrialLanguage} />}
                {!trial.eligible ? <p>{ui.shorter}</p> :
                  <div className={styles.actions}>
                    <button className="dm-primary" disabled={!!working || notesDirty || transcriptDirty} onClick={() =>
                      void runAction("trial", "trial", "", "reload", { action: "generate", revision: trial.revision, outputLang: trialLanguage })}>
                      {meeting.trialState === "LATER" ? trialLabels["trial.use"] : trialLabels["trial.generate"]}
                    </button>
                    {meeting.trialState !== "LATER" && <button className="dm-button" disabled={!!working} onClick={() =>
                      void runAction("trial", "trial", "", "choiceFailed", { action: "later", revision: trial.revision })}>
                      {trialLabels["trial.later"]}
                    </button>}
                  </div>}
              </div>}
              {briefReady && !trial?.eligible && !!meeting.credits && <div className={styles.trial}>
                <strong>{billingCopy[locale].credits} · {meeting.credits}</strong>
                <p>{billingCopy[locale].terms}</p>
                <MinutesLanguage initial={meeting.minutesOutputLang} onChange={setTrialLanguage}/>
                <button className="dm-primary" disabled={!!working} onClick={()=>
                  void runAction("trial","trial","","reload",{action:"credit",revision:meeting.creditRevision,outputLang:trialLanguage})}>
                  {billingCopy[locale].spend}
                </button>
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
              <h2 className="dm-section-title" id="minutes-heading">{previewReady ? reader.previewTitle : reader.minutesTitle}</h2>
              {meeting.saved && fullReady && meeting.minutes?.minutesText && !meeting.minutes.minutesJson?.sections?.length &&
                <button className="dm-button" type="button" disabled={!!working} onClick={() => setWriting(true)}>{reader.editMinutes}</button>}
              </div>
              {meeting.saved && !meeting.briefText && (!meeting.minutes?.mode || meeting.minutes.mode === "meeting") &&
                <p className="text-sm text-dm-muted">{ui.noSummary}</p>}
              <ResultMinutes
                minutes={fullReady ? meeting.minutes?.minutesJson : undefined}
                text={fullReady ? meeting.minutes?.minutesText : meeting.minutesPreview}
                segments={segments}
                onListen={audioAvailable ? (time) => listen(time, true) : undefined}
              />
              {(meeting.saved || meeting.canSave) && segments.length > 0 && (
                <form className={styles.minutesActions} onSubmit={refreshMinutes} key={`${meeting.id}:${meeting.minutes?.sourceHash || ""}:${meeting.minutesOutputLang || ""}`}>
                  {minutesOutdated && <>
                    <p className="text-sm text-dm-muted">{ui.transcriptChanged}</p>
                    {updateMinutesButton}
                  </>}
                  <details className={styles.disclosure}>
                    <summary>{ui.options}</summary>
                    <div className={styles.settingsForm}>
                      <MinutesLanguage initial={meeting.minutesOutputLang} />
                      {fullReady && <>
                        <label>{ui.format}
                          <select className="dm-field" name="mode" defaultValue={meeting.minutes?.mode || "meeting"}>
                            <option value="meeting">{ui.meeting}</option>
                            <option value="keynote">{ui.keynote}</option>
                            <option value="interview">{ui.interview}</option>
                            <option value="panel">{ui.panel}</option>
                          </select>
                        </label>
                        <label>{ui.detail}
                          <select className="dm-field" name="detailLevel" defaultValue={meeting.minutes?.detailLevel || "detailed"}>
                            <option value="short">{ui.short}</option>
                            <option value="detailed">{ui.detailed}</option>
                          </select>
                        </label>
                        <label>{ui.focus}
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

          <section id="meeting-transcript" hidden={(view !== "transcript" && view !== "notes") || editing} className={styles.transcript} aria-labelledby={view === "notes" ? undefined : "transcript-heading"}>
            {view !== "notes" && <div className={styles.sectionHeading}>
              <div>
                <h2 ref={transcriptHeading} tabIndex={-1} className="dm-section-title" id="transcript-heading">{previewReady ? reader.transcriptPreview : labels["meeting.transcript"]}</h2>
                {previewReady && <p>{reader.previewOnly}</p>}
              </div>
              {!reviewing && (meeting.saved || meeting.canSave) && segments.length > 0 && <button type="button" className="dm-button" onClick={() => changeEditing(true)} disabled={Boolean(working)}>{reader.editTranscript}</button>}
            </div>}
            {view === "transcript" && correction?.undo &&
              <div className={styles.actions}>
                <button className="dm-button" disabled={correctionBusy} onClick={() => decide("undo")}>{settings.undoCorrection}</button>
              </div>}
            {view === "transcript" && correction?.segments && <section className={styles.review} aria-label={settings.previewCorrection}>
              <p>{settings.checkSpeakers}</p>
              <div className={styles.comparison}>
                {[segments, correction.segments].map((rows, column) => {
                  const title = column ? settings.proposed : settings.original;
                  const code = column ? correction.language : meeting.meetingLanguage;
                  const names = new Set(rows.map(s => s.speakerEdited || s.speakerRaw));
                  return <div key={title}>
                    <h3>{title} · {code === "auto" ? settings.auto : code} · {ui.speaker} × {names.size}</h3>
                    <ol className={styles.transcriptList} aria-label={title} tabIndex={0}>
                      {rows.map((row, i) => <li key={i}>
                        {audioAvailable ? <button className={styles.timestamp} type="button" onClick={() => listen(row.startSec)}
                          aria-label={reader.playFrom.replace("{time}", formatTime(row.startSec))}>{formatTime(row.startSec)}</button>
                          : <span>{formatTime(row.startSec)}</span>}
                        <div><strong>{row.nameEdited || speakerLabel(row.speakerEdited || row.speakerRaw, locale)}</strong><p>{row.text}</p></div>
                      </li>)}
                    </ol>
                  </div>;
                })}
              </div>
              <div className={styles.actions}>
                <button className="dm-button" disabled={correctionBusy} onClick={() => decide("discard")}>{settings.keepOriginal}</button>
                <button className="dm-primary" data-correction="apply" disabled={correctionBusy} onClick={() => decide("apply")}>{settings.applyCorrection}</button>
              </div>
            </section>}
            {view === "transcript" && !reviewing && audioAvailable && (fullReady || briefReady) && (meeting.saved || meeting.canSave) &&
              <details className={styles.disclosure} key={meeting.transcript?.revision} onToggle={event => {
                if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "center" });
              }}>
                <summary>{meeting.canSpecifySpeakers ? settings.correctSpeakers : settings.correct}</summary>
                <form className={styles.settingsForm} onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const language = form.get("meetingLanguage");
                  const count = form.get("speakerCount");
                  void runAction("retranscribe", "transcript/regenerate", "transcriptionQueued", "transcriptionFailed",
                    { language, speakerCount: count ? Number(count) : undefined, revision: meeting.transcript?.revision });
                }}>
                  <label>{settings.meeting}
                    <select className="dm-field" name="meetingLanguage" defaultValue={meeting.meetingLanguage}>
                      <option value="auto">{settings.auto}</option>
                      {Object.entries(meetingLanguages).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                    </select>
                  </label>
                  {meeting.canSpecifySpeakers && <label>{settings.speakerCount}
                    <select className="dm-field" name="speakerCount" defaultValue="">
                      <option value="">{settings.auto}</option>
                      {Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 2}>{i + 2}</option>)}
                    </select>
                  </label>}
                  <button className="dm-button" disabled={correctionBusy}>
                    {settings.previewCorrection}
                  </button>
                </form>
              </details>}
            {view === "transcript" && meeting.correctionFailed && <p role="alert">{settings.correctionFailed}</p>}
            {!audioAvailable && <p className="text-sm text-dm-muted">{reader.expired}</p>}
            {view === "transcript" && !reviewing && !editing && (segments.length ? (
              <ol className={styles.transcriptList}>
                {segments.map((segment, index) => {
                  const time = formatTime(segment.startSec);
                  const label = segment.nameEdited || speakerLabel(segment.speakerEdited || segment.speakerRaw, locale);
                  const active = audioTime >= segment.startSec && audioTime < segment.endSec;
                  return (
                    <li key={`${segment.startSec}:${index}`} data-time={segment.startSec} data-active={active || undefined}>
                      {audioAvailable
                        ? <button id={`transcript-timestamp-${index}`} className={styles.timestamp} type="button" onClick={() => listen(segment.startSec)} aria-label={reader.playFrom.replace("{time}", time)}>{time}</button>
                        : <span className={styles.timestamp}>{time}</span>}
                      <div><h3>{meeting.saved ? <button className="dm-link" type="button"
                        onClick={() => changeEditing(true, segment.speakerEdited || segment.speakerRaw)}>{label}</button>
                        : label || ui.speaker}</h3><p>{segment.text}</p></div>
                    </li>
                  );
                })}
              </ol>
            ) : <p className="text-sm text-dm-muted">{reader.noTranscript}</p>)}
          </section>

          {meeting.saved && notesOpened && <div hidden={view !== "notes"}>
            <PrivateNotes path={path} local={localNotes} time={audioAvailable ? Math.max(0, audioTime) : -1}
              play={audioAvailable ? time => listen(time) : undefined} onDirty={setNotesDirty}
              quote={quote} clearQuote={() => setQuote("")} />
          </div>}

          {editing && (
            <section className={styles.editor} aria-labelledby="editor-heading">
              <div className={styles.sectionHeading}>
                <h2 className="dm-section-title" ref={editorHeading} tabIndex={-1} id="editor-heading">{reader.editTranscript}</h2>
                <button type="button" className="dm-button" onClick={() => changeEditing(false)}>{reader.backTranscript}</button>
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
                <summary>{ui.repair}</summary>
                <div className={styles.detailsBody}>
                  {quality && <p className="text-sm text-dm-muted">{ui.quality
                    .replace("{time}", new Intl.NumberFormat(locale, { style: "unit", unit: "second", maximumFractionDigits: 1 }).format(quality.largestGapSec))
                    .replace("{gaps}", quality.segGaps.toLocaleString(locale))
                    .replace("{empty}", quality.noWords.toLocaleString(locale))}</p>}
                  <div className={styles.actions}>
                    <button type="button" className="dm-button" disabled={Boolean(working)} onClick={() => runAction("repair", "repair/recommend", "repairQueued", "repairFailed")}>{ui.runRepair}</button>
                    <button type="button" className="dm-button" disabled={Boolean(working)} onClick={async () => { await refresh(); await scanQuality(); }}>{ui.refresh}</button>
                  </div>
                </div>
              </details>
            </section>
          )}

          </div>
          {!briefReady && <aside className={styles.resultTools}>
          {chapters.length > 0 && <nav className={styles.outline} aria-label={reader.outline}>
            <h2>{reader.outline}</h2>
            {chapters.map((title, index) => <button key={index} type="button" onClick={() => {
              const chapter = document.querySelectorAll("#meeting-minutes details[data-chapter], #meeting-minutes h3")[index];
              if (chapter instanceof HTMLDetailsElement) chapter.open = true;
              const target = chapter?.querySelector("summary") ?? chapter;
              if (target instanceof HTMLElement) {
                target.focus({ preventScroll: true });
                target.scrollIntoView({ block: "start" });
              }
            }}>{title}</button>)}
          </nav>}
          <details className={styles.disclosure} open={!meeting.delivery || pendingMail || meeting.delivery.status === "FAILED" ? true : undefined}>
            <summary>{ui.emailResults}</summary>
            <ResultDelivery meetingId={meeting.id} delivery={meeting.delivery} ready updatingMinutes={Boolean(working)} onUpdate={onDeliveryUpdated} />
          </details>

          {fullReady && audioAvailable && <a className="dm-button" href={path + "/audio?format=mp3"} download>
            {ui.mp3}
          </a>}
          </aside>}
        </div>}

        {meeting.paymentsEnabled && (previewReady || (!fullAccess && meeting.status === "DONE")) && (
          <section className={styles.unlock}>
            <p>{localRecording
              ? ui.unlock
              : ui.unlockAudio}</p>
            <button type="button" className="dm-primary" onClick={pay}>{ui.pay.replace("{price}", new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(3.99))}</button>
          </section>
        )}
        {!meeting.paymentsEnabled && previewReady && (meeting.canUpgradePreview ? (
          <button type="button" className="dm-primary" disabled={Boolean(working)}
            onClick={() => runAction("upgrade", "retry", "processingFull", "startFailed")}>
            {ui.processFull}
          </button>
        ) : <Link className="dm-primary" href="/#upload">{ui.uploadFull}</Link>)}
        {ready && audioAvailable && <div className={styles.player} hidden={editing}>
          {[-10, 10].map(delta => <button key={delta} type="button" aria-label={seconds.format(delta)}
            onClick={() => {
              const player = audio.current;
              if (player) player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + delta));
            }}>{delta < 0 ? "↶" : "↷"} 10</button>)}
          <audio
            ref={audio}
            controls
            preload="metadata"
            src={`${path}/audio`}
            aria-label={reader.recording}
            onError={() => setAudioError(true)}
            onTimeUpdate={({ currentTarget }) => {
              setAudioTime(currentTarget.currentTime);
              if (previewReady && typeof previewLength === "number" && currentTarget.currentTime > previewLength) currentTarget.pause();
            }}
          />
          {audioError && <p className="text-sm text-dm-muted" role="status">{reader.playError}</p>}
          <select aria-label={transcriptCopy[locale].rate} defaultValue="1" onChange={event => {
            if (audio.current) audio.current.playbackRate = Number(event.target.value);
          }}>
            {[0.75, 1, 1.25, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
          </select>
        </div>}
      </article>
    </main>
  );
}
