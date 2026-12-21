"use client";

import { systemLanguage, type Language } from "./workspaceLanguage";
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

export type UILang = "en" | "zh";

type Dict = Record<string, { en: string; zh: string }>;

const dict: Dict = {
  // Common
  "lang.en": { en: "EN", zh: "英文" },
  "lang.zh": { en: "ZH", zh: "中文" },
  "common.loading": { en: "Loading…", zh: "加载中…" },
  "common.back": { en: "← Back", zh: "← 返回" },
  "common.refresh": { en: "Refresh", zh: "刷新" },

  // Home
  "home.subtitle": { en: "Upload audio → Transcription (original language) → Minutes (default: original language).", zh: "上传音频 → 转写（原语言）→ 纪要（默认原语言）" },
  "home.newMeeting": { en: "New meeting", zh: "新会议" },
  "home.title": { en: "Title", zh: "标题" },
  "home.meetingTime": { en: "Meeting time (manual)", zh: "会议时间（手动）" },
  "home.attendees": { en: "Attendees (commas / Chinese punctuation / new lines)", zh: "参会人（支持逗号/中文标点/换行分隔）" },
  "home.audioFile": { en: "Audio file", zh: "音频文件" },
  "home.upload": { en: "Upload", zh: "上传" },
  "home.uploading": { en: "Uploading…", zh: "上传中…" },
  "home.recent": { en: "Recent meetings", zh: "最近会议" },
  "home.noMeetings": { en: "No meetings yet.", zh: "暂无会议" },

  // Meeting page
  "meeting.status": { en: "Status", zh: "状态" },
  "meeting.queue": { en: "Queue", zh: "队列" },
  "meeting.queueAhead": { en: "paid user(s) ahead", zh: "个付费用户在你前面" },
  "meeting.concurrency": { en: "Concurrency", zh: "并发" },
  "meeting.processing": { en: "Processing…", zh: "生成中…" },
  "meeting.readyPay": { en: "Ready. Pay to unlock.", zh: "已生成，待付款解锁" },
  "meeting.locked": { en: "Content locked", zh: "内容已锁定" },
  "meeting.payToUnlock": { en: "Pay to unlock full content", zh: "付款后解锁全文" },
  "meeting.pay": { en: "Pay €3.99 to unlock", zh: "付款 €3.99 解锁" },
  "meeting.paying": { en: "Redirecting to payment…", zh: "跳转支付中…" },
  "meeting.autoRefreshing": { en: "Auto refreshing…", zh: "自动刷新中…" },
  "meeting.paymentSucceeded": { en: "Payment succeeded. Unlocking…", zh: "已支付成功，正在解锁…" },
  "meeting.paymentCanceled": { en: "Payment canceled (still locked).", zh: "已取消支付（未解锁）。" },
  "meeting.downloads": { en: "Downloads", zh: "下载" },
  "meeting.downloadsExpired": { en: "Downloads expired", zh: "下载已过期" },
  "meeting.downloadsRemaining": { en: "Downloads remaining", zh: "下载剩余" },
  "meeting.preview": { en: "Preview (first ~10% only)", zh: "预览（仅展示前约 10% 内容）" },
  "meeting.flow": { en: "Flow: Upload → Processing → Pay €3.99 → Unlock full content + downloads (valid for 7 days).", zh: "流程：上传 → 转写/生成完成 → 付款 €3.99 → 解锁全文 + 下载（7天有效）。" },

  // Transcript editor
  "te.edit": { en: "Edit", zh: "编辑" },
  "te.nudge": { en: "Nudge", zh: "微调" },
  "te.playback": { en: "Playback", zh: "播放" },
  "te.merge": { en: "Merge", zh: "合并" },
  "te.save": { en: "Save edits", zh: "保存修改" },
  "te.saving": { en: "Saving…", zh: "保存中…" },
  "te.rate": { en: "Rate", zh: "速度" },
  "te.time": { en: "Time", zh: "时间" },
  "te.autoscroll": { en: "Auto-scroll", zh: "自动滚动" },
};

function translate(key: string, lang: UILang): string {
  const v = dict[key];
  if (!v) return key;
  return lang === "zh" ? v.zh : v.en;
}

type I18nCtx = {
  lang: UILang;
  locale: Language;
  setLang: (l: Language | UILang) => void;
  t: (key: string) => string;
};

const Ctx = createContext<I18nCtx | null>(null);

export function I18nProvider({
  children,
  initialLang = "en",
}: {
  children: React.ReactNode;
  initialLang?: Language;
}) {
  // IMPORTANT: keep initial render deterministic across SSR/CSR to avoid hydration mismatch.
  // We rely on server-provided cookie value (via RootLayout) to seed initialLang.
  const [locale, setLangState] = useState<Language>(initialLang);
  const lang = locale.startsWith("zh") ? "zh" : "en";

  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

  // One-time migration: if user had only localStorage before we moved to cookie,
  // copy it to cookie after mount (so next SSR picks it up).
  useEffect(() => {
    try {
      const hasCookie = typeof document !== "undefined" && /(?:^|;\s*)ui\.lang=/.test(document.cookie);
      if (hasCookie) return;

      const saved = window.localStorage.getItem("ui.lang");
      if (saved !== "en" && saved !== "zh") return;

      document.cookie = `ui.lang=${saved}; Path=/; Max-Age=31536000; SameSite=Lax`;

      // Avoid setState directly in effect body to satisfy react-hooks/set-state-in-effect.
      setTimeout(() => setLangState(systemLanguage(saved)), 0);
    } catch {
      // ignore
    }
  }, []);

  const setLang = (l: Language | UILang) => {
    setLangState(systemLanguage(l));

    // Persist in both cookie (SSR-readable) + localStorage (client convenience).
    try {
      document.cookie = `ui.lang=${l}; Path=/; Max-Age=31536000; SameSite=Lax`;
    } catch {
      // ignore
    }

    try {
      window.localStorage.setItem("ui.lang", l);
    } catch {
      // ignore
    }
  };

  const value = useMemo<I18nCtx>(() => ({ lang, locale, setLang, t: (k) => translate(k, lang) }), [lang, locale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}
