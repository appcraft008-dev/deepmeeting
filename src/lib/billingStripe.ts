import Stripe from "stripe";
import { prisma } from "./db";
import { testBillingKey, type Offer } from "./billing";
import type { BillingOrder } from "../generated/prisma/client";

export function testStripe() {
  const key = testBillingKey();
  if (!key) throw new Error("Test billing disabled");
  return new Stripe(key);
}

export async function beginOrder(stripe: Stripe, userId: string, offer: Offer) {
  let customer = await prisma.billingCustomer.findUnique({where:{userId}});
  if (!customer) {
    const created = await stripe.customers.create({metadata:{userId}}, {idempotencyKey:"dm-customer-"+userId});
    if (created.livemode) throw new Error("Wrong environment");
    customer = await prisma.billingCustomer.upsert({
      where:{userId},create:{userId,stripeId:created.id},update:{},
    });
  }
  const activeKey = userId+":"+offer.kind;
  const order = await prisma.billingOrder.upsert({
    where:{activeKey},create:{...offer,userId,activeKey},update:{},
  });
  if (order.state !== "pending" || order.cents !== offer.cents || order.credits !== offer.credits) return null;
  return checkout(stripe,order,customer.stripeId);
}

export async function checkout(stripe: Stripe, order: BillingOrder, customer: string) {
  const recurring = order.kind==="plan";
  const metadata = {dmOrder:order.id};
  const origin = new URL("/?usage=1",process.env.NEXTAUTH_URL).href;
  // Never create another session after Stripe's idempotency window for an uncertain order.
  if (!order.sessionId && Date.now()-order.createdAt.getTime()>23*3600000) {
    await prisma.billingOrder.updateMany({where:{id:order.id,state:"pending"},data:{state:"review"}});
    return null;
  }
  const session = order.sessionId ? await stripe.checkout.sessions.retrieve(order.sessionId) :
    await stripe.checkout.sessions.create({
      mode:recurring?"subscription":"payment",customer,metadata,client_reference_id:order.id,
      payment_method_types:["card"],
      ...(recurring ? {subscription_data:{metadata}} : {invoice_creation:{enabled:true,invoice_data:{metadata}}}),
      line_items:[{quantity:1,price_data:{
        currency:"eur",unit_amount:order.cents,
        ...(recurring && {recurring:{interval:"month"}}),
        product_data:{name:"DeepMeeting · "+order.credits+" Pro credits"},
      }}],
      success_url:origin+"&billing=return&order="+order.id,cancel_url:origin+"&billing=cancel",
    },{idempotencyKey:"dm-order-"+order.id});
  if (session.livemode!==false || session.customer!==customer || session.metadata?.dmOrder!==order.id ||
      session.amount_total!==order.cents || session.currency!=="eur") throw new Error("Checkout mismatch");
  if (!order.sessionId) await prisma.billingOrder.updateMany({
    where:{id:order.id,sessionId:null},data:{sessionId:session.id},
  });
  if (session.status==="expired") await expireOrder(session);
  if (session.status==="complete" && typeof session.invoice==="string") await syncInvoice(stripe,session.invoice);
  return session.status==="open" ? session.url : null;
}

export async function expireOrder(session: Stripe.Checkout.Session) {
  if (!session.metadata?.dmOrder || session.livemode!==false || session.status!=="expired") return;
  await prisma.billingOrder.updateMany({
    where:{id:session.metadata.dmOrder,sessionId:session.id,state:"pending"},
    data:{activeKey:null,state:"expired"},
  });
}

export async function syncSubscription(stripe: Stripe, id: string) {
  const sub = await stripe.subscriptions.retrieve(id);
  const orderId = sub.metadata.dmOrder;
  if (!orderId || sub.livemode!==false || typeof sub.customer!=="string") return;
  const ended = ["canceled","incomplete_expired"].includes(sub.status);
  const state = ended ? "ended" : sub.status==="active" ?
    (sub.cancel_at_period_end || sub.cancel_at ? "ending" : "active") :
    sub.status==="incomplete" ? "pending" : "failed";
  await prisma.billingOrder.updateMany({
    where:{id:orderId,kind:"plan",state:{not:"review"},customer:{stripeId:sub.customer},activeKey:{not:null},
      OR:[{subscriptionId:null},{subscriptionId:id}]},
    data:{subscriptionId:id,state,...(ended && {activeKey:null})},
  });
}

