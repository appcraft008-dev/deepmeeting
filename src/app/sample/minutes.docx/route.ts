import { buildMinutesWord } from "../../../lib/meetingWord";
import { chapters, clips, sampleTitle } from "../../../lib/sampleMeeting";

export const dynamic = "force-static";

export async function GET() {
  const minutesText = chapters.map(({ title, body, sources }) =>
    `## ${title}\n${body}${sources.map(i => `［${clips[i][0]}］`).join("")}`
  ).join("\n\n");
  const file = await buildMinutesWord({
    id: "sample", title: "示例 · " + sampleTitle, meetingAt: new Date("2026-03-16T08:00:00Z"),
    durationMinutes: 32, location: "线上", attendees: ["陈远", "林楠", "发言人 3"],
  }, { minutesText, outputLang: "zh", minutesJson: null });
  return new Response(new Uint8Array(file.content), { headers: {
    "Content-Type": file.contentType,
    "Content-Disposition": 'attachment; filename="DeepMeeting-sample.docx"',
  } });
}
