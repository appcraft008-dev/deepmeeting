import { test } from "node:test";
import assert from "node:assert/strict";
import { applySpeakerSplit, speakerUnits } from "../speakerAlignment";

const words = ["One.", "Two.", "Three.", "Four.", "Five.", "Six."].map((word, i) => ({
  start: i * 4, end: i * 4 + 3, word, punctuated_word: word, speaker: [0, 1, 0][i % 3],
}));
const input = {
  segments: [{ startSec: 0, endSec: 23, speakerRaw: "Speaker 1", text: "One. Two. Three. Four. Five. Six." }],
  words, diarized: true,
};

test("split only one source at word boundaries without rewriting the other voices", () => {
  const units = speakerUnits(input, 3)!;
  const result = applySpeakerSplit(input, units, [2, 5], 3);
  assert.deepEqual(result?.segments.map(s => s.speakerRaw), [1, 2, 3, 1, 2, 3].map(n => "Speaker " + n));
  assert.deepEqual(result?.words, words.map((w, i) => ({ ...w, speaker: i % 3 })));
  assert.equal(result?.segments.map(s => s.text).join(" "), input.segments[0].text);
  assert.equal(words[2].speaker, 0);
});

test("reject accidental merges, unsupported splits, and inconsistent text", () => {
  const units = speakerUnits(input, 3)!;
  for (const indices of [[], [2], [2, 4], [2, 12], [0, 2, 3, 5]]) {
    assert.equal(applySpeakerSplit(input, units, indices, 3), null);
  }
  assert.equal(speakerUnits(input, 2), null);
  assert.equal(speakerUnits(input, 4), null);
  assert.equal(speakerUnits({ ...input, words: words.slice(1) }, 3), null);
  assert.equal(speakerUnits({ ...input, words: [] }, 3), null);
});

test("sentence ends, natural pauses and turns bound the acoustic samples", () => {
  const tokens = ["Are", "you", "ready?", "Yes.", "Next", "item."];
  const starts = [0, 0.3, 0.6, 0.9, 1.4, 2.6];
  const words = tokens.map((word, i) => ({
    start: starts[i], end: starts[i] + 0.25, word, punctuated_word: word, speaker: i === 3 ? 1 : 0,
  }));
  const segments = [{ startSec: 0, endSec: 3, speakerRaw: "Speaker 1", text: tokens.join(" ") }];
  const units = speakerUnits({ words, segments, diarized: true }, 3);
  assert.deepEqual(units?.map(u => u.boundary), [false, false, true, true, true, true]);
});

test("exclude the isolated forced label before searching for a real split", () => {
  const tokens = ["a", "request", "for", "help.", "Sure."];
  const words = tokens.map((word, i) => ({
    start: i, end: i + (i === 1 ? 0.95 : 1), word, punctuated_word: word, speaker: [0, 2, 0, 0, 1][i],
  }));
  const segments = words.map(w => ({
    startSec: w.start, endSec: w.end, speakerRaw: "Speaker " + (w.speaker + 1), text: w.word,
  }));
  const units = speakerUnits({ words, segments, diarized: true }, 3);
  assert.deepEqual(units?.map(u => u.speaker), [0, 0, 0, 0, 1]);
});

test("nested words cannot truncate the reconstructed speaker turn", () => {
  const nested = [...words, { ...words[5], start: 21, end: 21.3 }];
  const transcript = {
    ...input, words: nested,
    segments: [{ ...input.segments[0], text: nested.map(w => w.word).join(" ") }],
  };
  const result = applySpeakerSplit(transcript, speakerUnits(transcript, 3)!, [2, 5, 6], 3);
  assert.equal(result?.segments.at(-1)?.endSec, 23);
});
