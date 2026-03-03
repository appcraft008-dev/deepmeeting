import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import path from "node:path";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

import { prisma } from "@/lib/db";

function guessContentType(filename: string) {
  const f = filename.toLowerCase();
  if (f.endsWith(".m4a")) return "audio/mp4";
  if (f.endsWith(".mp3")) return "audio/mpeg";
  if (f.endsWith(".wav")) return "audio/wav";
  if (f.endsWith(".aac")) return "audio/aac";
  if (f.endsWith(".ogg")) return "audio/ogg";
  return "application/octet-stream";
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    select: { audioObjectKey: true, audioFilename: true },
  });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const filePath = path.join(uploadsDir, meeting.audioObjectKey);

  const stat = await fs.stat(filePath);
  const size = stat.size;
  const contentType = guessContentType(meeting.audioFilename);

  // Support Range requests so the browser can seek/drag the progress bar.
  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/i.exec(range);
    if (!m) return NextResponse.json({ error: "invalid range" }, { status: 416 });

    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : Math.min(start + 1024 * 1024 - 1, size - 1);

    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || end >= size) {
      return NextResponse.json({ error: "range not satisfiable" }, { status: 416 });
    }

    const nodeStream = createReadStream(filePath, { start, end });
    const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;

    return new NextResponse(webStream, {
      status: 206,
      headers: {
        "Content-Type": contentType,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(end - start + 1),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meeting.audioFilename)}`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Fallback: full file.
  const nodeStream = createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;

  return new NextResponse(webStream, {
    headers: {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Content-Length": String(size),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meeting.audioFilename)}`,
      "Cache-Control": "no-store",
    },
  });
}
