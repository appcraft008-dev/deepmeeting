import { createHmac, timingSafeEqual } from "node:crypto";

export const meetingLinkAge = 30 * 24 * 60 * 60;

export function normalizeMeetingEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z0-9-]+$/.test(email) ? email : null;
}

export function siteOrigin() {
  return new URL(process.env.NEXTAUTH_URL || "http://localhost:4000").origin;
}

export function meetingCookieName(meetingId: string) {
  return `dm_result_${meetingId}`;
}

export function createMeetingToken(meetingId: string, email: string, expiresAt: number, secret = process.env.NEXTAUTH_SECRET) {
  if (!secret) throw new Error("Meeting links are not configured.");
  const signature = createHmac("sha256", secret)
    .update(JSON.stringify(["meeting-result", meetingId, email, expiresAt]))
    .digest("hex");
  return `${expiresAt}.${signature}`;
}

export function validMeetingToken(
  token: string | null | undefined,
  meetingId: string,
  email: string,
  now = Date.now(),
  secret = process.env.NEXTAUTH_SECRET,
) {
  const match = /^(\d{13})\.([0-9a-f]{64})$/.exec(token || "");
  if (!token || !match || !secret || Number(match[1]) <= now) return false;
  const expected = createMeetingToken(meetingId, email, Number(match[1]), secret);
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}
