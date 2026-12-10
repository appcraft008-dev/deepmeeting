import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { meetingViewer } from "@/lib/requireMeetingAccess";

// When a guest signs in, claim their existing guest meetings into the user account.
// This is a best-effort UX helper so meetings don't "disappear" after login.
export async function POST(req: NextRequest) {
  const { userId, guestId, email } = await meetingViewer(req);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  if (!guestId) return NextResponse.json({ ok: true, claimed: 0 });

  const res = await prisma.meeting.updateMany({
    where: {
      userId: null,
      guestId,
      OR: [{ resultEmail: null }, ...(email ? [{ resultEmail: email }] : [])],
    },
    data: { userId },
  });

  return NextResponse.json({ ok: true, claimed: res.count });
}
