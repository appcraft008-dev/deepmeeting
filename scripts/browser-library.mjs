import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const base = "http://127.0.0.1:4192";
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dmv2-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), {fileMustExist:true});
const owner = crypto.randomUUID(), other = crypto.randomUUID();
for (const id of [owner,other]) {
  db.prepare("INSERT INTO User (id,email,emailVerified) VALUES (?,?,?)").run(id,id+"@example.invalid",Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id,id,id,Date.now()+3600000);
}
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN,
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
const page = await browser.newPage();
page.setDefaultTimeout(7000);
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const wait = selector => page.waitForSelector(selector,{visible:true});
const press = label => page.locator("::-p-aria("+label+")").click();
const layout = async () => {
  for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
    await page.setViewport({width,height:900});
    assert.ok(await page.evaluate(mode => {
      document.documentElement.classList.toggle("dark",mode);
      return document.documentElement.scrollWidth <= innerWidth+1;
    },dark),"Overflow "+width);
  }
};
const first = crypto.randomUUID(), second = crypto.randomUUID(), token = crypto.randomUUID();
const endpoint = base+"/api/meetings/"+first;
const headers = {Cookie:"next-auth.session-token="+other};
try {
  await browser.setCookie({name:"ui.lang",value:"en",url:base});
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  await page.goto(base+"/my-meetings");
  await wait("main section h2");
  assert.equal(await page.$("input[type=search]"),null);
  await layout();
  await press("Start recording");
  await wait("dialog[open] time");
  page.once("dialog", dialog => dialog.accept());
  await press("Discard recording");
  await page.waitForSelector("dialog[open]",{hidden:true});
  await page.click('main a[href="/#upload"]');
  await page.waitForSelector("dialog[open] input[type=file]");
  const insert = db.prepare(`INSERT INTO Meeting (id,createdAt,updatedAt,title,meetingAt,attendees,audioObjectKey,audioFilename,userId,resultEmail,status,payStatus,durationMinutes)
 VALUES (?,?,?,?,?,'[]','missing','audio.mp3',?, ?,?,'FREE',?)`);
  const now = Date.now();
  insert.run(first,now,now,"Sprint",now,owner,other+"@example.invalid","DONE",50);
  insert.run(second,now+1,now,"Roadmap "+"long".repeat(40),now,owner,null,"SPEAKER_REVIEW",8);
  db.prepare(`INSERT INTO MeetingShare (id,meetingId,ownerId,recipient,kind,title,content,expiresAt)
   VALUES (?,?,?,?,'minutes','Sprint','Body',?)`).run(token,first,owner,other+"@example.invalid",now+86400000);
  await page.goto(base+"/my-meetings");
  const search = 'input[type=search]';
  await wait(search);
  await press("Filter");
  await wait("input[type=date]");
  await layout();
  await page.type(search,"sPrInT");
  await page.select("main label select","review");
  await page.waitForFunction(()=>document.body.innerText.includes("No matching results"));
  assert.equal(await page.$eval(search,el=>el.value),"sPrInT");
  await press("Clear all");
  await page.select('select[aria-label="Sort"]',"longest");
  assert.equal(await page.$eval("li strong",el=>el.textContent),"Sprint");
  await press("Grid");
  await layout();
  await page.reload();
  await wait('ul[data-grid="true"]');
  await press("Organize Sprint");
  await page.type("input[name=folder]","Launch");
  await page.type("input[name=tags]","team,team,  legal");
  await press("Save");
  await page.waitForFunction(()=>document.body.innerText.includes("Launch · team, legal"));
  await page.reload();
  await wait(search);
  await page.type(search,"legal");
  assert.equal((await page.$$("li")).length,1);
  await press("Clear all");
  await press("Filter");
  await page.select('select[name=folderFilter]',"Launch");
  assert.equal((await page.$$("li")).length,1);
  await press("Clear all");
  const denied = await fetch(endpoint+"/organization",{headers,method:"PUT",body:JSON.stringify({folder:"other",tags:""})});
  assert.equal(denied.status,404);
  for (const url of [endpoint,base+"/api/meetings?includeArchived=1"]) {
    const response = await fetch(url,{headers});
    assert.equal(response.status,200);
    assert.ok(!(await response.text()).includes("team, legal"));
  }
  console.log("PASS owner folder, tag deduplication, persistence, search, filters and recipient isolation");
  await press("Favorite Sprint");
  await wait('button[aria-label="Favorite Sprint"][aria-pressed=true]');
  await press("Favorites");
  assert.equal((await page.$$("li")).length,1);
  for (const action of ["favorite","archive","restore"]) {
    const response = await fetch(endpoint+"/"+action,{headers,method:action==="favorite"?"PUT":"POST",body:'{"favorite":false}'});
    assert.equal(response.status,404);
  }
  page.once("dialog",dialog=>dialog.accept());
  await press("Move to trash");
  await page.waitForFunction(()=>document.body.innerText.includes("Star a meeting"));
  await press("Trash");
  await press("Restore");
  await page.waitForFunction(()=>document.body.innerText.includes("for recovery"));
  assert.equal((await fetch(base+"/api/share/"+token,{headers})).status,410);
  await press("Favorites");
  await wait('a[href="/meetings/'+first+'"]');
  const locales = JSON.parse(readFileSync("src/app/launchCopy.json","utf8"));
  for (const [locale,labels] of Object.entries(locales)) {
    await browser.setCookie({name:"ui.lang",value:locale,url:base});
    await page.goto(base+"/my-meetings",{waitUntil:"networkidle2"});
    await page.waitForFunction(label=>document.querySelector("input[type=search]")?.placeholder===label,{},labels["library.search"]);
    await press(labels["library.filter"]);
    await press(labels.organize+" Sprint");
    await wait("input[name=tags]");
    await layout();
  }
  const language = "footer select";
  await page.waitForSelector(language+":enabled");
  await page.select(language,"es");
  await page.waitForFunction(()=>document.documentElement.lang==="es" && !document.querySelector("footer select").disabled);
  assert.equal(db.prepare("SELECT uiLanguage FROM User WHERE id=?").get(owner).uiLanguage,"es");
  await page.reload({waitUntil:"networkidle2"});
  assert.equal(await page.$eval(language,s=>s.value),"es");
  console.log("PASS footer language switch, account preference and reload");
  console.log("PASS 104 localized library layouts with filters and organization form");
  assert.deepEqual(errors,[]);
  console.log("PASS empty record/upload, search, filters, reset, grid persistence, 24 layouts, favorites, owner-only trash, restore without link revival");
} finally {
  await browser.close();
  db.close();
}
