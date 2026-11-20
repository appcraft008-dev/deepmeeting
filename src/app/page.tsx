"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSession } from "next-auth/react";
import AuthButton from "./AuthButton";
import { Brand, WaveMark } from "./PageFrame";
import styles from "./home.module.css";
import { parseAttendees } from "@/lib/attendees";

type MeetingRow = { id: string; title: string; status: string; createdAt: string };

const waveform = [18, 31, 13, 44, 66, 36, 54, 22, 35, 75, 48, 61, 28, 17, 41, 67, 33, 56, 22, 48, 74, 39, 58, 23, 35, 16, 46, 68, 33, 23, 54, 30, 12, 36, 20, 11];

const steps = [
  ["Upload a recording", "Add an audio file and the meeting details."],
  ["Check your preview", "Read the first five minutes of the transcript for free."],
  ["Unlock and export", "Get the full transcript, linked minutes and Word files."],
];

const questions = [
  ["What’s in the free preview?", "You can read the first five minutes of the transcript before deciding whether to unlock the full meeting."],
  ["What does €3.99 include?", "The full editable transcript, meeting minutes and Word exports for one meeting."],
  ["Can I keep the original language?", "Yes. Choose Original language when uploading, or choose English to translate the transcription."],
  ["How long can I play the recording?", "Playback is available for seven days after payment. Your transcript and minutes remain available to export."],
];

