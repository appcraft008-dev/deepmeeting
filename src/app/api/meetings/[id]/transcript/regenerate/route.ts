import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access || (access.meeting.userId && access.meeting.userId !== access.userId)) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
  });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  // Async: just enqueue the job and return quickly.
  const queued = await prisma.meeting.updateMany({
    where: { id, status: "DONE", payStatus: { in: ["FREE", "PAID"] } },
    data: {
      status: "RETRANSCRIBE_REQUESTED",
      error: null,
    },
  });

  if (!queued.count) return NextResponse.json({ error: "Meeting is not ready" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
