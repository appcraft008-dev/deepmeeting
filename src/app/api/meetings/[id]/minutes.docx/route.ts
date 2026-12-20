import { NextRequest, NextResponse } from "next/server";
import { hasFullResults } from "@/lib/meetingPayments";
import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { buildMinutesWord } from "@/lib/meetingWord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { minutes: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!hasFullResults(meeting.payStatus)) return NextResponse.json({ error: "payment required" }, { status: 402 });

  const summary = req.nextUrl.searchParams.get("content") === "summary";
  const meta = meeting.minutes?.minutesJson as { preview?: boolean; partialTranscript?: boolean } | null;
  if (!meeting.minutes || meta?.preview || (meeting.status !== "DONE" && !meta?.partialTranscript) ||
      (summary && (!meeting.minutes.briefText || meeting.status !== "DONE"))) {
    return NextResponse.json({ error: "Document unavailable" }, { status: 409 });
  }
  const document = await buildMinutesWord(meeting, summary
    ? { ...meeting.minutes, minutesText: meeting.minutes.briefText! } : meeting.minutes, false, summary);
  return new NextResponse(new Uint8Array(document.content), {
    headers: {
      "Content-Type": document.contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
