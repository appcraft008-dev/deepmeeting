export type Attendee = { display: string; norm: string };

export function attendeesDisplayString(attendees: unknown): string {
  if (typeof attendees === "string") return attendees;
  if (Array.isArray(attendees)) {
    return attendees
      .map((a) => {
        if (typeof a === "string") return a;
        if (a && typeof a === "object" && typeof (a as { display?: unknown }).display === "string") {
          return String((a as { display: string }).display);
        }
        return "";
      })
      .map((s) => s.trim())
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Normalize an attendee name for stable comparisons.
 * Rules:
 * - trim
 * - collapse whitespace
 * - lowercase (latin unaffected for CJK etc.)
 */
export function normalizeAttendeeName(display: string): string {
  return collapseWhitespace(display).toLowerCase();
}

/**
 * Parse a free-form attendee string into a list of {display, norm}.
 * Supports common separators in English + Chinese:
 * - comma: , ，
 * - dunhao: 、
 * - semicolon: ; ；
 * - pipe: |
 * - newlines
 *
 * Drops empty items and deduplicates by norm (keeps first occurrence).
 */
export function parseAttendees(input: string): Attendee[] {
  const raw = (input ?? "").trim();
  if (!raw) return [];

  // Split on the supported separators (one-or-more).
  const parts = raw.split(/[\n\r,，、;；|]+/g);

  const out: Attendee[] = [];
  const seen = new Set<string>();

  for (const part of parts) {
    const display = collapseWhitespace(part);
    if (!display) continue;

    const norm = normalizeAttendeeName(display);
    if (!norm) continue;

    if (seen.has(norm)) continue;
    seen.add(norm);

    out.push({ display, norm });
  }

  return out;
}
