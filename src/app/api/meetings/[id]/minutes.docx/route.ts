import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { minutes: true },
  });

  if (!meeting) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (meeting.payStatus !== "PAID") return NextResponse.json({ error: "payment required" }, { status: 402 });

  // NOTE: Paid users can download minutes DOCX indefinitely.

  const minutesText = meeting.minutes?.minutesText || "";

  const paras = String(minutesText)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      text: `${meeting.title} - Minutes`,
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

  for (const p of paras) {
    // Simple heuristic: treat lines ending with ":" or starting with "#" as headings.
    const isHeading = /^#+\s+/.test(p) || /：$/.test(p) || /:$/.test(p);
    if (isHeading) {
      children.push(new Paragraph({ text: p.replace(/^#+\s+/, ""), heading: HeadingLevel.HEADING_2, spacing: { after: 120 } }));
    } else {
      children.push(new Paragraph({ text: p, spacing: { after: 220 } }));
    }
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
  const filename = `${meeting.title || "minutes"}.minutes.docx`;

  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}
