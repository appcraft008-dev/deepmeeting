import { removePurgedAudio } from "../lib/purgeTrash";
import { generateBrief } from "../lib/minutesGenerate";
import { computeMinutesSourceHash } from "../lib/minutesLLM";
import { resolveMinutesLanguage } from "../lib/langDetect";
import { processingFailed, processRefund } from "../lib/meetingSettlement";
import "../lib/env";
import { dailyPreviewLimit, previewDay } from "../lib/accountUsage";
import { finishMeeting } from "./meetingResults";
import { getPartialTranscript, partialMinutesFailure, partialMinutesProcessing, partialMinutesRequested } from "../lib/partialTranscript";
import { fullMeetingStatuses, hasFullResults, previewDurationSeconds } from "../lib/meetingPayments";
import fs from "node:fs/promises";
import { prisma } from "../lib/db";
import path from "node:path";
import { Prisma } from "../generated/prisma/client";
import type { DeepgramWord } from "../lib/deepgram";
import type { RepairReport, WordPatch } from "../lib/transcriptRepair";
import { attendeesDisplayString, parseAttendees } from "../lib/attendees";
import { shouldUseChunkedAsr, validateTranscriptCompleteness } from "../lib/transcriptQualityGate";
import { deliverNextMeetingEmail } from "../lib/meetingDelivery";
import { recoverSpeakerTurns } from "../lib/speakerAlignment";
import { assemblyAiModel, matchesSpeakerCount, transcribeWithAssemblyAi } from "../lib/assemblyAi";
import { defaultMinutesLanguage } from "../lib/minutesModes";

const dataDir = path.join(process.cwd(), "data");
const uploadsDir = path.join(dataDir, "uploads");

