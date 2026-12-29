import assert from "node:assert/strict";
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
  await page.setExtraHTTPHeaders({ "Accept-Language": "en" });
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.setUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36");
  await page.evaluateOnNewDocument(() => {
    const wakeLock = { requests: 0, releases: 0, current: null };
    window.recordingWakeLock = wakeLock;
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        async request(type) {
          if (type !== "screen") throw new Error("Expected a screen wake lock");
          wakeLock.requests++;
          const lock = new EventTarget();
          lock.released = false;
          lock.release = async () => {
            if (lock.released) return;
            lock.released = true;
            wakeLock.releases++;
            lock.dispatchEvent(new Event("release"));
          };
          wakeLock.current = lock;
          return lock;
        },
      },
    });
    const fetchOriginal = window.fetch;
    window.fetch = async (input, init) => {
      if (input === "/api/meetings" && init?.method === "POST") {
        const file = init.body.get("file");
        sessionStorage.setItem("fixture.upload", file.name);
        sessionStorage.setItem("fixture.uploadMime", file.type);
        sessionStorage.setItem("fixture.attendees", init.body.get("attendees") ?? "");
        sessionStorage.setItem("fixture.terms", init.body.get("recognitionTerms") ?? "");
        return Response.json({ error: "Simulated upload failure" }, { status: 503 });
      }
      return fetchOriginal(input, init);
    };
  });
  const base = process.argv[2] || "http://127.0.0.1:4122";
  await page.goto(new URL("/my-meetings", base).href, { waitUntil: "networkidle0" });
  await page.locator("::-p-aria(Start recording)").click();
  await page.waitForSelector("#start button.dm-primary", { visible: true, timeout: 5000 });
  assert.equal(new URL(page.url()).hash, "#start");
  await page.waitForFunction(() => {
    const rect = document.querySelector("#start button.dm-primary").getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  }, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.recordingWakeLock.requests), 0);
  await page.locator("::-p-aria(Upload audio)").click();
  await page.waitForSelector("#upload-audio");
  assert.equal(await page.$eval("#upload-audio", (input) => input.accept), "application/octet-stream",
    "The browser must open a general file browser instead of offering a new recording");
  const choose = (name, type, bytes) => page.$eval("#upload-audio", (input, filename, mime, content) => {
    const selection = new DataTransfer();
    selection.items.add(new File([content ? Uint8Array.from(content) : "fixture"], filename, { type: mime }));
    input.files = selection.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, name, type, bytes ?? null);
  await choose("agenda.pdf", "application/pdf");
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes("Choose an audio file"));
  assert.equal(await page.evaluate(() => sessionStorage.getItem("fixture.upload")), null);
  await page.locator("details summary").click();
  await page.locator('details textarea[maxlength="2000"]').fill("李明\nAna López");
  await page.locator('details textarea[maxlength="500"]').fill("Aster Labs\nDCI/DCA");
  await choose("meeting.m4a", "application/octet-stream");
  await page.waitForFunction(() => sessionStorage.getItem("fixture.upload") === "meeting.m4a");
  assert.equal(await page.evaluate(() => sessionStorage.getItem("fixture.attendees")), "李明\nAna López");
  assert.equal(await page.evaluate(() => sessionStorage.getItem("fixture.terms")), "Aster Labs\nDCI/DCA");

  await page.locator("::-p-aria(Back to home)").click();
  assert.equal(await page.evaluate(() => window.recordingWakeLock.requests), 0);
  await page.locator("::-p-aria(Start recording)").click();
  await page.waitForFunction(() => document.body.textContent.includes("The screen will stay awake"));
  await page.evaluate(async () => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await window.recordingWakeLock.current.release();
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => window.recordingWakeLock.requests === 2
    && document.body.textContent.includes("Part of this recording may be silent"));
  await delay(800);
  await page.locator("::-p-aria(Stop recording)").click();
  await page.waitForFunction(() => document.body.textContent.includes("Retry upload"));
  await page.waitForFunction(() => {
    const rect = document.querySelector("#capture-feedback [role=alert]").getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  }, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.recordingWakeLock.releases), 2);
  const uploaded = await page.evaluate(() => sessionStorage.getItem("fixture.upload"));
  assert.match(uploaded, /\.webm$/, "The original browser recording should still be submitted");
  const wavName = uploaded.replace(/\.webm$/, ".wav");
  let downloaded;
  for (let attempt = 0; attempt < 30 && !downloaded; attempt++) {
    downloaded = await readFile(join(directory, wavName)).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!downloaded) await delay(100);
  }
  assert.ok(downloaded?.length, "The original recording was not saved");
  assert.equal(downloaded.toString("ascii", 0, 4), "RIFF");
  assert.equal(downloaded.toString("ascii", 8, 12), "WAVE");
  assert.equal(downloaded.readUInt32LE(40), downloaded.length - 44);
  assert.ok(downloaded.length > 44);
  const duration = await page.evaluate(async (samples) => {
    const context = new AudioContext();
    try {
      return (await context.decodeAudioData(Uint8Array.from(samples).buffer)).duration;
    } finally {
      await context.close();
    }
  }, Array.from(downloaded));
  assert.ok(duration > 0.3);

  await page.locator("::-p-aria(Upload audio)").click();
  await page.waitForSelector("#upload-audio");
  await choose("msf:123456", "application/octet-stream", Array.from(downloaded));
  await page.waitForFunction(() => sessionStorage.getItem("fixture.upload") === "recording.wav");
  assert.equal(await page.evaluate(() => sessionStorage.getItem("fixture.uploadMime")), "audio/wav");

  console.log("PASS a downloaded WAV can be uploaded again with an Android document ID and no audio MIME");
} finally {
  try { await browser?.close(); }
  finally { await rm(directory, { recursive: true, force: true }); }
}
