import "../src/lib/env";

import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

import { prisma } from "../src/lib/db";
import { deepgramTranscribe } from "../src/lib/deepgram";
import { normalizeDeepgram } from "../src/lib/transcriptNormalize";

type Range = { fromSec: number; toSec: number };

function parseRanges(s: string): Range[] {
  const parts = s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const out: Range[] = [];
  for (const p of parts) {
    const m = p.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
    if (!m) throw new Error(`Bad range: ${p} (expected like 113-130)`);
    const fromSec = Number(m[1]);
    const toSec = Number(m[2]);
    if (!Number.isFinite(fromSec) || !Number.isFinite(toSec) || toSec <= fromSec) {
      throw new Error(`Bad range numbers: ${p}`);
    }
    out.push({ fromSec, toSec });
  }
  return out;
}

async function ffmpegSliceToWav(inputPath: string, fromSec: number, toSec: number): Promise<Buffer> {
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(fromSec),
    "-to",
    String(toSec),
    "-i",
    inputPath,
    // Stable speech ASR format
    "-ac",
    "1",
    "-ar",
    "16000",
    "-f",
    "wav",
    "pipe:1",
  ];

  const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });

  const chunks: Buffer[] = [];
  const errChunks: Buffer[] = [];

  child.stdout.on("data", (d) => chunks.push(Buffer.from(d)));
  child.stderr.on("data", (d) => errChunks.push(Buffer.from(d)));

  const code: number = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (c) => resolve(c ?? 0));
  });

  if (code !== 0) {
    const err = Buffer.concat(errChunks).toString("utf8");
    throw new Error(`ffmpeg failed (code=${code}): ${err.slice(0, 500)}`);
  }

  const buf = Buffer.concat(chunks);
  if (buf.length < 1024) throw new Error(`ffmpeg produced too small wav (${buf.length} bytes)`);
  return buf;
}

function offsetSegments(segs: Array<Record<string, unknown>>, offsetSec: number) {
  return segs.map((s) => ({
    ...s,
    startSec: (s.startSec ?? 0) + offsetSec,
    endSec: (s.endSec ?? 0) + offsetSec,
  }));
}

function mergeSegments(
  base: Array<Record<string, unknown>>,
  fromSec: number,
  toSec: number,
  insert: Array<Record<string, unknown>>,
) {
  const kept = base.filter((s) => !(s.startSec < toSec && s.endSec > fromSec));
  const merged = [...kept, ...insert];
  merged.sort((a, b) => a.startSec - b.startSec);
  return merged;
}

async function main() {
  const meetingId = process.argv[2];
  const rangesArg = process.argv[3];
  if (!meetingId || !rangesArg) {
    console.error('Usage: npx tsx scripts/retranscribe-ranges.ts <meetingId> "113-130,141-202"');
    process.exit(2);
  }

  const ranges = parseRanges(rangesArg);

  const meeting = await prisma.meeting.findUnique({ where: { id: meetingId }, include: { transcript: true } });
  if (!meeting) throw new Error("meeting not found");
  if (!meeting.transcript) throw new Error("transcript not found");

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const inputPath = path.join(uploadsDir, meeting.audioObjectKey);
  await fs.access(inputPath);

  const edited = (meeting.transcript.editedJson as unknown as { segments?: unknown } | null) || null;
  const rawNorm = (meeting.transcript.rawJson as unknown as { segments?: unknown } | null) || null;
  const baseSegments: Array<Record<string, unknown>> = Array.isArray(edited?.segments)
    ? (edited.segments as Array<Record<string, unknown>>)
    : Array.isArray(rawNorm?.segments)
      ? (rawNorm.segments as Array<Record<string, unknown>>)
      : [];

  let nextSegments = baseSegments;

  for (const r of ranges) {
    console.log(`== Range ${r.fromSec}-${r.toSec}s`);

    const wav = await ffmpegSliceToWav(inputPath, r.fromSec, r.toSec);
    const dg = await deepgramTranscribe(wav, "audio/wav");
    const norm = normalizeDeepgram(dg);

    const segs = offsetSegments(norm.segments || [], r.fromSec);
    console.log(`   new segs: ${segs.length}`);

    nextSegments = mergeSegments(nextSegments, r.fromSec, r.toSec, segs);
  }

  await prisma.transcript.update({
    where: { meetingId },
    data: {
      // keep rawJson (deepgram raw + other segment sets) unchanged; we only patch edited segments for now
      editedJson: {
        provider: meeting.transcript.provider,
        diarized: meeting.transcript.diarized,
        segments: nextSegments,
      } as unknown,
    },
  });

  console.log(`DONE. total segments: ${nextSegments.length}`);
}

main()
  .catch((e) => {
    console.error("ERR", e?.message || e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
