// Run with enrollment enabled and a local migrated test database.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";

const base = process.env.NEXTAUTH_URL;
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(process.env.DATABASE_URL,/^file:\/private\/tmp\/dm-quota-p0-[\w-]+\.db$/);
const require = createRequire(import.meta.url);
const { prisma } = require("../src/lib/db.ts");
const copy = require("../src/app/quotaCopy.json");
const owner = crypto.randomUUID();
const browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN});
try {
  await prisma.user.create({data:{
    id:owner,email:owner+"@example.invalid",emailVerified:new Date(),
    sessions:{create:{sessionToken:owner,expires:new Date(Date.now()+3600000)}},
  }});
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror",err=>errors.push(err.message));
  await browser.setCookie({name:"next-auth.session-token",value:owner,url:base});
  for(const [locale,labels] of Object.entries(copy)) {
    await prisma.user.update({where:{id:owner},data:{uiLanguage:locale}});
    await page.goto(base);
    const expected=labels.left.replace("{n}",new Intl.NumberFormat(locale).format(300));
    await page.waitForFunction(value=>[...document.querySelectorAll("main header button")].some(b=>b.textContent===value),{},expected);
    for(const dark of [false,true]) {
      await page.evaluate(on=>document.documentElement.classList.toggle("dark",on),dark);
      for(const width of [320,390,768,1440]) {
        await page.setViewport({width,height:900});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),locale+width);
      }
    }
    await page.evaluate(value=>[...document.querySelectorAll("main header button")].find(b=>b.textContent===value).focus(),expected);
    await page.keyboard.press("Enter");
    await page.waitForSelector('dialog[open] input[type="month"]');
    await page.keyboard.press("Escape");
    await page.waitForSelector('dialog[open]',{hidden:true});
  }
  assert.deepEqual(errors,[]);
  console.log("PASS enrolled workspace 104 layouts, live allowance, keyboard navigation to usage");
} finally {
  await browser.close();
  await prisma.$disconnect();
}
