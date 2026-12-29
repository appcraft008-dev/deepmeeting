import assert from "node:assert/strict";
import test from "node:test";
import { languages } from "../workspaceLanguage";
import { isMeetingLanguage, isMinutesLanguage, minutesFallback } from "../minutesModes";
import { resolveMinutesLanguage } from "../langDetect";
import copy from "../../app/settingsCopy.json";

test("settings translations cover every locale and every key", () => {
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(languages).sort());
  for (const labels of Object.values(copy)) {
    assert.deepEqual(Object.keys(labels), Object.keys(copy.en));
    assert.ok(Object.values(labels).every(s => s.trim()));
  }
});

test("recognition codes are separate from output script and UI locale", () => {
  for (const invalid of ["__proto__", "constructor", "", [], null, "zz"]) {
    assert.equal(isMinutesLanguage(invalid), false);
    assert.equal(isMeetingLanguage(invalid), false);
  }
  assert.equal(isMeetingLanguage("zh-Hant"), false);
  assert.equal(isMinutesLanguage("zh-Hant"), true);
  assert.equal(minutesFallback("auto", "zh-CN"), "zh");
  assert.equal(minutesFallback("auto", "pt-BR"), "pt");
  assert.equal(minutesFallback("ja", "fr"), "ja");
});

test("explicit output outranks detected language, then preference and UI", async t => {
  const segments = [{ text: "東京で会議を開きます。Meeting in Tokyo." }];
  const previous = process.env.OPENAI_API_KEY;
  const tokenhub = process.env.TOKENHUB_API_KEY;
  process.env.OPENAI_API_KEY = "fixture";
  process.env.TOKENHUB_API_KEY = "";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
    if (tokenhub === undefined) delete process.env.TOKENHUB_API_KEY;
    else process.env.TOKENHUB_API_KEY = tokenhub;
  });
  let content = "ja";
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: { content } }] }));
  assert.equal(await resolveMinutesLanguage("fr", "de", segments), "fr");
  assert.equal(request.mock.callCount(), 0);
  assert.equal(await resolveMinutesLanguage("auto", "de", segments), "ja");
  content = "auto";
  assert.equal(await resolveMinutesLanguage("auto", "de", segments), "de");
  assert.equal(await resolveMinutesLanguage("auto", minutesFallback("auto","es"), segments), "es");
});
