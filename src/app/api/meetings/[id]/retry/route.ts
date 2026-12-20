import { meetingAudioExpiresAt, meetingPaymentsEnabled } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (!meetingPaymentsEnabled() && meeting.status === "PREVIEW_DONE" && meeting.payStatus === "UNPAID") {
    if ((meetingAudioExpiresAt({ ...meeting, payStatus: "FREE" })?.getTime() ?? 0) <= Date.now()) {
      return NextResponse.json({ error: "upload the recording again" }, { status: 409 });
    }
    const upgraded = await prisma.meeting.updateMany({
      where: {
        id, status: "PREVIEW_DONE", payStatus: "UNPAID",
        OR: [{ resultEmail: { not: null } }, { userId: { not: null } }, { previewExpiresAt: { gt: new Date() } }],
      },
      data: { payStatus: "FREE", error: null },
    });
    if (!upgraded.count) return NextResponse.json({ error: "preview is no longer available" }, { status: 409 });
    return NextResponse.json({ ok: true });
  }

  if (meeting.status !== "ERROR") {
    return NextResponse.json({ error: `can only retry ERROR, current=${meeting.status}` }, { status: 409 });
  }

  await prisma.meeting.updateMany({
    where: { id, status: "ERROR" },
    data: {
      status: meeting.error?.startsWith("minutes generation failed:") ? "MINUTES_QUEUED" : "UPLOADED",
      error: null,
    },
  });

  return NextResponse.json({ ok: true });
}
