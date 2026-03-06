import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

type Seg = { startSec: number; endSec: number; speakerRaw: string; speakerEdited?: string; nameEdited?: string; text: string };

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { transcript: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (meeting.payStatus !== "PAID") return NextResponse.json({ error: "payment required" }, { status: 402 });

  // NOTE: Paid users can download transcript DOCX indefinitely.

  // Use composed view so it matches what user sees (userSegments + overlays).
  const { composeTranscriptView } = await import("@/lib/composeTranscriptView");
  const view = await composeTranscriptView(meeting.id);
  const segs = (Array.isArray(view.segments) ? (view.segments as Seg[]) : []).slice();
  segs.sort((a, b) => a.startSec - b.startSec);

  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      text: `${meeting.title} - Transcript`,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
    }),
  );

  children.push(
    new Paragraph({
      children: [
        new TextRun({ text: `Generated: ${new Date().toISOString()}`, color: "666666", size: 18 }),
        new TextRun({ text: `   MeetingId: ${meeting.id}`, color: "666666", size: 18 }),
      ],
      alignment: AlignmentType.CENTER,
    }),
  );

  children.push(new Paragraph({ text: "" }));

  for (const s of segs) {
    const speaker = String(s.nameEdited || s.speakerEdited || s.speakerRaw || "Speaker");
    const ts = `${s.startSec.toFixed(1)}–${s.endSec.toFixed(1)}s`;
    const text = String(s.text || "").trim();

    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({ text: speaker, bold: true }),
          new TextRun({ text: `  [${ts}]`, color: "666666" }),
        ],
      }),
    );
    children.push(new Paragraph({ text, spacing: { after: 220 } }));
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: "Calibri",
            size: 22,
          },
          paragraph: {
            spacing: { line: 276 },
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
