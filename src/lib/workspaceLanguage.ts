export const languages = {
  "zh-CN": "简体中文", "zh-Hant": "繁體中文", en: "English", fr: "Français", de: "Deutsch",
  it: "Italiano", es: "Español", "pt-BR": "Português (Brasil)", ru: "Русский", pl: "Polski",
  el: "Ελληνικά", ja: "日本語", ko: "한국어",
};
export type Language = keyof typeof languages;

export function systemLanguage(locale: string): Language {
  const language = locale.toLowerCase().split("-")[0];
  if (language === "zh") return /-(hant|tw|hk|mo)\b/i.test(locale) ? "zh-Hant" : "zh-CN";
  if (language === "pt") return "pt-BR";
  return Object.hasOwn(languages, language) ? language as Language : "en";
}
