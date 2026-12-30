import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";
import { issueEmailLoginCode, redeemEmailLoginCode } from "../emailLogin";
import { signinDestination } from "../signinDestination";

const email = "staff@example.com";
const secret = "test-signing-key";
const now = new Date("2026-12-05T13:00:00Z");
const minutesLater = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

async function setup(t: TestContext) {
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: ":memory:" }) });
  t.after(() => db.$disconnect());
  const migrations = [
    "20260305144256_auth_user_isolation",
    "20261205000200_add_email_login_codes",
    "20261220000100_workspace",
    "20261220000200_speaker_review",
    "20261221000700_launch_preferences",
    "20261221000800_reading_share_preferences",
    "20261229000100_language_preferences",
    "20261230000200_account_defaults",
  ];
  for (const migration of migrations) {
    const sql = readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8");
    for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) {
      if (migration === migrations[0] && !/CREATE TABLE "(?:User|Session)"|CREATE UNIQUE INDEX "(?:User|Session)_/.test(statement)) continue;
      if (migrations.slice(2).includes(migration) && !statement.startsWith('ALTER TABLE "User"')) continue;
      await db.$executeRawUnsafe(statement);
    }
  }
  return db;
}

test("an emailed code opens one persistent session on the existing email identity", async (t) => {
  const db = await setup(t);
  const existing = await db.user.create({ data: { email: "Staff@Example.com" } });
  const challenge = await issueEmailLoginCode(db, { email, secret, now });
  assert.ok(challenge);
  assert.match(challenge.code, /^\d{6}$/);

  const sessions = await Promise.all([
    redeemEmailLoginCode(db, { ...challenge, email, secret, now }),
    redeemEmailLoginCode(db, { ...challenge, email, secret, now }),
  ]);
  assert.equal(sessions.filter(Boolean).length, 1);
  assert.equal(await db.session.count(), 1);
  const session = await db.session.findFirstOrThrow({ include: { user: true } });
  assert.equal(session.userId, existing.id);
  assert.deepEqual(session.user.emailVerified, now);
  assert.equal(await db.user.count(), 1);
  assert.equal(session.expires.getTime() - now.getTime(), 30 * 24 * 60 * 60 * 1000);
});

test("old codes fail after resend and attempts and expiry apply to the current code", async (t) => {
  const db = await setup(t);
  const first = await issueEmailLoginCode(db, { email, secret, now });
  assert.ok(first);
  assert.equal(await issueEmailLoginCode(db, { email, secret, now }), null);
  const second = await issueEmailLoginCode(db, { email, secret, now: minutesLater(1) });
  assert.ok(second);
  assert.equal(await redeemEmailLoginCode(db, { ...first, email, secret, now: minutesLater(1) }), null);

  const wrongCode = second.code === "000000" ? "000001" : "000000";
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal(await redeemEmailLoginCode(db, { ...second, code: wrongCode, email, secret, now: minutesLater(1) }), null);
  }
  assert.equal(await redeemEmailLoginCode(db, { ...second, email, secret, now: minutesLater(1) }), null);

  const third = await issueEmailLoginCode(db, { email, secret, now: minutesLater(2) });
  assert.ok(third);
  assert.equal(await redeemEmailLoginCode(db, { ...third, email, secret, now: minutesLater(12) }), null);
  assert.equal(await db.session.count(), 0);
});

test("code requests are limited across concurrent resends and reset after an hour", async (t) => {
  const db = await setup(t);
  const requests = await Promise.all([
    issueEmailLoginCode(db, { email, secret, now }),
    issueEmailLoginCode(db, { email, secret, now }),
  ]);
  assert.equal(requests.filter(Boolean).length, 1);
  for (let minute = 1; minute < 5; minute++) {
    assert.ok(await issueEmailLoginCode(db, { email, secret, now: minutesLater(minute) }));
  }
  assert.equal(await issueEmailLoginCode(db, { email, secret, now: minutesLater(59) }), null);
  assert.ok(await issueEmailLoginCode(db, { email, secret, now: minutesLater(60) }));
});

test("sign-in returns to an internal path or My Meetings", () => {
  assert.equal(signinDestination("/meetings/a?tab=minutes#notes"), "/meetings/a?tab=minutes#notes");
  assert.equal(signinDestination(null), "/my-meetings");
  assert.equal(signinDestination("https://example.net"), "/my-meetings");
  assert.equal(signinDestination("//example.net"), "/my-meetings");
  assert.equal(signinDestination("/\\example.net"), "/my-meetings");
  assert.equal(signinDestination("/\\["), "/my-meetings");
});
