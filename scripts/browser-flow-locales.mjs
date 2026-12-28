// Run against the local production build with Chrome. No checkout or sign-in requests.
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import flow from "../src/app/flowCopy.json" with { type: "json" };
import signin from "../src/app/signin/signinCopy.json" with { type: "json" };
import share from "../src/app/share/shareCopy.json" with { type: "json" };
import meeting from "../src/app/meetings/[id]/meetingCopy.json" with { type: "json" };

const base = "http://127.0.0.1:4192";
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.method() === "POST") errors.push(request.url());
  });
  let count = 0;
  for (const [path, messages, key] of [
    ["/#upload", flow, "selectFile"],
    ["/signin", signin, "heading"],
    ["/share/missing-local-qa", share, "unavailable"],
    ["/signin/verify", flow, "checkEmail"],
    ["/checkout/cancel", flow, "returnHome"],
    ["/checkout/success", flow, "returnHome"],
    ["/missing-local-qa", flow, "notFound"],
    ["/meetings/missing-local-qa", meeting, "unavailable"],
  ]) {
    await page.goto(base + path);
    await page.waitForSelector("footer select:enabled");
    for (const [locale, labels] of Object.entries(messages)) {
      await page.select("footer select", locale);
      await page.waitForFunction((lang, text) => document.documentElement.lang === lang &&
        document.querySelector("main")?.textContent.includes(text),
        { timeout: 6000 }, locale, labels[key]).catch(() => {
          throw new Error(path + " missing " + locale + " " + labels[key]);
        });
      for (const width of [320,390,768,1440]) {
        await page.setViewport({ width, height: 850 });
        for (const dark of [true,false]) {
          const overflow = await page.evaluate(enabled => {
            document.documentElement.classList.toggle("dark", enabled);
            return document.documentElement.scrollWidth - innerWidth;
          }, dark);
          assert.ok(overflow <= 1, [path,locale,width,dark,overflow].join(" "));
          count++;
        }
      }
    }
    console.log(path, count);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
