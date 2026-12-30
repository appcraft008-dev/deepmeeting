import Link from "next/link";
import { useState } from "react";
import type { Language } from "@/lib/workspaceLanguage";
import { Brand } from "./PageFrame";
import copy from "./workspaceCopy.json";
import library from "./my-meetings/libraryCopy.json";
import { Avatar } from "./AccountFields";
import Icon from "./LibraryIcon";
import s from "./workspace.module.css";

export default function WorkspaceNav({ mobile, locale, account, folders, onCreate, onAccount, onFolder, onHome, onNewFolder }: {
  mobile?: boolean; locale: Language; account?: string | null; folders: string[];
  onCreate: () => void; onAccount: () => void;
  onFolder?: (path: string) => void; onHome?: () => void; onNewFolder?: () => void;
}) {
  const [compact, setCompact] = useState(false);
  const t = copy[locale], l = library[locale];
  const roots = [...new Set(folders.map(path => path.split("/")[0]).filter(Boolean))].sort();
  const nav = <>
    <div className={s.logo}><Brand />
      <button aria-label={compact ? l.expand : l.collapse} onClick={() => setCompact(!compact)}><Icon name="panel" /></button>
    </div>
    <button className={s.primary} title={t["common.create"]} onClick={onCreate}><Icon name="plus"/><span>{t["common.create"]}</span></button>
    <Link href="/" title={t["common.home"]} aria-current={onHome ? "page" : undefined}
      onClick={onHome ? e => { e.preventDefault(); onHome(); } : undefined}><Icon name="home"/><span>{t["common.home"]}</span></Link>
    <Link href="/my-meetings" title={t["common.library"]} aria-current={onFolder ? "page" : undefined}
      onClick={onFolder ? e => { e.preventDefault(); onFolder(""); } : undefined}><Icon name="library"/><span>{t["common.library"]}</span></Link>
    {account && <div className={s.folders}>
      <div>{l["common.folders"]}
        {onNewFolder ? <button aria-label={l["library.folder"]} onClick={onNewFolder}><Icon name="plus"/></button>
          : <Link aria-label={l["library.folder"]} href="/my-meetings?newFolder=1"><Icon name="plus"/></Link>}
      </div>
      {roots.map(path => <Link key={path} href={"/my-meetings?folder="+encodeURIComponent(path)}
        onClick={onFolder ? e=>{e.preventDefault();onFolder(path);} : undefined}><Icon name="folder"/><span>{path}</span></Link>)}
    </div>}
    {account ? <button className={s.account} onClick={onAccount} title={account}>
      <Avatar name={account}/><span>{account}</span><Icon name="down"/>
    </button> : <Link className={s.account} href="/signin?callbackUrl=%2Fmy-meetings" title={l.signIn}><Icon name="home"/><span>{l.signIn}</span></Link>}
  </>;
  if (mobile) return <nav className={s.sidebar}>{nav}</nav>;
  return <aside className={s.sidebar} data-compact={compact}>{nav}</aside>;
}
