import test from "node:test";
import assert from "node:assert/strict";

import { shouldUseChunkedAsr, validateTranscriptCompleteness } from "../transcriptQualityGate";

test("long paid audio uses chunked ASR by default", () => {
  assert.equal(
    shouldUseChunkedAsr({
      asrMode: "deepgram",
      durationSec: 146 * 60,
      paid: true,
    }),
    true,
  );
});

test("short audio keeps configured deepgram path", () => {
  assert.equal(
    shouldUseChunkedAsr({
      asrMode: "deepgram",
      durationSec: 8 * 60,
      paid: true,
    }),
    false,
  );
});

test("explicit whisper mode always uses chunked ASR", () => {
  assert.equal(
    shouldUseChunkedAsr({
      asrMode: "whisper",
      durationSec: 8 * 60,
      paid: true,
    }),
    true,
  );
});

test("catastrophic transcript gaps fail completeness gate", () => {
  const result = validateTranscriptCompleteness({
    durationSec: 146 * 60,
    segments: [
      { startSec: 0, endSec: 1800, text: "recognized opening" },
      { startSec: 3600, endSec: 3620, text: "tiny middle" },
      { startSec: 8400, endSec: 8420, text: "tiny ending" },
    ],
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /gap/i);
});

test("sparse long transcript fails completeness gate", () => {
  const result = validateTranscriptCompleteness({
    durationSec: 146 * 60,
    segments: [{ startSec: 0, endSec: 8700, text: "short ".repeat(500) }],
  });

  assert.equal(result.ok, false);
  assert.match(result.reason, /density/i);
});

test("complete long transcript passes completeness gate", () => {
  const segments = Array.from({ length: 73 }).map((_, i) => ({
    startSec: i * 120,
    endSec: i === 72 ? 8759 : (i + 1) * 120,
    text: "discussion ".repeat(180),
  }));

  const result = validateTranscriptCompleteness({
    durationSec: 8759,
    segments,
  });

  assert.equal(result.ok, true);
});
