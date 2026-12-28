// Use a dedicated migrated SQLite database and a local Next server. No worker required.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync, copyFileSync, mkdtempSync, existsSync, rmSync } from "node:fs";
import puppeteer from "puppeteer-core";
import Database from "better-sqlite3";

const folder = mkdtempSync(join(tmpdir(),"dm-reader-"));
const base = "http://127.0.0.1:4192";
assert.match(process.env.DATABASE_URL, /^file:\/private\/tmp\/dmv2-[\w-]+\.db$/);
const db = new Database(process.env.DATABASE_URL.slice(5), { fileMustExist: true });
function account() {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO User (id,email,emailVerified) VALUES (?,?,?)").run(id, id+"@example.invalid", Date.now());
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(id,id,id,Date.now()+3600000);
  return id;
}
const owner = account(), recipient = account(), id = crypto.randomUUID();
const path = base + "/api/meetings/" + id;
copyFileSync("public/workspace/sample-0.mp3", "data/uploads/" + id + ".mp3");
db.prepare(`INSERT INTO Meeting (id,updatedAt,title,meetingAt,attendees,audioObjectKey,audioFilename,userId,resultEmail,status,payStatus)
 VALUES (?,?,'Reader QA',?,'[]',?,'qa.mp3',?,?,'DONE','FREE')`).run(id,Date.now(),Date.now(),id+".mp3",owner,recipient+"@example.invalid");
const segments = ["Review Alpha with Ada.", "Beta is ready.", "Confirm Alpha."].map((text,i) => ({
  text, speakerRaw: "Speaker " + (i%2+1), startSec: i*2, endSec: i*2+2,
}));
db.prepare("INSERT INTO Transcript (id,meetingId,provider,diarized,rawJson,editedJson) VALUES (?,?,'fixture',1,?,?)")
  .run(id,id,JSON.stringify({segments}),JSON.stringify({segments, speakerNameMap:{"Speaker 1":"Ada"}}));
db.prepare("INSERT INTO Minutes (id,meetingId,outputLang,minutesText,briefText,minutesJson) VALUES (?,?,'en',?,?,?)")
  .run(id,id,"## 一、会议基本信息\n产品会议\n## 二、会议背景\n目标\n## 三、关键议题\n进度\n## 四、关键决策\nApproved. {{t:2}}\n## 五、行动事项和责任人\n| 行动 | 负责人 |\n| --- | --- |\n| 上线 | 王丽 |\n","Summary {{t:2}}",JSON.stringify({meta:{previousText:"Earlier version"}}));
