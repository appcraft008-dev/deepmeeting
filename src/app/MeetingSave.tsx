"use client";

import { useState, type FormEvent } from "react";
import copy from "./flowCopy.json";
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
  const { locale } = useI18n();
  const ui = copy[locale];
  const [choice, setChoice] = useState(meetingId ? "current" : "all");
  const [open, setOpen] = useState(signedIn && openOnReturn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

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
    setError(false);
    const next = new URL(location.href);
    if (!next.searchParams.has("save")) return;
    next.searchParams.delete("save");
    window.history.replaceState(window.history.state, "", next);
  }

  async function save(scope: string) {
    if (busy) return;
    setBusy(true);
    setError(false);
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
      setError(true);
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
        {busy ? ui.syncing
          : ui.sync.replace("{n}", guestCount.toLocaleString(locale))}
      </button>
      {error && <p role="alert">{ui.failedSave}</p>}
    </div>
  );

  if (!open) return <button type="button" className="dm-primary" onClick={openSave}>
    {meetingId ? ui.saveMeeting
      : signedIn ? ui.saveBrowser
        : ui.signSave}
  </button>;

  return (
    <form className="dm-panel grid gap-3 text-sm" onSubmit={submit}>
      <fieldset className="grid gap-2">
        <legend className="mb-2 font-semibold">{ui.choose}</legend>
        {meetingId && <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="current" checked={choice === "current"} onChange={() => setChoice("current")} />
          {ui.only}
        </label>}
        <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="all" checked={choice === "all"} onChange={() => setChoice("all")} />
          {ui.allGuest}
        </label>
      </fieldset>
      {error && <p role="alert">{ui.failedSave}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="dm-primary" disabled={busy}>{ui.confirmSave}</button>
        <button type="button" className="dm-button" disabled={busy} onClick={close}>{ui.cancel}</button>
      </div>
    </form>
  );
}
