import { useEffect, useRef, useState } from "react";
import readerCopy from "./readerCopy.json";
import { useI18n } from "@/lib/i18n";

export function useDraft(path: string, initial: string, revision: number, onSaved?: (content: string, revision: number) => void) {
  const reader = readerCopy[useI18n().locale];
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
    {state === "conflict" ? reader.conflict
      : state === "failed" && dirty ? <>{reader.failed} <button type="button" className="dm-link" onClick={() => setState("idle")}>{reader.retry}</button></>
      : dirty ? reader.saving : state === "saved" ? reader.saved : ""}
  </span>;
  return { text, setText, dirty, status };
}
