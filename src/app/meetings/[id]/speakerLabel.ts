import type { Language } from "@/lib/workspaceLanguage";
import reader from "./readerCopy.json";
import transcript from "./transcriptCopy.json";

export function speakerLabel(key: string, locale: Language) {
  if (key === "(silence)") return transcript[locale].silence;
  return key.replace(/^Speaker (\d+)$/, (_, number) => reader[locale].speaker.replace("{number}", number));
}
