import { useEffect, useState } from "react";
import readerCopy from "./readerCopy.json";
import { useI18n } from "@/lib/i18n";
import { minutesExportText } from "@/lib/minutesBlocks";
import { useDraft } from "./useDraft";
import styles from "./result.module.css";

export default function MinutesEditor({ path, initial, revision, previous, onSaved, onClose, onDirty }: {
  onDirty: (dirty: boolean) => void;
  path: string; initial: string; revision: number; previous?: unknown;
  onSaved: (text: string, revision: number) => void; onClose: () => void;
}) {
  const { locale } = useI18n();
  const reader = readerCopy[locale];
  const draft = useDraft(path + "/minutes", initial, revision, onSaved);
  useEffect(() => { onDirty(draft.dirty); }, [draft.dirty, onDirty]);
  const [copied, setCopied] = useState<"copied" | "manualCopy" | "">("");
  return <>
    <div className={styles.actions}>
      <button className="dm-button" type="button" disabled={draft.dirty} onClick={onClose}>{reader.done}</button>
      <button className="dm-link" type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(minutesExportText(draft.text));
          setCopied("copied");
        } catch { setCopied("manualCopy"); }
      }}>{reader.copyMinutes}</button>
      <span role="status">{copied && reader[copied]}</span>{draft.status}
    </div>
    <textarea className={styles.draft} aria-label={reader.minutesText} value={draft.text}
      maxLength={500000} onChange={event => draft.setText(event.target.value)} />
    {!draft.text.trim() && <p role="alert">{reader.empty}</p>}
    {typeof previous === "string" && <details>
      <summary>{reader.previous}</summary>
      <p className={styles.minutesText}>{minutesExportText(previous)}</p>
      <button className="dm-button" type="button" onClick={() => {
        if (window.confirm(reader.replace)) draft.setText(previous);
      }}>{reader.restore}</button>
    </details>}
  </>;
}
