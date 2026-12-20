import assert from "node:assert/strict";
import test from "node:test";
import { languages, systemLanguage } from "../workspaceLanguage";
import copy from "../../app/workspaceCopy.json";

test("workspace resolves device languages and falls back to English", () => {
  for (const [locale, expected] of Object.entries({
    "zh-Hant-HK": "zh-Hant", "zh-TW": "zh-Hant", "zh-Hans": "zh-CN", "pt-PT": "pt-BR",
    "de-AT": "de", "nl-NL": "en",
  })) assert.equal(systemLanguage(locale), expected);
});

test("every workspace language has all labels", () => {
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(languages).sort());
  for (const labels of Object.values(copy)) {
    assert.deepEqual(Object.keys(labels).sort(), Object.keys(copy.en).sort());
    assert.ok(Object.values(labels).every(value => value.trim()));
  }
});
