import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { normalizeMeetingEmail } from "@/lib/meetingLink";
import { hasFullResults } from "@/lib/meetingPayments";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const headers = { "Cache-Control": "private, no-store" };
  const link = await prisma.meetingShare.findUnique({
    where: { id: token },
    select: { ownerId: true, recipient: true, expiresAt: true, revokedAt: true, revision: true,
      meeting: { select: { userId: true, payStatus: true, archivedAt: true } } },
  });
  if (!link || link.meeting.archivedAt || link.revokedAt || link.expiresAt <= new Date() || link.ownerId !== link.meeting.userId ||
      !hasFullResults(link.meeting.payStatus)) return new Response(null, { status: 410, headers });

  const user = (await auth())?.user;
  if (!user?.emailVerified || normalizeMeetingEmail(user.email) !== link.recipient) {
    return new Response(null, { status: user ? 403 : 401, headers });
  }
  const snapshot = await prisma.meetingShare.findUnique({
    where: { id: token, revokedAt: null, revision: link.revision, expiresAt: { gt: new Date() } },
    select: { title: true, content: true, kind: true, expiresAt: true },
  });
  return snapshot ? Response.json(snapshot, { headers }) : new Response(null, { status: 410, headers });
}
