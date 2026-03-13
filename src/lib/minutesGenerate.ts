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
}) {
  const transcript = formatTranscriptForPrompt(args.segments);
  const lang = String(args.outputLang || "auto").toLowerCase();

  const system =
    "You are a professional meeting minutes assistant. Produce clear, structured minutes that can be sent to attendees.";

  const isZh = lang.startsWith("zh");
  const sec1 = isZh ? "会议主要议题和内容" : "Main topics & discussion";
  const sec2 = isZh ? "会议结论" : "Conclusions";
  const sec3 = isZh ? "遗留问题和下一步计划" : "Open issues & next steps";

  const user = `
Generate high-quality meeting minutes from the transcript.

LANGUAGE REQUIREMENT:
- Write the minutes in ${lang === "auto" ? "the same language as the transcript" : `the language code: ${lang}`}.
- Do NOT translate names.

OUTPUT FORMAT (STRICT):
- Use exactly these 3 sections, in this order.
- Each section should have 3-8 bullet points.
- Bullets must start with "- ".
- Do NOT fabricate; if unknown, write "(TBD)".

SECTIONS:
1) ${sec1}
2) ${sec2}
3) ${sec3}

MEETING META (do not repeat as a section):
- Title: ${args.title}
- Time: ${args.meetingAtIso}
- Location: ${args.location || "(unspecified)"}
- Attendees: ${args.attendees}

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
