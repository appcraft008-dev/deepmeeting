import { prisma } from "./db";
import type { Prisma } from "@/generated/prisma/client";

type Segment = { startSec: number; endSec: number; speakerRaw: string; text: string };
type WordLike = { start: number; end: number };
type WordPatch = { fromSec: number; toSec: number; words: WordLike[] };

export type QualityIssue =
  | { kind: "SEG_GAP"; fromSec: number; toSec: number; durSec: number }
  | { kind: "NO_WORDS"; fromSec: number; toSec: number; segStart: number; segEnd: number; words: number };

export async function loadComposedView(meetingId: string): Promise<{ segments: Segment[]; wordPatches: WordPatch[] }> {
  const meeting = await prisma.meeting.findUnique({ where: { id: meetingId }, include: { transcript: true, repairPatches: true } });
  if (!meeting || !meeting.transcript) throw new Error("meeting/transcript not found");

  const tr = meeting.transcript;
  const raw = tr.rawJson as unknown as { segments?: unknown; wordPatches?: unknown };
  const edited = (tr.editedJson || {}) as Record<string, unknown>;

  const userSegsUnknown = (edited.userSegments as unknown) ?? edited.segments;
  const baseSegments: Segment[] = Array.isArray(userSegsUnknown)
    ? (userSegsUnknown as Segment[])
    : Array.isArray(raw.segments)
      ? (raw.segments as Segment[])
      : [];

  const baseWordPatches: WordPatch[] = Array.isArray(raw.wordPatches)
    ? (raw.wordPatches as WordPatch[])
    : Array.isArray(edited.wordPatches)
      ? (edited.wordPatches as WordPatch[])
      : [];

  let segments = baseSegments.slice().sort((a, b) => a.startSec - b.startSec);
  let wordPatches = baseWordPatches.slice();

  // Ensure base Deepgram words participate in NO_WORDS checks.
  // (Without this, any meeting with no wordPatches will look like "NO_WORDS everywhere".)
  try {
    const raw2 = (tr.rawJson as unknown as { raw?: unknown })?.raw as {
      results?: { channels?: Array<{ alternatives?: Array<{ words?: unknown }> }> };
    } | null;
    const baseWordsUnknown = raw2?.results?.channels?.[0]?.alternatives?.[0]?.words;
    const baseWords: WordLike[] = Array.isArray(baseWordsUnknown) ? (baseWordsUnknown as WordLike[]) : [];
    if (baseWords.length) {
      const fromSec = Math.min(...baseWords.map((w) => w.start));
      const toSec = Math.max(...baseWords.map((w) => w.end));
      if (Number.isFinite(fromSec) && Number.isFinite(toSec) && toSec > fromSec) {
        wordPatches = [{ fromSec, toSec, words: baseWords }, ...wordPatches];
      }
    }
  } catch {
    // best-effort only
  }

  const patches = (meeting.repairPatches || []).slice().sort((a, b) => a.fromSec - b.fromSec);
  for (const p of patches) {
    const segs2 = Array.isArray(p.segments) ? (p.segments as Segment[]) : [];
    const words2 = Array.isArray(p.words) ? (p.words as WordLike[]) : [];

    if (segs2.length) {
      const kept = segments.filter((s) => !(s.startSec < p.toSec && s.endSec > p.fromSec));
      segments = [...kept, ...segs2].sort((a, b) => a.startSec - b.startSec);
    }

    if (words2.length) {
      const kept = wordPatches.filter((w) => !(w.fromSec < p.toSec && w.toSec > p.fromSec));
      wordPatches = [...kept, { fromSec: p.fromSec, toSec: p.toSec, words: words2 }].sort((a, b) => a.fromSec - b.fromSec);
    }
  }

  return { segments, wordPatches };
}

