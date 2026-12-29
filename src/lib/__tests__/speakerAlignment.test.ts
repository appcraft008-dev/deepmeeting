import { test } from "node:test";
import assert from "node:assert/strict";
import { alignSpeakerTurns } from "../speakerAlignment";

const words = ["One.", "Two.", "Three.", "Four.", "Five.", "Six."].map((word, i) => ({
  start: i * 4, end: i * 4 + 3, word, punctuated_word: word, speaker: [0, 1, 0][i % 3],
}));
const input = {
  segments: [{ startSec: 0, endSec: 23, speakerRaw: "Speaker 1", text: "One. Two. Three. Four. Five. Six." }],
  words, diarized: true,
};
const turns = words.map((w, i) => ({ start: w.start, end: w.end, speaker: [2, 0, 1][i % 3] }));

test("recover a merged voice without changing words, times or the input", () => {
  const result = alignSpeakerTurns(input, turns, 3);
  assert.deepEqual(result?.segments.map(s => s.speakerRaw), [1, 2, 3, 1, 2, 3].map(n => "Speaker " + n));
  assert.deepEqual(result?.words, words.map((w, i) => ({ ...w, speaker: i % 3 })));
  assert.equal(result?.segments.map(s => s.text).join(" "), input.segments[0].text);
  assert.equal(words[2].speaker, 0);
});

test("reject weak or inconsistent acoustic evidence", () => {
  const conflicting = words.map((w, i) => ({ ...w, speaker: i % 2 }));
  assert.equal(alignSpeakerTurns({ ...input, words: conflicting }, turns, 3), null);
  assert.equal(alignSpeakerTurns(input, turns, 4), null);
  assert.equal(alignSpeakerTurns(input, turns.slice(1), 3), null);
  assert.equal(alignSpeakerTurns(input, [...turns].reverse(), 3), null);
  assert.equal(alignSpeakerTurns(input, [{ ...turns[0], end: 4.1 }, ...turns.slice(1)], 3), null);
  assert.equal(alignSpeakerTurns({ ...input, words: words.slice(1) }, turns, 3), null);
  assert.equal(alignSpeakerTurns({ ...input, words: [] }, turns, 3), null);
  assert.equal(alignSpeakerTurns(input, turns.map((t, i) => i === 2 ? { ...t, speaker: 0 } : t), 3), null);
});
