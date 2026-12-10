import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

function probe(inputPath: string, args: string[], onLine: (line: string) => void): Promise<void> {
  const proc = spawn("ffprobe", ["-v", "error", ...args, inputPath], { stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  createInterface({ input: proc.stdout }).on("line", onLine);
  proc.stderr.on("data", (chunk) => { err = (err + String(chunk)).slice(0, 200); });
  return new Promise((resolve, reject) => {
    proc.once("error", reject);
    proc.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffprobe failed code=${code}: ${err}`));
    });
  });
}

export async function getAudioDurationSec(inputPath: string): Promise<number> {
  let duration = 0;
  await probe(inputPath, ["-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1"], (line) => {
    duration = Number(line);
  });
  if (Number.isFinite(duration) && duration > 0) return duration;

  // Browser recordings can have audio timestamps but no container duration.
  let first = Infinity;
  let end = -Infinity;
  await probe(inputPath, ["-select_streams", "a:0", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0"], (line) => {
    const [timestamp, length] = line.split(",");
    if (!timestamp) return;
    const start = Number(timestamp);
    if (!Number.isFinite(start)) return;
    first = Math.min(first, start);
    end = Math.max(end, start + (Number(length) || 0));
  });
  if (end <= first) throw new Error("Audio has no measurable duration.");
  return end - first;
}
