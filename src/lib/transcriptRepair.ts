import type { DeepgramResult, DeepgramWord } from "./deepgram";
import { deepgramTranscribe } from "./deepgram";
import { normalizeDeepgram } from "./transcriptNormalize";
import { ffmpegSliceToWavBuffer } from "./audioSlice";
import * as openaiAudio from "./openaiAudio";

type OpenAITranscribeFn = (opts: {
  audioWav: Buffer;
  language?: string;
  model?: string;
}) => Promise<{ text: string; segments: { startSec: number; endSec: number; text: string }[] }>;

function getOpenAITranscribeVerbose(): OpenAITranscribeFn {
  const m = openaiAudio as unknown as {
    openaiTranscribeVerbose?: unknown;
    default?: { openaiTranscribeVerbose?: unknown };
  };
  const fnUnknown = (m.openaiTranscribeVerbose || m.default?.openaiTranscribeVerbose) as unknown;
  if (typeof fnUnknown !== "function") {
    throw new Error("OpenAI ASR not available (openaiTranscribeVerbose missing)");
  }
  return fnUnknown as OpenAITranscribeFn;
}

export type RepairGap = {
  fromSec: number;
  toSec: number;
  durSec: number;
};

export type RepairAttempt = {
  fromSec: number;
  toSec: number;
  ok: boolean;
  newSegments: number;
  note?: string;
};

export type WordPatch = {
  fromSec: number;
  toSec: number;
  words: DeepgramWord[];
  source?: "deepgram" | "openai";
};

export type RepairReport = {
  thresholdSec: number;
  maxGaps: number;
  maxTotalSec: number;
  maxGapChunkSec: number;
  scannedWords: number;
  foundGaps: RepairGap[];
  plannedChunks: RepairGap[];
  attempts: RepairAttempt[];
  insertedSegments: number;
  // Chunks we tried and still got nothing from BOTH engines.
  unrecoverable?: RepairGap[];
  // Diagnostics (optional)
  noWordsPlanned?: number;
  sparsePlanned?: number;
};

function pickWords(raw: DeepgramResult): DeepgramWord[] {
  const words = raw.results?.channels?.[0]?.alternatives?.[0]?.words;
  return Array.isArray(words) ? words : [];
}

function offsetWords(words: DeepgramWord[], offsetSec: number): DeepgramWord[] {
  return words.map((w) => ({
    ...w,
    start: (w.start ?? 0) + offsetSec,
    end: (w.end ?? 0) + offsetSec,
  }));
}

function pseudoWordsFromText(opts: {
  text: string;
  fromSec: number;
  toSec: number;
}): DeepgramWord[] {
  const { text, fromSec, toSec } = opts;
  const tokens = text
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) return [];

  const dur = Math.max(0.1, toSec - fromSec);
  const step = dur / tokens.length;

  return tokens.map((tok, i) => {
    const start = fromSec + i * step;
    const end = i === tokens.length - 1 ? toSec : fromSec + (i + 1) * step;
    return {
      word: tok,
      start,
      end,
      confidence: 0.01,
      punctuated_word: tok,
      speaker: 0,
      speaker_confidence: 0,
    } as DeepgramWord;
  });
}

export function findWordGaps(words: DeepgramWord[], thresholdSec: number): RepairGap[] {
  if (words.length < 2) return [];
  const gaps: RepairGap[] = [];
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1];
    const cur = words[i];
    const fromSec = prev.end;
    const toSec = cur.start;
    const durSec = Math.max(0, toSec - fromSec);
    if (durSec >= thresholdSec) gaps.push({ fromSec, toSec, durSec });
  }
  // largest first (most painful gaps first)
  gaps.sort((a, b) => b.durSec - a.durSec);
  return gaps;
}

export function splitGap(g: RepairGap, maxChunkSec: number): RepairGap[] {
  if (g.durSec <= maxChunkSec) return [g];
  const out: RepairGap[] = [];
  let t = g.fromSec;
  while (t < g.toSec - 0.001) {
    const end = Math.min(g.toSec, t + maxChunkSec);
    out.push({ fromSec: t, toSec: end, durSec: end - t });
    t = end;
  }
  return out;
}

export type SparseWordWindow = RepairGap & { wordCount: number };

export function findSparseWordWindows(opts: {
  words: DeepgramWord[];
  windowSec: number;
  minWords: number;
}): SparseWordWindow[] {
  const { words, windowSec, minWords } = opts;
  if (!words.length) return [];

  const t0 = Math.floor(words[0].start / windowSec) * windowSec;
  const t1 = Math.ceil(words[words.length - 1].end / windowSec) * windowSec;

  const out: SparseWordWindow[] = [];
  let idx = 0;

  for (let t = t0; t < t1; t += windowSec) {
    while (idx < words.length && words[idx].end < t) idx++;

    let j = idx;
    let count = 0;
    while (j < words.length && words[j].start < t + windowSec) {
      count++;
      j++;
    }

    // If a window has suspiciously low words, consider it a sparse window.
    if (count > 0 && count < minWords) {
      out.push({ fromSec: t, toSec: t + windowSec, durSec: windowSec, wordCount: count });
    }
  }

  // most sparse first
  out.sort((a, b) => a.wordCount - b.wordCount);
  return out;
}

