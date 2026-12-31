import { Prisma, type RepairPatch, type Transcript } from "@/generated/prisma/client";
import { prisma } from "./db";
import { fullMeetingStatuses } from "./meetingPayments";
import type { EditableTranscriptSegment } from "./transcriptSegments";

type Snapshot = {
  status: string;
  meetingLanguage: string;
  asrOutputLang: string;
  transcript: Pick<Transcript, "provider" | "diarized" | "durationSec" | "rawJson" | "editedJson">;
  briefRevision: number | null;
  brief: { briefText: string | null; sourceHash: string | null } | null;
  patches?: RepairPatch[];
};

export async function correctionView(transcriptId: string, revision: number) {
  const row = await prisma.transcriptCorrection.findUnique({ where: { transcriptId } });
  if (!row || row.revision !== revision) return null;
  const snapshot = row.snapshot as unknown as Snapshot;
  const { segments } = snapshot.transcript.rawJson as unknown as { segments: EditableTranscriptSegment[] };
  return {
    id: row.id, undo: row.undo, language: snapshot.meetingLanguage,
    segments: row.undo ? undefined : segments,
  };
}

export async function resolveCorrection(
  meetingId: string, owner: { userId: string | null; guestId: string | null },
  id: string, revision: number, action: "apply" | "discard" | "undo",
) {
  return prisma.$transaction(async tx => {
    const meeting = await tx.meeting.findFirst({
      where: {
        id: meetingId, ...owner, status: { in: ["DONE", "BRIEF_READY"] },
        OR: [{ trialState: null }, { trialState: { notIn: ["PRO_PENDING","PRO_RETRY"] } }], payStatus: { in: fullMeetingStatuses },
        transcript: { revision, correction: { id, revision, undo: action === "undo" } },
        repairTasks: { none: { status: { in: ["PENDING", "RUNNING"] } } },
      },
      include: { transcript: { include: { correction: true } }, repairPatches: true, minutes: true },
    });
    const current = meeting?.transcript;
    if (!meeting || !current?.correction) return false;
    const target = current.correction.snapshot as unknown as Snapshot;
    if (action === "discard") {
      await tx.transcriptCorrection.delete({ where: { id } });
      return true;
    }
    if (target.status !== meeting.status || (action === "undo" && meeting.repairPatches.length)) return false;
    if (target.brief && target.briefRevision !== meeting.minutes?.revision) return false;
    if (action === "apply") {
      const { provider, diarized, durationSec, rawJson, editedJson } = current;
      const previous: Snapshot = {
        status: meeting.status, meetingLanguage: meeting.meetingLanguage, asrOutputLang: meeting.asrOutputLang,
        transcript: { provider, diarized, durationSec, rawJson, editedJson },
        briefRevision: target.brief && meeting.minutes ? meeting.minutes.revision + 1 : null,
        brief: target.brief && meeting.minutes
          ? { briefText: meeting.minutes.briefText, sourceHash: meeting.minutes.sourceHash } : null,
        patches: meeting.repairPatches,
      };
      await tx.transcriptCorrection.update({
        where: { id }, data: { undo: true, revision: revision + 1, snapshot: JSON.parse(JSON.stringify(previous)) },
      });
      await tx.repairPatch.deleteMany({ where: { meetingId } });
    } else {
      await tx.transcriptCorrection.delete({ where: { id } });
      for (const patch of target.patches ?? []) {
        await tx.repairPatch.create({ data: {
          ...patch, meetingId, segments: patch.segments ?? Prisma.JsonNull, words: patch.words ?? Prisma.JsonNull,
          meta: patch.meta ?? Prisma.DbNull,
        } });
      }
    }
    await tx.meeting.update({
      where: { id: meetingId },
      data: {
        meetingLanguage: target.meetingLanguage, asrOutputLang: target.asrOutputLang, error: null,
        transcript: { update: {
          ...target.transcript, revision: { increment: 1 },
          rawJson: target.transcript.rawJson ?? Prisma.JsonNull,
          editedJson: target.transcript.editedJson ?? Prisma.DbNull,
        } },
        ...(target.brief && { minutes: { update: { ...target.brief, revision: { increment: 1 } } } }),
      },
    });
    return true;
  });
}
