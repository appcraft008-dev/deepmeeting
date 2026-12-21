import type { Layout } from "./launchExport";
import { Footer, PageNumber, AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { attendeesDisplayString } from "./attendees";
import { minutesEmphasis, minutesExportText, parseMinutesBlocks } from "./minutesBlocks";

const wordContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type MeetingDetails = {
  id: string;
  title: string;
  meetingAt: Date;
  durationMinutes: number | null;
  location: string | null;
  attendees: unknown;
};

type Segment = { startSec: number; endSec: number; speakerRaw: string; speakerEdited?: string; nameEdited?: string; text: string };

function fmtClock(sec: number) {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return hh > 0 ? `${hh}:${pad2(mm)}:${pad2(ss)}` : `${mm}:${pad2(ss)}`;
}

function wordDocument(children: Array<Paragraph | Table>, layout?: Layout) {
  const margin = layout ? Math.round(layout.margin*1440/25.4) : undefined;
  return new Document({
    styles: {
      default: {
        document: {
          run: {
            font: { ascii: layout?.font ?? "Arial", hAnsi: layout?.font ?? "Arial", eastAsia: layout?.font === "Times New Roman" ? "SimSun" : "Microsoft YaHei" },
            size: (layout?.size ?? 11) * 2,
          },
          paragraph: {
            spacing: { line: Math.round((layout?.line ?? 1.15) * 240) },
          },
        },
      },
    },
    sections: [{
      children,
      properties: layout && { page: {
        size: layout.paper === "Letter" ? { width: 12240, height: 15840 } : { width: 11906, height: 16838 },
        margin: { top: margin, bottom: margin, left: margin, right: margin, footer: 420 },
      } },
      footers: layout?.pages ? { default: new Footer({ children: [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT] })] }),
      ] }) } : undefined,
    }],
  });

}

async function wordAttachment(meeting: MeetingDetails, kind: "minutes" | "transcript" | "summary", preview: boolean, children: Array<Paragraph | Table>, layout?: Layout) {
  return {
    filename: `${meeting.title || kind}.${kind}${preview ? ".preview" : ""}.docx`,
    content: await Packer.toBuffer(wordDocument(children, layout)),
    contentType: wordContentType,
  };
}

export async function buildMinutesWord(
  meeting: MeetingDetails,
  minutes: { minutesText: string; outputLang: string; minutesJson: unknown } | null,
  preview = false,
  summary = false,
  layout?: Layout,
) {
  const partial = (minutes?.minutesJson as { partialTranscript?: boolean } | null)?.partialTranscript === true;
  const minutesText = minutes?.minutesText || "";
  const exportedAt = new Date();

  const blocks = parseMinutesBlocks(minutesExportText(minutesText));

  const children: Array<Paragraph | Table> = [];
  const runs = (text: string, header = false) => minutesEmphasis(text)
    .map((part) => new TextRun({ text: part.text, bold: header || part.bold }));

  children.push(
    new Paragraph({
      text: `${meeting.title} - ${summary ? "Summary / 会议总结" : preview ? "Minutes preview / 纪要预览" : partial ? "Minutes from partial transcript / 基于部分逐字稿的纪要" : "Minutes"}`,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
    }),
  );

  if (!summary && !blocks.some((block) => block.kind === "table")) {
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
      ["Minutes language", minutes?.outputLang || ""],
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
          cantSplit: true,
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
          keepNext: true,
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

  return wordAttachment(meeting, summary ? "summary" : "minutes", preview, children, layout);
}

export async function buildTranscriptWord(
  meeting: MeetingDetails,
  segments: Segment[],
  { partial = false, preview = false } = {},
  layout?: Layout,
) {
  const sortedSegments = segments.slice().sort((a, b) => a.startSec - b.startSec);
  const children: Paragraph[] = [];

  const exportedAt = new Date();

  children.push(
    new Paragraph({
      text: `${meeting.title} - ${preview ? "Transcript preview / 逐字稿预览" : partial ? "Partial transcript / 部分逐字稿" : "Transcript"}`,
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

  for (const s of sortedSegments) {
    const speaker = String(s.nameEdited || s.speakerEdited || s.speakerRaw || "Speaker");
    const ts = `${fmtClock(s.startSec)}–${fmtClock(s.endSec)}`;
    const text = String(s.text || "").trim();

    children.push(
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({ text: `${speaker} · `, bold: true }),
          ...(layout?.stamps === false ? [] : [new TextRun({ text: `[${ts}]`, color: "666666" })]),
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

  return wordAttachment(meeting, "transcript", preview, children, layout);
}
