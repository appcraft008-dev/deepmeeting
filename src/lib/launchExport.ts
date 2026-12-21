import { minutesEmphasis, minutesExportText, parseMinutesBlocks } from "./minutesBlocks";
import type { EditableTranscriptSegment } from "./transcriptSegments";

export function exportLayout(params: URLSearchParams) {
  function pick(key: string, values: number[]) {
    const value = Number(params.get(key));
    return values.includes(value) ? value : values[0];
  }
  return {
    font: params.get("font") === "Times New Roman" ? "Times New Roman" : "Arial",
    paper: params.get("paper") === "Letter" ? "Letter" : "A4",
    margin: pick("margin",[16,12,20,25]),
    size: pick("size",[11,10,12,14]),
    line: pick("line",[1.15,1,1.5,2]),
    stamps: params.get("stamps") !== "0",
    pages: params.get("pages") === "1",
  };
}
export type Layout = ReturnType<typeof exportLayout>;

export function plainText(source: string) {
  return parseMinutesBlocks(minutesExportText(source)).map(block => {
    const text = block.kind === "table" ? [block.headers,...block.rows].map(row => row.join("\t")).join("\n") :
      (block.kind === "bullet" ? "• " : "") + block.text;
    return minutesEmphasis(text).map(part => part.text).join("");
  }).join("\n");
}

export function subtitles(segments: EditableTranscriptSegment[], format: "srt" | "vtt") {
  const vtt = format === "vtt";
  function time(seconds: number) {
    const ms = Math.max(0,Math.round(seconds*1000));
    const clock = [Math.floor(ms/3600000), Math.floor(ms/60000)%60, Math.floor(ms/1000)%60];
    return clock.map(n=>String(n).padStart(2,"0")).join(":") + (vtt ? "." : ",") + String(ms%1000).padStart(3,"0");
  }
  return (vtt ? "WEBVTT\n\n" : "") + segments.map((s,i) => {
    const line = [s.nameEdited || s.speakerEdited || s.speakerRaw,s.text].filter(Boolean).join(": ")
      .replace(/[\r\n]+/g," ").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    return (vtt ? "" : i+1+"\n") + time(s.startSec)+" --> "+time(s.endSec)+"\n"+line+"\n";
  }).join("\n");
}

// Export only a recognizable action table, never an unrelated meeting-info table.
export function actionCsv(minutes: string) {
  const table = parseMinutesBlocks(minutesExportText(minutes)).find(block =>
    block.kind === "table" && block.headers.some(cell =>
      /^(行动(事项|项)?|行動(事項|項)?|任务|任務|actions?|action items?|tasks?|aufgaben?|tâches?|azioni|acciones|ações|zadania|ενέργειες|задачи|アクション項目|작업)$/iu.test(cell.replaceAll("**","").trim())));
  if (table?.kind !== "table" || !table.rows.length) return "";
  const quote = (cell: string) => {
    const value = minutesEmphasis(cell).map(run=>run.text).join("");
    // Spreadsheet readers can interpret quoted cells as formulas.
    const safe = /^\s*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"','""') + '"';
  };
  return "\uFEFF" + [table.headers,...table.rows].map(row=>row.map(quote).join(",")).join("\r\n");
}
