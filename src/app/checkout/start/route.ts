import { hasFullResults, meetingPaymentsEnabled } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import Stripe from "stripe";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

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

// Popup-friendly checkout start endpoint.
// Open this URL in a new window; it will create a Stripe Checkout Session and redirect to Stripe.
export async function GET(req: NextRequest) {
  if (!meetingPaymentsEnabled()) return NextResponse.json({ error: "checkout unavailable" }, { status: 404 });
  try {
    const meetingId = req.nextUrl.searchParams.get("meetingId") || "";
    if (!meetingId) return NextResponse.json({ error: "meetingId required" }, { status: 400 });
    if (!await requireMeetingAccess(req, meetingId)) {
      return NextResponse.json({ error: "meeting not found" }, { status: 404 });
    }

    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) return NextResponse.json({ error: "meeting not found" }, { status: 404 });
    if (hasFullResults(meeting.payStatus)) {
      return NextResponse.redirect(`${getOrigin(req)}/meetings/${meetingId}?paid=1`);
    }

    // Preview TTL enforcement: do not allow paying for an expired preview meeting.
    // User must upload again to restart the preview/pay flow.
    if (meeting.status === "PREVIEW_EXPIRED") {
      return NextResponse.redirect(`${getOrigin(req)}/meetings/${meetingId}?canceled=1&reason=preview_expired`);
    }
    if (meeting.status === "PREVIEW_LIMIT") {
      return NextResponse.redirect(`${getOrigin(req)}/meetings/${meetingId}?canceled=1&reason=preview_limit`);
    }
    if (!meeting.resultEmail && !meeting.userId && meeting.previewExpiresAt && meeting.previewExpiresAt.getTime() < Date.now()) {
      return NextResponse.redirect(`${getOrigin(req)}/meetings/${meetingId}?canceled=1&reason=preview_expired`);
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
      metadata: { meetingId },
      success_url: `${origin}/checkout/success?meetingId=${meetingId}`,
      cancel_url: `${origin}/checkout/cancel?meetingId=${meetingId}`,
    });

    await prisma.meeting.update({ where: { id: meetingId }, data: { stripeSessionId: session.id } });

    // Redirect the popup window to Stripe
    return NextResponse.redirect(session.url || `${origin}/meetings/${meetingId}?canceled=1`);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("GET /checkout/start failed", e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
