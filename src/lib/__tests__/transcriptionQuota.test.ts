import test from "node:test";
import assert from "node:assert/strict";
import { quoteMinutes, topUpRate } from "../transcriptionQuota";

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

test("top-ups use configured test prices, respect pilot rates and never round up small charges", () => {
  for (const value of [undefined, "", "0", "03", "-1", "3.5", "10000"]) assert.equal(topUpRate(null,value),null);
  assert.equal(topUpRate(null,"3"),3);
  assert.equal(topUpRate(7,"3"),7);
  assert.equal(quoteMinutes(1,0,0,49,end).cents,null);
  assert.equal(quoteMinutes(2,0,0,25,end).cents,50);
});
