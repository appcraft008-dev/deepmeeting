"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import TranscriptEditor from "./TranscriptEditor";
import { PageFrame, StatusPanel } from "../../PageFrame";
import { useI18n } from "@/lib/i18n";
import { buildSentenceRefs, type MinutesJson, type MinutesMode, type MinutesDetailLevel } from "@/lib/minutesModes";
import { attendeesDisplayString } from "@/lib/attendees";

type Meeting = {
  id: string;
  title: string;
  status: string;
  payStatus?: string;
  unlocked?: boolean;
  paidAt?: string | null;
  expiresAt?: string | null;
  minutesPreview?: string;
  createdAt: string;
  updatedAt?: string;
  meetingAt: string;
  location?: string | null;
  attendees: unknown;
  audioFilename: string;
  transcript?: { editedJson?: unknown; rawJson?: unknown } | null;
  minutes?: {
    minutesText?: string;
    minutesJson?: unknown;
    mode?: string | null;
    detailLevel?: string | null;
    detectedMode?: string | null;
    detectedConfidence?: number | null;
    detectedReason?: string | null;
    sourceHash?: string | null;
  } | null;
  error?: string | null;
  queueAheadPaid?: number;
  queueConcurrency?: number;
};

type ApiMeetingResponse = { meeting?: Meeting; error?: string };

