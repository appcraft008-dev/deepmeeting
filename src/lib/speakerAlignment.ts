import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { matchesSpeakerCount, type normalizeAssemblyAi } from "./assemblyAi";

type Transcript = ReturnType<typeof normalizeAssemblyAi>;
type Turn = { start: number; end: number; speaker: number };

export function alignSpeakerTurns(input: Transcript, turns: Turn[], expected: number): Transcript | null {
  if (!input.words.length || !turns.length) return null;
  const text = input.segments.map(s => s.text).join(" ");
  if (input.words.map(w => w.punctuated_word).join(" ") !== text) return null;
  for (const [i, turn] of turns.entries()) {
    if (!Number.isFinite(turn.start) || !Number.isFinite(turn.end) || turn.start >= turn.end ||
        !Number.isInteger(turn.speaker) || turn.speaker < 0 || (i && turn.start < turns[i - 1].end)) return null;
  }

  const speakers = new Map<number, number>();
  const segments: Transcript["segments"] = [];
  const words: Transcript["words"] = [];
  const sourceVotes = new Map<number, Map<number, number>>();
  let i = 0;
  for (const word of input.words) {
    const mid = (word.start + word.end) / 2;
    while (i + 1 < turns.length && mid >= (turns[i].end + turns[i + 1].start) / 2) i++;
    const turn = turns[i];
    if (mid < turn.start - 1 || mid > turn.end + 1) return null;
    if (!speakers.has(turn.speaker)) speakers.set(turn.speaker, speakers.size);
    const speaker = speakers.get(turn.speaker)!;
    if (word.speaker !== undefined) {
      const votes = sourceVotes.get(speaker) ?? new Map<number, number>();
      votes.set(word.speaker, (votes.get(word.speaker) ?? 0) + 1);
      sourceVotes.set(speaker, votes);
    }
    const speakerRaw = "Speaker " + (speaker + 1);
    words.push({ ...word, speaker });
    const prev = segments.at(-1);
    if (prev?.speakerRaw === speakerRaw && word.start - prev.endSec < 1.5) {
      prev.text += " " + word.punctuated_word;
      prev.endSec = word.end;
    } else {
      segments.push({ startSec: word.start, endSec: word.end, speakerRaw, text: word.punctuated_word });
    }
  }
  if (!matchesSpeakerCount(segments, expected)) return null;
  // A matching cluster count alone cannot establish that a voice is distinct.
  for (let n = 1; n <= expected; n++) {
    const samples = segments.filter(s => s.speakerRaw === "Speaker " + n && s.endSec - s.startSec >= 2);
    if (samples.length < 2) return null;
    // Allow splitting one source voice, but reject a cluster mixing several established voices.
    const votes = [...(sourceVotes.get(n - 1)?.values() ?? [])];
    if (!votes.length || Math.max(...votes) < 0.75 * votes.reduce((a, b) => a + b, 0)) return null;
  }
  return { segments, words, diarized: true };
}

export async function recoverSpeakerTurns(file: string, input: Transcript, count: number) {
  const root = process.env.SPEAKER_MODEL_DIR;
  // The local model decodes PCM in memory. Keep the existing rollback for longer recordings.
  if (!root || !input.words.length || input.words.at(-1)!.end > 3600) return null;
  const { stdout } = await promisify(execFile)(path.join(root, "bin/python"), [
    "scripts/speaker-turns.py", root, file,
  ], { env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV }, timeout: 600_000, killSignal: "SIGKILL" });
  return alignSpeakerTurns(input, JSON.parse(stdout), count);
}
