// Use a fresh migrated SQLite DB, local Next server with --import ./scripts/quota-stripe-fixture.mjs, and no separate worker.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import puppeteer from "puppeteer-core";
import Stripe from "stripe";

const base = process.argv[2] || "http://127.0.0.1:4203";
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const require = createRequire(import.meta.url);
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dm-quota-[\w-]+\.db$/);
assert.equal(process.env.STRIPE_SECRET_KEY, "sk_test_isolated_fixture");
const db = new Database(process.env.DATABASE_URL.slice(5), { fileMustExist: true });
function account() {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO User (id,email,emailVerified,uiLanguage,speakerMode) VALUES (?,?,?,'en','automatic')").run(id,id+"@example.invalid",Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id,id,id,Date.now()+3600000);
  db.prepare("INSERT INTO TranscriptionQuota VALUES (?,1,?)").run(id,
    process.env.DM_TEST_TOPUP_CENTS_PER_MINUTE === "70" ? null : 70);
  return id;
}
const owner = account(), other = account();
const headers = (id = owner) => ({ Cookie: "next-auth.session-token=" + id });
const audio = execFileSync("ffmpeg",["-loglevel","error","-stream_loop","10","-i","public/workspace/sample-0.mp3","-t","75","-f","mp3","pipe:1"]);
async function upload(user = owner) {
  const form = new FormData();
  const uploadId = crypto.randomUUID();
  for (const [k,v] of Object.entries({ title:uploadId,customTitle:"1",owner:user,uploadId,meetingAt:new Date().toISOString(),asrOutputLang:"auto" })) form.set(k,v);
  form.append("file",new Blob([audio]),"Original.mp3");
  const res = await fetch(base+"/api/meetings",{method:"POST",headers:headers(user),body:form});
  assert.equal(res.status,200);
  return (await res.json()).id;
}
const item = id => db.prepare("SELECT * FROM Meeting JOIN Transcription ON Meeting.id=meetingId WHERE meetingId=?").get(id);
const endpoint = id => base+"/api/meetings/"+id;
const act = (id,action,quote,user) => fetch(endpoint(id)+"/quota",{method:"POST",headers:headers(user),body:JSON.stringify({...quote,action})});
const quote = async id => (await (await fetch(endpoint(id),{headers:headers()})).json()).meeting.quota;
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
async function notify(id,changes={},type="checkout.session.completed") {
  const row = item(id);
  const payload = JSON.stringify({ type,data:{object:{
    id:row.sessionId,metadata:{transcriptionAttempt:row.attempt},client_reference_id:id,mode:"payment",livemode:false,
    status:"complete",payment_status:"paid",currency:"eur",amount_total:row.cents,...changes,
  }}});
  const signature = stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  assert.equal((await fetch(base+"/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":signature},body:payload})).status,200);
}

