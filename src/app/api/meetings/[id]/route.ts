import { getPartialTranscript } from "@/lib/partialTranscript";
import { hasFullResults, meetingAudioExpiresAt, meetingPaymentsEnabled } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  // First fetch
  let meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true, minutes: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  // Fallback unlock path:
  // When user returns from Stripe with ?paid=1 but webhook forwarding is down,
  // verify the Checkout Session and mark PAID.
  const paidFlag = req.nextUrl.searchParams.get("paid") === "1";
  if (paidFlag && !hasFullResults(meeting.payStatus) && meeting.stripeSessionId) {
    try {
      const { default: Stripe } = await import("stripe");
      const stripeKey = process.env.STRIPE_SECRET_KEY;
      if (!stripeKey) throw new Error("Missing STRIPE_SECRET_KEY");

      const stripe = new Stripe(stripeKey);
      const session = await stripe.checkout.sessions.retrieve(meeting.stripeSessionId);

      if (session.payment_status === "paid") {
        const paidAt = session.created ? new Date(session.created * 1000) : new Date();
        await prisma.meeting.update({
          where: { id: meeting.id },
          data: { payStatus: "PAID", paidAt },
        });

        // Re-fetch after update so response includes unlocked content.
        meeting = await prisma.meeting.findUnique({
          where: { id },
          include: { transcript: true, minutes: true },
        });
      }
    } catch {
      // Best-effort only: ignore and let polling/webhook handle it.
    }
  }

  // Re-fetch above is best-effort; meeting should still exist.
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  // Enforce paywall at the API layer.
  // NOTE: paying after preview expiration / preview limit is considered invalid; require re-upload.
  const unlocked =
    hasFullResults(meeting.payStatus) &&
    meeting.status !== "PREVIEW_EXPIRED" &&
    meeting.status !== "PREVIEW_LIMIT";

  const isPreviewMinutes = (meeting.minutes?.minutesJson as { preview?: boolean } | null)?.preview === true;

  const expiresAt = meetingAudioExpiresAt(meeting);

  // During (re)transcribing/repairing, hide transcript to avoid editing stale content.
  // Unpaid users can see preview transcript when available.
  const canShowPreview = !unlocked && meeting.status === "PREVIEW_DONE";
  const partialTranscript = getPartialTranscript(meeting);
  let transcriptView = (unlocked && meeting.status === "DONE") || canShowPreview || partialTranscript ? meeting.transcript : null;
  if (transcriptView) {
    try {
      const { composeTranscriptView } = await import("@/lib/composeTranscriptView");
      const view = await composeTranscriptView(meeting.id);
      // Provide a sourceHash for minutes/out-of-date checks.
      const { computeMinutesSourceHash } = await import("@/lib/minutesLLM");
      const composedHash = computeMinutesSourceHash(view.segments as unknown as Array<{ startSec: number; endSec: number; speakerRaw: string; speakerEdited?: string; nameEdited?: string; text: string }>);

      transcriptView = {
        ...transcriptView,
        editedJson: {
          ...(transcriptView.editedJson as unknown as Record<string, unknown>),
          segments: view.segments,
          wordPatches: view.wordPatches,
          meta: {
            ...(((transcriptView.editedJson as unknown as Record<string, unknown>)?.meta as Record<string, unknown> | undefined) || {}),
            composedHash,
          },
        },
      };
    } catch {
      // best-effort: fall back to stored transcript
    }
  }

  const queueConcurrency = 2;
  let queueAheadPaid: number | null = null;
  try {
    const activeStatuses = [
      "UPLOADED",
      "RETRANSCRIBE_REQUESTED",
      "TRANSCRIBING",
      "NORMALIZING",
      "REPAIRING",
      "TRANSCRIBED",
      "SUMMARIZING",
    ] as const;

    if (meeting.payStatus === "PAID" && meeting.paidAt && activeStatuses.includes(meeting.status as unknown as (typeof activeStatuses)[number])) {
      // Our worker prioritizes larger paidAt first (paidAt desc). So "ahead" means later-paid jobs.
      queueAheadPaid = await prisma.meeting.count({
        where: {
          payStatus: "PAID",
          paidAt: { gt: meeting.paidAt },
          status: { in: activeStatuses as unknown as string[] },
        },
      });
    } else {
      queueAheadPaid = 0;
    }
  } catch {
    queueAheadPaid = null;
  }

  const previewExpired =
    (meeting.status === "PREVIEW_EXPIRED") ||
    (!unlocked &&
      meeting.status === "PREVIEW_DONE" &&
      !meeting.resultEmail &&
      !meeting.userId &&
      meeting.previewExpiresAt &&
      new Date(meeting.previewExpiresAt).getTime() < Date.now());

  if (previewExpired) {
    transcriptView = null;
  }

  const { guestId, ...meetingDetails } = meeting;
  const canSave = !meeting.userId && !!access.guestId && access.guestId === guestId &&
    (!access.userId || !meeting.resultEmail || meeting.resultEmail === access.email);
  const safeMeeting = {
    ...meetingDetails,
    canSave,
    saved: !!access.userId && access.userId === meeting.userId,
    signedIn: !!access.userId && !!access.email,
    unlocked,
    partialTranscript,
    paymentsEnabled: meetingPaymentsEnabled(),
    canUpgradePreview: (meetingAudioExpiresAt({ ...meeting, payStatus: "FREE" })?.getTime() ?? 0) > Date.now(),
    previewExpired,
    previewExpiresAt: meeting.previewExpiresAt ? new Date(meeting.previewExpiresAt).toISOString() : null,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    minutesOutputLang: (unlocked || (canShowPreview && !previewExpired && isPreviewMinutes)) ? meeting.minutes?.outputLang : undefined,
    minutesPreview: canShowPreview && !previewExpired && isPreviewMinutes ? meeting.minutes?.minutesText : "",
    delivery: meeting.resultEmail ? { email: meeting.resultEmail, status: meeting.deliveryStatus } : null,
    transcript: transcriptView,
    minutes: unlocked && !isPreviewMinutes &&
      (!partialTranscript || (meeting.minutes?.minutesJson as { partialTranscript?: boolean } | null)?.partialTranscript === true)
      ? meeting.minutes : null,
    queueAheadPaid,
    queueConcurrency,
  };

  return NextResponse.json({ meeting: safeMeeting });
}
