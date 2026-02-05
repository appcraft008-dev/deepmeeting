import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const dataDir = path.join(process.cwd(), "data");
const uploadsDir = path.join(dataDir, "uploads");

async function ensureDirs() {
  await fs.mkdir(uploadsDir, { recursive: true });
}

export async function POST(req: NextRequest) {
  const form = await req.formData();

  const title = String(form.get("title") || "").trim();
  const attendees = String(form.get("attendees") || "").trim();
  const meetingAt = String(form.get("meetingAt") || "").trim();
  const file = form.get("file");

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
      status: "UPLOADED",
    },
    select: { id: true },
  });

  return NextResponse.json({ id: meeting.id });
}

export async function GET() {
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
}
