// Run against a disposable migrated SQLite database, with only the local web server running.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const base = process.argv[2] || "http://127.0.0.1:4186";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const db = new Database(process.env.WORKSPACE_TEST_DB, { fileMustExist: true });
const id = crypto.randomUUID();
db.prepare("INSERT INTO User (id,email,emailVerified) VALUES (?,?,?)").run(
  id,
  "tester" + id + "@example.invalid",
  Date.now(),
);
db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(
  id,
  id,
  id,
  Date.now() + 3600000,
);
const rows = () => db.prepare("SELECT * FROM Meeting WHERE userId=?").all(id);

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: true,
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const wait = (selector) => page.waitForSelector(selector, { visible: true, timeout: 12000 });
const click = async (selector) => {
  await wait(selector);
  await page.click(selector);
};
const body = () => page.evaluate(() => document.body.innerText.slice(0, 750));
const until = (fn) => page.waitForFunction(fn, { timeout: 10000 });
try {
  await page.setViewport({ width: 1440, height: 940 });
  await page.goto(base);
  await wait('a[href="#upload"]');
  await browser.setCookie({ name: "next-auth.session-token", value: id, url: base });
  await page.reload();
  await wait("main section");

  await click("main section button:nth-of-type(2)");
  await until(() => document.querySelector("audio").currentTime > 0);
  await page.keyboard.press("Escape");
  await click("main section button:last-child");
  await page.reload();
  await wait("main > p:not([role])");
  assert(!(await page.$("main section")));
  await page.evaluate((id) => localStorage.removeItem("dm.sample.hidden." + id), id);
  await page.reload();
  await wait("main section");
  assert.equal(rows().length, 0);
  await click("aside > button:last-child");
  const lang = "dialog[open] select[name=language]";
  const select = async (code) => {
    await wait(lang);
    await page.select(lang, code);
    await page.waitForFunction(
      (code) =>
        document.querySelector("main").parentElement.lang === code && !document.querySelector("select[name=language]").disabled,
      {},
      code,
    );
  };
  await click("dialog[open] nav button:first-child");
  await click('dialog[open] nav button:last-child');
  await wait('dialog[open] input[type=month]');
  await click('dialog[open] nav button:first-of-type');
  await wait('dialog[open] input[name=name]');
  const appearance = "dialog[open] select[name=theme]";
  for (const code of Object.keys(JSON.parse(readFileSync("src/app/workspaceCopy.json", "utf8")))) {
    await select(code);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewport({ width, height: 844 });
      for (const theme of ["light", "dark"]) {
        await page.select(appearance, theme);
        await page.waitForFunction(
          (theme) => document.documentElement.classList.contains("dark") === (theme === "dark"),
          {},
          theme,
        );
        assert(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              [...document.querySelectorAll("dialog[open]")].every((el) => el.scrollWidth <= el.clientWidth + 1),
          ),
          code + width + theme,
        );
      }
    }
  }
  console.log("104 preference layouts passed");
  const zone = "dialog[open] select[name=timeZone]";
  await wait(zone);
  for (const value of ["America/New_York","system","Europe/Madrid"]) {
    const saved = page.waitForResponse(r=>r.url()===base+"/api/preferences" && r.ok());
    await page.select(zone,value);
    await saved;
    await page.waitForFunction((selector, v)=>document.querySelector(selector).value===v && !document.querySelector(selector).disabled,{},zone,value);
    assert.equal(db.prepare("SELECT timeZone FROM User WHERE id=?").get(id).timeZone,value==="system"?null:value);
  }
  assert.equal(await page.evaluate(async owner=>(await fetch("/api/preferences",{
    method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({owner,timeZone:"invalid/timezone"}),
  })).status,id),400);
  console.log("PASS account timezone selection, automatic reset and invalid timezone rejection");
  const nameInput = "dialog[open] input[name=name]";
  await page.type(nameInput,"  QA 李明  ");
  await click("dialog[open] form button");
  await until(() => document.querySelector("input[name=name]")?.value === "QA 李明");
  for (const [field, value] of [["readingSize","20"],["shareDays","30"]]) {
    if (field === "shareDays") await click("[data-section=privacy]");
    const selector = "dialog[open] select[name="+field+"]";
    await page.select(selector,value);
    await page.waitForFunction((s,v)=>document.querySelector(s)?.value===v && !document.querySelector(s).disabled,{},selector,value);
  }
  assert.deepEqual(db.prepare("SELECT name,email,readingSize,shareDays FROM User WHERE id=?").get(id),
    {name:"QA 李明",email:"tester"+id+"@example.invalid",readingSize:20,shareDays:30});
  for (const body of [{name:" "},{readingSize:19},{shareDays:31},{owner:"wrong",name:"Other"}]) {
    assert.equal(await page.evaluate(async (owner,body)=>(await fetch("/api/preferences",{
      method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({owner,...body}),
    })).status,id,body),body.owner?401:400);
  }
  await click("[data-section=settings]");
  await select("de");
  await page.keyboard.press("Escape");
  await page.reload();
  await wait("main[lang=de],div[lang=de] main");
  await page.setViewport({ width: 320, height: 844 });
  await click("main header button:first-child");
  await click("dialog[open] nav > button:last-child");
  await wait(lang);
  assert.equal(await page.$eval(lang, (el) => el.value), "de");
  await click("dialog[open] nav button:first-child");
  await wait(nameInput);
  assert.equal(await page.$eval(nameInput, el => el.value), "QA 李明");
  assert.equal(await page.$eval("[name=readingSize]", el => el.value), "20");
  await click("[data-section=privacy]");
  assert.equal(await page.$eval("[name=shareDays]", el => el.value), "30");
  console.log("PASS profile, reading size, share duration, persistence and owner checks");
  await page.keyboard.press("Escape");
  await click("main div button:nth-child(2)");
  await wait("dialog[open]");
  const input = await page.$("input[type=file]");
  await input.evaluate((el) => el.dispatchEvent(new Event("cancel")));
  assert.equal(rows().length, 0);
  let fail = true;
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    if (fail && req.method() === "POST" && req.url().endsWith("/api/meetings")) {
      fail = false;
      return req.abort();
    }
    return req.continue();
  });
  await input.uploadFile(process.cwd() + "/public/workspace/sample-1.mp3");
  await wait("dialog[open] [role=alert]");
  await click("dialog[open] header button:first-of-type");
  await select("en");
  await page.select(appearance, "light");
  await page.keyboard.press("Escape");
  await until(() => document.body.innerText.includes("Retry"));
  assert((await body()).includes("sample-1.mp3"));
  await click("dialog[open] > button:last-child");
  await wait("#processing-heading");
  assert.equal(rows().length, 1);
  const meeting = rows()[0];
  assert.equal(meeting.asrOutputLang, "auto");
  assert(page.url().endsWith(meeting.id));
  db.prepare("UPDATE Meeting SET status='ERROR' WHERE id=?").run(meeting.id);
  await page.goto(base);
  await wait("main section");
  await click('main a[href="/meetings/' + meeting.id + '"]');
  await wait("#failed-results");
  await click("section[aria-labelledby=failed-results] button");
  await wait("#processing-heading");
  assert.equal(rows().length, 1);
  await click('main nav a[title][href="/"]');
  await wait('main a[href="/meetings/' + meeting.id + '"]');
  await page.reload();
  await click('main a[href="/meetings/' + meeting.id + '"]');
  await wait("#processing-heading");
  db.prepare("UPDATE Meeting SET status='DONE' WHERE id=?").run(meeting.id);
  await page.goto(base);
  await wait('main a[href="/meetings/' + meeting.id + '"]');
  assert(!(await page.$("main section")));
  // Replay concurrent requests, including a retry after the worker reports an error.
  const form = new FormData();
  for (const [key, value] of Object.entries({
    title: "race",
    owner: id,
    uploadId: crypto.randomUUID(),
    meetingAt: new Date().toISOString(),
    asrOutputLang: "auto",
  }))
    form.set(key, value);
  form.set("file", new Blob([readFileSync("public/workspace/sample-0.mp3")]), "race.mp3");
  const post = async () => {
    const response = await fetch(base + "/api/meetings", {
      method: "POST",
      headers: { Cookie: "next-auth.session-token=" + id },
      body: form,
    });
    assert.equal(response.status, 200);
    return (await response.json()).id;
  };
  const ids = await Promise.all([post(), post(), post()]);
  assert(ids[0] && ids.every((v) => v === ids[0]));
  db.prepare("UPDATE Meeting SET status='ERROR' WHERE id=?").run(ids[0]);
  assert.equal(await post(), ids[0]);
  assert.equal(rows().length, 2);
  assert.equal((await fetch(base + "/api/meetings/" + ids[0])).status, 404);
  assert.deepEqual(errors, []);
  console.log("Workspace upload and retry passed");
} catch (e) {
  console.error(page.url(), await body(), e);
  process.exitCode = 1;
} finally {
  await browser.close();
  db.close();
}
