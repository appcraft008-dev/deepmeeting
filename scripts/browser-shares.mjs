// Local production build with a disposable migrated SQLite database, no delivery worker.
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const base = "http://127.0.0.1:4192";
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dmv2-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), {fileMustExist:true});
function account() {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO User (id,email,emailVerified) VALUES (?,?,?)").run(id,id+"@example.invalid",Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id,id,id,Date.now()+3600000);
  return id;
}
const owner = account(), invited = account(), wrong = account(), id = crypto.randomUUID();
const title = "Confidential "+id;
const email = invited+"@example.invalid";
const path = base + "/api/meetings/" + id;
db.prepare(`INSERT INTO Meeting (id,updatedAt,title,meetingAt,attendees,audioObjectKey,audioFilename,userId,status,payStatus)
 VALUES (?,?,?,?,'[]','missing','secret.mp3',?,'DONE','FREE')`).run(id,Date.now(),title,Date.now(),owner);
db.prepare("INSERT INTO Minutes (id,meetingId,outputLang,minutesText,briefText) VALUES (?,?,'zh',?,?)")
  .run(id,id,"## 负责人\n王丽{{t:2}}\n## 计划\n周五","Sensitive summary {{t:2}}");
db.prepare("INSERT INTO PrivateNote (meetingId,userId,content) VALUES (?,?,?)").run(id,owner,"Private secret");
const api = (address, user, method="GET", body) => fetch(address,{
  method, headers: user ? {Cookie:"next-auth.session-token="+user,"Content-Type":"application/json"} : {},
  body:JSON.stringify(body),
});
const browser = await puppeteer.launch({ executablePath:process.env.CHROME_BIN,headless:true });
const page = await browser.newPage();
const context = await browser.createBrowserContext();
const reader = await context.newPage();
const wait = selector => page.waitForSelector(selector,{visible:true,timeout:6000});
async function press(label) {
  const el = await page.waitForFunction(text => [...document.querySelectorAll("button")].find(b =>
    b.innerText.trim() === text && !b.disabled && b.offsetWidth),{timeout:5000},label);
  await el.click();
}
const errors = [];
for (const tab of [reader,page]) {
  await tab.setExtraHTTPHeaders({ "Accept-Language": "en" });
  tab.on("pageerror", e => errors.push(e.message));
}
const cookie = value => ({name:"next-auth.session-token",value,url:base});
const links = path+"/shares";
try {
  for (const [user,fields] of [[owner,{readingSize:20}],[owner,{shareDays:1}],[invited,{readingSize:18}]]) {
    assert.equal((await api(base+"/api/preferences",user,"PUT",{owner:user,...fields})).status,204);
  }
  await browser.setCookie(cookie(owner));
  await context.setCookie(cookie(invited));
  await browser.defaultBrowserContext().overridePermissions(base,["clipboard-read","clipboard-sanitized-write","clipboard-write"]);
  await page.goto(base+"/meetings/"+id);
  await wait("#brief-heading");
  await press("Share");
  const input = "dialog[open] input[type=email]";
  await wait(input);
  assert.equal(await page.$eval("dialog[open] select",el => el.value),"brief");
  await wait('article[data-reading-size="20"]');
  const duration = "dialog[open] select[name=shareDays]";
  assert.equal(await page.$eval(duration,el=>el.value),"1");
  await page.select(duration,"7");
  await page.type(input,email);
  await press("Preview · 7 days");
  assert.ok(!(await page.$eval("dialog[open]",el=>el.innerText)).includes("王丽"));
  await press("Back");
  assert.equal(await page.$eval(input,el=>el.value),email);
  await page.select("dialog[open] select","minutes");
  await press("Preview · 7 days");
  for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
    await page.setViewport({width,height:900});
    assert.ok(await page.$eval("dialog[open]",(d,mode) => {
      document.documentElement.classList.toggle("dark",mode);
      return d.scrollWidth <= d.clientWidth+1;
    },dark));
  }
  await press("Create link");
  await press("Copy link");
  await page.waitForFunction(()=>document.body.innerText.includes("Link copied."));
  const address = await page.evaluate(()=>navigator.clipboard.readText());
  assert.ok(address.startsWith(base+"/share/"));
  const [link] = await (await api(links,owner)).json();
  assert.ok(Math.abs(Date.parse(link.expiresAt)-Date.now()-604800000)<60000);
  assert.ok(address.endsWith(link.id));
  const read = base+"/api/share/"+link.id;
  const snapshot = async () => (await api(read,invited)).json();
  const first = await snapshot();
  assert.deepEqual(Object.keys(first).sort(),["content","expiresAt","kind","title"]);
  assert.equal(first.content,"## 负责人\n王丽\n## 计划\n周五");
  for (const [user,status] of [[wrong,403],[undefined,401]]) {
    const response = await api(read,user);
    assert.equal(response.status,status);
    assert.equal(await response.text(),"");
  }
  db.prepare("UPDATE User SET emailVerified=NULL WHERE id=?").run(invited);
  assert.equal((await api(read,invited)).status,403);
  db.prepare("UPDATE User SET emailVerified=? WHERE id=?").run(Date.now(),invited);
  for (const suffix of ["","/shares","/notes","/audio","/minutes.docx","/transcript.docx"]) {
    assert.equal((await api(path+suffix,invited)).status,404,suffix);
  }
  await reader.goto(address);
  await reader.waitForFunction(()=>document.body.innerText.includes("王丽"));
  await reader.waitForSelector('article[data-reading-size="18"]');
  assert.equal(await reader.$eval("article section p",el=>getComputedStyle(el).fontSize),"18px");
  await reader.click("article details:last-of-type summary");
  await reader.click("article nav button:last-child");
  assert.ok(await reader.$eval("article details:last-of-type",el=>el.open && el.querySelector("summary")===document.activeElement));
  assert.equal(await reader.$("audio, a[download], a[href*='/meetings/']"),null);
  for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
    await reader.setViewport({width,height:900});
    assert.ok(await reader.evaluate(mode => {
      document.documentElement.classList.toggle("dark",mode);
      return document.documentElement.scrollWidth <= innerWidth+1;
    },dark));
  }
  db.prepare("UPDATE PrivateNote SET content='Changed private note' WHERE meetingId=?").run(id);
  assert.equal((await (await api(links,owner)).json())[0].changed,false);
  const payload = {recipient:email,kind:"minutes",title,content:"## 负责人\n陈珂"};
  assert.equal((await api(links,owner,"POST",payload)).status,409);
  assert.equal((await api(links,wrong,"POST",payload)).status,404);
  assert.equal((await api(path+"/minutes",owner,"PATCH",{revision:0,content:payload.content})).status,200);
  assert.deepEqual(await snapshot(),first);
  await page.reload();
  await wait("#brief-heading");
  await press("Share");
  await press("Review update");
  assert.equal(await page.$eval("dialog[open] input[type=checkbox]",el=>el.checked),false);
  const review = await page.$eval("dialog[open]",d=>d.innerText);
  assert.ok(review.includes("王丽") && review.includes("陈珂"));
  await press("Confirm update");
  await page.waitForFunction(()=>document.body.innerText.includes("Updated the same link."));
  assert.deepEqual(await snapshot(),{...first,content:payload.content});
  const update = {...payload,revision:1,id:link.id};
  assert.equal((await api(links,owner,"PATCH",update)).status,409);
  page.once("dialog", dialog => dialog.accept());
  await press("Revoke");
  await page.waitForFunction(()=>document.body.innerText.includes("Link revoked."));
  for (const user of [invited,wrong,undefined]) assert.equal((await api(read,user)).status,410);
  assert.equal((await api(links,owner,"PATCH",{...update,revision:2})).status,409);
  await reader.evaluate(() => window.dispatchEvent(new Event("focus")));
  await reader.waitForFunction(()=>document.body.innerText.includes("unavailable"));
  assert.ok(!(await reader.evaluate(()=>document.body.innerText)).includes(title));
  assert.equal((await api(links,owner,"POST",{...payload,days:2})).status,400);
  const expired = await (await api(links,owner,"POST",{...payload,days:30})).json();
  const created = (await (await api(links,owner)).json()).find(item=>item.id===expired.id);
  assert.ok(Math.abs(Date.parse(created.expiresAt)-Date.now()-30*86400000)<60000);
  console.log("PASS personal reading sizes, default and overridden share duration, unchanged update expiry");
  db.prepare("UPDATE MeetingShare SET expiresAt=? WHERE id=?").run(Date.now()-10000,expired.id);
  assert.equal((await api(base+"/api/share/"+expired.id,invited)).status,410);
  assert.equal((await api(links,owner,"PATCH",{...update,id:expired.id})).status,409);
  assert.equal(db.prepare("SELECT resultEmail FROM Meeting WHERE id=?").get(id).resultEmail,null);
  assert.deepEqual(errors,[]);
  console.log("PASS owner preview, 16 layouts, isolated invite, snapshot, explicit update, stale versions, revoke, expiry");
} finally {
  await browser.close();
  db.close();
}
