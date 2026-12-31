import type { SettlementRow } from "../app/Settlement";
export const dailyPreviewLimit = 3;

export function previewDay(now: Date) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { gte: new Date(start), lt: new Date(start + 86400000) };
}

export function usageMonth(value: string | null, now: Date) {
  const current = now.toISOString().slice(0, 7);
  if (value === null) return current;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value <= current ? value : null;
}

type Usage = { proCents?: number | null; proRefund?: SettlementRow["refund"]; cents?: number | null; refund?: SettlementRow["refund"]; credit?: number; status: string; payStatus: string; seconds: number | null };
export type UsageRow = Usage & SettlementRow & { trialUsed?: number; id: string; title: string; created: string; paid: string | null };

export function usageSummary<T extends Usage>(rows: T[]) {
  let total = 0, paid = 0, refunded = 0;
  const items = rows.map(row => {
    const complete = ["DONE", "BRIEF_READY", "PREVIEW_DONE", "PREVIEW_EXPIRED"].includes(row.status);
    const seconds = complete && row.seconds !== null && row.seconds > 0 && Number.isFinite(row.seconds)
      ? row.seconds : null;
    total += seconds ?? 0;
    if (row.payStatus === "PAID" || (row.payStatus === "FREE" &&
        ((row.cents && row.refund !== "SUCCEEDED") || (row.proCents && row.proRefund !== "SUCCEEDED")))) paid++;
    if (row.payStatus === "REFUNDED" || row.refund === "SUCCEEDED" || row.proRefund === "SUCCEEDED") refunded++;
    return { ...row, seconds };
  });
  return { seconds: Math.round(total), paid, refunded, items };
}

export type AccountUsage = ReturnType<typeof usageSummary<UsageRow>> & {
  payments: { kind: "single" | "topup" | "legacy"; meetingId: string; title: string; euroCents: number; confirmedAt: string }[];
  month: string;
  current: string;
  previews: { used: number; limit: number } | null;
};
