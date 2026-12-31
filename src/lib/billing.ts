import type { Prisma } from "../generated/prisma/client";
import { meetingPaymentsEnabled } from "./meetingPayments";

export type Product = "plan" | "pack";
export type Offer = { kind: Product; cents: number; credits: number };
export type BillingView = {
  offers: Offer[]; balance: number; portal: boolean;
  quota: { free: number; monthly: number } | null;
  orders: (Offer & { id: string; created: string; state: string; active: boolean })[];
  invoices: (Offer & { id: string; paid: string; expires: string | null; remaining: number; refunded: number; held: number })[];
};

export function testBillingKey() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith("sk_test_") || !process.env.STRIPE_WEBHOOK_SECRET || !process.env.NEXTAUTH_URL) return;
  return key;
}

export function singleProPrice() {
  const price = process.env.DM_TEST_SINGLE_PRO_CENTS ?? "";
  if (!testBillingKey() || meetingPaymentsEnabled() || !/^(?:0|[5-9]\d|[1-9]\d{2,7})$/.test(price)) return null;
  return Number(price);
}

export function portalConfiguration() {
  const id = process.env.DM_TEST_PORTAL_CONFIGURATION;
  return id && /^bpc_[a-zA-Z0-9]+$/.test(id) ? id : undefined;
}

export function offers(): Offer[] {
  if (!testBillingKey() || meetingPaymentsEnabled()) return [];
  return (["plan","pack"] as const).flatMap(kind => {
    if (kind==="plan" && !portalConfiguration()) return [];
    const prefix = "DM_TEST_" + kind.toUpperCase();
    const cents = process.env[prefix+"_CENTS"] ?? "";
    const credits = process.env[prefix+"_CREDITS"] ?? "";
    if (!/^[1-9]\d{1,7}$/.test(cents) || Number(cents)<50 || !/^[1-9]\d{0,5}$/.test(credits)) return [];
    return [{kind,cents:Number(cents),credits:Number(credits)}];
  });
}

function available(userId: string, now: Date) {
  return { order:{userId}, refunded:0, remaining:{gt:0},
    OR:[{expiresAt:null},{expiresAt:{gt:now}}] };
}

export async function balance(db: Prisma.TransactionClient, userId: string) {
  if (!testBillingKey()) return 0;
  const result = await db.creditGrant.aggregate({where:available(userId,new Date()),_sum:{remaining:true}});
  return result._sum.remaining ?? 0;
}

export async function reserveCredit(tx: Prisma.TransactionClient, userId: string, meetingId: string) {
  const where = available(userId,new Date());
  const grant = await tx.creditGrant.findFirst({where,orderBy:[
    {expiresAt:{sort:"asc",nulls:"last"}},{paidAt:"asc"},{invoiceId:"asc"},
  ]});
  if (!grant) return false;
  const invoiceId = grant.invoiceId;
  await tx.creditGrant.update({where:{invoiceId,...where},data:{remaining:{decrement:1}}});
  await tx.creditUse.create({data:{meetingId,invoiceId}});
  return true;
}

export async function releaseCredit(tx: Prisma.TransactionClient, meetingId: string) {
  const use = await tx.creditUse.delete({where:{meetingId,completedAt:null}});
  await tx.creditGrant.update({where:{invoiceId:use.invoiceId},data:{remaining:{increment:1}}});
}
