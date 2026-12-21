import Stripe from "stripe";
import { prisma } from "./db";
import type { Transcription } from "../generated/prisma/client";

export async function settleTranscription(session: Stripe.Checkout.Session, failed = false) {
  const attempt = session.metadata?.transcriptionAttempt;
  if (!attempt || session.livemode || session.mode !== "payment" || session.currency !== "eur") return;
  await prisma.$transaction(async tx => {
    const row = await tx.transcription.findUnique({ where: { attempt } });
    if (!row || row.paidAt || !row.cents ||
      row.meetingId !== session.client_reference_id || (row.sessionId && row.sessionId !== session.id)) return;
    const group = row.batchId ? { batchId: row.batchId, userId: row.userId } : { meetingId: row.meetingId };
    const rows = await tx.transcription.findMany({ where: group });
    if (rows.reduce((sum, r) => sum + (r.cents ?? 0), 0) !== session.amount_total) return;
    const paid = session.status === "complete" && session.payment_status === "paid";
    if (!paid && !failed && session.status !== "expired") return;
    const changed = await tx.meeting.updateMany({
      where: { id: { in: rows.map(r => r.meetingId) }, userId: row.userId, status: "QUOTA_PENDING" },
      data: { status: paid ? "UPLOADED" : "QUOTA_REQUIRED" },
    });
    if (changed.count !== rows.length) throw new Error("Incomplete payment group");
    await tx.transcription.updateMany({ where: group, data: paid
      ? { paidAt: new Date() }
      : { free: 0, month: null, cents: null, attempt: null, sessionId: null, batchId: null } });
    if (paid) await tx.transcription.update({ where: { attempt }, data: { sessionId: session.id } });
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
    const cents = row.batchId ? (await prisma.transcription.aggregate({
      where: { batchId: row.batchId, userId: row.userId }, _sum: { cents: true },
    }))._sum.cents! : row.cents;
    session = await sessions.create({
      mode: "payment", client_reference_id: row.meetingId, metadata: { transcriptionAttempt: row.attempt },
      line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: cents,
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
