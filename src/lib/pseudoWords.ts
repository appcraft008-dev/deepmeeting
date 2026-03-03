export type WordLike = { start: number; end: number; word: string; punctuated_word?: string; speaker?: number; speaker_confidence?: number };

export function pseudoWordsFromText(opts: { text: string; fromSec: number; toSec: number; speaker?: number }): WordLike[] {
  const from = Math.max(0, opts.fromSec);
  const to = Math.max(from + 0.05, opts.toSec);
  const tokens = String(opts.text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return [];

  const dur = to - from;
  const step = Math.max(0.02, dur / tokens.length);
  const sp = typeof opts.speaker === "number" ? opts.speaker : 0;

  return tokens.map((t, i) => {
    const s = Math.min(to - 0.01, from + i * step);
    const e = Math.min(to, s + step);
    return { start: s, end: Math.max(s + 0.01, e), word: t, punctuated_word: t, speaker: sp, speaker_confidence: 0.35 };
  });
}