export default function Home() {
  const { status: authStatus } = useSession();

  const [title, setTitle] = useState("");
  const [attendees, setAttendees] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingTime, setMeetingTime] = useState("");
  const [durationHours, setDurationHours] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [asrOutputLang, setAsrOutputLang] = useState<string>("en");
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string>("");

  async function refresh() {
    const res = await fetch("/api/meetings", { cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as { meetings?: MeetingRow[] };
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
    setUploadError("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("title", title);
      // Structured attendees to avoid separator issues (Chinese punctuation, new lines, etc.)
      fd.append("attendeesJson", JSON.stringify(parseAttendees(attendees)));
      // Backward-compatible (server also falls back to parsing this)
      fd.append("attendees", attendees);
      const meetingAt = meetingDate && meetingTime ? `${meetingDate} ${meetingTime}` : "";
      fd.append("meetingAt", meetingAt);

      if (durationHours) {
        const hours = Number.parseFloat(durationHours);
        const minutes = Number.isFinite(hours) ? Math.round(hours * 60) : NaN;
        if (Number.isFinite(minutes)) fd.append("durationMinutes", String(minutes));
      }
      fd.append("file", file);
      fd.append("asrOutputLang", asrOutputLang);

      const res = await fetch("/api/meetings", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "upload failed");
      window.location.href = `/meetings/${data.id}`;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "upload failed";
      setUploadError(msg);
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = useMemo(() => {
    return (
      title.trim().length > 0 &&
      attendees.trim().length > 0 &&
      meetingDate.trim().length > 0 &&
      meetingTime.trim().length > 0 &&
      !!file &&
      !busy
    );
  }, [title, attendees, meetingDate, meetingTime, file, busy]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Brand />
          <nav className={styles.nav} aria-label="Main navigation">
            <a href="#example">Example</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className={styles.account}><AuthButton /></div>
        </div>
      </header>

      <main className={styles.container}>
        <section className={styles.hero} aria-labelledby="home-title">
          <div className={styles.heroCopy}>
            <h1 id="home-title">Meeting minutes <em>you can verify.</em></h1>
            <p>Upload a recording. Get an editable transcript and meeting minutes that link back to what was said.</p>
            <div className={styles.heroActions}>
              <a className={styles.primary} href="#upload">Upload audio <span aria-hidden="true">↗</span></a>
              <a className={styles.textLink} href="#example">See an example <span aria-hidden="true">↓</span></a>
            </div>
            <p className={styles.priceNote}>Free 5-minute preview · €3.99 per meeting</p>
          </div>

          <figure className={styles.visual} aria-label="Sample meeting minutes">
            <Image
              src="/meeting-recording.webp"
              alt=""
              fill
              loading="eager"
              fetchPriority="high"
              sizes="(max-width: 800px) 94vw, 620px"
              className={styles.photo}
            />
            <div className={styles.product}>
              <div className={styles.recording}>
                <WaveMark />
                <div><strong>Weekly planning</strong><span>Meeting recording</span></div>
                <time className={styles.time} dateTime="PT24M16S">24:16</time>
              </div>
              <div className={styles.waveform} aria-hidden="true">
                {waveform.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}
              </div>
              <div className={styles.productMinutes}>
                <p>Meeting minutes</p>
                <div>
                  <span>Send the revised proposal by Friday.</span>
                  <span className={styles.timestamp}>12:18</span>
                </div>
              </div>
            </div>
          </figure>
        </section>

        <section id="upload" className={styles.upload} aria-labelledby="upload-title">
          <div className={styles.sectionIntro}>
            <h2 id="upload-title">Start with a recording.</h2>
            <p>Preview the first five minutes for free.</p>
          </div>
          <form className={styles.uploadForm} onSubmit={onSubmit}>
            <div className={styles.fileField}>
              <div className={styles.fieldLabel}>Audio file</div>
              <button
                type="button"
                className={styles.fileButton}
                onClick={() => fileInputRef.current?.click()}
              >
                <WaveMark />
                <strong>{file ? file.name : "Choose an audio file"}</strong>
                <span>{file ? `${Math.round(file.size / 1024 / 1024)} MB · Change file` : "MP3, M4A, WAV and other common formats"}</span>
              </button>
              <input
                ref={fileInputRef}
                className="hidden"
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setUploadError("");
                }}
              />
            </div>

            <div className={styles.fields}>
              <label className={styles.fullField}>
                <div className="text-sm">Title</div>
                <input
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setUploadError("");
                  }}
                  onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
                  placeholder="e.g. Weekly sync"
                />
              </label>

              <label>
                <div className="text-sm">Meeting date</div>
                <input
                  type="date"
                  lang="en"
                  value={meetingDate}
                  onChange={(e) => {
                    setMeetingDate(e.target.value);
                    setUploadError("");
                  }}
                />
              </label>

              <label>
                <div className="text-sm">Meeting time</div>
                <input
                  type="time"
                  lang="en"
                  step={60}
                  value={meetingTime}
                  onChange={(e) => {
                    setMeetingTime(e.target.value);
                    setUploadError("");
                  }}
                />
              </label>

              <label className={styles.fullField}>
                <div className="text-sm">Duration (optional)</div>
                <select
                  value={durationHours}
                  onChange={(e) => {
                    setDurationHours(e.target.value);
                    setUploadError("");
                  }}
                >
                  <option value="">—</option>
                  {["0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5"].map((h) => (
                    <option key={h} value={h}>
                      {h}h
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.fullField}>
                <div className="text-sm">Attendees</div>
                <input
                  value={attendees}
                  onChange={(e) => {
                    setAttendees(e.target.value);
                    setUploadError("");
                  }}
                  onInput={(e) => setAttendees((e.target as HTMLInputElement).value)}
                  placeholder="e.g. Maya Chen, Alex Rivera"
                />
                <small>Separate names with commas.</small>
              </label>

              <label className={styles.fullField}>
                <div className="text-sm">Transcription language</div>
                <select
                  value={asrOutputLang}
                  onChange={(e) => {
                    setAsrOutputLang(e.target.value);
                    setUploadError("");
                  }}
                >
                  <option value="en">English (translate to English)</option>
                  <option value="auto">Original language (auto-detect)</option>
                </select>
              </label>

              <div className={styles.formActions}>
                <button className={styles.primary} type="submit" disabled={!canSubmit}>
                  {busy ? "Uploading…" : "Generate free preview"}
                </button>
              </div>

              {uploadError ? (
                <p className={styles.uploadError} role="alert">Upload failed: {uploadError}</p>
              ) : null}
            </div>
          </form>
        </section>

        <section id="example" className={styles.example} aria-labelledby="example-title">
          <div className={styles.sectionIntro}>
            <h2 id="example-title">Go from a decision to the source.</h2>
            <p>Check who said what by opening the transcript behind a note.</p>
          </div>
          <article className={styles.excerpt}>
            <h3>Weekly planning excerpt</h3>
            <details>
              <summary>
                <span>Send the revised proposal by Friday.</span>
                <span className={styles.timestamp}>12:18 <span aria-hidden="true">↓</span></span>
              </summary>
              <blockquote>“I’ll send the revised proposal to the client by Friday.”<cite>Maya Chen · 12:18</cite></blockquote>
            </details>
          </article>
        </section>

        <section className={styles.steps} aria-labelledby="steps-title">
          <h2 id="steps-title">In 3 steps</h2>
          <ol>
            {steps.map(([heading, description], index) => (
              <li key={heading}>
                <span aria-hidden="true">{index + 1}</span>
                <div><h3>{heading}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section id="pricing" className={styles.pricing} aria-labelledby="pricing-title">
          <div className={styles.sectionIntro}>
            <h2 id="pricing-title">One payment per meeting.</h2>
            <p>Preview first. Unlock the full transcript, minutes and Word exports when you’re ready.</p>
          </div>
          <div className={styles.purchase}>
            <div><strong>€3.99</strong><span>per meeting</span></div>
            <a className={styles.primary} href="#upload">Try a free preview <span aria-hidden="true">↗</span></a>
          </div>
        </section>

        <section id="faq" className={styles.faq} aria-labelledby="faq-title">
          <h2 id="faq-title">Common questions</h2>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}<span aria-hidden="true">+</span></summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        {authStatus === "authenticated" ? (
          <section className={styles.recent} aria-labelledby="recent-title">
            <h2 id="recent-title">Recent meetings</h2>
            {meetings.length === 0 ? <p>No meetings yet.</p> : (
              <ul>
                {meetings.map((meeting) => (
                  <li key={meeting.id}>
                    <Link href={`/meetings/${meeting.id}`}>
                      <span><strong>{meeting.title}</strong><small>{new Date(meeting.createdAt).toLocaleString()}</small></span>
                      <span>{meeting.status}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </main>

    </div>
  );
}
