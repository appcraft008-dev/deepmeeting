import type { Prisma } from "../generated/prisma/client";

export function quoteMinutes(minutes: number, monthly: number, used: number, rate: number | null, now: Date) {
  const free = Math.min(minutes, Math.max(0, monthly - used));
  const extra = minutes - free;
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { minutes, monthly, free, extra, month: now.toISOString().slice(0, 7),
    reset: reset.toISOString(), cents: extra && rate ? extra * rate : null };
}

export async function availableQuota(db: Prisma.TransactionClient, userId: string) {
  const account = await db.transcriptionQuota.findUnique({ where: { userId } });
  if (!account) return null;
  const now = new Date();
  const used = await db.transcription.aggregate({
    where: { userId, releasedAt: null, month: now.toISOString().slice(0, 7) }, _sum: { free: true },
  });
  const enabled = process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") && process.env.STRIPE_WEBHOOK_SECRET && process.env.NEXTAUTH_URL;
  return { free: Math.max(0, account.monthlyMinutes - (used._sum.free ?? 0)), monthly: account.monthlyMinutes,
    rate: enabled ? account.centsPerMinute : null, month: now.toISOString().slice(0, 7) };
}

export async function currentQuote(db: Prisma.TransactionClient, userId: string, minutes: number) {
  const account = await availableQuota(db, userId);
  if (!account) throw new Error("Quota unavailable");
  return quoteMinutes(minutes, account.monthly, account.monthly - account.free, account.rate, new Date(account.month + "-01T00:00:00Z"));
}
