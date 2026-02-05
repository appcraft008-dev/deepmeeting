"use client";

import { useEffect, useMemo, useState } from "react";

type MeetingRow = { id: string; title: string; status: string; createdAt: string };

export default function Home() {
  const [title, setTitle] = useState("");
  const [attendees, setAttendees] = useState("");
  const [meetingAt, setMeetingAt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch("/api/meetings", { cache: "no-store" });
    const data = await res.json();
    setMeetings(data.meetings || []);
  }

  useEffect(() => {
    refresh();
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("title", title);
      fd.append("attendees", attendees);
      fd.append("meetingAt", meetingAt);
      fd.append("file", file);

      const res = await fetch("/api/meetings", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "upload failed");
      window.location.href = `/meetings/${data.id}`;
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = useMemo(() => !!title && !!attendees && !!meetingAt && !!file && !busy, [title, attendees, meetingAt, file, busy]);

  return (
    <main className="mx-auto max-w-3xl p-6 space-y-10">
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold">DeepMeeting (local)</h1>
        <p className="text-sm text-neutral-600">Upload audio → Transcription (original language) → Minutes (default: original language; optional translation).</p>
      </section>

      <section className="rounded-lg border p-4 space-y-4">
        <h2 className="font-medium">New meeting</h2>
        <form className="space-y-3" onSubmit={onSubmit}>
          <label className="space-y-1 block">
            <div className="text-sm">Title</div>
            <input className="w-full rounded border p-2" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>

          <label className="space-y-1 block">
            <div className="text-sm">Meeting time (manual)</div>
            <input className="w-full rounded border p-2" value={meetingAt} onChange={(e) => setMeetingAt(e.target.value)} placeholder="2026-02-05 10:00" />
          </label>

          <label className="space-y-1 block">
            <div className="text-sm">Attendees (comma-separated)</div>
            <input className="w-full rounded border p-2" value={attendees} onChange={(e) => setAttendees(e.target.value)} placeholder="Alice, Bob" />
          </label>

          <label className="space-y-1 block">
            <div className="text-sm">Audio file</div>
            <input className="w-full" type="file" accept="audio/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>

          <button disabled={!canSubmit} className="rounded bg-black text-white px-3 py-2 disabled:opacity-40">
            {busy ? "Uploading…" : "Upload"}
          </button>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Recent meetings</h2>
        <div className="rounded-lg border divide-y">
          {meetings.length === 0 ? (
            <div className="p-4 text-sm text-neutral-600">No meetings yet.</div>
          ) : (
            meetings.map((m) => (
              <a key={m.id} href={`/meetings/${m.id}`} className="block p-4 hover:bg-neutral-50">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium">{m.title}</div>
                    <div className="text-xs text-neutral-600">{new Date(m.createdAt).toLocaleString()}</div>
                  </div>
                  <div className="text-sm text-neutral-700">{m.status}</div>
                </div>
              </a>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
