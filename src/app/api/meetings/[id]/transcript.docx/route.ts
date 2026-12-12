import { getPartialTranscript } from "@/lib/partialTranscript";
import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { attendeesDisplayString } from "@/lib/attendees";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

type Seg = { startSec: number; endSec: number; speakerRaw: string; speakerEdited?: string; nameEdited?: string; text: string };

function fmtClock(sec: number) {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return hh > 0 ? `${hh}:${pad2(mm)}:${pad2(ss)}` : `${mm}:${pad2(ss)}`;
}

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

  const partial = getPartialTranscript(meeting);

  // Use composed view so it matches what user sees (userSegments + overlays).
  const { composeTranscriptView } = await import("@/lib/composeTranscriptView");
  const view = await composeTranscriptView(meeting.id);
  const segs = (Array.isArray(view.segments) ? (view.segments as Seg[]) : []).slice();
  segs.sort((a, b) => a.startSec - b.startSec);

  const children: Paragraph[] = [];

  const exportedAt = new Date();

  children.push(
    new Paragraph({
      text: `${meeting.title} - ${partial ? "Partial transcript / 部分逐字稿" : "Transcript"}`,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
    }),
  );

  // Header block (document meta)
  children.push(
    new Paragraph({
      spacing: { after: 120 },
      children: [new TextRun({ text: "Meeting info", bold: true })],
    }),
  );

  const headerLines: Array<[string, string]> = [
    ["Meeting ID", meeting.id],
    ["Meeting time", meeting.meetingAt.toISOString()],
    ["Duration", meeting.durationMinutes ? `${meeting.durationMinutes} min` : ""],
    ["Location", meeting.location || "(unspecified)"],
    ["Attendees", attendeesDisplayString(meeting.attendees)],
    ["Exported at", exportedAt.toISOString()],
  ].filter(([, v]) => String(v || "").trim().length > 0) as Array<[string, string]>;

  for (const [k, v] of headerLines) {
    children.push(
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({ text: `${k}: `, bold: true }),
          new TextRun({ text: v, color: "444444" }),
        ],
      }),
    );
  }

  children.push(new Paragraph({ text: "" }));

  for (const s of segs) {
    const speaker = String(s.nameEdited || s.speakerEdited || s.speakerRaw || "Speaker");
    const ts = `${fmtClock(s.startSec)}–${fmtClock(s.endSec)}`;
    const text = String(s.text || "").trim();

    children.push(
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({ text: `${speaker} · `, bold: true }),
          new TextRun({ text: `[${ts}]`, color: "666666" }),
        ],
      }),
    );

    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun({ text })],
      }),
    );
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: "Arial",
            size: 22, // 11pt
          },
          paragraph: {
            spacing: { line: 276 }, // ~1.15
          },
        },
      },
    },
    sections: [{ children }],
  });
  const buf = await Packer.toBuffer(doc);
  const body = new Uint8Array(buf);
  const filename = `${meeting.title || "transcript"}.transcript.docx`;

  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
