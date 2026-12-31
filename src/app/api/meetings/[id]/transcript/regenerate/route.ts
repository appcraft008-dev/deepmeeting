import { resolveCorrection } from "@/lib/transcriptCorrection";
import { isMeetingLanguage } from "@/lib/minutesModes";
import { meetingAudioExpiresAt } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access || (access.meeting.userId
    ? access.meeting.userId !== access.userId
    : !access.guestId || access.guestId !== access.meeting.guestId)) return NextResponse.json({ error: "not found" }, { status: 404 });

  const body = await req.json().catch(() => null);
  if (body?.action !== undefined) {
    if (!["apply", "discard", "undo"].includes(body.action) ||
        typeof body.id !== "string" || !Number.isSafeInteger(body.revision)) {
      return NextResponse.json({ error: "Invalid correction" }, { status: 400 });
    }
    const { userId, guestId } = access.meeting;
    const ok = await resolveCorrection(id, { userId, guestId }, body.id, body.revision, body.action);
    return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "Stale correction" }, { status: 409 });
  }
  const meeting = await prisma.meeting.findUnique({
    where: { id },
  });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (meeting.status !== "DONE" && meeting.status !== "BRIEF_READY") {
    return NextResponse.json({ error: "Meeting is not ready" }, { status: 409 });
  }
  if (!isMeetingLanguage(body?.language) || !Number.isSafeInteger(body.revision)) {
    return NextResponse.json({ error: "Invalid transcription request" }, { status: 400 });
  }
  const count = body.speakerCount;
  if (count !== undefined && (process.env.ASR_MODE?.toLowerCase() !== "assemblyai" ||
      !Number.isInteger(count) || count < 2 || count > 10)) {
    return NextResponse.json({ error: "Invalid speaker count" }, { status: 400 });
  }
  const expiry = meetingAudioExpiresAt(meeting);
  if (!expiry || expiry.getTime() <= Date.now()) {
    return NextResponse.json({ error: "Recording expired" }, { status: 410 });
  }
  const queued = await prisma.meeting.updateMany({
    where: {
      id, userId: access.meeting.userId, guestId: access.meeting.guestId, status: { in: ["DONE", "BRIEF_READY"] },
      OR: [{ trialState: null }, { trialState: { notIn: ["PRO_PENDING","PRO_RETRY"] } }],
      payStatus: { in: ["FREE", "PAID"] }, transcript: {
        revision: body.revision, NOT: { correction: { revision: body.revision, undo: false } },
      },
      repairTasks: { none: { status: { in: ["PENDING", "RUNNING"] } } },
    },
    data: {
      status: "RETRANSCRIBE_REQUESTED",
      pendingLanguage: body.language,
      pendingSpeakerCount: count ?? null,
      error: null,
    },
  });

  if (!queued.count) return NextResponse.json({ error: "Meeting is not ready" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
