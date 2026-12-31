import { enroll, enrollmentEnabled } from "./accountEntitlements";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export const authSessionAge = 30 * 24 * 60 * 60;
const codeLifetimeMs = 10 * 60_000;
const resendCooldownMs = 60_000;
const sendWindowMs = 60 * 60_000;
const maxSends = 5;
const maxAttempts = 5;

type CodeRequest = { email: string; secret: string; now?: Date };

function digest(secret: string, ...parts: string[]) {
  return createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex");
}

export async function findUserByEmail(db: Prisma.TransactionClient, email: string) {
  const exact = await db.user.findUnique({ where: { email } });
  if (exact) return exact;

  // Preserve the identity of accounts created before emails were normalized.
  const [legacy] = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "email" = ${email} COLLATE NOCASE ORDER BY "id" LIMIT 1
  `;
  return legacy ? db.user.findUnique({ where: { id: legacy.id } }) : null;
}

export async function issueEmailLoginCode(db: PrismaClient, { email, secret, now = new Date() }: CodeRequest) {
  const emailKey = digest(secret, "email-login-address", email);
  const challenge = randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const codeHash = digest(secret, "email-login-code", emailKey, challenge, code);
  const expiresAt = new Date(now.getTime() + codeLifetimeMs);
  const cooldownBefore = new Date(now.getTime() - resendCooldownMs);
  const windowBefore = new Date(now.getTime() - sendWindowMs);

  const [changed] = await db.$transaction([db.$executeRaw`
    INSERT INTO "EmailLoginCode" ("emailKey", "challenge", "codeHash", "expiresAt", "sentAt", "windowStartedAt", "sends", "attempts")
    VALUES (${emailKey}, ${challenge}, ${codeHash}, ${expiresAt}, ${now}, ${now}, 1, 0)
    ON CONFLICT ("emailKey") DO UPDATE SET
      "challenge" = excluded."challenge",
      "codeHash" = excluded."codeHash",
      "expiresAt" = excluded."expiresAt",
      "sentAt" = excluded."sentAt",
      "attempts" = 0,
      "sends" = CASE WHEN "windowStartedAt" <= ${windowBefore} THEN 1 ELSE "sends" + 1 END,
      "windowStartedAt" = CASE WHEN "windowStartedAt" <= ${windowBefore} THEN excluded."sentAt" ELSE "windowStartedAt" END
    WHERE "sentAt" <= ${cooldownBefore} AND ("sends" < ${maxSends} OR "windowStartedAt" <= ${windowBefore})
  `]);

  return changed === 1 ? { challenge, code } : null;
}

export async function redeemEmailLoginCode(
  db: PrismaClient,
  { email, secret, challenge, code, previousSessionToken, now = new Date() }: CodeRequest & {
    challenge: string;
    code: string;
    previousSessionToken?: string;
  },
) {
  return db.$transaction(async (tx) => {
    if (!await consumeEmailCode(tx, { email, secret, challenge, code, now })) return null;

    const existing = await findUserByEmail(tx, email);
    const user = existing
      ? await tx.user.update({ where: { id: existing.id }, data: { emailVerified: now } })
      : await tx.user.create({ data: { email, emailVerified: now } });
    if (enrollmentEnabled()) await enroll(tx, user.id);
    if (previousSessionToken) await tx.session.deleteMany({ where: { sessionToken: previousSessionToken } });

    return tx.session.create({
      data: { userId: user.id, sessionToken: randomUUID(), expires: new Date(now.getTime() + authSessionAge * 1000) },
    });
  });
}

export async function consumeEmailCode(tx: Prisma.TransactionClient,
  { email, secret, challenge, code, now = new Date() }: CodeRequest & { challenge: string; code: string }) {
  const emailKey = digest(secret, "email-login-address", email);
  const codeHash = digest(secret, "email-login-code", emailKey, challenge, code);
  const activeCode = { emailKey, challenge, expiresAt: { gt: now }, attempts: { lt: maxAttempts } };

  const consumed = await tx.emailLoginCode.updateMany({
    where: { ...activeCode, codeHash },
    data: { codeHash: "" },
  });
  if (!consumed.count) {
    await tx.emailLoginCode.updateMany({
      where: { ...activeCode, codeHash: { not: "" } },
      data: { attempts: { increment: 1 } },
    });
    return false;
  }
  return true;
}
