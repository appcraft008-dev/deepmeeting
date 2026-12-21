import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { meetingPaymentsEnabled } from "@/lib/meetingPayments";
import { dailyPreviewLimit, previewDay, usageMonth, usageSummary, type AccountUsage, type UsageRow } from "@/lib/accountUsage";

export async function GET(request: Request) {
  const userId = (await auth())?.user?.id;
  const params = new URL(request.url).searchParams;
  if (!userId || params.get("owner") !== userId) return new Response(null, { status: 401 });
  const now = new Date();
  const month = usageMonth(params.get("month"), now);
  if (!month) return new Response(null, { status: 400 });

  // Extract only timing metadata. SQLite stores both ISO timestamps and legacy epoch milliseconds.
  const rows = await prisma.$queryRaw<UsageRow[]>`
    SELECT m.id, m.title, m.status, m.payStatus,
      strftime('%Y-%m-%dT%H:%M:%SZ', CASE WHEN typeof(m.createdAt) = 'integer'
        THEN datetime(m.createdAt / 1000, 'unixepoch') ELSE m.createdAt END) AS created,
      strftime('%Y-%m-%dT%H:%M:%SZ', CASE WHEN typeof(m.paidAt) = 'integer'
        THEN datetime(m.paidAt / 1000, 'unixepoch') ELSE m.paidAt END) AS paid,
      CAST(CASE WHEN json_extract(t.rawJson, '$.preview') = 1
        THEN json_extract(t.rawJson, '$.previewSec')
        ELSE json_extract(t.rawJson, '$.durationSec') END AS REAL) AS seconds
    FROM Meeting m LEFT JOIN Transcript t ON t.meetingId = m.id
    WHERE m.userId = ${userId} AND substr(created, 1, 7) = ${month}
      AND (t.id IS NOT NULL OR m.payStatus IN ('PAID', 'REFUNDED'))
    ORDER BY created DESC, m.id DESC
  `;
  const previews = meetingPaymentsEnabled() ? {
    used: await prisma.meeting.count({ where: { userId, previewUsedAt: previewDay(now) } }),
    limit: dailyPreviewLimit,
  } : null;
  const result: AccountUsage = { month, current: now.toISOString().slice(0, 7), previews, ...usageSummary(rows) };
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
