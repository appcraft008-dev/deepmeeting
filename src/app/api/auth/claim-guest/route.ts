import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { meetingViewer } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest) {
  const { userId, guestId, email } = await meetingViewer(req);
  if (!userId || !email) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body: { scope?: unknown; meetingId?: unknown } | null = await req.json().catch(() => null);
  const scope = body?.scope;
  const meetingId = body?.meetingId;
  if (scope !== "all" && (scope !== "current" || typeof meetingId !== "string" || !meetingId)) {
    return NextResponse.json({ error: "invalid meeting selection" }, { status: 400 });
  }

  if (!guestId) return NextResponse.json({ error: "no guest meetings available" }, { status: 404 });

  const result = await prisma.meeting.updateMany({
    where: {
      ...(scope === "current" && typeof meetingId === "string" ? { id: meetingId } : {}),
      userId: null,
      guestId,
      OR: [{ resultEmail: null }, { resultEmail: email }],
    },
    data: { userId },
  });

  if (!result.count) return NextResponse.json({ error: "no guest meetings available" }, { status: 404 });
  return NextResponse.json({ claimed: result.count });
}
