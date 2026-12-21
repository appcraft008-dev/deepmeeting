import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { exportLayout } from "../launchExport";
import { buildMinutesWord, buildTranscriptWord } from "../meetingWord";

test("email attachments and default downloads use identical Word section settings", async () => {
  const meeting = { id: "qa", title: "QA", meetingAt: new Date(0), durationMinutes: 1, location: null, attendees: [] };
  const minutes = { minutesText: "QA", outputLang: "en", minutesJson: {} };
  const layout = exportLayout(new URLSearchParams());
  async function section({ content }: { content: Buffer }) {
    const xml = await (await JSZip.loadAsync(content)).file("word/document.xml")!.async("string");
    const properties = xml.match(/<w:sectPr>[\s\S]*?<\/w:sectPr>/);
    assert.ok(properties);
    return properties[0];
  }
  assert.equal(await section(await buildMinutesWord(meeting, minutes)),
    await section(await buildMinutesWord(meeting, minutes, false, false, layout)));
  assert.equal(await section(await buildTranscriptWord(meeting, [])),
    await section(await buildTranscriptWord(meeting, [], {}, layout)));
});
