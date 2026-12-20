import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { minutesExportText } from "@/lib/minutesBlocks";
import { useDraft } from "./useDraft";
import styles from "./result.module.css";

export default function MinutesEditor({ path, initial, revision, previous, onSaved, onClose, onDirty }: {
  onDirty: (dirty: boolean) => void;
  path: string; initial: string; revision: number; previous?: unknown;
  onSaved: (text: string, revision: number) => void; onClose: () => void;
}) {
  const zh = useI18n().lang === "zh";
  const draft = useDraft(path + "/minutes", initial, revision, onSaved);
  useEffect(() => { onDirty(draft.dirty); }, [draft.dirty, onDirty]);
  const [copied, setCopied] = useState("");
  return <>
    <div className={styles.actions}>
      <button className="dm-button" type="button" disabled={draft.dirty} onClick={onClose}>{zh ? "完成" : "Done"}</button>
      <button className="dm-link" type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(minutesExportText(draft.text));
          setCopied(zh ? "已复制" : "Copied");
        } catch { setCopied(zh ? "请选中文字复制" : "Select text to copy"); }
      }}>{zh ? "复制纪要" : "Copy minutes"}</button>
      <span role="status">{copied}</span>{draft.status}
    </div>
    <textarea className={styles.draft} aria-label={zh ? "纪要正文" : "Minutes text"} value={draft.text}
      maxLength={500000} onChange={event => draft.setText(event.target.value)} />
    {!draft.text.trim() && <p role="alert">{zh ? "纪要不能为空" : "Minutes cannot be empty"}</p>}
    {typeof previous === "string" && <details>
      <summary>{zh ? "重新生成前的版本" : "Before regeneration"}</summary>
      <p className={styles.minutesText}>{minutesExportText(previous)}</p>
      <button className="dm-button" type="button" onClick={() => {
        if (window.confirm(zh ? "用上一版替换当前正文？" : "Replace current text with the previous version?")) draft.setText(previous);
      }}>{zh ? "恢复此版本" : "Restore this version"}</button>
    </details>}
  </>;
}
