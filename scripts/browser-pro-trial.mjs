// Run with node --import tsx against a dedicated migrated test DB and a local Next server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const base = process.argv[2] || "http://127.0.0.1:4201";
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const require = createRequire(import.meta.url);
const { processOnce } = require("../src/worker/processOnce.ts");
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dm-trial-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), { fileMustExist: true });
assert.equal(db.prepare("SELECT count(*) n FROM Meeting WHERE status NOT IN ('BRIEF_READY','DONE','SPEAKER_REVIEW','PREVIEW_EXPIRED','PREVIEW_DONE')").get().n, 0);
Object.assign(process.env, { ASR_MODE: "assemblyai", ASSEMBLYAI_API_KEY: "fixture", OPENAI_API_KEY: "fixture", TOKENHUB_API_KEY: "" });
let asr = 0, fail = false, truncated = false, hold;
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
  if (hold) await hold();
  if (fail) return new Response(null, { status: 503 });
  const content = prompt.includes("Write a concise meeting summary") ? "决定周五上线。{{s:S2}}" :
    truncated ? "## 结论\n周五上线。" : [
      "## 一、会议基本信息", "上线会议", "## 二、会议背景", "确认上线时间", "## 三、关键议题", "上线时间和预算",
      "## 四、关键决策", "周五上线。{{s:S2}}", "## 五、行动事项", "下周核对预算，负责人待确认。",
    ].join("\n");
  return Response.json({ choices: [{ message: { content } }] });
};

function account() {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO User (id,email,emailVerified,uiLanguage,speakerMode) VALUES (?,?,?,'en','automatic')").run(id, id + "@example.invalid", Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id, id, id, Date.now()+3600000);
  return id;
}
const owner = account(), other = account();
const headers = (id = owner) => ({ Cookie: "next-auth.session-token=" + id });
async function upload() {
  const form = new FormData();
  const uploadId = crypto.randomUUID();
  for (const [key, value] of Object.entries({ title: "Trial QA " + uploadId, customTitle: "1", owner, uploadId, meetingAt: new Date().toISOString(), asrOutputLang: "auto" })) form.set(key, value);
  form.set("file", new Blob([readFileSync("public/workspace/sample-0.mp3")]), "qa.mp3");
  const res = await fetch(base + "/api/meetings", { method: "POST", headers: headers(), body: form });
  assert.equal(res.status, 200, await res.text());
  return db.prepare("SELECT id FROM Meeting WHERE userId=? AND title=?").get(owner, form.get("title")).id;
}
const endpoint = id => base + "/api/meetings/" + id;
const get = async id => (await (await fetch(endpoint(id), { headers: headers() })).json()).meeting;
const grant = () => db.prepare("SELECT * FROM ProTrial WHERE userId=?").get(owner);
const act = (id, revision, user = owner, action = "generate") => fetch(endpoint(id) + "/trial", {
  method: "POST", headers: headers(user), body: JSON.stringify({ action, revision }),
});

const legacy = await upload();
await processOnce();
assert.equal((await get(legacy)).status,"DONE");
db.prepare("INSERT INTO ProTrial(userId,maxSeconds) VALUES(?,3600)").run(owner);
assert.equal((await act(legacy,0)).status,404);
prompts.length = 0;
const one = await upload(), two = await upload();
await processOnce();
await processOnce();
assert.equal(asr,3);
assert.equal(prompts.length,2);
assert.ok(prompts.every(p => p.includes("Write a concise meeting summary") && p.includes("同意周五上线")));
const first = await get(one);
assert.equal(first.status,"BRIEF_READY",first.error);
assert.ok(first.briefText && first.transcript);
assert.equal(first.minutes,null);
assert.equal(first.trial.eligible,true);
assert.equal(grant().meetingId,null);
assert.equal((await act(one,0,other)).status,404);
for (const suffix of ["minutes.docx","minutes.pdf","minutes/regenerate","rebuild"]) {
  const r = await fetch(endpoint(one)+"/"+suffix, {method:suffix.includes(".")?"GET":"POST",headers:headers()});
  assert.equal(r.status,409,suffix);
}
db.prepare("UPDATE ProTrial SET maxSeconds=1 WHERE userId=?").run(owner);
assert.equal((await act(one,0)).status,409);
assert.equal((await get(one)).trial.eligible,false);
db.prepare("UPDATE ProTrial SET maxSeconds=3600 WHERE userId=?").run(owner);
console.log("PASS full transcript and summary only, legacy, access and duration gates");

