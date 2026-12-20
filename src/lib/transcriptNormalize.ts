import type { DeepgramResult, DeepgramUtterance, DeepgramWord } from "./deepgram";

export type Segment = {
  startSec: number;
  endSec: number;
  speakerRaw: string;
  text: string;
  language?: string;
};

export type TranscriptDoc = {
  provider: "deepgram";
  diarized: boolean;
  // What UI consumes by default
  segments: Segment[];
  // Optional additional segment sets
  segmentsCoarse?: Segment[];
  segmentsFine?: Segment[];
  raw: unknown;
};

function pickUtterances(raw: DeepgramResult): DeepgramUtterance[] {
  // Deepgram returns utterances nested under `results.utterances` (not top-level).
  const top = (raw as unknown as { utterances?: unknown }).utterances;
  if (Array.isArray(top)) return top as DeepgramUtterance[];

  const inResults = (raw as unknown as { results?: { utterances?: unknown } }).results?.utterances;
  if (Array.isArray(inResults)) return inResults as DeepgramUtterance[];

  return [];
}

function pickWords(raw: DeepgramResult): DeepgramWord[] {
  const words = raw.results?.channels?.[0]?.alternatives?.[0]?.words;
  return Array.isArray(words) ? words : [];
}

function cleanText(s: string) {
  return s
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+(。|，|、|！|？|：|；)/g, "$1")
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildCoarseSegments(raw: DeepgramResult): Segment[] {
  const utterances = pickUtterances(raw);
  return utterances
    .filter((u) => u && typeof u.start === "number" && typeof u.end === "number" && u.transcript)
    .map((u) => ({
      startSec: u.start,
      endSec: u.end,
      speakerRaw: `Speaker ${typeof u.speaker === "number" ? u.speaker + 1 : 1}`,
      text: u.transcript,
      language: u.language,
    }));
}

type WordSegOpts = {
  maxDurSec: number;
  maxWords: number;
  gapSplitSec: number;
};

function pickSpeakerMajority(ws: DeepgramWord[]) {
  const scores = new Map<number, number>();
  for (const w of ws) {
    const sp = typeof w.speaker === "number" ? w.speaker : 0;
    const weight = typeof w.speaker_confidence === "number" ? Math.max(0.15, w.speaker_confidence) : 0.35;
    scores.set(sp, (scores.get(sp) || 0) + weight);
  }
  let best = 0;
  let bestScore = -1;
  for (const [sp, sc] of scores) {
    if (sc > bestScore) {
      bestScore = sc;
      best = sp;
    }
  }
  return best;
}

function buildWordSegments(words: DeepgramWord[], opts: WordSegOpts): Segment[] {
  if (!words.length) return [];

  // IMPORTANT:
  // For single-mic / heavy-accent scenarios, word-level speaker labels can jitter.
  // We DO NOT split on speaker change. We split by time/gap/punctuation,
  // then assign speaker by weighted majority vote within each segment.

  const endPunct = /[.?!。！？]/;
  const minWordsBeforePunctSplit = 18;

  const out: Segment[] = [];

  let curStart = words[0].start;
  let curEnd = words[0].end;
  let buf: DeepgramWord[] = [];

  function flush() {
    if (!buf.length) return;
    const text = cleanText(
      buf
        .map((w) => String((w.punctuated_word || w.word || "").trim()))
        .filter(Boolean)
        .join(" "),
    );
    if (!text) {
      buf = [];
      return;
    }

    const sp = pickSpeakerMajority(buf);

    out.push({
      startSec: curStart,
      endSec: curEnd,
      speakerRaw: `Speaker ${sp + 1}`,
      text,
    });
    buf = [];
  }

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const token = (w.punctuated_word || w.word || "").trim();
    if (!token) continue;

    const prev = i > 0 ? words[i - 1] : null;
    const gap = prev ? Math.max(0, w.start - prev.end) : 0;

    const durIfAdd = Math.max(curEnd, w.end) - curStart;
    const punctSplit =
      buf.length >= minWordsBeforePunctSplit &&
      endPunct.test(String(buf[buf.length - 1]?.punctuated_word || buf[buf.length - 1]?.word || ""));

    const shouldSplit = gap >= opts.gapSplitSec || durIfAdd >= opts.maxDurSec || buf.length >= opts.maxWords || punctSplit;

    if (buf.length === 0) {
      curStart = w.start;
      curEnd = w.end;
      buf.push(w);
      continue;
    }

    if (shouldSplit) {
      flush();
      curStart = w.start;
      curEnd = w.end;
      buf.push(w);
      continue;
    }

    curEnd = w.end;
    buf.push(w);
  }

  flush();
  return out;
}

