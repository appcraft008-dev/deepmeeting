"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import AuthButton from "./AuthButton";

type MeetingRow = { id: string; title: string; status: string; createdAt: string };

export default function Home() {
  // i18n is available globally (EN/中文 toggle). Landing copy is currently EN-first.
  // const { t } = useI18n();
  const { status: authStatus } = useSession();

  const [title, setTitle] = useState("");
  const [attendees, setAttendees] = useState("");
  const [meetingAt, setMeetingAt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [asrOutputLang, setAsrOutputLang] = useState<string>("en");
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

  // After sign-in, claim the guest meetings into the user account (best-effort).
  useEffect(() => {
    if (authStatus !== "authenticated") return;
    const key = "dm_claimed_guest_meetings_v1";
    if (typeof window !== "undefined" && window.localStorage.getItem(key) === "1") return;

    (async () => {
      try {
        const res = await fetch("/api/auth/claim-guest", { method: "POST" });
        if (res.ok) {
          if (typeof window !== "undefined") window.localStorage.setItem(key, "1");
          await refresh();
        }
      } catch {
        // ignore
      }
    })();
  }, [authStatus]);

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
      fd.append("asrOutputLang", asrOutputLang);

      const res = await fetch("/api/meetings", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "upload failed");
      window.location.href = `/meetings/${data.id}`;
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = useMemo(() => {
    // Some browsers/autofill paths don't reliably trigger React onChange.
    // onInput handlers above should help, but we also trim here.
    return title.trim().length > 0 && attendees.trim().length > 0 && meetingAt.trim().length > 0 && !!file && !busy;
  }, [title, attendees, meetingAt, file, busy]);

  return (
    <main className="mx-auto max-w-5xl p-6 space-y-16">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="font-medium">
            DeepMeeting
          </Link>
          <nav className="hidden md:flex items-center gap-4 text-sm text-neutral-600">
            <a href="#product" className="hover:text-neutral-900 dark:hover:text-neutral-100">
              Product
            </a>
            <a href="#pricing" className="hover:text-neutral-900 dark:hover:text-neutral-100">
              Pricing
            </a>
            <a href="#faq" className="hover:text-neutral-900 dark:hover:text-neutral-100">
              FAQ
            </a>
          </nav>
        </div>
        <div className="flex items-center gap-3">
          {process.env.NODE_ENV !== "production" ? (
            <div className="hidden md:block text-[11px] text-neutral-500">Dev: user isolation enabled</div>
          ) : null}
          <AuthButton />
        </div>
      </div>
      {/* Hero */}
      <section id="product" className="grid gap-10 md:grid-cols-2 md:items-center">
        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-neutral-200 dark:border-neutral-800 px-3 py-1 text-xs text-neutral-600">
            Word-level playback · Speaker labels · DOCX exports
          </div>
          <h1 className="text-4xl md:text-5xl font-semibold tracking-tight">Transcribe, summarize, and export meeting notes—fast.</h1>
          <p className="text-sm md:text-base text-neutral-600">
            Upload audio. Get an accurate transcript with speaker labels, word-level playback, and minutes in the original language.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href="#upload" className="rounded bg-black text-white px-4 py-2 text-sm">
              Upload audio
            </a>
            <a href="#how" className="rounded border px-4 py-2 text-sm">
              See how it works
            </a>
          </div>
          <div className="text-xs text-neutral-500">
            Typical 1-hour audio in ~12–15 minutes · Downloads valid for 7 days after payment
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 p-4">
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white/70 dark:bg-neutral-950/50 p-4">
            <div className="text-xs text-neutral-500">Preview</div>
            <div className="mt-2 space-y-2">
              <div className="rounded border border-neutral-200 dark:border-neutral-800 p-2">
                <div className="text-xs text-neutral-500">Minutes</div>
                <div className="text-sm">Decisions · Summary · Action items</div>
              </div>
              <div className="rounded border border-neutral-200 dark:border-neutral-800 p-2">
                <div className="text-xs text-neutral-500">Transcript</div>
                <div className="text-sm">Speaker labels · Editable · Word highlight</div>
              </div>
              <div className="rounded border border-neutral-200 dark:border-neutral-800 p-2">
                <div className="text-xs text-neutral-500">Export</div>
                <div className="text-sm">Transcript.docx + Minutes.docx</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Social proof / stats */}
      <section className="grid gap-3 md:grid-cols-4">
        {[
          { k: "~12 min", v: "per 1h audio (typical)" },
          { k: "Auto", v: "speaker diarization" },
          { k: "Auto", v: "language detection" },
          { k: "DOCX", v: "exports (transcript + minutes)" },
        ].map((x) => (
          <div key={x.v} className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="text-xl font-semibold">{x.k}</div>
            <div className="text-xs text-neutral-600">{x.v}</div>
          </div>
        ))}
      </section>

      {/* Upload */}
      <section id="upload" className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">Start a new meeting</h2>
          <div className="text-sm text-neutral-600">Upload audio → processing → pay to unlock downloads.</div>
        </div>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={onSubmit}>
          <label className="space-y-1 block">
            <div className="text-sm">Title</div>
            <input
              className="w-full rounded border border-neutral-200 dark:border-neutral-800 bg-transparent p-2"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
            />
          </label>

          <label className="space-y-1 block">
            <div className="text-sm">Meeting time</div>
            <input
              className="w-full rounded border border-neutral-200 dark:border-neutral-800 bg-transparent p-2"
              value={meetingAt}
              onChange={(e) => setMeetingAt(e.target.value)}
              onInput={(e) => setMeetingAt((e.target as HTMLInputElement).value)}
              placeholder="2026-02-05 10:00"
            />
          </label>

          <label className="space-y-1 block md:col-span-2">
            <div className="text-sm">Attendees (comma-separated)</div>
            <input
              className="w-full rounded border border-neutral-200 dark:border-neutral-800 bg-transparent p-2"
              value={attendees}
              onChange={(e) => setAttendees(e.target.value)}
              onInput={(e) => setAttendees((e.target as HTMLInputElement).value)}
              placeholder="Alice, Bob"
            />
          </label>

          <label className="space-y-1 block md:col-span-2">
            <div className="text-sm">Transcription language</div>
            <select
              className="w-full rounded border border-neutral-200 dark:border-neutral-800 bg-transparent p-2"
              value={asrOutputLang}
              onChange={(e) => setAsrOutputLang(e.target.value)}
            >
              <option value="en">English (default)</option>
              <option value="auto">Original language (auto-detect)</option>
            </select>
            <div className="text-xs text-neutral-500">
              English will translate non-English audio to English. Auto keeps the original language.
              (Tip: choose Auto if you want Spanish/Chinese/etc to stay as-is.)
            </div>
          </label>

          <label className="space-y-1 block md:col-span-2">
            <div className="text-sm">Audio file</div>
            <input className="w-full" type="file" accept="audio/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>

          <div className="md:col-span-2 flex items-center gap-3">
            <button disabled={!canSubmit} className="rounded bg-black text-white px-4 py-2 text-sm disabled:opacity-40">
              {busy ? "Uploading…" : "Upload"}
            </button>
            <div className="text-xs text-neutral-500">
              Minutes are generated in the original language (auto-detected).
              {!canSubmit && (
                <span className="ml-2">(Need: title + attendees + meeting time + file)</span>
              )}
            </div>
          </div>
        </form>
      </section>

      {/* How it works */}
      <section id="how" className="space-y-4">
        <h2 className="text-2xl font-semibold">How it works</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="font-medium">1) Upload</div>
            <div className="text-sm text-neutral-600">Upload an audio file (m4a/mp3/wav).</div>
          </div>
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="font-medium">2) Processing</div>
            <div className="text-sm text-neutral-600">Transcript + minutes are generated automatically.</div>
          </div>
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="font-medium">3) Unlock & Download</div>
            <div className="text-sm text-neutral-600">Pay to unlock DOCX exports (valid for 7 days).</div>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-2xl font-semibold">Pricing</h2>
          <div className="text-sm text-neutral-600">Simple, by audio length.</div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5">
            <div className="text-sm text-neutral-500">Up to 2 hours</div>
            <div className="text-3xl font-semibold">€3.99</div>
            <ul className="mt-3 text-sm text-neutral-700 dark:text-neutral-300 list-disc pl-5 space-y-1">
              <li>Transcript + minutes</li>
              <li>Speaker labels + manual edits</li>
              <li>DOCX exports</li>
            </ul>
          </div>
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5">
            <div className="text-sm text-neutral-500">2–5 hours</div>
            <div className="text-3xl font-semibold">€7.99</div>
            <ul className="mt-3 text-sm text-neutral-700 dark:text-neutral-300 list-disc pl-5 space-y-1">
              <li>Same features</li>
              <li>Higher processing load</li>
            </ul>
          </div>
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5">
            <div className="text-sm text-neutral-500">Over 5 hours</div>
            <div className="text-3xl font-semibold">Not supported</div>
            <div className="mt-3 text-sm text-neutral-600">Please split the file and upload again.</div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="space-y-4">
        <h2 className="text-2xl font-semibold">FAQ</h2>
        <div className="space-y-2">
          {[
            {
              q: "Which languages are supported?",
              a:
                "All languages are supported for transcription. Choose Auto to keep the original language. Choose English to translate non-English audio into English.",
            },
            {
              q: "Why did my Spanish audio become English?",
              a:
                "If you selected English as the transcription language, the system translates non-English speech into English (by design). Select Auto to keep Spanish/Chinese/etc as-is.",
            },
            { q: "Can I edit speakers and keep exports consistent?", a: "Yes. Exports are generated from the same composed view you see in the UI." },
            { q: "How long do downloads stay available?", a: "7 days after payment." },
          ].map((x) => (
            <details key={x.q} className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
              <summary className="cursor-pointer font-medium">{x.q}</summary>
              <div className="mt-2 text-sm text-neutral-600">{x.a}</div>
            </details>
          ))}
        </div>
      </section>

      {/* Recent meetings */}
      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Recent meetings</h2>
        <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
          {meetings.length === 0 ? (
            <div className="p-4 text-sm text-neutral-600">No meetings yet.</div>
          ) : (
            meetings.map((m) => (
              <a key={m.id} href={`/meetings/${m.id}`} className="block p-4 hover:bg-neutral-50 dark:hover:bg-neutral-900">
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

      {/* Final CTA */}
      <section className="rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white p-8">
        <div className="max-w-2xl space-y-3">
          <div className="text-2xl font-semibold">Stop replaying meetings. Get searchable notes in minutes.</div>
          <div className="text-sm text-white/85">Transcript + minutes + DOCX exports. Auto language detection. Speaker labels.</div>
          <a href="#upload" className="inline-block rounded bg-white text-black px-4 py-2 text-sm">
            Upload audio
          </a>
        </div>
      </section>
    </main>
  );
}
