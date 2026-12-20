import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { normalizeMeetingEmail } from "@/lib/meetingLink";
import { fullMeetingStatuses } from "@/lib/meetingPayments";
import { shareText } from "@/lib/meetingShare";

type Context = { params: Promise<{ id: string }> };
const missing = () => new Response(null, { status: 404 });
const conflict = () => new Response(null, { status: 409 });

async function source(ctx: Context) {
  const { id } = await ctx.params;
  const ownerId = (await auth())?.user?.id;
  if (!ownerId) return null;
  const meeting = await prisma.meeting.findUnique({
    where: { id, userId: ownerId, archivedAt: null, status: "DONE", payStatus: { in: fullMeetingStatuses } },
    select: { title: true, minutes: { select: { minutesText: true, briefText: true, minutesJson: true } } },
  });
  const doc = meeting?.minutes?.minutesJson as { preview?: boolean; partialTranscript?: boolean } | null;
  if (!meeting?.minutes || doc?.preview || doc?.partialTranscript) return null;
  return { meetingId: id, ownerId, title: meeting.title,
    minutes: shareText(meeting.minutes.minutesText), brief: shareText(meeting.minutes.briefText) };
}

export async function GET(_req: Request, ctx: Context) {
  const current = await source(ctx);
  if (!current) return missing();
  const links = await prisma.meetingShare.findMany({
    where: { ownerId: current.ownerId, meetingId: current.meetingId, expiresAt: { gt: new Date() }, revokedAt: null },
    orderBy: { expiresAt: "desc" },
  });
  return Response.json(links.map(({ id, recipient, kind, expiresAt, revision, title, content }) => ({
    id, recipient, kind, expiresAt, revision,
    changed: title !== current.title || content !== (kind === "brief" ? current.brief : current.minutes),
  })), { headers: { "Cache-Control": "private, no-store" } });
}

async function publish(req: Request, ctx: Context, update: boolean) {
  const current = await source(ctx);
  if (!current) return missing();
  const body = await req.json().catch(() => null);
  const recipient = normalizeMeetingEmail(body?.recipient);
  if (!recipient || (body.kind !== "brief" && body.kind !== "minutes")) return new Response(null, { status: 400 });
  const content = body.kind === "brief" ? current.brief : current.minutes;
  if (!content || body.title !== current.title || body.content !== content) return conflict();

  const { meetingId, ownerId, title } = current;
  const now = new Date();
  const scope = { meetingId, ownerId, recipient, kind: body.kind };
  if (update) {
    if (typeof body.id !== "string" || !Number.isSafeInteger(body.revision)) return conflict();
    const result = await prisma.meetingShare.updateMany({
      where: { ...scope, id: body.id, revision: body.revision, revokedAt: null, expiresAt: { gt: now } },
      data: { title, content, revision: { increment: 1 } },
    });
    if (!result.count) return conflict();
    return Response.json({ id: body.id });
  }
  const link = await prisma.meetingShare.create({
    data: { ...scope, title, content, expiresAt: new Date(now.getTime() + 7 * 86400000) },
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
