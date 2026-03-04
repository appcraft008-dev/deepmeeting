import "./env";

export type DeepgramUtterance = {
  start: number;
  end: number;
  speaker?: number;
  transcript: string;
  language?: string;
};

export type DeepgramWord = {
  word: string;
  punctuated_word?: string;
  start: number;
  end: number;
  confidence?: number;
  speaker?: number;
  speaker_confidence?: number;
};

export type DeepgramResult = {
  utterances?: DeepgramUtterance[];
  results?: {
    utterances?: DeepgramUtterance[];
    channels?: Array<{
      alternatives?: Array<{
        words?: DeepgramWord[];
        transcript?: string;
      }>;
    }>;
  };
};

export async function deepgramTranscribe(audio: Buffer, contentType = "application/octet-stream") {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) throw new Error("Missing DEEPGRAM_API_KEY");

  const url = new URL("https://api.deepgram.com/v1/listen");

  // Defaults (can be overridden via DEEPGRAM_LISTEN_PARAMS)
  url.searchParams.set("punctuate", "true");
  url.searchParams.set("diarize", "true");
  url.searchParams.set("utterances", "true");
  url.searchParams.set("detect_language", "true");
  url.searchParams.set("model", process.env.DEEPGRAM_MODEL || "nova-2");

  // Optional advanced overrides: JSON object of key->value.
  // Example:
  //   DEEPGRAM_LISTEN_PARAMS='{"tier":"enhanced","language":"en"}'
  try {
    const extra = process.env.DEEPGRAM_LISTEN_PARAMS;
    if (extra) {
      const obj = JSON.parse(extra) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) {
        if (v === null || typeof v === "undefined") continue;
        url.searchParams.set(k, String(v));
      }
    }
  } catch {
    // ignore parse errors; keep defaults
  }

  const maxAttempts = 3;
  const baseDelayMs = 800;

  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    // Long audio can take a while; don't abort too aggressively.
    const timeout = setTimeout(() => ctrl.abort(), 20 * 60_000); // 20 minutes

    try {
      const body: Uint8Array = new Uint8Array(audio);
      const res = await fetch(url.toString(), {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "Content-Type": contentType,
        },
        body: body as unknown as BodyInit,
        signal: ctrl.signal,
      });

      clearTimeout(timeout);

      // Retry on transient server/load errors.
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        const text = await res.text().catch(() => "");
        lastErr = new Error(`Deepgram transient ${res.status}: ${text.slice(0, 200)}`);
      } else if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`Deepgram error ${res.status}: ${text.slice(0, 500)}`);
      } else {
        const json = (await res.json()) as DeepgramResult;
        return json;
      }
    } catch (e: unknown) {
      clearTimeout(timeout);

      // AbortError / network failures are often transient.
      lastErr = e;
    }

    if (attempt < maxAttempts) {
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw new Error(`Deepgram request failed after retries: ${msg}`);
}
