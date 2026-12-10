import assert from "node:assert/strict";
import test from "node:test";
import { createMeetingToken, normalizeMeetingEmail, validMeetingToken } from "../meetingLink";

test("delivery and login share a normalized single mailbox", () => {
  assert.equal(normalizeMeetingEmail(" Maya+Work@Example.test "), "maya+work@example.test");
  assert.equal(normalizeMeetingEmail("maya@example.test,other@example.test"), null);
});

test("a meeting link grants access only to its meeting and recipient until expiration", () => {
  const secret = "local-link-test-secret";
  const now = 1_800_000_000_000;
  const token = createMeetingToken("meeting-one", "maya@example.test", now + 30_000, secret);
  assert.equal(validMeetingToken(token, "meeting-one", "maya@example.test", now, secret), true);
  assert.equal(validMeetingToken(token, "meeting-two", "maya@example.test", now, secret), false);
  assert.equal(validMeetingToken(token, "meeting-one", "other@example.test", now, secret), false);
  assert.equal(validMeetingToken(token, "meeting-one", "maya@example.test", now + 30_001, secret), false);
  assert.equal(validMeetingToken(`${token}00`, "meeting-one", "maya@example.test", now, secret), false);
});
