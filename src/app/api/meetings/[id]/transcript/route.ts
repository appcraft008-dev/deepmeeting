import { fullMeetingStatuses } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import type { Prisma } from "@/generated/prisma/client";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as unknown;

  const payload = body as { revision?: number; segments?: unknown; viewPrefs?: unknown; speakerNameMap?: unknown } | null;

  const hasSegments = !!payload && Array.isArray(payload.segments);
  const hasViewPrefs = !!payload && payload.viewPrefs && typeof payload.viewPrefs === "object";
  const hasSpeakerNameMap = !!payload && payload.speakerNameMap && typeof payload.speakerNameMap === "object";

  // Accept either segments edits or view preferences or speaker rename map.
  if (!hasSegments && !hasViewPrefs && !hasSpeakerNameMap) {
    return NextResponse.json({ error: "segments or viewPrefs or speakerNameMap required" }, { status: 400 });
  }

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!meeting || !meeting.transcript) return NextResponse.json({ error: "transcript not found" }, { status: 404 });

  if (meeting.userId && access.userId !== meeting.userId) return new NextResponse(null, { status: 404 });
  if (payload?.revision !== meeting.transcript.revision) {
    return NextResponse.json({ error: "Transcript changed. Copy your changes before reloading." }, { status: 409 });
  }

  // Store user edits separately so auto-repair patches never get overwritten.
  // IMPORTANT: do not drop other editedJson fields (e.g. wordPatches) when saving.
  const prev = (meeting.transcript.editedJson || {}) as Record<string, unknown>;
  const prevMeta = (prev.meta && typeof prev.meta === "object" ? (prev.meta as Record<string, unknown>) : {}) as Record<string, unknown>;
  const nextEdited: Record<string, unknown> = {
    ...prev,
    meta: {
      ...prevMeta,
      lastSavedAt: new Date().toISOString(),
    },
    provider: meeting.transcript.provider,
    diarized: meeting.transcript.diarized,
  };

  if (hasSegments) nextEdited.userSegments = payload!.segments as unknown[];
  if (hasViewPrefs) nextEdited.viewPrefs = payload!.viewPrefs as Record<string, unknown>;
  if (hasSpeakerNameMap) nextEdited.speakerNameMap = payload!.speakerNameMap as Record<string, unknown>;

  const updated = await prisma.transcript.updateMany({
    where: {
      meetingId: meeting.id,
      revision: meeting.transcript.revision,
      meeting: {
        userId: meeting.userId,
        OR: [
          { status: { in: ["DONE", "BRIEF_READY"] }, payStatus: { in: fullMeetingStatuses } },
          {
            status: "PREVIEW_DONE", payStatus: "UNPAID",
            OR: [{ resultEmail: { not: null } }, { userId: { not: null } }, { previewExpiresAt: { gt: new Date() } }],
          },
        ],
      },
    },
    data: {
      revision: { increment: 1 },
      editedJson: nextEdited as unknown as Prisma.InputJsonValue,
    },
  });
  if (!updated.count) return NextResponse.json({ error: "transcript is not ready to edit" }, { status: 409 });

  return NextResponse.json({ ok: true, revision: meeting.transcript.revision + 1 });
}
