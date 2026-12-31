"use client";

import billing from "./billingCopy.json";
import quota from "./quotaCopy.json";
import pro from "./meetings/[id]/proCopy.json";
import Billing from "./Billing";
import Settlement from "./Settlement";
import Link from "next/link";
import { useEffect, useState } from "react";
import { usageMonth, type AccountUsage as Usage } from "@/lib/accountUsage";
import type { Language } from "@/lib/workspaceLanguage";
import copy from "./workspaceCopy.json";
import s from "./workspace.module.css";

function duration(seconds: number) {
  const total = Math.round(seconds);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}

export default function AccountUsage({ owner, locale }: { owner: string; locale: Language }) {
  const t = copy[locale];
  const params = new URLSearchParams(location.search);
  const target = params.get("usage");
  const [month, setMonth] = useState(usageMonth(params.get("month"), new Date()) || "");
  const [data, setData] = useState<Usage>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ owner });
    if (month) params.set("month", month);
    async function load() {
      try {
        const response = await fetch("/api/usage?" + params, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const result: Usage = await response.json();
        if (!controller.signal.aborted) setData(result);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [owner, month, retry]);

  if (failed) return <div role="alert">{t.unavailable} <button className={s.link}
    onClick={() => { setFailed(false); setRetry(retry + 1); }}>{t["usage.retry"]}</button></div>;
  const current = new Date().toISOString().slice(0, 7);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const amount = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" });
  return <section className={s.usage}>
    <Billing owner={owner} locale={locale}/>
    <label>{t["usage.month"]} (UTC)
      <input type="month" placeholder="YYYY-MM" required defaultValue={month || data?.month || current}
        onBlur={event => { event.target.value = month || data?.month || current; }}
        max={data?.current ?? current} onChange={event => {
          const value = event.target.value;
          if (!event.target.validity.valid || !usageMonth(value, new Date()) || value === data?.month) return;
          setMonth(value);
          setData(undefined);
        }}/>
    </label>
    {!data ? <p role="status">{t["common.processing"]}…</p> : <>
      {data.previews && <p>{t["usage.previews"]} (UTC)　<strong>{data.previews.used} / {data.previews.limit}</strong></p>}
      <dl>
        <div><dt>{t["usage.duration"]}</dt><dd>{duration(data.seconds)}</dd></div>
        <div><dt>{t["usage.paid"]}</dt><dd>{data.paid}</dd></div>
        <div><dt>{t["usage.refunded"]}</dt><dd>{data.refunded}</dd></div>
      </dl>
      <p>{t["usage.basis"]}</p>
      {!data.items.length && !data.payments.length && <p>{t["usage.empty"]}</p>}
      <ul>{data.items.map(item => <li key={item.id} ref={el => { if (el && target === item.id) el.scrollIntoView({block:"center"}); }}>
        <Link href={"/meetings/" + item.id} className={s.link}>{item.title}</Link>
        <small>{date.format(new Date(item.created))} · {item.status.startsWith("PREVIEW_") && t["usage.preview"] + " · "}
          {item.seconds === null ? "—" : duration(item.seconds)}</small>
        <Settlement row={item} locale={locale}/>
        {!!item.trialUsed && <small>{billing[locale].trialUsed}</small>}
        {item.proCents != null && <small>{pro[locale].short} · {amount.format(item.proCents/100)}</small>}
        {item.proRefund && <Settlement locale={locale} row={{free:null,released:null,cents:item.proCents ?? null,refund:item.proRefund}}/>}
        {!!item.credit && <span>Pro · −1</span>}
        {!item.credit && !item.cents && !item.free && <span>{item.payStatus === "PAID" ? t["usage.paid"] : item.payStatus === "REFUNDED" ? t["usage.refunded"]
          : item.payStatus === "FREE" ? t["usage.free"] : t["usage.unpaid"]}</span>}
        {item.paid && <small>{t["usage.paid"]} · {date.format(new Date(item.paid))}</small>}
      </li>)}</ul>
      {data.payments.length > 0 && <>
        <h3>{t["usage.payments"]}</h3>
        <ul>{data.payments.map((payment, index) => <li key={index}>
          <Link href={"/meetings/" + payment.meetingId} className={s.link}>{payment.title}</Link>
          <small>{payment.kind === "topup" ? quota[locale].paid : payment.kind === "single" ? pro[locale].short : t["usage.paid"]} · {date.format(new Date(payment.confirmedAt))}</small>
          <span>{amount.format(payment.euroCents / 100)}</span>
        </li>)}</ul>
      </>}
    </>}
  </section>;
}
