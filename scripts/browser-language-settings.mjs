// Run with node --import tsx against an isolated, migrated local instance with no worker.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import puppeteer from "puppeteer-core";

const base = process.argv[2] || "http://127.0.0.1:4197";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(process.env.DATABASE_URL, /^file:\/(private\/)?tmp\/dm-language-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), { fileMustExist: true });
assert.equal(db.prepare("SELECT count(*) n FROM Meeting WHERE status NOT IN ('DONE','BRIEF_READY')").get().n, 0);
Object.assign(process.env, { ASR_MODE: "assemblyai", ASSEMBLYAI_API_KEY: "fixture", OPENAI_API_KEY: "fixture", TOKENHUB_API_KEY: "" });
const { processOnce } = createRequire(import.meta.url)("../src/worker/processOnce.ts");
const requests = [], prompts = [];
let fail = false;
const local = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (url.startsWith(base + "/")) return local(url, opts);
  if (url === "https://api.eu.assemblyai.com/v2/upload") return Response.json({ upload_url: "https://example.invalid/audio" });
  if (url === "https://api.eu.assemblyai.com/v2/transcript") {
    const body = JSON.parse(opts.body);
    requests.push(body);
    if (fail) return new Response(null, { status: 400 });
    const text = body.language_code === "ja" ? "金曜日に公開します。" : "Nous publions vendredi. We launch on Friday.";
    if (body.speakers_expected === 3) {
      return Response.json({ id: "fixture", status: "completed", speech_model_used: "assemblyai-stt-3-7",
        utterances: ["A","B","C"].map((speaker,i)=>({speaker,start:i*2600,end:(i+1)*2600,text})) });
    }
    return Response.json({ id: "fixture", status: "completed", speech_model_used: "assemblyai-stt-3-7",
      utterances: [{ start: 0, end: 7800, speaker: "A", text }] });
  }
  if (url === "https://api.openai.com/v1/audio/transcriptions") {
    assert.equal(opts.body.get("language"), "es");
    return Response.json({ text: "Publicamos el viernes.", segments: [{ start:0, end:7.8, text:"Publicamos el viernes." }] });
  }
  assert.equal(url, "https://api.openai.com/v1/chat/completions");
  const prompt = JSON.parse(opts.body).messages.at(-1).content;
  prompts.push(prompt);
  const content = prompt.startsWith("Detect the primary") ? "auto" : "## Plan\nFreitag. {{s:S1}}";
  return Response.json({ choices: [{ message: { content } }] });
};

