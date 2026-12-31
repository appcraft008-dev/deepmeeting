import { proOffer } from "@/lib/singlePro";
import { balance } from "@/lib/billing";
import { correctionView } from "@/lib/transcriptCorrection";
import { currentQuote } from "@/lib/transcriptionQuota";
import { eligibleForTrial } from "@/lib/proTrial";
import { confirmCheckout } from "@/lib/meetingCheckout";
import { previewSegments, type EditableTranscriptSegment } from "@/lib/transcriptSegments";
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
  if (paidFlag && meeting.payStatus === "UNPAID" && meeting.stripeSessionId) {
    try {
      const { default: Stripe } = await import("stripe");
      const stripeKey = process.env.STRIPE_SECRET_KEY;
      if (!stripeKey) throw new Error("Missing STRIPE_SECRET_KEY");

      const stripe = new Stripe(stripeKey);
      const session = await stripe.checkout.sessions.retrieve(meeting.stripeSessionId);

      if (session.id === meeting.stripeSessionId && session.payment_status === "paid") {
        await confirmCheckout(session, id);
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
  const briefReady = unlocked && meeting.status === "BRIEF_READY";
  let transcriptView = briefReady || (unlocked && meeting.status === "DONE") || canShowPreview || partialTranscript ? meeting.transcript : null;
  if (transcriptView) {
    try {
      const { composeTranscriptView } = await import("@/lib/composeTranscriptView");
      const view = await composeTranscriptView(meeting.id);
      // Provide a sourceHash for minutes/out-of-date checks.
      const { computeMinutesSourceHash } = await import("@/lib/minutesLLM");
      const composedHash = computeMinutesSourceHash(view.segments as unknown as Array<{ startSec: number; endSec: number; speakerRaw: string; speakerEdited?: string; nameEdited?: string; text: string }>);

      const raw = transcriptView.rawJson as { previewSec?: number; segmentsFine?: EditableTranscriptSegment[] };
      const edits = transcriptView.editedJson as { userSegments?: EditableTranscriptSegment[] };
      const limit = raw.previewSec ?? 0;
      transcriptView = {
        ...transcriptView,
        ...(canShowPreview ? { rawJson: {
          preview: true, previewSec: limit, segments: view.segments,
          segmentsFine: previewSegments(raw.segmentsFine || [], limit),
        } } : {}),
        editedJson: {
          ...(transcriptView.editedJson as unknown as Record<string, unknown>),
          ...(canShowPreview && edits?.userSegments ? { userSegments: previewSegments(edits.userSegments, limit) } : {}),
          segments: view.segments,
          wordPatches: view.wordPatches,
          meta: {
            ...(((transcriptView.editedJson as unknown as Record<string, unknown>)?.meta as Record<string, unknown> | undefined) || {}),
            composedHash,
          },
        },
      };
    } catch {
      if (canShowPreview) transcriptView = null;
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
      "MINUTES_QUEUED",
      "GENERATING",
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
  const saved = !!access.userId && access.userId === meeting.userId;
  // Draft history belongs to the owner, even when a legacy email grants result access.
  if (!saved && meeting.userId && meeting.minutes?.minutesJson) {
    const doc = meeting.minutes.minutesJson as { meta?: Record<string, unknown> };
    if (doc.meta) delete doc.meta.previousText;
  }
  const grant = saved && briefReady && !meeting.archivedAt
    ? await prisma.proTrial.findUnique({ where: { userId: access.userId! } }) : null;
  const allocation = saved && meeting.trialState ? await prisma.transcription.findUnique({ where: { meetingId: id } }) : null;
  const settling = saved && (meeting.status === "FAILED" || meeting.trialState === "PRO_REFUND");
  const refund = settling ? await prisma.meetingRefund.findUnique({
    where: { meetingId: id }, select: { state: true, cents: true },
  }) : null;
  const pro = saved && briefReady ? await proOffer(prisma,id,access.userId!) : null;
  const safeMeeting = {
    pro,
    settlement: settling ? {
      free: allocation?.free, released: allocation?.releasedAt, cents: refund?.cents, refund: refund?.state,
      language: access.session?.user?.uiLanguage,
    } : null,
    quota: allocation && meeting.status === "QUOTA_REQUIRED" && expiresAt && expiresAt.getTime() > Date.now() ? await currentQuote(prisma, allocation.userId, allocation.minutes) : null,
    quotaLanguage: allocation ? access.session?.user?.uiLanguage : undefined,
    prefixMinutes: allocation?.prefix ? allocation.free : null,
    transcriptionPaid: !!allocation?.paidAt,
    batch: !!allocation?.batchId,
    ...meetingDetails,
    trialState: saved ? meeting.trialState : undefined,
    cancelRevision: saved && meeting.trialState === "RESERVED" ? meeting.minutes?.revision : undefined,
    creditRevision: saved && briefReady ? meeting.minutes?.revision : undefined,
    credits: !settling && !pro && saved && briefReady && !meeting.archivedAt && !allocation?.prefix ? await balance(prisma,access.userId!) : 0,
    trial: !settling && (!pro || pro.action === "buy") && !allocation?.prefix && grant && !grant.meetingId && !grant.usedAt && meeting.minutes ? {
      language: access.session?.user?.uiLanguage,
      eligible: eligibleForTrial(meeting.transcript?.rawJson, grant.maxSeconds),
      maxSeconds: grant.maxSeconds, revision: meeting.minutes.revision,
    } : null,
    stripeSessionId: undefined,
    favorite: saved && meeting.favorite,
    canSave,
    speakerReview: access.userId && access.userId === meeting.userId &&
      meeting.status === "SPEAKER_REVIEW" && meeting.transcript?.reviewToken ? {
        token: meeting.transcript.reviewToken,
        outputLang: (meeting.transcript.editedJson as { reviewLanguage?: string })?.reviewLanguage,
        rows: (meeting.transcript.editedJson as { speakerDraft?: unknown })?.speakerDraft,
      } : null,
    briefText: !previewExpired && (briefReady || (unlocked && meeting.status === "DONE" && !isPreviewMinutes) ||
      (canShowPreview && isPreviewMinutes)) ? meeting.minutes?.briefText : null,
    saved,
    signedIn: !!access.userId && !!access.email,
    unlocked,
    partialTranscript,
    paymentsEnabled: meetingPaymentsEnabled(),
    canUpgradePreview: (meetingAudioExpiresAt({ ...meeting, payStatus: "FREE" })?.getTime() ?? 0) > Date.now(),
    previewExpired,
    previewExpiresAt: meeting.previewExpiresAt ? new Date(meeting.previewExpiresAt).toISOString() : null,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    meetingLanguage: meeting.meetingLanguage,
    canSpecifySpeakers: process.env.ASR_MODE?.toLowerCase() === "assemblyai",
    correction: (saved || canSave) && unlocked && transcriptView && (briefReady || meeting.status === "DONE")
      ? await correctionView(transcriptView.id, transcriptView.revision) : null,
    correctionFailed: meeting.error === "LANGUAGE_CORRECTION_FAILED",
    minutesOutputLang: (unlocked || (canShowPreview && !previewExpired && isPreviewMinutes)) ? meeting.minutes?.outputLang : undefined,
    minutesPreview: canShowPreview && !previewExpired && isPreviewMinutes ? meeting.minutes?.minutesText : "",
    delivery: meeting.resultEmail ? { email: meeting.resultEmail, status: meeting.deliveryStatus } : null,
    transcript: transcriptView,
    minutes: unlocked && !isPreviewMinutes && (meeting.status === "DONE" || partialTranscript) &&
      (!partialTranscript || (meeting.minutes?.minutesJson as { partialTranscript?: boolean } | null)?.partialTranscript === true)
      ? meeting.minutes : null,
    queueAheadPaid,
    queueConcurrency,
  };

  return NextResponse.json({ meeting: safeMeeting });
}
