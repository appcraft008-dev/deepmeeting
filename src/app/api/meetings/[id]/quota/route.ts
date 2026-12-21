import { meetingAudioExpiresAt } from "@/lib/meetingPayments";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { currentQuote } from "@/lib/transcriptionQuota";
import { checkoutTranscription } from "@/lib/transcriptionCheckout";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null, { status: 401 });
  const input = await request.json().catch(() => null);
  if (!["prefix", "full", "cancel", "resume"].includes(input?.action)) return new Response(null, { status: 400 });
  const row = await prisma.$transaction(async tx => {
    const item = await tx.transcription.findFirst({ where: {
      meetingId: id, userId, meeting: { userId, archivedAt: null, status: { in: ["QUOTA_REQUIRED", "QUOTA_PENDING"] } },
    }, include: { meeting: { select: { payStatus: true, createdAt: true, paidAt: true } } } });
    if (!item || (meetingAudioExpiresAt(item.meeting)?.getTime() ?? 0) <= Date.now()) return null;
    if (item.batchId && item.batchId !== id) {
      if (input.action !== "resume") return null;
      return tx.transcription.findFirst({ where: { meetingId: item.batchId, userId, attempt: { not: null } } });
    }
    if (item.attempt) return ["cancel", "resume"].includes(input.action) ? item : null;
    const quote = await currentQuote(tx, userId, item.minutes);
    const { month, free, cents, extra } = quote;
    const prefix = input.action === "prefix";
    if ((!prefix && input.action !== "full") || (prefix && (!free || !extra)) || (!prefix && extra && !cents) ||
        input.free !== free || input.month !== month || input.cents !== cents) return null;
    const attempt = !prefix && extra ? crypto.randomUUID() : null;
    await tx.meeting.update({ where: { id, status: "QUOTA_REQUIRED" }, data: { status: attempt ? "QUOTA_PENDING" : "UPLOADED" } });
    return tx.transcription.update({
      where: { meetingId: id }, data: { month, free, prefix, attempt, cents: attempt ? cents : null },
    });
  });
  if (!row) return new Response(null, { status: 409 });
  if (!row.attempt) return Response.json({ ok: true });
  try {
    const url = await checkoutTranscription(row, input.action === "cancel");
    return Response.json({ url });
  } catch {
    // A transport error cannot prove that the payment failed.
    return new Response(null, { status: 503 });
  }
}
