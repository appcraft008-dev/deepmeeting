import { prisma } from "./db";

type Segment = { startSec: number; endSec: number; speakerRaw: string; text: string };

function countWordsOrHan(text: string) {
  const t = String(text || "").trim();
  if (!t) return 0;

  // For Chinese/Japanese text, there may be no spaces.
  // In that case we count Han characters as "units".
  const han = t.match(/\p{Script=Han}/gu)?.length || 0;
  if (han > 0) return han;

  return t.split(/\s+/).filter(Boolean).length;
}

function autoMergeSameSpeaker(segs: Segment[], opts?: { maxWords?: number; maxSec?: number; maxGapSec?: number }): Segment[] {
  const maxWords = opts?.maxWords ?? 300;
  // Hard cap by time to avoid "wall of text".
  const maxSec = opts?.maxSec ?? 150; // 2.5 minutes
  const maxGapSec = opts?.maxGapSec ?? 1.5;

  const out: Segment[] = [];
  const sorted = segs.slice().sort((a, b) => a.startSec - b.startSec);

  for (const s of sorted) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ ...s });
      continue;
    }

    const sameSpeaker = prev.speakerRaw && s.speakerRaw && prev.speakerRaw === s.speakerRaw;
    const gap = Math.max(0, s.startSec - prev.endSec);

    if (!sameSpeaker || gap > maxGapSec) {
      out.push({ ...s });
      continue;
    }

    const mergedText = `${prev.text}`.trim() ? `${prev.text.trim()} ${s.text.trim()}`.trim() : s.text.trim();
    const mergedSec = Math.max(prev.endSec, s.endSec) - prev.startSec;
    const mergedWords = countWordsOrHan(mergedText);

    if (mergedSec > maxSec || mergedWords > maxWords) {
      out.push({ ...s });
      continue;
    }

    // merge
    prev.endSec = Math.max(prev.endSec, s.endSec);
    prev.text = mergedText;
  }

  return out;
}


type WordLike = { start: number; end: number; word?: string; punctuated_word?: string };

type WordPatch = { fromSec: number; toSec: number; source?: string; words: WordLike[] };

function mergeSegments(base: Segment[], fromSec: number, toSec: number, insert: Segment[]): Segment[] {
  const kept = base.filter((s) => !(s.startSec < toSec && s.endSec > fromSec));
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

export async function composeTranscriptView(meetingId: string): Promise<{ segments: Segment[]; wordPatches: WordPatch[] }> {
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    include: { transcript: true, repairPatches: true },
  });
  if (!meeting || !meeting.transcript) throw new Error("meeting/transcript not found");

  const tr = meeting.transcript;
  const raw = tr.rawJson as unknown as { segments?: unknown; wordPatches?: unknown };
  const edited = (tr.editedJson || {}) as Record<string, unknown>;

  // IMPORTANT: userSegments must be authoritative and must NOT be overwritten by auto RepairPatches.
  // We use raw/edited segments as the base for auto overlays, then apply userSegments at the end.
  const userSegments: Segment[] = Array.isArray(edited.userSegments)
    ? (edited.userSegments as Segment[])
    : [];

  const baseSegments: Segment[] = Array.isArray(edited.segments)
    ? (edited.segments as Segment[])
    : Array.isArray(raw.segments)
      ? (raw.segments as Segment[])
      : [];

  const baseWordPatches: WordPatch[] = Array.isArray(raw.wordPatches)
    ? (raw.wordPatches as WordPatch[])
    : Array.isArray(edited.wordPatches)
      ? (edited.wordPatches as WordPatch[])
      : [];

  let segments = baseSegments;
  let wordPatches = baseWordPatches;

  // Apply RepairPatches (openai/deepgram) as overlays.
  const patches = (meeting.repairPatches || []).slice().sort((a, b) => a.fromSec - b.fromSec);
  for (const p of patches) {
    const segs2 = Array.isArray(p.segments) ? (p.segments as Segment[]) : [];
    const words2 = Array.isArray(p.words) ? (p.words as WordLike[]) : [];

    // Important: do NOT trust stored fromSec/toSec blindly.
    // Patches may be planned with padding and can overlap; using planned windows can delete valid segments.
    // Instead, derive the *actual* covered window from produced segments/words.
    const segFrom = segs2.length ? Math.min(...segs2.map((s) => s.startSec)) : Number.POSITIVE_INFINITY;
    const segTo = segs2.length ? Math.max(...segs2.map((s) => s.endSec)) : Number.NEGATIVE_INFINITY;
    const wFrom = words2.length ? Math.min(...words2.map((w) => w.start)) : Number.POSITIVE_INFINITY;
    const wTo = words2.length ? Math.max(...words2.map((w) => w.end)) : Number.NEGATIVE_INFINITY;

    const fromSec = Math.min(segFrom, wFrom);
    const toSec = Math.max(segTo, wTo);

    if (!Number.isFinite(fromSec) || !Number.isFinite(toSec) || toSec <= fromSec) continue;

    if (segs2.length) segments = mergeSegments(segments, fromSec, toSec, segs2);
    if (words2.length) wordPatches = mergeWordPatches(wordPatches, { fromSec, toSec, source: p.engine, words: words2 });
  }

  // Auto merge adjacent segments for the same speaker (product default).
  // But if userSegments exist, manual edits win and we do not auto-merge.
  if (!userSegments.length) {
    segments = autoMergeSameSpeaker(segments, { maxWords: 300, maxSec: 150, maxGapSec: 1.5 });
  }

  // Apply userSegments last so manual edits win.
  if (userSegments.length) {
    segments = userSegments.slice().sort((a, b) => a.startSec - b.startSec);
  }

  return { segments, wordPatches };
}
