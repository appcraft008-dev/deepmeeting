// Local web server only, with the same disposable database as browser-workspace-smoke.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import puppeteer from "puppeteer-core";

const origin = process.argv[2] || "http://127.0.0.1:4186";
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const db = new Database(process.env.WORKSPACE_TEST_DB, { fileMustExist: true });
const owner = crypto.randomUUID();
const other = crypto.randomUUID();
for (const id of [owner, other]) {
  db.prepare("INSERT INTO User (id,email,emailVerified,uiLanguage) VALUES (?,?,?,?)").run(
    id,
    id + "@example.invalid",
    Date.now(),
    "en",
  );
  db.prepare("INSERT INTO Session (id,userId,sessionToken,expires) VALUES (?,?,?,?)").run(
    id,
    id,
    id,
    Date.now() + 3600000,
  );
}
const rows = () => db.prepare("SELECT * FROM Meeting WHERE userId=?").all(owner);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.log(e.message);
});
page.setDefaultTimeout(10000);
await page.evaluateOnNewDocument(() => {
  if (!navigator.mediaDevices) return;
  const request = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.calls = 0;
  navigator.mediaDevices.getUserMedia = async (options) => {
    window.calls++;
    window.stream = await request(options);
    return window.stream;
  };
});
const wait = (selector) => page.waitForSelector(selector, { visible: true });
const click = (name) => page.locator("::-p-aria(" + name + ")").click();
const login = async (id) => {
  await browser.setCookie({ name: "next-auth.session-token", value: id, url: origin });
  await page.goto(origin);
  await wait("main input[type=search]");
};
const start = async () => {
  await page.locator("main div button:first-child:enabled").click();
  await wait("dialog[open] time");
};
const text = () => page.evaluate(() => document.body.innerText);
const local = (state) => 'button[data-recording="' + state + '"]';
try {
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await login(owner);
  await start();
  await page.type("dialog[open] input", "Sprint");
  await click("Add note");
  await page.type("dialog[open] textarea", "private fixture");
  await click("⚑ Mark");
  await page.waitForFunction(() => document.querySelector("dialog[open] time")?.textContent === "00:00:06");
  assert.equal(rows().length, 0);
  await page.reload();
  await wait(local("interrupted"));
  assert.equal(await page.evaluate(() => window.calls), 0);
  assert.match(await text(), /Sprint/);
  await login(other);
  await wait("main section");
  assert.equal(await page.$("[data-recording]"), null);
  await login(owner);
  await wait(local("interrupted"));
  await page.click(local("interrupted"));
  await wait("dialog[open] audio");
  const duration = await page.evaluate(async () => {
    const src = document.querySelector("dialog[open] audio").src;
    const context = new AudioContext();
    const buffer = await context.decodeAudioData(await (await fetch(src)).arrayBuffer());
    await context.close();
    return buffer.duration;
  });
  assert(duration >= 4.9);
  assert.match(await text(), /private fixture/);
  await click("Resume");
  await wait("dialog[open] time");
  await delay(1200);
  await click("Pause");
  await page.waitForFunction(() => document.body.innerText.includes("Paused"));
  const paused = await page.$eval("dialog[open] time", (el) => el.textContent);
  await delay(1150);
  assert.equal(await page.$eval("dialog[open] time", (el) => el.textContent), paused);
  await click("Resume");
  await click("− Minimize");
  await page.setViewport({ width: 1440, height: 940, isMobile: true, hasTouch: true });
  await page.click('aside a[href="/my-meetings"]');
  await page.waitForFunction(() => location.pathname === "/my-meetings");
  await delay(750);
  await page.click("a.dm-brand");
  await wait("main input[type=search]");
  assert.equal(await page.evaluate(() => window.calls), 1);
  await page.setOfflineMode(true);
  await click("Stop recording");
  await wait("dialog[open] audio");
  assert.match(await text(), /Recording gap/);
  await click("Later");
  await wait(local("local"));
  await page.setOfflineMode(false);
  await delay(500);
  assert.equal(rows().length, 0);
  await page.reload();
  await wait(local("local"));
  await page.setOfflineMode(true);
  await page.click(local("local"));
  await click("Upload when online");
  await wait(local("waiting"));
  await page.setOfflineMode(false);
  await page.waitForFunction(() => location.pathname.startsWith("/meetings/"));
  await wait("#processing-heading");
  assert.match(await page.evaluate(() => document.body.textContent), /private fixture/);
  const meetings = rows();
  assert.equal(meetings.length, 1);
  const [meeting] = meetings;
  assert.equal(meeting.title, "Sprint");
  assert(!JSON.stringify(meeting).includes("private fixture"));
  const wav = readFileSync("data/uploads/" + meeting.audioObjectKey);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert((wav.length - 44) / 32000 > duration + 1);
  assert(wav.subarray(44).some(Boolean));
  await login(owner);
  await wait('main a[href="/meetings/' + meeting.id + '"]');
  assert.equal(await page.$("[data-recording]"), null);
  await start();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true });
    for (const theme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
      await page.waitForFunction(
        (mode) => document.documentElement.classList.contains("dark") === (mode === "dark"),
        {},
        theme,
      );
      assert(await page.$eval("dialog[open]", (el) => el.scrollWidth <= el.clientWidth + 1));
    }
  }
  await delay(700);
  await page.evaluate(() => {
    const track = window.stream.getAudioTracks()[0];
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });
  await wait("dialog[open] audio");
  await click("Later");
  await wait(local("interrupted"));
  await page.click(local("interrupted"));
  page.once("dialog", (dialog) => dialog.dismiss());
  await click("Discard recording");
  assert(await page.$("dialog[open] audio"));
  page.once("dialog", (dialog) => dialog.accept());
  await click("Discard recording");
  await page.waitForSelector("dialog[open]", { hidden: true });
  await wait("main div button:first-child:enabled");
  assert.equal(await page.$("[data-recording]"), null);

  await start();
  await delay(800);
  await page.evaluate(() => {
    const open = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, ...args) {
      if (mode === "readwrite") {
        IDBDatabase.prototype.transaction = open;
        throw new DOMException("Test quota", "QuotaExceededError");
      }
      return open.call(this, stores, mode, ...args);
    };
  });
  await click("Stop recording");
  await wait("dialog[open] [role=alert]");
  assert.match(await text(), /Local save failed/);
  assert.equal(rows().length, 1);
  await click("Retry save");
  await click("Later");
  await wait(local("interrupted"));

  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (url, options) => {
      const result = await original(url, options);
      if (url === "/api/meetings" && options?.method === "POST") throw new Error("Lost response");
      return result;
    };
  });
  await page.click(local("interrupted"));
  await click("Upload files");
  await wait("dialog[open] [role=alert]");
  assert.equal(rows().length, 2);
  const retryId = rows().find((row) => row.id !== meeting.id).id;
  await page.reload();
  await wait(local("failed"));
  await page.click(local("failed"));
  await click("Retry");
  await wait("#processing-heading");
  assert.equal(rows().length, 2);
  assert.equal(new URL(page.url()).pathname, "/meetings/" + retryId);
  await login(other);
  await page.evaluate((id) => {
    localStorage.setItem("dm.backup." + id, "backup-fixture");
    const enumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => [
      ...(await enumerate()),
      { deviceId: "backup-fixture", label: "Spare", kind: "audioinput" },
    ];
    const request = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (options) => {
      if (options.audio.deviceId?.exact === "backup-fixture") {
        window.switched = true;
        return request({ audio: true });
      }
      return request(options);
    };
  }, other);
  await start();
  await delay(800);
  const disconnect = () =>
    page.evaluate(() => {
      const track = window.stream.getAudioTracks()[0];
      track.stop();
      track.dispatchEvent(new Event("ended"));
    });
  await disconnect();
  await page.waitForFunction(() => window.switched && window.calls === 2);
  await page.waitForFunction(() => document.body.innerText.includes("Recording gap"));
  await click("Pause");
  await page.waitForFunction(() => document.body.innerText.includes("Paused"));
  await disconnect();
  await wait("dialog[open] audio");
  assert.equal(await page.evaluate(() => window.calls), 2);
  await click("Later");
  await wait(local("interrupted"));
  await login(owner);
  await start();
  await page.type("dialog[open] input", "Short tail");
  await delay(850);
  await click("Stop recording");
  await wait("#processing-heading");
  const short = rows().find((row) => row.title === "Short tail");
  assert(short);
  const bytes = readFileSync("data/uploads/" + short.audioObjectKey);
  assert(bytes.length > 10000 && bytes.length < 160044);
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
  // Android may keep the track live while replacing microphone input with zeros.
  await login(owner);
  await page.evaluate(() => {
    window.AudioWorkletNode = class extends AudioWorkletNode {
      constructor(...args) {
        super(...args);
        this.port.addEventListener("message", ({ data }) => {
          if (window.zeroInput && data instanceof Int16Array) data.fill(0);
        });
      }
    };
  });
  await start();
  await delay(800);
  await page.evaluate(() => { window.zeroInput = true; });
  await delay(1400);
  await wait("dialog[open] time");
  await page.evaluate(() => Object.defineProperty(document, "hidden", { value: true, configurable: true }));
  await wait("dialog[open] audio");
  assert.equal(await page.evaluate(() => window.stream.getAudioTracks()[0].readyState), "ended");
  await page.evaluate(() => { delete document.hidden; window.zeroInput = false; });
  await click("Resume");
  await page.waitForFunction(() => document.body.innerText.includes("Recording gap"));
  await delay(800);
  await click("Stop recording");
  await wait("#processing-heading");
  assert.equal(rows().length, 4);
  console.log("PASS background zero input interrupted, foreground silence preserved, resume recorded a gap");
  console.log("PASS online stop automatically uploads a sub-five-second WAV");
  console.log("PASS opted-in backup on device loss, no switch while paused");
  console.log("PASS 8 recording layouts, device loss, discard, storage failure, lost response retry");
  assert.deepEqual(errors, []);
  console.log("PASS recovery, pause, minimize, privacy, offline opt-in, WAV", duration, (wav.length - 44) / 32000);
} catch (error) {
  console.error(page.url(), (await text()).slice(0, 800));
  throw error;
} finally {
  db.close();
  // Chrome on macOS can hang on exit after the simulated microphone switches.
  const child = browser.process();
  const timer = setTimeout(() => {
    if (child && child.exitCode === null && child.signalCode === null) {
      console.warn("Closing the test browser with SIGTERM after a stalled shutdown");
      child.kill("SIGTERM");
    }
  }, 5000);
  try {
    await browser.close();
  } finally {
    clearTimeout(timer);
  }
}
