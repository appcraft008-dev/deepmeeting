import { auth } from "@/auth";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import ThemeToggle from "./ThemeToggle";
import LanguageToggle from "./LanguageToggle";
import Providers from "./Providers";
import { systemLanguage } from "@/lib/workspaceLanguage";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "DeepMeeting",
  description: "Turn meeting recordings into editable transcripts and minutes with links to the source.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const langCookie = cookieStore.get("ui.lang")?.value;
  const signedIn = cookieStore.has("next-auth.session-token") || cookieStore.has("__Secure-next-auth.session-token");
  const preference = !langCookie && signedIn ? (await auth())?.user?.uiLanguage : null;
  const initialLang = systemLanguage(langCookie || (preference && preference !== "system" ? preference : null)
    || (await headers()).get("accept-language")?.split(/[,;]/)[0] || "en");

  return (
    <html lang={initialLang} suppressHydrationWarning>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}>
        {/* Apply persisted theme ASAP to reduce flash */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(() => { try { const t = localStorage.getItem('theme'); const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches; const theme = (t === 'light' || t === 'dark') ? t : (prefersDark ? 'dark' : 'light'); document.documentElement.classList.toggle('dark', theme === 'dark'); } catch (e) {} })();",
          }}
        />

        <Providers initialLang={initialLang}>
          {children}
          <footer className="dm-footer">
            <div data-app-preferences className="dm-preferences">
              <LanguageToggle />
              <ThemeToggle />
            </div>
            <span>© {new Date().getFullYear()} DeepMeeting</span>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
