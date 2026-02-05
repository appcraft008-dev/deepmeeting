"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import TranscriptEditor from "./TranscriptEditor";

type Meeting = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  meetingAt: string;
  location?: string | null;
  attendees: string;
  audioFilename: string;
  transcript?: unknown;
  minutes?: unknown;
  error?: string | null;
};

export default function MeetingPage({ params }: { params: { id: string } }) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);

  async function load() {
    const res = await fetch(`/api/meetings/${params.id}`, { cache: "no-store" });
    const data = await res.json();
    setMeeting(data.meeting);
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!meeting) return <main className="p-6">Loading…</main>;

  return (
    <main className="mx-auto max-w-3xl p-6 space-y-6">
      <Link className="text-sm underline" href="/">
        ← Back
      </Link>

      <section className="space-y-1">
        <h1 className="text-2xl font-semibold">{meeting.title}</h1>
        <div className="text-sm text-neutral-600">Status: {meeting.status}</div>
        {meeting.error ? <div className="text-sm text-red-600">Error: {meeting.error}</div> : null}
      </section>

      <section className="rounded border p-4 space-y-2">
        <div className="text-sm">Meeting time: {meeting.meetingAt}</div>
        <div className="text-sm">Location: {meeting.location || "(blank)"}</div>
        <div className="text-sm">Attendees: {meeting.attendees}</div>
        <div className="text-sm">Audio: {meeting.audioFilename}</div>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Audio</h2>
        <audio className="w-full" controls src={`/api/meetings/${meeting.id}/audio`} />
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Transcript</h2>
        <TranscriptEditor meeting={meeting} />
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Minutes</h2>
        <pre className="rounded border p-3 text-xs overflow-auto bg-neutral-50 whitespace-pre-wrap">{(
          meeting as unknown as { minutes?: { minutesText?: string } }
        ).minutes?.minutesText ?? "(not ready)"}</pre>
      </section>
    </main>
  );
}
