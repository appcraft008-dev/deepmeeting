import { resolveMinutesLanguage } from "@/lib/langDetect";
import { createHash } from "node:crypto";
import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import type { Prisma } from "@/generated/prisma/client";
import { businessMinutesTemplateVersion, generateMinutes, type TranscriptSeg } from "@/lib/minutesGenerate";
import { templateFocus } from "@/lib/accountSettings";
import { composeTranscriptView } from "@/lib/composeTranscriptView";
import { detectMinutesModeLLM, generateMinutesJsonLLM, computeMinutesSourceHash } from "@/lib/minutesLLM";
import { minutesModel } from "@/lib/openai";
import { attendeesDisplayString } from "@/lib/attendees";
import { defaultMinutesLanguage, isMinutesLanguage, type MinutesDetailLevel, type MinutesMode } from "@/lib/minutesModes";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true, minutes: true } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (meeting.userId && access.userId !== meeting.userId) return new Response(null, { status: 404 });
  const raw = meeting.transcript?.rawJson as { preview?: boolean; previewSec?: number; durationSec?: number } | null;
  const preview = meeting.payStatus === "UNPAID" && meeting.status === "PREVIEW_DONE" && raw?.preview === true
    && (meeting.resultEmail || meeting.userId || (meeting.previewExpiresAt && meeting.previewExpiresAt > new Date()));
  if (!preview && !hasFullResults(meeting.payStatus)) {
    return NextResponse.json({ error: "meeting preview is not ready" }, { status: 409 });
  }
  if (!preview && (meeting.status !== "DONE" || raw?.preview)) {
    return NextResponse.json({ error: "full transcript is still processing" }, { status: 409 });
  }

  if (!meeting.transcript) return NextResponse.json({ error: "no transcript" }, { status: 409 });

  // Request may include overrides.
  const body = (await req.json().catch(() => null)) as null | { revision?: number; mode?: string; detailLevel?: string; focus?: string; outputLang?: unknown };
  if (!preview && meeting.userId && meeting.minutes && body?.revision !== meeting.minutes.revision) {
    return NextResponse.json({ error: "Minutes changed" }, { status: 409 });
  }
  const detailLevel: MinutesDetailLevel = String(body?.detailLevel).toLowerCase() === "short" ? "short" : "detailed";
  const focus = typeof body?.focus === "string" ? body.focus.trim().slice(0, 200) : "";

  const requestedLanguage = body?.outputLang;
  if (requestedLanguage !== undefined && !isMinutesLanguage(requestedLanguage)) {
    return NextResponse.json({ error: "Unsupported minutes language" }, { status: 400 });
  }
  const outputLang = requestedLanguage || meeting.minutes?.outputLang || defaultMinutesLanguage;

  // Always use composed view for strong consistency.
  const view = await composeTranscriptView(id);
  const segs = view.segments as unknown as TranscriptSeg[];
  if (!Array.isArray(segs) || segs.length === 0) return NextResponse.json({ error: "no transcript segments" }, { status: 409 });

  const preference = access.session?.user;
  const defaultFocus = templateFocus(preference?.minutesTemplate, preference?.customInstructions);
  if (preview) {
    if (!meeting.minutes || typeof raw?.previewSec !== "number") {
      return NextResponse.json({ error: "meeting preview is not ready" }, { status: 409 });
    }
    const previewSec = raw.previewSec;
    const segments = segs.filter((segment) => segment.startSec < previewSec)
      .map((segment) => ({ ...segment, endSec: Math.min(segment.endSec, previewSec) }));
    if (!segments.length) return NextResponse.json({ error: "no transcript segments" }, { status: 409 });
    const sourceHash = computeMinutesSourceHash(segments);
    const detailsHash = createHash("sha256").update(JSON.stringify([
      meeting.title, meeting.meetingAt, meeting.attendees, meeting.location, meeting.meetingBackground, minutesModel(), outputLang, defaultFocus,
    ])).digest("hex");
    const previewMeta = meeting.minutes.minutesJson as { businessTemplateVersion?: number; detailsHash?: string } | null;
    if (sourceHash === meeting.minutes.sourceHash && previewMeta?.businessTemplateVersion === businessMinutesTemplateVersion
      && previewMeta.detailsHash === detailsHash && (!meeting.userId || meeting.minutes.briefText)) {
      return NextResponse.json({ ok: true });
    }

    try {
      const resolved = await resolveMinutesLanguage(outputLang, meeting.minutesFallback, segments);
      const { minutesText, briefText } = await generateMinutes({
        includeBrief: !!meeting.userId,
        title: meeting.title,
        meetingAtIso: meeting.meetingAt.toISOString(),
        attendees: attendeesDisplayString(meeting.attendees),
        location: meeting.location,
        focus: defaultFocus,
        background: meeting.meetingBackground,
        segments,
        outputLang: resolved,
        durationSec: previewSec,
      });
      const saved = await prisma.minutes.updateMany({
        where: {
          meetingId: id,
          sourceHash: meeting.minutes.sourceHash,
          meeting: {
            status: "PREVIEW_DONE", payStatus: "UNPAID",
            OR: [{ resultEmail: { not: null } }, { userId: { not: null } }, { previewExpiresAt: { gt: new Date() } }],
          },
        },
        data: { minutesText, briefText, outputLang: resolved, sourceHash, minutesJson: { preview: true, businessTemplateVersion: businessMinutesTemplateVersion, detailsHash } },
      });
      if (!saved.count) return NextResponse.json({ error: "meeting changed while updating minutes" }, { status: 409 });
      return NextResponse.json({ ok: true });
    } catch {
      return NextResponse.json({ error: "could not update preview minutes" }, { status: 502 });
    }
  }

  const claimed = await prisma.meeting.updateMany({
    where: { id, status: "DONE", payStatus: meeting.payStatus,
      minutes: meeting.minutes ? { revision: meeting.minutes.revision } : null },
    data: { status: "SUMMARIZING", error: null },
  });
  if (!claimed.count) return NextResponse.json({ error: "meeting is already processing" }, { status: 409 });
  const active = { id, status: "SUMMARIZING", payStatus: meeting.payStatus };

  try {
    const allowed: MinutesMode[] = ["meeting", "keynote", "interview", "panel"];
    const overrideMode = body?.mode ? (String(body.mode).toLowerCase() as MinutesMode) : null;
    const detected = await detectMinutesModeLLM(segs);
    const mode = overrideMode && allowed.includes(overrideMode) ? overrideMode : "meeting";

    const sourceHash = computeMinutesSourceHash(segs);

    const args = {
      title: meeting.title,
      meetingAtIso: meeting.meetingAt.toISOString(),
      attendees: attendeesDisplayString(meeting.attendees),
      location: meeting.location,
      background: meeting.meetingBackground,
      segments: segs,
      mode,
      detailLevel,
      outputLang: await resolveMinutesLanguage(outputLang, meeting.minutesFallback, segs),
      focus: focus || (mode === "meeting" ? defaultFocus : undefined),
    };
    const result = mode === "meeting"
      ? {
          ...await generateMinutes({
            ...args,
            includeBrief: !!meeting.userId,
            words: view.wordPatches.flatMap((patch) => patch.words),
            durationSec: raw?.durationSec ?? (meeting.durationMinutes ? meeting.durationMinutes * 60 : undefined),
          }),
          minutesJson: { version: 1, mode, detailLevel, sections: [] },
        }
      : await generateMinutesJsonLLM(args);

    const { minutesJson, minutesText } = result;
    const prevText = meeting.minutes?.minutesText || "";
    const prevJson = (meeting.minutes?.minutesJson || null) as Record<string, unknown> | null;
    const prevMeta = typeof prevJson?.meta === "object" ? (prevJson.meta as Record<string, unknown> | null) : null;

    const nextJson: Prisma.InputJsonValue = {
      ...minutesJson,
      meta: {
        ...prevMeta,
        focus: focus || undefined,
        generatedAt: new Date().toISOString(),
        sourceHash,
        previousText: prevText || undefined,
        previousSavedAt: prevText ? new Date().toISOString() : undefined,
        previousMode: meeting.minutes?.mode || undefined,
        previousDetailLevel: meeting.minutes?.detailLevel || undefined,
        previousSourceHash: meeting.minutes?.sourceHash || undefined,
      },
    } as Prisma.InputJsonValue;
    const data = {
      outputLang: args.outputLang,
      minutesText,
      briefText: "briefText" in result ? result.briefText : meeting.minutes?.sourceHash === sourceHash ? meeting.minutes.briefText : null,
      minutesJson: nextJson,
      mode,
      detailLevel,
      detectedMode: detected.mode,
      detectedConfidence: detected.confidence,
      detectedReason: detected.reason,
      sourceHash,
    };
    await prisma.$transaction([
      prisma.meeting.update({ where: active, data: { status: "DONE" } }),
      prisma.minutes.upsert({ where: { meetingId: id }, create: { meetingId: id, ...data }, update: { ...data, revision: { increment: 1 } } }),
    ]);

    return NextResponse.json({ ok: true, mode, detailLevel, sourceHash, chars: minutesText.length });
  } catch {
    await prisma.meeting.updateMany({ where: active, data: { status: "DONE" } });
    return NextResponse.json({ error: "could not update minutes" }, { status: 502 });
  }
}
