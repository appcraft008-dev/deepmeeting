// Local Stripe transport for the isolated billing browser test. No external payment calls.
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
if (process.env.STRIPE_SECRET_KEY!=="sk_test_isolated_fixture" ||
    !/^file:\/private\/tmp\/dm-quota-bill/.test(process.env.DATABASE_URL) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.NEXTAUTH_URL)) throw Error("Isolated billing test only");
const sessions = new Map();
const request = https.request;
https.request = function(opts,...args) {
  if (opts.host!=="api.stripe.com") return request.call(this,opts,...args);
  const req = new EventEmitter();
  req.setTimeout = ()=>{};
  let params;
  req.write = body=>{params=new URLSearchParams(body);};
  req.end = ()=>{
    const path = opts.path.split("?")[0];
    const id = path.split("/").pop();
    const orderId = id.split("_").at(-1);
    const session = sessions.get(orderId);
    const cycle = id.includes("_renew_");
    let response;
    const livemode = false;
    if(path==="/v1/customers") response={id:"cus_"+params.get("metadata[userId]"),livemode};
    else if(path==="/v1/checkout/sessions" && params.has("metadata[singlePro]")) {
      const singlePro=params.get("metadata[singlePro]");
      const key=crypto.randomUUID();
      const cancel=params.get("cancel_url").includes("revision=0&");
      response={id:"cs_test_"+key,metadata:{singlePro},livemode,status:"open",mode:"payment",
        amount_total:Number(params.get("line_items[0][price_data][unit_amount]")),currency:"eur",
        url:params.get(cancel?"cancel_url":"success_url")};
      sessions.set(key,cancel?response:{...response,status:"complete",payment_status:response.amount_total===0?"no_payment_required":"paid"});
    } else if(path.endsWith("/expire")) {
      response=sessions.get(path.split("/").at(-2).split("_").pop());
      response.status="expired";
    } else if(session?.metadata.singlePro) response=session;
    else if(path==="/v1/checkout/sessions") {
      const key = params.get("metadata[dmOrder]");
      const plan = params.get("mode")==="subscription";
      response={id:"cs_test_"+key,customer:params.get("customer"),metadata:{dmOrder:key},livemode,status:"open",
        amount_total:Number(params.get("line_items[0][price_data][unit_amount]")),currency:"eur",
        url:"https://checkout.stripe.com/test/"+key,subscription:plan?"sub_"+key:null,
        invoice:"in_"+key,payment_intent:"pi_"+key};
      sessions.set(key,response);
    } else if(path==="/v1/billing_portal/sessions") response={url:"https://billing.stripe.com/test"};
    else if(path.startsWith("/v1/checkout/sessions/")) response={...session,status:"complete"};
    else if(path.startsWith("/v1/invoices/")) {
      const now=Math.floor(Date.now()/1000);
      const amount=session.amount_total;
      response={id,livemode,customer:session.customer,currency:"eur",status:"paid",amount_paid:amount,total:amount,
        billing_reason:cycle?"subscription_cycle":"subscription_create",status_transitions:{paid_at:now},hosted_invoice_url:"https://invoice.stripe.com/"+id,
        payments:{data:[{status:"paid",amount_paid:amount,payment:{payment_intent:cycle?"pi_renew_"+orderId:session.payment_intent}}]},
        lines:{data:[{amount,period:{start:now,end:now+86400}}]},
        ...(session.subscription ? {parent:{subscription_details:{subscription:session.subscription,metadata:session.metadata}}} :
          {metadata:session.metadata})};
    } else if(path.startsWith("/v1/payment_intents/")) response={id,latest_charge:{
      livemode,customer:session.customer,currency:"eur",amount:session.amount_total,paid:true,amount_refunded:0}};
    else if(path.startsWith("/v1/subscriptions/")) response={id,livemode,customer:session.customer,metadata:session.metadata,status:"active"};
    else throw Error("Unexpected test Stripe path");
    const stream=Readable.from([JSON.stringify(response)]);
    stream.statusCode=200;
    stream.headers={};
    req.emit("response",stream);
  };
  process.nextTick(()=>req.emit("socket",{connecting:false}));
  return req;
};
