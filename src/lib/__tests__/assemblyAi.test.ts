import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeAssemblyAi, matchesSpeakerCount } from "../assemblyAi";

test("AssemblyAI utterances and words keep original text, matched speakers and seconds", () => {
  const first = { start: 850, end: 1210, text: "你好。", speaker: "B" };
  const second = { start: 2500, end: 4500, text: "Buenos días.", speaker: "A" };
  const unknown = { start: 1650, end: 1950, text: "Hello" };
  const { segments, words, diarized } = normalizeAssemblyAi({
    utterances: [second, first, unknown, { start: 4700, end: 4900, text: "Past file" }],
    words: [first, unknown, { ...second, text: "Buenos", end: 2900 }],
  }, 4);
  assert.equal(diarized, true);
  assert.deepEqual(segments, [
    { startSec: 0.85, endSec: 1.21, speakerRaw: "Speaker 1", text: "你好。" },
    { startSec: 1.65, endSec: 1.95, speakerRaw: "Unknown speaker", text: "Hello" },
    { startSec: 2.5, endSec: 4, speakerRaw: "Speaker 2", text: "Buenos días." },
  ]);
  assert.deepEqual(words.map((word) => [word.start, word.end, word.word, word.speaker]), [
    [0.85, 1.21, "你好。", 0], [1.65, 1.95, "Hello", undefined], [2.5, 2.9, "Buenos", 1],
  ]);
});

test("a single mid-sentence fragment cannot validate a requested extra speaker", () => {
  const segments = [
    { startSec: 0, endSec: 11, speakerRaw: "Speaker 1", text: "Any requests?" },
    { startSec: 11, endSec: 62.4, speakerRaw: "Speaker 2", text: "We received a" },
    { startSec: 62.4, endSec: 62.89, speakerRaw: "Speaker 3", text: "request" },
    { startSec: 62.89, endSec: 68, speakerRaw: "Speaker 2", text: "for longer opening hours." },
  ];
  assert.equal(matchesSpeakerCount(segments, 3), false);
  assert.equal(matchesSpeakerCount(segments, 2), false);
  assert.equal(matchesSpeakerCount([...segments, { ...segments[2], startSec: 70, endSec: 72 }], 3), true);
  segments[2].text = "Yes.";
  assert.equal(matchesSpeakerCount(segments, 3), true);
  segments[2].text = "好";
  segments[1].text = "可以吗？";
  assert.equal(matchesSpeakerCount(segments, 3), true);
});
