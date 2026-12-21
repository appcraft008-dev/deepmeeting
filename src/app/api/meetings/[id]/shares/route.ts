import { shareDurations } from "@/lib/readingPreferences";
import copy from "@/app/share/shareCopy.json";
import { systemLanguage } from "@/lib/workspaceLanguage";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { normalizeMeetingEmail, siteOrigin } from "@/lib/meetingLink";
import { fullMeetingStatuses, meetingAudioExpiresAt } from "@/lib/meetingPayments";
import { composeTranscriptView } from "@/lib/composeTranscriptView";
import { sendDeepMeetingMail } from "@/lib/mail";
import { shareText, transcriptText } from "@/lib/meetingShare";

type Context = { params: Promise<{ id: string }> };
const missing = () => new Response(null, { status: 404 });
const conflict = () => new Response(null, { status: 409 });

async function source(ctx: Context) {
  const { id } = await ctx.params;
  const ownerId = (await auth())?.user?.id;
  if (!ownerId) return null;
  const meeting = await prisma.meeting.findUnique({
    where: { id, userId: ownerId, archivedAt: null, status: { in: ["DONE","BRIEF_READY"] }, payStatus: { in: fullMeetingStatuses } },
    select: { title: true, status: true, payStatus: true, createdAt: true, paidAt: true, transcript: { select: { id: true } }, minutes: { select: { minutesText: true, briefText: true, minutesJson: true } } },
  });
  const doc = meeting?.minutes?.minutesJson as { preview?: boolean; partialTranscript?: boolean } | null;
  if (!meeting?.minutes || doc?.preview || doc?.partialTranscript) return null;
  const audioExpires = meetingAudioExpiresAt(meeting);
  const transcript = meeting.transcript ? transcriptText((await composeTranscriptView(id)).segments) : "";
  return { transcript, audioAvailable: !!audioExpires && audioExpires > new Date(), meetingId: id, ownerId, title: meeting.title,
    minutes: meeting.status === "DONE" ? shareText(meeting.minutes.minutesText) : "", brief: shareText(meeting.minutes.briefText) };
}

export async function GET(_req: Request, ctx: Context) {
  const current = await source(ctx);
  if (!current) return missing();
  const links = await prisma.meetingShare.findMany({
    where: { ownerId: current.ownerId, meetingId: current.meetingId, expiresAt: { gt: new Date() }, revokedAt: null },
    orderBy: { expiresAt: "desc" },
  });
  return Response.json(links.map(({ id, recipient, kind, expiresAt, revision, title, content, publicRead, audio, download, transcript }) => {
    const changed = title !== current.title || content !== (kind === "brief" ? current.brief : current.minutes) ||
      (transcript !== null && transcript !== current.transcript);
    return { id, recipient, kind, expiresAt, revision, changed, publicRead, audio, download, transcript,
      previous: changed ? { title, content } : undefined };
  }), { headers: { "Cache-Control": "private, no-store", "X-Public-Shares": String(process.env.DEEPMEETING_PUBLIC_SHARES === "true") } });
}

async function publish(req: Request, ctx: Context, update: boolean) {
  const current = await source(ctx);
  if (!current) return missing();
  const body = await req.json().catch(() => null);
  const publicRead = body?.publicRead === true;
  if (publicRead && process.env.DEEPMEETING_PUBLIC_SHARES !== "true") return conflict();
  const recipient = publicRead ? "" : normalizeMeetingEmail(body?.recipient);
  if (recipient === null || (body.kind !== "brief" && body.kind !== "minutes")) return new Response(null, { status: 400 });
  const content = body.kind === "brief" ? current.brief : current.minutes;
  if (!content || body.title !== current.title || body.content !== content) return conflict();

  const { meetingId, ownerId, title } = current;
  const now = new Date();
  const audio = body.audio === true, download = body.download === true;
  const transcript = body.transcript ?? null;
  if (transcript !== null && (!current.transcript || transcript !== current.transcript)) return conflict();
  const scope = { meetingId, ownerId, recipient, kind: body.kind, publicRead, audio, download };
  if (update) {
    if (typeof body.id !== "string" || !Number.isSafeInteger(body.revision)) return conflict();
    const result = await prisma.meetingShare.updateMany({
      where: { ...scope, id: body.id, revision: body.revision, revokedAt: null, expiresAt: { gt: now },
        transcript: transcript === null ? null : { not: null },
        OR: [{ title: { not: title } }, { content: { not: content } }, ...(transcript ? [{ transcript: { not: transcript } }] : [])] },
      data: { title, content, transcript, revision: { increment: 1 } },
    });
    if (!result.count) return conflict();
    let notified = false;
    if (body.notify === true && !publicRead && await prisma.meetingShare.findFirst({
      where: { ...scope, id: body.id, revision: body.revision + 1, revokedAt: null, expiresAt: { gt: new Date() },
        meeting: { userId: ownerId, archivedAt: null, payStatus: { in: fullMeetingStatuses } } },
      select: { id: true },
    })) {
      try {
        const t = copy[systemLanguage(typeof body.lang === "string" ? body.lang : "en")];
        await sendDeepMeetingMail({ to: recipient, subject: "DeepMeeting · " + t.mailUpdate,
          text: t.mailUpdate + "\n" + siteOrigin() + "/share/" + body.id });
        notified = true;
      } catch { /* The new snapshot is already committed. */ }
    }
    return Response.json({ id: body.id, notified });
  }
  const days = body.days === undefined ? 7 : body.days;
  if (!shareDurations.includes(days)) return new Response(null, { status: 400 });
  if (audio && !current.audioAvailable) return conflict();
  const link = await prisma.meetingShare.create({
    data: { ...scope, title, content, transcript, expiresAt: new Date(now.getTime() + days * 86400000) },
    select: { id: true },
  });
  return Response.json(link, { status: 201 });
}

export function POST(req: Request, ctx: Context) { return publish(req, ctx, false); }
export function PATCH(req: Request, ctx: Context) { return publish(req, ctx, true); }

export async function DELETE(req: Request, ctx: Context) {
  const { id: meetingId } = await ctx.params;
  const ownerId = (await auth())?.user?.id;
  const body = await req.json().catch(() => null);
  if (!ownerId || typeof body?.id !== "string") return missing();
  const result = await prisma.meetingShare.updateMany({
    where: { id: body.id, meetingId, ownerId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count ? new Response(null, { status: 204 }) : missing();
}

// Restriction is separate from publishing. Never expand permissions or replace an invite.
export async function PUT(req: Request, ctx: Context) {
  const { id: meetingId } = await ctx.params;
  const ownerId = (await auth())?.user?.id;
  const body = await req.json().catch(() => null);
  if (!ownerId || typeof body?.id !== "string" || !Number.isSafeInteger(body.revision)) return missing();
  const recipient = normalizeMeetingEmail(body.recipient);
  if (!recipient && body.remove !== "audio" && body.remove !== "download" && body.remove !== "transcript") return conflict();
  const result = await prisma.meetingShare.updateMany({
    where: { id: body.id, meetingId, ownerId, revision: body.revision, revokedAt: null, expiresAt: { gt: new Date() },
      meeting: { userId: ownerId, archivedAt: null }, ...(recipient && { publicRead: true }) },
    data: { revision: { increment: 1 }, ...(recipient ? { publicRead: false, recipient } :
      body.remove === "transcript" ? { transcript: null } : body.remove === "audio" ? { audio: false } : { download: false }) },
  });
  return result.count ? new Response(null, { status: 204 }) : conflict();
}
