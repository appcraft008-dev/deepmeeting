import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { enqueueQualityTasks } from "@/lib/qualityScan";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access || (access.meeting.userId && access.meeting.userId !== access.userId)) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (meeting.pendingLanguage) return NextResponse.json({ error: "Transcription in progress" }, { status: 409 });
  if (!meeting.transcript) return NextResponse.json({ error: "transcript not found" }, { status: 404 });

  // Product thresholds: focus on user-perceived gaps (>=8s).
  const segGapThresholdSec = Number(process.env.MAINFLOW_SEG_GAP_THRESHOLD_SEC || 8);

  const res = await enqueueQualityTasks({ meetingId: id, segGapThresholdSec, maxSegGapTasks: 20, maxNoWordsTasks: 30 });

  // Nudge worker: set meeting to RETRANSCRIBE_REQUESTED if it's stuck in a terminal state without a worker loop.
  // (Worker prioritizes repairTask queue anyway.)
  return NextResponse.json({ ok: true, enqueued: res });
}
