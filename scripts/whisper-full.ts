/*
  Ad-hoc Whisper-only full transcription runner.
  Usage:
    npx tsx scripts/whisper-full.ts <meetingId>

  Notes:
  - Respects WHISPER_FULL_MAX_AUDIO_SEC, WHISPER_FULL_CHUNK_SEC, REPAIR_BUDGET_MAX_OPENAI_SEC.
  - Writes Transcript rawJson/editedJson with segments + wordPatches.
*/

import "../src/lib/env";
import path from "node:path";
import { prisma } from "../src/lib/db";

async function main() {
  const meetingId = process.argv[2];
  if (!meetingId) throw new Error("missing meetingId");

  const meeting = await prisma.meeting.findUnique({ where: { id: meetingId }, include: { transcript: true } });
  if (!meeting) throw new Error("meeting not found");

  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const filePath = path.join(uploadsDir, meeting.audioObjectKey);

  const { getAudioDurationSec } = await import("../src/lib/audioInfo");
  const { ffmpegSliceToWavBuffer } = await import("../src/lib/audioSlice");
  const { openaiTranscribeVerbose } = await import("../src/lib/openaiAudio");
  const { pseudoWordsFromText } = await import("../src/lib/pseudoWords");

  const t0 = Date.now();
  const dur = await getAudioDurationSec(filePath);

  const maxAudioSec = Number(process.env.WHISPER_FULL_MAX_AUDIO_SEC || 4500);
  if (dur > maxAudioSec) throw new Error(`refused: audio too long ${dur.toFixed(1)}s > ${maxAudioSec}s`);

  const chunkSec = Number(process.env.WHISPER_FULL_CHUNK_SEC || 120);
  const chunks = Math.max(1, Math.ceil(dur / chunkSec));
  const concurrency = Math.max(1, Number(process.env.WHISPER_FULL_CONCURRENCY || 2));

  const budgetOpenAiSec = Number(process.env.REPAIR_BUDGET_MAX_OPENAI_SEC || 7200);
  if (dur > budgetOpenAiSec) throw new Error(`budget exceeded: dur=${dur.toFixed(1)}s > ${budgetOpenAiSec}s`);
  let sentSec = 0;

  const lang = (process.env.OPENAI_ASR_LANGUAGE || "").trim() || undefined;

  type Seg = { startSec: number; endSec: number; speakerRaw: string; text: string };
  // NOTE: this ad-hoc script is whisper-only and does not diarize speakers.
  type Word = { start: number; end: number; word?: string; punctuated_word?: string; speaker?: number };
  type WordPatch = { fromSec: number; toSec: number; words: Word[]; source?: string };

  const outSegs: Seg[] = [];
  const outPatches: WordPatch[] = [];

  console.log(
    `[whisper-full] start meeting=${meetingId} dur=${dur.toFixed(1)}s chunkSec=${chunkSec}s chunks=${chunks} concurrency=${concurrency}`,
  );

  const results: Array<
    | null
    | {
        from: number;
        to: number;
        segs: Array<{ startSec: number; endSec: number; text: string }>;
      }
  > = Array.from({ length: chunks }).map(() => null);

  let nextIdx = 0;
  const runOne = async () => {
    for (;;) {
      const i = nextIdx++;
      if (i >= chunks) return;
      const from = i * chunkSec;
      const to = Math.min(dur, (i + 1) * chunkSec);
      const sec = Math.max(0, to - from);
      if (sec <= 0.1) {
        results[i] = { from, to, segs: [] };
        continue;
      }

      const wav = await ffmpegSliceToWavBuffer({ inputPath: filePath, fromSec: from, toSec: to, loudnorm: true });
      const oai = await openaiTranscribeVerbose({ audioWav: wav, language: lang });

      const segs = (oai.segments.length
        ? oai.segments
        : [{ startSec: 0, endSec: Math.max(0.1, sec), text: oai.text }])
        .filter((s) => s.text)
        .map((s) => ({ startSec: s.startSec + from, endSec: Math.max(s.endSec + from, s.startSec + from + 0.1), text: s.text }));

      results[i] = { from, to, segs };
      sentSec = Math.min(dur, sentSec + sec);
      if ((i + 1) % 5 === 1) console.log(`[whisper-full] chunk ${i + 1}/${chunks} sentSec~=${sentSec.toFixed(1)}`);
    }
  };

  await Promise.all(Array.from({ length: concurrency }).map(() => runOne()));

  for (const r of results) {
    if (!r) continue;
    const wordsChunk: Word[] = [];
    for (const s of r.segs) {
      outSegs.push({ startSec: s.startSec, endSec: s.endSec, speakerRaw: "Speaker 1", text: s.text });
      const pw = pseudoWordsFromText({ text: s.text, fromSec: s.startSec, toSec: s.endSec, speaker: 0 });
      for (const w of pw) wordsChunk.push(w as unknown as Word);
    }
    if (wordsChunk.length) outPatches.push({ fromSec: r.from, toSec: r.to, words: wordsChunk, source: "whisper-full" });
  }

  outSegs.sort((a, b) => a.startSec - b.startSec);
  outPatches.sort((a, b) => a.fromSec - b.fromSec);

  await prisma.transcript.upsert({
    where: { meetingId },
    create: {
      meetingId,
      provider: "openai",
      diarized: false,
      rawJson: { provider: "openai", diarized: false, segments: outSegs, segmentsFine: outSegs, wordPatches: outPatches, raw: null },
      editedJson: { provider: "openai", diarized: false, segments: outSegs, wordPatches: outPatches },
    },
    update: {
      provider: "openai",
      diarized: false,
      rawJson: { provider: "openai", diarized: false, segments: outSegs, segmentsFine: outSegs, wordPatches: outPatches, raw: null },
      editedJson: { provider: "openai", diarized: false, segments: outSegs, wordPatches: outPatches },
    },
  });

  const elapsed = (Date.now() - t0) / 1000;
  console.log(`[whisper-full] done segs=${outSegs.length} patches=${outPatches.length} sentSec=${sentSec.toFixed(1)} elapsedSec=${elapsed.toFixed(1)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