function computeMixedIntervalsFromWords(words: DeepgramWord[]) {
  // Score 10s windows by *reliable* speaker mixing.
  // Avoid marking as mixed when it's essentially one speaker but the diarization jittered.
  const win = 10;
  const minWords = 25;
  const starts: number[] = [];
  const scores: number[] = [];

  if (!words.length) return [] as Array<[number, number]>;

  const t0 = Math.floor(words[0].start / win) * win;
  const t1 = Math.ceil(words[words.length - 1].end / win) * win;

  let wIdx = 0;
  let beginningMixed = false;

  for (let t = t0; t < t1; t += win) {
    // Move index to window start
    while (wIdx < words.length && words[wIdx].end < t) wIdx++;

    let idx = wIdx;
    let wordCount = 0;
    let switches = 0;
    const speakerScores = new Map<number, number>();
    let prevSp: number | undefined;

    const minSpeakerConfForSwitch = 0.55;

    while (idx < words.length && words[idx].start < t + win) {
      const w = words[idx];
      const sp = w.speaker;
      const conf = typeof w.speaker_confidence === "number" ? w.speaker_confidence : 0.35;

      if (typeof sp === "number") {
        // Weighted counts to reduce impact of jittery low-confidence labels.
        speakerScores.set(sp, (speakerScores.get(sp) || 0) + Math.max(0.15, conf));

        // Only count a "switch" if the speaker label is reasonably confident.
        if (conf >= minSpeakerConfForSwitch) {
          if (typeof prevSp === "number" && sp !== prevSp) switches++;
          prevSp = sp;
        }
      }

      wordCount++;
      idx++;
    }

    if (wordCount < minWords) continue;

    const unique = speakerScores.size;
    if (unique < 2) continue;

    const scoreSum = Array.from(speakerScores.values()).reduce((a, b) => a + b, 0);
    const maxScore = Math.max(...Array.from(speakerScores.values()));
    const dominantRatio = maxScore / Math.max(1e-9, scoreSum);

    // If one speaker dominates, treat as non-mixed even if switches are high.
    if (dominantRatio >= 0.86) continue;

    const isBeginning = t < 120;
    if (isBeginning && dominantRatio < 0.9 && unique >= 2) beginningMixed = true;

    // Require some switching signal as well.
    // But for the very beginning of a meeting, allow a looser rule because greetings/overlaps are common.
    if (!isBeginning && switches < 3) continue;
    if (isBeginning && switches < 1 && dominantRatio >= 0.9) continue;

    // Score: emphasize rapid alternation.
    const baseScore = switches * 3 + unique * 2;
    const score = isBeginning ? baseScore + 6 : baseScore;
    starts.push(t);
    scores.push(score);
  }

  if (!scores.length) return [] as Array<[number, number]>;

  const sorted = [...scores].sort((a, b) => a - b);
  const p85 = sorted[Math.floor(sorted.length * 0.85)] ?? 0;
  // More conservative: only the noisiest windows.
  const threshold = Math.max(18, p85);

  const intervals: Array<[number, number]> = [];
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] >= threshold) intervals.push([starts[i], starts[i] + win]);
  }

  // merge adjacent
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const it of intervals) {
    const last = merged[merged.length - 1];
    if (!last) merged.push(it);
    else if (it[0] <= last[1] + 0.01) last[1] = Math.max(last[1], it[1]);
    else merged.push(it);
  }

  // Force the first ~2 minutes into "mixed" when we detect early mixing.
  if (beginningMixed) {
    const begin: [number, number] = [t0, Math.min(t0 + 120, t1)];
    if (!merged.length) merged.push(begin);
    else if (begin[0] <= merged[0][1] + 0.01 && begin[1] >= merged[0][0] - 0.01) {
      merged[0][0] = Math.min(merged[0][0], begin[0]);
      merged[0][1] = Math.max(merged[0][1], begin[1]);
    } else {
      merged.unshift(begin);
    }
  }

  return merged;
}

