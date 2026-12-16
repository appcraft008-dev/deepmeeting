type MinutesBlock =
  | { kind: "heading" | "subheading" | "paragraph" | "quote"; text: string }
  | { kind: "bullet"; text: string; indent?: number }
  | { kind: "table"; headers: string[]; rows: string[][] };

export function resolveMinutesEvidence(text: string, starts: number[]) {
  return text.replace(/\{\{(?:s|t):([^}]+)\}\}/g, (marker, reference: string) => {
    const index = Number(reference.replace(/^S/i, "")) - 1;
    const start = starts[index];
    return marker.startsWith("{{s:") && Number.isInteger(index) && Number.isFinite(start) && start >= 0
      ? `{{t:${start}}}`
      : "";
  });
}

function cells(line: string) {
  return line.trim().slice(1).replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

export function parseMinutesBlocks(text: string): MinutesBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: MinutesBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || /^-{3,}$/.test(line) || /^\x60{3}(?:markdown|md)?$/i.test(line)) continue;
    if (line.startsWith("|") && lines[i + 1]?.startsWith("|")) {
      const headers = cells(line);
      const separator = cells(lines[i + 1]);
      if (headers.length > 1 && headers.length === separator.length && separator.every((cell) => /^:?-{3,}:?$/.test(cell))) {
        const rows: string[][] = [];
        i++;
        while (lines[i + 1]?.startsWith("|")) {
          const row = cells(lines[i + 1]);
          if (row.length !== headers.length) break;
          rows.push(row);
          i++;
        }
        blocks.push({ kind: "table", headers, rows });
        continue;
      }
    }
    const heading = /^(#+)\s+(.+)$/.exec(line);
    if (heading) blocks.push({ kind: heading[1].length > 2 ? "subheading" : "heading", text: heading[2] });
    else if (/^[-•·]\s+/.test(line)) {
      const indent = Math.min(3, Math.floor((lines[i].length - lines[i].trimStart().length) / 2));
      blocks.push({ kind: "bullet", text: line.replace(/^[-•·]\s+/, ""), ...(indent ? { indent } : {}) });
    } else if (line.startsWith("> ")) blocks.push({ kind: "quote", text: line.slice(2) });
    else if (/[:：]$/.test(line) && line.length <= 40) blocks.push({ kind: "heading", text: line.slice(0, -1) });
    else blocks.push({ kind: "paragraph", text: line });
  }
  return blocks;
}

export function minutesEmphasis(text: string) {
  return text.split(/\*\*([^*]+)\*\*/).map((part, index) => ({ text: part, bold: index % 2 === 1 }));
}

export function formatMinutesTime(seconds: number) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function minutesExportText(text: string) {
  return text.replace(/\{\{t:(\d+(?:\.\d+)?)\}\}/g, (_, seconds: string) => `[${formatMinutesTime(Number(seconds))}]`);
}
