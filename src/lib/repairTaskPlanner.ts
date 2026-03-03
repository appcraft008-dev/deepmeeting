import type { Segment } from "./transcriptNormalize";

export type PlannedTask = {
  kind: "SEG_GAP";
  fromSec: number;
  toSec: number;
  priority: number;
  meta?: Record<string, unknown>;
};

export function planSegmentGapTasks(opts: {
  segments: Segment[];
  gapThresholdSec?: number;
  maxTasks?: number;
}): PlannedTask[] {
  const { segments, gapThresholdSec = 5, maxTasks = 20 } = opts;
  const segs = (segments || []).slice().sort((a, b) => a.startSec - b.startSec);
  const gaps: Array<{ fromSec: number; toSec: number; durSec: number }> = [];

  for (let i = 1; i < segs.length; i++) {
    const from = segs[i - 1].endSec;
    const to = segs[i].startSec;
    const dur = to - from;
    if (dur >= gapThresholdSec) gaps.push({ fromSec: from, toSec: to, durSec: dur });
  }

  gaps.sort((a, b) => b.durSec - a.durSec);

  return gaps.slice(0, maxTasks).map((g) => ({
    kind: "SEG_GAP",
    fromSec: Math.max(0, g.fromSec),
    toSec: Math.max(g.fromSec + 0.1, g.toSec),
    priority: Math.round(Math.min(10_000, g.durSec * 100)),
    meta: { durSec: g.durSec },
  }));
}