function overlapsAny(start: number, end: number, intervals: Array<[number, number]>) {
  for (const [s, e] of intervals) {
    if (end > s && start < e) return true;
  }
  return false;
}

function mergeReadable(segments: Segment[]) {
  // Merge consecutive segments of the same speaker to reduce fragmentation.
  // Only stop merging when another speaker appears, or when size limits are reached.
  const merged: Segment[] = [];
  // More aggressive merge for readability: keep merging same-speaker stretches until another speaker appears.
  // We still keep soft limits to avoid one gigantic paragraph.
  const mergeGap = 6.0;
  const maxDur = 12 * 60.0; // 12 minutes
  const maxChars = 12_000;

  for (const s of segments) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.speakerRaw === s.speakerRaw &&
      s.startSec - last.endSec <= mergeGap &&
      (last.endSec - last.startSec) + (s.endSec - s.startSec) <= maxDur &&
      (last.text.length + s.text.length) <= maxChars
    ) {
      last.endSec = Math.max(last.endSec, s.endSec);
      last.text = cleanText(`${last.text} ${s.text}`);
    } else {
      merged.push({ ...s });
    }
  }

  // Second pass: aggressively attach very short fragments to adjacent same-speaker segments.
  const out: Segment[] = [];
  for (const s of merged) {
    const last = out[out.length - 1];
    const isTiny = (s.text || "").trim().length < 28 || (s.endSec - s.startSec) < 1.1;
    if (last && isTiny && last.speakerRaw === s.speakerRaw && s.startSec - last.endSec <= 1.0) {
      last.endSec = Math.max(last.endSec, s.endSec);
      last.text = cleanText(`${last.text} ${s.text}`);
    } else {
      out.push({ ...s });
    }
  }

  return out;
}

function buildSmartSegmentsFromWords(words: DeepgramWord[], mixed: Array<[number, number]>) {
  // Build short segments first (this gives us full coverage of all recognized speech).
  // Then, only merge them into longer "readable" chunks in non-mixed intervals.
  // NOTE: We DO NOT insert (silence) here, because "gap" could be untranscribed speech.
  // Silence insertion happens in worker main-flow after VAD classification.
  const detailed = buildWordSegments(words, { maxDurSec: 2.6, maxWords: 36, gapSplitSec: 0.8 });

  if (!mixed.length) {
    return { smart: mergeReadable(detailed), detailed };
  }

  const isMixedSeg = (s: Segment) => overlapsAny(s.startSec, s.endSec, mixed);

  const smart: Segment[] = [];
  // Merge rules for non-mixed areas (keep it readable but not infinite).
  const mergeGap = 1.2;
  const maxDur = 12 * 60.0; // 12 minutes
  const maxChars = 12_000;

  for (const s of detailed) {
    const last = smart[smart.length - 1];

    // Never merge across mixed intervals.
    if (isMixedSeg(s) || (last && isMixedSeg(last))) {
      smart.push({ ...s });
      continue;
    }

    if (
      last &&
      last.speakerRaw === s.speakerRaw &&
      s.startSec - last.endSec <= mergeGap &&
      (last.endSec - last.startSec) + (s.endSec - s.startSec) <= maxDur &&
      (last.text.length + s.text.length) <= maxChars
    ) {
      last.endSec = Math.max(last.endSec, s.endSec);
      last.text = cleanText(`${last.text} ${s.text}`);
      continue;
    }

    smart.push({ ...s });
  }

  return { smart, detailed };
}

export function normalizeDeepgram(raw: DeepgramResult, opts?: { wordsOverride?: DeepgramWord[] }): TranscriptDoc {
  const coarse = buildCoarseSegments(raw);
  const words = Array.isArray(opts?.wordsOverride) ? opts!.wordsOverride! : pickWords(raw);
  const mixed = computeMixedIntervalsFromWords(words);

  const { smart, detailed } = buildSmartSegmentsFromWords(words, mixed);

  // Default UI uses smart segments.
  // Keep coarse (utterances) for reference, and detailed for precise splitting/editing.
  return {
    provider: "deepgram",
    diarized: pickWords(raw).some(word => typeof word.speaker === "number"),
    segments: smart,
    segmentsCoarse: coarse,
    segmentsFine: detailed,
    raw,
  };
}
