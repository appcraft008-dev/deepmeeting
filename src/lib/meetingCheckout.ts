import type Stripe from "stripe";
import { prisma } from "./db";

const meetingPriceCents = 399;

export async function checkoutUrl(stripe: Stripe, meeting: { id: string; stripeSessionId: string | null }, origin: string) {
  const { id: meetingId, stripeSessionId: previous } = meeting;
  if (previous) {
    const session = await stripe.checkout.sessions.retrieve(previous);
    if (session.metadata?.meetingId !== meetingId) throw new Error("Checkout does not match meeting");
    if (session.payment_status === "paid") {
      await confirmCheckout(session, meetingId);
      return origin + "/meetings/" + meetingId;
    }
    if (session.status === "open" && session.url) return session.url;
    if (session.status !== "expired") {
      const checkout = await prisma.meetingCheckout.findUnique({ where: { sessionId: previous } });
      if (!checkout?.failedAt) return origin + "/meetings/" + meetingId;
    }
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "eur", unit_amount: meetingPriceCents,
        product_data: { name: "DeepMeeting (One-time, €3.99)" },
      },
    }],
    metadata: { meetingId },
    success_url: `${origin}/checkout/success?meetingId=${meetingId}`,
    cancel_url: `${origin}/checkout/cancel?meetingId=${meetingId}`,
  }, { idempotencyKey: `meeting:${meetingId}:${previous || "first"}` });
  if (!session.url) throw new Error("Checkout URL unavailable");

  // Only expose the checkout that won the race to replace the preceding session.
  const active = await prisma.$transaction(async tx => {
    const saved = await tx.meeting.updateMany({
      where: { id: meetingId, payStatus: "UNPAID", stripeSessionId: previous },
      data: { stripeSessionId: session.id },
    });
    if (saved.count) {
      await tx.meetingCheckout.create({ data: { sessionId: session.id, meetingId } });
      return true;
    }
    return !!await tx.meeting.findFirst({
      where: { id: meetingId, payStatus: "UNPAID", stripeSessionId: session.id }, select: { id: true },
    });
  });
  return active ? session.url : origin + "/meetings/" + meetingId;
}

// Call only after Stripe signature verification or a server-side session lookup.
export async function confirmCheckout(session: Stripe.Checkout.Session, meetingId: string) {
  if (!session.id || !meetingId || session.metadata?.meetingId !== meetingId || session.mode !== "payment" ||
      session.payment_status !== "paid" || session.currency !== "eur" ||
      session.amount_total !== meetingPriceCents) return false;

  const confirmedAt = new Date();
  const euroCents = session.amount_total;
  return prisma.$transaction(async tx => {
    const recorded = await tx.meetingCheckout.updateMany({
      where: { sessionId: session.id, meetingId, confirmedAt: null },
      data: { euroCents, confirmedAt },
    });
    if (!recorded.count) return false;
    await tx.meeting.updateMany({
      where: { id: meetingId, payStatus: "UNPAID" },
      data: { payStatus: "PAID", stripeSessionId: session.id, paidAt: confirmedAt },
    });
    return true;
  });
}