export async function processOnce() {
  if (await processRefund()) return true;
  if (await deliverNextMeetingEmail()) return true;

  // Lightweight maintenance: enforce preview TTL/quota by deleting unpaid audio ASAP.
  try {
    const now = new Date();

    const pending = await prisma.meeting.findFirst({
      where: { status:"PURGED", audioObjectKey:{not:""} }, select: {audioObjectKey:true},
    });
    if (pending) await removePurgedAudio(pending.audioObjectKey);

    // 1) Convert expired previews into PREVIEW_EXPIRED.
    await prisma.meeting.updateMany({
      where: {
        payStatus: "UNPAID",
        status: "PREVIEW_DONE",
        resultEmail: null,
        userId: null,
        previewExpiresAt: { lt: now },
      },
      data: {
        status: "PREVIEW_EXPIRED",
        error: "preview expired",
      },
    });

    // 2) Immediately delete AUDIO for unpaid meetings that are expired/limited.
    // Rationale: user cannot operate anymore; keep a "shell" meeting record for UX, but reclaim disk.
    const doomed = await prisma.meeting.findMany({
      where: {
        payStatus: "UNPAID",
        status: { in: ["PREVIEW_EXPIRED", "PREVIEW_LIMIT"] },
      },
      take: 50,
      select: { id: true, audioObjectKey: true },
    });

    if (doomed.length) {
      for (const m of doomed) {
        try {
          await fs.unlink(path.join(uploadsDir, m.audioObjectKey));
        } catch {
          // ignore
        }
        await prisma.meeting.update({
          where: { id: m.id },
          data: {
            error: "audio deleted (unpaid preview expired/limited)",
          },
        }).catch(() => {});
      }
    }

    // 3) Full results: keep transcript/minutes indefinitely, but delete audio after 7 days.
    const fullAudioCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const expiredFullAudio = await prisma.meeting.findMany({
      where: {
        status: { not: "PURGED" },
        OR: [
          { payStatus: "PAID", paidAt: { lt: fullAudioCutoff } },
          { payStatus: "FREE", createdAt: { lt: fullAudioCutoff } },
        ],
      },
      take: 50,
      select: { id: true, audioObjectKey: true },
    });
    if (expiredFullAudio.length) {
      for (const m of expiredFullAudio) {
        try {
          await fs.unlink(path.join(uploadsDir, m.audioObjectKey));
          // We can't null audioObjectKey (required). Leave DB row; audio route will 404 once missing.
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // best-effort
  }

  // Claim exactly one job (safe for multiple worker processes).
  // Also: recover stale jobs that got stuck (e.g. worker killed mid-run).
  const claimed = await prisma.$transaction(async (tx) => {
    const staleMin = Number(process.env.WORKER_STALE_MINUTES || 30);
    const staleBefore = new Date(Date.now() - staleMin * 60_000);

    await tx.meeting.updateMany({
      where: {
        status: { in: ["TRANSCRIBING", "NORMALIZING", "REPAIRING", "SUMMARIZING", "TRANSCRIBED"] },
        updatedAt: { lt: staleBefore },
      },
      data: {
        status: "RETRANSCRIBE_REQUESTED",
        error: `stale job recovered after ${staleMin}m`,
      },
    });

    await tx.meeting.updateMany({
      where: { status: "GENERATING", updatedAt: { lt: staleBefore } },
      data: { status: "MINUTES_QUEUED" },
    });

    await tx.meeting.updateMany({
      where: { status: partialMinutesProcessing, updatedAt: { lt: staleBefore } },
      data: { status: partialMinutesRequested },
    });

    await tx.repairTask.updateMany({
      where: { status: "RUNNING", updatedAt: { lt: staleBefore } },
      data: { status: "PENDING", lastError: `stale task recovered after ${staleMin}m` },
    });

    // 1) Prefer repair tasks.
    const nextTask = await tx.repairTask.findFirst({
      where: { status: "PENDING" },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    });
    if (nextTask) {
      const res = await tx.repairTask.updateMany({
        where: { id: nextTask.id, status: "PENDING" },
        data: { status: "RUNNING", attempts: { increment: 1 }, lastError: null },
      });
      if (res.count !== 1) return null;
      return { kind: "task" as const, taskId: nextTask.id };
    }

    // 2) Otherwise, take meeting jobs.
    const next = await tx.meeting.findFirst({
      where: {
        OR: [
          { status: { in: ["UPLOADED", "RETRANSCRIBE_REQUESTED", "MINUTES_QUEUED", partialMinutesRequested] } },
          // After payment, a preview-only meeting must be eligible for full processing.
          { status: "PREVIEW_DONE", payStatus: { in: fullMeetingStatuses } },
        ],
      },
      // Prioritize paid meetings (commercial path). Unpaid backlog must not block paid users.
      orderBy: [{ paidAt: "desc" }, { createdAt: "asc" }],
      include: { transcription: true, minutes: { select: { minutesJson: true, outputLang: true, revision: true } } },
    });

    if (!next) return null;

    const res = await tx.meeting.updateMany({
      where: { id: next.id, status: next.status },
      data: next.status === partialMinutesRequested
        ? { status: partialMinutesProcessing }
        : { status: next.status === "MINUTES_QUEUED" ? "GENERATING" : "TRANSCRIBING", error: null },
    });

    if (res.count !== 1) return null;
    return next;
  });

  if (!claimed) return false;

  // Handle repair task
  if (typeof claimed === "object" && claimed && (claimed as { kind?: unknown }).kind === "task") {
    const taskId = (claimed as { taskId: string }).taskId;
    try {
      const { applyRepairTask } = await import("../lib/repairTaskApply");
      console.log(`[worker] apply task=${taskId}`);
      const res = await applyRepairTask(taskId);
      const k = (res as unknown as { kind?: unknown })?.kind;
      console.log(`[worker] task done id=${taskId} kind=${typeof k === "string" ? k : "?"}`);
      return true;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      await prisma.repairTask.update({ where: { id: taskId }, data: { status: "ERROR", lastError: msg.slice(0, 500) } });
      console.error(`[worker] task error id=${taskId}`, msg);
      return true;
    }
  }

  if ("status" in claimed && claimed.status === partialMinutesRequested) {
    await generatePartialMinutes(claimed.id);
    return true;
  }

  if ("status" in claimed && claimed.status === "MINUTES_QUEUED") {
    await finishMeeting(claimed.id, true);
    return true;
  }

  const next = claimed as unknown as {
    id: string;
    transcription: { prefix: boolean; free: number; month: string | null; cents: number | null; paidAt: Date | null } | null;
    audioObjectKey: string;
    audioFilename: string;
    audioHash?: string;
    guestId?: string | null;
    userId?: string | null;
    asrOutputLang?: string;
    meetingLanguage: string;
    pendingLanguage: string | null;
    pendingSpeakerCount: number | null;
    trialState: string | null;
    status: string;
    payStatus: string;
    paidAt: Date | null;
    createdAt: Date;
    meetingAt: Date;
    location: string | null;
    attendees: unknown;
    meetingBackground: string | null;
    recognitionTerms: string | null;
    title: string;
    minutes?: { minutesJson: unknown; outputLang: string; revision: number } | null;
  };

  const correcting = next.pendingLanguage !== null;
  const recognition = next.pendingLanguage ?? next.meetingLanguage;
  const language = recognition === "auto" ? undefined : recognition;
  const briefOnly = next.trialState && !["USED", "RESERVED", "CREDIT"].includes(next.trialState);
  const previousStatus = briefOnly ? "BRIEF_READY" : "DONE";
  let clip: string | undefined;
  try {
    let filePath = path.join(uploadsDir, next.audioObjectKey);
    const allocation = next.transcription;
    if (allocation && (!allocation.month || (allocation.cents && !allocation.paidAt))) throw new Error("Missing transcription allocation");
    if (allocation?.prefix) {
      const { ffmpegSliceToWavBuffer } = await import("../lib/audioSlice");
      const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: 0, toSec: allocation.free * 60, loudnorm: false });
      clip = path.join(uploadsDir, crypto.randomUUID() + ".wav");
      await fs.writeFile(clip, wav);
      filePath = clip;
    }
    console.log(`[worker] start meeting=${next.id} file=${next.audioObjectKey}`);

    const asrMode = String(process.env.ASR_MODE || "deepgram").toLowerCase();
    const { getAudioDurationSec } = await import("../lib/audioInfo");
    const audioDurationSec = await getAudioDurationSec(filePath);
    const fullAccess = hasFullResults(next.payStatus);
    const hasPreviewMinutes = (next.minutes?.minutesJson as { preview?: boolean } | null)?.preview === true;
    const hasPartialMinutes = (next.minutes?.minutesJson as { partialTranscript?: boolean } | null)?.partialTranscript === true;
    const needsMinutes = next.status !== "RETRANSCRIBE_REQUESTED" || !next.minutes || hasPreviewMinutes || hasPartialMinutes;
    const useAssemblyAi = asrMode === "assemblyai" && fullAccess && (correcting || next.asrOutputLang === "auto")
      && next.status !== "PREVIEW_DONE" && !hasPreviewMinutes;
    if (next.pendingSpeakerCount && !useAssemblyAi) throw new Error("Speaker count requires AssemblyAI");
    const useChunkedAsr = correcting || !!language || useAssemblyAi || !fullAccess || next.status === "PREVIEW_DONE" || hasPreviewMinutes || shouldUseChunkedAsr({
      asrMode: asrMode === "assemblyai" ? "deepgram" : asrMode,
      durationSec: audioDurationSec,
      paid: fullAccess,
    });

    // The full-file AssemblyAI path uses the same transcript and minutes workflow as chunked OpenAI.
    if (useChunkedAsr) {
      // We may need transcript metadata (e.g. previewSec) for paid continuation.
      const meetingFull = await prisma.meeting.findUnique({ where: { id: next.id }, include: { transcript: true } });
      const prevRaw = (meetingFull?.transcript?.rawJson || null) as unknown as { previewSec?: unknown; preview?: unknown; segments?: unknown; wordPatches?: unknown } | null;
      const prevPreviewSec = typeof prevRaw?.previewSec === "number" && Number.isFinite(prevRaw.previewSec) ? prevRaw.previewSec : null;
      const prevSegments = Array.isArray(prevRaw?.segments) ? (prevRaw!.segments as unknown[]) : [];
      const prevWordPatches = Array.isArray(prevRaw?.wordPatches) ? (prevRaw!.wordPatches as unknown[]) : [];

      const t0 = Date.now();
      const provider = useAssemblyAi ? assemblyAiModel : "openai+deepgram-diarize";

      const dur = audioDurationSec;
      const maxAudioSec = Number(process.env.WHISPER_FULL_MAX_AUDIO_SEC || 12 * 60 * 60);
      if (dur > maxAudioSec) throw new Error(`${provider} refused: audio too long ${dur.toFixed(1)}s > ${maxAudioSec}s`);

      // Unpaid jobs generate both outputs from the preview audio only.
      const previewSec = previewDurationSeconds();

      // Enforce daily preview quota (3/day) per identity.
      // (Auth not fully rolled out yet, but we already support userId on meetings.)
      if (!fullAccess) {
        const userId = next.userId || "";
        const guestId = next.guestId || "";
        const whereIdentity = userId ? ({ userId } as const) : guestId ? ({ guestId, userId: null } as const) : null;
        if (whereIdentity) {
          const used = await prisma.meeting.count({
            where: {
              ...whereIdentity,
              previewUsedAt: previewDay(new Date()),
            },
          });
          if (used >= dailyPreviewLimit) {
            await prisma.meeting.update({
              where: { id: next.id },
              data: {
                status: "PREVIEW_LIMIT",
                error: "Daily preview limit reached (3/day).",
              },
            });
            console.log(`[worker] preview blocked by quota userId=${userId || "-"} guestId=${guestId || "-"} used=${used}`);
            return true;
          }
        }
      }

      const targetDur = fullAccess ? dur : Math.min(dur, previewSec);

      // Existing paid preview jobs continue with their original pipeline and preserve edits.
      const continueFromSec = !useAssemblyAi && fullAccess && prevRaw?.preview && prevPreviewSec !== null
        ? Math.min(prevPreviewSec, targetDur) : 0;

      type Seg = { startSec: number; endSec: number; speakerRaw: string; text: string };
      type Word = { start: number; end: number; word?: string; punctuated_word?: string; speaker?: number };
      type WordPatch = { fromSec: number; toSec: number; words: Word[]; source?: string };

      const outSegs: Seg[] = [];
      const outPatches: WordPatch[] = [];

      // If continuing after preview, keep the preview segments/patches and append new ones.
      const baseSegs = continueFromSec > 0 ? (prevSegments as unknown as Seg[]) : [];
      const basePatches = continueFromSec > 0 ? (prevWordPatches as unknown as WordPatch[]) : [];

      let diarized: boolean;
      let sentSec = 0;
      await prisma.meeting.update({ where: { id: next.id }, data: { status: "NORMALIZING" } });
      if (useAssemblyAi) {
        const profile = next.userId ? await prisma.user.findUnique({ where: { id: next.userId }, select: { glossary: true } }) : null;
        const keyterms = parseAttendees([next.recognitionTerms, attendeesDisplayString(next.attendees), profile?.glossary].join(","))
          .map(({ display }) => display)
          .filter((term) => term.length <= 50 && term.split(/\s+/).length <= 6)
          .slice(0, 30);
        let transcription = await transcribeWithAssemblyAi(filePath, targetDur, keyterms, language, next.pendingSpeakerCount);
        if (next.pendingSpeakerCount && !matchesSpeakerCount(transcription.segments, next.pendingSpeakerCount)) {
          const recovered = await recoverSpeakerTurns(filePath, transcription, next.pendingSpeakerCount).catch(() => null);
          if (!recovered) throw new Error("Speaker count mismatch");
          transcription = recovered;
        }
        diarized = transcription.diarized;
        sentSec = targetDur;
        outSegs.push(...transcription.segments);
        if (transcription.words.length) {
          outPatches.push({ fromSec: 0, toSec: targetDur, words: transcription.words, source: provider });
        }
      } else {
        const { ffmpegSliceToWavBuffer } = await import("../lib/audioSlice");
        const { openaiTranscribeVerbose, openaiTranslateToEnglishVerbose } = await import("../lib/openaiAudio");
        const { pseudoWordsFromText } = await import("../lib/pseudoWords");
        const { deepgramTranscribe } = await import("../lib/deepgram");
        const { speakerTurnsFromDeepgram, speakerForRange } = await import("../lib/diarizeFromDeepgram");
        const chunkSec = Number(process.env.WHISPER_FULL_CHUNK_SEC || 150);
        const remainingDur = Math.max(0, targetDur - continueFromSec);
        const chunks = Math.max(1, Math.ceil(remainingDur / chunkSec));
        const concurrency = Math.max(1, Number(process.env.WHISPER_FULL_CONCURRENCY || 4));
        const budgetOpenAiSec = Number(process.env.REPAIR_BUDGET_MAX_OPENAI_SEC || 12 * 60 * 60);
        if (targetDur > budgetOpenAiSec) throw new Error(`whisper-only budget exceeded: dur=${targetDur.toFixed(1)}s > ${budgetOpenAiSec}s`);
        const outputLang = String(next.asrOutputLang || "en").trim().toLowerCase() || "en";

        // Speaker diarization (Deepgram): best-effort. We only use it for speaker labels.
        let speakerTurns: Array<{ fromSec: number; toSec: number; speaker: string }> = [];
        try {
          const buf = targetDur < dur
            ? await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: 0, toSec: targetDur })
            : await fs.readFile(filePath);
          console.log(`[worker] whisper-only diarize via deepgram...`);
          const dg = await deepgramTranscribe(buf);
          speakerTurns = speakerTurnsFromDeepgram(dg);
          console.log(`[worker] whisper-only diarize ok turns=${speakerTurns.length}`);
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          console.log(`[worker] whisper-only diarize skipped error=${msg.slice(0, 160)}`);
          speakerTurns = [];
        }

        console.log(
          `[worker] whisper-only start dur=${dur.toFixed(1)}s targetDur=${targetDur.toFixed(1)}s continueFromSec=${continueFromSec.toFixed(1)} fullAccess=${fullAccess} outputLang=${outputLang} chunkSec=${chunkSec}s chunks=${chunks} concurrency=${concurrency}`,
        );

        const results: Array<
          | null
          | {
              from: number;
              to: number;
              segs: Array<{ startSec: number; endSec: number; text: string }>;
            }
        > = Array.from({ length: chunks }).map(() => null);

        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const transcribeWithRetry = async (wav: Buffer, attemptMax = 3) => {
          let lastErr: unknown = null;
          for (let a = 1; a <= attemptMax; a++) {
            try {
              if (!correcting && !language && outputLang === "en") {
                return await openaiTranslateToEnglishVerbose({ audioWav: wav });
              }
              return await openaiTranscribeVerbose({ audioWav: wav, language });
            } catch (e: unknown) {
              lastErr = e;
              const msg = e instanceof Error ? e.message : String(e);
              // Retry on rate limit / transient server errors.
              const retryable = /\b429\b/.test(msg) || /\b5\d\d\b/.test(msg) || /fetch failed/i.test(msg);
              if (!retryable || a === attemptMax) throw e;
              const backoff = 600 * Math.pow(2, a - 1) + Math.floor(Math.random() * 250);
              console.log(`[worker] whisper-only retry a=${a}/${attemptMax} backoffMs=${backoff} err=${msg.slice(0, 120)}`);
              await sleep(backoff);
            }
          }
          throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
        };

        let nextIdx = 0;
        const runOne = async () => {
          for (;;) {
            const i = nextIdx++;
            if (i >= chunks) return;
            const from = continueFromSec + i * chunkSec;
            const to = Math.min(targetDur, continueFromSec + (i + 1) * chunkSec);
            const sec = Math.max(0, to - from);
            if (sec <= 0.1) {
              results[i] = { from, to, segs: [] };
              continue;
            }

            const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: from, toSec: to, loudnorm: true, seekMode: "fast" });
            const oai = await transcribeWithRetry(wav, 3);

            const segs = (oai.segments.length
              ? oai.segments
              : [{ startSec: 0, endSec: Math.max(0.1, sec), text: oai.text }])
              .filter((s) => s.text)
              .map((s) => ({ startSec: s.startSec + from, endSec: Math.max(s.endSec + from, s.startSec + from + 0.1), text: s.text }));

            results[i] = { from, to, segs };

            // approximate progress
            sentSec = Math.min(dur, sentSec + sec);
            if ((i + 1) % 5 === 1) console.log(`[worker] whisper-only chunk ${i + 1}/${chunks} sentSec~=${sentSec.toFixed(1)}`);
          }
        };

        await Promise.all(Array.from({ length: concurrency }).map(() => runOne()));

        for (const r of results) {
          if (!r) continue;
          const wordsChunk: Word[] = [];
          for (const s of r.segs) {
            if (!fullAccess && s.startSec >= targetDur) continue;
            if (!fullAccess) s.endSec = Math.min(s.endSec, targetDur);
            const sp = speakerForRange(speakerTurns, s.startSec, s.endSec);
            outSegs.push({ startSec: s.startSec, endSec: s.endSec, speakerRaw: sp, text: s.text });
            const pw = pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec, speaker: 0 });
            for (const w of pw) wordsChunk.push(w as unknown as Word);
          }
          if (wordsChunk.length) outPatches.push({ fromSec: r.from, toSec: r.to, words: wordsChunk, source: "whisper-full" });
        }

        diarized = speakerTurns.length > 0;
      }

      // Merge with preview outputs if any.
      const mergedSegs = [...baseSegs, ...outSegs].sort((a, b) => a.startSec - b.startSec);
      const mergedPatches = [...basePatches, ...outPatches].sort((a, b) => a.fromSec - b.fromSec);
      const keepPreviewEdits = fullAccess && (continueFromSec > 0 || hasPreviewMinutes);
      const previousEdits = (keepPreviewEdits ? meetingFull?.transcript?.editedJson ?? {} : {}) as Prisma.JsonObject;
      const editedJson = {
        ...previousEdits,
        provider,
        diarized,
        segments: mergedSegs,
        wordPatches: mergedPatches,
        ...(continueFromSec > 0 && Array.isArray(previousEdits.userSegments) && previousEdits.userSegments.length
          ? { userSegments: [...previousEdits.userSegments, ...outSegs] } : {}),
      };

      if (correcting) {
        const quality = validateTranscriptCompleteness({ durationSec: targetDur, segments: mergedSegs });
        if (!quality.ok) throw new Error(quality.reason);
        // Keep the readable version intact until recognition and any free summary both succeed.
        const briefText = briefOnly ? await generateBrief(
          mergedSegs, mergedPatches.flatMap(patch => patch.words),
        ) : null;
        if (briefOnly && !briefText) throw new Error("Empty summary");
        if (!meetingFull?.transcript) throw new Error("Missing original transcript");
        const correction = {
          id: crypto.randomUUID(),
          revision: meetingFull.transcript.revision,
          undo: false,
          snapshot: {
            status: previousStatus, meetingLanguage: recognition, asrOutputLang: "auto",
            transcript: {
              provider, diarized, durationSec: audioDurationSec,
              rawJson: { ...editedJson, durationSec: targetDur, preview: false, segmentsFine: mergedSegs, raw: null },
              editedJson,
            },
            briefRevision: briefText ? next.minutes?.revision : null,
            brief: briefText ? { briefText, sourceHash: computeMinutesSourceHash(mergedSegs) } : null,
          },
        };
        await prisma.meeting.update({
          where: {
            id: next.id, status: "NORMALIZING", pendingLanguage: recognition,
            transcript: { revision: correction.revision },
          },
          data: {
            status: previousStatus, pendingLanguage: null, pendingSpeakerCount: null,
            transcript: { update: { correction: { upsert: { create: correction, update: correction } } } },
          },
        });
        return true;
      }

      await prisma.transcript.upsert({
        where: { meetingId: next.id },
        create: {
          meetingId: next.id,
          provider,
          diarized,
          durationSec: audioDurationSec,
          rawJson: {
            provider,
            diarized,
            preview: !fullAccess,
            previewSec: !fullAccess ? targetDur : null,
            durationSec: targetDur,
            segments: mergedSegs,
            segmentsFine: mergedSegs,
            wordPatches: mergedPatches,
            raw: null,
          },
          editedJson,
        },
        update: {
          revision: { increment: 1 },
          provider,
          diarized,
          durationSec: audioDurationSec,
          rawJson: {
            provider,
            diarized,
            preview: !fullAccess,
            previewSec: !fullAccess ? targetDur : null,
            durationSec: targetDur,
            segments: mergedSegs,
            segmentsFine: mergedSegs,
            wordPatches: mergedPatches,
            raw: null,
          },
          editedJson,
        },
      });

      const elapsed = (Date.now() - t0) / 1000;
      console.log(`[worker] ${provider} done segs=${mergedSegs.length} patches=${mergedPatches.length} sentSec=${sentSec.toFixed(1)} elapsedSec=${elapsed.toFixed(1)}`);

      const quality = validateTranscriptCompleteness({ durationSec: targetDur, segments: mergedSegs });
      if (!quality.ok && (fullAccess || mergedSegs.length === 0)) {
        const error = `transcript quality gate failed: ${quality.reason}`;
        await processingFailed(next.id, error);
        console.error(`[worker] ${error}`, quality.metrics);
        return true;
      }

      if (!fullAccess || needsMinutes) await finishMeeting(next.id);
      else await prisma.meeting.update({ where: { id: next.id }, data: { status: "DONE" } });
      return true;
    }

    const buf = await fs.readFile(filePath);
    console.log(`[worker] read audio bytes=${buf.length}`);

    const { deepgramTranscribe } = await import("../lib/deepgram");
    const { normalizeDeepgram } = await import("../lib/transcriptNormalize");

    console.log(`[worker] deepgram transcribe...`);
    const dgRaw = await deepgramTranscribe(buf);
    console.log(`[worker] deepgram ok`);

    await prisma.meeting.update({ where: { id: next.id }, data: { status: "NORMALIZING" } });

    // Main-flow integrity: if Deepgram words have huge gaps that still contain speech,
    // fill them immediately (within budget) so the first pass has no big user-visible holes.
    const gapThresholdSec = Number(process.env.MAINFLOW_WORD_GAP_THRESHOLD_SEC || 8);
    const maxFillSec = Number(process.env.MAINFLOW_WHISPER_MAX_TOTAL_SEC || 15 * 60);
    let fillUsedSec = 0;

    type DGWordLike = { start: number; end: number; word?: string; punctuated_word?: string; speaker?: number; speaker_confidence?: number };
    const dgAny = dgRaw as unknown as {
      results?: { channels?: Array<{ alternatives?: Array<{ words?: unknown }> }> };
    };
    const baseWordsUnknown = dgAny?.results?.channels?.[0]?.alternatives?.[0]?.words;
    const baseWords = (Array.isArray(baseWordsUnknown) ? baseWordsUnknown : []) as DGWordLike[];
    const wordsSorted = baseWords
      .filter((w) => typeof w?.start === "number" && typeof w?.end === "number" && (w.word || w.punctuated_word))
      .slice()
      .sort((a, b) => a.start - b.start);

    const fillWords: DGWordLike[] = [];
    const fillWordPatches: Array<{ fromSec: number; toSec: number; source: string; words: DGWordLike[] }> = [];
    {
      const { detectSpeechInRange } = await import("../lib/vad");
      const { ffmpegSliceToWavBuffer } = await import("../lib/audioSlice");
      const { openaiTranscribeVerbose } = await import("../lib/openaiAudio");
      const { pseudoWordsFromText } = await import("../lib/pseudoWords");
      const { getAudioDurationSec } = await import("../lib/audioInfo");

      const lang = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined;

      const maxGapWindows = Number(process.env.MAINFLOW_WHISPER_MAX_WINDOWS || 6);
      let usedGapWindows = 0;

      const winSec = Number(process.env.MAINFLOW_MISSING_WINDOW_SEC || 20);
      const maxMissing = Number(process.env.MAINFLOW_MISSING_MAX_WINDOWS || 6);
      let usedMissing = 0;

      // 1) Fill large gaps *between* recognized words.
      if (wordsSorted.length >= 2) {
        for (let i = 1; i < wordsSorted.length; i++) {
          const prev = wordsSorted[i - 1];
          const cur = wordsSorted[i];
          const gap = Math.max(0, cur.start - prev.end);
          if (gap < gapThresholdSec) continue;
          if (usedGapWindows >= maxGapWindows) break;
          if (fillUsedSec + gap > maxFillSec) break;

          const from = prev.end;
          const to = cur.start;

          const vad = await detectSpeechInRange({ inputPath: filePath, fromSec: from, toSec: to });
          if (!vad.speech) continue;

          const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: from, toSec: to, loudnorm: true });
          const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });
          const segs = (oai.segments.length
            ? oai.segments
            : [{ startSec: 0, endSec: Math.max(0.1, to - from), text: oai.text }])
            .filter((s) => s.text)
            .map((s) => ({ startSec: s.startSec + from, endSec: Math.max(s.endSec + from, s.startSec + from + 0.1), text: s.text }));

          const patchWords: DGWordLike[] = [];
          for (const s of segs) {
            const pw = pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec, speaker: 0 });
            for (const w of pw) {
              fillWords.push(w);
              patchWords.push(w);
            }
          }
          if (patchWords.length) fillWordPatches.push({ fromSec: from, toSec: to, source: "mainflow-gap-openai", words: patchWords });

          usedGapWindows += 1;
          fillUsedSec += gap;
        }
      }

      // 2) Fill "speech but zero words" windows (Deepgram words missing entirely).
      // Important: this must NOT be blocked by usedGapWindows; it has its own cap.
      const dur = await getAudioDurationSec(filePath);
      for (let t = 0; t < dur; t += winSec) {
        if (usedMissing >= maxMissing) break;
        const from = t;
        const to = Math.min(dur, t + winSec);
        const wExists = wordsSorted.some((w) => w.end > from && w.start < to);
        if (wExists) continue;

        const gap = to - from;
        if (fillUsedSec + gap > maxFillSec) break;

        const vad = await detectSpeechInRange({ inputPath: filePath, fromSec: from, toSec: to });
        if (!vad.speech) continue;

        const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: from, toSec: to, loudnorm: true });
        const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });
        const segs = (oai.segments.length
          ? oai.segments
          : [{ startSec: 0, endSec: Math.max(0.1, to - from), text: oai.text }])
          .filter((s) => s.text)
          .map((s) => ({ startSec: s.startSec + from, endSec: Math.max(s.endSec + from, s.startSec + from + 0.1), text: s.text }));

        const patchWords: DGWordLike[] = [];
        for (const s of segs) {
          const pw = pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec, speaker: 0 });
          for (const w of pw) {
            fillWords.push(w);
            patchWords.push(w);
          }
        }
        if (patchWords.length) fillWordPatches.push({ fromSec: from, toSec: to, source: "mainflow-missing-openai", words: patchWords });

        usedMissing += 1;
        fillUsedSec += gap;
      }

      console.log(
        `[worker] mainflow fill summary gapWindows=${usedGapWindows}/${maxGapWindows} missingWindows=${usedMissing}/${maxMissing} fillWords=${fillWords.length} fillUsedSec=${fillUsedSec.toFixed(1)}/${maxFillSec}`,
      );
    }

    const mergedWords0 = [...wordsSorted, ...fillWords].sort((a, b) => a.start - b.start);

    // Iteratively eliminate large segment-gaps:
    // - If VAD says no speech → insert (silence) segment
    // - If VAD says speech → Whisper-fill words, then re-normalize
    const segGapThresholdSec = Number(process.env.MAINFLOW_SEG_GAP_THRESHOLD_SEC || 8);
    const { detectSpeechInRange } = await import("../lib/vad");
    const { ffmpegSliceToWavBuffer } = await import("../lib/audioSlice");
    const { openaiTranscribeVerbose } = await import("../lib/openaiAudio");
    const { pseudoWordsFromText } = await import("../lib/pseudoWords");

    const lang = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined;
    const maxWindows = Number(process.env.MAINFLOW_WHISPER_MAX_WINDOWS || 6);
    let usedWindows = 0;

    let mergedWords = mergedWords0;
    let normalized = normalizeDeepgram(dgRaw, { wordsOverride: mergedWords as unknown as DeepgramWord[] });

    // Persist main-flow fill as wordPatches so scan/compose can see it (and UI can overlay).
    {
      const mergePatches = (
        existing: Array<{ fromSec: number; toSec: number; words: DGWordLike[]; source?: string }>,
        patch: { fromSec: number; toSec: number; words: DGWordLike[]; source?: string },
      ) => {
        const kept = existing.filter((p) => !(p.fromSec < patch.toSec && p.toSec > patch.fromSec));
        return [...kept, patch].sort((a, b) => a.fromSec - b.fromSec);
      };

      let wf: Array<{ fromSec: number; toSec: number; words: DGWordLike[]; source?: string }> = Array.isArray(
        (normalized as unknown as { wordPatches?: unknown }).wordPatches,
      )
        ? (((normalized as unknown as { wordPatches?: unknown }).wordPatches as unknown) as Array<{
            fromSec: number;
            toSec: number;
            words: DGWordLike[];
            source?: string;
          }>)
        : [];

      for (const p of fillWordPatches) wf = mergePatches(wf, p);
      (normalized as unknown as { wordPatches?: unknown }).wordPatches = wf;
    }

    // We'll carry inserted silence segments separately and append them after the final normalization.
    const insertedSilence: Array<{ startSec: number; endSec: number; text: string; speakerRaw: string }> = [];

    const computeSegGaps = (segs: Array<{ startSec: number; endSec: number }>) => {
      const s2 = segs
        .filter((s) => Number.isFinite(s.startSec) && Number.isFinite(s.endSec))
        .slice()
        .sort((a, b) => a.startSec - b.startSec);
      const gaps: Array<{ from: number; to: number; dur: number }> = [];
      for (let i = 1; i < s2.length; i++) {
        const from = s2[i - 1].endSec;
        const to = s2[i].startSec;
        const dur = to - from;
        if (dur >= segGapThresholdSec) gaps.push({ from, to, dur });
      }
      gaps.sort((a, b) => b.dur - a.dur);
      return gaps;
    };

    for (;;) {
      const gaps = computeSegGaps(normalized.segments as unknown as Array<{ startSec: number; endSec: number }>);
      if (!gaps.length) break;
      const g = gaps[0];
      if (fillUsedSec + g.dur > maxFillSec) break;

      const vad = await detectSpeechInRange({ inputPath: filePath, fromSec: g.from, toSec: g.to });
      if (!vad.speech) {
        insertedSilence.push({ startSec: g.from, endSec: g.to, speakerRaw: "(silence)", text: "(silence)" });

        // Persist silence coverage as a wordPatch so UI/scan don't see NO_WORDS here.
        try {
          const pw = pseudoWordsFromText({ text: "(silence)", fromSec: g.from, toSec: g.to, speaker: 0 });
          if (pw.length) {
            const wf2 = (normalized as unknown as { wordPatches?: unknown }).wordPatches as
              | Array<{ fromSec: number; toSec: number; words: DGWordLike[]; source?: string }>
              | undefined;
            const existing = Array.isArray(wf2) ? wf2 : [];
            const kept = existing.filter((p) => !(p.fromSec < g.to && p.toSec > g.from));
            (normalized as unknown as { wordPatches?: unknown }).wordPatches = [
              ...kept,
              { fromSec: g.from, toSec: g.to, words: pw as unknown as DGWordLike[], source: "mainflow-silence" },
            ].sort((a, b) => a.fromSec - b.fromSec);
          }
        } catch {
          // best-effort
        }

        // Prevent endless loop on the same gap by inserting a pseudo word marker.
        mergedWords = [...mergedWords, { start: g.from, end: Math.min(g.from + 0.05, g.to), word: "(silence)", punctuated_word: "(silence)" } as unknown as DGWordLike].sort(
          (a, b) => a.start - b.start,
        );
        normalized = normalizeDeepgram(dgRaw, { wordsOverride: mergedWords as unknown as DeepgramWord[] });
        continue;
      }

      if (usedWindows >= maxWindows) break;

      const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: g.from, toSec: g.to, loudnorm: true });
      const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });
      const segs = (oai.segments.length
        ? oai.segments
        : [{ startSec: 0, endSec: Math.max(0.1, g.to - g.from), text: oai.text }])
        .filter((s) => s.text)
        .map((s) => ({ startSec: s.startSec + g.from, endSec: Math.max(s.endSec + g.from, s.startSec + g.from + 0.1), text: s.text }));

      const added: DGWordLike[] = [];
      for (const s of segs) {
        const pw = pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec, speaker: 0 });
        for (const w of pw) added.push(w);
      }

      if (added.length) {
        mergedWords = [...mergedWords, ...added].sort((a, b) => a.start - b.start);
        normalized = normalizeDeepgram(dgRaw, { wordsOverride: mergedWords as unknown as DeepgramWord[] });

        // Persist this segment-gap fill as a wordPatch.
        const wf2 = (normalized as unknown as { wordPatches?: unknown }).wordPatches as
          | Array<{ fromSec: number; toSec: number; words: DGWordLike[]; source?: string }>
          | undefined;
        const existing = Array.isArray(wf2) ? wf2 : [];
        const kept = existing.filter((p) => !(p.fromSec < g.to && p.toSec > g.from));
        (normalized as unknown as { wordPatches?: unknown }).wordPatches = [
          ...kept,
          { fromSec: g.from, toSec: g.to, words: added, source: "mainflow-seggap-openai" },
        ].sort((a, b) => a.fromSec - b.fromSec);
      }

      usedWindows += 1;
      fillUsedSec += g.dur;
    }

    // Final segments: normalized segments + silence placeholders (so UI has no large gaps)
    const segsFinal = ([
      ...(normalized.segments as unknown as Array<{ startSec: number; endSec: number; speakerRaw: string; text: string }>),
      ...insertedSilence,
    ] as Array<{ startSec: number; endSec: number; speakerRaw: string; text: string }>).sort((a, b) => a.startSec - b.startSec);

    // Keep for downstream steps
    const normalizedAny = normalized as unknown as Record<string, unknown>;
    (normalizedAny as unknown as { segments?: unknown }).segments = segsFinal;

    console.log(
      `[worker] normalize ok segs=${segsFinal.length} filledWords=${fillWords.length} fillUsedSec=${fillUsedSec.toFixed(1)} segGapFillWindows=${usedWindows} silenceSegments=${insertedSilence.length}`,
    );

    // Optional: auto-repair large word gaps by slicing audio and retranscribing small chunks.
    let repairedSegments: unknown = normalized.segments;
    let repairReport: unknown = null;
    if (process.env.DEEPGRAM_AUTO_REPAIR_GAPS === "1") {
      try {
        await prisma.meeting.update({ where: { id: next.id }, data: { status: "REPAIRING" } });
        console.log(`[worker] repairing gaps...`);
        const { repairTranscriptGapsFromAudio } = await import("../lib/transcriptRepair");
        const prevRow = await prisma.transcript.findUnique({ where: { meetingId: next.id } });
        const prevEdited =
          (prevRow?.editedJson as unknown as { repairReport?: unknown; wordPatches?: unknown } | null) || null;
        const previousReport = (prevEdited?.repairReport as unknown as RepairReport | null) || null;
        const previousWordPatches = (Array.isArray(prevEdited?.wordPatches)
          ? (prevEdited?.wordPatches as unknown as WordPatch[])
          : null) || null;

        const { segments, report, wordPatches } = await repairTranscriptGapsFromAudio({
          audioPath: filePath,
          deepgramRaw: dgRaw,
          baseSegments: normalized.segments as unknown as Array<Record<string, unknown>>,
          previousReport,
          previousWordPatches,
          thresholdSec: Number(process.env.DEEPGRAM_GAP_THRESHOLD_SEC || 10),
          maxGaps: Number(process.env.DEEPGRAM_GAP_MAX_GAPS || 6),
          maxTotalSec: Number(process.env.DEEPGRAM_GAP_MAX_TOTAL_SEC || 360),
          maxGapChunkSec: Number(process.env.DEEPGRAM_GAP_MAX_CHUNK_SEC || 90),
        });

        repairedSegments = segments;
        repairReport = report;

        // Main-flow guardrail: ensure segments have word coverage.
        // If a segment has 0 words but VAD says there is speech, fill it immediately using Whisper (within budget).
        // This prevents user-visible "缺少 words" on first pass.
        {
          type SegLike = { startSec: number; endSec: number; speakerRaw: string; text: string };
          type PatchLike = { fromSec: number; toSec: number; words: Array<{ start: number; end: number; word?: string; punctuated_word?: string }> };

          const segs = (Array.isArray(repairedSegments) ? (repairedSegments as unknown as SegLike[]) : []).filter(
            (s) => Number.isFinite(s.startSec) && Number.isFinite(s.endSec) && s.endSec > s.startSec,
          );

          const patches = Array.isArray(wordPatches) ? (wordPatches as unknown as PatchLike[]) : [];
          const patchWords = patches.flatMap((p) => (Array.isArray(p.words) ? p.words : [])).filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));

          // Use Deepgram base words + patch words as current coverage.
          const coverageWords = [...wordsSorted, ...patchWords].sort((a, b) => a.start - b.start);

          const { detectSpeechInRange } = await import("../lib/vad");
          const { ffmpegSliceToWavBuffer } = await import("../lib/audioSlice");
          const { openaiTranscribeVerbose } = await import("../lib/openaiAudio");
          const { pseudoWordsFromText } = await import("../lib/pseudoWords");

          const noWordsMinSegSec = Number(process.env.MAINFLOW_NO_WORDS_MIN_SEG_SEC || 12);
          const maxNoWordsWindows = Number(process.env.MAINFLOW_NO_WORDS_MAX_WINDOWS || 6);
          let usedNoWords = 0;

          for (const s of segs) {
            if (usedNoWords >= maxNoWordsWindows) break;
            const dur = s.endSec - s.startSec;
            if (dur < noWordsMinSegSec) continue;
            if (fillUsedSec + dur > maxFillSec) break;

            const hasAnyWord = coverageWords.some((w) => w.end > s.startSec && w.start < s.endSec);
            if (hasAnyWord) continue;

            const vad = await detectSpeechInRange({ inputPath: filePath, fromSec: s.startSec, toSec: s.endSec });
            if (!vad.speech) {
              // True silence: make it explicit and give it minimal word coverage.
              const silenceText = "(silence)";
              const pw = pseudoWordsFromText({ text: silenceText, fromSec: s.startSec, toSec: s.endSec, speaker: 0 });
              if (pw.length) {
                (wordPatches as unknown as Array<Record<string, unknown>>).push({ fromSec: s.startSec, toSec: s.endSec, words: pw, source: "silence" });
              }
              s.text = silenceText;
              s.speakerRaw = "(silence)";
              usedNoWords += 1;
              continue;
            }

            // Speech exists but no words: Whisper fill.
            const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: s.startSec, toSec: s.endSec, loudnorm: true });
            const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });
            const segs2 = (oai.segments.length
              ? oai.segments
              : [{ startSec: 0, endSec: Math.max(0.1, dur), text: oai.text }])
              .filter((x) => x.text)
              .map((x) => ({ startSec: x.startSec + s.startSec, endSec: Math.max(x.endSec + s.startSec, x.startSec + s.startSec + 0.1), text: x.text }));

            const filledText = segs2.map((x) => x.text).join(" ").trim();
            if (filledText) s.text = filledText;

            const pw = segs2.flatMap((x) => pseudoWordsFromText({ text: x.text, fromSec: x.startSec, toSec: x.endSec, speaker: 0 }));
            if (pw.length) {
              (wordPatches as unknown as Array<Record<string, unknown>>).push({ fromSec: s.startSec, toSec: s.endSec, words: pw, source: "openai" });
            }

            // Extend coverage for subsequent checks.
            for (const w of pw) coverageWords.push(w as unknown as DGWordLike);

            usedNoWords += 1;
            fillUsedSec += dur;
          }

          // Write back possibly edited silence/filled segments
          repairedSegments = segs as unknown as Array<Record<string, unknown>>;
        }

        const rr = report as unknown as { insertedSegments?: number };
        console.log(`[worker] repair done inserted=${rr?.insertedSegments ?? "?"} patches=${wordPatches.length}`);

          // Instead of trying to repair segment gaps inline (long-running), enqueue RepairTasks.
        // (This avoids worker SIGKILL mid-run and enables incremental progress.)
        const { planSegmentGapTasks } = await import("../lib/repairTaskPlanner");
        const tasks = planSegmentGapTasks({
          segments: repairedSegments as unknown as Array<{ startSec: number; endSec: number; speakerRaw: string; text: string }>,
          gapThresholdSec: Number(process.env.REPAIR_SEG_GAP_THRESHOLD_SEC || 5),
          maxTasks: Number(process.env.REPAIR_SEG_GAP_MAX_GAPS || 20),
        });
        if (tasks.length) {
          await prisma.repairTask.deleteMany({ where: { meetingId: next.id, status: { in: ["PENDING", "ERROR"] } } });
          await prisma.repairTask.createMany({
            data: tasks.map((t) => ({
              meetingId: next.id,
              kind: t.kind,
              fromSec: t.fromSec,
              toSec: t.toSec,
              priority: t.priority,
              status: "PENDING",
              attempts: 0,
              lastError: null,
              resultJson: t.meta ? (t.meta as unknown as Prisma.InputJsonValue) : undefined,
            })),
          });
          console.log(`[worker] enqueued repairTasks=${tasks.length}`);
        }

        // Attach patches produced in this step (word-gap repair).
        (normalized as unknown as Record<string, unknown>).wordPatches = wordPatches as unknown as Record<string, unknown>;

        // TODO(product): VAD scan + selective Whisper fill should happen here (within main flow)
        // before we finalize segments, to avoid user-visible large gaps on first pass.
      } catch (e: unknown) {
        // best-effort only
        const msg = e instanceof Error ? e.message : String(e);
        repairReport = { error: msg };
      }
    }

    await prisma.transcript.upsert({
      where: { meetingId: next.id },
      create: {
        meetingId: next.id,
        provider: "deepgram",
        diarized: normalized.diarized,
        durationSec: audioDurationSec,
        rawJson: {
          ...(normalized as unknown as Record<string, unknown>),
          durationSec: audioDurationSec,
          segments: repairedSegments,
          repairReport,
          wordPatches: ((normalized as unknown as { wordPatches?: unknown }).wordPatches as unknown[]) || [],
        } as unknown as Prisma.InputJsonValue,
        editedJson: {
          provider: normalized.provider,
          diarized: normalized.diarized,
          segments: repairedSegments,
          repairReport,
          wordPatches: ((normalized as unknown as { wordPatches?: unknown }).wordPatches as unknown[]) || [],
        } as unknown as Prisma.InputJsonValue,
      },
      update: {
        revision: { increment: 1 },
        provider: "deepgram",
        diarized: normalized.diarized,
        durationSec: audioDurationSec,
        rawJson: {
          ...(normalized as unknown as Record<string, unknown>),
          durationSec: audioDurationSec,
          segments: repairedSegments,
          repairReport,
          wordPatches: ((normalized as unknown as { wordPatches?: unknown }).wordPatches as unknown[]) || [],
        } as unknown as Prisma.InputJsonValue,
        editedJson: {
          provider: normalized.provider,
          diarized: normalized.diarized,
          segments: repairedSegments,
          repairReport,
          wordPatches: ((normalized as unknown as { wordPatches?: unknown }).wordPatches as unknown[]) || [],
        } as unknown as Prisma.InputJsonValue,
      },
    });

    const qualitySegments = Array.isArray(repairedSegments)
      ? (repairedSegments as Array<{ startSec: number; endSec: number; text?: string }>)
      : [];
    const quality = validateTranscriptCompleteness({ durationSec: audioDurationSec, segments: qualitySegments });
    if (!quality.ok) {
      const error = `transcript quality gate failed: ${quality.reason}`;
      await processingFailed(next.id, error);
      console.error(`[worker] ${error}`, quality.metrics);
      return true;
    }

    // Keep existing full minutes on a re-transcribe, but finish missing minutes after a recovery.
    if (needsMinutes) await finishMeeting(next.id);
    else await prisma.meeting.update({ where: { id: next.id }, data: { status: "DONE" } });
    return true;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (correcting) {
      console.error("[worker] language correction failed", next.id, msg.slice(0, 160));
      await prisma.meeting.updateMany({
        where: { id: next.id, pendingLanguage: recognition },
        data: { status: previousStatus, pendingLanguage: null, pendingSpeakerCount: null, error: "LANGUAGE_CORRECTION_FAILED" },
      });
    } else await processingFailed(next.id, msg);
    return true;
  } finally {
    if (clip) await fs.unlink(clip).catch(() => undefined);
  }
}

