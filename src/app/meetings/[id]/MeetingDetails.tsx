import { AttendeePicker } from "../../AccountFields";
import { useState, type FormEvent } from "react";
import { attendeesDisplayString } from "@/lib/attendees";
import readerCopy from "./readerCopy.json";
import copy from "./meetingCopy.json";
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
  const { locale } = useI18n();
  const ui = copy[locale];
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const attendees = attendeesDisplayString(meeting.attendees);

  const [names,setNames] = useState(attendees);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const inputDate = String(fields.get("meetingAt"));
    setSaving(true);
    setError(false);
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
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className={styles.disclosure}>
      <summary>{ui.details}</summary>
      {editing ? (
        <form className={styles.settingsForm} onSubmit={save}>
          <label>{ui.title}<input className="dm-field" name="title" defaultValue={meeting.title} required maxLength={200} /></label>
          <label>{ui.meetingAt}<input className="dm-field" name="meetingAt" type="datetime-local" defaultValue={localDateTime(meeting.meetingAt)} required /></label>
          <AttendeePicker locale={locale} value={names} change={setNames}/>
          <label>{ui.attendeesOptional}<textarea className="dm-field" name="attendees" rows={2} value={names} onChange={e=>setNames(e.target.value)} maxLength={2000} /></label>
          <label>{ui.locationOptional}<input className="dm-field" name="location" defaultValue={meeting.location ?? ""} maxLength={250} /></label>
          <label>{ui.backgroundOptional}
            <textarea className="dm-field" name="meetingBackground" defaultValue={meeting.meetingBackground ?? ""} rows={3} maxLength={1200} />
            <small>{ui.backgroundHint}</small>
          </label>
          <label>{ui.termsOptional}
            <textarea className="dm-field" name="recognitionTerms" rows={2} defaultValue={meeting.recognitionTerms ?? ""} maxLength={500} />
            <small>{ui.termsHint}</small>
          </label>
          <div className={styles.actions}>
            <button type="submit" className="dm-primary" disabled={saving}>{saving ? ui.saving : ui.saveDetails}</button>
            <button type="button" className="dm-button" disabled={saving} onClick={() => { setError(false); setEditing(false); }}>{ui.cancel}</button>
          </div>
          {error && <p role="alert">{ui.detailsFailed}</p>}
        </form>
      ) : (
        <div className={styles.detailsBody}>
          <dl>
            <div><dt>{ui.when}</dt><dd>{new Date(meeting.meetingAt).toLocaleString(locale)}</dd></div>
            {attendees && <div><dt>{ui.attendees}</dt><dd>{attendees}</dd></div>}
            {meeting.location && <div><dt>{ui.location}</dt><dd>{meeting.location}</dd></div>}
            {meeting.meetingBackground && <div><dt>{ui.meetingBackground}</dt><dd>{meeting.meetingBackground}</dd></div>}
            {meeting.recognitionTerms && <div><dt>{ui.recognitionTerms}</dt><dd>{meeting.recognitionTerms}</dd></div>}
            <div><dt>{readerCopy[locale].recording}</dt><dd>{meeting.audioFilename}</dd></div>
          </dl>
          <button type="button" className="dm-button" onClick={() => {setNames(attendees);setEditing(true);}}>{ui.editDetails}</button>
        </div>
      )}
    </details>
  );
}
