// Run with the local free site and servers with a 120-second preview (4196) and enrolled zero-cost test mode (4198).
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
try {
  for (const [port, paid] of [[4195, false], [4196, true], [4198, false]]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (r.method() === "POST") errors.push(r.url()); });
    const base = "http://127.0.0.1:" + port;
    await page.setExtraHTTPHeaders({ "Accept-Language": "zh-TW,zh;q=0.9" });
    const response = await page.goto(base, { waitUntil: "networkidle0" });
    assert.equal((await response.text()).includes("€3.99"), paid);
    assert.equal(await page.$eval("header select", el => el.value), "zh-Hant");
    const locales = await page.$$eval("header option", els => els.map(el => el.value));
    assert.equal(locales.length, 13);
    await page.click("#start summary");
    await page.type("#start input[maxlength]", "Kept");
    for (const dark of [false, true]) {
      await page.evaluate(value => document.documentElement.classList.toggle("dark", value), dark);
      const contrast = await page.$eval("#start [aria-hidden=true] > div > small", label => {
        function luminance(rgb) {
          const [r, g, b] = rgb.match(/\d+/g).map(channel => {
            const value = Number(channel) / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const text = luminance(getComputedStyle(label).color);
        const background = luminance(getComputedStyle(label.parentElement).backgroundColor);
        return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
      });
      assert.ok(contrast >= 4.5, `Recording label contrast ${contrast} (dark=${dark})`);
      for (const code of locales) {
        await page.select("header select", code);
        await page.waitForFunction(lang => document.querySelector("#top").lang === lang, {}, code);
        const price = await page.$eval("#pricing p", el => el.textContent);
        assert.equal(price.includes("€3.99"), paid);
        assert.equal(price.includes("00:00 UTC"), paid);
        if (port === 4198) {
          assert.match(price,/300/);
          assert.match(price,/60/);
          assert.match(await page.$eval("#pricing strong", el=>el.textContent),/0[.,]00/);
          assert.equal(await page.$eval("#answer-0", el=>el.textContent),price);
        }
        if (paid && code === "en") assert.match(price, /2 min/);
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewport({ width, height: 900 });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), code + width);
          assert.ok(await page.$$eval("header :is(nav a, select), #cases button, #faq button", els =>
            els.filter(e => e.offsetWidth).every(e => e.offsetHeight >= 44)));
        }
      }
    }
    assert.equal(await page.$eval("#start input[maxlength]", el => el.value), "Kept");
    await page.select("header select", "de");
    await page.reload({ waitUntil: "networkidle0" });
    assert.equal(await page.$eval("header select", el => el.value), "de");
    for (const link of await page.$$("header a[href^='#']")) {
      const hash = await link.evaluate(el => el.hash);
      await link.click();
      await page.waitForFunction(h => location.hash === h && !!document.querySelector(h), {}, hash);
    }
    for (const button of await page.$$("#cases article button")) {
      await button.click();
      await page.waitForSelector("#cases dialog[open]");
      await page.keyboard.press("Escape");
      assert.ok(await button.evaluate(el => document.activeElement === el));
    }
    const questions = await page.$$("#faq button");
    assert.equal(questions.length, 7);
    assert.equal(await questions[0].evaluate(el => el.getAttribute("aria-expanded")), "true");
    for (const q of questions.slice(1)) {
      await q.click();
      assert.equal((await page.$$("#faq p:not([hidden])")).length, 1);
      assert.equal(await q.evaluate(el => el.getAttribute("aria-expanded")), "true");
    }
    await page.click('a[href="#question-5"]');
    assert.ok(await page.$("#answer-5:not([hidden])"));
    await page.click('#pricing a[href="#start"]');
    assert.equal(new URL(page.url()).hash, "#start");
    assert.deepEqual(errors, []);
    console.log("PASS", paid ? "preview" : port === 4198 ? "enrolled" : "free", "104 layouts, locale, draft, examples, FAQ, navigation");
    await context.close();
  }
} finally {
  await browser.close();
}
