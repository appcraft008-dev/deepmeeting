import { minutesChatComplete } from "./openai";

// Best-effort language detector for product UX (display + minutes language).
// Returns a BCP-47-ish short code (e.g. en, zh, es, fr, de) or "auto".
export async function detectLangFromText(text: string): Promise<string> {
  const t = String(text || "").trim();
  if (!t) return "auto";

  // Cheap heuristic for CJK.
  if (/\p{Script=Han}/u.test(t)) return "zh";

  // LLM fallback (small prompt). Keep it strict.
  const system =
    "You are a language detector. Return ONLY a short ISO 639-1 language code like en, es, fr, de, pt, it, nl, sv, no, da, fi, pl, cs, tr, el, hu, ro, sk, sl, hr, bg, ru, uk, ar, he, hi, th, vi, id, ms, ja, ko, zh. If unsure, return auto.";
  const user = `Detect the primary language of the following text.\n\nTEXT:\n${t.slice(0, 1200)}`;

  const out = (await minutesChatComplete({ messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0 }))
    .trim()
    .toLowerCase();

  const m = out.match(/^[a-z]{2}(-[a-z0-9]+)?$/i);
  return m ? m[0].slice(0, 2) : "auto";
}
