import "./env";

import { ffmpegSliceToWavBuffer } from "./audioSlice";
import type { DeepgramWord } from "./deepgram";
import * as openaiAudio from "./openaiAudio";

export type Segment = { startSec: number; endSec: number; speakerRaw: string; text: string };

export type WordPatch = {
  fromSec: number;
  toSec: number;
  words: DeepgramWord[];
  source?: "openai" | "deepgram" | "unknown";
};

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
  if (typeof fnUnknown !== "function") throw new Error("OpenAI ASR not available");
  return fnUnknown as OpenAITranscribeFn;
}

function pseudoWordsFromText(opts: { text: string; fromSec: number; toSec: number }): DeepgramWord[] {
  const tokens = opts.text
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) return [];

  const dur = Math.max(0.1, opts.toSec - opts.fromSec);
  const step = dur / tokens.length;

  return tokens.map((tok, i) => {
    const start = opts.fromSec + i * step;
    const end = i === tokens.length - 1 ? opts.toSec : opts.fromSec + (i + 1) * step;
    return {
      word: tok,
      punctuated_word: tok,
      start,
      end,
      confidence: 0.01,
      speaker: 0,
      speaker_confidence: 0,
    } as DeepgramWord;
  });
}

function mergeSegments(existing: Segment[], fromSec: number, toSec: number, insert: Segment[]): Segment[] {
  const kept = existing.filter((s) => !(s.startSec < toSec && s.endSec > fromSec));
  const merged = [...kept, ...insert];
  merged.sort((a, b) => a.startSec - b.startSec);
  return merged;
}

function mergeWordPatches(existing: WordPatch[], patch: WordPatch): WordPatch[] {
  const kept = existing.filter((p) => !(p.fromSec < patch.toSec && p.toSec > patch.fromSec));
  const merged = [...kept, patch];
  merged.sort((a, b) => a.fromSec - b.fromSec);
  return merged;
}

export async function repairSegmentGapsFromAudio(opts: {
  audioPath: string;
  segments: Segment[];
  wordPatches: WordPatch[];
  gapThresholdSec?: number;
  maxGaps?: number;
  paddingSec?: number;
  language?: string;
}): Promise<{ segments: Segment[]; wordPatches: WordPatch[]; repaired: Array<{ fromSec: number; toSec: number; durSec: number; newSegments: number; newWords: number }> }> {
  const {
    audioPath,
    segments,
    wordPatches,
    gapThresholdSec = 5,
    maxGaps = 8,
    paddingSec = 0.8,
    language = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined,
  } = opts;

  const segs = (segments || []).slice().sort((a, b) => a.startSec - b.startSec);
  const gaps: Array<{ fromSec: number; toSec: number; durSec: number }> = [];
  for (let i = 1; i < segs.length; i++) {
    const from = segs[i - 1].endSec;
    const to = segs[i].startSec;
    const dur = to - from;
    if (dur >= gapThresholdSec) gaps.push({ fromSec: from, toSec: to, durSec: dur });
  }
  gaps.sort((a, b) => b.durSec - a.durSec);

  const planned = gaps.slice(0, maxGaps);
  let outSegs: Segment[] = segs;
  let outPatches: WordPatch[] = Array.isArray(wordPatches) ? [...wordPatches] : [];

  const repaired: Array<{ fromSec: number; toSec: number; durSec: number; newSegments: number; newWords: number }> = [];

  const openaiTranscribeVerbose = getOpenAITranscribeVerbose();

  for (const g of planned) {
    const from = Math.max(0, g.fromSec - paddingSec);
    const to = Math.max(from + 0.1, g.toSec + paddingSec);

    const wav = await ffmpegSliceToWavBuffer({ inputPath: audioPath, fromSec: from, toSec: to, loudnorm: true });
    const oai = await openaiTranscribeVerbose({ audioWav: wav, language });

    const segs2 = (oai.segments.length
      ? oai.segments
      : [{ startSec: 0, endSec: Math.max(0.1, to - from), text: oai.text }])
      .filter((s) => s.text)
      .map((s) => ({
        startSec: s.startSec + from,
        endSec: Math.max(s.endSec + from, s.startSec + from + 0.1),
        speakerRaw: "Speaker 1",
        text: s.text.trim(),
      }));

    const pseudo = segs2.flatMap((s) => pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec }));

    outSegs = mergeSegments(outSegs, from, to, segs2);
    outPatches = mergeWordPatches(outPatches, { fromSec: from, toSec: to, source: "openai", words: pseudo });

    repaired.push({ fromSec: from, toSec: to, durSec: g.durSec, newSegments: segs2.length, newWords: pseudo.length });
  }

  return { segments: outSegs, wordPatches: outPatches, repaired };
}
