// Run with node --import tsx against a dedicated migrated test DB and a local Next server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const base = "http://127.0.0.1:4192";
const require = createRequire(import.meta.url);
const { processOnce } = require("../src/worker/processOnce.ts");
const { finishMeeting } = require("../src/worker/meetingResults.ts");
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dmv2-speakers-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), { fileMustExist: true });
assert.equal(db.prepare("SELECT count(*) n FROM Meeting WHERE status NOT IN ('DONE','SPEAKER_REVIEW','PREVIEW_EXPIRED','PREVIEW_DONE')").get().n, 0);
Object.assign(process.env, { ASR_MODE: "assemblyai", ASSEMBLYAI_API_KEY: "fixture", OPENAI_API_KEY: "fixture", TOKENHUB_API_KEY: "" });
let asr = 0, fail = true;
const prompts = [];
const local = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (url.startsWith(base + "/")) return local(url, opts);
  if (url === "https://api.eu.assemblyai.com/v2/upload") return Response.json({ upload_url: "https://example.invalid/audio" });
  if (url === "https://api.eu.assemblyai.com/v2/transcript") {
    asr++;
    return Response.json({ id: "fixture", status: "completed", speech_model_used: "assemblyai-stt-3-7", utterances: [
      { start: 0, end: 3200, speaker: "A", text: "大家好，我是王丽。今天讨论项目上线时间和预算。" },
      { start: 3200, end: 4000, speaker: "B", text: "同意周五上线。" },
      { start: 4000, end: 7800, speaker: "A", text: "我们定在周五上线，预算下周核对，今天不作决定。" },
    ] });
  }
  assert.equal(url, "https://api.openai.com/v1/chat/completions");
  const prompt = JSON.parse(opts.body).messages.at(-1).content;
  prompts.push(prompt);
  if (fail) return new Response(null, { status: 503 });
  const content = prompt.includes("Write a concise meeting summary") ? "决定周五上线。{{s:S2}} {{s:S999}}" : "## 结论\n周五上线。{{s:S2}}";
  return Response.json({ choices: [{ message: { content } }] });
};

