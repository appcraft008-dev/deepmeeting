import type { EditableTranscriptSegment as Segment } from "./transcriptSegments";

export const speakerModes = ["exceptions", "always", "automatic"] as const;
export type SpeakerRow = {
  key: string;
  name: string;
  uncertain: boolean;
  sample: { startSec: number; endSec: number; text: string };
  suggestions: { name: string; evidence: string; startSec: number }[];
};
export type SpeakerReview = { token: string; outputLang?: string; rows: SpeakerRow[] };

export function reviewSpeakers({ segments, diarized, mode, names = {}, confirmed = [], attendees = [] }: {
  segments: Segment[]; diarized: boolean; mode: string;
  names?: Record<string, string>; confirmed?: string[]; attendees?: string[];
}): SpeakerRow[] {
  if (!diarized || mode === "automatic") return [];
  const speakers = new Map<string, SpeakerRow>();
  for (const [index, segment] of segments.entries()) {
    const key = segment.speakerEdited || segment.speakerRaw;
    const { startSec, endSec } = segment;
    const text = segment.text.trim();
    if (!/^Speaker [1-9]\d*$/.test(key) || !text || endSec <= startSec || startSec < 0) continue;
    const row: SpeakerRow = speakers.get(key) ?? {
      key, name: names[key] || "", uncertain: false, suggestions: [],
      sample: { startSec, endSec, text: text.slice(0, 180) },
    };
    // Only propose explicit introductions or a roster name followed by a direct reply.
    const intro = text.match(/^(?:大家好[，,。 ]*)?(?:我是|我叫)([\p{Script=Han}]{2,4})(?=[，。！,\s]|$)/u)?.[1]
      ?? text.match(/^(?:hi[, ]+)?(?:my name is|this is|I'm) ([A-Z][\p{L}'-]+(?: [A-Z][\p{L}'-]+)?)(?=[,.!]|$)/iu)?.[1];
    const previous = segments[index - 1];
    const addressed = previous && previous.speakerRaw !== key && startSec - previous.endSec <= 3 &&
      /^(?:在[，。]|是的|好的|yes\b|here\b)/i.test(text)
      ? attendees.find(name => previous.text.trim().startsWith(name) && /[?？]$/.test(previous.text.trim())) : undefined;
    const suggestion = intro || addressed;
    if (suggestion && suggestion.length <= 80 && !row.suggestions.some(s => s.name === suggestion)) {
      row.suggestions.push({ name: suggestion, evidence: (!intro && addressed ? previous.text.slice(0, 90) + " / " : "") + text.slice(0, 100),
        startSec: !intro && addressed ? previous.startSec : startSec });
    }
    speakers.set(key, row);
  }
  const rows = [...speakers.values()];
  if (!rows.length || rows.every(row => confirmed.includes(row.key))) return [];
  for (const row of rows) {
    row.uncertain = mode === "always" || !confirmed.includes(row.key) && (!row.name || row.suggestions.some(s => s.name !== row.name));
  }
  return mode === "always" || rows.some(row => row.uncertain) ? rows : [];
}

export function parseNames(rows: SpeakerRow[], value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== rows.length) return null;
  const names: Record<string, string> = {};
  for (const row of rows) {
    const raw = (value as Record<string, unknown>)[row.key];
    if (typeof raw !== "string" || raw.length > 80 || /[\r\n]/.test(raw)) return null;
    names[row.key] = raw.trim();
  }
  return names;
}
