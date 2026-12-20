import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { normalizeDeepgram } from "@/lib/transcriptNormalize";
import { attendeesDisplayString } from "@/lib/attendees";
import type { DeepgramResult } from "@/lib/deepgram";
import type { Prisma } from "@/generated/prisma/client";

function buildTranscriptText(segments: Array<{ speakerRaw: string; text: string }>) {
  return segments
    .map((s) => `${s.speakerRaw}: ${String(s.text || "").trim()}`)
    .filter(Boolean)
    .join("\n");
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access || (access.meeting.userId && access.meeting.userId !== access.userId)) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (meeting.status !== "DONE") return NextResponse.json({ error: "Meeting is not ready" }, { status: 409 });
  if (!meeting.transcript) return NextResponse.json({ error: "no transcript to rebuild" }, { status: 409 });

  // transcript.rawJson is our normalized doc; it contains deepgram raw payload under `.raw`.
  const doc = meeting.transcript.rawJson as unknown as { raw?: unknown };
  const deepgramRaw = doc.raw;
  if (!deepgramRaw) return NextResponse.json({ error: "missing deepgram raw payload" }, { status: 409 });

  const normalized = normalizeDeepgram(deepgramRaw as unknown as DeepgramResult);

  await prisma.transcript.update({
    where: { meetingId: id },
    data: {
      revision: { increment: 1 },
      rawJson: normalized as unknown as Prisma.InputJsonValue,
      editedJson: { provider: normalized.provider, diarized: normalized.diarized, segments: normalized.segments },
    },
  });

  // Also rebuild minutes into a usable (non-empty) default:
  // not a true LLM summary yet, but at least provides a readable minutes-style record.
  const transcriptText = buildTranscriptText(normalized.segments);

  const minutesText = `MEETING META\nTime: ${meeting.meetingAt.toISOString()}\nLocation: ${meeting.location || "(unspecified)"}\nAttendees: ${attendeesDisplayString(meeting.attendees)}\n\nMINUTES (basic)\n(Note: AI minutes may not be enabled for this path.)\n\n${transcriptText || "(no transcript)"}\n`;

  await prisma.minutes.upsert({
    where: { meetingId: id },
    create: { meetingId: id, outputLang: "auto", minutesText },
    update: { revision: { increment: 1 }, outputLang: "auto", minutesText, briefText: null },
  });

  return NextResponse.json({ ok: true, segments: normalized.segments.length });
}