const one = await upload(), two = await upload();
const q = await quote(one);
assert.equal(q.free,1);
assert.equal(q.cents,70);
assert.equal((await act(one,"prefix",q,other)).status,409);
assert.equal((await act(one,"full",{...q,cents:1})).status,409);
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", e=>{ console.log(e);errors.push(e.message); });
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  const open = async (id,lang="en") => {
    await page.goto(base+"/meetings/"+id,{waitUntil:"networkidle2"});
    await page.waitForSelector(`dialog[open][lang="${lang}"] #quota-title`);
  };
  const press = name => page.locator("::-p-aria("+name+")").click();
  async function layouts(id) {
    for (const lang of Object.keys(require("../src/app/quotaCopy.json"))) {
      db.prepare("UPDATE User SET uiLanguage=? WHERE id=?").run(lang,owner);
      await open(id,lang);
      assert.equal(await page.$eval("dialog[open]",d=>d.lang),lang);
      for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
        await page.setViewport({width,height:800});
        assert.ok(await page.$eval("dialog[open]",(d,v)=>{
          document.documentElement.classList.toggle("dark",v);
          return d.scrollWidth<=d.clientWidth && [...d.querySelectorAll("button")].every(b=>b.offsetHeight>=44);
        },dark),lang+" "+width);
      }
    }
    db.prepare("UPDATE User SET uiLanguage='en' WHERE id=?").run(owner);
    await open(id);
  }
  await layouts(one);
  await press("Full meeting");
  await press("Back");
  await press("Later");
  await page.waitForFunction(()=>location.pathname==="/");
  await page.waitForSelector("main input[type=search]");
  assert.equal(item(one).month,null);
  await open(one);
  await press("Full meeting");
  await press("Pay and transcribe · €0.70");
  await page.waitForFunction(()=>location.search.includes("cancel"));
  await press("Back");
  await page.waitForFunction(()=>document.body.innerText.includes("First 1 min"));
  assert.equal(item(one).month,null);
  console.log("PASS 104 shortage layouts, later, price, cancellation and ownership");
  const responses = await Promise.all([act(one,"prefix",q),act(two,"prefix",q)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const [prefix,full] = responses[0].ok ? [one,two] : [two,one];
  assert.equal(item(prefix).free,1);
  assert.deepEqual(readFileSync("data/uploads/"+item(prefix).audioObjectKey),audio);
  const zero = await quote(full);
  assert.equal(zero.free,0);
  assert.equal(zero.cents,140);
  await layouts(full);
  assert.ok((await page.$eval("dialog",d=>d.innerText)).includes("1.40"));
  await press("Later");
  await page.waitForFunction(()=>location.pathname==="/");
  await page.waitForSelector("main input[type=search]");
  assert.equal(item(full).status,"QUOTA_REQUIRED");
  await open(full);
  await press("Pay and transcribe · €1.40");
  await page.waitForFunction(()=>location.search.includes("cancel"));
  assert.equal((await act(full,"full",zero)).status,409);
  await notify(full,{amount_total:1});
  assert.equal(item(full).status,"QUOTA_PENDING");
  await notify(full,{payment_status:"unpaid"},"checkout.session.async_payment_failed");
  assert.equal(item(full).status,"QUOTA_REQUIRED");
  await open(full);
  await press("Pay and transcribe · €1.40");
  await page.waitForFunction(()=>location.search.includes("cancel"));
  await notify(full);
  await notify(full);
  await page.waitForSelector("#processing-heading");
  assert.equal(item(full).payStatus,"FREE");
  assert.equal(item(full).status,"UPLOADED");
  assert.deepEqual(errors,[]);
  console.log("PASS 104 exhausted layouts, last minute race, failed, duplicate and successful payment");
  assert.equal(db.prepare("SELECT count(*) n FROM Meeting WHERE status='UPLOADED'").get().n,2);
  Object.assign(process.env,{ ASR_MODE:"assemblyai",ASSEMBLYAI_API_KEY:"fixture",OPENAI_API_KEY:"fixture",TOKENHUB_API_KEY:"" });
  const {processOnce} = require("../src/worker/processOnce.ts");
  const sizes = [];
  const localFetch = globalThis.fetch;
  globalThis.fetch = async (url,opts)=>{
    if (url.endsWith("/upload")) {
      sizes.push(opts.body.size);
      return Response.json({upload_url:"https://example.invalid/audio"});
    }
    if (url.endsWith("/transcript")) return Response.json({id:"test",status:"completed",speech_model_used:"assemblyai-stt-3-7",
      utterances:Array.from({length:12},(_,i)=>({speaker:"A",start:i*5000,end:(i+1)*5000,text:"确认周五上线，预算下周讨论。"}))});
    assert.ok(JSON.parse(opts.body).messages.at(-1).content.includes("Write a concise meeting summary"));
    return Response.json({choices:[{message:{content:"确认周五上线。"}}]});
  };
  await processOnce();
  await processOnce();
  assert.ok(sizes.includes(audio.length));
  assert.ok(sizes.some(n=>Math.abs(n-60*32000)<512));
  for (const id of [prefix,full]) {
    assert.equal(item(id).status,"BRIEF_READY",item(id).error);
    assert.deepEqual(readFileSync("data/uploads/"+item(id).audioObjectKey),audio);
  }
  db.prepare("INSERT INTO ProTrial(userId,maxSeconds) VALUES(?,3600)").run(owner);
  const trial = await localFetch(endpoint(prefix)+"/trial",{method:"POST",headers:headers(),body:JSON.stringify({action:"generate",revision:0})});
  assert.equal(trial.status,404);
  globalThis.fetch = localFetch;
  const expired = await upload();
  const old = await quote(expired);
  db.prepare("UPDATE Meeting SET createdAt=? WHERE id=?").run(new Date(Date.now()-8*86400000).toISOString(),expired);
  assert.equal(await quote(expired),null);
  assert.equal((await act(expired,"full",old)).status,409);
  const deferred = await upload();
  const before = await quote(deferred);
  db.prepare("UPDATE Transcription SET month='2025-01' WHERE userId=?").run(owner);
  db.prepare("UPDATE TranscriptionQuota SET monthlyMinutes=2 WHERE userId=?").run(owner);
  assert.equal((await act(deferred,"full",before)).status,409);
  const renewed = await quote(deferred);
  assert.equal(renewed.extra,0);
  assert.equal((await act(deferred,"full",renewed)).status,200);
  assert.equal(item(deferred).free,2);
  assert.equal(item(deferred).cents,null);
  console.log("PASS expired recording, prefix trial exclusion and free renewal after deferral");
  console.log("PASS original files unchanged, actual clipped audio and full recording, summary only");
} finally {
  await browser.close();
  db.close();
  await require("../src/lib/db.ts").prisma.$disconnect();
}
