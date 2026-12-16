import { fullMeetingStatuses } from "@/lib/meetingPayments";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { sendDeepMeetingMail } from "@/lib/mail";
import { createMeetingToken, meetingLinkAge, siteOrigin } from "@/lib/meetingLink";
import { buildMinutesWord, buildTranscriptWord } from "@/lib/meetingWord";
import { composeTranscriptView } from "@/lib/composeTranscriptView";

type Segment = Awaited<ReturnType<typeof composeTranscriptView>>["segments"][number];

export async function deliverNextMeetingEmail() {
  const now = new Date();
  const where: Prisma.MeetingWhereInput = {
    resultEmail: { not: null },
    deliveryStatus: { in: ["PENDING", "SENDING"] },
    deliveryNextAt: { lte: now },
    OR: [
      { status: "PREVIEW_DONE", payStatus: "UNPAID" },
      { status: "DONE", payStatus: { in: fullMeetingStatuses } },
    ],
  };
  const job = await prisma.meeting.findFirst({
    where,
    orderBy: { deliveryNextAt: "asc" },
    include: { minutes: true, transcript: { select: { rawJson: true } } },
  });
  if (!job?.resultEmail) return false;
  const lease = new Date(now.getTime() + 2 * 60_000);
  const claim = await prisma.meeting.updateMany({
    where: { ...where, id: job.id, deliveryAttempts: job.deliveryAttempts },
    data: { deliveryStatus: "SENDING", deliveryNextAt: lease, deliveryAttempts: { increment: 1 } },
  });
  if (!claim.count) return false;

  const stillClaimed = { id: job.id, deliveryStatus: "SENDING", deliveryNextAt: lease };
  try {
    const minutes = job.minutes;
    const isPreview = (minutes?.minutesJson as { preview?: boolean } | null)?.preview === true;
    if (!minutes?.minutesText || isPreview !== (job.payStatus === "UNPAID")) {
      await prisma.meeting.updateMany({ where: stillClaimed, data: { deliveryStatus: "FAILED", deliveryNextAt: null } });
      return true;
    }

    const raw = job.transcript?.rawJson as { preview?: boolean; previewSec?: number; segments?: Segment[] } | null;
    if (!raw || (raw.preview === true) !== isPreview) throw new Error("Transcript does not match email access.");
    const previewSec = raw.previewSec ?? 0;
    const segments = isPreview
      // Preview raw text was generated from clipped audio. Providers can overestimate the last timestamp.
      ? (raw.segments ?? []).filter((segment) => segment.startSec < previewSec)
          .map((segment) => ({ ...segment, endSec: Math.min(segment.endSec, previewSec) }))
      : (await composeTranscriptView(job.id)).segments;
    if (!segments.some((segment) => segment.text?.trim())) throw new Error("Transcript is empty.");
    const attachments = await Promise.all([
      buildMinutesWord(job, minutes, isPreview),
      buildTranscriptWord(job, segments, { preview: isPreview }),
    ]);

    const token = createMeetingToken(job.id, job.resultEmail, Date.now() + meetingLinkAge * 1000);
    const link = `${siteOrigin()}/meetings/${job.id}/open?token=${encodeURIComponent(token)}`;
    const isChinese = minutes.outputLang.startsWith("zh");
    const attached = isChinese
      ? isPreview ? "会议纪要和逐字稿的预览见 Word 附件。" : "会议纪要和逐字稿见 Word 附件。"
      : isPreview ? "The minutes and transcript previews are attached as Word documents." : "The minutes and transcript are attached as Word documents.";
    const open = isChinese ? "打开会议" : "Open meeting";
    await sendDeepMeetingMail({
      to: job.resultEmail,
      subject: `DeepMeeting · ${job.title.replace(/[\r\n]/g, " ")}`,
      text: `${attached}\n\n${open}\n${link}`,
      attachments,
    });
    await prisma.meeting.updateMany({
      where: stillClaimed,
      data: { deliveryStatus: "SENT", deliveryNextAt: new Date(Date.now() + 60_000) },
    });
  } catch {
    console.error(`[worker] meeting email failed for ${job.id}`);
    const canRetry = job.deliveryAttempts < 2;
    await prisma.meeting.updateMany({
      where: stillClaimed,
      data: {
        deliveryStatus: canRetry ? "PENDING" : "FAILED",
        deliveryNextAt: canRetry ? new Date(Date.now() + 60_000 * (job.deliveryAttempts + 1)) : null,
      },
    });
  }
  return true;
}
