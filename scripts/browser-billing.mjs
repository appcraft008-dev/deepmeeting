import assert from "node:assert/strict";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";
import Stripe from "stripe";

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
const billing=(fields,user=owner)=>post("/api/billing",{owner:user,...fields},user);
const view=async()=>await (await fetch(base+"/api/billing?owner="+owner,{headers:headers()})).json();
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
    quota:{create:{monthlyMinutes:300}},
  }});
  const page=await browser.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.setCookie({name:"next-auth.session-token",value:owner,url:base});
  const {offers}=await view();
  assert.equal(offers.length,2);
  assert.equal((await billing({action:"buy",...offers[0],credits:999999})).status,409);
  assert.equal((await billing({action:"buy",...offers[0],owner:other})).status,401);
  assert.equal((await fetch(base+"/api/billing?owner="+owner,{headers:headers(other)})).status,401);
  assert.equal((await post("/api/stripe/webhook",{})).status,400);
  const orders={};
  let sum=0;
  for(const offer of offers){
    const res=await billing({action:"buy",...offer});
    assert.equal(res.status,200);
    const {url}=await res.json();
    assert(url.startsWith("https://checkout.stripe.com/test/"));
    const id=orders[offer.kind]=url.split("/").pop();
    const invoice={id:"in_"+id,metadata:{dmOrder:id}};
    await webhook("invoice.paid",invoice,true);
    assert.equal((await view()).balance,sum);
    if(offer.kind==="pack"){
      await page.goto(base+"/?usage=1&billing=return&order="+id);
      await page.waitForFunction(()=>!location.search.includes("billing=return"));
    } else await webhook("invoice.paid",invoice);
    await webhook("invoice.paid",invoice);
    sum+=offer.credits;
    assert.equal((await view()).balance,sum);
    assert.equal((await billing({action:"invoice",id:invoice.id},other)).status,409);
    assert.match((await (await billing({action:"invoice",id:invoice.id})).json()).url,/^https:\/\/invoice.stripe.com\//);
  }
  assert.equal((await billing({action:"buy",...offers[0]})).status,200);
  assert.equal(await prisma.billingOrder.count({where:{userId:owner}}),2);
  assert.match((await (await billing({action:"portal"})).json()).url,/^https:\/\/billing.stripe.com\//);
  console.log("PASS quotes, signed test events, replay, account boundaries, portal and invoices");
  await page.goto(base+"/?usage=1");
  await page.waitForSelector("::-p-text(View invoice)");
  for(const [lang,labels] of Object.entries(require("../src/app/billingCopy.json"))){
    await prisma.user.update({where:{id:owner},data:{uiLanguage:lang}});
    await page.setCookie({name:"ui.lang",value:lang,url:base});
    await page.goto(base+"/?usage=1");
    await page.waitForFunction(text=>document.querySelector("dialog[open] fieldset")?.innerText.includes(text),{},labels.invoice);
    for(const width of [320,390,768,1440]) for(const dark of [true,false]){
      await page.setViewport({width,height:860});
      assert(await page.$eval("dialog[open]",(d,v)=>{
        document.documentElement.classList.toggle("dark",v);
        return d.scrollWidth<=d.clientWidth+1 && [...d.querySelectorAll("fieldset button")].every(b=>b.offsetHeight>=44);
      },dark),lang+" "+width);
    }
  }
  await prisma.user.update({where:{id:owner},data:{uiLanguage:"en"}});
  await page.setCookie({name:"ui.lang",value:"en",url:base});
  console.log("PASS 104 localized billing layouts and button heights");
  const id=crypto.randomUUID();
  await prisma.meeting.create({data:{
    id,userId:owner,title:"QA",createdAt:new Date(Date.now()-10*86400000),meetingAt:new Date(),attendees:[],audioObjectKey:"fixture",audioFilename:"fixture",
    payStatus:"FREE",status:"BRIEF_READY",trialState:"BRIEF",
    minutes:{create:{outputLang:"en",minutesText:"",briefText:"Friday"}},
    transcript:{create:{provider:"fixture",rawJson:{durationSec:10,segments:[
      {startSec:0,endSec:10,text:"We will release the project on Friday.",speakerRaw:"A"},
    ]}}},
  }});
  const spend=(revision,user)=>post("/api/meetings/"+id+"/trial",{action:"credit",revision},user);
  assert.equal((await spend(0,other)).status,404);
  assert.equal((await spend(2)).status,409);
  await prisma.proTrial.create({data:{userId:owner,maxSeconds:3600}});
  assert.equal((await spend(0)).status,409);
  await prisma.proTrial.update({where:{userId:owner},data:{usedAt:new Date(),meetingId:crypto.randomUUID()}});
  assert.equal((await view()).balance,sum);
  await page.goto(base+"/meetings/"+id);
  await page.locator("::-p-text(Generate Pro minutes for 1 credit)").click();
  await page.waitForSelector("#processing-heading");
  assert.equal((await spend(0)).status,409);
  assert.equal((await view()).balance,sum-1);
  assert.equal((await prisma.creditUse.findUnique({where:{meetingId:id}})).invoiceId,"in_"+orders.plan);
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
  assert.equal((await view()).balance,sum);
  broken=false;
  assert.equal((await spend(1)).status,204);
  await generate();
  assert.equal((await prisma.meeting.findUnique({where:{id}})).status,"DONE");
  assert.equal((await view()).balance,sum-1);
  assert.equal((await view()).quota.free,300);
  const month=(await prisma.meeting.findUnique({where:{id}})).createdAt.toISOString().slice(0,7);
  const usage=await (await fetch(base+"/api/usage?owner="+owner+"&month="+month,{headers:headers()})).json();
  assert.equal(usage.items.find(i=>i.id===id).credit,1);
  console.log("PASS trial priority, stale revision, one reservation, rollback, successful delivery and independent minutes");
  const pack=offers[1];
  const refund={customer:"cus_"+owner,currency:"eur",livemode:false,amount:pack.cents,payment_intent:"pi_"+orders.pack};
  await webhook("charge.refunded",{...refund,amount_refunded:1});
  assert.equal((await view()).balance,sum-1-pack.credits);
  await webhook("charge.refunded",{...refund,amount_refunded:pack.cents});
  await webhook("charge.refunded",{...refund,amount_refunded:1});
  assert.equal((await view()).invoices.find(i=>i.kind==="pack").refunded,pack.cents);
  await prisma.creditGrant.update({where:{invoiceId:"in_"+orders.plan},data:{expiresAt:new Date(0)}});
  assert.equal((await view()).balance,0);
  await webhook("invoice.paid",{id:"in_renew_"+orders.plan,metadata:{dmOrder:orders.plan}});
  assert.equal((await view()).balance,offers[0].credits);
  const {syncSubscription}=require("../src/lib/billingStripe.ts");
  for (const [status,cancel,state] of [["past_due",false,"failed"],["active",true,"ending"],["canceled",false,"ended"]]) {
    const fake={subscriptions:{retrieve:async id=>({id,livemode:false,customer:"cus_"+owner,
      metadata:{dmOrder:orders.plan},status,cancel_at_period_end:cancel})}};
    await syncSubscription(fake,"sub_"+orders.plan);
    const plan=(await view()).orders.find(o=>o.kind==="plan");
    assert.equal(plan.state,state);
    assert.equal(plan.active,state!=="ended");
  }
  console.log("PASS server-verified return, renewal, delinquency, scheduled and final cancellation");
  assert.deepEqual(errors,[]);
  console.log("PASS partial refund hold, monotonic full refund, expiry and browser layout");
} finally {
  await browser.close();
  await prisma.$disconnect();
}
