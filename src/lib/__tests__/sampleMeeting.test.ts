import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { GET } from "../../app/sample/minutes.docx/route";
import { clips, chapters } from "../sampleMeeting";

test("the public sample has five chapters and playable sources for each citation", () => {
  assert.equal(chapters.length, 5);
  assert.deepEqual(chapters.flatMap(c => c.sources), clips.map((_, i) => i));
  clips.forEach((_, i) => assert.ok(readFileSync(`public/workspace/sample-${i}.mp3`).length > 0));
});

test("sample Word export needs no meeting, session or payment", async () => {
  const response = await GET();
  assert.match(response.headers.get("content-disposition")!, /attachment;.*sample\.docx/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.toString("ascii", 0, 2), "PK");
  assert.ok(bytes.includes("word/document.xml"));
});
