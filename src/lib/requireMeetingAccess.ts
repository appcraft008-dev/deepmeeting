import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { meetingCookieName, normalizeMeetingEmail, validMeetingToken } from "@/lib/meetingLink";

export async function meetingViewer(req: NextRequest) {
  const session = await auth();
  const guestId = req.cookies.get("dm_guest")?.value;
  const user = session?.user as { id?: string; email?: string | null; emailVerified?: boolean } | undefined;
  const email = user?.emailVerified ? normalizeMeetingEmail(user.email) : null;
  return { session, userId: user?.id, guestId, email };
}

export async function requireMeetingAccess(req: NextRequest, id: string) {
  const viewer = await meetingViewer(req);
  const meeting = await prisma.meeting.findUnique({
    where: { id },
    select: { id: true, userId: true, guestId: true, resultEmail: true },
  });
  if (!meeting) return null;

  const owns = viewer.userId && meeting.userId === viewer.userId;
  const guestOwns = !meeting.userId && viewer.guestId && meeting.guestId === viewer.guestId;
  const recipient = viewer.email && meeting.resultEmail === viewer.email;
  const link = meeting.resultEmail && validMeetingToken(req.cookies.get(meetingCookieName(id))?.value, id, meeting.resultEmail);
  return owns || guestOwns || recipient || link ? { ...viewer, meeting } : null;
}
