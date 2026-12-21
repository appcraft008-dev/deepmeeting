import test from "node:test";
import assert from "node:assert/strict";
import { quoteMinutes } from "../transcriptionQuota";

const end = new Date("2026-12-31T23:59:59Z");
test("only the missing duration is quoted, including year rollover", () => {
  assert.deepEqual(quoteMinutes(60,300,280,3,end), {
    minutes:60, monthly:300, free:20, extra:40, cents:120, month:"2026-12", reset:"2027-01-01T00:00:00.000Z",
  });
});
test("no paid offer without a rate, no overdraft, exact balance is free", () => {
  assert.equal(quoteMinutes(60,300,300,null,end).cents,null);
  assert.equal(quoteMinutes(60,300,315,3,end).cents,180);
  assert.equal(quoteMinutes(60,300,240,3,end).extra,0);
});
