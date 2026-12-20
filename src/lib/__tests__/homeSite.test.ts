import assert from "node:assert/strict";
import test from "node:test";
import { languages } from "../workspaceLanguage";
import { homeOffer } from "../homeOffer";
import copy from "../../app/siteCopy.json";

test("all website languages omit pilot offers and describe the active pricing mode", () => {
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(languages).sort());
  for (const [locale, labels] of Object.entries(copy)) {
    assert.deepEqual(Object.keys(labels).sort(), Object.keys(copy.en).sort());
    assert.ok(Object.values(labels).every(s => s.trim() && !s.includes("300")));
    const free = homeOffer(labels, locale, null);
    assert.doesNotMatch(free, /€|UTC/);
    const paid = homeOffer(labels, locale, 300);
    assert.match(paid, /5/);
    assert.match(paid, /00:00 UTC/);
    assert.match(paid, /€3.99/);
    assert.doesNotMatch(paid, /\{/);
  }
});

test("preview copy reflects the configured limit, including sub-minute previews", () => {
  assert.match(homeOffer(copy.en, "en", 120), /2 min/);
  assert.match(homeOffer(copy.en, "en", 45), /45 sec/);
  assert.match(homeOffer(copy.en, "en", 0.75), /0.75 sec/);
});
