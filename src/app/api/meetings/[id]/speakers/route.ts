import { isMinutesLanguage } from "@/lib/minutesModes";
import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { parseNames, type SpeakerRow } from "@/lib/speakerReview";

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owner = (await auth())?.user?.id;
  const missing = () => Response.json({ error: "Not found" }, { status: 404 });
  if (!owner) return missing();
  const meeting = await prisma.meeting.findUnique({
    where: { id, userId: owner },
    select: { status: true, transcript: { select: { editedJson: true, reviewToken: true } } },
  });
  if (!meeting) return missing();
  const body = await request.json().catch(() => null);
  const conflict = () => Response.json({ error: "Review changed" }, { status: 409 });
  const tr = meeting.transcript;
  if (meeting.status !== "SPEAKER_REVIEW" || !tr?.reviewToken || body?.token !== tr.reviewToken) return conflict();
  const { speakerDraft, ...edited } = tr.editedJson as Prisma.JsonObject;
  const rows = speakerDraft as unknown as SpeakerRow[];
  const names = parseNames(rows, body.names);
  if (!names || typeof body.confirm !== "boolean") return Response.json({ error: "Invalid names" }, { status: 400 });

  if (body.outputLang !== undefined && !isMinutesLanguage(body.outputLang)) {
    return Response.json({ error: "Unsupported minutes language" }, { status: 400 });
  }
  if (body.outputLang) edited.reviewLanguage = body.outputLang;
  const reviewToken = body.confirm ? null : randomUUID();
  const editedJson = body.confirm ? {
    ...edited, confirmedSpeakers: Object.keys(names),
    speakerNameMap: { ...(edited.speakerNameMap as Prisma.JsonObject), ...names },
  } : {
    ...edited, speakerDraft: rows.map(row => ({ ...row, name: names[row.key] })),
  };
  const saved = await prisma.$transaction(async tx => {
    const result = await tx.transcript.updateMany({
      where: { meetingId: id, reviewToken: tr.reviewToken, meeting: { userId: owner, status: "SPEAKER_REVIEW" } },
      data: { editedJson, reviewToken },
    });
    if (!result.count) return false;
    if (body.confirm) {
      await tx.meeting.update({ where: { id }, data: { status: "MINUTES_QUEUED", error: null } });
    }
    return true;
  });
  return saved ? Response.json({ token: reviewToken }) : conflict();
}