function account() {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO User (id,email,emailVerified) VALUES (?,?,?)").run(id, id + "@example.invalid", Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id, id, id, Date.now()+3600000);
  return id;
}
const owner = account(), other = account();
const headers = (id = owner) => ({ Cookie: "next-auth.session-token=" + id });
async function upload() {
  const form = new FormData();
  const uploadId = crypto.randomUUID();
  for (const [key, value] of Object.entries({ title: "Speaker QA " + uploadId, customTitle: "1", owner, uploadId, meetingAt: new Date().toISOString(), asrOutputLang: "auto" })) form.set(key, value);
  form.set("file", new Blob([readFileSync("public/workspace/sample-0.mp3")]), "qa.mp3");
  const res = await fetch(base + "/api/meetings", { method: "POST", headers: headers(), body: form });
  assert.equal(res.status, 200, await res.text());
  return db.prepare("SELECT id FROM Meeting WHERE userId=? AND title=?").get(owner, form.get("title")).id;
}
const id = await upload();
const path = base + "/api/meetings/" + id;
const get = async (url = path) => (await (await fetch(url, { headers: headers() })).json()).meeting;
await processOnce();
const waiting = await get();
assert.equal(waiting.status, "SPEAKER_REVIEW", waiting.error);
assert.equal(waiting.transcript, null);
assert.equal(waiting.speakerReview.rows.length, 2);
assert.equal(await processOnce(), false);
assert.equal(prompts.length, 0);
for (const endpoint of ["rebuild", "transcript/regenerate", "minutes/regenerate"]) {
  const res = await fetch(path + "/" + endpoint, { method: "POST", headers: headers() });
  assert.equal(res.status, 409);
}
const names = { "Speaker 1": "王丽", "Speaker 2": "" };
const patch = (token, user = owner, values = names) => fetch(path + "/speakers", {
  method: "PATCH", headers: headers(user), body: JSON.stringify({ token, names: values, confirm: true }),
});
const token = waiting.speakerReview.token;
assert.equal((await patch(token, other)).status, 404);
assert.equal((await patch(token, owner, {})).status, 400);
assert.equal((await fetch(path, { headers: headers(other) })).status, 404);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN, headless: true });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const wait = selector => page.waitForSelector(selector, { visible: true, timeout: 8000 });
const click = async selector => { await wait(selector); await page.click(selector); };
const layout = async () => {
  for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
    await page.setViewport({ width, height: 900 });
    assert.ok(await page.evaluate(d => {
      document.documentElement.classList.toggle("dark", d);
      return document.documentElement.scrollWidth <= innerWidth + 1;
    }, dark), "overflow " + width);
  }
};
try {
  await browser.setCookie({ name: "next-auth.session-token", value: owner, url: base });
  await browser.defaultBrowserContext().overridePermissions(base, ["clipboard-read","clipboard-write","clipboard-sanitized-write"]);
  await page.goto(base + "/meetings/" + id);
  const input = 'section[aria-labelledby="speakers-heading"] fieldset input';
  const panel = 'section[aria-labelledby="speakers-heading"]';
  await wait(input);
  await layout();
  await click("fieldset button");
  await page.waitForFunction(() => document.querySelector("section audio").currentTime > 0, { timeout: 5000 });
  await click("fieldset button.dm-link");
  await page.reload({waitUntil:"networkidle2"});
  await wait(input);
  assert.equal(await page.$eval(input, e => e.value), "王丽");
  const translations = JSON.parse(readFileSync("src/app/meetings/[id]/readerCopy.json","utf8"));
  for (const [locale,labels] of Object.entries(translations)) {
    await page.select("footer select",locale);
    await page.waitForFunction(title=>document.querySelector("#speakers-heading")?.innerText===title &&
      !document.querySelector("footer select").disabled,{timeout:5000},labels.review);
    assert.equal(await page.$eval(input,e=>e.value),"王丽");
    assert.equal(await page.$eval(input,e=>e.getAttribute("aria-label")),labels.speaker.replace("{number}","1"));
    await layout();
  }
  console.log("PASS 104 speaker layouts and names retained across language switches");
  await click(panel + " div > button.dm-link");
  const link = 'a[href="/meetings/' + id + '"]';
  await wait("main " + link);
  assert.equal((await patch(token)).status, 409);
  const draft = (await get()).speakerReview;
  assert.equal(draft.rows[0].name, "王丽");
  await page.goto(base + "/my-meetings", { waitUntil: "networkidle0" });
  await click('li ' + link);
  await wait(panel + " select[name=outputLang]");
  await page.select(panel + " select[name=outputLang]", "es");
  await click(panel + " button.dm-primary");
  await page.waitForSelector(panel, { hidden: true });
  assert.equal((await patch(draft.token)).status, 409);
  await processOnce();
  assert.equal((await get()).status, "ERROR");
  fail = false;
  assert.ok((await fetch(path + "/retry", { method: "POST", headers: headers() })).ok);
  await processOnce();
  const done = await get();
  assert.equal(done.status, "DONE", done.error);
  assert.equal(done.minutesOutputLang, "es");
  assert.equal(asr, 1);
  assert.match(prompts.at(-1), /\[S1\] 王丽:/);
  assert.match(prompts.at(-1), /\[S2\] Speaker 2:/);
  assert.match(done.briefText, /\{\{t:3.2\}\}/);
  assert.ok(!done.briefText.includes("S999"));
  await page.reload();
  const brief = 'section[aria-labelledby="brief-heading"]';
  await wait(brief);
  await layout();
  await click(brief + " .dm-link");
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes("周五上线"), { timeout: 4000 });
  await click(brief + " button[aria-label]");
  await wait("#transcript-timestamp-1");
  await page.goto(base);
  await click("aside > button:last-child");
  await click("dialog[open] nav button:first-child");
  await click("[data-section=ai]");
  const mode = "dialog[open] select:has(option[value=automatic])";
  await wait(mode);
  await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/preferences") && r.status() === 204), page.select(mode, "automatic")]);
  const auto = await upload();
  await processOnce();
  const autoPath = base + "/api/meetings/" + auto;
  assert.equal((await get(autoPath)).status, "DONE");
  assert.equal(asr, 2);
  assert.match(prompts.at(-1), /\[S2\] Speaker 2:/);
  // Reuse a fixture transcript to test the preview boundary without external ASR or billing.
  db.prepare("UPDATE Meeting SET status='TRANSCRIBING',payStatus='UNPAID' WHERE id=?").run(auto);
  db.prepare("UPDATE Transcript SET rawJson=json_set(rawJson,'$.preview',json('true'),'$.previewSec',3.2) WHERE meetingId=?").run(auto);
  await finishMeeting(auto);
  assert.ok(!prompts.at(-1).includes("预算下周核对"));
  const preview = await get(autoPath);
  assert.equal(preview.status, "PREVIEW_DONE");
  assert.equal(preview.minutes, null);
  assert.ok(preview.briefText);
  assert.ok(!JSON.stringify(preview).includes("预算下周核对"));
  db.prepare("UPDATE Meeting SET status='PREVIEW_EXPIRED' WHERE id=?").run(auto);
  assert.equal((await get(autoPath)).briefText, null);
  const guest = await upload();
  db.prepare("UPDATE Meeting SET userId=NULL,guestId=? WHERE id=?").run(crypto.randomUUID(), guest);
  const before = prompts.length;
  await processOnce();
  assert.equal(db.prepare("SELECT status FROM Meeting WHERE id=?").get(guest).status, "DONE");
  assert.ok(prompts.length > before);
  assert.ok(!prompts.slice(before).some(text => text.includes("Write a concise meeting summary")));
  assert.deepEqual(errors, []);
  console.log("Speaker review, draft, access, retry, summary, clipboard, evidence, preferences, preview and 16 layouts passed");
} finally {
  await browser.close();
  db.close();
}
