import assert from "node:assert/strict";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";
import Stripe from "stripe";

const cents=Number(process.env.DM_TEST_SINGLE_PRO_CENTS);
assert([0,427].includes(cents));
const base=process.env.NEXTAUTH_URL;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(process.env.DATABASE_URL,/^file:\/private\/tmp\/dm-quota-bill[\w-]*\.db$/);
assert.equal(process.env.STRIPE_SECRET_KEY,"sk_test_isolated_fixture");
const require=createRequire(import.meta.url);
const {prisma}=require("../src/lib/db.ts");
const {finishMeeting}=require("../src/worker/meetingResults.ts");
const stripe=new Stripe(process.env.STRIPE_SECRET_KEY);
const owner=crypto.randomUUID(), other=crypto.randomUUID();
const headers=(id=owner)=>({Cookie:"next-auth.session-token="+id,"Content-Type":"application/json"});
const post=(path,body,user=owner)=>fetch(base+path,{method:"POST",headers:headers(user),body:JSON.stringify(body)});
async function webhook(type,object,live=false) {
  const payload=JSON.stringify({type,livemode:live,data:{object}});
  const signature=stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  const result=await fetch(base+"/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":signature},body:payload});
  assert.equal(result.status,200);
}
const browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const id of [owner,other]) await prisma.user.create({data:{
    id,email:id+"@example.invalid",emailVerified:new Date(),uiLanguage:"en",
    sessions:{create:{sessionToken:id,expires:new Date(Date.now()+3600000)}},
    ...(process.env.DM_ENTITLEMENTS_ENABLED!=="true" && {quota:{create:{monthlyMinutes:300}}}),
  }});
  const page=await browser.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.setCookie({name:"next-auth.session-token",value:owner,url:base});
  await page.setCookie({name:"ui.lang",value:"en",url:base});

  const id=crypto.randomUUID();
  await prisma.meeting.create({data:{
    id,userId:owner,title:"QA",createdAt:new Date(Date.now()-10*86400000),meetingAt:new Date(),attendees:[],audioObjectKey:"fixture",audioFilename:"fixture",
    payStatus:"FREE",status:"BRIEF_READY",trialState:"BRIEF",
    minutes:{create:{outputLang:"en",minutesText:"",briefText:"Friday"}},
    privateNotes:{create:{userId:owner,content:"Private QA note"}},
    transcript:{create:{editedJson:{speakerNameMap:{A:"QA speaker"}},provider:"fixture",rawJson:{durationSec:10,segments:[
      {startSec:0,endSec:10,text:"We will release the project on Friday.",speakerRaw:"A"},
    ]}}},
  }});

  const path="/api/meetings/"+id;
  const read=async()=> (await (await fetch(base+path,{headers:headers()})).json()).meeting;
  const buy=(revision,price=cents,user=owner)=>post(path+"/pro",{action:"buy",revision,cents:price},user);
  if (process.env.DM_ENTITLEMENTS_ENABLED==="true") {
    assert.equal((await read()).trial.maxSeconds,3600);
  } else {
    await prisma.proTrial.create({data:{userId:owner,maxSeconds:3600}});
  }
  assert.equal((await buy(0)).status,409);
  await prisma.proTrial.update({where:{userId:owner},data:{usedAt:new Date(),meetingId:crypto.randomUUID()}});
  assert.equal((await buy(0,cents,other)).status,409);
  assert.equal((await buy(0,1)).status,409);
  assert.equal((await buy(2)).status,409);
  const single=await read();
  assert.equal(single.pro.cents,cents);
  assert.equal((await buy(0,cents===0?427:0)).status,409);
  // A signed event must also match the saved price and payment status.
  const pendingId=crypto.randomUUID();
  const sessionId="cs_test_"+crypto.randomUUID();
  await prisma.meeting.create({data:{
    id:pendingId,userId:owner,title:"QA pending",meetingAt:new Date(),attendees:[],audioObjectKey:"fixture",audioFilename:"fixture",
    payStatus:"FREE",status:"BRIEF_READY",trialState:"PRO_PENDING",stripeSessionId:sessionId,
    transcription:{create:{userId:owner,minutes:12,free:2,month:new Date().toISOString().slice(0,7),
      cents:70,paidAt:new Date(),sessionId:"cs_test_extra_"+pendingId}},
    transcript:{create:{provider:"fixture",rawJson:{durationSec:720,segments:[{startSec:0,endSec:10,text:"Friday",speakerRaw:"A"}]}}},
    minutes:{create:{outputLang:"en",minutesText:"",briefText:"Friday"}},
    checkouts:{create:{sessionId,euroCents:cents}},
  }});
  const event={id:sessionId,metadata:{singlePro:pendingId},livemode:false,mode:"payment",currency:"eur",
    amount_total:cents,status:"complete",payment_status:"no_payment_required"};
  for(const change of [{amount_total:null},{amount_total:cents===0?427:0},{payment_status:"unpaid"},{status:"open"}]) {
    await webhook("checkout.session.completed",{...event,...change});
  }
  if(cents>0) await webhook("checkout.session.completed",event);
  const pending=()=>prisma.meeting.findUniqueOrThrow({where:{id:pendingId}});
  assert.equal((await pending()).trialState,"PRO_PENDING");
  await webhook("checkout.session.completed",{...event,payment_status:"paid"});
  assert.equal((await pending()).trialState,"PRO_PAID");
  await page.goto(base+"/meetings/"+id,{waitUntil:"networkidle0"});
  page.setDefaultTimeout(9000);
  const button='[data-pro="buy"] > button:first-of-type';
  await page.waitForSelector(button);
  for(const width of [1280,375]){
    await page.setViewport({width,height:800});
    await page.locator(button).click();
    await page.waitForSelector("dialog[open]");
    const box=await page.$eval("dialog[open]",d=>[d.getBoundingClientRect().right,d.getBoundingClientRect().bottom,d.scrollWidth-d.clientWidth,d.textContent]);
    assert.equal(box[0],width);
    assert.equal(box[1],800);
    assert.equal(box[2],0);
    assert(box[3].includes((cents/100).toFixed(2)));
    await page.keyboard.press("Escape");
  }
  await page.click('[data-pro="buy"] > button:last-of-type');
  await page.waitForSelector("header "+button);
  await page.click('[aria-controls="meeting-transcript"]');
  await page.waitForSelector('[aria-controls="meeting-transcript"][aria-pressed="true"]');
  await page.locator("header "+button).click();
  await Promise.all([page.waitForNavigation(),page.click("dialog[open] .dm-primary")]);
  await page.waitForSelector("header "+button);
  await page.waitForSelector('[aria-controls="meeting-transcript"][aria-pressed="true"]');
  assert.equal((await read()).pro.revision,1);
  assert.equal((await buy(0)).status,409);
  console.log("PASS access, trial priority, stale quotes, desktop and mobile panels, cancellation");
  await page.locator("header "+button).click();
  await Promise.all([page.waitForNavigation(),page.click("dialog[open] .dm-primary")]);
  await page.waitForSelector("#processing-heading");
  const meeting=()=>prisma.meeting.findUniqueOrThrow({where:{id}});
  const receipt={id:(await meeting()).stripeSessionId,metadata:{singlePro:id},livemode:false,mode:"payment",
    currency:"eur",amount_total:cents,payment_status:cents===0?"no_payment_required":"paid",status:"complete"};
  await webhook("checkout.session.completed",receipt);
  await webhook("checkout.session.completed",receipt);
  assert.equal((await buy(1)).status,409);
  assert.equal((await meeting()).status,"MINUTES_QUEUED");
  let broken=true;
  process.env.OPENAI_API_KEY="fixture";
  process.env.TOKENHUB_API_KEY="";
  const original=globalThis.fetch;
  globalThis.fetch=async (url,options)=>{
    if(url.startsWith(base+"/"))return original(url,options);
    assert.equal(url,"https://api.openai.com/v1/chat/completions");
    const content=broken?"## Partial\nDetails":Array.from({length:5},(_,i)=>"## "+(i+1)+" Topic\nFriday {{s:S1}}").join("\n");
    return Response.json({choices:[{message:{content}}]});
  };
  async function generate(){
    await prisma.meeting.update({where:{id,status:"MINUTES_QUEUED"},data:{status:"GENERATING"}});
    await finishMeeting(id,true);
  }

  await generate();
  assert.equal((await read()).pro.action,"retry");
  assert.equal((await buy(2)).status,409);
  broken=false;
  await page.waitForSelector('[data-pro="retry"] > button');
  await page.click('[data-pro="retry"] > button');
  await page.waitForSelector("#processing-heading");
  await generate();
  assert.equal((await meeting()).status,"DONE");
  assert.equal((await read()).pro,null);
  assert.equal((await prisma.privateNote.findFirstOrThrow({where:{meetingId:id}})).content,"Private QA note");
  assert.equal((await prisma.transcript.findUniqueOrThrow({where:{meetingId:id}})).editedJson.speakerNameMap.A,"QA speaker");
  assert.equal(await prisma.meetingCheckout.count({where:{meetingId:id,confirmedAt:{not:null}}}),1);
  assert.equal((await prisma.transcriptionQuota.findUniqueOrThrow({where:{userId:owner}})).monthlyMinutes,300);
  assert.equal(await prisma.transcription.count({where:{meetingId:id}}),0);
  assert.equal(await prisma.creditUse.count({where:{meetingId:id}}),0);
  const month=new Date().toISOString().slice(0,7);
  const usage=await (await fetch(base+"/api/usage?owner="+owner+"&month="+month,{headers:headers()})).json();
  const createdMonth=(await meeting()).createdAt.toISOString().slice(0,7);
  const createdUsage=await (await fetch(base+"/api/usage?owner="+owner+"&month="+createdMonth,{headers:headers()})).json();
  assert.equal(createdUsage.items.find(item=>item.id===id).proCents,cents);
  assert.equal(usage.payments.filter(p=>p.meetingId===id && p.kind==="single" && p.euroCents===cents).length,1);
  if(cents>0) {
    await prisma.meeting.update({where:{id:pendingId},data:{status:"GENERATING"}});
    await prisma.meetingCheckout.update({where:{sessionId},data:{failures:2}});
    broken=true;
    await finishMeeting(pendingId,true);
    const detail=await (await fetch(base+"/api/meetings/"+pendingId,{headers:headers()})).json();
    assert.equal(detail.meeting.settlement.refund,"QUEUED");
    assert.equal(detail.meeting.pro,null);
    assert.equal(detail.meeting.briefText,"Friday");
    const ledger=await (await fetch(base+"/api/usage?owner="+owner+"&month="+month,{headers:headers()})).json();
    const item=ledger.items.find(i=>i.id===pendingId);
    assert.equal(item.proRefund,"QUEUED");
    assert.equal(item.proCents,cents);
    assert.equal(item.cents,70);
    assert.equal(item.refund,null);
    assert.equal(item.released,null);
    assert.deepEqual(ledger.payments.filter(p=>p.meetingId===pendingId).map(p=>p.kind).sort(),["single","topup"]);
    await page.goto(base+"/meetings/"+pendingId);
    await page.waitForSelector('a[href*="usage="]');
    assert.equal(await page.$("[data-pro]"),null);
    console.log("PASS mixed receipt detail, only Pro queued for refund, original summary and usage link");
  }
  assert.deepEqual(errors,[]);
  console.log("PASS return, duplicate webhooks, incomplete generation, paid retry, one receipt and no extra minutes");
} finally {
  await browser.close();
  await prisma.$disconnect();
}
