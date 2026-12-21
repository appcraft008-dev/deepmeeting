import { exportLayout } from "@/lib/launchExport";
import { NextRequest, NextResponse } from "next/server";
import { hasFullResults } from "@/lib/meetingPayments";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { composeTranscriptView } from "@/lib/composeTranscriptView";
import { getPartialTranscript } from "@/lib/partialTranscript";
import { buildTranscriptWord } from "@/lib/meetingWord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!hasFullResults(meeting.payStatus)) return NextResponse.json({ error: "payment required" }, { status: 402 });

  if (meeting.status !== "DONE" && !getPartialTranscript(meeting)) {
    return NextResponse.json({ error: "Document unavailable" }, { status: 409 });
  }
  const { segments } = await composeTranscriptView(meeting.id);
  const document = await buildTranscriptWord(meeting, segments, { partial: Boolean(getPartialTranscript(meeting)) }, exportLayout(req.nextUrl.searchParams));
  return new NextResponse(new Uint8Array(document.content), {
    headers: {
      "Content-Type": document.contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
