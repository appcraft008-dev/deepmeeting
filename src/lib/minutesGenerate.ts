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

  const user = `
Generate high-quality meeting minutes from the transcript.

LANGUAGE REQUIREMENT:
- Write the minutes in ${lang === "auto" ? "the same language as the transcript" : `the language code: ${lang}`}.
- Do NOT translate names.

STRUCTURE:
- 3-6 bullet points for Decisions (or Key Agreements if no decisions).
- Key Summary grouped by topics.
- Action Items as bullet list with: Owner / Task / Due date (or TBD).
- Risks & Open Questions.
- If uncertain, mark as (TBD) and do not fabricate.

MEETING META:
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
