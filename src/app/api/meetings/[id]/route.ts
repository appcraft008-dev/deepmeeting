import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { prisma } from "@/lib/db";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true, minutes: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  return NextResponse.json({ meeting });
}
