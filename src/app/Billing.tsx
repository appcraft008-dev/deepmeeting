"use client";

import { useEffect, useState } from "react";
import type { Language } from "@/lib/workspaceLanguage";
import type { BillingView, Offer } from "@/lib/billing";
import copy from "./billingCopy.json";
import workspace from "./workspaceCopy.json";
import batch from "./batchCopy.json";
import s from "./workspace.module.css";

export default function Billing({owner,locale}:{owner:string;locale:Language}) {
  const [data,setData] = useState<BillingView>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const [revision,reload] = useState(0);
  const t = copy[locale], w = workspace[locale];
  const money = new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"});
  const minutes = new Intl.NumberFormat(locale,{style:"unit",unit:"minute"});
  const date = new Intl.DateTimeFormat(locale,{dateStyle:"medium"});
  const price = (o:Offer)=>t[o.kind]+" · "+o.credits+" × Pro · "+money.format(o.cents/100);
  useEffect(()=>{
    const controller = new AbortController();
    async function verifyReturn(){
      const url = new URL(location.href);
      const id = url.searchParams.get("order");
      if (url.searchParams.get("billing")!=="return" || !id) return;
      const response = await fetch("/api/billing",{method:"POST",signal:controller.signal,
        headers:{"Content-Type":"application/json"},body:JSON.stringify({owner,action:"verify",id})});
      if (!response.ok) throw new Error();
      url.searchParams.delete("billing");
      url.searchParams.delete("order");
      history.replaceState(history.state,"",url);
    }
    verifyReturn().catch(()=>{if(!controller.signal.aborted)setError(true);})
      .then(()=>fetch("/api/billing?owner="+encodeURIComponent(owner),{cache:"no-store",signal:controller.signal}))
      .then(async r=>{
        if (!r.ok) throw new Error();
        const result = await r.json();
        if (!controller.signal.aborted) setData(result);
      }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[owner,revision]);

  async function act(action:string, fields:object={}) {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch("/api/billing",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({owner,action,...fields})});
      if(!res.ok) throw new Error();
      const {url} = await res.json();
      if (url) {
        const target = new URL(url);
        if (!["https://checkout.stripe.com","https://billing.stripe.com","https://invoice.stripe.com"].includes(target.origin)) throw new Error();
        location.assign(target.href);
      } else reload(n=>n+1);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  const problem = error && <p role="alert">{w.unavailable} <button className={s.link}
    onClick={()=>{setError(false);reload(n=>n+1);}}>{w["usage.retry"]}</button></p>;
  if (!data || (!data.quota && !data.orders.length)) return problem;
  const subscription = data.orders.find(o=>o.active && o.kind==="plan" && o.state!=="pending");
  const states: Record<string,string> = {...t,paid:w["usage.paid"],review:batch[locale].REVIEW};
  return <fieldset disabled={busy} className={s.billing}>
    <h3>{t.account} · {subscription ? t.plan+" · "+states[subscription.state] : w["usage.free"]}</h3>
    <div className={s.group}>
      {data.quota && <p>{w["usage.free"]} · {data.quota.free} / {minutes.format(data.quota.monthly)}</p>}
      {(data.orders.length>0 || data.offers.length>0) && <>
        <strong>{t.credits} · {data.balance}</strong>
        <p>{t.terms}</p>
        {data.offers.map(o=>!data.orders.some(r=>r.active && r.kind===o.kind) &&
          <button key={o.kind} className={s.link} onClick={()=>act("buy",o)}>{price(o)} →</button>)}
        {data.portal && <button className={s.link} onClick={()=>act("portal")}>{t.portal} ↗</button>}
      </>}
    </div>
    {problem}
    {data.orders.length>0 && <>
      <h3>{t.history}</h3>
      <ul>
        {data.orders.filter(o=>o.state!=="paid").map(o=><li key={o.id}>
          <strong>{price(o)}</strong><span>{states[o.state]}</span>
          <small>{date.format(new Date(o.created))}</small>
          {o.state==="pending" && data.offers.some(a=>a.kind===o.kind && a.cents===o.cents && a.credits===o.credits) &&
            <button className={s.link} onClick={()=>act("resume",{id:o.id})}>{t.resume}</button>}
        </li>)}
        {data.invoices.map(i=><li key={i.id}>
          <strong>{price(i)}</strong>
          <button className={s.link} onClick={()=>act("invoice",{id:i.id})}>{t.invoice} ↗</button>
          <small>{date.format(new Date(i.paid))}{i.expires && " – "+date.format(new Date(i.expires))}
            {i.refunded ? " · "+(i.refunded===i.cents ? w["usage.refunded"] : batch[locale].REVIEW)+" "+money.format(i.refunded/100)
              : " · "+(i.expires && Date.parse(i.expires)<=Date.now()?t.expired:t.credits+" "+i.remaining)}
            {i.held>0 && " · "+t.held+" "+i.held}</small>
        </li>)}
      </ul>
    </>}
  </fieldset>;
}
