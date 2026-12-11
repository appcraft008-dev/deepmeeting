import { hasFullResults, meetingAudioExpiresAt } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import path from "node:path";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import { once } from "node:events";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

function guessContentType(filename: string) {
  const f = filename.toLowerCase();
  if (f.endsWith(".m4a")) return "audio/mp4";
  if (f.endsWith(".mp3")) return "audio/mpeg";
  if (f.endsWith(".wav")) return "audio/wav";
  if (f.endsWith(".webm")) return "audio/webm";
  if (f.endsWith(".aac")) return "audio/aac";
  if (f.endsWith(".ogg")) return "audio/ogg";
  return "application/octet-stream";
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    select: { audioObjectKey: true, audioFilename: true, payStatus: true, createdAt: true, paidAt: true, status: true, previewExpiresAt: true, resultEmail: true, userId: true },
  });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  // Audio retention policy:
  // - PREVIEW_EXPIRED / PREVIEW_LIMIT: audio is not playable (even if paid happened accidentally).
  // - Paid: allow within 7 days; after that, audio expires.
  // - Unpaid: allow preview playback only (until previewExpiresAt).
  if (meeting.status === "PREVIEW_EXPIRED" || meeting.status === "PREVIEW_LIMIT") {
    return NextResponse.json({ error: "audio deleted" }, { status: 410 });
  }

  if (hasFullResults(meeting.payStatus)) {
    const expiresAt = meetingAudioExpiresAt(meeting);
    if (!expiresAt || expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: "audio expired" }, { status: 410 });
    }
  } else {
    // Also treat PREVIEW_DONE as expired when previewExpiresAt passed (status update may lag).
    const previewExpiresAt = (meeting as unknown as { previewExpiresAt?: string | Date | null }).previewExpiresAt;
    if (meeting.status === "PREVIEW_DONE" && !meeting.resultEmail && !meeting.userId && previewExpiresAt) {
      const ts = new Date(previewExpiresAt).getTime();
      if (Number.isFinite(ts) && ts < Date.now()) {
        return NextResponse.json({ error: "audio deleted" }, { status: 410 });
      }
    }
  }

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const filePath = path.join(uploadsDir, meeting.audioObjectKey);

  if (req.nextUrl.searchParams.get("format") === "mp3") {
    if (!hasFullResults(meeting.payStatus)) {
      return NextResponse.json({ error: "full recording unavailable" }, { status: 403 });
    }
    if (meeting.status !== "DONE") {
      return NextResponse.json({ error: "meeting is still processing" }, { status: 409 });
    }
    if (!await fs.stat(filePath).catch(() => null)) {
      return NextResponse.json({ error: "audio not found" }, { status: 404 });
    }

    const encoder = spawn("ffmpeg", [
      "-nostdin", "-v", "error", "-i", filePath, "-map", "0:a:0",
      "-c:a", "libmp3lame", "-q:a", "4", "-f", "mp3", "pipe:1",
    ], { stdio: ["ignore", "pipe", "ignore"], signal: req.signal });
    encoder.on("error", (error) => encoder.stdout.destroy(error));
    encoder.stdout.on("error", () => encoder.kill());
    encoder.stdout.on("close", () => {
      if (!encoder.stdout.readableEnded) encoder.kill();
    });
    try {
      await once(encoder.stdout, "readable");
      if (encoder.stdout.readableLength === 0) throw new Error("No MP3 audio produced");
    } catch {
      encoder.kill();
      return NextResponse.json({ error: "could not encode MP3" }, { status: 422 });
    }

    const filename = path.parse(meeting.audioFilename).name + ".mp3";
    return new NextResponse(Readable.toWeb(encoder.stdout) as unknown as ReadableStream, {
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
        "Cache-Control": "no-store",
      },
    });
  }

  const stat = await fs.stat(filePath);
  const size = stat.size;
  const contentType = guessContentType(meeting.audioFilename);
  const disposition = req.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline";
  const contentDisposition = disposition + "; filename*=UTF-8''" + encodeURIComponent(meeting.audioFilename);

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
        "Content-Disposition": contentDisposition,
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
      "Content-Disposition": contentDisposition,
      "Cache-Control": "no-store",
    },
  });
}
