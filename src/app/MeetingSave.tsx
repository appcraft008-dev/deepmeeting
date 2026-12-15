"use client";

import { useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n";

export default function MeetingSave({
  meetingId, signedIn, guestCount, openOnReturn = false, onSaved,
}: {
  meetingId?: string;
  signedIn: boolean;
  guestCount?: number;
  openOnReturn?: boolean;
  onSaved: () => void;
}) {
  const { lang } = useI18n();
  const zh = lang === "zh";
  const [choice, setChoice] = useState(meetingId ? "current" : "all");
  const [open, setOpen] = useState(signedIn && openOnReturn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function openSave() {
    if (signedIn) {
      setOpen(true);
      return;
    }
    const next = new URL(location.href);
    next.searchParams.set("save", "1");
    window.location.assign("/signin?callbackUrl=" + encodeURIComponent(next.pathname + next.search));
  }

  function close() {
    setOpen(false);
    setError("");
    const next = new URL(location.href);
    if (!next.searchParams.has("save")) return;
    next.searchParams.delete("save");
    window.history.replaceState(window.history.state, "", next);
  }

  async function save(scope: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/claim-guest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope, ...(meetingId ? { meetingId } : {}) }),
      });
      if (!response.ok) throw new Error();
      close();
      onSaved();
    } catch {
      setError(zh ? "无法保存会议，请重试。" : "Could not save your meetings. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(choice);
  }

  if (guestCount !== undefined && signedIn) return (
    <div className="grid gap-2">
      <button type="button" className="dm-primary" disabled={busy} onClick={() => void save("all")}>
        {busy ? (zh ? "正在同步…" : "Syncing…")
          : zh ? `同步此浏览器的 ${guestCount} 条会议` : `Sync meetings from this browser (${guestCount})`}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );

  if (!open) return <button type="button" className="dm-primary" onClick={openSave}>
    {meetingId ? (zh ? "保存到我的会议" : "Save to my meetings")
      : signedIn ? (zh ? "保存此浏览器的会议" : "Save meetings from this browser")
        : (zh ? "登录并保存" : "Sign in and save")}
  </button>;

  return (
    <form className="dm-panel grid gap-3 text-sm" onSubmit={submit}>
      <fieldset className="grid gap-2">
        <legend className="mb-2 font-semibold">{zh ? "选择要保存的会议" : "Choose the meetings to save"}</legend>
        {meetingId && <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="current" checked={choice === "current"} onChange={() => setChoice("current")} />
          {zh ? "只保存当前会议" : "Save this meeting only"}
        </label>}
        <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="all" checked={choice === "all"} onChange={() => setChoice("all")} />
          {zh ? "保存此浏览器的所有访客会议" : "Save all guest meetings from this browser"}
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="dm-primary" disabled={busy}>{zh ? "确认保存" : "Confirm save"}</button>
        <button type="button" className="dm-button" disabled={busy} onClick={close}>{zh ? "取消" : "Cancel"}</button>
      </div>
    </form>
  );
}
