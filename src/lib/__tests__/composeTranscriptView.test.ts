import test from "node:test";
import assert from "node:assert/strict";

import * as transcriptView from "../composeTranscriptView";
import { prisma } from "../db";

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

test("guest transcript keeps a short reply from a different diarized speaker", async t => {
  const segments = [
    { startSec: 0, endSec: 3, speakerRaw: "Speaker 1", text: "Can we start?" },
    { startSec: 3.1, endSec: 3.8, speakerRaw: "Speaker 2", text: "Yes." },
  ];
  const original = prisma.meeting.findUnique;
  t.after(() => { prisma.meeting.findUnique = original; });
  Object.assign(prisma.meeting, { findUnique: async () => ({
    userId: null, transcript: { diarized: true, rawJson: { segments } },
  }) });
  assert.deepEqual((await transcriptView.composeTranscriptView("guest")).segments, segments);
});
