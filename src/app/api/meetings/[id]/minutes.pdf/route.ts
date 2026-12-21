import { exportSource } from "@/lib/exportSource";
import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import { minutesEmphasis, minutesExportText, parseMinutesBlocks } from "@/lib/minutesBlocks";
import puppeteer, { type Browser } from "puppeteer-core";

// (audio retention is separate; minutes PDF can be downloaded indefinitely)
const CHROME_PATH = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInline(text: string) {
  return minutesEmphasis(text).map(({ text, bold }) => bold ? `<strong>${escapeHtml(text)}</strong>` : escapeHtml(text)).join("");
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const access = await requireMeetingAccess(req, id);
  if (!access) return new Response("not found", { status: 404 });

  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { minutes: true },
  });

  if (!meeting) return new Response("not found", { status: 404 });
  if (!hasFullResults(meeting.payStatus)) return new Response("payment required", { status: 402 });
  if (!meeting.minutes) return new Response(null,{status:409});
  const result = await exportSource(req, { ...meeting, minutes: meeting.minutes });
  if (result instanceof Response) return result;
  const { minutesText, layout } = result;
  const text = minutesExportText(minutesText);
  const content = /^#{1,4}\s/m.test(text) ? parseMinutesBlocks(text).map((block) => {
    if (block.kind === "table") {
      const headers = block.headers.map((cell) => `<th>${formatInline(cell)}</th>`).join("");
      const rows = block.rows.map((row) => `<tr>${row.map((cell) => `<td>${formatInline(cell)}</td>`).join("")}</tr>`).join("");
      return `<table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    const tag = block.kind === "heading" ? "h2" : block.kind === "subheading" ? "h3" : block.kind === "quote" ? "blockquote" : "p";
    const indent = block.kind === "bullet" && block.indent ? ` style="margin-inline-start:${block.indent}em"` : "";
    return `<${tag}${indent}>${block.kind === "bullet" ? "• " : ""}${formatInline(block.text)}</${tag}>`;
  }).join("\n") : `<pre>${escapeHtml(text)}</pre>`;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(meeting.title || "DeepMeeting")}</title>
  <style>
    body { font-family: "${layout.font}", ${layout.font === "Arial" ? "sans-serif" : "serif"}; margin: 0; overflow-wrap: anywhere; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    .meta { color: #666; font-size: 11px; margin-bottom: 18px; }
    pre { font-family: inherit; white-space: pre-wrap; font-size: ${layout.size}pt; line-height: ${layout.line}; }
    p, table, blockquote { font-size: ${layout.size}pt; line-height: ${layout.line}; }
    blockquote { margin-inline: 0; padding-inline-start: 10px; border-inline-start: 2px solid #777; }
    h2 { font-size: 1.25em; break-after: avoid; }
    h3 { font-size: 1.1em; break-after: avoid; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #ccc; padding: 5px; text-align: left; vertical-align: top; }
    th { background: #f2f2f2; }
    tr { break-inside: avoid; }
  </style>
</head>
<body>
  <h1>${escapeHtml(meeting.title || "DeepMeeting")}</h1>
  <div class="meta">Meeting ID: ${escapeHtml(meeting.id)}<br/>Meeting date: ${escapeHtml(meeting.meetingAt.toISOString())}</div>
  ${content}
</body>
</html>`;

  let browser: Browser | null = null;
  try {
    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setContent(html, { waitUntil: "networkidle0" });

    const margin = layout.margin + "mm";
    const pdf = await page.pdf({
      format: layout.paper === "Letter" ? "Letter" : "A4",
      displayHeaderFooter: layout.pages,
      headerTemplate: "<div></div>",
      footerTemplate: '<div style="font-size:9pt;width:100%;text-align:center"><span class="pageNumber"></span></div>',
      printBackground: true,
      margin: { top: margin, right: margin, bottom: margin, left: margin },
    });

    const u8 = Uint8Array.from(pdf);
    const blob = new Blob([u8], { type: "application/pdf" });

    return new Response(blob, {
      headers: {
        "content-type": "application/pdf",
        "cache-control": "private, no-store",
        "content-disposition": `attachment; filename=deepmeeting-${meeting.id}.pdf`,
      },
    });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export { GET as POST };
