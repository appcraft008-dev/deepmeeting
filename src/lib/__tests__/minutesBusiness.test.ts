import test from "node:test";
import assert from "node:assert/strict";

import { _test_sectionTitles, sanitizeJsonFromLLM, normalizeMinutesJsonForMode } from "../minutesLLM";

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

test("sanitizeJsonFromLLM strips code fences", () => {
  const raw = "```json\n{\"a\":1}\n```";
  assert.equal(sanitizeJsonFromLLM(raw), '{"a":1}');
});

test("normalizeMinutesJsonForMode fills missing meeting sections", () => {
  const partial = {
    version: 1,
    mode: "meeting",
    detailLevel: "short",
    sections: [{ key: "decisions", title: "Decisions", items: [{ id: "1", text: "Pick pricing", refs: [] }] }],
  } as unknown as import("@/lib/minutesModes").MinutesJson;

  const normalized = normalizeMinutesJsonForMode(partial, { mode: "meeting", detailLevel: "short" });
  const keys = normalized.sections.map((s) => s.key);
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
