import assert from "node:assert/strict";
import { test } from "node:test";
import { generateMinutes } from "../minutesGenerate";

test("detailed minutes use ordered evidence from the entire long transcript", async (t) => {
  const priorKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "minutes-test-fixture";
  t.after(() => {
    if (priorKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = priorKey;
  });
  const segments = Array.from({ length: 60 }, (_, i) => ({
    startSec: i * 10, endSec: i * 10 + 5, speakerRaw: "Speaker 1",
    text: `Fact ${i + 1} ${"Support for the decision. ".repeat(24)}`,
  }));
  const evidenceCalls: string[] = [];
  let finalPrompt = "";
  let reviewPrompt = "";
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    const prompt = JSON.parse(String(init.body)).messages[1].content as string;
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
  assert.deepEqual(evidenceCalls.flatMap((prompt) => [...prompt.matchAll(/^\[S(\d+)\]/gm)].map((match) => Number(match[1]))),
    segments.map((_, i) => i + 1));
  assert.match(finalPrompt, /- Detail: detailed/);
  assert.match(finalPrompt, /\[S1\].*Fact 1[\s\S]+\[S60\].*Fact 60/);
  assert.match(reviewPrompt, /DRAFT:[\s\S]*First \{\{s:S1\}\}[\s\S]*last one/);
  assert.match(result.minutesText, /First \{\{t:0\}\}.*Last \{\{t:590\}\}/);
});
