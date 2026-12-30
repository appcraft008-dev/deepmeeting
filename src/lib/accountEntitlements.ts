import type { Prisma } from "../generated/prisma/client";
import { meetingPaymentsEnabled } from "./meetingPayments";

export function enrollmentEnabled() {
  return process.env.DM_ENTITLEMENTS_ENABLED === "true" && !meetingPaymentsEnabled();
}

// Only called for verified identities. Never replace a pilot grant or reset a reservation.
export async function enroll(tx: Prisma.TransactionClient, userId: string) {
  await tx.transcriptionQuota.upsert({
    where: { userId }, create: { userId, monthlyMinutes: 300 }, update: {},
  });
  await tx.proTrial.upsert({
    where: { userId }, create: { userId, maxSeconds: 3600 }, update: {},
  });
}
