import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import path from "node:path";
import fs from "node:fs/promises";
import { prisma } from "@/lib/db";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    select: { audioObjectKey: true, audioFilename: true },
  });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const filePath = path.join(uploadsDir, meeting.audioObjectKey);

  const data = await fs.readFile(filePath);
  // We keep it simple; browser can usually sniff.
  return new NextResponse(data, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meeting.audioFilename)}`,
      "Cache-Control": "no-store",
    },
  });
}
