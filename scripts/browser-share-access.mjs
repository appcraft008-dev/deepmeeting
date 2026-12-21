// Run a local Next build on 4192, with both SMTP servers set to smtp://127.0.0.1:25292 and public shares enabled.
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { readFileSync, mkdirSync, copyFileSync } from "node:fs";
import Database from "better-sqlite3";
import puppeteer from "puppeteer-core";

assert.match(process.env.DATABASE_URL,/^file:\/private\/tmp\/dmv2-share-[\w-]+\.db$/);
const base = "http://127.0.0.1:4192";
const db = new Database(process.env.DATABASE_URL.slice(5),{fileMustExist:true});
const owner = crypto.randomUUID(), id = crypto.randomUUID();
const title = "Restricted "+id, email = crypto.randomUUID()+"@example.invalid";
const objectKey = id+".mp3";
mkdirSync("data/uploads",{recursive:true});
copyFileSync("public/workspace/sample-0.mp3","data/uploads/"+objectKey);
db.prepare("INSERT INTO User (id,email,emailVerified) VALUES (?,?,?)").run(owner,owner+"@example.invalid",Date.now());
db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(owner,owner,owner,Date.now()+3600000);
db.prepare(`INSERT INTO Meeting (id,updatedAt,title,meetingAt,attendees,audioObjectKey,audioFilename,userId,status,payStatus)
 VALUES (?,?,?,?,'[]',?,'private-name.mp3',?,'DONE','FREE')`).run(id,Date.now(),title,Date.now(),objectKey,owner);
db.prepare("INSERT INTO Minutes (id,meetingId,outputLang,minutesText) VALUES (?,?,'zh',?)").run(id,id,"王丽 {{t:2}}");
db.prepare("INSERT INTO Transcript(id,meetingId,provider,rawJson) VALUES (?,?,'test',?)")
  .run(id,id,JSON.stringify({segments:[{speakerRaw:"A",text:"Transcript only",startSec:0,endSec:5}]}));
const mail = [];
const smtp = createServer(socket=>{
  socket.write("220 localhost SMTP\r\n");
  let lines;
  createInterface({input:socket}).on("line",line=>{
    if (lines) {
      if (line!==".") return lines.push(line);
      mail.push(lines.join("\n").replace(/=\n/g,""));
      lines=null;
    } else if (line==="DATA") {
      lines=[];
      return socket.write("354 go\r\n");
    } else if (line==="QUIT") return socket.end("221 bye\r\n");
    socket.write("250 OK\r\n");
  });
});
await new Promise(resolve=>smtp.listen(25292,"127.0.0.1",resolve));
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN});
const page = await browser.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror",e=>errors.push(e.message));
const wait = text=>page.waitForFunction(t=>document.body.innerText.includes(t),{polling:"mutation"},text);
const press = name=>page.locator("::-p-aria("+name+")").click();
const manage = (method,body)=>fetch(base+"/api/meetings/"+id+"/shares",{method,
  headers:{Cookie:"next-auth.session-token="+owner,"Content-Type":"application/json"},body:JSON.stringify(body)});
