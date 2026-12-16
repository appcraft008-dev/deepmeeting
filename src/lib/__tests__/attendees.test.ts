import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAttendees } from "../attendees";

test("pasted lists accept mixed punctuation and keep names and terms intact", () => {
  const entries = parseAttendees("1、李明，王婷; José García\r\n• Mary Jane Smith\n2. Aster Labs｜DCI/DCA、GPT-3.7\n（四）josé García\n- 李明");
  assert.deepEqual(entries.map(({ display }) => display), [
    "李明", "王婷", "José García", "Mary Jane Smith", "Aster Labs", "DCI/DCA", "GPT-3.7",
  ]);
  assert.deepEqual(parseAttendees("\n ,；"), []);
});
