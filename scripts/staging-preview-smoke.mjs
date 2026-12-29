import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { startFixtureMailbox, verifyMeetingRecovery } from "./meeting-recovery-fixture.mjs";

const require = createRequire(import.meta.url);
const origin = "http://127.0.0.1:4122";
assert.ok(["file:/app/data/smoke.db", "file:./data/smoke.db"].includes(process.env.DATABASE_URL), "Use only a disposable smoke database");
process.env.OPENAI_API_KEY = "fixture-only";
process.env.TOKENHUB_API_KEY = "fixture-only";
process.env.TOKENHUB_REGION = "guangzhou";
process.env.DEEPGRAM_API_KEY = "fixture-only";
const paymentsEnabled = process.env.DEEPMEETING_PAYMENTS_ENABLED === "true";
process.env.DEEPMEETING_PAYMENTS_ENABLED = String(paymentsEnabled);
process.env.PREVIEW_TRANSCRIPT_SEC = "0.75";
process.env.ASSEMBLYAI_API_KEY = "fixture-only";
process.env.ASR_MODE = paymentsEnabled ? "whisper" : "assemblyai";
process.env.NEXTAUTH_SECRET = "ci-fixture-only";
process.env.NEXTAUTH_URL = origin;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.origin === origin) return realFetch(input, init);
  if (url.hostname === "api.eu.assemblyai.com" && url.pathname === "/v2/upload") {
    assert.equal(init?.method, "POST");
    assert.ok(init.body instanceof Blob && init.body.size > 0);
    return Response.json({ upload_url: "https://example.test/fixture" });
  }
  if (url.hostname === "api.eu.assemblyai.com" && url.pathname === "/v2/transcript") {
    assert.deepEqual(JSON.parse(init.body), {
      audio_url: "https://example.test/fixture", speech_models: ["assemblyai-stt-3-7"],
      language_detection: true, speaker_labels: true, keyterms_prompt: ["Aster Labs", "DCI/DCA", "Ana López", "李明"],
    });
    const words = [
      { start: 100, end: 600, speaker: "A", text: "测试会议" },
      { start: 800, end: 1400, speaker: "B", text: "Buenos días." },
    ];
    return Response.json({ id: "fixture-job", status: "completed", speech_model_used: "assemblyai-stt-3-7", utterances: words, words });
  }
  if (url.hostname === "api.deepgram.com" && url.pathname === "/v1/listen") {
    return Response.json({ results: { channels: [{ alternatives: [{ words: [] }] }] } });
  }
  if (url.hostname === "api.openai.com" && url.pathname.startsWith("/v1/audio/")) {
    return Response.json({ text: "测试会议", segments: [{ start: 0, end: 1.4, text: "测试会议" }] });
  }
  if (url.hostname === "tokenhub.tencentmaas.com" && url.pathname === "/v1/chat/completions") {
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "hy4-flash");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture-only");
    const message = payload.messages[1].content;
    if (message.startsWith("Detect the primary language")) {
      assert.match(message, /测试会议/);
      if (!paymentsEnabled) assert.match(message, /Buenos días/);
      return Response.json({ choices: [{ message: { content: "zh" } }] });
    }
    let content = "Smoke-test minutes.";
    if (message.includes("Write business meeting minutes")) {
      assert.match(message, /- Detail: detailed/);
      assert.match(message, /the language code zh/);
      assert.match(message, /User-provided background: "Pilot planning for the Madrid office"/);
      assert.match(message, /会议基本信息[\s\S]*人物与机构对照[\s\S]*会议背景与开场[\s\S]*重点关切[\s\S]*行动项汇总[\s\S]*待核实事项/);
      content = [
        "## 1. Meeting information", "| Field | Value |", "| --- | --- |", "| Topic | Fixture |",
        "## 2. Background and opening", "- Smoke-test minutes.",
        "## 3. Agenda item 1: Pilot", "### Scope", "- The team discussed the pilot.",
        "> **Key concern**: Confirm the pilot scope.",
        "## 4. Action items", "| Number | Action | Responsible party | Milestone |", "| --- | --- | --- | --- |",
        "| 1 | Publish the report {{s:S1}} | Team | Unconfirmed |",
      ].join("\n");
    }
    return Response.json({ choices: [{ message: { content } }] });
  }
  throw new Error("Unexpected network request in staging fixture.");
};

const mailbox = await startFixtureMailbox();
process.env.EMAIL_LOGIN_SERVER = mailbox.address;
process.env.EMAIL_LOGIN_FROM = "DeepMeeting test <test@example.test>";
delete process.env.EMAIL_SERVER;
delete process.env.EMAIL_FROM;

