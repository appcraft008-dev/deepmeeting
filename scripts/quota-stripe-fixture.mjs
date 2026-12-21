// Preload only in a local Next test process. No network request reaches Stripe.
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
if (process.env.STRIPE_SECRET_KEY !== "sk_test_isolated_fixture" || !/^file:\/private\/tmp\/dm-quota-/.test(process.env.DATABASE_URL)) throw Error("Isolated test only");
export const sessions = new Map();
export const refunds = new Map();
const request = https.request;
https.request = function (opts, ...args) {
  if (opts.host !== "api.stripe.com") return request.call(this, opts, ...args);
  const req = new EventEmitter();
  req.setTimeout = () => {};
  let data;
  req.write = body => { data = new URLSearchParams(body); };
  req.end = () => {
    if (opts.path === "/v1/refunds") {
      const id = data.get("metadata[refundMeeting]");
      const refund = { id:"re_"+id, amount:Number(data.get("amount")), payment_intent:data.get("payment_intent"),
        currency:"eur",status:"pending",metadata:{ refundMeeting:id } };
      refunds.set(id,refund);
      const response = Readable.from([JSON.stringify(refund)]);
      response.statusCode = 200;
      response.headers = {};
      req.emit("response",response);
      return;
    }
    const [, id, expire] = opts.path.match(/sessions(?:\/([^/]+))?(\/expire)?$/);
    let session = sessions.get(id);
    if (!id) {
      const key = data.get("metadata[transcriptionAttempt]");
      session = {
        id:"cs_test_"+key, mode:data.get("mode"), metadata:{ transcriptionAttempt:key },
        client_reference_id:data.get("client_reference_id"), currency:data.get("line_items[0][price_data][currency]"),
        amount_total:Number(data.get("line_items[0][price_data][unit_amount]")), livemode:false,
        status:"open", payment_status:"unpaid", url:data.get("cancel_url").replace("localhost","127.0.0.1"),
      };
      sessions.set(session.id, session);
    }
    if (expire) session.status = "expired";
    const response = Readable.from([JSON.stringify(session)]);
    response.statusCode = 200;
    response.headers = {};
    req.emit("response",response);
  };
  process.nextTick(() => req.emit("socket",{ connecting:false }));
  return req;
};
