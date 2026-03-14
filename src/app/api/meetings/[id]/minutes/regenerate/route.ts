import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import type { Prisma } from "@/generated/prisma/client";
import type { TranscriptSeg } from "@/lib/minutesGenerate";
import { composeTranscriptView } from "@/lib/composeTranscriptView";
import { detectMinutesModeLLM, generateMinutesJsonLLM, computeMinutesSourceHash } from "@/lib/minutesLLM";
import { attendeesDisplayString } from "@/lib/attendees";
import type { MinutesDetailLevel, MinutesMode } from "@/lib/minutesModes";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true, minutes: true } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (!meeting.transcript) return NextResponse.json({ error: "no transcript" }, { status: 409 });

  // Request may include overrides.
  const body = (await req.json().catch(() => null)) as null | { mode?: string; detailLevel?: string; focus?: string };
  const detailLevel = (String(body?.detailLevel || "short").toLowerCase() as MinutesDetailLevel) || "short";
  const focus = typeof body?.focus === "string" ? body.focus.trim().slice(0, 200) : "";

  // Always use composed view for strong consistency.
  const view = await composeTranscriptView(id);
  const segs = view.segments as unknown as TranscriptSeg[];
  if (!Array.isArray(segs) || segs.length === 0) return NextResponse.json({ error: "no transcript segments" }, { status: 409 });

  await prisma.meeting.update({ where: { id }, data: { status: "SUMMARIZING", error: null } });

  // Decide mode: explicit override or LLM detection.
  const allowed: MinutesMode[] = ["meeting", "keynote", "interview", "panel"];
  const overrideMode = body?.mode ? (String(body.mode).toLowerCase() as MinutesMode) : null;
  const detected = await detectMinutesModeLLM(segs);
  const mode = overrideMode && allowed.includes(overrideMode) ? overrideMode : detected.mode;

  const sourceHash = computeMinutesSourceHash(segs);

  const { minutesJson, minutesText } = await generateMinutesJsonLLM({
    title: meeting.title,
    meetingAtIso: meeting.meetingAt.toISOString(),
    attendees: attendeesDisplayString(meeting.attendees),
    location: meeting.location,
    segments: segs,
    mode,
    detailLevel,
    focus: focus || undefined,
  });

  // Backup previous minutesText before overwrite.
  const prevText = meeting.minutes?.minutesText || "";
  const prevJson = (meeting.minutes?.minutesJson || null) as unknown as Record<string, unknown> | null;
  const prevMeta =
    prevJson && typeof prevJson === "object" && "meta" in prevJson && typeof (prevJson as Record<string, unknown>).meta === "object"
      ? (((prevJson as Record<string, unknown>).meta || {}) as Record<string, unknown>)
      : ({} as Record<string, unknown>);

  const nextJson: Record<string, unknown> = {
    ...(minutesJson as unknown as Record<string, unknown>),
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
  };

  await prisma.minutes.upsert({
    where: { meetingId: id },
    create: {
      meetingId: id,
      outputLang: "auto",
      minutesText,
      minutesJson: nextJson as unknown as Prisma.InputJsonValue,
      mode,
      detailLevel,
      detectedMode: detected.mode,
      detectedConfidence: detected.confidence,
      detectedReason: detected.reason,
      sourceHash,
    },
    update: {
      outputLang: "auto",
      minutesText,
      minutesJson: nextJson as unknown as Prisma.InputJsonValue,
      mode,
      detailLevel,
      detectedMode: detected.mode,
      detectedConfidence: detected.confidence,
      detectedReason: detected.reason,
      sourceHash,
    },
  });

  await prisma.meeting.update({ where: { id }, data: { status: "DONE" } });

  return NextResponse.json({ ok: true, mode, detailLevel, sourceHash, chars: minutesText.length });
}
