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

export function normalizeAttendeeName(display: string): string {
  return collapseWhitespace(display).normalize("NFC").toLowerCase();
}

const listPrefix = /^[ \t]*(?:[-*+] +|[•●▪◦·]|[0-9０-９]+[.．][ \t]+|[0-9０-９一二三四五六七八九十]+[、)）]|[（(][0-9０-９一二三四五六七八九十]+[）)])[ \t]*/gm;

/** Parse pasted names or terms while preserving spaces within each entry. */
export function parseAttendees(input: string): Attendee[] {
  const parts = (input ?? "").replace(listPrefix, "").split(/[\r\n,，、;；|｜]+/);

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
