import Stripe from "stripe";
import { prisma } from "./db";
import type { Transcription } from "../generated/prisma/client";

export async function settleTranscription(session: Stripe.Checkout.Session, failed = false) {
  const attempt = session.metadata?.transcriptionAttempt;
  if (!attempt || session.livemode || session.mode !== "payment" || session.currency !== "eur") return;
  await prisma.$transaction(async tx => {
    const row = await tx.transcription.findUnique({ where: { attempt } });
    if (!row || row.paidAt || row.cents !== session.amount_total || !row.cents ||
      row.meetingId !== session.client_reference_id || (row.sessionId && row.sessionId !== session.id)) return;
    const paid = session.status === "complete" && session.payment_status === "paid";
    if (!paid && !failed && session.status !== "expired") return;
    await tx.meeting.update({
      where: { id: row.meetingId, userId: row.userId, status: "QUOTA_PENDING" },
      data: { status: paid ? "UPLOADED" : "QUOTA_REQUIRED" },
    });
    await tx.transcription.update({ where: { attempt }, data: paid
      ? { paidAt: new Date(), sessionId: session.id }
      : { free: 0, month: null, cents: null, attempt: null, sessionId: null } });
  });
}

export async function checkoutTranscription(row: Transcription, cancel: boolean) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith("sk_test_") || !row.attempt || !row.cents) throw new Error("Checkout unavailable");
  const sessions = new Stripe(key).checkout.sessions;
  const url = new URL("/meetings/" + row.meetingId, process.env.NEXTAUTH_URL);
  let session;
  if (row.sessionId) {
    session = await sessions.retrieve(row.sessionId);
  } else {
    session = await sessions.create({
      mode: "payment", client_reference_id: row.meetingId, metadata: { transcriptionAttempt: row.attempt },
      line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: row.cents,
        product_data: { name: "DeepMeeting · Transcription" } } }],
      success_url: url + "?transcription=return", cancel_url: url + "?transcription=cancel",
    }, { idempotencyKey: row.attempt });
    await prisma.transcription.update({ where: { attempt: row.attempt }, data: { sessionId: session.id } });
  }
  if (cancel && session.status === "open") session = await sessions.expire(session.id);
  if (session.status === "open") return session.url;
  await settleTranscription(session);
  return null;
}
