"use client";

import { useI18n } from "@/lib/i18n";

export default function LanguageToggle() {
  const { lang, setLang } = useI18n();

  return (
    <div className="flex items-center gap-2 text-sm">
      <button
        type="button"
        className="dm-button px-2 text-xs"
        aria-pressed={lang === "en"}
        onClick={() => setLang("en")}
        title="English"
      >
        EN
      </button>
      <button
        type="button"
        className="dm-button px-2 text-xs"
        aria-pressed={lang === "zh"}
        onClick={() => setLang("zh")}
        title="中文"
      >
        中文
      </button>
    </div>
  );
}
