import { NextRequest, NextResponse } from "next/server";
import { parseAttendees } from "@/lib/attendees";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMeetingAccess(req, id);
  if (!access || (access.meeting.userId && access.meeting.userId !== access.userId)) return NextResponse.json({ error: "Meeting not found" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const meetingAt = typeof body?.meetingAt === "string" ? new Date(body.meetingAt) : null;
  const attendeesRaw = typeof body?.attendees === "string" ? body.attendees.trim() : "";
  const location = typeof body?.location === "string" ? body.location.trim() : "";
  const meetingBackground = typeof body?.meetingBackground === "string" ? body.meetingBackground.trim() : undefined;
  const recognitionTerms = typeof body?.recognitionTerms === "string" ? body.recognitionTerms.trim() : undefined;

  if (!title || title.length > 200 || !meetingAt || !Number.isFinite(meetingAt.getTime())) {
    return NextResponse.json({ error: "Enter a meeting title and valid date and time." }, { status: 400 });
  }
  if (attendeesRaw.length > 2000 || location.length > 250 || (meetingBackground?.length ?? 0) > 1200 || (recognitionTerms?.length ?? 0) > 500) {
    return NextResponse.json({ error: "Meeting details are too long." }, { status: 400 });
  }

  const [meeting] = await prisma.meeting.updateManyAndReturn({
    where: { id, userId: access.meeting.userId, guestId: access.meeting.guestId, resultEmail: access.meeting.resultEmail },
    data: {
      title, meetingAt, attendees: parseAttendees(attendeesRaw), attendeesRaw, location: location || null,
      ...(meetingBackground !== undefined ? { meetingBackground: meetingBackground || null } : {}),
      ...(recognitionTerms !== undefined ? { recognitionTerms: recognitionTerms || null } : {}),
    },
    select: { title: true, meetingAt: true, attendees: true, location: true, meetingBackground: true, recognitionTerms: true },
  });
  if (!meeting) return NextResponse.json({ error: "Meeting not found" }, { status: 404 });
  return NextResponse.json({ meeting });
}
