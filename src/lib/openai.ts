import "./env";

type ChatMessage = { role: "system" | "user"; content: string };

// Defensive: ensure message content is valid UTF-8 when sent over the wire.
// Some ASR outputs can contain lone surrogate code units, which can lead to invalid JSON/UTF-8 downstream.
function sanitizeForJsonTransport(s: string): string {
  // Round-trip through a UTF-8 buffer. This replaces invalid sequences with U+FFFD.
  return Buffer.from(String(s), "utf8").toString("utf8");
}

type ChatOptions = {
  messages: ChatMessage[];
  temperature?: number;
};

export function minutesModel() {
  return process.env.TOKENHUB_API_KEY?.trim() ? "hy4-flash" : process.env.MINUTES_MODEL || process.env.OPENAI_MODEL || "gpt-4o-mini";
}

export async function minutesChatComplete(opts: ChatOptions): Promise<string> {
  const model = minutesModel();
  const key = process.env.TOKENHUB_API_KEY?.trim();
  if (!key) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("Missing OPENAI_API_KEY");
    return requestCompletion(opts, { apiKey, model, baseUrl: "https://api.openai.com/v1", provider: "OpenAI" });
  }

  const region = process.env.TOKENHUB_REGION || "guangzhou";
  if (region !== "guangzhou" && region !== "singapore") throw new Error("Invalid TOKENHUB_REGION");
  const baseUrl = region === "singapore" ? "https://tokenhub-intl.tencentmaas.com/v1" : "https://tokenhub.tencentmaas.com/v1";
  return requestCompletion(opts, { apiKey: key, model, baseUrl, provider: "TokenHub" });
}

async function requestCompletion(
  opts: ChatOptions,
  { apiKey, model, baseUrl, provider }: { apiKey: string; model: string; baseUrl: string; provider: "OpenAI" | "TokenHub" },
) {
  const messages = opts.messages.map((m) => ({
    ...m,
    content: sanitizeForJsonTransport(m.content),
  }));

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: opts.temperature ?? 0.2,
      messages,
      ...(provider === "TokenHub" ? { thinking: { type: "disabled" } } : {}),
    }),
  });

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${provider} error ${res.status}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error(`${provider} returned empty content`);
  return content;
}