const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4122"], { stdio: "inherit" });
try {
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await fetch(origin + "/api/health").then((response) => response.ok).catch(() => false)) {
      ready = true;
      break;
    }
    await delay(500);
  }
  assert.ok(ready, "Disposable app should respond");
  const audio = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5", "-f", "wav", "pipe:1"]);
  const fields = new FormData();
  fields.set("title", "Smoke-test recording");
  fields.set("meetingAt", new Date().toISOString());
  fields.set("asrOutputLang", "auto");
  fields.set("location", "Madrid");
  fields.set("meetingBackground", "Pilot planning for the Madrid office");
  fields.set("recognitionTerms", "1. Aster Labs\n• DCI/DCA");
  fields.set("attendees", "- Ana López\n2、李明，ana lópez");
  fields.set("file", new File([audio], "fixture.wav", { type: "audio/wav" }));
  const upload = await fetch(origin + "/api/meetings", { method: "POST", body: fields });
  assert.equal(upload.status, 200);
  const cookie = upload.headers.get("set-cookie").split(";")[0];
  const { id } = await upload.json();
  assert.ok(id);
  const meeting = async () => {
    const response = await fetch(origin + "/api/meetings/" + id, { headers: { cookie } });
    assert.equal(response.status, 200);
    return (await response.json()).meeting;
  };
  const mp3Url = origin + "/api/meetings/" + id + "/audio?format=mp3";
  assert.equal((await fetch(mp3Url)).status, 404);
  assert.equal((await fetch(mp3Url, { headers: { cookie } })).status, paymentsEnabled ? 403 : 409);
  const queued = await meeting();
  assert.equal(queued.status, "UPLOADED");
  assert.equal(queued.location, "Madrid");
  assert.deepEqual(queued.attendees.map(({ display }) => display), ["Ana López", "李明"]);
  assert.equal(queued.meetingBackground, "Pilot planning for the Madrid office");
  const duplicate = await fetch(origin + "/api/meetings", { method: "POST", headers: { cookie }, body: fields });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).id, id);
  const { processOnce } = require("../src/worker/processOnce.ts");
  await processOnce();
  const result = await meeting();
  assert.equal(result.paymentsEnabled, paymentsEnabled);
  assert.equal(result.minutesOutputLang, "zh");
  assert.equal(result.paidAt, null);
  const homepage = await fetch(origin).then(response => response.text());
  assert.equal(homepage.includes("€3.99"), paymentsEnabled);
  if (paymentsEnabled) {
    assert.equal(result.status, "PREVIEW_DONE");
    assert.equal(result.payStatus, "UNPAID");
    assert.equal(result.transcript.rawJson.previewSec, 0.75);
    assert.match(result.minutesPreview, /Smoke-test minutes/);
    assert.equal(result.minutes, null);
    assert.equal((await fetch(mp3Url, { headers: { cookie } })).status, 403);
  } else {
    assert.equal(result.status, "DONE");
    assert.equal(result.payStatus, "FREE");
    assert.equal(result.unlocked, true);
    assert.equal(result.transcript.rawJson.preview, false);
    assert.ok(result.transcript.rawJson.segments.some(segment => segment.endSec > 0.75));
    assert.equal(result.transcript.rawJson.provider, "assemblyai-stt-3-7");
    assert.equal(result.transcript.rawJson.segments[1].speakerRaw, "Speaker 2");
    assert.equal(result.transcript.rawJson.wordPatches[0].words[1].start, 0.8);
    assert.match(result.minutes.minutesText, /Smoke-test minutes/);
    assert.match(result.minutes.minutesText, /## 4\. Action items\n\| Number \| Action \| Responsible party \| Milestone \|/);
    assert.match(result.minutes.minutesText, /Publish the report \{\{t:0\.1\}\}/);
    const checkout = await fetch(origin + "/checkout/start?meetingId=" + id, { headers: { cookie }, redirect: "manual" });
    assert.equal(checkout.status, 404);
    const checkoutApi = await fetch(origin + "/api/stripe/checkout", { method: "POST" });
    assert.equal(checkoutApi.status, 404);
    const doc = await fetch(origin + "/api/meetings/" + id + "/transcript.docx", { headers: { cookie } });
    assert.equal(doc.status, 200);
    const mp3 = await fetch(mp3Url, { headers: { cookie } });
    assert.equal(mp3.status, 200);
    assert.equal(mp3.headers.get("content-type"), "audio/mpeg");
    assert.match(mp3.headers.get("content-disposition"), /^attachment;.*fixture\.mp3$/);
    const codec = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", "pipe:0"], {
      input: Buffer.from(await mp3.arrayBuffer()), encoding: "utf8",
    });
    assert.equal(codec.trim(), "mp3");
  }
  const { prisma } = require("../src/lib/db.ts");
  if (paymentsEnabled) {
    const raw = result.transcript.rawJson;
    // Confirm an out-of-range segment can never enter a preview email.
    await prisma.transcript.update({ where: { meetingId: id }, data: { rawJson: {
      ...raw, segments: [...raw.segments, { startSec: 1, endSec: 1.4, text: "PRIVATE FULL TRANSCRIPT TAIL" }],
    } } });
  }
  const deliveryUrl = origin + "/api/meetings/" + id + "/delivery";
  const requestEmail = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "results@example.test" }) };
  assert.equal((await fetch(deliveryUrl, requestEmail)).status, 404);
  const queuedDelivery = await fetch(deliveryUrl, { ...requestEmail, headers: { ...requestEmail.headers, cookie } });
  assert.equal(queuedDelivery.status, 200);
  assert.equal((await queuedDelivery.json()).delivery.status, "PENDING");
  await processOnce();
  assert.equal((await meeting()).delivery.status, "SENT");
  const mail = mailbox.messages.at(-1);
  assert.match(mail, /To: results@example.test/);
  assert.doesNotMatch(mail, /Smoke-test minutes/);
  const attachments = mail.split(/^--[^\n]*$/m).flatMap((part) => {
    const attachment = part.match(/Content-Disposition: attachment;\s*filename="([^"]+)"[^\n]*\n\n([a-z0-9+/=\n]+)/i);
    return attachment ? [[attachment[1].replace(/\n(?=[ \t])/g, ""), Buffer.from(attachment[2], "base64")]] : [];
  });
  assert.equal(attachments.length, 2, "Expected two Word attachments");
  const JSZip = require("jszip");
  const wordBody = async (archive) => (await JSZip.loadAsync(archive)).file("word/document.xml").async("string");
  const normalizeExportTime = (xml) => xml.replace(/(Exported at: [\s\S]*?)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/, "$1<export-time>");
  for (const [kind, [filename, buffer]] of [["minutes", attachments[0]], ["transcript", attachments[1]]]) {
    assert.equal(filename, `Smoke-test recording.${kind}${paymentsEnabled ? ".preview" : ""}.docx`);
    const xml = await wordBody(buffer);
    assert.match(xml, kind === "minutes" ? /Smoke-test minutes/ : /测试会议/);
    const download = await fetch(origin + "/api/meetings/" + id + "/" + kind + ".docx", { headers: { cookie } });
    if (paymentsEnabled) {
      assert.match(xml, /预览/);
      assert.doesNotMatch(xml, /PRIVATE FULL TRANSCRIPT TAIL|Buenos días/);
      assert.equal(download.status, 402);
    } else {
      assert.equal(download.status, 200);
      assert.ok(download.headers.get("content-disposition").endsWith(encodeURIComponent(filename)));
      const downloaded = await wordBody(Buffer.from(await download.arrayBuffer()));
      assert.equal(normalizeExportTime(xml), normalizeExportTime(downloaded));
    }
  }
  await prisma.meeting.update({ where: { id }, data: { resultEmail: null, deliveryStatus: null, deliveryNextAt: null } });
  console.log("PASS SMTP includes both Word files with shared download formatting and preview access");

  const original = await fetch(origin + "/api/meetings/" + id + "/audio?download=1", { headers: { cookie } });
  assert.match(original.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), audio);
  if (!paymentsEnabled) {
    const error = "transcript quality gate failed: transcript ends 206.0s before audio";
    await prisma.meeting.update({ where: { id }, data: { status: "ERROR", error, minutes: { delete: true } } });
    const partial = await meeting();
    assert.equal(partial.partialTranscript.tailGapSec, 206);
    assert.ok(partial.transcript.rawJson.segments.length);
    assert.equal(partial.minutes, null);
    const recoveryUrl = origin + "/api/meetings/" + id + "/partial-minutes";
    assert.equal((await fetch(recoveryUrl, { method: "POST" })).status, 404);
    await prisma.meeting.update({ where: { id }, data: { payStatus: "UNPAID" } });
    assert.equal((await meeting()).partialTranscript, null);
    assert.equal((await meeting()).transcript, null);
    assert.equal((await fetch(recoveryUrl, { method: "POST", headers: { cookie } })).status, 409);
    await prisma.meeting.update({ where: { id }, data: { payStatus: "FREE" } });
    const partialDoc = await fetch(origin + "/api/meetings/" + id + "/transcript.docx", { headers: { cookie } });
    assert.equal(partialDoc.status, 200);
    assert.equal(Buffer.from(await partialDoc.arrayBuffer()).toString("ascii", 0, 2), "PK");
    assert.equal((await fetch(recoveryUrl, { method: "POST", headers: { cookie } })).status, 202);
    assert.equal((await fetch(recoveryUrl, { method: "POST", headers: { cookie } })).status, 409);
    await processOnce();
    const recovered = await meeting();
    assert.equal(recovered.status, "ERROR");
    assert.equal(recovered.error, error);
    assert.equal(recovered.minutes.minutesJson.partialTranscript, true);
    assert.match(recovered.minutes.minutesText, /Smoke-test minutes/);
    console.log("PASS partial transcript access, export, and explicit partial minutes without marking transcription complete");
    await verifyMeetingRecovery({ origin, guestCookie: cookie, meetingId: id, messages: mailbox.messages, audio, prisma });
  }
  console.log(`PASS real upload and byte-identical download with ${paymentsEnabled ? "paid-mode preview" : "full free transcript and minutes with checkout disabled"} (isolated provider fixtures)`);
} finally {
  server.kill();
  mailbox.close();
  const { prisma } = require("../src/lib/db.ts");
  await prisma.$disconnect();
}
