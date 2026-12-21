export const fullMeetingStatuses = ["PAID", "FREE"];

export function hasFullResults(payStatus: string | null | undefined) {
  return payStatus === "PAID" || payStatus === "FREE";
}

export function meetingPaymentsEnabled() {
  return process.env.DEEPMEETING_PAYMENTS_ENABLED === "true";
}

export function previewDurationSeconds() {
  return Number(process.env.PREVIEW_TRANSCRIPT_SEC || 300);
}

export function meetingAudioExpiresAt(meeting: { payStatus: string; createdAt: Date; paidAt: Date | null }) {
  const start = meeting.payStatus === "FREE" ? meeting.createdAt : meeting.paidAt;
  return start ? new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000) : null;
}
