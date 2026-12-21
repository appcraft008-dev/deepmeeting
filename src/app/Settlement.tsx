import type { Language } from "@/lib/workspaceLanguage";
import batch from "./batchCopy.json";
import copy from "./workspaceCopy.json";

export type SettlementRow = {
  free: number | null;
  released: string | null;
  cents: number | null;
  refund: "QUEUED" | "PENDING" | "REVIEW" | "SUCCEEDED" | null;
};

export default function Settlement({ row, locale }: { row: SettlementRow; locale: Language }) {
  const b = batch[locale], t = copy[locale];
  const minutes = new Intl.NumberFormat(locale, { style: "unit", unit: "minute" });
  const price = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" });
  return <>
    {!!row.free && <small>{row.released ? b.restored : t["usage.free"]} · {minutes.format(row.free)}</small>}
    {!!row.cents && <small>{row.refund === "SUCCEEDED" ? t["usage.refunded"] : row.refund ? b[row.refund] : t["usage.paid"]} · {price.format(row.cents/100)}</small>}
  </>;
}
