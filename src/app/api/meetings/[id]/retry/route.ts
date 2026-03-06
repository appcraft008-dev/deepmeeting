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

  if (meeting.status !== "ERROR") {
    return NextResponse.json({ error: `can only retry ERROR, current=${meeting.status}` }, { status: 409 });
  }

  await prisma.meeting.update({
    where: { id },
    data: {
      status: "UPLOADED",
      error: null,
    },
  });

  return NextResponse.json({ ok: true });
}
