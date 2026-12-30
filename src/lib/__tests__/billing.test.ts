import { test } from "node:test";
import assert from "node:assert/strict";
import { offers } from "../billing";

test("billing requires complete test configuration and keeps the two products independent", () => {
  const old = process.env;
  try {
    process.env = { NODE_ENV:"test", NEXTAUTH_URL:"http://localhost", STRIPE_WEBHOOK_SECRET:"fixture",
      DM_TEST_PLAN_CENTS:"1000",DM_TEST_PLAN_CREDITS:"5",DM_TEST_PACK_CENTS:"700" };
    assert.deepEqual(offers(),[]);
    process.env.STRIPE_SECRET_KEY = "sk_live_disabled";
    assert.deepEqual(offers(),[]);
    process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
    assert.deepEqual(offers(),[]);
    process.env.DM_TEST_PORTAL_CONFIGURATION="bpc_fixture";
    assert.deepEqual(offers(),[{kind:"plan",cents:1000,credits:5}]);
    process.env.DM_TEST_PACK_CREDITS = "2";
    assert.equal(offers().length,2);
    for (const bad of ["0","-1","1.5","9e3"," 5","1000000000"]) {
      process.env.DM_TEST_PLAN_CREDITS = bad;
      assert.equal(offers().length,1);
    }
    process.env.DEEPMEETING_PAYMENTS_ENABLED = "true";
    assert.deepEqual(offers(),[]);
  } finally { process.env = old; }
});