export default function MeetingPage() {
  const { t } = useI18n();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const id = params?.id;

  const paidFlag = useMemo(() => searchParams?.get("paid") === "1", [searchParams]);
  const canceledFlag = useMemo(() => searchParams?.get("canceled") === "1", [searchParams]);

  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [paying] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [actionMsg, setActionMsg] = useState<string>("");

  const [quality, setQuality] = useState<
    { largestGapSec: number; segGaps: number; noWords: number; segGapThresholdSec: number } | null
  >(null);
  const [repairing, setRepairing] = useState(false);

  const [minutesMode, setMinutesMode] = useState<MinutesMode>("meeting");
  const [minutesDetail, setMinutesDetail] = useState<MinutesDetailLevel>("short");
  const [minutesFocus, setMinutesFocus] = useState<string>("");
  const [minutesBusy, setMinutesBusy] = useState(false);
  const [openRefKey, setOpenRefKey] = useState<string | null>(null);

  async function load() {
    if (!id) return;
    const url = paidFlag ? `/api/meetings/${id}?paid=1` : `/api/meetings/${id}`;
    const res = await fetch(url, { cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as ApiMeetingResponse;
    if (!res.ok) throw new Error(data.error || `load failed: ${res.status}`);
    setMeeting(data.meeting || null);

    // Initialize minutes controls from stored minutes (if any).
    try {
      const mm = (data.meeting as unknown as { minutes?: unknown })?.minutes as
        | { mode?: unknown; detectedMode?: unknown; detailLevel?: unknown; minutesJson?: unknown }
        | undefined;
      if (mm?.mode) setMinutesMode(String(mm.mode) as MinutesMode);
      else if (mm?.detectedMode) setMinutesMode(String(mm.detectedMode) as MinutesMode);
      if (mm?.detailLevel) setMinutesDetail(String(mm.detailLevel) as MinutesDetailLevel);

      const mj = (mm?.minutesJson || null) as unknown as { meta?: unknown } | null;
      const meta = (mj && typeof mj === "object" ? (mj.meta as unknown) : null) as { focus?: unknown } | null;
      const focus = typeof meta?.focus === "string" ? meta.focus : "";
      if (focus) setMinutesFocus(focus);
    } catch {
      // ignore
    }

    // Quality scan (Transcript health) is best-effort.
    try {
      if (data.meeting?.transcript) {
        const q = await fetch(`/api/meetings/${id}/quality`, { cache: "no-store" }).then((r) => r.json());
        if (q && typeof q === "object" && typeof q.largestGapSec === "number") setQuality(q);
      } else {
        setQuality(null);
      }
    } catch {
      // ignore
    }
  }

  async function retry() {
    if (!id) return;
    await fetch(`/api/meetings/${id}/retry`, { method: "POST" });
    await load();
  }

  async function runRepairRecommended() {
    if (!id) return;
    setRepairing(true);
    try {
      const res = await fetch(`/api/meetings/${id}/repair/recommend`, { method: "POST" });
      const data = await res.json().catch(() => ({} as unknown));
      if (!res.ok) throw new Error((data as { error?: string }).error || "repair request failed");
      setActionMsg("Repair tasks enqueued. Worker will process them in the background.");
      // Re-fetch soon.
      setTimeout(() => load().catch(() => {}), 1200);
      setTimeout(() => load().catch(() => {}), 3500);
    } finally {
      setRepairing(false);
    }
  }

  async function pay() {
    if (!id) return;
    if (meeting?.status === "PREVIEW_EXPIRED") {
      setActionMsg("Preview expired. Please upload again to restart.");
      return;
    }
    if (meeting?.status === "PREVIEW_LIMIT") {
      setActionMsg("Daily preview limit reached (3/day). Please come back tomorrow.");
      return;
    }

    // Open synchronously to avoid popup blockers.
    // We open our own /checkout/start endpoint which redirects to Stripe server-side.
    const url = `/checkout/start?meetingId=${encodeURIComponent(id)}`;
    const popup = window.open(url, "stripe_checkout", "width=520,height=720");

    if (!popup) {
      // Popup blocked → fall back to same-window navigation.
      window.location.href = url;
      return;
    }

    setActionMsg("Checkout opened in a new window. After payment, it will close automatically and refresh this page.");
  }

  const shouldPoll = useMemo(() => {
    if (!id) return false;
    if (!meeting) return true;

    // Poll until meeting is done, payment is confirmed, and unlocked content is available.
    if (meeting.status !== "DONE") return true;
    if (meeting.payStatus !== "PAID") return true;

    // Even after paid, minutes/transcript might still be generating.
    if (!meeting.minutes || !meeting.transcript) return true;

    return false;
  }, [id, meeting]);

  useEffect(() => {
    if (!id) return;
    load();
    if (!shouldPoll) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, shouldPoll]);

  // Keep timers UI updated (progress elapsed + PDF countdown).
  useEffect(() => {
    if (!meeting) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [meeting]);

  if (!meeting) {
    return <PageFrame><StatusPanel title={t("common.loading")} /></PageFrame>;
  }

  return (
    <PageFrame wide>
      <Link className="dm-link text-sm" href="/">{t("common.back")}</Link>

      <div className="dm-overview">
        <section className="dm-meeting-title">
          <div className="dm-meeting-state">
            {meeting.status === "PREVIEW_DONE" ? "Preview ready" : meeting.status === "DONE" && meeting.payStatus === "PAID" ? "Unlocked" : meeting.status.replaceAll("_", " ").toLowerCase()}
          </div>
          <h1>{meeting.title}</h1>
          {actionMsg ? (
            <div className="dm-alert text-sm" role="status">
              {actionMsg}
            </div>
          ) : null}
          {typeof meeting.queueAheadPaid === "number" && meeting.status !== "DONE" ? (
            <div className="text-sm text-dm-muted">
              {t("meeting.queue")}: {meeting.queueAheadPaid} {t("meeting.queueAhead")}{typeof meeting.queueConcurrency === "number" ? ` · ${t("meeting.concurrency")}: ${meeting.queueConcurrency}` : ""}
            </div>
          ) : null}
          {(() => {
            const status = meeting.status;
            const steps: Array<{ key: string; label: string; pct: number }> = [
              { key: "UPLOADED", label: "Uploaded", pct: 5 },
              { key: "TRANSCRIBING", label: "Transcribing", pct: 25 },
              { key: "NORMALIZING", label: "Normalizing", pct: 40 },
              { key: "REPAIRING", label: "Repairing", pct: 55 },
              { key: "TRANSCRIBED", label: "Transcribed", pct: 75 },
              { key: "SUMMARIZING", label: "Summarizing", pct: 90 },
              { key: "DONE", label: "Done", pct: 100 },
            ];
            const found = steps.find((s) => s.key === status);
            if (!found || status === "DONE") return null;
            const { pct, label } = found;
            const fmt = (ms: number) => {
              const s = Math.max(0, Math.floor(ms / 1000));
              const h = Math.floor(s / 3600);
              const m = Math.floor((s % 3600) / 60);
              const sec = s % 60;
              if (h > 0) return `${h}h ${m}m ${sec}s`;
              if (m > 0) return `${m}m ${sec}s`;
              return `${sec}s`;
            };

            const startMs = new Date(meeting.createdAt).getTime();
            const endIso = meeting.updatedAt || meeting.createdAt;
            const endMs = meeting.status === "DONE" || meeting.status === "ERROR" ? new Date(endIso).getTime() : now;
            const elapsedMs = Math.max(0, endMs - startMs);

            return (
              <div className="mt-2 space-y-1">
                <div className="text-xs text-dm-muted">Progress: {label} · {pct}% · Elapsed: {fmt(elapsedMs)}</div>
                <div className="h-2 w-full overflow-hidden rounded bg-dm-line">
                  <div className="h-2 bg-dm-accent" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })()}
          {paidFlag ? <div className="dm-alert text-sm" role="status">{t("meeting.paymentSucceeded")}</div> : null}
          {canceledFlag ? <div className="dm-alert text-sm" role="status">{t("meeting.paymentCanceled")}</div> : null}
          {meeting.error ? (
            <div className="dm-alert space-y-2 text-sm" data-tone="error" role="alert">
              <div>Error: {meeting.error}</div>
              {meeting.status === "ERROR" ? (
                <button onClick={retry} className="dm-button">
                  Retry processing
                </button>
              ) : null}
            </div>
          ) : null}
        </section>

        <aside className="dm-panel dm-meeting-meta">
          <h2>Meeting details</h2>
          <dl>
            <div><dt>When</dt><dd>{new Date(meeting.meetingAt).toLocaleString()}</dd></div>
            <div><dt>Attendees</dt><dd>{attendeesDisplayString(meeting.attendees) || "—"}</dd></div>
            {meeting.location ? <div><dt>Location</dt><dd>{meeting.location}</dd></div> : null}
            <div><dt>Recording</dt><dd>{meeting.audioFilename}</dd></div>
          </dl>
          {/* Transcript health */}
          {quality ? (
            <details className="dm-health">
              <summary>Transcript health</summary>
              <div className="text-dm-muted">
                Largest gap ≥ {quality.segGapThresholdSec}s: <b>{quality.largestGapSec.toFixed(1)}s</b> · SEG_GAP: {quality.segGaps} · NO_WORDS: {quality.noWords}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={runRepairRecommended}
                  disabled={repairing}
                  className="dm-button"
                >
                  {repairing ? "Enqueuing…" : "Run repair (recommended)"}
                </button>
                <button type="button" onClick={load} className="dm-button">
                  {t("common.refresh")}
                </button>
              </div>
            </details>
          ) : null}
        </aside>
      </div>

      {/* Audio is rendered inside TranscriptEditor as a sticky control panel for easier correction. */}

      {meeting.status === "PREVIEW_EXPIRED" || meeting.status === "PREVIEW_LIMIT" ? (
        <section className="dm-panel space-y-3">
          <h2 className="dm-section-title">Transcript</h2>
          <p className="text-sm text-dm-muted">
            {meeting.status === "PREVIEW_LIMIT"
              ? "You’ve reached the daily preview limit. Come back tomorrow to upload another recording."
              : "This preview has expired. Upload the recording again to start a new preview."}
          </p>
          <Link className="dm-primary" href="/#upload">
            Upload again
          </Link>
        </section>
      ) : meeting.payStatus === "PAID" || meeting.status === "PREVIEW_DONE" ? (
        <>
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="dm-section-title">Transcript{meeting.payStatus !== "PAID" ? " (Preview: first 5 minutes)" : ""}</h2>
              {meeting.payStatus === "PAID" ? (
                <button
                  className="dm-button"
                  type="button"
                  onClick={async () => {
                    if (!confirm("Re-run full transcription? This may override your current transcript edits.")) return;
                    setActionMsg("Submitted: retranscribe job enqueued. Waiting for worker…");
                    try {
                      const res = await fetch(`/api/meetings/${meeting.id}/transcript/regenerate`, { method: "POST" });
                      const dataUnknown = (await res.json().catch(() => ({} as unknown))) as unknown;
                      const data = dataUnknown as { error?: string };
                      if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);

                      // Optimistic UI: reflect queued state immediately.
                      setMeeting((m) => (m ? { ...m, status: "RETRANSCRIBE_REQUESTED" } : m));

                      // Re-fetch soon to pick up TRANSCRIBING/DONE.
                      setTimeout(() => load().catch(() => {}), 800);
                      setTimeout(() => load().catch(() => {}), 2500);
                      setActionMsg("Submitted: retranscribing in background (check Status: TRANSCRIBING).");
                    } catch (e: unknown) {
                      const msg = e instanceof Error ? e.message : String(e);
                      setActionMsg(`Retranscribe failed: ${msg}`);
                      alert(`Retranscribe failed: ${msg}`);
                    }
                  }}
                >
                  Retranscribe (full)
                </button>
              ) : null}
            </div>

            {meeting.payStatus !== "PAID" ? (
              <div className="dm-preview">
                <div>
                  <strong>Your five-minute preview is ready.</strong>
                  <p>Unlock the full transcript, meeting minutes and Word exports.</p>
                </div>
                <button onClick={pay} className="dm-primary">{t("meeting.pay")}</button>
              </div>
            ) : null}

            <TranscriptEditor
              key={(() => {
                const t = meeting.transcript as unknown as { id?: string } | undefined;
                return t?.id || meeting.id;
              })()}
              meeting={{
                id: meeting.id,
                attendees: attendeesDisplayString(meeting.attendees),
                transcript: meeting.transcript ?? undefined,
              }}
              audioSrc={`/api/meetings/${meeting.id}/audio`}
            />
          </section>

          {meeting.payStatus === "PAID" ? (
            <section className="space-y-5">
              <div className="dm-panel flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="dm-section-title">Downloads</h2>
                  <div className="text-xs text-dm-muted">Exports reflect the latest saved transcript/minutes edits.</div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {meeting.expiresAt ? (
                    <span className="text-xs text-dm-muted">
                      {(() => {
                        const exp = new Date(meeting.expiresAt!).getTime();
                        const ms = exp - now;
                        if (ms <= 0) return t("meeting.downloadsExpired");
                        const s = Math.floor(ms / 1000);
                        const d = Math.floor(s / 86400);
                        const h = Math.floor((s % 86400) / 3600);
                        const m = Math.floor((s % 3600) / 60);
                        return `${t("meeting.downloadsRemaining")}: ${d}d ${h}h ${m}m`;
                      })()}
                    </span>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    <a className="dm-button" href={`/api/meetings/${meeting.id}/transcript.docx`} target="_blank" rel="noreferrer">
                      Transcript (Word)
                    </a>
                    <a className="dm-button" href={`/api/meetings/${meeting.id}/minutes.docx`} target="_blank" rel="noreferrer">
                      Minutes (Word)
                    </a>
                  </div>
                </div>
              </div>

              <h2 className="dm-section-title">Meeting minutes</h2>
              {/* Minutes controls */}
              <div className="dm-panel space-y-3">
                <div className="flex flex-wrap items-center gap-3 justify-between">
                  <div className="text-sm">
                    Minutes mode: <b>{minutesMode}</b>
                    {meeting.minutes?.detectedMode ? (
                      <span className="ml-2 text-xs text-dm-muted">
                        (detected: {meeting.minutes.detectedMode}
                        {typeof meeting.minutes.detectedConfidence === "number" ? ` ${meeting.minutes.detectedConfidence.toFixed(2)}` : ""})
                      </span>
                    ) : null}
                  </div>
                  <div className="dm-minutes-actions">
                    <select
                      className="dm-field text-sm"
                      aria-label="Minutes mode"
                      value={minutesMode}
                      onChange={(e) => setMinutesMode(e.target.value as MinutesMode)}
                    >
                      <option value="meeting">meeting</option>
                      <option value="keynote">keynote</option>
                      <option value="interview">interview</option>
                      <option value="panel">panel</option>
                    </select>

                    <select
                      className="dm-field text-sm"
                      aria-label="Minutes detail"
                      value={minutesDetail}
                      onChange={(e) => setMinutesDetail(e.target.value as MinutesDetailLevel)}
                    >
                      <option value="short">short</option>
                      <option value="detailed">detailed</option>
                    </select>

                    <button
                      className="dm-button"
                      disabled={minutesBusy}
                      type="button"
                      onClick={async () => {
                        if (!id) return;
                        const existing = meeting.minutes?.minutesText || "";
                        if (existing && !confirm("This will overwrite your current minutes text. Continue?")) return;
                        setMinutesBusy(true);
                        try {
                          const res = await fetch(`/api/meetings/${id}/minutes/regenerate`, {
                            method: "POST",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ mode: minutesMode, detailLevel: minutesDetail, focus: minutesFocus || undefined }),
                          });
                          const data = (await res.json().catch(() => ({} as unknown))) as { error?: string };
                          if (!res.ok) throw new Error(data.error || "regenerate failed");
                          await load();
                        } catch (e: unknown) {
                          const msg = e instanceof Error ? e.message : String(e);
                          setActionMsg(`Minutes regenerate failed: ${msg}`);
                        } finally {
                          setMinutesBusy(false);
                        }
                      }}
                    >
                      {minutesBusy ? "Regenerating…" : "Regenerate minutes"}
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="minutes-focus" className="text-xs text-dm-muted">Focus (optional)</label>
                  <input
                    className="dm-field text-sm"
                    id="minutes-focus"
                    value={minutesFocus}
                    onChange={(e) => setMinutesFocus(e.target.value)}
                    placeholder="Pricing + funnel + objections"
                  />
                  <div className="text-[11px] text-dm-muted">Helps extract business-relevant points (PM / Sales / CS).</div>
                </div>

                {meeting.transcript?.editedJson && meeting.minutes?.sourceHash ? (
                  <div className="text-xs text-dm-muted">
                    {(() => {
                      const composedHash = (
                        (meeting.transcript?.editedJson as unknown as { meta?: unknown } | undefined)?.meta as
                          | { composedHash?: unknown }
                          | undefined
                      )?.composedHash;
                      const composed = typeof composedHash === "string" ? composedHash : undefined;
                      if (!composed) return null;
                      if (composed !== meeting.minutes?.sourceHash) {
                        return <span className="text-amber-700">Out of date: transcript changed. Regenerate minutes.</span>;
                      }
                      return <span>Up to date.</span>;
                    })()}
                  </div>
                ) : null}
              </div>

              {/* Render minutesJson with refs */}
              {(() => {
                const mj = meeting.minutes?.minutesJson as MinutesJson | undefined;
                const has = mj && Array.isArray(mj.sections);
                if (!has) {
                  return (
                    <pre className="rounded border border-dm-line p-3 text-xs overflow-auto bg-dm-soft whitespace-pre-wrap">
                      {meeting.minutes?.minutesText || "(not ready)"}
                    </pre>
                  );
                }

                const segs = (
                  (meeting.transcript?.editedJson as unknown as { segments?: unknown } | undefined)?.segments ||
                  []
                ) as unknown[];
                const sentenceMap = new Map<string, { text: string; startSec: number; endSec: number; speaker: string }>();
                try {
                  const refs = buildSentenceRefs(segs as unknown as Parameters<typeof buildSentenceRefs>[0], { maxSentences: 800 });
                  for (const r of refs) sentenceMap.set(r.key, { text: r.text, startSec: r.startSec, endSec: r.endSec, speaker: r.speaker });
                } catch {
                  // ignore
                }

                const fmt = (sec: number) => {
                  const s = Math.max(0, Math.floor(sec));
                  const m = Math.floor(s / 60);
                  const ss = String(s % 60).padStart(2, "0");
                  return `${m}:${ss}`;
                };

                return (
                  <div className="space-y-3">
                    {mj.sections.map((sec) => (
                      <div key={sec.key} className="dm-panel">
                        <div className="font-medium mb-2">{sec.title}</div>
                        <div className="space-y-2">
                          {(sec.items || []).map((it) => {
                            const rid = `${sec.key}:${it.id}`;
                            const refs = (it.refs || []).slice(0, 3);
                            const time = refs.length ? `${fmt(refs[0].fromSec)}–${fmt(refs[0].toSec)}` : "";
                            return (
                              <div key={rid} className="text-sm">
                                <div className="dm-evidence-row">
                                  <div className="min-w-0 flex-1 wrap-anywhere">{it.text}</div>
                                  {time ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        className="dm-evidence"
                                        onClick={() => {
                                          const fromSec = refs[0]?.fromSec;
                                          if (typeof fromSec === "number") {
                                            window.dispatchEvent(new CustomEvent("dm:jumpTo", { detail: { startSec: fromSec } }));
                                          }
                                        }}
                                        title="Jump to evidence"
                                      >
                                        Evidence: ⏱ {time}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-xs underline text-dm-muted"
                                        onClick={() => setOpenRefKey((k) => (k === rid ? null : rid))}
                                        title="Show quoted sentences"
                                      >
                                        Quotes
                                      </button>
                                    </div>
                                  ) : null}
                                </div>

                                {openRefKey === rid && refs.length ? (
                                  <div className="mt-2 rounded bg-dm-soft border border-dm-line p-2 text-xs space-y-1">
                                    {refs.flatMap((r) => r.sentenceKeys || []).slice(0, 5).map((k) => {
                                      const q = sentenceMap.get(k);
                                      if (!q) return null;
                                      return (
                                        <div key={k}>
                                          <span className="text-dm-muted">[{fmt(q.startSec)}–{fmt(q.endSec)}] {q.speaker}: </span>
                                          {q.text}
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </section>
          ) : null}
        </>
      ) : (
        <section className="dm-panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="dm-section-title">{t("meeting.locked")}</h2>
            <span
              className={`text-xs px-2 py-1 rounded border ${
                meeting.status === "DONE" ? "bg-dm-soft text-dm-accent border-dm-line" : "bg-dm-surface text-dm-muted border-dm-line"
              }`}
            >
              {meeting.status === "DONE" ? t("meeting.readyPay") : t("meeting.processing")}
            </span>
          </div>

          <div className="text-sm text-dm-muted">
            {t("meeting.flow") || "Flow: Upload → Processing → Pay €3.99 → Unlock full content + downloads (valid for 7 days)."}
          </div>

          {/* Blurred preview */}
          <div className="relative rounded border border-dm-line bg-dm-soft p-3 overflow-hidden">
            {meeting.minutesPreview ? (
              <>
                <div className="mb-2 text-[11px] text-dm-muted">
                  Preview (first ~10% only)
                </div>
                <pre className="text-xs whitespace-pre-wrap blur-sm select-none">{meeting.minutesPreview}</pre>
              </>
            ) : (
              <div className="text-sm text-dm-muted">
                {meeting.status === "DONE" ? "Minutes are not ready (or failed). Please refresh later." : "Minutes are being generated. Preview will appear shortly."}
              </div>
            )}

            <div className="absolute inset-0 flex items-center justify-center">
              <div className="rounded bg-dm-surface border border-dm-line px-3 py-2 text-sm">{t("meeting.payToUnlock")}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {meeting.status === "PREVIEW_EXPIRED" ? (
              <div className="text-sm text-dm-muted">Preview expired. Please upload again.</div>
            ) : meeting.status === "PREVIEW_LIMIT" ? (
              <div className="text-sm text-dm-muted">Daily preview limit reached (3/day). Please come back tomorrow.</div>
            ) : (
              <button onClick={pay} disabled={paying} className="dm-primary">
                {paying ? t("meeting.paying") : t("meeting.pay")}
              </button>
            )}
            <button onClick={load} className="dm-button">{t("common.refresh")}</button>
            {shouldPoll ? <span className="text-xs text-dm-muted">{t("meeting.autoRefreshing")}</span> : null}
          </div>
        </section>
      )}
    </PageFrame>
  );
}