export async function scanQuality(opts: {
  meetingId: string;
  segGapThresholdSec?: number;
  noWordsMinWords?: number;
  noWordsMinSegDurSec?: number;
  maxIssues?: number;
}): Promise<QualityIssue[]> {
  const {
    meetingId,
    segGapThresholdSec = 5,
    noWordsMinWords = 2,
    noWordsMinSegDurSec = 1.2,
    maxIssues = 50,
  } = opts;

  const { segments, wordPatches } = await loadComposedView(meetingId);

  const issues: QualityIssue[] = [];

  // Segment gaps
  for (let i = 1; i < segments.length; i++) {
    const from = segments[i - 1].endSec;
    const to = segments[i].startSec;
    const dur = to - from;
    if (dur >= segGapThresholdSec) issues.push({ kind: "SEG_GAP", fromSec: from, toSec: to, durSec: dur });
  }

  // No-words segments: count patch words overlapping each segment
  const countWords = (a: number, b: number) => {
    let c = 0;
    for (const p of wordPatches) {
      if (!(p.fromSec < b && p.toSec > a)) continue;
      if (!Array.isArray(p.words)) continue;
      c += p.words.filter((w) => w.start < b && w.end > a).length;
    }
    return c;
  };

  for (const s of segments) {
    const dur = s.endSec - s.startSec;
    if (dur < noWordsMinSegDurSec) continue;
    const wc = countWords(s.startSec, s.endSec);
    if (wc <= noWordsMinWords) {
      issues.push({ kind: "NO_WORDS", fromSec: s.startSec, toSec: s.endSec, segStart: s.startSec, segEnd: s.endSec, words: wc });
    }
  }

  // prioritize: biggest seg gaps, then lowest word count
  const segGaps = issues.filter((x) => x.kind === "SEG_GAP") as Extract<QualityIssue, { kind: "SEG_GAP" }>[];
  const noWords = issues.filter((x) => x.kind === "NO_WORDS") as Extract<QualityIssue, { kind: "NO_WORDS" }>[];

  segGaps.sort((a, b) => b.durSec - a.durSec);
  noWords.sort((a, b) => a.words - b.words || (b.toSec - b.fromSec) - (a.toSec - a.fromSec));

  return [...segGaps, ...noWords].slice(0, maxIssues);
}

export async function enqueueQualityTasks(opts: {
  meetingId: string;
  segGapThresholdSec?: number;
  maxSegGapTasks?: number;
  maxNoWordsTasks?: number;
}): Promise<{ segGap: number; noWords: number }> {
  const { meetingId, segGapThresholdSec = 5, maxSegGapTasks = 20, maxNoWordsTasks = 30 } = opts;

  const issues = await scanQuality({ meetingId, segGapThresholdSec, maxIssues: 200 });

  const segGaps = issues.filter((x) => x.kind === "SEG_GAP").slice(0, maxSegGapTasks) as Extract<
    QualityIssue,
    { kind: "SEG_GAP" }
  >[];
  const noWords = issues.filter((x) => x.kind === "NO_WORDS").slice(0, maxNoWordsTasks) as Extract<
    QualityIssue,
    { kind: "NO_WORDS" }
  >[];

  // Clear pending/error tasks for this meeting so we don't accumulate duplicates
  await prisma.repairTask.deleteMany({ where: { meetingId, status: { in: ["PENDING", "ERROR"] } } });

  const MAX_TASK_SEC = Number(process.env.REPAIR_TASK_MAX_SEC || 25);
  const splitRange = (fromSec: number, toSec: number) => {
    const out: Array<{ fromSec: number; toSec: number }> = [];
    let cur = fromSec;
    while (cur < toSec - 0.05) {
      const next = Math.min(toSec, cur + MAX_TASK_SEC);
      out.push({ fromSec: cur, toSec: next });
      cur = next;
    }
    return out;
  };

  const data: Prisma.RepairTaskCreateManyInput[] = [
    ...segGaps.flatMap((g) =>
      splitRange(g.fromSec, g.toSec).map((r) => ({
        meetingId,
        kind: "SEG_GAP",
        fromSec: r.fromSec,
        toSec: r.toSec,
        priority: Math.round(Math.min(100_000, (r.toSec - r.fromSec) * 1000)),
        status: "PENDING",
        attempts: 0,
        lastError: null,
        resultJson: { durSec: r.toSec - r.fromSec } as unknown as Prisma.InputJsonValue,
      })),
    ),
    ...noWords.flatMap((g) =>
      splitRange(g.fromSec, g.toSec).map((r) => ({
        meetingId,
        kind: "NO_WORDS",
        fromSec: r.fromSec,
        toSec: r.toSec,
        priority: 50_000 + Math.round(Math.min(49_000, (r.toSec - r.fromSec) * 1000)),
        status: "PENDING",
        attempts: 0,
        lastError: null,
        resultJson: { words: g.words } as unknown as Prisma.InputJsonValue,
      })),
    ),
  ];

  if (data.length) await prisma.repairTask.createMany({ data });

  return { segGap: segGaps.length, noWords: noWords.length };
}
