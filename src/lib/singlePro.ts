import type Stripe from "stripe";
import type { Prisma } from "../generated/prisma/client";
import { balance, testBillingKey } from "./billing";
import { prisma } from "./db";
import { meetingPaymentsEnabled } from "./meetingPayments";
import { eligibleForTrial } from "./proTrial";

export async function proOffer(db: Prisma.TransactionClient, id: string, userId: string) {
  const meeting = await db.meeting.findUnique({
    where: { id, userId, archivedAt: null, payStatus: "FREE", status: "BRIEF_READY",
      NOT: { transcription: { prefix: true } } },
    select: { trialState: true, minutes: { select: { revision: true } },
      transcript: { select: { rawJson: true } }, user: { select: { proTrial: true } } },
  });
  const raw = meeting?.transcript?.rawJson as { durationSec?: number } | undefined;
  if (!meeting?.minutes || !eligibleForTrial(raw,Number.MAX_SAFE_INTEGER)) return null;
  const details = { revision: meeting.minutes.revision, seconds: raw!.durationSec! };
  if (meeting.trialState === "PRO_RETRY") return { ...details, action: "retry", cents: 0 };
  if (!testBillingKey()) return null;
  if (meeting.trialState === "PRO_PENDING") return { ...details, action: "resume", cents: 0 };
  const price = process.env.DM_TEST_SINGLE_PRO_CENTS ?? "";
  if (meetingPaymentsEnabled() || !/^(?:0|[5-9]\d|[1-9]\d{2,7})$/.test(price) ||
      !["BRIEF","LATER","FAILED"].includes(meeting.trialState ?? "")) return null;
  const grant = meeting.user?.proTrial;
  if (grant && !grant.usedAt && eligibleForTrial(raw,grant.maxSeconds)) return null;
  if (await balance(db,userId)) return null;
  return { ...details, action: "buy", cents: Number(price) };
}

export async function settlePro(session: Stripe.Checkout.Session, failed = false) {
  const id = session.metadata?.singlePro;
  if (!id || !testBillingKey() || session.livemode !== false || session.mode !== "payment" ||
      session.currency !== "eur" || session.amount_total == null || !session.id.startsWith("cs_test_")) return;
  const paid = session.status === "complete" && (session.payment_status === "paid" ||
    (session.amount_total === 0 && session.payment_status === "no_payment_required"));
  if (!paid && session.status !== "expired" && !failed) return;
  const now = new Date();
  await prisma.$transaction(async tx => {
    const recorded = await tx.meetingCheckout.updateMany({
      where: { sessionId: session.id, meetingId: id, euroCents: session.amount_total, confirmedAt: null, failedAt: null },
      data: paid ? { confirmedAt: now } : { failedAt: now },
    });
    if (!recorded.count) return;
    await tx.meeting.update({
      where: { id, stripeSessionId: session.id, trialState: "PRO_PENDING", status: "BRIEF_READY", payStatus: "FREE" },
      data: { minutes: { update: { revision: { increment: 1 } } },
        ...(paid ? { status: "MINUTES_QUEUED", trialState: "PRO_PAID" } : { trialState: "BRIEF", stripeSessionId: null }) },
    });
  });
}
