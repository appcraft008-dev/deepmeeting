"use client";

import { useI18n } from "@/lib/i18n";

export default function LanguageToggle() {
  const { lang, setLang } = useI18n();

  return (
    <div className="flex items-center gap-2 text-sm">
      <button
        type="button"
        className={`rounded border px-2 py-1 ${lang === "en" ? "bg-neutral-100 dark:bg-neutral-900" : ""}`}
        onClick={() => setLang("en")}
        title="English"
      >
        EN
      </button>
      <button
        type="button"
        className={`rounded border px-2 py-1 ${lang === "zh" ? "bg-neutral-100 dark:bg-neutral-900" : ""}`}
        onClick={() => setLang("zh")}
        title="中文"
      >
        中文
      </button>
    </div>
  );
}
