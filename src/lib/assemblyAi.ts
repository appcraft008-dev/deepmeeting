import { openAsBlob } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export const assemblyAiModel = "assemblyai-stt-3-7";
const origin = "https://api.eu.assemblyai.com";

type TimedText = { start: number; end: number; text: string; speaker?: string | null };
type Transcript = {
  id: string;
  status: "queued" | "processing" | "completed" | "error";
  speech_model_used?: string;
  utterances?: TimedText[] | null;
  words?: TimedText[] | null;
};

class AssemblyAiHttpError extends Error {
  constructor(readonly status: number) {
    super(`AssemblyAI HTTP ${status}`);
  }
}

export async function transcribeWithAssemblyAi(filePath: string, durationSec: number, keyterms: string[] = [], language?: string, speakerCount?: number | null) {
  const key = process.env.ASSEMBLYAI_API_KEY;
  if (!key) throw new Error("AssemblyAI is missing its API key");
  const credentials = { authorization: key };

  async function request<T>(pathname: string, init?: RequestInit): Promise<T> {
    const response = await fetch(origin + pathname, {
      ...init,
      redirect: "error",
      headers: { ...credentials, ...init?.headers },
      signal: AbortSignal.timeout(init?.body ? 240_000 : 25_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AssemblyAiHttpError(response.status);
    }
    return await response.json() as T;
  }

  const upload = await request<{ upload_url: string }>("/v2/upload", {
    method: "POST",
    body: await openAsBlob(filePath, { type: "application/octet-stream" }),
  });
  if (!upload.upload_url) throw new Error("AssemblyAI did not return an upload URL");

  const job = await request<Transcript>("/v2/transcript", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      audio_url: upload.upload_url,
      speech_models: [assemblyAiModel],
      ...(language ? { language_code: language } : { language_detection: true }),
      speaker_labels: true,
      ...(speakerCount ? { speakers_expected: speakerCount } : {}),
      ...(keyterms.length ? { keyterms_prompt: keyterms } : {}),
    }),
  });
  if (!job.id) throw new Error("AssemblyAI did not return a transcription job ID");

  let transcript = job;
  const deadline = Date.now() + 20 * 60_000;
  while (transcript.status === "queued" || transcript.status === "processing") {
    if (Date.now() >= deadline) throw new Error("AssemblyAI transcription timed out");
    await delay(3_000);
    try {
      transcript = await request<Transcript>("/v2/transcript/" + encodeURIComponent(job.id));
    } catch (error) {
      if (error instanceof AssemblyAiHttpError && error.status < 500 && error.status !== 429) throw error;
    }
  }

  if (transcript.status !== "completed") throw new Error("AssemblyAI could not transcribe the audio");
  if (transcript.speech_model_used !== assemblyAiModel) throw new Error("AssemblyAI returned an unexpected model");
  return normalizeAssemblyAi(transcript, durationSec);
}

export function normalizeAssemblyAi(transcript: Pick<Transcript, "utterances" | "words">, durationSec: number) {
  const speakers = new Map<string, number>();
  const toSeconds = (item: TimedText) => ({
    start: Math.max(0, item.start / 1000),
    end: Math.min(durationSec, item.end / 1000),
  });
  const sorted = (items: TimedText[] | null | undefined) => (items ?? [])
    .filter((item) => item.text?.trim() && Number.isFinite(item.start) && Number.isFinite(item.end))
    .sort((a, b) => a.start - b.start);

  const segments = sorted(transcript.utterances).flatMap((item) => {
    const { start, end } = toSeconds(item);
    if (start >= end) return [];
    if (item.speaker && !speakers.has(item.speaker)) speakers.set(item.speaker, speakers.size);
    const speaker = item.speaker ? speakers.get(item.speaker) : undefined;
    return [{ startSec: start, endSec: end, speakerRaw: speaker === undefined ? "Unknown speaker" : `Speaker ${speaker + 1}`, text: item.text.trim() }];
  });
  const words = sorted(transcript.words).flatMap((item) => {
    const { start, end } = toSeconds(item);
    if (start >= end) return [];
    const speaker = item.speaker ? speakers.get(item.speaker) : undefined;
    return [{ start, end, word: item.text.trim(), punctuated_word: item.text.trim(), ...(speaker === undefined ? {} : { speaker }) }];
  });
  return { segments, words, diarized: speakers.size > 0 };
}

type SpeakerSegment = { startSec: number; endSec: number; speakerRaw: string; text: string };

export function matchesSpeakerCount(segments: SpeakerSegment[], expected: number) {
  const labels = new Set(segments.map(s => s.speakerRaw));
  labels.delete("Unknown speaker");
  return labels.size === expected && isolatedSpeakerIndex(segments) < 0;
}

// A forced extra label can split a single word out of an otherwise uninterrupted sentence.
export function isolatedSpeakerIndex(segments: SpeakerSegment[]) {
  const turns = new Map<string, number>();
  for (const { speakerRaw } of segments) {
    if (speakerRaw !== "Unknown speaker") turns.set(speakerRaw, (turns.get(speakerRaw) ?? 0) + 1);
  }
  return segments.findIndex(({ speakerRaw, startSec, endSec, text }, i) => {
    const before = segments[i - 1], after = segments[i + 1];
    return turns.get(speakerRaw) === 1 && endSec - startSec < 1 && /^\p{Ll}+$/u.test(text)
      && before && after && before.speakerRaw !== "Unknown speaker" && before.speakerRaw === after.speakerRaw
      && startSec - before.endSec < 0.1 && after.startSec - endSec < 0.1
      && /\p{L}$/u.test(before.text) && /^\p{L}/u.test(after.text);
  });
}
