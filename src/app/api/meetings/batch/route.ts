import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { canPayTopUp, allocateBatch } from "@/lib/batch";
import { availableQuota } from "@/lib/transcriptionQuota";
import { checkoutTranscription } from "@/lib/transcriptionCheckout";
import { meetingAudioExpiresAt, meetingPaymentsEnabled } from "@/lib/meetingPayments";

export async function POST(request: Request) {
  const userId = (await auth())?.user?.id;
  const input = await request.json().catch(() => null);
  if (!userId || input?.owner !== userId || meetingPaymentsEnabled()) return new Response(null, { status: 401 });
  const ids: string[] = input.ids;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length)
    return new Response(null, { status: 400 });

  const result = await prisma.$transaction(async tx => {
    const balance = await availableQuota(tx, userId);
    if (!balance) return null;
    const rows = await tx.transcription.findMany({
      where: { userId, meetingId: { in: ids }, month: null, meeting: { userId, archivedAt: null, status: "QUOTA_REQUIRED" } },
      include: { meeting: { select: { payStatus: true, createdAt: true, paidAt: true } } },
    });
    if (rows.length !== ids.length || rows.some(r => (meetingAudioExpiresAt(r.meeting)?.getTime() ?? 0) <= Date.now())) return null;
    const byId = new Map(rows.map(r => [r.meetingId, r.minutes]));
    const minutes = ids.map(id => byId.get(id)!);
    const parts = allocateBatch(minutes, balance);
    const paid = parts.some(p => p.extra);
    if (balance.month !== input.month || balance.free !== input.free || balance.rate !== input.rate ||
        JSON.stringify(minutes) !== JSON.stringify(input.minutes) || (paid && !canPayTopUp(parts.reduce((sum,p)=>sum+p.extra,0), balance.rate))) return { balance, minutes };
    const batchId = ids[ids.length - 1];
    await tx.meeting.updateMany({ where: { id: { in: ids }, userId }, data: { status: paid ? "QUOTA_PENDING" : "UPLOADED" } });
    for (const [i, meetingId] of ids.entries()) {
      const { free, cents } = parts[i];
      await tx.transcription.update({ where: { meetingId, month: null }, data: {
        batchId, month: balance.month, free, cents, attempt: paid && meetingId === batchId ? crypto.randomUUID() : null,
      } });
    }
    return { head: await tx.transcription.findUniqueOrThrow({ where: { meetingId: batchId } }) };
  });
  if (!result) return new Response(null, { status: 409 });
  if (!result.head) return Response.json(result, { status: 409 });
  if (!result.head.attempt) return Response.json({ url: "/my-meetings" });
  try {
    return Response.json({ url: await checkoutTranscription(result.head, false) });
  } catch {
    return Response.json({ url: "/meetings/" + result.head.meetingId });
  }
}
