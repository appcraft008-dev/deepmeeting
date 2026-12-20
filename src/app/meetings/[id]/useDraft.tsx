import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";

export function useDraft(path: string, initial: string, revision: number, onSaved?: (content: string, revision: number) => void) {
  const { lang } = useI18n();
  const zh = lang === "zh";
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const version = useRef(revision);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed" | "conflict">("idle");
  const dirty = text !== saved || state === "saving";
  const callback = useRef(onSaved);
  useEffect(() => { callback.current = onSaved; }, [onSaved]);

  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ""; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!dirty || state === "saving" || state === "failed" || state === "conflict") return;
    const timer = window.setTimeout(async () => {
      setState("saving");
      try {
        const response = await fetch(path, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: text, revision: version.current }),
        });
        if (response.status === 409) return setState("conflict");
        if (!response.ok) throw new Error();
        version.current = (await response.json()).revision;
        setSaved(text);
        setState("saved");
        callback.current?.(text, version.current);
      } catch {
        setState("failed");
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [dirty, state, text, path]);

  const status = <span className="text-sm text-dm-muted" role="status">
    {state === "conflict" ? (zh ? "其他设备已修改。请复制草稿后刷新。" : "Changed elsewhere. Copy your draft before reloading.")
      : state === "failed" && dirty ? <>{zh ? "保存失败，已保留输入。" : "Could not save. Your draft is still here."} <button type="button" className="dm-link" onClick={() => setState("idle")}>{zh ? "重试" : "Retry"}</button></>
      : dirty ? (zh ? "正在保存…" : "Saving…") : state === "saved" ? (zh ? "已保存" : "Saved") : ""}
  </span>;
  return { text, setText, dirty, status };
}
