export function eligibleForTrial(raw: unknown, maxSeconds: number) {
  const { durationSec, preview } = (raw ?? {}) as { durationSec?: unknown; preview?: boolean };
  return !preview && typeof durationSec === "number" && Number.isFinite(durationSec)
    && durationSec > 0 && durationSec <= maxSeconds;
}

export function completeTrialMinutes(text: string) {
  const chapters = text.split(/^##[ \t]+/m).slice(1);
  return chapters.length === 5 && chapters.every(chapter =>
    chapter.split("\n").slice(1).some(line => line.trim() && !line.trim().startsWith("#")));
}
