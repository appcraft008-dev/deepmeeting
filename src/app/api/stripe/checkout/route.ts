import { hasFullResults, meetingPaymentsEnabled } from "@/lib/meetingPayments";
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

function getOrigin(req: NextRequest) {
  return (
    req.headers.get("origin") ||
    (req.headers.get("x-forwarded-proto") && req.headers.get("x-forwarded-host")
      ? `${req.headers.get("x-forwarded-proto")}://${req.headers.get("x-forwarded-host")}`
      : null) ||
    "http://localhost:4000"
  );
}

export async function POST(req: NextRequest) {
  if (!meetingPaymentsEnabled()) return NextResponse.json({ error: "checkout unavailable" }, { status: 404 });
  try {
    const body = (await req.json().catch(() => null)) as unknown;
    const payload = body as { meetingId?: unknown } | null;
    const meetingId = typeof payload?.meetingId === "string" ? payload.meetingId : "";

    if (!meetingId) return NextResponse.json({ error: "meetingId required" }, { status: 400 });

    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) return NextResponse.json({ error: "meeting not found" }, { status: 404 });

    // Prevent repeated active sessions.
    if (hasFullResults(meeting.payStatus)) {
      return NextResponse.json({ error: "already paid" }, { status: 409 });
    }

    const stripe = getStripe();
    const origin = getOrigin(req);

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: 399,
            product_data: {
              name: "DeepMeeting (One-time, €3.99)",
            },
          },
        },
      ],
      // Let Stripe send us meetingId via webhook.
      metadata: { meetingId },
      // Popup-friendly success/cancel: close popup and refresh opener.
      success_url: `${origin}/checkout/success?meetingId=${meetingId}`,
      cancel_url: `${origin}/checkout/cancel?meetingId=${meetingId}`,
    });

    await prisma.meeting.update({
      where: { id: meetingId },
      data: { stripeSessionId: session.id },
    });

    return NextResponse.json({ url: session.url });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("POST /api/stripe/checkout failed", e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
