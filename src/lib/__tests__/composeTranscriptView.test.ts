import test from "node:test";
import assert from "node:assert/strict";

import * as transcriptView from "../composeTranscriptView";

type Segment = {
  startSec: number;
  endSec: number;
  speakerRaw: string;
  text: string;
  speakerEdited?: string;
  nameEdited?: string;
};

test("auto merge keeps adjacent manually named speakers separate", () => {
  const merge = (transcriptView as unknown as {
    _test_autoMergeSameSpeaker?: (segments: Segment[]) => Segment[];
  })._test_autoMergeSameSpeaker;

  assert.equal(typeof merge, "function");

  const result = merge!([
    { startSec: 0, endSec: 5, speakerRaw: "Speaker 1", nameEdited: "杨扬", text: "First" },
    { startSec: 5, endSec: 10, speakerRaw: "Speaker 1", nameEdited: "集团CTIO", text: "Second" },
  ]);

  assert.equal(result.length, 2);
  assert.equal(result[0].nameEdited, "杨扬");
  assert.equal(result[1].nameEdited, "集团CTIO");
});

test("editor initialization prefers saved user segments", () => {
  const pick = (transcriptView as unknown as {
    _test_pickEditableSegments?: (
      editedJson: { segments?: Segment[]; userSegments?: Segment[] },
      rawJson: { segments?: Segment[] },
    ) => Segment[];
  })._test_pickEditableSegments;

  assert.equal(typeof pick, "function");

  const generated = [{ startSec: 0, endSec: 5, speakerRaw: "Speaker 1", text: "Generated" }];
  const corrected = [{ startSec: 0, endSec: 5, speakerRaw: "Speaker 1", nameEdited: "杨扬", text: "Corrected" }];

  assert.deepEqual(pick!({ segments: generated, userSegments: corrected }, { segments: generated }), corrected);
});
