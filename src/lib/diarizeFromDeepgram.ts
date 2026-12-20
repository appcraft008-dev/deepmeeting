import type { DeepgramResult, DeepgramWord } from "./deepgram";

export type SpeakerTurn = { fromSec: number; toSec: number; speaker: string };

function pickWords(raw: DeepgramResult): DeepgramWord[] {
  const words = raw?.results?.channels?.[0]?.alternatives?.[0]?.words;
  return Array.isArray(words) ? words : [];
}

// Build coarse speaker turns from Deepgram word-level diarization.
// This deliberately ignores transcript text and only uses speaker + timestamps.
export function speakerTurnsFromDeepgram(raw: DeepgramResult, opts?: { maxGapSec?: number }): SpeakerTurn[] {
  const maxGapSec = Number(opts?.maxGapSec ?? 1.2);
  const words = pickWords(raw)
    .filter((w) => typeof w.start === "number" && typeof w.end === "number" && Number.isFinite(w.start) && Number.isFinite(w.end))
    .slice()
    .sort((a, b) => a.start - b.start);

  if (!words.some(word => typeof word.speaker === "number")) return [];
  const out: SpeakerTurn[] = [];
  let cur: SpeakerTurn | null = null;

  for (const w of words) {
    const sp = typeof w.speaker === "number" ? `Speaker ${w.speaker + 1}` : "Speaker 1";
    if (!cur) {
      cur = { fromSec: w.start, toSec: w.end, speaker: sp };
      continue;
    }

    const gap = w.start - cur.toSec;
    if (sp !== cur.speaker || gap > maxGapSec) {
      out.push(cur);
      cur = { fromSec: w.start, toSec: w.end, speaker: sp };
      continue;
    }

    cur.toSec = Math.max(cur.toSec, w.end);
  }

  if (cur) out.push(cur);
  return out;
}

// Assign a speaker label to a [from,to] region by maximum overlap with turns.
export function speakerForRange(turns: SpeakerTurn[], fromSec: number, toSec: number): string {
  if (!turns.length) return "Speaker 1";
  const a = Math.max(0, fromSec);
  const b = Math.max(a, toSec);
  if (b <= a) return "Speaker 1";

  const scores = new Map<string, number>();
  for (const t of turns) {
    if (t.toSec <= a) continue;
    if (t.fromSec >= b) break;
    const ov = Math.min(b, t.toSec) - Math.max(a, t.fromSec);
    if (ov <= 0) continue;
    scores.set(t.speaker, (scores.get(t.speaker) || 0) + ov);
  }

  let best = "Speaker 1";
  let bestScore = -1;
  for (const [k, v] of scores.entries()) {
    if (v > bestScore) {
      bestScore = v;
      best = k;
    }
  }
  return best;
}
