import { spawn } from "node:child_process";

export async function detectSpeechInRange(opts: {
  inputPath: string;
  fromSec: number;
  toSec: number;
  // If the range has >= this many seconds of detected non-silence, treat as speech.
  minNonSilenceSec?: number;
  // dB threshold for silence detect (e.g. -35dB)
  noiseDb?: number;
  // minimum silence duration to detect (sec)
  minSilenceSec?: number;
}): Promise<{ speech: boolean; nonSilenceSec: number; totalSec: number; raw: string }> {
  const from = Math.max(0, opts.fromSec);
  const to = Math.max(from + 0.05, opts.toSec);
  const totalSec = to - from;

  const noiseDb = opts.noiseDb ?? -35;
  const minSilenceSec = opts.minSilenceSec ?? 0.3;
  const minNonSilenceSec = opts.minNonSilenceSec ?? 0.8;

  const args = [
    "-hide_banner",
    "-nostats",
    "-ss",
    String(from),
    "-to",
    String(to),
    "-i",
    opts.inputPath,
    "-af",
    `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
    "-f",
    "null",
    "-",
  ];

  const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });

  let err = "";
  proc.stderr.on("data", (c) => (err += String(c)));

  const code: number = await new Promise((resolve) => proc.on("close", resolve));
  if (code !== 0 && !err) {
    return { speech: true, nonSilenceSec: totalSec, totalSec, raw: "" };
  }

  // Parse silence intervals.
  // ffmpeg prints lines like:
  //   silence_start: 12.345
  //   silence_end: 15.678 | silence_duration: 3.333
  const lines = err.split(/\r?\n/);
  let silenceTotal = 0;
  for (const line of lines) {
    const m = line.match(/silence_duration:\s*([0-9.]+)/);
    if (m) silenceTotal += Number(m[1]);
  }

  const nonSilenceSec = Math.max(0, totalSec - silenceTotal);
  const speech = nonSilenceSec >= minNonSilenceSec;

  return { speech, nonSilenceSec, totalSec, raw: err.slice(-4000) };
}
