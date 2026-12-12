import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getPartialTranscript, partialMinutesRequested } from "@/lib/partialTranscript";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!await requireMeetingAccess(req, id)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: { select: { rawJson: true } } },
  });
  if (!meeting || meeting.status !== "ERROR" || !getPartialTranscript(meeting)) {
    return NextResponse.json({ error: "partial transcript is unavailable" }, { status: 409 });
  }

  const claimed = await prisma.meeting.updateMany({
    where: { id, status: "ERROR", error: meeting.error, payStatus: meeting.payStatus },
    data: { status: partialMinutesRequested },
  });
  if (!claimed.count) return NextResponse.json({ error: "meeting has changed" }, { status: 409 });
  return NextResponse.json({ ok: true }, { status: 202 });
}
