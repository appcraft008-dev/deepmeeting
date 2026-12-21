import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { normalizeMeetingEmail } from "@/lib/meetingLink";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!await requireMeetingAccess(req, id)) {
    return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  }
  const body = await req.json().catch(() => null) as { email?: unknown; resend?: boolean } | null;
  const email = normalizeMeetingEmail(body?.email);
  const resend = body?.resend === true;
  if (!resend && !email) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

  const found = await prisma.meeting.findUnique({ where: { id }, select: {
    trialState: true, resultEmail: true, userId: true, deliveryStatus: true, deliveryNextAt: true, previewExpiresAt: true, status: true, payStatus: true,
  } });
  if (!found) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  if (found.trialState && found.trialState !== "USED") return new Response(null, { status: 409 });
  const now = new Date();
  if (["PREVIEW_EXPIRED", "PREVIEW_LIMIT"].includes(found.status) ||
      (!found.resultEmail && !found.userId && !hasFullResults(found.payStatus) && found.previewExpiresAt && found.previewExpiresAt < now)) {
    return NextResponse.json({ error: "This meeting is no longer available for email delivery." }, { status: 410 });
  }

  if (found.resultEmail && email && found.resultEmail !== email) {
    return NextResponse.json({ error: "Results are already linked to a different email." }, { status: 409 });
  }
  if (resend && !found.resultEmail) return NextResponse.json({ error: "Add an email address first." }, { status: 400 });

  const recipient = found.resultEmail || email;
  const shouldQueue = !found.resultEmail || (resend && ["FAILED", "SENT"].includes(found.deliveryStatus || ""));
  if (shouldQueue) {
    if (resend && found.deliveryNextAt && found.deliveryNextAt > now) {
      return NextResponse.json({ error: "Please wait a minute before sending again." }, { status: 429 });
    }
    const updated = await prisma.meeting.updateMany({
      where: {
        id,
        resultEmail: found.resultEmail,
        deliveryStatus: found.deliveryStatus,
        status: { notIn: ["PREVIEW_EXPIRED", "PREVIEW_LIMIT"] },
      },
      data: { resultEmail: recipient, deliveryStatus: "PENDING", deliveryAttempts: 0, deliveryNextAt: now },
    });
    if (!updated.count) return NextResponse.json({ error: "This delivery has changed. Please refresh." }, { status: 409 });
    return NextResponse.json({ delivery: { email: recipient, status: "PENDING" } });
  }
  return NextResponse.json({ delivery: { email: recipient, status: found.deliveryStatus } });
}
