import "./env";

import fs from "node:fs/promises";
import path from "node:path";
import * as db from "./db";

const prisma = (db as unknown as { prisma?: unknown; default?: { prisma?: unknown } }).prisma ||
  (db as unknown as { default?: { prisma?: unknown } }).default?.prisma;

if (!prisma) throw new Error("Prisma client not available");
import { ffmpegSliceToWavBuffer } from "./audioSlice";
import * as openaiAudio from "./openaiAudio";

// segment/wordPatch types not needed here; patch payload is stored as JSON

type OpenAITranscribeFn = (opts: {
  audioWav: Buffer;
  language?: string;
  model?: string;
}) => Promise<{ text: string; segments: { startSec: number; endSec: number; text: string }[] }>;

function getOpenAITranscribeVerbose(): OpenAITranscribeFn {
  const m = openaiAudio as unknown as {
    openaiTranscribeVerbose?: unknown;
    default?: { openaiTranscribeVerbose?: unknown };
  };
  const fnUnknown = (m.openaiTranscribeVerbose || m.default?.openaiTranscribeVerbose) as unknown;
  if (typeof fnUnknown !== "function") throw new Error("OpenAI ASR not available");
  return fnUnknown as OpenAITranscribeFn;
}

function pseudoWordsFromText(opts: { text: string; fromSec: number; toSec: number }) {
  const tokens = opts.text
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) return [];

  const dur = Math.max(0.1, opts.toSec - opts.fromSec);
  const step = dur / tokens.length;

  return tokens.map((tok, i) => {
    const start = opts.fromSec + i * step;
    const end = i === tokens.length - 1 ? opts.toSec : opts.fromSec + (i + 1) * step;
    return {
      word: tok,
      punctuated_word: tok,
      start,
      end,
      confidence: 0.01,
      speaker: 0,
      speaker_confidence: 0,
    };
  });
}

// (merge helpers removed; auto-repair now writes RepairPatch rows instead of mutating editedJson)

export async function applyRepairTask(taskId: string) {
  type PrismaLike = {
    repairTask: {
      findUnique: (args: unknown) => Promise<unknown>;
      update: (args: unknown) => Promise<unknown>;
    };
    meeting: { findUnique: (args: unknown) => Promise<unknown> };
    transcript: { findUnique: (args: unknown) => Promise<unknown> };
    repairPatch: {
      create: (args: unknown) => Promise<unknown>;
      findMany: (args: unknown) => Promise<unknown>;
    };
  };

  const p = prisma as unknown as PrismaLike;

  const taskRow = await p.repairTask.findUnique({ where: { id: taskId } });
  const task = taskRow as
    | {
        id: string;
        meetingId: string;
        fromSec: number;
        toSec: number;
        kind: string;
      }
    | null;
  if (!task?.meetingId) throw new Error("task not found");

  const meetingRow = await p.meeting.findUnique({ where: { id: task.meetingId } });
  const meeting = meetingRow as
    | {
        id: string;
        audioObjectKey: string;
      }
    | null;
  if (!meeting?.id) throw new Error("meeting not found");

  const transcriptRow = await p.transcript.findUnique({ where: { meetingId: meeting.id } });
  const transcript = transcriptRow as { meetingId: string } | null;
  if (!transcript?.meetingId) throw new Error("transcript not found");

  // Important: do NOT write auto-repair results into editedJson (it can be overwritten by user edits).
  // Auto repair produces RepairPatch rows instead.

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const audioPath = path.join(uploadsDir, meeting.audioObjectKey);
  await fs.access(audioPath);

  const padding = Number(process.env.REPAIR_TASK_PADDING_SEC || 1.0);
  const from = Math.max(0, task.fromSec - padding);
  const to = Math.max(from + 0.1, task.toSec + padding);

  // Budget guardrail: cap total OpenAI repair seconds per meeting
  const maxOpenaiSec = Number(process.env.REPAIR_BUDGET_MAX_OPENAI_SEC || 0);
  if (maxOpenaiSec > 0) {
    const rows = (await (p.repairPatch as unknown as { findMany: (args: unknown) => Promise<unknown> }).findMany({
      where: { meetingId: meeting.id, engine: "openai" },
      select: { fromSec: true, toSec: true },
    })) as Array<{ fromSec: number; toSec: number }>;
    const used = rows.reduce((acc, r) => acc + Math.max(0, r.toSec - r.fromSec), 0);
    const nextDur = to - from;
    if (used + nextDur > maxOpenaiSec) {
      throw new Error(`BUDGET_EXCEEDED openaiSec used=${used.toFixed(1)} next=${nextDur.toFixed(1)} max=${maxOpenaiSec}`);
    }
  }

  const wav = await ffmpegSliceToWavBuffer({ inputPath: audioPath, fromSec: from, toSec: to, loudnorm: true });

  const openaiTranscribeVerbose = getOpenAITranscribeVerbose();
  const lang = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined;
  const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });

  const segs2 = (oai.segments.length
    ? oai.segments
    : [{ startSec: 0, endSec: Math.max(0.1, to - from), text: oai.text }])
    .filter((s) => s.text)
    .map((s) => ({
      startSec: s.startSec + from,
      endSec: Math.max(s.endSec + from, s.startSec + from + 0.1),
      speakerRaw: "Speaker 1",
      text: s.text.trim(),
    }));

  const pseudo = segs2.flatMap((s) => pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec }));

  await p.repairPatch.create({
    data: {
      meetingId: meeting.id,
      kind: task.kind,
      fromSec: from,
      toSec: to,
      engine: "openai",
      segments: segs2 as unknown as Record<string, unknown>,
      words: pseudo as unknown as Record<string, unknown>,
      meta: { taskId: task.id } as unknown as Record<string, unknown>,
    },
  });

  const result = {
    ok: true,
    kind: task.kind,
    from,
    to,
    newSegments: segs2.length,
    newWords: pseudo.length,
    textPreview: String(oai.text || "").slice(0, 240),
  };

  await p.repairTask.update({
    where: { id: task.id },
    data: { status: "DONE", lastError: null, resultJson: result as unknown as Record<string, unknown> },
  });

  return result;
}
