import assert from "node:assert/strict";
import { createRequire } from "node:module";
const base = process.env.NEXTAUTH_URL;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dm-entitle[\w-]+\.db$/);
const require = createRequire(import.meta.url);
const { prisma } = require("../src/lib/db.ts");
const { issueEmailLoginCode } = require("../src/lib/emailLogin.ts");
const email = crypto.randomUUID()+"@example.invalid";
const account = () => prisma.user.findUniqueOrThrow({where:{email},include:{quota:true,proTrial:true}});
async function login(now = new Date()) {
  const challenge = await issueEmailLoginCode(prisma,{email,now,secret:process.env.NEXTAUTH_SECRET});
  assert(challenge);
  const response = await fetch(base+"/api/auth/otp/verify",{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({email,...challenge})});
  assert.equal(response.status,200);
  return response.headers.get("set-cookie").split(";")[0];
}
try {
  const Cookie = await login();
  const {id,quota,proTrial} = await account();
  assert.equal(quota.monthlyMinutes,300);
  assert.equal(proTrial.maxSeconds,3600);
  const view = async () => (await fetch(base+"/api/meetings?workspace="+id,{headers:{Cookie}})).json();
  assert.equal((await view()).trialSeconds,3600);
  await prisma.transcriptionQuota.delete({where:{userId:id}});
  await prisma.proTrial.update({where:{userId:id},data:{meetingId:crypto.randomUUID()}});
  const pending = (await account()).proTrial;
  for (const result of await Promise.all([view(),view()])) {
    assert.equal(result.batch.free,300);
    assert.equal(result.trialSeconds,null);
  }
  assert.deepEqual((await account()).proTrial,pending);
  await prisma.proTrial.update({where:{userId:id},data:{usedAt:new Date()}});
  await prisma.transcriptionQuota.update({where:{userId:id},data:{monthlyMinutes:75,centsPerMinute:4}});
  const existing = await account();
  await login(new Date(Date.now()+120000));
  const after = await account();
  assert.deepEqual(after.quota,existing.quota);
  assert.deepEqual(after.proTrial,existing.proTrial);
  console.log("PASS OTP enrollment, concurrent legacy sessions, reservations, spent trial and custom quota");
} finally {
  await prisma.$disconnect();
}
