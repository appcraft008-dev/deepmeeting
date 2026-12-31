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
    SELECT m.id, m.title, m.status, m.payStatus, CAST(c.completedAt IS NOT NULL AS REAL) AS credit, CAST(a.free AS REAL) AS free, CAST(a.releasedAt AS TEXT) AS released,
      CASE WHEN m.trialState = 'PRO_REFUND' THEN NULL ELSE r.state END AS refund,
      CASE WHEN m.trialState = 'PRO_REFUND' THEN r.state END AS proRefund,
      CAST(pc.euroCents AS REAL) AS proCents, CAST(pt.usedAt IS NOT NULL AS REAL) AS trialUsed,
      CAST(COALESCE(CASE WHEN m.trialState IS NOT 'PRO_REFUND' THEN r.cents END, CASE WHEN a.paidAt IS NOT NULL THEN a.cents END) AS REAL) AS cents,
      strftime('%Y-%m-%dT%H:%M:%SZ', CASE WHEN typeof(m.createdAt) = 'integer'
        THEN datetime(m.createdAt / 1000, 'unixepoch') ELSE m.createdAt END) AS created,
      strftime('%Y-%m-%dT%H:%M:%SZ', CASE WHEN typeof(m.paidAt) = 'integer'
        THEN datetime(m.paidAt / 1000, 'unixepoch') ELSE m.paidAt END) AS paid,
      CAST(CASE WHEN json_extract(t.rawJson, '$.preview') = 1
        THEN json_extract(t.rawJson, '$.previewSec')
        ELSE json_extract(t.rawJson, '$.durationSec') END AS REAL) AS seconds
    FROM Meeting m LEFT JOIN Transcript t ON t.meetingId = m.id
    LEFT JOIN Transcription a ON a.meetingId=m.id
    LEFT JOIN MeetingRefund r ON r.meetingId=m.id
    LEFT JOIN MeetingCheckout pc ON pc.meetingId=m.id AND pc.sessionId=m.stripeSessionId
      AND pc.confirmedAt IS NOT NULL AND m.payStatus='FREE'
    LEFT JOIN ProTrial pt ON pt.meetingId=m.id AND pt.userId=m.userId
    LEFT JOIN CreditUse c ON c.meetingId=m.id
    WHERE m.userId = ${userId} AND substr(created, 1, 7) = ${month}
      AND (a.month IS NOT NULL OR t.id IS NOT NULL OR m.payStatus IN ('PAID', 'REFUNDED'))
    ORDER BY created DESC, m.id DESC
  `;
  const previews = meetingPaymentsEnabled() ? {
    used: await prisma.meeting.count({ where: { userId, previewUsedAt: previewDay(now) } }),
    limit: dailyPreviewLimit,
  } : null;
  // Payment month can differ from meeting creation month. Only show verified amounts.
  const start = new Date(month + "-01T00:00:00Z");
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const receipts = await prisma.meetingCheckout.findMany({
    where: { meeting: { userId }, confirmedAt: { gte: start, lt: end }, euroCents: { not: null } },
    orderBy: { confirmedAt: "desc" },
    select: { meetingId: true, meeting: { select: { title: true, payStatus: true } }, euroCents: true, confirmedAt: true },
  });
  const topups = await prisma.transcription.findMany({
    where: { userId, paidAt: { gte: start, lt: end }, cents: { not: null } },
    select: { meetingId: true, meeting: { select: { title: true } }, cents: true, paidAt: true },
  });
  const result: AccountUsage = {
    month, current: now.toISOString().slice(0, 7), previews, ...usageSummary(rows),
    payments: [
      ...receipts.map(r => ({
        kind: r.meeting.payStatus === "FREE" ? "single" as const : "legacy" as const,
        meetingId: r.meetingId, title: r.meeting.title, euroCents: r.euroCents!, confirmedAt: r.confirmedAt!.toISOString(),
      })),
      ...topups.map(t => ({
        kind: "topup" as const, meetingId: t.meetingId, title: t.meeting.title,
        euroCents: t.cents!, confirmedAt: t.paidAt!.toISOString(),
      })),
    ].sort((a,b) => b.confirmedAt.localeCompare(a.confirmedAt)),
  };
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
