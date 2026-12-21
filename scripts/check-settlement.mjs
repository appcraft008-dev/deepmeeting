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
} finally { await prisma.$disconnect(); }
