import { spawn } from "node:child_process";

export async function getAudioDurationSec(inputPath: string): Promise<number> {
  const args = [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    inputPath,
  ];

  const proc = spawn("ffprobe", args, { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  proc.stdout.on("data", (c) => (out += String(c)));
  proc.stderr.on("data", (c) => (err += String(c)));

  const code: number = await new Promise((resolve) => proc.on("close", resolve));
  if (code !== 0) throw new Error(`ffprobe failed code=${code}: ${err.slice(0, 200)}`);

  const v = Number(String(out).trim());
  if (!Number.isFinite(v) || v <= 0) throw new Error(`invalid duration: ${String(out).trim()}`);
  return v;
}
