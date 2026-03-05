import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { prisma } from "@/lib/db";

const dataDir = path.join(process.cwd(), "data");
const uploadsDir = path.join(dataDir, "uploads");

async function ensureDirs() {
  await fs.mkdir(uploadsDir, { recursive: true });
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();

  const title = String(form.get("title") || "").trim();
  const attendees = String(form.get("attendees") || "").trim();
  const meetingAt = String(form.get("meetingAt") || "").trim();
  const file = form.get("file");
  const asrOutputLang = String(form.get("asrOutputLang") || "en").trim() || "en";

  if (!title) return NextResponse.json({ error: "title required" }, { status: 400 });
  if (!attendees) return NextResponse.json({ error: "attendees required" }, { status: 400 });
  if (!meetingAt) return NextResponse.json({ error: "meetingAt required" }, { status: 400 });
  if (!file || !(file instanceof File)) return NextResponse.json({ error: "file required" }, { status: 400 });

  await ensureDirs();

  const objectKey = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}-${file.name}`;
  const buf = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(path.join(uploadsDir, objectKey), buf);

  const meeting = await prisma.meeting.create({
    data: {
      title,
      attendees,
      meetingAt: new Date(meetingAt),
      audioObjectKey: objectKey,
      audioFilename: file.name,
      asrOutputLang,
      status: "UPLOADED",
    },
    select: { id: true },
  });

    return NextResponse.json({ id: meeting.id });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("POST /api/meetings failed", e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function GET() {
  try {
    const meetings = await prisma.meeting.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
    },
  });

    return NextResponse.json({ meetings });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("GET /api/meetings failed", e);
    return NextResponse.json({ error: msg, meetings: [] }, { status: 500 });
  }
}
