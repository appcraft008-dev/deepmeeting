import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { generateMinutes, type TranscriptSeg } from "@/lib/minutesGenerate";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (!meeting.transcript) return NextResponse.json({ error: "no transcript" }, { status: 409 });

  const segs =
    (meeting.transcript.editedJson as unknown as { segments?: unknown })?.segments ||
    (meeting.transcript.rawJson as unknown as { segments?: unknown })?.segments ||
    [];

  if (!Array.isArray(segs) || segs.length === 0) {
    return NextResponse.json({ error: "no transcript segments" }, { status: 409 });
  }

  await prisma.meeting.update({ where: { id }, data: { status: "SUMMARIZING", error: null } });

  const outputLang = "zh";
  const { minutesText } = await generateMinutes({
    title: meeting.title,
    meetingAtIso: meeting.meetingAt.toISOString(),
    attendees: meeting.attendees,
    location: meeting.location,
    segments: segs as unknown as TranscriptSeg[],
    outputLang,
  });

  await prisma.minutes.upsert({
    where: { meetingId: id },
    create: { meetingId: id, outputLang, minutesText },
    update: { outputLang, minutesText },
  });

  await prisma.meeting.update({ where: { id }, data: { status: "DONE" } });

  return NextResponse.json({ ok: true, chars: minutesText.length });
}
