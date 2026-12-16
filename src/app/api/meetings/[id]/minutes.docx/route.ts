import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { attendeesDisplayString } from "@/lib/attendees";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { minutesEmphasis, minutesExportText, parseMinutesBlocks } from "@/lib/minutesBlocks";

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

  // NOTE: Paid users can download minutes DOCX indefinitely.

  const partial = (meeting.minutes?.minutesJson as { partialTranscript?: boolean } | null)?.partialTranscript === true;
  const minutesText = meeting.minutes?.minutesText || "";
  const exportedAt = new Date();

  const blocks = parseMinutesBlocks(minutesExportText(minutesText));

  const children: Array<Paragraph | Table> = [];
  const runs = (text: string, header = false) => minutesEmphasis(text)
    .map((part) => new TextRun({ text: part.text, bold: header || part.bold }));

  children.push(
    new Paragraph({
      text: `${meeting.title} - ${partial ? "Minutes from partial transcript / 基于部分逐字稿的纪要" : "Minutes"}`,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
    }),
  );

  if (!blocks.some((block) => block.kind === "table")) {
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
      ["Minutes language", meeting.minutes?.outputLang ? String(meeting.minutes.outputLang) : ""],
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
  }

  for (const b of blocks) {
    if (b.kind === "table") {
      children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [b.headers, ...b.rows].map((row, index) => new TableRow({
          tableHeader: index === 0,
          children: row.map((text) => new TableCell({
            children: [new Paragraph({ children: runs(text, index === 0) })],
          })),
        })),
      }));
      continue;
    }
    if (b.kind === "heading" || b.kind === "subheading") {
      children.push(
        new Paragraph({
          children: runs(b.text),
          heading: b.kind === "heading" ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
          spacing: { before: 120, after: 120 },
        }),
      );
      continue;
    }
    if (b.kind === "bullet") {
      children.push(
        new Paragraph({
          children: runs(b.text),
          bullet: { level: b.indent ?? 0 },
          spacing: { after: 60 },
        }),
      );
      continue;
    }
    children.push(new Paragraph({
      children: runs(b.text),
      spacing: { after: 120 },
      ...(b.kind === "quote" ? { indent: { left: 360 } } : {}),
    }));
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
  const filename = `${meeting.title || "minutes"}.minutes.docx`;

  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
