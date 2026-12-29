import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";

const base = process.argv[2] || "http://127.0.0.1:4195";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => { if (r.method() === "POST") errors.push(r.url()); });
  const demo = 'section[aria-labelledby="sample-heading"]';
  for (const lang of ["zh-CN", "en"]) {
    await page.setCookie({ name: "ui.lang", value: lang, url: base });
    await page.goto(base, { waitUntil: "networkidle0" });
    assert.equal(await page.$eval("#sample-heading", e => e.innerText.includes("一份正式纪要")), lang === "zh-CN");
    for (const value of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
      await page.reload({ waitUntil: "networkidle0" });
      assert.equal(await page.$eval("html", e => e.classList.contains("dark")), value === "dark");
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewport({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
        assert.ok(await page.$$eval(demo + " :is(button,a), #features button, #start :is(button,a)", els => els.every(e => e.offsetHeight >= 44)));
      }
    }
  }
  console.log("PASS 16 guest layouts");
  const toggle = "#features ol + button";
  await page.focus(toggle);
  await page.keyboard.press("Enter");
  await delay(3300);
  assert.equal(await page.$eval("li[aria-current=step] b", e => e.textContent), "1");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("li[aria-current=step] b")?.textContent === "4");
  assert.ok(await page.$eval("audio", e => e.paused && e.currentTime === 0));
  await page.click(toggle);
  assert.equal(await page.$eval("li[aria-current=step] b", e => e.textContent), "1");
  const citations = await page.$$(demo + " article button");
  assert.equal(citations.length, 3);
  for (const [i, button] of citations.entries()) {
    await button.click();
    await page.waitForFunction(index => {
      const audio = document.querySelector("audio");
      return audio.currentSrc.endsWith("sample-" + index + ".mp3") && audio.currentTime > 0;
    }, {}, i);
    const time = await button.evaluate(e => e.textContent.match(/\d+:\d+/)[0]);
    assert.ok((await page.$eval(demo + " blockquote", e => e.textContent)).includes(time));
    assert.ok((await page.$eval("#features strong", e => e.textContent)).includes(time));
  }
  await page.evaluate(() => { window.demoAudio = document.querySelector("audio"); });
  await page.locator("::-p-aria(Start recording)").click();
  await page.waitForFunction(() => window.demoAudio.paused && !window.demoAudio.isConnected);
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.goto(base, { waitUntil: "networkidle0" });
  await delay(3300);
  assert.equal(await page.$eval("li[aria-current=step] b", e => e.textContent), "1");
  await page.click(toggle);
  await page.waitForFunction(() => document.querySelector("li[aria-current=step] b")?.textContent === "2");
  assert.deepEqual(errors, []);
  console.log("PASS silent demo, keyboard pause, replay, three citations and microphone handoff");
} finally {
  await browser.close();
}
