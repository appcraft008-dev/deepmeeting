import { normalizeDeepgram } from "../transcriptNormalize";
import { speakerTurnsFromDeepgram } from "../diarizeFromDeepgram";
import { previewSegments } from "../transcriptSegments";
import test from "node:test";
import assert from "node:assert/strict";
import { reviewSpeakers, parseNames } from "../speakerReview";

const segments = [
  { speakerRaw: "Speaker 1", startSec: 0, endSec: 4, text: "大家好，我是王丽。今天讨论进度。" },
  { speakerRaw: "Speaker 2", startSec: 4, endSec: 9, text: "请陈珂检查计划。" },
  { speakerRaw: "Speaker 1", startSec: 9, endSec: 15, text: "预算下周核对。" },
  { speakerRaw: "(silence)", startSec: 15, endSec: 18, text: "(silence)" },
];

test("confirmation modes skip non-diarized and already reviewed batches", () => {
  const input = { segments, diarized: true, mode: "exceptions" };
  assert.deepEqual(reviewSpeakers({ ...input, diarized: false }), []);
  assert.deepEqual(reviewSpeakers({ ...input, mode: "automatic" }), []);
  assert.deepEqual(reviewSpeakers({ ...input, segments: segments.slice(-1) }), []);
  const names = { "Speaker 1": "王丽", "Speaker 2": "Lina" };
  assert.deepEqual(reviewSpeakers({ ...input, names }), []);
  assert.equal(reviewSpeakers({ ...input, names, mode: "always" }).length, 2);
  assert.deepEqual(reviewSpeakers({ ...input, confirmed: Object.keys(names), mode: "always" }), []);
});

test("suggestions require evidence and never prefill a name or infer attendance", () => {
  const rows = reviewSpeakers({ segments, mode: "exceptions", diarized: true, attendees: ["王丽", "陈珂"] });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].suggestions.map(s => s.name), ["王丽"]);
  assert.equal(rows[0].name, "");
  assert.equal(rows[1].suggestions.length, 0);
  assert.deepEqual(parseNames(rows, { "Speaker 1": " Ada ", "Speaker 2": "" }), { "Speaker 1": "Ada", "Speaker 2": "" });
  assert.equal(parseNames(rows, { "Speaker 1": "Ada" }), null);
  assert.equal(parseNames(rows, { "Speaker 1": "Ada", "Speaker 3": "X" }), null);
  assert.equal(parseNames(rows, { "Speaker 1": "", "Speaker 2": "x".repeat(81) }), null);
});

test("conflicting introductions remain visible without overwriting a manual name", () => {
  const rows = reviewSpeakers({ segments: [...segments, { ...segments[2], text: "我是陈珂。" }],
    names: { "Speaker 1": "手动姓名" }, diarized: true, mode: "exceptions" });
  assert.equal(rows[0].name, "手动姓名");
  assert.deepEqual(rows[0].suggestions.map(s => s.name), ["王丽", "陈珂"]);
  assert.ok(rows[0].uncertain);
});

test("fallback speaker numbers do not trigger review when Deepgram returned no speaker data", () => {
  const raw = { results: { channels: [{ alternatives: [{ words: [{ word: "hello", start: 0, end: 1 }] }] }] } };
  assert.equal(normalizeDeepgram(raw).diarized, false);
  assert.deepEqual(speakerTurnsFromDeepgram(raw), []);
});

test("preview excludes turns straddling or starting beyond its boundary before speaker merging", () => {
  assert.deepEqual(previewSegments(segments, 4), [segments[0]]);
  assert.deepEqual(previewSegments(segments, 6), [segments[0]]);
});
