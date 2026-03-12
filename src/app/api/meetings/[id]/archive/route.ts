import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMeetingAccess(req, id);
  if (!access) return new NextResponse("Not found", { status: 404 });

  await prisma.meeting.update({
    where: { id: access.meeting.id },
    data: { archivedAt: new Date() },
  });

  return NextResponse.json({ ok: true });
}
