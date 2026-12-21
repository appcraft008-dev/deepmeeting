import { settleTranscription } from "@/lib/transcriptionCheckout";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import Stripe from "stripe";
import { prisma } from "@/lib/db";

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is missing");
  return new Stripe(key);
}

export async function POST(req: NextRequest) {
  const stripe = getStripe();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ error: "STRIPE_WEBHOOK_SECRET is missing" }, { status: 500 });
  }

  const sig = req.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "missing stripe-signature" }, { status: 400 });

  let event: Stripe.Event;
  try {
    const raw = await req.text();
    event = stripe.webhooks.constructEvent(raw, sig, webhookSecret);
  } catch (err) {
    console.error("stripe webhook signature verification failed", err);
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object;
      if (session.metadata?.transcriptionAttempt) {
        await settleTranscription(session, event.type === "checkout.session.async_payment_failed");
        return NextResponse.json({ received: true });
      }
    }
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const meetingId = session.metadata?.meetingId;
      if (meetingId) {
        await prisma.meeting.update({
          where: { id: meetingId },
          data: {
            payStatus: "PAID",
            paidAt: new Date(),
            stripeSessionId: session.id,
          },
        });
      }
    }

    return NextResponse.json({ received: true });
  } catch (e) {
    console.error("stripe webhook handler failed", e);
    return NextResponse.json({ error: "handler error" }, { status: 500 });
  }
}