const api = (suffix, body, who = owner) => fetch(path+suffix, {
  method: body ? "PATCH" : "GET", headers: { Cookie: "next-auth.session-token="+who, "Content-Type":"application/json" },
  body: JSON.stringify(body),
});
async function word(suffix) {
  const response = await api(suffix);
  assert.equal(response.status, 200);
  return execFileSync("python3", ["-c", "import io,sys,zipfile;print(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read('word/document.xml').decode())"],
    { input: Buffer.from(await response.arrayBuffer()), encoding:"utf8" });
}
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN, headless: true });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const wait = selector => page.waitForSelector(selector, { visible:true, timeout:8000 });
const click = async selector => { await wait(selector); await page.click(selector); };
const saved = suffix => page.waitForResponse(r => r.url() === path+suffix && r.request().method() === "PATCH" && r.ok(), { timeout:8000 });
const tab = n => click('[role=group] > button[aria-pressed]:nth-child('+n+')');
try {
  const session = await page.createCDPSession();
  await session.send("Page.setDownloadBehavior",{behavior:"allow",downloadPath:folder});
  await browser.setCookie({name:"ui.lang",value:"en",url:base});
  await browser.setCookie({ name:"next-auth.session-token",value:owner,url:base });
  await page.goto(base+"/meetings/"+id);
  await wait("#brief-heading");
  await tab(2);
  await click('header a[download][href$="/minutes.docx"]');
  const doc = join(folder,"Reader QA.minutes.docx");
  for (let i=0; i<80 && !existsSync(doc); i++) await delay(100);
  assert.ok(existsSync(doc));
  const xml = execFileSync("unzip",["-p",doc,"word/document.xml"],{encoding:"utf8"});
  assert.equal((xml.match(/w:val="Heading2"/g)||[]).length,5);
  assert.match(xml,/王丽/);
  assert.match(execFileSync("unzip",["-p",doc,"word/styles.xml"],{encoding:"utf8"}),/Microsoft YaHei/);
  if (process.platform === "darwin") {
    const text = execFileSync("textutil",["-convert","txt","-stdout",doc],{encoding:"utf8"});
    assert.match(text,/会议基本信息/);
    assert.match(text,/王丽/);
  }
  await click('button[aria-label="Choose export content"]');
  await wait('a[href$="transcript.docx"]');
  await page.locator("::-p-aria(CSV)").click();
  const csv = join(folder,"Reader QA.minutes.csv");
  for (let i=0; i<60 && !existsSync(csv); i++) await delay(100);
  assert.match(readFileSync(csv,"utf8"),/王丽/);
  await page.reload();
  await wait("#brief-heading");
  await tab(2);
  await page.waitForFunction(()=>document.querySelector("article header").innerText.includes("CSV"));
  console.log("PASS action CSV download and remembered format");
  const formal = await word("/minutes.docx?paper=Letter&pages=1&stamps=0&margin=25");
  assert.match(formal,/12240/);
  assert.match(formal,/footerReference/);
  assert.ok(!formal.includes("[0:02]") && formal.includes("王丽"));
  assert.ok((await word("/minutes.docx")).includes("[0:02]"));
  await click('button[aria-label="Choose export content"]');
  await page.locator("::-p-aria(Advanced export)").click();
  await wait("dialog[open] select[name=paper]");
  await page.select("dialog[open] select[name=paper]","Letter");
  for (const width of [320,390,768,1440]) {
    await page.setViewport({width,height:900});
    assert.ok(await page.$eval("dialog[open]",d=>d.scrollWidth<=d.clientWidth+1), "Export overflow "+width);
  }
  await click("dialog[open] button.dm-link");
  await page.type("dialog[open] textarea","ExportCopyOnly ");
  const pdfReady = page.waitForResponse(r=>r.url().includes("/minutes.pdf?") && new URL(r.url()).searchParams.get("paper")==="Letter");
  await page.locator("::-p-aria(Preview · PDF)").click();
  const pdf = await pdfReady;
  assert.equal(pdf.status(),200);
  assert.equal((await pdf.buffer()).subarray(0,5).toString(),"%PDF-");
  await wait("dialog[open] iframe");
  assert.ok(pdf.request().postData().includes("ExportCopyOnly"));
  const editedWord = page.waitForResponse(r=>r.url().includes("/minutes.docx?") && r.request().method()==="POST");
  await page.locator("::-p-aria(↓ Word)").click();
  const copy = await editedWord;
  assert.equal(copy.status(),200);
  const copyText = execFileSync("python3", ["-c", "import io,sys,zipfile;print(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read('word/document.xml').decode())"],
    {input:await copy.buffer(),encoding:"utf8"});
  assert.match(copyText,/ExportCopyOnly/);
  assert.ok(!(await word("/minutes.docx")).includes("ExportCopyOnly"));
  assert.ok(!(await (await api("")).text()).includes("ExportCopyOnly"));
  await page.keyboard.press("Escape");
  console.log("PASS custom Word, original unchanged, four widths and actual PDF preview");
  const summary = await word("/minutes.docx?content=summary");
  assert.ok(summary.includes("Summary") && !summary.includes("王丽"));
  console.log("PASS direct Word download, five chapters, Chinese font, table and isolated summary");
  await click("#meeting-minutes details summary");
  assert.equal(await page.$eval("#meeting-minutes details", el => el.open),false);
  await page.setViewport({width:1440,height:940});
  await click("article aside nav button");
  assert.ok(await page.$eval("#meeting-minutes details", el => el.open && document.activeElement === el.querySelector("summary")));
  await click("article header details summary");
  await click("article header details button");
  await page.type("article header input[name=location]", "Room 42");
  await Promise.all([saved("/details"),click("article header details button[type=submit]")]);
  await page.waitForFunction(()=>document.querySelector("article header details dl")?.textContent.includes("Room 42"));
  await click("article header details summary");
  await page.select('article > div > select[aria-label="Rate"]',"1.5");
  assert.equal(await page.$eval("article audio[controls]", el => el.playbackRate),1.5);
  console.log("PASS chapter focus, meeting details save and playback speed");
  await click("#meeting-minutes button.dm-button");
  const editor = 'textarea[aria-label="Minutes text"]';
  await wait(editor);
  await page.focus(editor);
  await page.$eval(editor, el => el.setSelectionRange(el.value.length, el.value.length));
  await Promise.all([saved("/minutes"), page.keyboard.type(" Revised")]);
  await page.reload();
  await wait("#brief-heading");
  await tab(2);
  await wait("#meeting-minutes");
  assert.match(await page.$eval("#meeting-minutes", el => el.innerText),/Revised/);
  const old = {revision:0,content:"Overwrite"};
  assert.equal((await api("/minutes",old)).status,409);
  assert.equal((await api("/minutes",old,recipient)).status,404);
  assert.match(await word("/minutes.docx"),/Revised/);
  console.log("PASS minutes autosave, reload, stale and recipient edits rejected, Word export");
  await click("#meeting-minutes button.dm-button");
  await wait(editor);
  await page.evaluate(() => document.querySelector("textarea[aria-label='Minutes text']").parentElement.querySelector("details").open = true);
  page.once("dialog", dialog => dialog.accept());
  await Promise.all([saved("/minutes"),click("details[open] button.dm-button")]);
  assert.equal((await (await api("")).json()).meeting.minutes.minutesText,"Earlier version");
  assert.ok(!(await (await api("",undefined,recipient)).json()).meeting.minutes.minutesJson.meta.previousText);
  await page.reload();
  await wait("#brief-heading");
  await tab(3);
  await click("#meeting-transcript h3 button");
  const name = 'input[aria-label="Name for Speaker 1"]';
  await wait(name);
  await page.$eval(name, el => el.select());
  await page.keyboard.type("Rina");
  assert.equal(await page.$eval(name, el => el.value),"Rina");
  const editorCopy = JSON.parse(readFileSync("src/app/meetings/[id]/transcriptCopy.json","utf8"));
  const readerCopy = JSON.parse(readFileSync("src/app/meetings/[id]/readerCopy.json","utf8"));
  const switchLocale = async locale => {
    await page.select("footer select",locale);
    await page.waitForFunction(lang=>document.documentElement.lang===lang &&
      !document.querySelector("footer select").disabled,{timeout:5000},locale);
  };
  await page.evaluate(()=>document.querySelectorAll(".dm-editor details").forEach(d=>d.open=true));
  await page.type('.dm-editor input[type=search]',"Alpha");
  for (const [locale,ui] of Object.entries(editorCopy)) {
    await switchLocale(locale);
    const label = ui.nameFor.replace("{speaker}",readerCopy[locale].speaker.replace("{number}","1"));
    assert.equal(await page.$eval('input[aria-label="'+label+'"]',el=>el.value),"Rina");
    assert.equal(await page.$eval('.dm-editor input[type=search]',el=>el.value),"Alpha");
    assert.ok(await page.$eval(".dm-editor",(el,t)=>[t.rename,t.search,t.range,t.word,t.apply].every(x=>el.textContent.includes(x)),ui));
    for (const width of [320,390,768,1440]) {
      await page.setViewport({width,height:900});
      for (const dark of [true,false]) {
        assert.ok(await page.evaluate(d=>{
          document.documentElement.classList.toggle("dark",d);
          return [document.documentElement,document.querySelector(".dm-editor"),document.querySelector(".dm-editor-toolbar")]
            .every(el=>el.scrollWidth<=el.clientWidth+1);
        },dark),locale+" transcript "+width);
      }
    }
  }
  console.log("PASS 104 transcript layouts, speaker draft and filter preserved");
  await switchLocale("en");
  await page.click('.dm-editor input[type=search]',{clickCount:3});
  await page.keyboard.press("Backspace");
  await page.evaluate(()=>document.querySelectorAll(".dm-editor details").forEach(d=>d.open=false));
  const button = async label => {
    const handle = await page.evaluateHandle(text => [...document.querySelectorAll("button")].find(el => el.innerText.trim().startsWith(text)),label);
    await handle.click();
  };
  await Promise.all([saved("/transcript"),button("Save names")]);
  const read = async () => (await (await api("")).json()).meeting.transcript.editedJson.segments;
  const renamed = await read();
  assert.deepEqual(renamed.map(s => s.nameEdited),["Rina",undefined,"Rina"]);
  assert.match(renamed[0].text,/with Ada/);
  const assign = '[data-seg-index="1"] select[aria-label="Reassign this segment"]';
  await wait(assign);
  await Promise.all([saved("/transcript"),page.select(assign,"Speaker 1")]);
  assert.equal((await read())[1].nameEdited,"Rina");
  await Promise.all([saved("/transcript"),button("Undo")]);
  assert.equal((await read())[1].nameEdited,undefined);
  await page.evaluate(() => document.querySelector('input[aria-label="Find"]').closest("details").open = true);
  await page.type('input[aria-label="Find"]',"Alpha");
  await page.type('input[aria-label="Replace with"]',"Delta");
  await Promise.all([saved("/transcript"),button("Replace matches")]);
  assert.equal((await read())[2].text,"Confirm Delta.");
  assert.equal((await api("/transcript",{revision:0,segments})).status,409);
  assert.equal((await api("/transcript",{revision:4,segments},recipient)).status,404);
  for (const endpoint of ["rebuild", "transcript/regenerate", "repair/recommend"]) {
    assert.equal((await fetch(path+"/"+endpoint, {method:"POST",headers:{Cookie:"next-auth.session-token="+recipient}})).status,404);
  }
  const exported = await word("/transcript.docx");
  assert.match(exported,/Rina/);
  assert.match(exported,/Review Delta with Ada/);
  console.log("PASS global speaker rename, original text, single reassignment, undo, replace, export and conflict");
  await button("Back to transcript");
  await wait("#meeting-transcript li p");
  await page.evaluate(() => {
    const source = document.querySelector("#meeting-transcript li p");
    window.getSelection().selectAllChildren(source);
    source.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}));
  });
  await button("Add selection to notes");
  await wait("#notes-heading");
  const field = 'textarea[aria-label="Note text"]';
  await Promise.all([saved("/notes"),button("Insert quote")]);
  assert.match(await page.$eval(field, el => el.value), /Review Delta with Ada/);
  const secret = "OnlyMe"+id;
  await page.setOfflineMode(true);
  await page.type(field,secret);
  await page.waitForFunction(() => document.body.innerText.includes("Could not save."),{timeout:5000});
  assert.ok((await page.$eval(field, el => el.value)).includes(secret));
  await page.setOfflineMode(false);
  await Promise.all([saved("/notes"),button("Retry")]);
  await Promise.all([saved("/notes"),button("Add task")]);
  await button("Preview");
  await Promise.all([saved("/notes"),click('section[aria-labelledby="notes-heading"] input[type=checkbox]')]);
  await page.waitForFunction(()=>document.querySelector('section[aria-labelledby="notes-heading"] [role=status]')?.innerText==="Saved");
  await page.reload();
  await wait("#brief-heading");
  await tab(4);
  await wait(field);
  const content = await page.$eval(field, el => el.value);
  assert.ok(content.includes(secret) && content.includes("- [x]"));
  for (const width of [320,390,768,1440]) for (const dark of [true,false]) {
    await page.setViewport({width,height:900});
    assert.ok(await page.evaluate(d => {
      document.documentElement.classList.toggle("dark",d);
      return document.documentElement.scrollWidth <= innerWidth+1;
    },dark), "Notes overflow "+width);
  }
  assert.equal((await api("",undefined,recipient)).status,200);
  assert.equal((await api("/notes",undefined,recipient)).status,404);
  assert.equal((await api("/notes",old,recipient)).status,404);
  assert.equal((await api("/notes",old)).status,409);
  assert.ok(!(await (await api("")).text()).includes(secret));
  assert.ok(!(await (await api("",undefined,recipient)).text()).includes(secret));
  for (const suffix of ["/minutes.docx","/transcript.docx"]) assert.ok(!(await word(suffix)).includes(secret));
  const remote = await (await api("/notes")).json();
  assert.ok((await api("/notes",{revision:remote.revision,content:"Saved on tablet"})).ok);
  await page.type(field," local edit");
  await page.waitForFunction(() => document.body.innerText.includes("Changed elsewhere"),{timeout:5000});
  assert.ok((await page.$eval(field,el=>el.value)).includes("local edit"));
  assert.equal((await (await api("/notes")).json()).content,"Saved on tablet");
  console.log("PASS quote, offline retry, task, reload, 8 layouts, private notes isolation, conflict and export exclusion");
  const reader = readerCopy;
  const localDraft = await page.$eval(field,el=>el.value);
  for (const [locale,labels] of Object.entries(reader)) {
    await page.select("footer select",locale);
    await page.waitForFunction(label=>document.querySelector("#notes-heading")?.innerText===label &&
      !document.querySelector("footer select").disabled,{timeout:5000},labels.notes);
    assert.equal(await page.$$eval('section[aria-labelledby="notes-heading"]',els=>els.length),1);
    assert.ok(await page.$eval('section[aria-labelledby="notes-heading"]', (el,labels)=>
      el.textContent.includes(labels.conflict) && el.textContent.includes(labels.privacy),labels));
    assert.equal(await page.$eval('section[aria-labelledby="notes-heading"] textarea',el=>el.value),localDraft);
  }
  console.log("PASS note privacy, conflict and unsaved draft across 13 languages");
  const sample = await browser.newPage();
  const languages = JSON.parse(readFileSync("src/app/launchCopy.json","utf8"));
  for (const [locale,labels] of Object.entries(languages)) {
    await browser.setCookie({name:"ui.lang",value:locale,url:base});
    await sample.goto(base+"/meetings/"+id,{waitUntil:"networkidle2"});
    await sample.waitForSelector("#brief-heading");
    const text = reader[locale];
    assert.equal(await sample.$eval("#brief-heading",el=>el.innerText),text.summary);
    assert.equal(await sample.$eval('section[aria-labelledby="brief-heading"] button[aria-label]',el=>el.getAttribute("aria-label")),
      text.evidence.replace("{time}","0:02"));
    await sample.locator("article header details summary").click();
    await sample.locator("article header details button").click();
    await sample.waitForSelector("article header input[name=location]");
    assert.equal(await sample.$eval("article header input[name=location]",el=>el.value),"Room 42");
    for (const width of [320,390,768,1024,1440]) {
      await sample.setViewport({width,height:900});
      for (const dark of [true,false]) {
        assert.ok(await sample.evaluate(mode=>{
          document.documentElement.classList.toggle("dark",mode);
          const title = getComputedStyle(document.querySelector("article h1"));
          const audio = document.querySelector("article audio[controls]").getBoundingClientRect();
          return title.fontSize==="24px" && title.lineHeight==="34px" &&
            getComputedStyle(document.body).backgroundColor===(mode?"rgb(17, 25, 37)":"rgb(255, 255, 255)") &&
            audio.bottom<=innerHeight && audio.top>innerHeight-100 &&
            [document.documentElement,document.querySelector("article header details form")].every(el=>el.scrollWidth<=el.clientWidth+1);
        },dark),locale+" details "+width);
      }
    }
    await sample.click("article header details summary");
    await sample.waitForSelector("article header button[aria-expanded]",{visible:true,timeout:5000});
    await sample.click("article header button[aria-expanded]");
    await sample.locator("::-p-aria("+labels["export.advanced"]+")").click();
    await sample.waitForSelector("dialog[open] select[name=paper]");
    for (const width of [320,390,768,1440]) {
      await sample.setViewport({width,height:900});
      for (const dark of [true,false]) {
        assert.ok(await sample.$eval("dialog[open]",(d,mode)=>{
          document.documentElement.classList.toggle("dark",mode);
          return d.scrollWidth<=d.clientWidth+1;
        },dark),locale+" "+width);
      }
    }
    await sample.keyboard.press("Escape");
    await sample.locator('[aria-controls="meeting-transcript"]').click();
    await sample.waitForSelector("#transcript-timestamp-0",{visible:true});
    assert.equal(await sample.$eval("#transcript-timestamp-0",el=>el.getAttribute("aria-label")),text.playFrom.replace("{time}","0:00"));
    for (const index of [2,4]) {
      await sample.locator('[role=group] > button[aria-pressed]:nth-child('+index+')').click();
      if (index===2) await sample.locator("#meeting-minutes button.dm-button").click();
      const selector = 'textarea[aria-label="'+(index===2 ? text.minutesText : text.noteText)+'"]';
      await sample.waitForSelector(selector,{visible:true,timeout:5000});
      for (const width of [320,390,768,1440]) {
        await sample.setViewport({width,height:900});
        for (const dark of [true,false]) {
          assert.ok(await sample.evaluate(mode=>{
            document.documentElement.classList.toggle("dark",mode);
            return document.documentElement.scrollWidth<=innerWidth+1;
          },dark),locale+" "+index+" "+width);
        }
      }
    }
  }
  console.log("PASS 130 meeting detail layouts and saved location");
  console.log("PASS 104 layouts each for export, minutes editor and private notes");
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  db.close();
  rmSync(folder,{recursive:true,force:true});
}
