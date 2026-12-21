import { hasFullResults } from "./meetingPayments";

export const partialMinutesRequested = "PARTIAL_MINUTES_REQUESTED";
export const partialMinutesProcessing = "PARTIAL_SUMMARIZING";
export const partialMinutesFailure = "; partial minutes could not be generated";

export function getPartialTranscript(meeting: {
  status: string;
  trialState?: string | null;
  error: string | null;
  payStatus: string;
  transcript?: { rawJson: unknown } | null;
}) {
  if (
    (meeting.trialState && meeting.trialState !== "USED") ||
    !["ERROR", partialMinutesRequested, partialMinutesProcessing].includes(meeting.status) ||
    !meeting.error?.startsWith("transcript quality gate failed:") ||
    !hasFullResults(meeting.payStatus)
  ) return null;

  const raw = meeting.transcript?.rawJson as {
    preview?: boolean;
    segments?: Array<{ endSec?: number; text?: string }>;
  } | null;
  if (raw?.preview === true || !Array.isArray(raw?.segments)) return null;
  const lastEndSec = raw.segments.reduce((last, segment) =>
    typeof segment?.endSec === "number" && Number.isFinite(segment.endSec) && typeof segment.text === "string" && segment.text.trim()
      ? Math.max(last, segment.endSec) : last, 0);
  if (!lastEndSec) return null;

  const gap = meeting.error.match(/transcript ends (\d+(?:\.\d+)?)s before audio/)?.[1];
  return { lastEndSec, tailGapSec: gap ? Number(gap) : null };
}
