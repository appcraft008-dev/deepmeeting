import { exportSource } from "@/lib/exportSource";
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

  if (!meeting.minutes) return new Response(null,{status:409});
  const result = await exportSource(req, { ...meeting, minutes: meeting.minutes });
  if (result instanceof Response) return result;
  const { minutesText, layout, summary } = result;
  const document = await buildMinutesWord(meeting, { ...meeting.minutes, minutesText }, false, summary, layout);
  return new NextResponse(new Uint8Array(document.content), {
    headers: {
      "Content-Type": document.contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
      "Cache-Control": "no-store",
    },
  });
}

export { GET as POST };
