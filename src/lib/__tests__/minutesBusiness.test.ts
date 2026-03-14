import test from "node:test";
import assert from "node:assert/strict";

import { _test_sectionTitles } from "../minutesLLM";

test("business meeting sections are stable and ordered", () => {
  const secs = _test_sectionTitles("meeting");
  const keys = secs.map((s) => s.key);
  assert.deepEqual(keys, [
    "context",
    "decisions",
    "customer_signals",
    "metrics_impact",
    "risks_blockers",
    "action_items",
    "open_questions",
  ]);
});
