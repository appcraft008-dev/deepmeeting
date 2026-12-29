import { languages } from "./workspaceLanguage";
import type { TranscriptSeg } from "./minutesGenerate";

export type MinutesMode = "meeting" | "keynote" | "interview" | "panel";
export type MinutesDetailLevel = "short" | "detailed";

export const defaultMinutesLanguage = "auto";
export const meetingLanguages = {
  zh: "中文", en: languages.en, fr: languages.fr, de: languages.de, it: languages.it,
  es: languages.es, pt: "Português", ru: languages.ru, pl: languages.pl, el: languages.el,
  ja: languages.ja, ko: languages.ko,
};
export const minutesLanguages = { ...meetingLanguages, zh: languages["zh-CN"], "zh-Hant": languages["zh-Hant"], pt: languages["pt-BR"] };

export function isMeetingLanguage(value: unknown): value is string {
  return typeof value === "string" && (value === "auto" || Object.hasOwn(meetingLanguages, value));
}

export function minutesFallback(preference: string | undefined, locale: string) {
  if (preference && preference !== "auto" && isMinutesLanguage(preference)) return preference;
  if (locale === "zh-CN") return "zh";
  if (locale === "pt-BR") return "pt";
  return isMinutesLanguage(locale) && locale !== "auto" ? locale : "en";
}

export function isMinutesLanguage(value: unknown): value is "auto" | keyof typeof minutesLanguages {
  return typeof value === "string" && (value === "auto" || Object.hasOwn(minutesLanguages, value));
}

export type SentenceRef = {
  key: string; // stable-ish key derived from segment time + sentence index
  segIndex: number;
  sentIndex: number;
  startSec: number;
  endSec: number;
  speaker: string;
  text: string;
};

function speakerOf(s: TranscriptSeg) {
  return (s.nameEdited || s.speakerEdited || s.speakerRaw || "Speaker").trim();
}

function splitIntoSentences(text: string) {
  const t = String(text || "").trim();
  if (!t) return [];

  // Split on common sentence boundaries (EN + CJK), keep punctuation.
  const parts = t
    .replace(/\s+/g, " ")
    .split(/(?<=[\.!\?。！？])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);

  // Fallback: if no split, return whole.
  return parts.length ? parts : [t];
}

export function buildSentenceRefs(segments: TranscriptSeg[], opts?: { maxSentences?: number }) {
  const maxSentences = opts?.maxSentences ?? 400;
  const out: SentenceRef[] = [];

  for (let segIndex = 0; segIndex < segments.length; segIndex++) {
    const seg = segments[segIndex];
    const base = splitIntoSentences(seg.text);
    const who = speakerOf(seg);

    for (let sentIndex = 0; sentIndex < base.length; sentIndex++) {
      const text = base[sentIndex];
      if (!text) continue;
      const startSec = Number(seg.startSec) || 0;
      const endSec = Number(seg.endSec) || startSec;
      const key = `${startSec.toFixed(2)}-${endSec.toFixed(2)}-s${sentIndex}`;
      out.push({ key, segIndex, sentIndex, startSec, endSec, speaker: who, text });
      if (out.length >= maxSentences) return out;
    }
  }

  return out;
}

export function formatSampleForClassification(refs: SentenceRef[], maxChars = 6000) {
  // Provide a compact sample with a bit of structure.
  const lines: string[] = [];
  for (const r of refs) {
    lines.push(`[${r.startSec.toFixed(1)}-${r.endSec.toFixed(1)}] ${r.speaker}: ${r.text}`);
    if (lines.join("\n").length > maxChars) break;
  }
  return lines.join("\n").slice(0, maxChars);
}

export type MinutesJson = {
  version: 1;
  mode: MinutesMode;
  detailLevel: MinutesDetailLevel;
  sections: Array<{
    key: string;
    title: string;
    items: Array<{
      id: string;
      text: string;
      refs?: Array<{ fromSec: number; toSec: number; sentenceKeys: string[] }>;
    }>;
  }>;
  meta?: Record<string, unknown>;
};
