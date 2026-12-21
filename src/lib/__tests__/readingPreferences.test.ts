import { test } from "node:test";
import assert from "node:assert/strict";
import { displayName } from "../readingPreferences";

test("display names preserve multilingual text and reject empty, oversized and control input", () => {
  assert.equal(displayName("  李 明 🌍  "), "李 明 🌍");
  assert.equal(displayName("a".repeat(80)), "a".repeat(80));
  for (const value of [" ", null, 3, "a".repeat(81), "a\nb", "a\u202eb"]) {
    assert.equal(displayName(value), null);
  }
});
