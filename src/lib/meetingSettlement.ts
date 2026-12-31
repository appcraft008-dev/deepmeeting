import Stripe from "stripe";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "./db";

// Only count a failed claim after the worker has atomically returned it to the brief.
export async function singleProFailed(tx: Prisma.TransactionClient, meetingId: string, sessionId: string) {
  const checkout = await tx.meetingCheckout.update({
    where: { sessionId, meetingId, confirmedAt: { not: null }, failedAt: null },
    data: { failures: { increment: 1 } },
  });
  // A no-cost order retains free retry. Never refund a delivered transcription top-up.
  if (!checkout.euroCents || checkout.failures < 3) return;
  await tx.meeting.update({
    where: { id: meetingId, stripeSessionId: sessionId, trialState: "PRO_RETRY" },
    data: { trialState: "PRO_REFUND", refund: { create: {
      sessionId, cents: checkout.euroCents, state: "QUEUED", nextAttempt: new Date(),
    } } },
  });
}

// Only first delivery is eligible. A later edit or regeneration cannot undo a delivered result.
export async function processingFailed(id: string, error: string) {
  await prisma.$transaction(async tx => {
    const m = await tx.meeting.findUniqueOrThrow({ where: { id }, include: {
      transcription: true, minutes: { select: { minutesJson: true } },
    } });
    if (!["TRANSCRIBING","NORMALIZING","REPAIRING","TRANSCRIBED","GENERATING","SUMMARIZING"].includes(m.status)) return;
    const allocation = m.transcription;
    const checkout = m.payStatus === "PAID" && m.stripeSessionId?.startsWith("cs_test_") &&
      process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") && (!m.minutes || (m.minutes.minutesJson as { preview?: boolean } | null)?.preview)
      ? await tx.meetingCheckout.findFirst({ where: { meetingId: id, sessionId: m.stripeSessionId, confirmedAt: { not: null } } }) : null;
    const source = allocation?.month && !allocation.releasedAt && !m.minutes ? allocation : checkout;
    const retry = error.startsWith("minutes generation failed:") ? "MINUTES_QUEUED" : "UPLOADED";
    const status = !source || source.failures === 1 ? "ERROR" : source.failures === 0 ? retry : "FAILED";
    await tx.meeting.update({ where: { id, status: m.status }, data: { status, error: status === retry ? null : error } });
    if (!source) return;
    if (allocation) {
      await tx.transcription.update({ where: { meetingId: id }, data: {
        failures: { increment: 1 }, ...(status === "FAILED" && { releasedAt: new Date() }),
      } });
    } else if (checkout) {
      await tx.meetingCheckout.update({ where: { sessionId: checkout.sessionId }, data: { failures: { increment: 1 } } });
    }
    const cents = checkout?.euroCents ?? allocation?.cents;
    if (status !== "FAILED" || !cents) return;
    const sessionId = source.sessionId ?? (allocation?.batchId && (await tx.transcription.findUnique({
      where: { meetingId: allocation.batchId },
    }))?.sessionId);
    if (!sessionId || (allocation && !allocation.paidAt)) throw new Error("Missing confirmed payment");
    await tx.meetingRefund.create({ data: { meetingId: id, sessionId, cents, state: "QUEUED", nextAttempt: new Date() } });
  });
}

export async function recordRefund(refund: Stripe.Refund, submitted = false) {
  const meetingId = refund.metadata?.refundMeeting;
  if (!meetingId || refund.currency !== "eur" || !refund.id) return;
  const state = refund.status === "succeeded" ? "SUCCEEDED" : refund.status === "pending" ? "PENDING" : "REVIEW";
  await prisma.$transaction(async tx => {
    const saved = await tx.meetingRefund.updateMany({
      where: { meetingId, cents: refund.amount, state: { not: "SUCCEEDED" },
        OR: [{ refundId: refund.id }, ...(submitted ? [{ refundId: null, state: "QUEUED" }] : [])] },
      data: { state, refundId: refund.id, nextAttempt: new Date(Date.now() + 60000) },
    });
    if (saved.count && state === "SUCCEEDED") await tx.meeting.updateMany({
      where: { id: meetingId, payStatus: "PAID", status: "FAILED" }, data: { payStatus: "REFUNDED" },
    });
  });
}

export async function processRefund() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith("sk_test_")) return false;
  const now = new Date();
  const due = { state: { in: ["QUEUED","PENDING"] }, nextAttempt: { lte: now } };
  const row = await prisma.meetingRefund.findFirst({ where: due, orderBy: { nextAttempt: "asc" } });
  if (!row) return false;
  const { meetingId, sessionId, cents, refundId } = row;
  const claim = await prisma.meetingRefund.updateMany({ where: { meetingId, ...due },
    data: { nextAttempt: new Date(now.getTime() + 60000) } });
  if (!claim.count) return false;
  const stripe = new Stripe(key);
  if (refundId) {
    await recordRefund(await stripe.refunds.retrieve(refundId));
    return true;
  }
  // Do not reissue an uncertain request beyond the provider idempotency window.
  if (now.getTime() - row.createdAt.getTime() >= 23 * 3600000) {
    await prisma.meetingRefund.updateMany({ where: { meetingId, state: "QUEUED" }, data: { state: "REVIEW" } });
    return true;
  }
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.livemode !== false || session.id !== sessionId || session.currency !== "eur" ||
    session.payment_status !== "paid" || typeof session.payment_intent !== "string" ||
    !session.amount_total || cents > session.amount_total) throw new Error("Cannot verify refund payment");
  const refund = await stripe.refunds.create({
    payment_intent: session.payment_intent, amount: cents, metadata: { refundMeeting: meetingId },
  }, { idempotencyKey: "refund:" + meetingId });
  await recordRefund(refund, true);
  return true;
}
