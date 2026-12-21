"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { useI18n } from "@/lib/i18n";
import { languages, type Language } from "@/lib/workspaceLanguage";
import copy from "./workspaceCopy.json";

export default function LanguageToggle() {
  const { locale, setLang } = useI18n();
  const { data: session, status, update } = useSession();
  const [saving,setSaving] = useState(false);
  const [failed,setFailed] = useState(false);

  async function change(language: Language) {
    setFailed(false);
    if (!session?.user?.id) return setLang(language);
    setSaving(true);
    try {
      const result = await fetch("/api/preferences", {
        method:"PUT", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({owner:session.user.id,language}),
      });
      if (!result.ok) throw new Error();
      setLang(language);
      await update();
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }

  return <div className="min-w-0">
    <select className="dm-field max-w-full" value={locale} aria-label={copy[locale].language}
      disabled={saving || status==="loading"} onChange={event=>void change(event.target.value as Language)}>
      {Object.entries(languages).map(([code,name])=><option key={code} value={code}>{name}</option>)}
    </select>
    {failed && <p role="alert">{copy[locale].unavailable}</p>}
  </div>;
}
