// Run against a migrated, disposable SQLite database with only the local web server running.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import puppeteer from "puppeteer-core";

const base = process.argv[2] || "http://127.0.0.1:4197";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dm-usage-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), { fileMustExist: true });
const owner = crypto.randomUUID(), other = crypto.randomUUID();
const now = new Date();
const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
for (const id of [owner, other]) {
  db.prepare("INSERT INTO User(id,email,emailVerified,uiLanguage) VALUES(?,?,?,'en')").run(id, id+"@example.invalid", Date.now());
  db.prepare("INSERT INTO Session(id,userId,sessionToken,expires) VALUES(?,?,?,?)").run(id,id,id,Date.now()+3600000);
}

function fixture(user, title, pay, status, seconds, created = now) {
  const id = crypto.randomUUID();
  const preview = pay === "UNPAID";
  db.prepare(`INSERT INTO Meeting(id,userId,title,createdAt,updatedAt,meetingAt,attendees,audioObjectKey,audioFilename,
    resultEmail,payStatus,status,paidAt,previewUsedAt,stripeSessionId)
    VALUES(?,?,?,?,?,?,'[]','fixture','fixture',?,?,?,?,?,'private-session')`).run(
    id,user,title,created.toISOString(),Date.now(),Date.now(),owner+"@example.invalid",pay,status,
    pay === "PAID" ? created.toISOString() : null, preview ? created.toISOString() : null);
  db.prepare("INSERT INTO Transcript(id,meetingId,provider,rawJson) VALUES(?,?,'fixture',?)")
    .run(crypto.randomUUID(),id,JSON.stringify({ preview, durationSec: seconds, previewSec: preview ? 12 : null, text: "private-body" }));
  return id;
}
const meeting = fixture(owner,"Sprint","PAID","DONE",90);
fixture(owner,"Audio","UNPAID","PREVIEW_DONE",700);
fixture(owner,"Refund","REFUNDED","ERROR",440);
fixture(owner,"Free","FREE","DONE",32);
const earlier = fixture(owner,"Earlier","PAID","DONE",42,previous);
const outside = fixture(other,"Not owned","PAID","DONE",550);
for (const meetingId of [earlier,outside]) {
  db.prepare("INSERT INTO MeetingCheckout(sessionId,meetingId,euroCents,confirmedAt) VALUES(?,?,399,?)")
    .run("private-session-"+meetingId,meetingId,now.toISOString());
}
fixture(null,"Guest only","FREE","DONE",850);
const query = (id, viewer, suffix = "") => fetch(base+"/api/usage?owner="+id+suffix, {
  headers: viewer ? { Cookie: "next-auth.session-token="+viewer } : {},
});
assert.equal((await query(owner)).status,401);
assert.equal((await query(owner,other)).status,401);
assert.equal((await query(owner,owner,"&month=bad")).status,400);
const response = await query(owner,owner);
assert.equal(response.status,200);
assert.match(response.headers.get("cache-control"), /no-store/);
const data = await response.json();
assert.doesNotMatch(JSON.stringify(data), /private-body|private-session|Not owned|Guest only/);
assert.equal(data.items.length,4);
assert.ok(!data.items.some(item => item.id === earlier));
assert.equal(data.payments.length,1);
assert.equal(data.payments[0].meetingId,earlier);
assert.equal(data.payments[0].euroCents,399);
assert.equal(data.seconds,134);
assert.equal(data.paid,1);
assert.equal(data.refunded,1);
assert.deepEqual(data.previews,process.env.DEEPMEETING_PAYMENTS_ENABLED === "true" ? {used:1,limit:3} : null);
assert.equal((await (await query(other,other)).json()).seconds,550);
console.log("PASS owner isolation, preview duration, payment status and refund");

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(7500);
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  let fail = true;
  await page.setRequestInterception(true);
  page.on("request", r => {
    if (fail && r.url().startsWith(base+"/api/usage?")) {
      fail = false;
      return r.respond({ status:503 });
    }
    return r.continue();
  });
  await page.setViewport({width:1440,height:940});
  await page.goto(base);
  const click = selector => page.locator(selector).click();
  await click("aside > button:last-child");
  await click("::-p-aria(Billing & usage)");
  await click('dialog[open] [role=alert] button');
  await page.waitForSelector('dialog[open] a[href="/meetings/'+meeting+'"]');
  assert.ok((await page.$eval("dialog[open]",d=>d.innerText)).includes("€3.99"));
  assert.equal(await page.$eval("dialog dd",e=>e.textContent),"00:02:14");
  assert.ok((await page.$eval("dialog[open]", d => d.innerText)).includes("Preview · 00:00:12"));
  await page.$eval('input[type=month]',(input,value)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  },previous.toISOString().slice(0,7));
  await page.waitForFunction(()=>document.querySelector("dialog[open] dd")?.textContent === "00:00:42");
  await page.$eval('input[type=month]',input=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"2001-01");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await page.waitForFunction(()=>document.querySelector("dialog[open]")?.innerText.includes("No records this month"));
  await page.keyboard.press("Escape");
  await page.setViewport({width:390,height:844});
  await click("main header button:first-child");
  await click("dialog[open] nav > button:last-child");
  await click("::-p-aria(Billing & usage)");
  await page.waitForSelector('dialog[open] a[href="/meetings/'+meeting+'"]');
  const labels = JSON.parse(readFileSync("src/app/workspaceCopy.json", "utf8"));
  for (const [locale, t] of Object.entries(labels)) {
    await page.keyboard.press("Escape");
    await page.setViewport({width:1440,height:940});
    await click("aside > button:last-child");
    await page.select("dialog[open] select", locale);
    await page.waitForFunction(code => document.querySelector("main").parentElement.lang === code &&
      !document.querySelector("dialog[open] select").disabled, {}, locale);
    await click("::-p-aria(" + t["usage.title"] + ")");
    await page.waitForSelector('dialog[open] a[href="/meetings/'+meeting+'"]');
    for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
      await page.setViewport({width,height:900});
      assert.ok(await page.$eval("dialog[open]",(d,mode)=>{
        document.documentElement.classList.toggle("dark",mode);
        return d.scrollWidth <= d.clientWidth + 1 && d.offsetWidth <= innerWidth;
      },dark),String(width));
    }
  }
  assert.deepEqual(errors,[]);
  console.log("PASS desktop and mobile account menu, retry, month selection and 104 layouts");
} finally {
  await browser.close();
  db.close();
}