function account() {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO User (id,email,emailVerified,uiLanguage,speakerMode) VALUES (?,?,?,'en','automatic')").run(id,id+"@example.invalid",Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id,id,id,Date.now()+3600000);
  return id;
}
const owner = account(), other = account();
const headers = (id = owner) => ({ Cookie: "next-auth.session-token=" + id });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.setCookie({ name: "next-auth.session-token", value: owner, url: base });
  await page.goto(base + "/?settings=1");
  const click = selector => page.locator(selector).click();
  await click("[data-section=ai]");
  const preference = async (name, value) => {
    const saved = page.waitForResponse(r => r.url() === base + "/api/preferences" && r.ok());
    await page.select("select[name="+name+"]", value);
    await saved;
    await page.waitForFunction((name, value) => {
      const field = document.querySelector("select[name="+name+"]");
      return field.value === value && !field.disabled;
    }, {}, name, value);
  };
  await preference("meetingLanguage","fr");
  await preference("minutesLanguage","de");
  await page.reload();
  await click("[data-section=ai]");
  assert.deepEqual(await page.$$eval("dialog[open] select[name]", els => els.map(e=>e.value)), ["fr","de"]);
  for (const body of [{ meetingLanguage: "xx" }, { minutesLanguage: "constructor" }, { meetingLanguage: "es", owner: other }]) {
    const res = await fetch(base+"/api/preferences",{ method:"PUT", headers:headers(), body:JSON.stringify({owner,...body}) });
    assert.equal(res.status, body.owner ? 401 : 400);
  }
  const form = new FormData();
  const uploadId = crypto.randomUUID();
  for (const [k,v] of Object.entries({ title:"Language QA", owner, uploadId, meetingAt:new Date().toISOString(), asrOutputLang:"auto" })) form.set(k,v);
  form.set("file", new Blob([readFileSync("public/workspace/sample-0.mp3")]), "qa.mp3");
  const res = await fetch(base+"/api/meetings", { method:"POST", headers:headers(), body:form });
  assert.equal(res.status,200,await res.text());
  const { id } = db.prepare("SELECT id FROM Meeting WHERE userId=? AND uploadId=?").get(owner,uploadId);
  const url = base+"/api/meetings/"+id;
  const get = async () => (await (await fetch(url,{headers:headers()})).json()).meeting;
  const correct = (language, revision, user, speakerCount) => fetch(url+"/transcript/regenerate", {
    method:"POST", headers:headers(user), body:JSON.stringify({language,revision,speakerCount}),
  });
  await processOnce();
  const original = await get();
  assert.equal(original.status,"DONE",original.error);
  assert.equal(requests[0].language_code,"fr");
  assert.equal(requests[0].language_detection,undefined);
  assert(prompts.some(p=>p.includes("language code de")));
  assert.equal(original.minutesOutputLang, "de");
  const revision = original.transcript.revision;
  const patches = () => db.prepare("SELECT count(*) n FROM RepairPatch WHERE meetingId=?").get(id).n;
  const addPatch = () => db.prepare("INSERT INTO RepairPatch (id,meetingId,kind,fromSec,toSec,engine,segments,words) VALUES (?,?,'SEG_GAP',0,1,'openai','[]','[]')").run(crypto.randomUUID(),id);
  addPatch();
  assert.equal((await correct("ja",revision,other)).status,404);
  assert.equal(requests[0].speakers_expected,undefined);
  for (const count of [1,11,2.5,"3",null]) assert.equal((await correct("ja",revision,owner,count)).status,400);
  assert.equal((await correct("xx",revision)).status,400);
  assert.equal((await correct("ja",revision+1)).status,409);
  await page.goto(base+"/meetings/"+id);
  await click('button[aria-controls="meeting-transcript"]');
  await click("#meeting-transcript details summary");
  await page.select('#meeting-transcript select[name="meetingLanguage"]',"ja");
  await page.select('#meeting-transcript select[name="speakerCount"]',"3");
  const queued = page.waitForResponse(r=>r.url()===url+"/transcript/regenerate");
  await click("#meeting-transcript form button");
  assert.equal((await queued).status(),200);
  assert.equal((await correct("ja",revision)).status,409);
  await processOnce();
  const decide = (action, proposal, user = owner) => fetch(url+"/transcript/regenerate", {
    method:"POST", headers:headers(user),
    body:JSON.stringify({ action, id:proposal.correction.id, revision:proposal.transcript.revision }),
  });
  const draft = await get();
  assert.equal(draft.correction.segments.length,3);
  assert.equal(draft.meetingLanguage,original.meetingLanguage);
  assert.equal(draft.transcript.revision,revision);
  assert.deepEqual(draft.transcript.rawJson,original.transcript.rawJson);
  assert.equal(patches(),1);
  db.prepare("UPDATE Meeting SET resultEmail=? WHERE id=?").run(other+"@example.invalid",id);
  const recipient = await fetch(url,{headers:headers(other)});
  assert.equal(recipient.status,200);
  const shared = (await recipient.json()).meeting;
  assert.equal(shared.correction,null);
  assert.deepEqual(shared.transcript.rawJson,original.transcript.rawJson);
  assert.equal((await decide("apply",draft,other)).status,404);
  db.prepare("UPDATE Meeting SET resultEmail=NULL WHERE id=?").run(id);
  assert.equal((await decide("undo",draft)).status,409);
  assert.equal((await correct("ja",revision)).status,409);
  await page.waitForSelector("#meeting-transcript section ol",{visible:true});
  for (const width of [390,1280]) {
    await page.setViewport({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  }
  const applied = page.waitForResponse(r=>r.url()===url+"/transcript/regenerate");
  await click('#meeting-transcript button[data-correction="apply"]');
  assert.equal((await applied).status(),200);
  assert.equal((await decide("apply",draft)).status,409);
  const corrected = await get();
  assert.equal(corrected.correction.undo,true);
  assert.equal(corrected.correction.segments,undefined);
  assert.equal(patches(),0);
  assert.equal(requests.at(-1).speakers_expected,3);
  assert.deepEqual(corrected.transcript.rawJson.segments.map(s=>s.speakerRaw),["Speaker 1","Speaker 2","Speaker 3"]);
  assert.equal(corrected.meetingLanguage,"ja");
  assert.equal(corrected.transcript.revision,revision+1);
  assert.equal(corrected.minutes.minutesText,original.minutes.minutesText);
  await page.reload();
  await click('button[aria-controls="meeting-transcript"]');
  await page.waitForFunction(()=>document.querySelector("#meeting-transcript").innerText.includes("金曜日"));
  assert.equal(db.prepare("SELECT meetingLanguage FROM User WHERE id=?").get(owner).meetingLanguage,"fr");
  addPatch();
  assert.equal((await correct("ja",revision+1,owner,2)).status,200);
  await processOnce();
  assert.equal(requests.at(-1).speakers_expected,2);
  const mismatch = await get();
  assert.equal(mismatch.correctionFailed,true);
  assert.deepEqual(mismatch.transcript,corrected.transcript);
  assert.equal(patches(),1);
  fail = true;
  assert.equal((await correct("auto",revision+1)).status,200);
  await processOnce();
  assert.equal(requests.at(-1).speakers_expected,undefined);
  assert.equal(requests.at(-1).language_detection,true);
  const restored = await get();
  assert.equal(restored.correctionFailed,true);
  assert.equal(restored.meetingLanguage,"ja");
  assert.deepEqual(restored.transcript,corrected.transcript);
  assert.equal(patches(),1);
  process.env.ASR_MODE = "whisper";
  process.env.DEEPGRAM_API_KEY = "";
  fail = false;
  assert.equal((await correct("es",revision+1)).status,200);
  await processOnce();
  const discarded = await get();
  assert.equal((await decide("discard",discarded)).status,200);
  assert.equal((await decide("apply",discarded)).status,409);
  assert.deepEqual((await get()).transcript,corrected.transcript);
  assert.equal(patches(),1);
  assert.equal((await correct("es",revision+1)).status,200);
  await processOnce();
  const proposal = await get();
  assert.equal((await decide("apply",discarded)).status,409);
  assert.equal((await decide("apply",proposal)).status,200);
  const retried = await get();
  assert.equal(retried.correctionFailed,false);
  assert.equal(retried.meetingLanguage,"es");
  assert.equal(retried.transcript.rawJson.segments[0].text,"Publicamos el viernes.");
  assert.equal(patches(),0);
  assert.equal((await decide("undo",retried)).status,200);
  const undone = await get();
  assert.equal(undone.transcript.revision,revision+3);
  assert.equal(undone.meetingLanguage,"ja");
  assert.deepEqual(undone.transcript.rawJson,corrected.transcript.rawJson);
  assert.equal(patches(),1);
  assert.equal((await decide("undo",retried)).status,409);
  db.prepare("UPDATE Meeting SET status='BRIEF_READY',trialState='LATER' WHERE id=?").run(id);
  db.prepare("UPDATE Minutes SET briefText='Original summary' WHERE meetingId=?").run(id);
  assert.equal((await correct("es",revision+3)).status,200);
  await processOnce();
  const briefDraft = await get();
  assert.equal(briefDraft.briefText,"Original summary");
  assert.equal((await decide("apply",briefDraft)).status,200);
  const briefApplied = await get();
  assert.ok(briefApplied.briefText && briefApplied.briefText !== "Original summary");
  assert.equal((await decide("undo",briefApplied)).status,200);
  assert.equal((await get()).briefText,"Original summary");
  assert.equal(patches(),1);
  assert.equal((await correct("es",revision+5)).status,200);
  await processOnce();
  const stale = await get();
  const edited = await fetch(url+"/transcript",{
    method:"PATCH", headers:headers(), body:JSON.stringify({revision:revision+5,speakerNameMap:{"Speaker 1":"Host"}}),
  });
  assert.equal(edited.status,200);
  assert.equal((await decide("apply",stale)).status,409);
  assert.equal((await get()).correction,null);
  assert.equal((await get()).transcript.editedJson.speakerNameMap["Speaker 1"],"Host");
  db.prepare("UPDATE Meeting SET createdAt=? WHERE id=?").run(Date.now()-8*86400000,id);
  assert.equal((await correct("en",revision+6)).status,410);
  assert.deepEqual(errors,[]);
  console.log("PASS saved settings, ASR language, mixed-language fallback, correction, access, revision, rollback and expiry");
} finally {
  await browser.close();
  db.close();
}