export async function syncInvoice(stripe: Stripe, id: string) {
  const invoice = await stripe.invoices.retrieve(id,{expand:["payments"]});
  const details = invoice.parent?.subscription_details;
  const orderId = details?.metadata?.dmOrder ?? invoice.metadata?.dmOrder;
  if (!orderId || invoice.livemode!==false || typeof invoice.customer!=="string") return;
  const order = await prisma.billingOrder.findFirst({where:{id:orderId,customer:{stripeId:invoice.customer}}});
  if (!order || invoice.status!=="paid") return;
  const subscription = details?.subscription;
  const plan = order.kind==="plan";
  const line = invoice.lines.data[0];
  const paid = invoice.payments?.data.find(p=>p.status==="paid" && p.amount_paid===order.cents);
  const intent = paid?.payment.payment_intent;
  if (!order.sessionId) throw new Error("Checkout not recorded yet");
  const session = await stripe.checkout.sessions.retrieve(order.sessionId);
  if (session.livemode!==false || session.metadata?.dmOrder!==orderId || session.customer!==invoice.customer ||
      session.status!=="complete") throw new Error("Unconfirmed checkout");
  if (invoice.currency!=="eur" || invoice.amount_paid!==order.cents || invoice.total!==order.cents ||
      !invoice.status_transitions.paid_at || typeof intent!=="string" || invoice.lines.data.length!==1 ||
      !line || line.amount!==order.cents || (plan ? typeof subscription!=="string" || session.subscription!==subscription ||
        !["subscription_create","subscription_cycle"].includes(invoice.billing_reason ?? "") || line.period.end<=line.period.start :
        session.invoice!==id || session.payment_intent!==intent || !!subscription)) {
    await prisma.billingOrder.updateMany({where:{id:order.id,activeKey:{not:null}},data:{state:"review"}});
    return;
  }
  const payment = await stripe.paymentIntents.retrieve(intent,{expand:["latest_charge"]});
  const charge = payment.latest_charge;
  if (!charge || typeof charge==="string" || charge.livemode!==false || !charge.paid ||
      charge.currency!=="eur" || charge.amount!==order.cents || charge.customer!==invoice.customer) {
    throw new Error("Payment mismatch");
  }
  await prisma.$transaction(async tx=>{
    await tx.creditGrant.upsert({where:{invoiceId:id},update:{},create:{
      invoiceId:id,orderId,intent,remaining:order.credits,refunded:charge.amount_refunded,
      paidAt:new Date(invoice.status_transitions.paid_at!*1000),
      expiresAt:plan ? new Date(line.period.end*1000) : null,
    }});
    if (!plan) await tx.billingOrder.update({where:{id:orderId},data:{state:"paid",activeKey:null}});
  });
  if (typeof subscription==="string") await syncSubscription(stripe,subscription);
}

export async function billingEvent(event: Stripe.Event) {
  if (event.livemode!==false || !testBillingKey()) return;
  switch(event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.metadata?.dmOrder && typeof session.invoice==="string") await syncInvoice(testStripe(),session.invoice);
      break;
    }
    case "checkout.session.expired":
      return expireOrder(event.data.object);
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      if (event.data.object.metadata.dmOrder) await syncSubscription(testStripe(),event.data.object.id);
      break;
    case "invoice.payment_failed":
    case "invoice.paid": {
      const invoice = event.data.object;
      const sub = invoice.parent?.subscription_details;
      if (!invoice.metadata?.dmOrder && !sub?.metadata?.dmOrder) return;
      if (event.type==="invoice.paid") await syncInvoice(testStripe(),invoice.id);
      else if (typeof sub?.subscription==="string") await syncSubscription(testStripe(),sub.subscription);
      break;
    }
    case "charge.refunded": {
      const charge = event.data.object;
      if (typeof charge.payment_intent!=="string" || charge.currency!=="eur" || charge.livemode!==false ||
          typeof charge.customer!=="string") return;
      await prisma.creditGrant.updateMany({
        where:{intent:charge.payment_intent,order:{customer:{stripeId:charge.customer},cents:charge.amount},
          refunded:{lt:charge.amount_refunded}},data:{refunded:charge.amount_refunded},
      });
    }
  }
}
