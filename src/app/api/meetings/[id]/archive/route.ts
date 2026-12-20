import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMeetingAccess(req, id);
  if (!access || (access.meeting.userId ? access.userId !== access.meeting.userId :
      !access.guestId || access.guestId !== access.meeting.guestId)) return new NextResponse("Not found", { status: 404 });

  const where = { id, userId: access.meeting.userId, guestId: access.meeting.guestId };
  const now = new Date();
  await prisma.$transaction([
    prisma.meeting.update({ where, data: { archivedAt: now } }),
    prisma.meetingShare.updateMany({ where: { meetingId: id, revokedAt: null }, data: { revokedAt: now } }),
  ]);
  return NextResponse.json({ ok: true });
}
