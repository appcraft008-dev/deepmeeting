import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { attendeesDisplayString } from "@/lib/attendees";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

function parseMinutesToBlocks(txt: string): Array<{ kind: "h2" | "bullet" | "p"; text: string }> {
  const out: Array<{ kind: "h2" | "bullet" | "p"; text: string }> = [];
  const lines = String(txt || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim());

  for (const line of lines) {
    if (!line) continue;
    if (/^#+\s+/.test(line)) {
      out.push({ kind: "h2", text: line.replace(/^#+\s+/, "").trim() });
      continue;
    }
    if (line.startsWith("- ") || line.startsWith("• ") || line.startsWith("· ")) {
      out.push({ kind: "bullet", text: line.replace(/^[-•·]\s+/, "").trim() });
      continue;
    }
    // Heading heuristic: a short line ending with ':' or '：'
    if ((/[:：]$/.test(line) && line.length <= 40) || /^(会议主要议题和内容|会议结论|遗留问题和下一步计划)$/.test(line)) {
      out.push({ kind: "h2", text: line.replace(/[:：]$/, "").trim() });
      continue;
    }
    out.push({ kind: "p", text: line });
  }

  return out;
}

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

  const blocks = parseMinutesToBlocks(minutesText);

  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      text: `${meeting.title} - ${partial ? "Minutes from partial transcript / 基于部分逐字稿的纪要" : "Minutes"}`,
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

  for (const b of blocks) {
    if (b.kind === "h2") {
      children.push(
        new Paragraph({
          text: b.text,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 120, after: 120 },
        }),
      );
      continue;
    }
    if (b.kind === "bullet") {
      children.push(
        new Paragraph({
          text: b.text,
          bullet: { level: 0 },
          spacing: { after: 60 },
        }),
      );
      continue;
    }
    children.push(new Paragraph({ text: b.text, spacing: { after: 120 } }));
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
