import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/db";
import { attendeesDisplayString, parseAttendees } from "../lib/attendees";
import { composeTranscriptView } from "../lib/composeTranscriptView";
import { hasFullResults } from "../lib/meetingPayments";
import { businessMinutesTemplateVersion, generateMinutes } from "../lib/minutesGenerate";
import { defaultMinutesLanguage } from "../lib/minutesModes";
import { computeMinutesSourceHash } from "../lib/minutesLLM";
import { reviewSpeakers } from "../lib/speakerReview";
import { pickEditableSegments, previewSegments } from "../lib/transcriptSegments";

// Both ASR paths enter here only after their quality gate. Resuming never runs ASR again.
export async function finishMeeting(id: string, resumed = false) {
  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true, minutes: { select: { outputLang: true } }, user: { select: { speakerMode: true } } },
  });
  if (!meeting?.transcript) throw new Error("Missing transcript");
  const tr = meeting.transcript;
  const raw = tr.rawJson as { preview?: boolean; durationSec?: number; previewSec?: number; segments?: unknown };
  const edited = (tr.editedJson ?? {}) as Prisma.JsonObject;
  const preview = raw.preview === true;
  if (!resumed && meeting.user) {
    const source = pickEditableSegments(edited, raw);
    const rows = reviewSpeakers({
      mode: meeting.user.speakerMode, diarized: tr.diarized,
      segments: preview ? previewSegments(source, raw.previewSec ?? 0) : source,
      names: edited.speakerNameMap as Record<string, string> | undefined,
      confirmed: edited.confirmedSpeakers as string[] | undefined,
      attendees: parseAttendees(attendeesDisplayString(meeting.attendees)).map(a => a.display),
    });
    if (rows.length) {
      await prisma.$transaction([
        prisma.transcript.update({ where: { id: tr.id }, data: {
          reviewToken: randomUUID(), editedJson: { ...edited, speakerDraft: rows },
        } }),
        prisma.meeting.update({ where: { id }, data: {
          status: "SPEAKER_REVIEW", ...(preview ? { previewUsedAt: new Date() } : {}),
        } }),
      ]);
      return;
    }
  }

  const status = resumed || meeting.user ? "GENERATING" : "SUMMARIZING";
  if (!resumed) await prisma.meeting.update({ where: { id }, data: { status } });
  const active = { id, status };
  try {
    if (!preview && !hasFullResults(meeting.payStatus)) throw new Error("Full results unavailable");
    const view = await composeTranscriptView(id);
    const segments = preview || meeting.user || edited.userSegments || edited.speakerNameMap
      ? view.segments : pickEditableSegments(edited, raw);
    if (!segments.length) throw new Error("No usable transcript");
    const outputLang = meeting.minutes?.outputLang || defaultMinutesLanguage;
    const { minutesText, briefText } = await generateMinutes({
      title: meeting.title, meetingAtIso: meeting.meetingAt.toISOString(),
      attendees: attendeesDisplayString(meeting.attendees), location: meeting.location,
      background: meeting.meetingBackground, segments, outputLang,
      words: view.wordPatches.flatMap(patch => patch.words), durationSec: raw.durationSec,
      includeBrief: !!meeting.user,
    });
    const data = {
      outputLang, minutesText, briefText,
      sourceHash: computeMinutesSourceHash(segments),
      minutesJson: preview ? { preview: true, businessTemplateVersion: businessMinutesTemplateVersion } : Prisma.DbNull,
    };
    const now = new Date();
    await prisma.$transaction([
      prisma.meeting.update({ where: active, data: preview ? {
        status: "PREVIEW_DONE", previewUsedAt: meeting.previewUsedAt ?? now,
        previewExpiresAt: new Date(now.getTime() + 15 * 60_000), error: null,
      } : { status: "DONE", error: null } }),
      prisma.minutes.upsert({ where: { meetingId: id }, create: { meetingId: id, ...data }, update: { ...data, revision: { increment: 1 } } }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.meeting.updateMany({ where: active, data: { status: "ERROR", error: "minutes generation failed: " + message } });
  }
}
