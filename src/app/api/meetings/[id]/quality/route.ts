import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { scanQuality } from "@/lib/qualityScan";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!meeting.transcript) return NextResponse.json({ error: "transcript not found" }, { status: 404 });

  // Product thresholds: focus on user-perceived gaps (>=8s).
  const segGapThresholdSec = Number(process.env.MAINFLOW_SEG_GAP_THRESHOLD_SEC || 8);

  const issues = await scanQuality({ meetingId: id, segGapThresholdSec, maxIssues: 200 });
  const segGaps = issues.filter((x) => x.kind === "SEG_GAP") as Array<{ kind: "SEG_GAP"; durSec: number }>;
  const noWords = issues.filter((x) => x.kind === "NO_WORDS");

  const largestGapSec = segGaps.length ? Math.max(...segGaps.map((g) => g.durSec)) : 0;

  return NextResponse.json({
    segGapThresholdSec,
    largestGapSec,
    segGaps: segGaps.length,
    noWords: noWords.length,
    totalIssues: issues.length,
  });
}
