import type { DeepgramResult } from "./deepgram";

export type Segment = {
  startSec: number;
  endSec: number;
  speakerRaw: string;
  text: string;
  language?: string;
};

export type TranscriptDoc = {
  provider: "deepgram";
  diarized: boolean;
  segments: Segment[];
  raw: unknown;
};

export function normalizeDeepgram(raw: DeepgramResult): TranscriptDoc {
  const utterances = raw.utterances || [];
  const segments: Segment[] = utterances
    .filter((u) => u && typeof u.start === "number" && typeof u.end === "number" && u.transcript)
    .map((u) => ({
      startSec: u.start,
      endSec: u.end,
      speakerRaw: `Speaker ${typeof u.speaker === "number" ? u.speaker + 1 : 1}`,
      text: u.transcript,
      language: u.language,
    }));

  return {
    provider: "deepgram",
    diarized: true,
    segments,
    raw,
  };
}
