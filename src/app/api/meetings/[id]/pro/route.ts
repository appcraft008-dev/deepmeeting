import Stripe from "stripe";
import { auth } from "@/auth";
import { testBillingKey } from "@/lib/billing";
import { prisma } from "@/lib/db";
import { proOffer, settlePro } from "@/lib/singlePro";

export async function POST(request: Request, ctx: { params: Promise<{id:string}> }) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null,{status:401});
  const body = await request.json().catch(()=>null);
  const conflict = () => new Response(null,{status:409});
  const offer = await proOffer(prisma,id,userId);
  if (!offer || offer.revision !== body?.revision) return conflict();
  const where = { id, userId, status:"BRIEF_READY", archivedAt:null, payStatus:"FREE", minutes:{revision:offer.revision} };
  if (offer.action === "retry" && body.action === "retry") {
    const queued = await prisma.meeting.updateMany({where:{...where,trialState:"PRO_RETRY"},
      data:{status:"MINUTES_QUEUED",trialState:"PRO_PAID"}});
    return queued.count ? Response.json({ok:true}) : conflict();
  }
  const key = testBillingKey();
  if (!key) return conflict();
  const stripe = new Stripe(key);
  if (offer.action === "resume" && ["resume","return","cancel"].includes(body.action)) {
    const row = await prisma.meeting.findUnique({where:{...where,trialState:"PRO_PENDING"},select:{stripeSessionId:true}});
    if (!row?.stripeSessionId) return conflict();
    let session = await stripe.checkout.sessions.retrieve(row.stripeSessionId);
    if (session.status === "open" && body.action === "cancel") {
      session = await stripe.checkout.sessions.expire(session.id);
    }
    await settlePro(session);
    return Response.json({url:body.action === "resume" && session.status === "open" ? session.url : null});
  }
  if (offer.action !== "buy" || body.action !== "buy" || body.cents !== offer.cents) return conflict();
  const origin = new URL(process.env.NEXTAUTH_URL!).origin;
  const back = origin+"/meetings/"+encodeURIComponent(id)+"?revision="+offer.revision+"&pro=";
  const session = await stripe.checkout.sessions.create({
    mode:"payment", payment_method_types:["card"], metadata:{singlePro:id},
    success_url:back+"return", cancel_url:back+"cancel",
    line_items:[{quantity:1,price_data:{currency:"eur",unit_amount:offer.cents,
      product_data:{name:"DeepMeeting Pro · 1 meeting"}}}],
  });
  if (session.livemode || !session.url || session.amount_total !== offer.cents) return conflict();
  // Only release the URL that wins the reservation. Recheck grants after the network round trip.
  const reserved = await prisma.$transaction(async tx => {
    const latest = await proOffer(tx,id,userId);
    if (latest?.action !== "buy" || latest.cents !== offer.cents || latest.revision !== offer.revision) return false;
    await tx.meeting.update({where, data:{stripeSessionId:session.id,trialState:"PRO_PENDING",
      checkouts:{create:{sessionId:session.id,euroCents:offer.cents}}}});
    return true;
  });
  if (!reserved) {
    await stripe.checkout.sessions.expire(session.id);
    return conflict();
  }
  return Response.json({url:session.url});
}
