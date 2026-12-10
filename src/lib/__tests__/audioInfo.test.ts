import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getAudioDurationSec } from "../audioInfo";

test("reads audio duration from a WebM recording without container duration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "deepmeeting-audio-"));
  const recording = join(directory, "recording.webm");
  try {
    const audio = execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:a", "libopus", "-f", "webm", "pipe:1",
    ]);
    await writeFile(recording, audio);

    const duration = await getAudioDurationSec(recording);
    assert.ok(Math.abs(duration - 2) < 0.1, `Expected 2 seconds, got ${duration}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
