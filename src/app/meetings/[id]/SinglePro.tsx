import { useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import Icon from "../../LibraryIcon";
import { WaveMark } from "../../PageFrame";
import billing from "../../billingCopy.json";
import common from "../../launchCopy.json";
import copy from "./proCopy.json";
import styles from "./singlePro.module.css";

export type Quote = { action: "buy" | "resume" | "retry"; cents:number; seconds:number; revision:number };

export default function SinglePro({id,title,offer,compact,toggle,view,disabled,refresh}:{
  id:string; title:string; offer:Quote; compact:boolean; toggle:()=>void; view:string;
  disabled:boolean; refresh:()=>Promise<void>;
}) {
  const {locale} = useI18n();
  const ui = copy[locale];
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const price = new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"}).format(offer.cents/100);
  const duration = Math.floor(offer.seconds/60)+":"+String(Math.floor(offer.seconds%60)).padStart(2,"0");
  const buying = offer.action === "buy";
  const label = buying ? ui.generate+" · "+price : offer.action === "retry" ? ui.retry : billing[locale].resume;
  async function submit(action:string) {
    setBusy(true);
    setFailed(false);
    try {
      const key = "pro-"+id;
      if (action === "buy" || action === "resume") {
        sessionStorage.setItem(key,JSON.stringify({view,compact,y:window.scrollY,revision:offer.revision}));
      }
      const result = await fetch("/api/meetings/"+id+"/pro",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,revision:offer.revision,cents:offer.cents})});
      if (!result.ok) throw Error();
      const {url} = await result.json();
      if (url) return window.location.assign(url);
      sessionStorage.removeItem(key);
      await refresh();
    } catch {
      setFailed(true);
      await refresh();
    } finally { setBusy(false); }
  }
  const error = failed && <span role="alert">{common[locale]["status.network"]}</span>;
  return <div className={compact ? styles.compact : styles.prompt} data-pro={offer.action}>
    {!compact && buying && <><WaveMark/><span>{ui.hint}</span></>}
    <button className="dm-button" aria-haspopup={buying ? "dialog" : undefined} disabled={disabled || busy} onClick={()=>buying ? dialog.current?.showModal() : void submit(offer.action)}>{compact && buying ? <><WaveMark/>{ui.short}</> : label}</button>
    {offer.action === "resume" && <button className="dm-button" disabled={busy} onClick={()=>void submit("cancel")}>{common[locale].cancel}</button>}
    {buying && !compact && <button className={styles.toggle} onClick={toggle} aria-label={common[locale]["common.close"]}>×</button>}
    {!buying && error}
    <dialog ref={dialog} className={styles.panel} aria-labelledby="pro-heading" onCancel={e=>{if(busy)e.preventDefault();}}>
      <div>
        <header><WaveMark/><h2 id="pro-heading">{ui.generate}</h2>
          <button className={styles.toggle} disabled={busy} aria-label={common[locale]["common.close"]} onClick={()=>dialog.current?.close()}>×</button>
        </header>
        <section><strong>{title}</strong><time>{duration}</time></section>
        <ul>
          <li><Icon name="list"/><strong>{ui.chapters}</strong><small>{ui.structure}</small></li>
          <li><Icon name="user"/><strong>{ui.actions}</strong><small>{ui.owners}</small></li>
          <li><Icon name="sound"/><strong>{ui.verify}</strong><small>{ui.export}</small></li>
        </ul>
        {compact && <button className="dm-link" disabled={busy} onClick={()=>{dialog.current?.close();toggle();}}>{ui.restore}</button>}
        <footer>
          <div className={styles.total}>{ui.total}<strong>{price}</strong></div>
          <p>{ui.terms}</p>
          {error}
          <div className={styles.pay}>
            <button className="dm-button" disabled={busy} onClick={()=>dialog.current?.close()}>{common[locale].cancel}</button>
            <button className="dm-primary" disabled={disabled || busy} onClick={()=>void submit("buy")}>{ui.pay} · {price}</button>
          </div>
        </footer>
      </div>
    </dialog>
  </div>;
}
