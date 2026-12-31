// Run with node --import tsx in an isolated migrated test database, with no active worker.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { sessions, refunds } from "./quota-stripe-fixture.mjs";

const require = createRequire(import.meta.url);
const { prisma } = require("../src/lib/db.ts");
const { availableQuota } = require("../src/lib/transcriptionQuota.ts");
const { processingFailed, processRefund, recordRefund } = require("../src/lib/meetingSettlement.ts");
const owner = crypto.randomUUID();
const month = new Date().toISOString().slice(0,7);
await prisma.user.create({data:{id:owner,email:owner+"@example.invalid",quota:{create:{monthlyMinutes:30,centsPerMinute:3}}}});
const meeting = async (id,extra) => prisma.meeting.create({data:{
  id,title:"test",userId:owner,meetingAt:new Date(),attendees:[],audioObjectKey:"test",audioFilename:"test",
  status:"TRANSCRIBING",payStatus:"FREE",...extra,
}});
const left = async () => (await availableQuota(prisma,owner)).free;
const mixed = crypto.randomUUID(), head = crypto.randomUUID(), paid = crypto.randomUUID();
const sessionId = "cs_test_"+head;
const receipt = {id:sessionId,livemode:false,amount_total:120,currency:"eur",payment_status:"paid",payment_intent:"pi_"+head};
sessions.set(sessionId,receipt);
try {
  await meeting(head,{status:"BRIEF_READY",transcription:{create:{userId:owner,minutes:20,free:0,month,cents:60,paidAt:new Date(),sessionId,batchId:head}}});
  await meeting(mixed,{transcription:{create:{userId:owner,minutes:50,free:30,month,cents:60,paidAt:new Date(),batchId:head,failures:2}}});
  assert.equal(await left(),0);
  await processingFailed(mixed,"quality failure");
  await processingFailed(mixed,"duplicate");
  await processingFailed(head,"late");
  assert.equal(await left(),30);
  assert.equal(await processRefund(),true);
  assert.equal(refunds.size,1);
  const refund = refunds.get(mixed);
  assert.equal(refund.amount,60);
  assert.equal(refund.payment_intent,receipt.payment_intent);
  await recordRefund({...refund,status:"succeeded",amount:120});
  const state = async id => (await prisma.meetingRefund.findUniqueOrThrow({where:{meetingId:id}})).state;
  assert.equal(await state(mixed),"PENDING");
  await recordRefund({...refund,status:"succeeded"});
  await recordRefund(refund);
  assert.equal(await state(mixed),"SUCCEEDED");
  assert.equal(await left(),30);
  console.log("PASS mixed refund restores 30 original free minutes and 60 of 120 cents once");

  const checkout = "cs_test_"+paid;
  sessions.set(checkout,{...receipt,id:checkout,payment_intent:"pi_"+paid,amount_total:399});
  await meeting(paid,{status:"GENERATING",payStatus:"PAID",stripeSessionId:checkout,
    checkouts:{create:{sessionId:checkout,confirmedAt:new Date(),euroCents:399,failures:2}}});
  await processingFailed(paid,"minutes generation failed: provider");
  await processRefund();
  assert.equal(refunds.get(paid).amount,399);
  await recordRefund({...refunds.get(paid),status:"succeeded"});
  assert.equal((await prisma.meeting.findUniqueOrThrow({where:{id:paid}})).payStatus,"REFUNDED");
  assert.equal(await left(),30);
  assert.equal(await processRefund(),false);
  console.log("PASS original single purchase refunded without adding transcription credit");

  const { finishMeeting } = require("../src/worker/meetingResults.ts");
  for (const cents of [427,0]) {
    const id=crypto.randomUUID(), sessionId="cs_test_"+id;
    sessions.set(sessionId,{...receipt,id:sessionId,payment_intent:"pi_"+id,amount_total:cents});
    await meeting(id,{status:"GENERATING",trialState:"PRO_PAID",stripeSessionId:sessionId,
      transcription:{create:{userId:owner,minutes:12,free:2,month,cents:70,paidAt:new Date(),sessionId:"cs_test_topup_"+id}},
      checkouts:{create:{sessionId,confirmedAt:new Date(),euroCents:cents}},
      transcript:{create:{provider:"fixture",rawJson:{durationSec:720,segments:[]}}},
      minutes:{create:{outputLang:"en",minutesText:"",briefText:"Preserve this summary"}},
    });
    const before=await left();
    for(let n=1;n<=3;n++) {
      if(n>1) await prisma.meeting.update({where:{id,trialState:"PRO_RETRY"},data:{status:"GENERATING",trialState:"PRO_PAID"}});
      await finishMeeting(id,true);
      await finishMeeting(id,true);
      const m=await prisma.meeting.findUniqueOrThrow({where:{id},include:{minutes:true,refund:true,transcription:true}});
      assert.equal(m.minutes.briefText,"Preserve this summary");
      assert.equal(m.status,"BRIEF_READY");
      assert.equal(m.transcription.releasedAt,null);
      assert.equal(await left(),before);
      if(!cents || n<3) {
        assert.equal(m.trialState,"PRO_RETRY");
        assert.equal(m.refund,null);
      } else {
        assert.equal(m.trialState,"PRO_REFUND");
        assert.equal(m.refund.sessionId,sessionId);
        assert.equal(await processRefund(),true);
        const returned=refunds.get(id);
        assert.equal(returned.amount,427);
        assert.equal(returned.payment_intent,"pi_"+id);
        await recordRefund({...returned,status:"succeeded"});
        await recordRefund(returned);
        assert.equal(await state(id),"SUCCEEDED");
        assert.equal(await processRefund(),false);
      }
    }
  }
  console.log("PASS only undelivered Pro refunded once, zero-cost retry retained, delivered top-up and quota preserved");
} finally { await prisma.$disconnect(); }
