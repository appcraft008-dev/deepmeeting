export type TranscriptQualitySegment = {
  startSec: number;
  endSec: number;
  text?: string;
};

export type TranscriptQualityResult = {
  ok: boolean;
  reason: string;
  metrics: {
    durationSec: number;
    segments: number;
    textChars: number;
    charsPerMin: number;
    largestGapSec: number;
    tailGapSec: number;
  };
};

function envNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

export function shouldUseChunkedAsr(opts: {
  asrMode: string;
  durationSec: number;
  paid: boolean;
}) {
  const mode = String(opts.asrMode || "deepgram").toLowerCase();
  if (mode === "whisper") return true;
  if (mode === "deepgram") {
    const minSec = envNumber("ACCURACY_CHUNKED_ASR_MIN_SEC", 20 * 60);
    return opts.paid && opts.durationSec >= minSec;
  }
  return false;
}

export function validateTranscriptCompleteness(opts: {
  durationSec: number;
  segments: TranscriptQualitySegment[];
}): TranscriptQualityResult {
  const durationSec = Math.max(0, opts.durationSec);
  const segments = opts.segments
    .filter((s) => Number.isFinite(s.startSec) && Number.isFinite(s.endSec) && s.endSec > s.startSec)
    .slice()
    .sort((a, b) => a.startSec - b.startSec);

  const textChars = segments.reduce((sum, s) => sum + String(s.text || "").trim().length, 0);
  const charsPerMin = durationSec > 0 ? textChars / Math.max(1, durationSec / 60) : 0;

  let largestGapSec = 0;
  for (let i = 1; i < segments.length; i++) {
    largestGapSec = Math.max(largestGapSec, segments[i].startSec - segments[i - 1].endSec);
  }

  const lastEndSec = segments.length ? segments[segments.length - 1].endSec : 0;
  const tailGapSec = Math.max(0, durationSec - lastEndSec);

  const metrics = {
    durationSec,
    segments: segments.length,
    textChars,
    charsPerMin,
    largestGapSec,
    tailGapSec,
  };

  const minCharsPerMin = envNumber("TRANSCRIPT_MIN_CHARS_PER_MIN", 180);
  const maxCatastrophicGapSec = envNumber("TRANSCRIPT_MAX_CATASTROPHIC_GAP_SEC", 3 * 60);
  const maxTailGapSec = envNumber("TRANSCRIPT_MAX_TAIL_GAP_SEC", 90);

  if (!segments.length) return { ok: false, reason: "no transcript segments", metrics };
  if (largestGapSec >= maxCatastrophicGapSec) {
    return { ok: false, reason: `catastrophic transcript gap ${largestGapSec.toFixed(1)}s`, metrics };
  }
  if (tailGapSec >= maxTailGapSec) {
    return { ok: false, reason: `transcript ends ${tailGapSec.toFixed(1)}s before audio`, metrics };
  }
  if (durationSec >= 20 * 60 && charsPerMin < minCharsPerMin) {
    return { ok: false, reason: `transcript density too low ${charsPerMin.toFixed(1)} chars/min`, metrics };
  }

  return { ok: true, reason: "ok", metrics };
}
