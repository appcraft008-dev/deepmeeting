import { releaseCredit } from "../lib/billing";
import { templateFocus } from "../lib/accountSettings";
import { resolveMinutesLanguage } from "../lib/langDetect";
import { processingFailed, singleProFailed } from "../lib/meetingSettlement";
import { completeTrialMinutes } from "../lib/proTrial";
import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/prisma/client";
import { prisma } from "../lib/db";
import { attendeesDisplayString, parseAttendees } from "../lib/attendees";
import { composeTranscriptView } from "../lib/composeTranscriptView";
import { hasFullResults } from "../lib/meetingPayments";
import { businessMinutesTemplateVersion, generateBrief, generateMinutes } from "../lib/minutesGenerate";
import { defaultMinutesLanguage, isMinutesLanguage } from "../lib/minutesModes";
import { computeMinutesSourceHash } from "../lib/minutesLLM";
import { reviewSpeakers } from "../lib/speakerReview";
import { pickEditableSegments, previewSegments } from "../lib/transcriptSegments";

// Both ASR paths enter here only after their quality gate. Resuming never runs ASR again.
export async function finishMeeting(id: string, resumed = false) {
  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true, minutes: { select: { outputLang: true, revision: true, briefText: true } }, user: { select: { speakerMode: true, minutesTemplate: true, customInstructions: true, notifyReady: true, emailVerified: true, email: true } } },
  });
  if (!meeting?.transcript) throw new Error("Missing transcript");
  if (resumed && meeting.status !== "GENERATING") return;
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
  const credit = meeting.trialState === "CREDIT";
  const single = meeting.trialState === "PRO_PAID";
  const reserved = single || credit || meeting.trialState === "RESERVED";
  const active = { id, status, ...(reserved && {
    trialState: meeting.trialState, minutes: { revision: meeting.minutes?.revision },
  }) };
  try {
    if (!preview && !hasFullResults(meeting.payStatus)) throw new Error("Full results unavailable");
    const view = await composeTranscriptView(id);
    const segments = preview || meeting.user || edited.userSegments || edited.speakerNameMap
      ? view.segments : pickEditableSegments(edited, raw);
    if (!segments.length) throw new Error("No usable transcript");
    const reviewed = isMinutesLanguage(edited.reviewLanguage) ? edited.reviewLanguage : undefined;
    const requestedLanguage = (reserved ? meeting.minutes?.outputLang : reviewed) || meeting.minutes?.outputLang || defaultMinutesLanguage;
    const words = view.wordPatches.flatMap(patch => patch.words);
    if (meeting.trialState && !reserved && meeting.trialState !== "USED") {
      const briefText = await generateBrief(segments, words);
      if (!briefText) throw new Error("Empty summary");
      const data = { outputLang: requestedLanguage, minutesText: "", briefText, sourceHash: computeMinutesSourceHash(segments) };
      await prisma.meeting.update({
        where: { ...active, trialState: meeting.trialState },
        data: { status: "BRIEF_READY", error: null, minutes: { upsert: { create: data, update: data } } },
      });
      return;
    }
    const outputLang = await resolveMinutesLanguage(requestedLanguage, meeting.minutesFallback, segments);
    const { minutesText, briefText } = await generateMinutes({
      title: meeting.title, meetingAtIso: meeting.meetingAt.toISOString(),
      attendees: attendeesDisplayString(meeting.attendees), location: meeting.location,
      background: meeting.meetingBackground, segments, focus: templateFocus(meeting.user?.minutesTemplate, meeting.user?.customInstructions),
      outputLang,
      words, durationSec: raw.durationSec,
      includeBrief: !!meeting.user,
    });
    if (reserved && !completeTrialMinutes(minutesText)) throw new Error("Incomplete minutes");
    const data = {
      outputLang, minutesText, briefText: briefText ?? (reserved ? meeting.minutes?.briefText : null),
      sourceHash: computeMinutesSourceHash(segments),
      minutesJson: preview ? { preview: true, businessTemplateVersion: businessMinutesTemplateVersion } : Prisma.DbNull,
    };
    const now = new Date();
    await prisma.$transaction(async tx => {
      await tx.meeting.update({ where: active, data: preview ? {
        status: "PREVIEW_DONE", previewUsedAt: meeting.previewUsedAt ?? now,
        previewExpiresAt: new Date(now.getTime() + 15 * 60_000), error: null,
      } : {
        status: "DONE", error: null, ...(reserved && { trialState: "USED" }),
        ...(!meeting.resultEmail && meeting.user?.notifyReady && meeting.user.emailVerified && meeting.user.email && {
          resultEmail: meeting.user.email, deliveryStatus: "PENDING", deliveryNextAt: now,
        }),
      } });
      if (credit) await tx.creditUse.update({
        where:{meetingId:id,completedAt:null,grant:{refunded:0}}, data:{completedAt:now},
      });
      else if (reserved && !single) await tx.proTrial.update({
        where: { userId: meeting.userId!, meetingId: id, usedAt: null }, data: { usedAt: now },
      });
      await tx.minutes.upsert({ where: { meetingId: id }, create: { meetingId: id, ...data }, update: { ...data, revision: { increment: 1 } } });
    });
  } catch (error) {
    if (reserved) {
      await prisma.$transaction(async tx => {
        const failed = await tx.meeting.updateMany({ where: active, data: { status: "BRIEF_READY", trialState: single ? "PRO_RETRY" : "FAILED" } });
        if (failed.count && single) await singleProFailed(tx,id,meeting.stripeSessionId!);
        else if (failed.count && credit) await releaseCredit(tx,id);
        else if (failed.count && !single) await tx.proTrial.updateMany({
          where: { userId: meeting.userId!, meetingId: id, usedAt: null }, data: { meetingId: null },
        });
      });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    await processingFailed(id, "minutes generation failed: " + message);
  }
}
