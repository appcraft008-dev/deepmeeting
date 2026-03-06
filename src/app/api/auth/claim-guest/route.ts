import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { auth } from "@/auth";
import { prisma } from "@/lib/db";

// When a guest signs in, claim their existing guest meetings into the user account.
// This is a best-effort UX helper so meetings don't "disappear" after login.
export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = (session?.user as unknown as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const guestId = req.cookies.get("dm_guest")?.value;
  if (!guestId) return NextResponse.json({ ok: true, claimed: 0 });

  const res = await prisma.meeting.updateMany({
    where: {
      userId: null,
      guestId,
    },
    data: { userId },
  });

  return NextResponse.json({ ok: true, claimed: res.count });
}