const post = (url,body)=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const payload = {kind:"minutes",recipient:email,title,content:"王丽"};
function latestBody() {
  const message = mail.at(-1);
  const raw = message.split("\n\n").slice(1).join("\n");
  return /Content-Transfer-Encoding: base64/i.test(message) ? Buffer.from(raw,"base64").toString() :
    Buffer.from(raw.replace(/=([A-F0-9]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16))),"latin1").toString();
}
const getCode = ()=>latestBody().match(/^\d{6}$/m)[0];
try {
  const invite = await (await manage("POST",payload)).json();
  const url = base+"/api/share/"+invite.id;
  const visit = base+"/share/"+invite.id;
  await browser.setCookie({name:"ui.lang",value:"en",url:base});
  await page.goto(visit);
  await wait("Verify your invitation");
  assert.ok(!(await page.evaluate(()=>document.body.innerText)).includes(title));
  await page.type("input[type=email]","wrong@example.invalid");
  await press("Send code");
  await wait("does not have access");
  assert.equal(mail.length,0);
  await page.locator("input[type=email]").fill(email);
  await press("Send code");
  await wait("Code sent");
  const challenge = ()=>db.prepare("SELECT challenge FROM EmailLoginCode ORDER BY sentAt DESC LIMIT 1").get().challenge;
  const old = {email,code:getCode(),challenge:challenge(),action:"verify"};
  assert.equal((await post(url,{email,action:"send"})).status,429);
  db.prepare("UPDATE EmailLoginCode SET sentAt=?,expiresAt=? WHERE challenge=?").run(new Date(Date.now()-90000).toISOString(),new Date(Date.now()-5000).toISOString(),old.challenge);
  assert.equal((await post(url,old)).status,400);
  await Promise.all([page.waitForResponse(r=>r.url()===url && r.request().method()==="POST" && r.ok()), press("Resend code")]);
  assert.equal(mail.length,2);
  assert.equal((await post(url,old)).status,400);
  const current = {...old,code:getCode(),challenge:challenge()};
  await page.type("input[autocomplete=one-time-code]",current.code);
  await press("Verify and read");
  await wait("王丽");
  assert.equal(page.url(),visit);
  assert.equal((await post(url,current)).status,400);
  assert.equal(db.prepare("SELECT count(*) n FROM User WHERE email=?").get(email).n,0);
  const read = suffix=>page.evaluate(async u=>(await fetch(u)).status,url+suffix);
  assert.equal(await read("?resource=audio"),403);
  assert.equal(await read("?resource=download"),403);
  const second = await (await manage("POST",payload)).json();
  assert.equal(await page.evaluate(async u=>(await fetch(u)).status,base+"/api/share/"+second.id),401);
  assert.equal(await page.evaluate(async u=>(await fetch(u)).status,base+"/api/meetings/"+id+"/audio"),404);
  console.log("PASS email mismatch, cooldown, expiry, resend, one-use code, scoped cookie and no signup");
  db.prepare("UPDATE Minutes SET minutesText='陈珂' WHERE meetingId=?").run(id);
  const update = {...payload,content:"陈珂",id:invite.id,revision:1,notify:true};
  assert.equal((await manage("PATCH",{...update,revision:2})).status,409);
  assert.equal(mail.length,2);
  assert.equal((await (await manage("PATCH",update)).json()).notified,true);
  assert.equal((await manage("PATCH",update)).status,409);
  assert.equal(mail.length,3);
  assert.ok(mail.at(-1).includes(email) && mail.at(-1).includes(invite.id));
  const open = await manage("POST",{...payload,content:"陈珂",publicRead:true,audio:true,download:true,transcript:"A · Transcript only"});
  assert.equal(open.status,201);
  const share = (await open.json()).id;
  const resource = base+"/api/share/"+share;
  if (process.argv.includes("--check-disabled")) {
    const off = "http://127.0.0.1:4193";
    const address = off+"/api/meetings/"+id+"/shares";
    const headers = {Cookie:"next-auth.session-token="+owner,"Content-Type":"application/json"};
    assert.equal((await fetch(address,{headers})).headers.get("X-Public-Shares"),"false");
    assert.equal((await fetch(address,{headers,method:"POST",body:JSON.stringify({...payload,publicRead:true,content:"陈珂"})})).status,409);
    for (const suffix of ["","?resource=audio","?resource=download"]) {
      assert.equal((await fetch(off+"/api/share/"+share+suffix)).status,410);
    }
    console.log("PASS public switch blocks publishing, snapshot, playback and download");
  }
  await page.goto(base+"/share/"+share);
  await wait("Transcript only");
  await wait("Get started for free");
  assert.ok(await page.$("audio"));
  const audio = resource+"?resource=audio";
  const download = resource+"?resource=download";
  const range = await fetch(audio,{headers:{Range:"bytes=0-63"}});
  assert.equal(range.status,206);
  assert.equal((await range.arrayBuffer()).byteLength,64);
  assert.ok(!range.headers.get("content-disposition").includes("private-name"));
  assert.ok((await (await fetch(download)).text()).includes("Transcript only"));
  db.prepare("UPDATE Meeting SET createdAt=? WHERE id=?").run(new Date(Date.now()-8*86400000).toISOString(),id);
  assert.equal((await fetch(audio)).status,410);
  await page.reload();
  await wait("Audio expired");
  await wait("陈珂");
  db.prepare("UPDATE Meeting SET createdAt=? WHERE id=?").run(new Date().toISOString(),id);
  const restrict = (revision,body)=>manage("PUT",{revision,id:share,...body});
  assert.equal((await restrict(1,{remove:"download"})).status,204);
  assert.equal((await fetch(download)).status,403);
  assert.equal((await fetch(audio+"&download=1")).status,403);
  assert.equal((await restrict(2,{remove:"transcript"})).status,204);
  assert.equal((await (await fetch(resource)).json()).transcript,undefined);
  assert.equal((await restrict(3,{recipient:email})).status,204);
  assert.equal((await fetch(audio)).status,401);
  assert.equal((await fetch(resource)).status,401);
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await wait("Verify your invitation");
  assert.ok(!(await page.evaluate(()=>document.body.innerText)).includes(title));
  await manage("DELETE",{id:share});
  assert.equal((await fetch(audio)).status,410);
  assert.equal((await post(resource,{email,action:"send"})).status,410);
  assert.equal(mail.length,3);
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  const ownerPage = await browser.newPage();
  await ownerPage.goto(base+"/meetings/"+id);
  await ownerPage.locator("::-p-aria(Share)").click();
  await ownerPage.locator("::-p-aria(Anyone with the link)").click();
  await ownerPage.locator("::-p-aria(Preview · 7 days)").click();
  assert.equal(await ownerPage.$("dialog[open] input[type=checkbox]"),null);
  await ownerPage.locator("::-p-aria(Create link)").click();
  await ownerPage.waitForFunction(()=>document.body.innerText.includes("Link ready."));
  const publicId = db.prepare("SELECT id FROM MeetingShare WHERE meetingId=? AND publicRead=1 AND revokedAt IS NULL").get(id).id;
  await page.goto(base+"/share/"+publicId);
  await wait("陈珂");
  assert.ok(!(await page.evaluate(()=>document.body.innerText)).includes("Get started for free"));
  ownerPage.once("dialog", dialog=>dialog.accept());
  await ownerPage.evaluate(()=>[...document.querySelectorAll("dialog[open] section")].find(s=>s.innerText.includes("Anyone with the link"))
    .querySelector("button:last-child").click());
  await page.waitForFunction(()=>document.body.innerText.includes("revoked"),{timeout:4500,polling:"mutation"});
  assert.ok(!(await page.evaluate(()=>document.body.innerText)).includes(title));
  console.log("PASS public owner dialog and cross-tab revocation without focus or reload");
  assert.deepEqual(errors,[]);
  console.log("PASS notification after commit only, public reading, audio range/expiry, permission reduction and revocation");
  const translations = JSON.parse(readFileSync("src/app/share/shareCopy.json","utf8"));
  for (const [locale,t] of Object.entries(translations)) {
    const context = await browser.createBrowserContext();
    const guest = await context.newPage();
    guest.setDefaultTimeout(6000);
    await context.setCookie({name:"ui.lang",value:locale,url:base});
    await browser.setCookie({name:"ui.lang",value:locale,url:base});
    await ownerPage.goto(base+"/meetings/"+id);
    await ownerPage.locator("article header button.dm-primary").click();
    await ownerPage.waitForSelector("dialog[open] input[type=email]");
    assert.equal(await ownerPage.$eval("#share-title",h=>h.innerText),t.ownerTitle);
    const recipient = crypto.randomUUID()+"@example.invalid";
    await ownerPage.type("dialog[open] input[type=email]",recipient);
    await ownerPage.locator("dialog[open] button[type=submit]").click();
    await ownerPage.waitForFunction(label=>document.querySelector("#share-title")?.innerText===label,{},t.preview);
    const created = ownerPage.waitForResponse(r=>r.url().endsWith("/shares") && r.status()===201);
    await ownerPage.locator("dialog[open] button.dm-primary").click();
    const link = await (await created).json();
    await guest.goto(base+"/share/"+link.id);
    await guest.waitForSelector("form input[type=email]");
    assert.equal(await guest.$eval("form h1",h=>h.innerText),t.invite);
    assert.ok(!(await guest.evaluate(()=>document.body.innerText)).includes(title));
    await guest.type("form input[type=email]",recipient);
    await guest.click("form button.dm-primary");
    const field = "form input[autocomplete=one-time-code]";
    await guest.waitForSelector(field);
    const body = latestBody();
    assert.ok(body.includes(t.warning) && body.includes(t.mailCode) && body.includes(t.valid),locale);
    assert.ok(!body.includes(title));
    await guest.type(field,getCode());
    for (const width of [320,390,768,1440]) {
      await guest.setViewport({width,height:900});
      await ownerPage.setViewport({width,height:900});
      for (const mode of [true,false]) {
        for (const tab of [guest,ownerPage]) assert.ok(await tab.evaluate(dark=>{
          document.documentElement.classList.toggle("dark",dark);
          const box = document.querySelector("dialog[open]") || document.documentElement;
          return box.scrollWidth<=box.clientWidth+1;
        },mode),locale+width);
      }
    }
    const next = locale==="en"?"zh-CN":"en";
    await guest.select("footer select",next);
    await guest.waitForFunction(msg=>document.querySelector("form [role=status]")?.innerText===msg,{},translations[next].sent);
    assert.equal(await guest.$eval(field,el=>el.value),getCode());
    assert.equal(await guest.$eval("form input[type=email]",el=>el.value),recipient);
    await guest.select("footer select",locale);
    await guest.click("form button.dm-primary");
    await guest.waitForFunction(label=>document.body.innerText.includes(label),{},t.readonly);
    assert.ok((await guest.evaluate(()=>document.body.innerText)).includes(title));
    assert.equal(await guest.$("audio, a[download]"),null);
    assert.equal((await manage("DELETE",{id:link.id})).status,204);
    await guest.reload();
    await guest.waitForFunction(label=>document.querySelector("[role=alert]")?.innerText===label,{},t.revoked);
    assert.ok(!(await guest.evaluate(()=>document.body.innerText)).includes(title));
    await context.close();
  }
  console.log("PASS 13 restricted shares, 104 owner and guest layouts each, localized mail, language switches, reading and revocation");
  const login = JSON.parse(readFileSync("src/app/signin/signinCopy.json","utf8"));
  for (const [locale,copy] of Object.entries(login)) {
    const context = await browser.createBrowserContext();
    const form = await context.newPage();
    await context.setCookie({name:"ui.lang",value:locale,url:base});
    await form.goto(base+"/signin?callbackUrl=%2Fmy-meetings");
    await form.waitForSelector("form input[type=email]");
    assert.equal(await form.$eval("form button[type=submit]",e=>e.innerText),copy.send);
    for (const width of [320,390,768,1440]) {
      await form.setViewport({width,height:900});
      assert.ok(await form.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),locale);
    }
    await form.type("input[type=email]",crypto.randomUUID()+"@example.invalid");
    await form.click("form button[type=submit]");
    await form.waitForSelector('input[autocomplete="one-time-code"]',{timeout:5000});
    const body = latestBody();
    assert.ok(body.includes(copy.valid) && body.includes(copy.ignore),locale);
    const code = body.match(/^\d{6}$/m)?.[0];
    assert.ok(code);
    await form.type('input[autocomplete="one-time-code"]',code);
    await form.click("form button[type=submit]");
    await form.waitForFunction(()=>location.pathname==="/my-meetings",{timeout:5000});
    await context.close();
  }
  console.log("PASS 13 localized login screens, 52 layouts, SMTP messages, code redemption and return to library");
} catch (error) {
  console.error(page.url(),await page.evaluate(()=>document.body.innerText.slice(0,350)),errors);
  throw error;
} finally { await browser.close(); smtp.close(); db.close(); }
