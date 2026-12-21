// Run with node --import tsx, the local Stripe fixture preloaded in Next and a fresh migrated test DB.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import Stripe from "stripe";
import puppeteer from "puppeteer-core";
import {sessions, refunds} from "./quota-stripe-fixture.mjs";

const base = process.argv[2] || "http://127.0.0.1:4205";
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const require = createRequire(import.meta.url);
const db = new Database(process.env.DATABASE_URL.slice(5), {fileMustExist:true});
const owner = crypto.randomUUID();
db.prepare("INSERT INTO User (id,email,emailVerified,uiLanguage,speakerMode) VALUES (?,?,?,'en','automatic')").run(owner,owner+"@example.invalid",Date.now());
db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(owner,owner,owner,Date.now()+3600000);
db.prepare("INSERT INTO TranscriptionQuota VALUES (?,1,70)").run(owner);
const rows = () => db.prepare("SELECT m.id,m.title,m.status,t.* FROM Meeting m JOIN Transcription t ON t.meetingId=m.id WHERE m.userId=? ORDER BY title").all(owner);
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
async function notify(type,object) {
  const payload = JSON.stringify({ type,livemode:false,data:{object} });
  const signature = stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  assert.equal((await fetch(base+"/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":signature},body:payload})).status,200);
}
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN});
const page = await browser.newPage();
page.setDefaultTimeout(7500);
const errors = [];
page.on("pageerror",e=>errors.push(e.message));
const press = name => page.locator("::-p-aria("+name+")").click();
const wait = text => page.waitForFunction(t=>document.body.innerText.includes(t),{},text);
const checkbox = 'dialog[open] input[type=checkbox]';
try {
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  const files = [0,1,2].map(n=>process.cwd()+"/public/workspace/sample-"+n+".mp3");
  const checks = ()=>page.$$eval(checkbox,list=>list.map(x=>x.checked));
  async function choose() {
    await page.goto(base+"/?qa="+crypto.randomUUID()+"#upload");
    const input = await page.waitForSelector('dialog[open] input[multiple]');
    await input.uploadFile(...files);
    await page.waitForSelector(checkbox);
    assert.deepEqual(await checks(),[true,false,false]);
  }
  for (const lang of [...Object.keys(require("../src/app/batchCopy.json")).filter(l=>l!=="en"),"en"]) {
    db.prepare("UPDATE User SET uiLanguage=? WHERE id=?").run(lang,owner);
    await choose();
    await wait(require("../src/app/batchCopy.json")[lang].skip);
    for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
      await page.setViewport({width,height:820});
      assert.ok(await page.$eval("dialog[open]",(d,v)=>{
        document.documentElement.classList.toggle("dark",v);
        return d.scrollWidth<=d.clientWidth;
      },dark),lang+" "+width);
    }
  }
  await press("Select all");
  await press("Review transcription cost");
  await wait("€1.40");
  await press("Back");
  assert.deepEqual(await checks(),[true,true,true]);
  assert.equal(rows().length,0);
  await page.click(checkbox+'[aria-label="sample-1.mp3"]');
  await press("Review transcription cost");
  await press("Pay and transcribe · €0.70");
  await page.waitForFunction(()=>location.search.includes("cancel"));
  const [first,last] = rows();
  assert.deepEqual(rows().map(r=>r.title),["sample-0.mp3","sample-2.mp3"]);
  assert.equal(last.status,"QUOTA_PENDING");
  assert.equal(first.free,1);
  assert.equal(last.cents,70);
  const session = { id:last.sessionId,metadata:{transcriptionAttempt:last.attempt},client_reference_id:last.id,
    mode:"payment",payment_status:"paid",status:"complete",currency:"eur",amount_total:70,livemode:false,payment_intent:"pi_fixture" };
  sessions.set(session.id,session);
  await notify("checkout.session.completed",session);
  await notify("checkout.session.completed",session);
  assert.deepEqual(rows().map(r=>r.status),["UPLOADED","UPLOADED"]);
  console.log("PASS batch selection, back, unchecked file exclusion, grouped checkout, duplicate callback and 104 layouts");

  Object.assign(process.env,{ASR_MODE:"assemblyai",ASSEMBLYAI_API_KEY:"fixture",OPENAI_API_KEY:"fixture",TOKENHUB_API_KEY:""});
  const {processOnce} = require("../src/worker/processOnce.ts");
  const {processingFailed,processRefund} = require("../src/lib/meetingSettlement.ts");
  const local = globalThis.fetch;
  globalThis.fetch = async (url,options)=>{
    if (url.startsWith(base)) return local(url,options);
    if (url.endsWith("/upload")) return Response.json({upload_url:"https://example.invalid/audio"});
    if (url.endsWith("/transcript")) return Response.json({id:"test",status:"completed",speech_model_used:"assemblyai-stt-3-7",
      utterances:[{speaker:"A",start:0,end:7800,text:"确认周五上线，预算下周讨论。"}]});
    return Response.json({choices:[{message:{content:"确认周五上线。"}}]});
  };
  await processOnce();
  assert.equal(rows()[0].status,"BRIEF_READY");
  globalThis.fetch = async (url,opts)=>url.startsWith(base) ? local(url,opts) : new Response(null,{status:503});
  await processOnce();
  assert.equal(rows()[1].status,"UPLOADED");
  await processOnce();
  assert.equal(rows()[1].status,"ERROR");
  await page.goto(base+"/my-meetings");
  await press("Retry failed files · 1");
  await page.waitForFunction(()=>!document.body.innerText.includes("Retry failed files"));
  assert.equal(rows()[1].status,"UPLOADED");
  await processOnce();
  assert.deepEqual(rows().map(r=>r.status),["BRIEF_READY","FAILED"]);
  await processingFailed(last.id,"duplicate");
  await page.goto(base+"/meetings/"+last.id);
  await wait("Refund awaiting submission");
  assert.equal(await processRefund(),true);
  assert.equal(await processRefund(),false);
  assert.equal(refunds.size,1);
  await wait("Refund in progress");
  const refund = refunds.get(last.id);
  assert.equal(refund.amount,70);
  assert.equal(refund.payment_intent,session.payment_intent);
  await notify("refund.updated",{...refund,status:"succeeded"});
  await notify("refund.updated",refund);
  await wait("Refunded");
  await press("Billing & usage");
  await page.waitForSelector("dialog[open] li");
  await wait("Refunded");
  assert.equal(rows()[0].free,1);
  db.prepare("UPDATE TranscriptionQuota SET monthlyMinutes=2 WHERE userId=?").run(owner);
  await choose();
  await press("Remove sample-2.mp3");
  await press("Remove sample-1.mp3");
  assert.deepEqual(await checks(),[]);
  let uploads = 0;
  await page.setRequestInterception(true);
  page.on("request",r=>{
    if (r.url()===base+"/api/meetings" && r.method()==="POST" && ++uploads<=2) return r.respond({status:503});
    return r.continue();
  });
  await page.click("dialog[open] section > button");
  await wait("Retry failed files");
  assert.equal(uploads,2);
  assert.equal(rows().length,2);
  await page.keyboard.press("Escape");
  await page.goto(base+"/my-meetings");
  await wait("Upload interrupted");
  await press("Retry upload");
  await page.waitForFunction(()=>location.pathname.startsWith("/meetings/"));
  assert.equal(uploads,3);
  assert.equal(rows().length,3);
  await page.goto(base+"/my-meetings");
  await wait("sample-0.mp3");
  assert.equal(await page.evaluate(()=>document.body.innerText.includes("Upload interrupted")),false);
  console.log("PASS remove, sufficient quota, transient retry, local file recovery and cleanup");
  assert.deepEqual(errors,[]);
  console.log("PASS automatic and manual retries skip delivered files, refund request, pending, succeeded, usage link");
} catch (error) {
  console.error(page.url(),await page.evaluate(()=>document.body.innerText.slice(0,600)),errors);
  throw error;
} finally { await browser.close(); db.close(); }
