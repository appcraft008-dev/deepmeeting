// Run with node --import tsx against a disposable migrated SQLite test database.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import Stripe from "stripe";

assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dm-usage-[\w-]+\.db$/);
process.env.STRIPE_SECRET_KEY = "sk_test_local_fixture";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_local_fixture";
const require = createRequire(import.meta.url);
const { prisma } = require("../src/lib/db.ts");
const { checkoutUrl, confirmCheckout } = require("../src/lib/meetingCheckout.ts");
const { POST } = require("../src/app/api/stripe/webhook/route.ts");
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const id = crypto.randomUUID();
const session = {
  id: "cs_test_" + id, metadata: { meetingId: id }, mode: "payment",
  payment_status: "paid", currency: "eur", amount_total: 399,
};
async function notify(changes, type = "checkout.session.completed", signed = true) {
  const payload = JSON.stringify({ type, data: { object: { ...session, ...changes } } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
  const response = await POST(new Request("http://localhost/api/stripe/webhook", {
    method: "POST", body: payload, headers: signed ? { "stripe-signature": signature } : {},
  }));
  assert.equal(response.status, signed ? 200 : 400);
}
const meeting = () => prisma.meeting.findUniqueOrThrow({ where:{ id } });
try {
  await prisma.meeting.create({ data:{
    id, title:"Local payment", meetingAt:new Date(), attendees:[], audioObjectKey:"fixture",
    audioFilename:"fixture", status:"PREVIEW_DONE",
  } });
  const attempts = new Map();
  let state = "open";
  const fake = { checkout: { sessions: {
    async create(params, options) {
      assert.equal(params.metadata.meetingId, id);
      assert.equal(params.line_items[0].price_data.unit_amount,399);
      const key = options.idempotencyKey;
      if (!attempts.has(key)) attempts.set(key,{ id: attempts.size ? session.id : "first-" + id, url:"https://example.invalid/" + attempts.size });
      return attempts.get(key);
    },
    async retrieve(key) {
      return { id:key, metadata:{ meetingId:id }, status:state, payment_status:"unpaid", url:"https://example.invalid/0" };
    },
  } } };
  const open = m => checkoutUrl(fake,m,"http://localhost");
  const initial = await meeting();
  const [first, second] = await Promise.all([open(initial),open(initial)]);
  assert.equal(first,second);
  assert.equal(attempts.size,1);
  assert.equal(await open(await meeting()),first);
  assert.equal(await prisma.meetingCheckout.count({where:{meetingId:id}}),1);
  state = "complete";
  assert.equal(await open(await meeting()),"http://localhost/meetings/"+id);
  await notify({id:"first-"+id,payment_status:"unpaid"},"checkout.session.async_payment_failed");
  assert.notEqual(await open(await meeting()),first);
  assert.equal(attempts.size,2);
  await notify({}, undefined, false);
  await notify({payment_status:"unpaid"});
  assert.equal((await meeting()).payStatus,"UNPAID");
  await notify({id:"unrelated"});
  await notify({id:undefined});
  await notify({metadata:{ meetingId:"other" }});
  await notify({currency:"usd"});
  await notify({amount_total:1});
  assert.equal((await meeting()).payStatus,"UNPAID");
  await notify({}, "checkout.session.async_payment_succeeded");
  const paid = await meeting();
  assert.equal(paid.payStatus,"PAID");
  await Promise.all([notify({}), confirmCheckout(session,id)]);
  const receipts = await prisma.meetingCheckout.findMany({where:{meetingId:id,confirmedAt:{not:null}}});
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].euroCents,399);
  assert.deepEqual(receipts[0].confirmedAt,paid.paidAt);
  assert.deepEqual((await meeting()).paidAt,paid.paidAt);
  await prisma.meeting.update({ where:{id},data:{payStatus:"REFUNDED"} });
  await notify({});
  await notify({id:"first-" + id});
  assert.equal((await meeting()).payStatus,"REFUNDED");
  console.log("PASS paid, unpaid, unrelated, duplicate and refunded local events");
} finally {
  await prisma.$disconnect();
}
