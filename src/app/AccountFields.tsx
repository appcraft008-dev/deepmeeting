"use client";

import { useEffect, useState, type ReactNode } from "react";
import { signIn, useSession } from "next-auth/react";
import type { Language } from "@/lib/workspaceLanguage";
import { minutesTemplates, exportTemplates, cleanTerms, type Contact } from "@/lib/accountSettings";
import { parseAttendees } from "@/lib/attendees";
import settings from "./settingsCopy.json";
import launch from "./launchCopy.json";
import share from "./share/shareCopy.json";
import s from "./workspace.module.css";

type Directory = { owner: string; contacts: Contact[]; glossary: string; google: boolean };

function useDirectory(owner?: string) {
  const [data, setData] = useState<Directory>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    fetch("/api/preferences", { signal: controller.signal, cache: "no-store" })
      .then(r => r.json()).then(value => {
        if (value.owner !== owner) throw new Error();
        if (!controller.signal.aborted) setData(value);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [owner]);
  return { data: data?.owner === owner ? data : undefined, setData, failed };
}

export function AttendeePicker({locale, value, change}: {
  locale: Language; value: string; change: (value: string) => void;
}) {
  const {data: session} = useSession();
  const {data} = useDirectory(session?.user?.id);
  if (!data?.contacts.length) return null;
  const title = settings[locale].contacts;
  return <select className="dm-field" aria-label={title} value="" onChange={e => {
    const next = parseAttendees(value + "\n" + e.target.value).map(a => a.display).join(", ");
    if (next.length <= 2000) change(next);
  }}>
    <option value="" disabled>{title}</option>
    {data.contacts.map(({name,alias,team},i) => <option key={i} value={name}>{[name,alias,team].filter(Boolean).join(" · ")}</option>)}
  </select>;
}

export function Avatar({name}: {name: string}) {
  const {data} = useSession();
  const image = data?.user?.image;
  return image?.startsWith("data:image/webp;base64,")
    ? <b style={{backgroundImage:"url("+image+")",backgroundSize:"cover"}} />
    : <b>{Array.from(name)[0]?.toUpperCase()}</b>;
}

export default function AccountFields({section,locale,children}: {children?: ReactNode; section: "profile"|"ai"|"privacy"; locale: Language}) {
  const {data: session, update} = useSession();
  const user = session?.user;
  const {data,setData,failed} = useDirectory(user?.id);
  const [instructions,setInstructions] = useState(user?.customInstructions ?? "");
  const [state,setState] = useState<"busy"|"saved"|"error">();
  const t = settings[locale], l = launch[locale];
  if (!user || !data) return failed ? <p role="alert">{share[locale].error}</p> : null;

  async function save(key: string, value: unknown) {
    if (!data) return;
    setState("busy");
    try {
      const result = await fetch("/api/preferences" + (key === "image" ? "/avatar" : ""), {
        method:"PUT",
        ...(key === "image" ? { headers: {"x-owner":data.owner, "Content-Type":value instanceof File ? value.type : "application/x-remove-avatar"},
          body: value instanceof File ? value : null } : {
          headers: {"Content-Type":"application/json"}, body: JSON.stringify({owner:data.owner,[key]:value}),
        }),
      });
      if (!result.ok) throw new Error();
      if (key === "disconnectGoogle") setData({...data,google:false});
      else if (key === "glossary") setData({...data,glossary:cleanTerms(data.glossary)!});
      else if (key !== "contacts") await update();
      setState("saved");
    } catch { setState("error"); }
  }

  return <fieldset className={s.preferences} disabled={state==="busy"}>
    {section==="profile" && <div className={s.group}>
      <label>{t.avatar} · PNG / JPG / WebP ≤ 5 MB
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const file = e.target.files?.[0];
          if (file) void save("image",file);
          e.target.value="";
        }}/>
      </label>
      {user.image && <button onClick={()=>save("image",null)}>{t.remove} · {t.avatar}</button>}
      <p>{t.methods} · {t.mailCode}</p>
      {data.google ? <button disabled={!user.emailVerified} onClick={()=>window.confirm(t.disconnect+"?") && save("disconnectGoogle",true)}>{t.disconnect}</button>
        : user.googleAvailable && <button onClick={()=>signIn("google",{callbackUrl:"/?settings=1"})}>{t.connect}</button>}
    </div>}
    {section==="ai" && <>
      <div className={s.group}>
        <label>{t.template}<select name="minutesTemplate" value={user.minutesTemplate} onChange={e=>save("minutesTemplate",e.target.value)}>
          {minutesTemplates.filter(key=>key!=="custom" || user.customInstructions).map(key=><option key={key} value={key}>{t[key]}</option>)}
        </select></label>
      </div>
      <details className={s.group}>
        <summary>{t.glossary} · {parseAttendees(data.glossary).length}</summary>
        <small>{t.hint}</small>
        <textarea className="dm-field" name="glossary" aria-label={t.glossary} rows={4} maxLength={2000}
          value={data.glossary} onChange={e=>{setState(undefined);setData({...data,glossary:e.target.value});}}/>
        <button onClick={()=>save("glossary",data.glossary)}>{l.save} · {t.glossary}</button>
      </details>
      {children}
      <details className={s.group}>
        <summary>{t.contacts} · {data.contacts.length}</summary>
        {data.contacts.map((person,i)=><div className={s.person} key={i}>
          {(["name","alias","team"] as const).map(field=><input key={field} name={field} maxLength={80}
            aria-label={field==="name"?l.profileName:t[field]} placeholder={field==="name"?l.profileName:t[field]}
            value={person[field]} onChange={e=>{
              setState(undefined);
              setData({...data,contacts:data.contacts.map((p,j)=>i===j?{...p,[field]:e.target.value}:p)});
            }}/>)}
          <button onClick={()=>{setState(undefined);setData({...data,contacts:data.contacts.filter((_,j)=>i!==j)});}}>{t.remove}</button>
        </div>)}
        <button disabled={data.contacts.length>=100} onClick={()=>{setState(undefined);setData({...data,contacts:[...data.contacts,{name:"",alias:"",team:""}]});}}>+ {t.add}</button>
        <button onClick={()=>save("contacts",data.contacts)}>{l.save} · {t.contacts}</button>
      </details>
      <h3>{t.templates}</h3>
      <div className={s.group}>
        <label>{t.custom}
          <textarea className="dm-field" name="customInstructions" rows={3} maxLength={200} value={instructions}
            onChange={e=>{setState(undefined);setInstructions(e.target.value);}}/>
        </label>
        <button disabled={instructions.trim()===(user.customInstructions ?? "")}
          onClick={()=>save("customInstructions",instructions)}>{l.save} · {t.custom}</button>
        {user.customInstructions && <button onClick={()=>{setInstructions("");void save("customInstructions","");}}>{t.remove}</button>}
        <label>{t.layout}<select name="exportTemplate" value={user.exportTemplate} onChange={e=>save("exportTemplate",e.target.value)}>
          {exportTemplates.filter(key=>key!=="custom" || user.customLayout).map(key=><option key={key} value={key}>{l[`export.${key}`]}</option>)}
        </select></label>
        {user.customLayout && <button onClick={()=>save("customLayout","")}>{t.remove} · {l["export.custom"]}</button>}
      </div>
    </>}
    {section==="privacy" && <>
      <h3>{t.notifications}</h3>
      <div className={s.group}>
        <label>{t.notify}<input type="checkbox" name="notifyReady" checked={!!user.notifyReady}
          disabled={!user.emailVerified} onChange={e=>save("notifyReady",e.target.checked)}/></label>
      </div>
      {children}
      <div className={s.group}>
        <label>{t.access}<select name="publicDefault" value={user.publicAvailable && user.publicDefault?"public":"restricted"}
          onChange={e=>save("publicDefault",e.target.value==="public")}>
          <option value="restricted">{t.restricted}</option>
          {user.publicAvailable && <option value="public">{share[locale].public}</option>}
        </select></label>
        <label>{share[locale].allow}<input type="checkbox" name="downloadDefault" checked={!!user.downloadDefault}
          onChange={e=>save("downloadDefault",e.target.checked)}/></label>
      </div>
      <h3>{t.manageData}</h3>
      <div className={s.group}>
        <button onClick={()=>{
          const link = document.createElement("a");
          link.href = URL.createObjectURL(new Blob([JSON.stringify({profile:user,...data},null,2)],{type:"application/json"}));
          link.download = "deepmeeting-account.json";
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),1000);
        }}>{t.data}</button>
      </div>
    </>}
    {state==="error" && <p role="alert">{share[locale].error}</p>}
    {state==="saved" && <p role="status">{t.saved}</p>}
  </fieldset>;
}
