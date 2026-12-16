import { useState, type FormEvent } from "react";
import { attendeesDisplayString } from "@/lib/attendees";
import { useI18n } from "@/lib/i18n";
import styles from "./result.module.css";

export type MeetingMetadata = {
  title: string;
  meetingAt: string;
  attendees: unknown;
  location?: string | null;
  meetingBackground?: string | null;
  recognitionTerms?: string | null;
};

function localDateTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function MeetingDetails({
  meeting, onSaved,
}: {
  meeting: MeetingMetadata & { id: string; audioFilename: string };
  onSaved: (meeting: MeetingMetadata) => void;
}) {
  const { lang } = useI18n();
  const tr = (en: string, zh: string) => lang === "zh" ? zh : en;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const attendees = attendeesDisplayString(meeting.attendees);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const inputDate = String(fields.get("meetingAt"));
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/meetings/${meeting.id}/details`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: fields.get("title"),
          meetingAt: inputDate === localDateTime(meeting.meetingAt) ? meeting.meetingAt : new Date(inputDate).toISOString(),
          attendees: fields.get("attendees"),
          location: fields.get("location"),
          meetingBackground: fields.get("meetingBackground"),
          recognitionTerms: fields.get("recognitionTerms"),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.meeting) throw new Error();
      onSaved(data.meeting);
      setEditing(false);
    } catch {
      setError(tr("Couldn’t save the meeting details. Try again.", "无法保存会议详情，请重试。"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className={styles.disclosure}>
      <summary>{tr("Meeting details", "会议详情")}</summary>
      {editing ? (
        <form className={styles.settingsForm} onSubmit={save}>
          <label>{tr("Title", "标题")}<input className="dm-field" name="title" defaultValue={meeting.title} required maxLength={200} /></label>
          <label>{tr("Date and time", "日期和时间")}<input className="dm-field" name="meetingAt" type="datetime-local" defaultValue={localDateTime(meeting.meetingAt)} required /></label>
          <label>{tr("Attendees (optional)", "参会人（选填）")}<textarea className="dm-field" name="attendees" rows={2} defaultValue={attendees} maxLength={2000} /></label>
          <label>{tr("Location (optional)", "地点（选填）")}<input className="dm-field" name="location" defaultValue={meeting.location ?? ""} maxLength={250} /></label>
          <label>{tr("Meeting background (optional)", "会议背景（选填）")}
            <textarea className="dm-field" name="meetingBackground" defaultValue={meeting.meetingBackground ?? ""} rows={3} maxLength={1200} />
            <small>{tr("Save and update the minutes to use this background.", "保存后可点击「更新纪要」，让新背景生效。")}</small>
          </label>
          <label>{tr("Names and terms (optional)", "专有名词（选填）")}
            <textarea className="dm-field" name="recognitionTerms" rows={2} defaultValue={meeting.recognitionTerms ?? ""} maxLength={500} />
            <small>{tr("Used as hints when audio is transcribed again.", "重新转写音频时用作术语提示。")}</small>
          </label>
          <div className={styles.actions}>
            <button type="submit" className="dm-primary" disabled={saving}>{saving ? tr("Saving…", "保存中…") : tr("Save details", "保存详情")}</button>
            <button type="button" className="dm-button" disabled={saving} onClick={() => { setError(""); setEditing(false); }}>{tr("Cancel", "取消")}</button>
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : (
        <div className={styles.detailsBody}>
          <dl>
            <div><dt>{tr("When", "时间")}</dt><dd>{new Date(meeting.meetingAt).toLocaleString(lang === "zh" ? "zh-CN" : "en")}</dd></div>
            {attendees && <div><dt>{tr("Attendees", "参会人")}</dt><dd>{attendees}</dd></div>}
            {meeting.location && <div><dt>{tr("Location", "地点")}</dt><dd>{meeting.location}</dd></div>}
            {meeting.meetingBackground && <div><dt>{tr("Meeting background", "会议背景")}</dt><dd>{meeting.meetingBackground}</dd></div>}
            {meeting.recognitionTerms && <div><dt>{tr("Names and terms", "专有名词")}</dt><dd>{meeting.recognitionTerms}</dd></div>}
            <div><dt>{tr("Recording", "录音")}</dt><dd>{meeting.audioFilename}</dd></div>
          </dl>
          <button type="button" className="dm-button" onClick={() => setEditing(true)}>{tr("Edit details", "编辑详情")}</button>
        </div>
      )}
    </details>
  );
}
