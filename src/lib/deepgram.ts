import "dotenv/config";

export type DeepgramUtterance = {
  start: number;
  end: number;
  speaker?: number;
  transcript: string;
  language?: string;
};

export type DeepgramResult = {
  utterances?: DeepgramUtterance[];
  results?: unknown;
};

export async function deepgramTranscribe(audio: Buffer, contentType = "application/octet-stream") {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) throw new Error("Missing DEEPGRAM_API_KEY");

  const url = new URL("https://api.deepgram.com/v1/listen");
  url.searchParams.set("punctuate", "true");
  url.searchParams.set("diarize", "true");
  url.searchParams.set("utterances", "true");
  url.searchParams.set("detect_language", "true");
  // Reasonable default; can be made configurable
  url.searchParams.set("model", "nova-2");

  const res = await fetch(url.toString(), {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": contentType,
    },
    body: audio,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Deepgram error ${res.status}: ${text.slice(0, 500)}`);
  }

  const json = (await res.json()) as DeepgramResult;
  return json;
}
