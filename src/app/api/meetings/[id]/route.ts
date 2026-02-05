import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true, minutes: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  return NextResponse.json({ meeting });
}
