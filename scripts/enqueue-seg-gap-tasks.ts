import "../src/lib/env";

import { prisma } from "../src/lib/db";
import { planSegmentGapTasks } from "../src/lib/repairTaskPlanner";

async function main() {
  const meetingId = process.argv[2];
  if (!meetingId) {
    console.error("usage: tsx scripts/enqueue-seg-gap-tasks.ts <meetingId>");
    process.exit(1);
  }

  const tr = await prisma.transcript.findUnique({ where: { meetingId } });
  if (!tr) throw new Error("transcript not found");

  const edited = (tr.editedJson || {}) as Record<string, unknown>;
  const segments = Array.isArray(edited.segments)
    ? (edited.segments as Array<{ startSec: number; endSec: number; speakerRaw: string; text: string }>)
    : [];

  const tasks = planSegmentGapTasks({
    segments,
    gapThresholdSec: Number(process.env.REPAIR_SEG_GAP_THRESHOLD_SEC || 5),
    maxTasks: Number(process.env.REPAIR_SEG_GAP_MAX_GAPS || 50),
  });

  await prisma.repairTask.deleteMany({ where: { meetingId } });
  await prisma.repairTask.createMany({
    data: tasks.map((t) => ({
      meetingId,
      kind: t.kind,
      fromSec: t.fromSec,
      toSec: t.toSec,
      priority: t.priority,
      status: "PENDING",
      attempts: 0,
      lastError: null,
      resultJson: t.meta || null,
    })),
  });

  console.log(JSON.stringify({ ok: true, enqueued: tasks.length }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
