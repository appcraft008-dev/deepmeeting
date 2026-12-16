import { fullMeetingStatuses } from "@/lib/meetingPayments";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { sendDeepMeetingMail } from "@/lib/mail";
import { createMeetingToken, meetingLinkAge, siteOrigin } from "@/lib/meetingLink";
import { formatMinutesTime, minutesExportText } from "@/lib/minutesBlocks";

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
    const transcript = segments.filter((segment) => segment.text?.trim()).map((segment) => {
      const speaker = segment.nameEdited || segment.speakerEdited || segment.speakerRaw;
      return `[${formatMinutesTime(segment.startSec)}–${formatMinutesTime(segment.endSec)}] ${speaker}\n${segment.text.trim()}`;
    }).join("\n\n");
    if (!transcript) throw new Error("Transcript is empty.");

    const token = createMeetingToken(job.id, job.resultEmail, Date.now() + meetingLinkAge * 1000);
    const link = `${siteOrigin()}/meetings/${job.id}/open?token=${encodeURIComponent(token)}`;
    const isChinese = minutes.outputLang.startsWith("zh");
    const heading = isChinese
      ? isPreview ? "会议纪要预览（前 5 分钟）" : "会议纪要"
      : isPreview ? "Meeting minutes preview (first 5 minutes)" : "Meeting minutes";
    const attached = isChinese
      ? isPreview ? "逐字稿预览见附件。" : "完整逐字稿见附件。"
      : isPreview ? "The transcript preview is attached." : "The full transcript is attached.";
    const open = isChinese ? "查看会议与逐字稿" : "Open meeting and transcript";
    await sendDeepMeetingMail({
      to: job.resultEmail,
      subject: `DeepMeeting · ${job.title.replace(/[\r\n]/g, " ")}`,
      text: `${heading}\n\n${minutesExportText(minutes.minutesText)}\n\n${attached}\n${open}\n${link}`,
      attachments: [{
        filename: isPreview ? "transcript-preview.txt" : "transcript.txt",
        content: Buffer.from(`${job.title}\n\n${transcript}\n`, "utf8"),
        contentType: "text/plain; charset=utf-8",
      }],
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
