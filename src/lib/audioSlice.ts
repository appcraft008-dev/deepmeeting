import { spawn } from "node:child_process";

export async function ffmpegSliceToWavBuffer(opts: {
  inputPath: string;
  fromSec: number;
  toSec: number;
  sampleRate?: number;
  channels?: number;
  loudnorm?: boolean;
  seekMode?: "accurate" | "fast";
}): Promise<Buffer> {
  const { inputPath, fromSec, toSec, sampleRate = 16000, channels = 1, loudnorm = true, seekMode = "accurate" } = opts;

  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
  ];

  if (seekMode === "fast") {
    args.push("-ss", String(fromSec), "-i", inputPath, "-t", String(Math.max(0.05, toSec - fromSec)));
  } else {
    // Put -ss/-to AFTER -i for more accurate trimming (important for short gap repairs).
    args.push("-i", inputPath, "-ss", String(fromSec), "-to", String(toSec));
  }

  args.push("-ac", String(channels), "-ar", String(sampleRate));

  if (loudnorm) {
    // Speech-friendly loudness normalization.
    args.push("-af", "loudnorm=I=-16:LRA=11:TP=-1.5");
  }

  args.push(
    "-f",
    "wav",
    "pipe:1",
  );

  const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });

  const out: Buffer[] = [];
  const err: Buffer[] = [];

  child.stdout.on("data", (d) => out.push(Buffer.from(d)));
  child.stderr.on("data", (d) => err.push(Buffer.from(d)));

  const code: number = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (c) => resolve(c ?? 0));
  });

  if (code !== 0) {
    throw new Error(`ffmpeg failed (code=${code}): ${Buffer.concat(err).toString("utf8").slice(0, 500)}`);
  }

  const buf = Buffer.concat(out);
  if (buf.length < 1024) throw new Error(`ffmpeg produced too small wav (${buf.length} bytes)`);
  return buf;
}
