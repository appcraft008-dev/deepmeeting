import "./env";

// Minimal OpenAI Audio Transcription client.
// Uses /v1/audio/transcriptions with verbose_json when available.

export type OpenAITranscriptionSegment = {
  startSec: number;
  endSec: number;
  text: string;
};

export async function openaiTranscribeVerbose(opts: {
  audioWav: Buffer;
  language?: string;
  model?: string;
}): Promise<{ text: string; segments: OpenAITranscriptionSegment[] }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  // Prefer a dedicated ASR model if set; fallback to whisper-1.
  const model = opts.model || process.env.OPENAI_ASR_MODEL || "whisper-1";

  // Node 18+ has global FormData/Blob
  const form = new FormData();
  const u8 = Uint8Array.from(opts.audioWav);
  const blob = new Blob([u8], { type: "audio/wav" });
  form.append("file", blob, "chunk.wav");
  form.append("model", model);

  // Ask for timestamps if supported.
  // whisper-1 supports "verbose_json" (segments). Some models ignore it.
  form.append("response_format", "verbose_json");

  if (opts.language) form.append("language", opts.language);

  const timeoutMs = Number(process.env.OPENAI_ASR_TIMEOUT_MS || 10 * 60_000);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
    signal: ac.signal,
  }).finally(() => clearTimeout(t));

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OpenAI ASR error ${res.status}: ${text.slice(0, 500)}`);
  }

  const json = (await res.json()) as {
    text?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };

  const text = String(json.text || "").trim();
  const segments = (Array.isArray(json.segments) ? json.segments : [])
    .map((s) => ({
      startSec: typeof s.start === "number" ? s.start : 0,
      endSec: typeof s.end === "number" ? s.end : 0,
      text: String(s.text || "").trim(),
    }))
    .filter((s) => s.text);

  return { text, segments };
}
