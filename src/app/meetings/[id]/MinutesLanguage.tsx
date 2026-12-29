import { useI18n } from "@/lib/i18n";
import { defaultMinutesLanguage, isMinutesLanguage, minutesLanguages } from "@/lib/minutesModes";
import settings from "../../settingsCopy.json";
import copy from "./meetingCopy.json";

export default function MinutesLanguage({ initial, onChange }: { initial?: string; onChange?: (language: string) => void }) {
  const { locale } = useI18n();
  return <label className="grid min-w-0 gap-2">{copy[locale].language}
    <select className="dm-field min-w-0" name="outputLang"
      defaultValue={isMinutesLanguage(initial) ? initial : defaultMinutesLanguage}
      onChange={event => onChange?.(event.target.value)}>
      <option value="auto">{settings[locale].follow}</option>
      {Object.entries(minutesLanguages).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
    </select>
  </label>;
}
