"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("deepmeeting:theme", onChange);
  return () => window.removeEventListener("deepmeeting:theme", onChange);
}

function isDark() {
  return document.documentElement.classList.contains("dark");
}

export default function ThemeToggle() {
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
      aria-label={dark ? "Switch to light" : "Switch to dark"}
      type="button"
    >
      {dark ? "Light mode" : "Dark mode"}
    </button>
  );
}
