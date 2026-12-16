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

export function finishChineseMinutes(text: string) {
  const sections = text.split(/(?=^## [^\r\n]+\r?$)/m).map((section) => section.trim()).filter(Boolean);
  if (sections.some((section) => /^## (?:[一二三四五六七八九十\d]+、\s*)?行动项汇总\s*(?:\r?\n|$)/.test(section))) return text;

  const table = /^\|[ \t]*(?:#|编号|序号)[ \t]*\|[ \t]*行动项[ \t]*\|[^\r\n]+(?:\r?\n\|[^\r\n]+){2,}/m;
  const source = sections.findIndex((section) => table.test(section));
  if (source < 0) return text;

  const actionTable = table.exec(sections[source])?.[0];
  if (!actionTable || !parseMinutesBlocks(actionTable).some((block) => block.kind === "table" && block.headers.length === 4)) return text;

  const sourceText = sections[source].replace(actionTable, "").replace(/^### (?:行动项|行动项汇总)\s*$/m, "").trim();
  sections.splice(source, 1, ...(/^## [^\r\n]+$/.test(sourceText) || !sourceText ? [] : [sourceText]));
  const verification = sections.findIndex((section) => /^## (?:[一二三四五六七八九十\d]+、\s*)?待核实事项/.test(section));
  sections.splice(verification < 0 ? sections.length : verification, 0, "## 行动项汇总\n\n" + actionTable);

  const numbers = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  let position = 0;
  return sections.join("\n\n").replace(/^## (?:[一二三四五六七八九十\d]+、\s*)?(.+)$/gm, (_, heading: string) => {
    position++;
    const number = numbers[position] || (position < 20 ? "十" + numbers[position - 10] : String(position));
    return `## ${number}、${heading}`;
  });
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
