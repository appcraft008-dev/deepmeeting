import assert from "node:assert/strict";
import { test } from "node:test";
import { generateMinutes } from "../minutesGenerate";

test("detailed minutes use ordered evidence from the entire long transcript", async (t) => {
  const settings = { TOKENHUB_API_KEY: "minutes-test-fixture", TOKENHUB_REGION: "singapore" };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const segments = Array.from({ length: 60 }, (_, i) => ({
    startSec: i * 10, endSec: i * 10 + 5, speakerRaw: "Speaker 1",
    text: `Fact ${i + 1} ${"Support for the decision. ".repeat(24)}`,
  }));
  const evidenceCalls: string[] = [];
  let finalPrompt = "";
  let reviewPrompt = "";
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.equal(input, "https://tokenhub-intl.tencentmaas.com/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer minutes-test-fixture");
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.model, "hy4-flash");
    assert.deepEqual(payload.thinking, { type: "disabled" });
    const prompt = payload.messages[1].content as string;
    let content;
    if (prompt.includes("TRANSCRIPT EXCERPTS:")) {
      evidenceCalls.push(prompt);
      content = prompt.match(/^\[S\d+\].+/gm)?.map((line) => line.split(" Support")[0]).join("\n");
    } else if (prompt.includes("DRAFT:")) {
      reviewPrompt = prompt;
      content = "## 1. Meeting information\n- First {{s:S1}}. Last {{s:S60}}.";
    } else {
      finalPrompt = prompt;
      content = "## 1. Meeting information\n- First {{s:S1}}.";
    }
    return Response.json({ choices: [{ message: { content } }] });
  });
  const result = await generateMinutes({ title: "Test", meetingAtIso: "2026-01-01", attendees: "", segments, outputLang: "en" });
  assert.ok(evidenceCalls.length >= 3);
  for (const prompt of evidenceCalls) assert.match(prompt, /explicit first-person commitment/);
  assert.deepEqual(evidenceCalls.flatMap((prompt) => [...prompt.matchAll(/^\[S(\d+)\]/gm)].map((match) => Number(match[1]))),
    segments.map((_, i) => i + 1));
  for (const prompt of [finalPrompt, reviewPrompt]) {
    assert.doesNotMatch(prompt, /\p{Script=Han}/u);
    assert.match(prompt, /People and organizations/);
    assert.match(prompt, /without a second speaker/);
  }
  assert.match(finalPrompt, /- Detail: detailed/);
  assert.match(finalPrompt, /\[S1\].*Fact 1[\s\S]+\[S60\].*Fact 60/);
  assert.match(reviewPrompt, /DRAFT:[\s\S]*First \{\{s:S1\}\}[\s\S]*later amendments/);
  assert.match(result.minutesText, /First \{\{t:0\}\}.*Last \{\{t:590\}\}/);
});

test("minutes continue using OpenAI when TokenHub is not configured", async (t) => {
  const settings = { TOKENHUB_API_KEY: "", OPENAI_API_KEY: "openai-test-fixture", MINUTES_MODEL: "fixture-model" };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  let summaryPrompt = "";
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.equal(input, "https://api.openai.com/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer openai-test-fixture");
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.model, "fixture-model");
    if (payload.messages[1].content.includes("Write business meeting minutes")) {
      assert.doesNotMatch(payload.messages[1].content.split("MEETING META:")[0], /\p{Script=Han}/u);
      assert.match(payload.messages[1].content, /東京/);
    }
    assert.equal(payload.thinking, undefined);
    if (payload.messages[0].content.includes("Summarize meeting evidence")) {
      summaryPrompt = payload.messages[1].content;
      return Response.json({ choices: [{ message: { content: "Library hours were reviewed. {{s:S1}}" } }] });
    }
    return Response.json({ choices: [{ message: { content: "Meeting information" } }] });
  });
  const result = await generateMinutes({
    title: "東京", meetingAtIso: "2026-01-01", attendees: "",
    segments: [{ startSec: 8, endSec: 14, speakerRaw: "Speaker 1", text: "We reviewed library hours. Nous allons préparer douze affiches." }],
    outputLang: "es", detailLevel: "short", includeBrief: true,
  });
  assert.match(summaryPrompt, /opening sentence/);
  assert.match(summaryPrompt, /We reviewed library hours/);
  assert.equal(result.briefText, "Library hours were reviewed. {{t:8}}");
  assert.equal(result.minutesText, "Meeting information");
});
