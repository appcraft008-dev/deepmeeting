import test from "node:test";
import assert from "node:assert/strict";
import { eligibleForTrial, completeTrialMinutes } from "../proTrial";

test("only full, measured transcripts within the grant limit qualify", () => {
  assert.ok(eligibleForTrial({ durationSec: 3600 }, 3600));
  for (const raw of [null, {}, { durationSec: "60" }, { durationSec: -1 }, { durationSec: 0 },
    { durationSec: 3600.01 }, { durationSec: 12, preview: true }, { durationSec: Infinity }]) {
    assert.equal(eligibleForTrial(raw, 3600), false);
  }
  assert.equal(eligibleForTrial({ durationSec: 601 }, 600), false);
});

test("a truncated or empty chapter cannot consume the grant", () => {
  const chapters = ["Meeting", "Background", "Topics", "Decisions", "Actions"].map(t => "## " + t + "\nContent");
  assert.ok(completeTrialMinutes(chapters.join("\n")));
  assert.ok(!completeTrialMinutes(chapters.slice(0,4).join("\n")));
  assert.ok(!completeTrialMinutes(chapters.slice(0,4).join("\n") + "\n## Actions\n"));
});
