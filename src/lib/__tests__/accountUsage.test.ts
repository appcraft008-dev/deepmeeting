import assert from "node:assert/strict";
import test from "node:test";
import { previewDay, usageMonth, usageSummary } from "../accountUsage";

test("usage accepts UTC months only and previews reset at midnight UTC", () => {
  const now = new Date("2026-12-31T23:59:59.999Z");
  assert.equal(usageMonth(null, now), "2026-12");
  assert.equal(usageMonth("2026-02", now), "2026-02");
  for (const month of ["", "2026-00", "2026-13", "2027-01", "2026-2", "latest"]) {
    assert.equal(usageMonth(month, now), null);
  }
  assert.deepEqual(previewDay(now), {
    gte: new Date("2026-12-31T00:00:00Z"), lt: new Date("2027-01-01T00:00:00Z"),
  });
});

test("only completed transcripts count and payments are separate from transcription", () => {
  const data = usageSummary([
    { status: "DONE", payStatus: "FREE", seconds: 86400.4 },
    { status: "PREVIEW_DONE", payStatus: "UNPAID", seconds: 15.4 },
    { status: "PREVIEW_EXPIRED", payStatus: "UNPAID", seconds: 10 },
    { status: "ERROR", payStatus: "PAID", seconds: 600 },
    { status: "DONE", payStatus: "REFUNDED", seconds: 120 },
    { status: "DONE", payStatus: "PAID", seconds: null },
  ]);
  assert.equal(data.seconds, 86546);
  assert.equal(data.paid, 2);
  assert.equal(data.refunded, 1);
  assert.equal(data.items[3].seconds, null);
  assert.equal(data.items[5].seconds, null);
  assert.deepEqual(usageSummary([]), { seconds: 0, paid: 0, refunded: 0, items: [] });
});

test("a refunded upgrade preserves the paid transcription, zero-cost receipts are not charges", () => {
  const row = {status:"BRIEF_READY",payStatus:"FREE",seconds:75};
  const data = usageSummary([
    {...row,proCents:0},
    {...row,cents:70,proCents:427,proRefund:"SUCCEEDED"},
    {...row,proCents:427,proRefund:"SUCCEEDED"},
    {...row,proCents:427},
  ]);
  assert.equal(data.paid,2);
  assert.equal(data.refunded,2);
  assert.equal(data.seconds,300);
});