function num(v: unknown, fallback = 0) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function offsetSegments(segs: Array<Record<string, unknown>>, offsetSec: number) {
  return segs.map((s) => ({
    ...s,
    startSec: num(s.startSec) + offsetSec,
    endSec: num(s.endSec) + offsetSec,
  }));
}

function mergeSegments(
  base: Array<Record<string, unknown>>,
  fromSec: number,
  toSec: number,
  insert: Array<Record<string, unknown>>,
) {
  const kept = base.filter((s) => !(num(s.startSec) < toSec && num(s.endSec) > fromSec));
  const merged = [...kept, ...insert];
  merged.sort((a, b) => num(a.startSec) - num(b.startSec));
  return merged;
}

export async function repairTranscriptGapsFromAudio(opts: {
  audioPath: string;
  deepgramRaw: DeepgramResult;
  baseSegments: Array<Record<string, unknown>>;
  previousReport?: RepairReport | null;
  previousWordPatches?: WordPatch[] | null;
  thresholdSec?: number;
  maxGaps?: number;
  maxTotalSec?: number;
  maxGapChunkSec?: number;
  paddingSec?: number;
}): Promise<{ segments: Array<Record<string, unknown>>; report: RepairReport; wordPatches: WordPatch[] }> {
  const {
    audioPath,
    deepgramRaw,
    baseSegments,
    previousReport,
    previousWordPatches,
    thresholdSec = 10,
    maxGaps = 6,
    maxTotalSec = 360,
    maxGapChunkSec = 90,
    paddingSec = 0.5,
  } = opts;

  const unrecoverablePrev = (previousReport?.unrecoverable || []).slice();
  const isUnrecoverable = (g: RepairGap) => {
    if (process.env.REPAIR_RETRY_UNRECOVERABLE === "1") return false;
    return unrecoverablePrev.some((u) => Math.abs(u.fromSec - g.fromSec) < 0.25 && Math.abs(u.toSec - g.toSec) < 0.25);
  };

  const words = pickWords(deepgramRaw);
  const found = findWordGaps(words, thresholdSec);

  // Extra: detect "sparse" regions (not necessarily >10s gaps) to cover heavy-accent scenarios.
  const sparseWindowSec = Number(process.env.REPAIR_SPARSE_WINDOW_SEC || 30);
  const sparseMinWords = Number(process.env.REPAIR_SPARSE_MIN_WORDS || 12);
  const sparseMaxWindows = Number(process.env.REPAIR_SPARSE_MAX_WINDOWS || 4);
  const sparse = findSparseWordWindows({ words, windowSec: sparseWindowSec, minWords: sparseMinWords })
    .slice(0, sparseMaxWindows);

  // Plan: prioritize real gaps, then sparse windows; skip known-unrecoverable.
  const prevPatches = Array.isArray(previousWordPatches) ? previousWordPatches : [];
  const isCoveredPrev = (g: RepairGap) => prevPatches.some((p) => p.fromSec < g.toSec && p.toSec > g.fromSec);

  const filteredGaps = found.filter((g) => !isUnrecoverable(g));
  // Prioritize gaps that are NOT covered by existing wordPatches.
  filteredGaps.sort((a, b) => {
    const ac = isCoveredPrev(a) ? 1 : 0;
    const bc = isCoveredPrev(b) ? 1 : 0;
    if (ac !== bc) return ac - bc;
    return b.durSec - a.durSec;
  });
  const topGaps = filteredGaps.slice(0, maxGaps);
  const planned: RepairGap[] = [];
  let total = 0;

  const pushPlanned = (g: RepairGap) => {
    for (const chunk of splitGap(g, maxGapChunkSec)) {
      if (total + chunk.durSec > maxTotalSec) break;
      planned.push(chunk);
      total += chunk.durSec;
    }
  };

  for (const g of topGaps) {
    pushPlanned(g);
    if (total >= maxTotalSec) break;
  }

  // Add sparse windows within remaining budget (dedupe overlaps).
  if (total < maxTotalSec) {
    for (const w of sparse) {
      if (planned.some((p) => p.fromSec < w.toSec && p.toSec > w.fromSec)) continue;
      if (isUnrecoverable(w)) continue;
      pushPlanned(w);
      if (total >= maxTotalSec) break;
    }
  }

  const attempts: RepairAttempt[] = [];
  const unrecoverable: RepairGap[] = [...unrecoverablePrev];
  const wordPatches: WordPatch[] = Array.isArray(previousWordPatches) ? [...previousWordPatches] : [];

  // OpenAI-first mode for best recognition (heavy accents, far-field).
  // Budget can be disabled (set huge numbers) when prioritizing recognition rate.
  const openaiPrimary = process.env.OPENAI_ASR_PRIMARY === "1";
  const openaiMaxGaps = Number(process.env.OPENAI_ASR_MAX_GAPS || 3);
  const openaiMaxTotalSec = Number(process.env.OPENAI_ASR_MAX_TOTAL_SEC || 180);
  let openaiUsedGaps = 0;
  let openaiUsedSec = 0;

  let segments = baseSegments;
  let insertedSegments = 0;

  for (const g of planned) {
    const from = Math.max(0, g.fromSec - paddingSec);
    const to = Math.max(from + 0.1, g.toSec + paddingSec);

    try {
      const wav = await ffmpegSliceToWavBuffer({ inputPath: audioPath, fromSec: from, toSec: to, loudnorm: true });

      let finalSegs: Array<Record<string, unknown>> = [];
      let attemptNote: string | undefined = undefined;
      let gotDeepgram = false;
      let gotOpenAI = false;

      const tryOpenAI = async () => {
        if (process.env.OPENAI_ASR_FALLBACK === "0") return;
        if (openaiUsedGaps >= openaiMaxGaps) return;
        if (openaiUsedSec + (to - from) > openaiMaxTotalSec) return;

        const lang = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined;
        const openaiTranscribeVerbose = getOpenAITranscribeVerbose();
        const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });

        const segs2 = (oai.segments.length
          ? oai.segments
          : [{ startSec: 0, endSec: Math.max(0.1, to - from), text: oai.text }])
          .filter((s) => s.text)
          .map((s) => ({
            startSec: s.startSec + from,
            endSec: Math.max(s.endSec + from, s.startSec + from + 0.1),
            speakerRaw: "Speaker 1",
            text: s.text,
          })) as unknown as Array<Record<string, unknown>>;

        const pseudo = (segs2 as Array<Record<string, unknown>>)
          .map((s) => ({
            text: String(s.text || ""),
            startSec: Number(s.startSec || from),
            endSec: Number(s.endSec || to),
          }))
          .flatMap((s) => pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec }));
        if (pseudo.length) wordPatches.push({ fromSec: from, toSec: to, words: pseudo, source: "openai" });

        openaiUsedGaps += 1;
        openaiUsedSec += to - from;
        gotOpenAI = true;

        if (segs2.length > 0) {
          finalSegs = segs2;
          attemptNote = "openai:primary";
        }
      };

      const tryDeepgram = async () => {
        const dg = await deepgramTranscribe(wav, "audio/wav");
        const norm = normalizeDeepgram(dg);
        const segs = offsetSegments((norm.segments || []) as Array<Record<string, unknown>>, from);

        const patchWords = offsetWords(pickWords(dg), from);
        if (patchWords.length) wordPatches.push({ fromSec: from, toSec: to, words: patchWords, source: "deepgram" });

        gotDeepgram = true;

        if (finalSegs.length === 0 && segs.length > 0) {
          finalSegs = segs;
          attemptNote = attemptNote ? `${attemptNote}+deepgram` : "deepgram";
        }
      };

      // Strategy: OpenAI primary when recognition is top priority; else Deepgram first.
      if (openaiPrimary) {
        try {
          await tryOpenAI();
        } catch {
          // ignore OpenAI errors
        }
        if (finalSegs.length === 0) {
          try {
            await tryDeepgram();
          } catch {
            // ignore Deepgram errors
          }
        }
      } else {
        try {
          await tryDeepgram();
        } catch {
          // ignore Deepgram errors
        }
        if (finalSegs.length === 0) {
          try {
            await tryOpenAI();
          } catch {
            // ignore OpenAI errors
          }
        }
        if (gotOpenAI && attemptNote === "openai:primary") attemptNote = "fallback:openai";
      }

      // If still empty, consider unrecoverable only if both engines were attempted (or OpenAI budget blocked).
      if (finalSegs.length === 0) {
        attemptNote = attemptNote || "empty";
      }

      attempts.push({ fromSec: from, toSec: to, ok: true, newSegments: finalSegs.length, note: attemptNote });

      insertedSegments += finalSegs.length;
      segments = mergeSegments(segments, from, to, finalSegs);

      // If we got nothing, remember it ONLY when both engines were tried (or OpenAI explicitly disabled).
      if (
        finalSegs.length === 0 &&
        ((process.env.OPENAI_ASR_FALLBACK === "0" && gotDeepgram) || (gotDeepgram && gotOpenAI))
      ) {
        unrecoverable.push({ fromSec: g.fromSec, toSec: g.toSec, durSec: g.durSec });
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      attempts.push({ fromSec: from, toSec: to, ok: false, newSegments: 0, note: msg.slice(0, 200) });
    }
  }

  const report: RepairReport = {
    thresholdSec,
    maxGaps,
    maxTotalSec,
    maxGapChunkSec,
    scannedWords: words.length,
    foundGaps: found,
    plannedChunks: planned,
    attempts,
    insertedSegments,
    unrecoverable,
  };

  return { segments, report, wordPatches };
}
