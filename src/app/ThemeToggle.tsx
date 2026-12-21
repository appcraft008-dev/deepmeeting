"use client";

import { useI18n } from "@/lib/i18n";
import copy from "./workspaceCopy.json";
import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("deepmeeting:theme", onChange);
  return () => window.removeEventListener("deepmeeting:theme", onChange);
}

function isDark() {
  return document.documentElement.classList.contains("dark");
}

export default function ThemeToggle() {
  const { locale } = useI18n();
  const t = copy[locale];
  const dark = useSyncExternalStore(subscribe, isDark, () => false);

  function toggle() {
    const next = !isDark();
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem("theme", next ? "dark" : "light");
    window.dispatchEvent(new Event("deepmeeting:theme"));
  }

  return (
    <button
      onClick={toggle}
      className="dm-button px-2 text-xs"
      aria-label={t["common.appearance"] + " · " + (dark ? t["common.light"] : t["common.dark"])}
      type="button"
    >
      {dark ? t["common.light"] : t["common.dark"]}
    </button>
  );
}
