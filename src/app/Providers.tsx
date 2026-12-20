"use client";

import { LocalRecorder } from "./LocalRecorder";
import { SessionProvider } from "next-auth/react";
import { I18nProvider, type UILang } from "@/lib/i18n";

export default function Providers({
  children,
  initialLang,
}: {
  children: React.ReactNode;
  initialLang: UILang;
}) {
  return (
    <SessionProvider>
      <I18nProvider initialLang={initialLang}><LocalRecorder>{children}</LocalRecorder></I18nProvider>
    </SessionProvider>
  );
}
