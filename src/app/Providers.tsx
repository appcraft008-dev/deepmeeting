"use client";

import { LocalRecorder } from "./LocalRecorder";
import { SessionProvider } from "next-auth/react";
import type { Language } from "@/lib/workspaceLanguage";
import { I18nProvider } from "@/lib/i18n";

export default function Providers({
  children,
  initialLang,
}: {
  children: React.ReactNode;
  initialLang: Language;
}) {
  return (
    <SessionProvider>
      <I18nProvider initialLang={initialLang}><LocalRecorder>{children}</LocalRecorder></I18nProvider>
    </SessionProvider>
  );
}
