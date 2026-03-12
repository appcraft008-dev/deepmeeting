"use client";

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
      <I18nProvider initialLang={initialLang}>{children}</I18nProvider>
    </SessionProvider>
  );
}
