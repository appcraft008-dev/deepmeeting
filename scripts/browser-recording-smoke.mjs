import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";

const directory = await mkdtemp(join(tmpdir(), "deepmeeting-download-"));
let browser;
try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...(process.env.CI ? ["--no-sandbox"] : [])],
  });
  const context = await browser.createBrowserContext({ downloadBehavior: { policy: "allow", downloadPath: directory } });
  const page = await context.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument(() => {
    const fetchOriginal = window.fetch;
    window.fetch = async (input, init) => {
      if (input === "/api/meetings" && init?.method === "POST") {
        const file = init.body.get("file");
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
        sessionStorage.setItem("fixture.upload", JSON.stringify({
          name: file.name,
          hash: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(""),
        }));
        return Response.json({ error: "Simulated upload failure" }, { status: 503 });
      }
      return fetchOriginal(input, init);
    };
  });
  await page.goto(process.argv[2] || "http://127.0.0.1:4122", { waitUntil: "networkidle0" });
  await page.locator("::-p-aria(Start recording)").click();
  await page.waitForFunction(() => document.body.textContent.includes("Stop recording"));
  await delay(800);
  await page.locator("::-p-aria(Stop recording)").click();
  await page.waitForFunction(() => document.body.textContent.includes("Retry upload"));
  const uploaded = await page.evaluate(() => JSON.parse(sessionStorage.getItem("fixture.upload")));
  let downloaded;
  for (let attempt = 0; attempt < 30 && !downloaded; attempt++) {
    downloaded = await readFile(join(directory, uploaded.name)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!downloaded) await delay(100);
  }
  assert.ok(downloaded?.length, "The original recording was not saved");
  assert.equal(createHash("sha256").update(downloaded).digest("hex"), uploaded.hash);
  console.log("PASS a recorded file is downloaded unchanged even when upload fails");
} finally {
  try { await browser?.close(); }
  finally { await rm(directory, { recursive: true, force: true }); }
}
