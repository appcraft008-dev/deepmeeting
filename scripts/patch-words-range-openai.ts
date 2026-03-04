import "../src/lib/env";

import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { ffmpegSliceToWavBuffer } from "../src/lib/audioSlice";
import { openaiTranscribeVerbose } from "../src/lib/openaiAudio";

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

type WordPatch = {
  fromSec: number;
  toSec: number;
  source?: string;
  words: unknown[];
};

function mergeWordPatches(existing: WordPatch[], patch: WordPatch) {
  const kept = existing.filter((p) => !(p.fromSec < patch.toSec && p.toSec > patch.fromSec));
  return [...kept, patch].sort((a, b) => a.fromSec - b.fromSec);
}

async function main() {
  const meetingId = process.argv[2];
  const fromSec = Number(process.argv[3]);
  const toSec = Number(process.argv[4]);
  if (!meetingId || !Number.isFinite(fromSec) || !Number.isFinite(toSec) || toSec <= fromSec) {
    console.error("usage: tsx scripts/patch-words-range-openai.ts <meetingId> <fromSec> <toSec>");
    process.exit(1);
  }

  const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
  if (!meeting) throw new Error("meeting not found");

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const audioPath = path.join(uploadsDir, meeting.audioObjectKey);
  await fs.access(audioPath);

  const padding = Number(process.env.REPAIR_FORCE_PADDING_SEC || 0.7);
  const from = Math.max(0, fromSec - padding);
  const to = toSec + padding;

  const wav = await ffmpegSliceToWavBuffer({ inputPath: audioPath, fromSec: from, toSec: to, loudnorm: true });
  const lang = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined;
  const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });

  const segments = (oai.segments.length
    ? oai.segments
    : [{ startSec: 0, endSec: Math.max(0.1, to - from), text: oai.text }]
  ).filter((s) => s.text);

  const pseudoWords = segments.flatMap((s) => pseudoWordsFromText({
    text: s.text,
    fromSec: s.startSec + from,
    toSec: s.endSec + from,
  }));

  const tr = await prisma.transcript.findUnique({ where: { meetingId } });
  if (!tr) throw new Error("transcript not found");

  const edited = (tr.editedJson || {}) as Record<string, unknown>;
  const existingPatches = Array.isArray(edited.wordPatches) ? (edited.wordPatches as WordPatch[]) : [];

  (edited as Record<string, unknown>).wordPatches = mergeWordPatches(existingPatches, {
    fromSec: from,
    toSec: to,
    source: "openai",
    words: pseudoWords,
  });

  await prisma.transcript.update({
    where: { meetingId },
    data: { editedJson: edited },
  });

  console.log(JSON.stringify({ ok: true, from, to, words: pseudoWords.length, text: oai.text.slice(0, 200) }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
