import "dotenv/config";
import fs from "node:fs/promises";
import { prisma } from "../lib/db";
import path from "node:path";

const dataDir = path.join(process.cwd(), "data");
const uploadsDir = path.join(dataDir, "uploads");

export async function processOnce() {
  const next = await prisma.meeting.findFirst({
    where: { status: "UPLOADED" },
    orderBy: { createdAt: "asc" },
  });

  if (!next) return false;

  await prisma.meeting.update({ where: { id: next.id }, data: { status: "TRANSCRIBING" } });

  try {
    const filePath = path.join(uploadsDir, next.audioObjectKey);
    const buf = await fs.readFile(filePath);

    const { deepgramTranscribe } = await import("../lib/deepgram");
    const { normalizeDeepgram } = await import("../lib/transcriptNormalize");

    const dgRaw = await deepgramTranscribe(buf);
    const normalized = normalizeDeepgram(dgRaw);

    await prisma.transcript.upsert({
      where: { meetingId: next.id },
      create: {
        meetingId: next.id,
        provider: "deepgram",
        diarized: true,
        rawJson: normalized as unknown as Record<string, unknown>,
        editedJson: { provider: normalized.provider, diarized: normalized.diarized, segments: normalized.segments },
      },
      update: {
        provider: "deepgram",
        diarized: true,
        rawJson: normalized as unknown as Record<string, unknown>,
        editedJson: { provider: normalized.provider, diarized: normalized.diarized, segments: normalized.segments },
      },
    });

    await prisma.meeting.update({ where: { id: next.id }, data: { status: "TRANSCRIBED" } });

    // TODO: Minutes generation (topic-based) + optional translation
    await prisma.meeting.update({ where: { id: next.id }, data: { status: "SUMMARIZING" } });

    const minutesText = `【时间地点参会员】\n时间：${next.meetingAt.toISOString()}\n地点：（待填写）\n参会人：${next.attendees}\n\n【会议主要内容】\n（待生成）\n\n【后续 follow up 和责任人】\n（待手工输入）\n`;

    await prisma.minutes.upsert({
      where: { meetingId: next.id },
      create: { meetingId: next.id, outputLang: "auto", minutesText, followUps: null },
      update: { outputLang: "auto", minutesText, followUps: null },
    });

    await prisma.meeting.update({ where: { id: next.id }, data: { status: "DONE" } });

    return true;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    await prisma.meeting.update({ where: { id: next.id }, data: { status: "ERROR", error: msg } });
    return true;
  }
}

if (require.main === module) {
  processOnce().then(() => process.exit(0));
}
