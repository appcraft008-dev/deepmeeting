import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as unknown;

  const payload = body as { segments?: unknown } | null;
  // Expect { segments: [...] }
  if (!payload || !Array.isArray(payload.segments)) {
    return NextResponse.json({ error: "segments required" }, { status: 400 });
  }

  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { transcript: true } });
  if (!meeting || !meeting.transcript) return NextResponse.json({ error: "transcript not found" }, { status: 404 });

  // Store user edits separately so auto-repair patches never get overwritten.
  // IMPORTANT: do not drop other editedJson fields (e.g. wordPatches) when saving.
  const prev = (meeting.transcript.editedJson || {}) as Record<string, unknown>;
  await prisma.transcript.update({
    where: { meetingId: meeting.id },
    data: {
      editedJson: {
        ...prev,
        provider: meeting.transcript.provider,
        diarized: meeting.transcript.diarized,
        userSegments: payload.segments as unknown[],
      } as unknown as Prisma.InputJsonValue,
    },
  });

  return NextResponse.json({ ok: true });
}