if (require.main === module) {
  processOnce().then(() => process.exit(0));
}


async function generatePartialMinutes(id: string) {
  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true, minutes: { select: { outputLang: true } } } });
  if (!meeting || meeting.status !== partialMinutesProcessing) return;

  const active = { id, status: partialMinutesProcessing };
  const error = meeting.error?.replace(partialMinutesFailure, "") ?? null;
  try {
    if (!getPartialTranscript(meeting)) throw new Error("Partial transcript is unavailable");
    const { composeTranscriptView } = await import("../lib/composeTranscriptView");
    const { segments } = await composeTranscriptView(id);
    if (!segments.length) throw new Error("Partial transcript is empty");
    const { generateMinutes } = await import("../lib/minutesGenerate");
    const outputLang = await resolveMinutesLanguage(meeting.minutes?.outputLang || defaultMinutesLanguage, meeting.minutesFallback, segments);
    const { minutesText } = await generateMinutes({
      title: meeting.title,
      meetingAtIso: meeting.meetingAt.toISOString(),
      attendees: attendeesDisplayString(meeting.attendees),
      location: meeting.location,
      background: meeting.meetingBackground,
      segments,
      outputLang,
    });
    const data = { outputLang, minutesText, minutesJson: { partialTranscript: true }, sourceHash: null };
    await prisma.$transaction([
      prisma.meeting.update({ where: active, data: { status: "ERROR", error } }),
      prisma.minutes.upsert({ where: { meetingId: id }, create: { meetingId: id, ...data }, update: { ...data, revision: { increment: 1 } } }),
    ]);
  } catch {
    await prisma.meeting.updateMany({ where: active, data: { status: "ERROR", error: (error || "transcript quality gate failed: partial transcript unavailable") + partialMinutesFailure } });
  }
}
