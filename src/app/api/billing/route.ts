import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { availableQuota } from "@/lib/transcriptionQuota";
import { balance, offers, portalConfiguration, testBillingKey, type BillingView, type Product } from "@/lib/billing";
import { beginOrder, checkout, testStripe } from "@/lib/billingStripe";

const denied = () => new Response(null,{status:401});
const conflict = () => new Response(null,{status:409});

export async function GET(request: Request) {
  const user = (await auth())?.user;
  if (!user || new URL(request.url).searchParams.get("owner")!==user.id) return denied();
  const userId = user.id;
  const quota = await availableQuota(prisma,userId);
  const customer = testBillingKey() && await prisma.billingCustomer.findUnique({
    where:{userId},include:{orders:{orderBy:{createdAt:"desc"},include:{
      grants:{include:{_count:{select:{uses:{where:{completedAt:null}}}}},
    }}}},
  });
  const orders = customer ? customer.orders : [];
  const result: BillingView = {
    quota:quota && {free:quota.free,monthly:quota.monthly},
    offers:quota && user.emailVerified ? offers() : [],
    balance:customer ? await balance(prisma,userId) : 0,portal:!!customer && !!portalConfiguration(),
    orders:orders.map(o=>({id:o.id,kind:o.kind as Product,cents:o.cents,credits:o.credits,
      created:o.createdAt.toISOString(),state:o.state,active:!!o.activeKey})),
    invoices:orders.flatMap(o=>o.grants.map(g=>({
      id:g.invoiceId,kind:o.kind as Product,cents:o.cents,credits:o.credits,remaining:g.remaining,
      held:g._count.uses,paid:g.paidAt.toISOString(),expires:g.expiresAt?.toISOString() ?? null,refunded:g.refunded,
    }))).sort((a,b)=>b.paid.localeCompare(a.paid)),
  };
  return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
}

export async function POST(request: Request) {
  const user = (await auth())?.user;
  const body = await request.json().catch(()=>null);
  if (!user?.emailVerified || body?.owner!==user.id) return denied();
  if (!testBillingKey()) return new Response(null,{status:404});
  const userId = user.id;
  const stripe = testStripe();
  try {
    if (body.action==="buy") {
      const offer = offers().find(o=>o.kind===body.kind && o.cents===body.cents && o.credits===body.credits);
      if (!offer || !await prisma.transcriptionQuota.findUnique({where:{userId}})) return conflict();
      return Response.json({url:await beginOrder(stripe,userId,offer)});
    }
    const customer = await prisma.billingCustomer.findUnique({where:{userId}});
    if (!customer) return conflict();
    if (body.action==="portal") {
      const configuration = portalConfiguration();
      if (!configuration) return conflict();
      const session = await stripe.billingPortal.sessions.create({
        configuration,
        customer:customer.stripeId,return_url:new URL("/?usage=1",process.env.NEXTAUTH_URL).href,
      });
      return Response.json({url:session.url});
    }
    if (typeof body.id!=="string") return conflict();
    if (body.action==="invoice") {
      const grant = await prisma.creditGrant.findFirst({where:{invoiceId:body.id,order:{userId}}});
      if (!grant) return conflict();
      const invoice = await stripe.invoices.retrieve(grant.invoiceId);
      if (invoice.livemode || invoice.customer!==customer.stripeId || !invoice.hosted_invoice_url) return conflict();
      return Response.json({url:invoice.hosted_invoice_url});
    }
    if (body.action==="verify") {
      const order = await prisma.billingOrder.findFirst({where:{id:body.id,userId}});
      if (!order?.sessionId) return conflict();
      await checkout(stripe,order,customer.stripeId);
      return Response.json({ok:true});
    }
    if (body.action==="resume") {
      const order = await prisma.billingOrder.findFirst({where:{id:body.id,userId,state:"pending",activeKey:{not:null}}});
      if (order && offers().some(o=>o.kind===order.kind && o.credits===order.credits && o.cents===order.cents)) {
        return Response.json({url:await checkout(stripe,order,customer.stripeId)});
      }
    }
    return conflict();
  } catch {
    return new Response(null,{status:502});
  }
}
