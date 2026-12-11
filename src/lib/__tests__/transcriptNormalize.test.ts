import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeDeepgram } from "../transcriptNormalize";

test("joins Chinese character tokens while keeping spaces within Latin text", () => {
  const tokens = ["手", "机", "录", "音", "DeepMeeting", "review", "上", "传。"];
  const result = normalizeDeepgram({
    results: {
      channels: [{
        alternatives: [{
          words: tokens.map((word, i) => ({ word, start: i / 3, end: (i + 1) / 3, speaker: 0 })),
        }],
      }],
    },
  });
  assert.equal(result.segments[0]?.text, "手机录音 DeepMeeting review 上传。");
});
