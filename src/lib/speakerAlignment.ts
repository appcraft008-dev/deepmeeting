import { execFile } from "node:child_process";
import path from "node:path";
import { isolatedSpeakerIndex, matchesSpeakerCount, type normalizeAssemblyAi } from "./assemblyAi";

type Transcript = ReturnType<typeof normalizeAssemblyAi>;
type Unit = { start: number; end: number; speaker: number; last: number };

// Use the original punctuation and pause boundaries. Never pass transcript text to the model.
export function speakerUnits(input: Transcript, expected: number): Unit[] | null {
  const { words, segments } = input;
  if (!words.length || words.map(w => w.punctuated_word).join(" ") !== segments.map(s => s.text).join(" ")) return null;
  const fragment = segments[isolatedSpeakerIndex(segments)];
  const units: Unit[] = [];
  for (const [i, word] of words.entries()) {
    const prev = units.at(-1);
    const speaker = fragment && word.speaker !== undefined && fragment.speakerRaw === "Speaker " + (word.speaker + 1)
      && word.start >= fragment.startSec && word.end <= fragment.endSec
      ? prev?.speaker : word.speaker;
    if (speaker === undefined) return null;
    if (prev && prev.speaker === speaker && word.start - prev.end <= 0.6 &&
        !/[.?!。！？]["’”]?$/.test(words[i - 1].punctuated_word)) {
      prev.last = i;
      prev.end = word.end;
    } else {
      units.push({ start: word.start, end: word.end, speaker, last: i });
    }
  }
  return new Set(units.map(u => u.speaker)).size === expected - 1 ? units : null;
}

export function applySpeakerSplit(input: Transcript, units: Unit[], indices: number[], expected: number): Transcript | null {
  if (!indices.length || indices.some(i => !Number.isInteger(i) || !units[i])) return null;
  const source = units[indices[0]].speaker;
  if (indices.some(i => units[i].speaker !== source)) return null;
  const moved = new Set(indices);
  const labels = new Set(units.map(u => u.speaker));
  let extra = 0;
  while (labels.has(extra)) extra++;
  const segments: Transcript["segments"] = [];
  const words: Transcript["words"] = [];
  for (const [i, unit] of units.entries()) {
    const speaker = moved.has(i) ? extra : unit.speaker;
    const speakerRaw = "Speaker " + (speaker + 1);
    while (words.length <= unit.last) {
      const word = input.words[words.length];
      words.push({ ...word, speaker });
      const prev = segments.at(-1);
      if (prev?.speakerRaw === speakerRaw && word.start - prev.endSec < 1.5) {
        prev.text += " " + word.punctuated_word;
        prev.endSec = word.end;
      } else {
        segments.push({ startSec: word.start, endSec: word.end, speakerRaw, text: word.punctuated_word });
      }
    }
  }
  if (!matchesSpeakerCount(segments, expected)) return null;
  // Only the two voices being split need repeated evidence. Preserve other brief interventions.
  for (const n of [source, extra]) {
    const samples = segments.filter(s => s.speakerRaw === "Speaker " + (n + 1) && s.endSec - s.startSec >= 2);
    if (samples.length < 2) return null;
  }
  return { segments, words, diarized: true };
}

export async function recoverSpeakerTurns(file: string, input: Transcript, count: number) {
  const root = process.env.SPEAKER_MODEL_DIR;
  if (!root || !input.words.length || input.words.at(-1)!.end > 3600) return null;
  const units = speakerUnits(input, count);
  if (!units) return null;
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = execFile(path.join(root, "bin/python"), ["scripts/speaker-turns.py", root, file], {
      env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV }, timeout: 600_000, killSignal: "SIGKILL",
    }, (error, output) => error ? reject(error) : resolve(output));
    child.stdin!.on("error", reject);
    child.stdin!.end(JSON.stringify(units.map(u => [u.start, u.end, u.speaker])));
  });
  return applySpeakerSplit(input, units, JSON.parse(stdout), count);
}
