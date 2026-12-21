import { shareDurations } from "@/lib/readingPreferences";
import type { Language } from "@/lib/workspaceLanguage";
import copy from "./launchCopy.json";

export function durationText(locale: Language, days: number) {
  const t = copy[locale];
  return days === 1 ? t.day : days === 30 ? t.month : t.week;
}

type Props = { locale: Language; days: number; disabled: boolean; onChange: (days: number) => void };

export default function ShareDuration({ locale, days, disabled, onChange }: Props) {
  return <label>{copy[locale].term}
    <select className="dm-field" name="shareDays" value={days} disabled={disabled}
      onChange={event => onChange(Number(event.target.value))}>
      {shareDurations.map(value => <option key={value} value={value}>{durationText(locale, value)}</option>)}
    </select>
  </label>;
}