const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e=>errors.push(e.message));
  page.setDefaultTimeout(10000);
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  const press = name => page.locator("::-p-aria("+name+")").click();
  await page.goto(base);
  await press("🎁 One free Pro report");
  await page.waitForSelector("dialog[open]");
  assert.equal(grant().meetingId,null);
  const languages = Object.keys(require("../src/app/workspaceCopy.json"));
  for (const language of [...languages.filter(lang => lang !== "en"), "en"]) {
    db.prepare("UPDATE User SET uiLanguage=? WHERE id=?").run(language, owner);
    await page.goto(base+"/meetings/"+one);
    await page.waitForSelector(`[aria-labelledby=brief-heading] [lang="${language}"]`);
    for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
      await page.setViewport({width,height:900});
      assert.ok(await page.evaluate(value=>{
        document.documentElement.classList.toggle("dark",value);
        return document.documentElement.scrollWidth <= innerWidth;
      },dark),language+" "+width);
    }
  }
  console.log("PASS trial layouts", languages.length * 8);
  await press("Share");
  await page.waitForSelector("dialog[open] input[type=email]");
  assert.deepEqual(await page.$$eval("dialog[open] select:has(option[value=brief]) option",opts=>opts.map(o=>o.value)),["brief"]);
  await page.type("dialog[open] input[type=email]",other+"@example.invalid");
  await press("Preview · 7 days");
  await press("Create link");
  await page.waitForFunction(()=>document.body.innerText.includes("Link ready."));
  const shared = db.prepare("SELECT * FROM MeetingShare WHERE meetingId=?").get(one);
  assert.equal(shared.kind,"brief");
  assert.equal(shared.download,0);
  const read = await fetch(base+"/api/share/"+shared.id,{headers:headers(other)});
  assert.equal(read.status,200);
  assert.equal((await read.json()).content,shared.content);
  const denied = await fetch(endpoint(one)+"/shares",{method:"POST",headers:headers(),
    body:JSON.stringify({kind:"minutes",recipient:shared.recipient,title:shared.title,content:shared.content})});
  assert.equal(denied.status,409);
  assert.equal(grant().meetingId,null);
  await page.keyboard.press("Escape");
  console.log("PASS free summary sharing without unlocking minutes or consuming trial");
  await press("Save for later");
  await page.waitForFunction(()=>document.body.innerText.includes("Free trial saved"));
  await page.reload();
  await page.waitForFunction(()=>document.body.innerText.includes("Use now"));
  assert.equal(grant().meetingId,null);
  assert.equal((await act(one,0)).status,409);
  assert.equal(grant().meetingId,null);

  const [a,b] = await Promise.all([act(one,1),act(two,0)]);
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  const winner = grant().meetingId;
  assert.ok(winner === one || winner === two);
  const revision = winner === one ? 1 : 0;
  assert.equal((await act(winner,revision)).status,200);
  assert.equal(grant().usedAt,null);
  fail = true;
  await processOnce();
  const failed = await get(winner);
  assert.equal(failed.trialState,"FAILED");
  assert.equal(failed.status,"BRIEF_READY");
  assert.equal(failed.briefText,first.briefText);
  assert.equal(grant().meetingId,null);
  assert.equal((await act(winner,revision)).status,409);
  console.log("PASS defer, stale revision, simultaneous meetings, duplicate submit, failed generation and release");

  fail = false;
  truncated = true;
  assert.equal((await act(winner,failed.trial.revision)).status,200);
  await processOnce();
  assert.equal(grant().meetingId,null);
  assert.equal((await get(winner)).trialState,"FAILED");
  truncated = false;

  await page.goto(base+"/meetings/"+winner);
  await press("Create free Pro notes");
  await page.waitForSelector("#processing-heading");
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  hold = async () => { started.resolve(); await resume.promise; };
  const inFlight = processOnce();
  await started.promise;
  await press("Cancel and keep trial");
  await page.waitForFunction(()=>document.body.innerText.includes("Free trial saved"));
  assert.equal(grant().meetingId,null);
  hold = null;
  resume.resolve();
  await inFlight;
  assert.equal((await get(winner)).trialState,"LATER");
  assert.equal(grant().usedAt,null);
  console.log("PASS incomplete minutes and cancellation while the worker is generating");

  await page.goto(base+"/meetings/"+winner, {waitUntil:"networkidle0"});
  await page.waitForSelector("select[name=outputLang]", {visible:true});
  await page.select("select[name=outputLang]", "zh");
  await press("Use now");
  await page.waitForSelector("#processing-heading");
  await processOnce();
  await page.waitForFunction(()=>document.body.innerText.includes("Pro notes ready"));
  await page.click('button[aria-pressed=false][aria-controls="meeting-transcript"]');
  await press("Minutes");
  await page.waitForSelector("#meeting-minutes");
  const success = await get(winner);
  assert.equal(success.status,"DONE");
  assert.equal(success.trialState,"USED");
  assert.equal(success.minutesOutputLang,"zh");
  assert.ok(success.minutes.minutesText);
  const used = grant().usedAt;
  assert.ok(used);
  assert.equal((await act(winner,revision)).status,200);
  assert.equal((await act(winner===one?two:one,0)).status,409);
  assert.equal(await processOnce(),false);
  assert.equal(asr,3);
  assert.equal(grant().usedAt,used);
  const usage=await (await fetch(base+"/api/usage?owner="+owner,{headers:headers()})).json();
  assert.equal(usage.items.find(item=>item.id===winner).trialUsed,1);
  assert.equal((await fetch(endpoint(winner)+"/minutes.docx",{headers:headers()})).status,200);
  await page.reload();
  await page.waitForFunction(()=>document.body.innerText.includes("Pro notes ready"));
  assert.deepEqual(errors,[]);
  console.log("PASS retry, single successful redemption, Word, refresh, no retranscription");
} finally {
  await browser.close();
  db.close();
}
