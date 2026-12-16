import { openaiChatComplete } from "./openai";

export type TranscriptSeg = {
  startSec: number;
  endSec: number;
  speakerRaw: string;
  speakerEdited?: string;
  nameEdited?: string;
  text: string;
};

function formatTranscriptForPrompt(segments: TranscriptSeg[]) {
  // Keep prompt size reasonable.
  // We include timestamps for traceability.
  const lines: string[] = [];
  for (const s of segments) {
    const who = s.nameEdited || s.speakerEdited || s.speakerRaw || "Speaker";
    const start = Number.isFinite(s.startSec) ? s.startSec.toFixed(1) : "?";
    const end = Number.isFinite(s.endSec) ? s.endSec.toFixed(1) : "?";
    const t = String(s.text || "").trim();
    if (!t) continue;
    lines.push(`[${start}-${end}] ${who}: ${t}`);
  }
  return lines.join("\n");
}

export async function generateMinutes(args: {
  title: string;
  meetingAtIso: string;
  attendees: string;
  location?: string | null;
  segments: TranscriptSeg[];
  outputLang: string; // ISO-639-1 (en/zh/es/..), or "auto"
  durationSec?: number;
  detailLevel?: "short" | "detailed";
  focus?: string;
}) {
  const transcript = formatTranscriptForPrompt(args.segments);
  const lang = String(args.outputLang || "auto").toLowerCase();

  const system =
    "You are a professional meeting minutes assistant. Produce clear, structured minutes that can be sent to attendees.";

  const user = `
Write business meeting minutes in ${lang === "auto" ? "the dominant language of the transcript" : `the language code ${lang}`}. Keep original names.
Use Markdown without code fences or a document title. Use ## for section headings, ### for subheadings, - for bullets, and standard pipe tables with a header and separator row. Localize all headings and column labels. Use these sections in order:

1. 会议基本信息 / Meeting information. A two-column field/value table with topic, meeting format, duration, participating organizations, key people and languages. Use the supplied duration when available, otherwise mark it unconfirmed. Identify people and roles only when supported by the transcript or metadata. Speaker numbers alone are not names.
2. 会议背景与开场 / Background and opening. Summarize the meeting purpose, prior progress and what participants wanted to align.
3. 分议题纪要 / Discussion by agenda item. Use an individual ### heading for each topic in meeting order, with the key facts, views and conclusions. Distinguish proposals from decisions. Use tables when comparing metrics, markets, or outcomes and plans. Preserve figures, units and uncertainty.
4. 行动项汇总 / Action items. One table with exactly four columns: number, action, responsible party, and deadline or milestone. List each agreed action once. No additional Follow-up section. If a deadline or owner was not stated, use the localized equivalent of 待确认. If there are no agreed actions, say so in this section.
5. 待核实事项 / Items to verify. Include this section only if there are concrete uncertainties, such as conflicting figures, ambiguous names, or unconfirmed terminology. Describe the specific uncertainty and preserve the alternatives.

Use only the supplied meeting information and transcript as evidence. Append a source marker like {{t:12.3}} to key figures, commitments and action descriptions, using an exact segment start from the transcript. Put the marker inside the relevant bullet or table cell. Do not invent timestamps. Use literal text for uncertain facts. Escape literal pipes inside table cells with a backslash.

MEETING META:
- Title: ${args.title}
- Time: ${args.meetingAtIso}
- Location: ${args.location || "(unspecified)"}
- Attendees: ${args.attendees}
- Audio duration in seconds: ${args.durationSec ?? "(unavailable)"}
- Detail: ${args.detailLevel ?? "short"}
- Requested focus: ${args.focus || "(none)"}

TRANSCRIPT:
${transcript}
`;

  const minutesText = await openaiChatComplete({
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.2,
  });

  return { minutesText };
}
