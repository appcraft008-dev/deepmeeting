import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";

export async function requireMeetingAccess(req: NextRequest, id: string) {
  const session = await auth();
  const guestId = req.cookies.get("dm_guest")?.value;
  const userId = (session?.user as unknown as { id?: string } | undefined)?.id;

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    select: { id: true, userId: true, guestId: true },
  });
  if (!meeting) return null;

  if (userId) {
    if (meeting.userId !== userId) return null;
  } else {
    if (meeting.userId) return null;
    if (!guestId || meeting.guestId !== guestId) return null;
  }

  return { session, userId, guestId, meeting };
}
