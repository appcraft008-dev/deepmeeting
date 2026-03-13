import "./env";

type ChatMessage = { role: "system" | "user"; content: string };

// Defensive: ensure message content is valid UTF-8 when sent over the wire.
// Some ASR outputs can contain lone surrogate code units, which can lead to invalid JSON/UTF-8 downstream.
function sanitizeForJsonTransport(s: string): string {
  // Round-trip through a UTF-8 buffer. This replaces invalid sequences with U+FFFD.
  return Buffer.from(String(s), "utf8").toString("utf8");
}

export async function openaiChatComplete(opts: {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
}): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const model = opts.model || process.env.OPENAI_MODEL || "gpt-4o-mini";

  const messages = opts.messages.map((m) => ({
    ...m,
    content: sanitizeForJsonTransport(m.content),
  }));

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: opts.temperature ?? 0.2,
      messages,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OpenAI error ${res.status}: ${text.slice(0, 500)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenAI returned empty content");
  return content;
}
