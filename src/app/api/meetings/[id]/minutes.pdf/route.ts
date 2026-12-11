import { hasFullResults } from "@/lib/meetingPayments";
import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/db";
import { requireMeetingAccess } from "@/lib/requireMeetingAccess";
import puppeteer, { type Browser } from "puppeteer-core";

// (audio retention is separate; minutes PDF can be downloaded indefinitely)
const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
  // NOTE: Paid users can download minutes indefinitely.

  const minutesText = meeting.minutes?.minutesText || "(minutes not ready)";

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(meeting.title || "DeepMeeting")}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Arial, sans-serif; margin: 40px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    .meta { color: #666; font-size: 11px; margin-bottom: 18px; }
    pre { white-space: pre-wrap; font-size: 12px; line-height: 1.5; }
  </style>
</head>
<body>
  <h1>${escapeHtml(meeting.title || "DeepMeeting")}</h1>
  <div class="meta">Meeting ID: ${escapeHtml(meeting.id)}<br/>Meeting date: ${escapeHtml(meeting.meetingAt.toISOString())}</div>
  <pre>${escapeHtml(minutesText)}</pre>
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
    await page.setContent(html, { waitUntil: "networkidle0" });

    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "16mm", right: "16mm", bottom: "16mm", left: "16mm" },
    });

    const u8 = Uint8Array.from(pdf);
    const blob = new Blob([u8], { type: "application/pdf" });

    return new Response(blob, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename=deepmeeting-${meeting.id}.pdf`,
      },
    });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
