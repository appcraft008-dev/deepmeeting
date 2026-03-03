import "../src/lib/env";
import { prisma } from "../src/lib/db";
import { normalizeDeepgram } from "../src/lib/transcriptNormalize";

async function main() {
  const meetingId = process.argv[2];
  if (!meetingId) throw new Error("Usage: tsx scripts/resegment-from-words.ts <meetingId>");

  const tr = await prisma.transcript.findUnique({ where: { meetingId } });
  if (!tr) throw new Error(`Transcript not found for meetingId=${meetingId}`);

  const rawJson = tr.rawJson as unknown as { raw?: unknown };
  const deepgramRaw = rawJson?.raw;
  if (!deepgramRaw) {
    throw new Error("Transcript.rawJson.raw is missing (cannot re-normalize)");
  }

  const normalized = normalizeDeepgram(deepgramRaw);

  // Preserve existing wordPatches/repairReport if present.
  const prevEdited = (tr.editedJson || {}) as Record<string, unknown>;
  const prevRaw = (tr.rawJson || {}) as Record<string, unknown>;

  const prevEditedAny = prevEdited as unknown as { wordPatches?: unknown; repairReport?: unknown };
  const prevRawAny = prevRaw as unknown as { wordPatches?: unknown; repairReport?: unknown };

  const wordPatches = Array.isArray(prevEditedAny.wordPatches)
    ? (prevEditedAny.wordPatches as unknown[])
    : Array.isArray(prevRawAny.wordPatches)
      ? (prevRawAny.wordPatches as unknown[])
      : [];
  const repairReport = prevEditedAny.repairReport ?? prevRawAny.repairReport ?? null;

  await prisma.transcript.update({
    where: { meetingId },
    data: {
      rawJson: {
        ...(prevRaw || {}),
        ...(normalized as unknown as Record<string, unknown>),
        segments: normalized.segments,
        segmentsFine: normalized.segmentsFine,
        segmentsCoarse: normalized.segmentsCoarse,
        repairReport,
        wordPatches,
      },
      editedJson: {
        ...(prevEdited || {}),
        provider: normalized.provider,
        diarized: normalized.diarized,
        segments: normalized.segments,
        repairReport,
        wordPatches,
      },
    },
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        meetingId,
        segments: normalized.segments.length,
        fine: normalized.segmentsFine?.length || 0,
        coarse: normalized.segmentsCoarse?.length || 0,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
