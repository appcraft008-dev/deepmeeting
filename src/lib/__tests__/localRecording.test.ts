import test from "node:test";
import assert from "node:assert/strict";
import { recordingFile, sampleRate, silenceDetector, type Recording } from "../localRecording";

const draft: Recording = {
  owner: "owner", id: "local", started: 100, savedAt: 5100, frames: sampleRate * 5 + 2,
  state: "interrupted", details: { title: "Test" }, notes: "", marks: [2], gaps: [],
};

test("recovered WAV keeps sample order and the short final chunk without adding silence", async () => {
  const full = new Int16Array(sampleRate * 5);
  full[0] = 123;
  const file = recordingFile(draft, [full, new Int16Array([-123, 900])]);
  const data = new DataView(await file.arrayBuffer());
  assert.equal(data.getUint32(24, true), sampleRate);
  assert.equal(data.getUint32(40, true), draft.frames * 2);
  assert.equal(file.size, 44 + draft.frames * 2);
  assert.equal(data.getInt16(44, true), 123);
  assert.equal(data.getInt16(file.size - 4, true), -123);
  assert.equal(data.getInt16(file.size - 2, true), 900);
});

test("missing audio never becomes a successful upload", () => {
  assert.throws(() => recordingFile(draft, []));
  assert.throws(() => recordingFile(draft, [new Int16Array(sampleRate * 5)]));
  assert.throws(() => recordingFile({ ...draft, frames: 0 }, []));
});

test("silence is measured in recorded samples, excluding pauses", () => {
  const quiet = silenceDetector();
  assert.equal(quiet(0, 9 * sampleRate), false);
  assert.equal(quiet(0, sampleRate), true);
  assert.equal(quiet(0.5, sampleRate), false);
  assert.equal(quiet(0, 59 * sampleRate), false);
  assert.equal(quiet(null, 0), false);
  assert.equal(quiet(0, 59 * sampleRate), false);
  assert.equal(quiet(0, sampleRate), true);
  assert.equal(quiet(0.5, sampleRate), false);
});
