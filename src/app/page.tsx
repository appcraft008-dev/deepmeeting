"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import AuthButton from "./AuthButton";
import { parseAttendees } from "@/lib/attendees";

type MeetingRow = { id: string; title: string; status: string; createdAt: string };

type IconProps = { className?: string };

function cx(...classes: Array<string | undefined | null | false>) {
  return classes.filter(Boolean).join(" ");
}

type ContainerProps = React.ComponentPropsWithoutRef<"div">;
function Container({ className, ...props }: ContainerProps) {
  return <div className={cx("mx-auto max-w-6xl px-6", className)} {...props} />;
}

type SectionProps = React.ComponentPropsWithoutRef<"section">;
function Section({ className, ...props }: SectionProps) {
  return <section className={cx("py-10 sm:py-16", className)} {...props} />;
}

type CardProps = React.ComponentPropsWithoutRef<"div">;
function Card({ className, ...props }: CardProps) {
  return (
    <div
      className={cx(
        "rounded-2xl border border-neutral-200 shadow-sm dark:border-white/10 dark:bg-[#101B2F]",
        className,
      )}
      {...props}
    />
  );
}

type ButtonPrimaryProps = ({ as?: "a"; className?: string } & React.ComponentPropsWithoutRef<"a">) | ({
  as: "button";
  className?: string;
} & React.ComponentPropsWithoutRef<"button">);

function ButtonPrimary(props: ButtonPrimaryProps) {
  if (props.as === "button") {
    const { className, as, ...rest } = props;
    void as;
    return (
      <button
        className={cx(
          "inline-flex items-center justify-center rounded bg-[#2F6BFF] text-white px-4 py-2 text-sm disabled:opacity-40 hover:bg-[#275EE6] active:bg-[#1F52D6] dark:bg-[#2F6BFF] dark:hover:bg-[#275EE6] dark:active:bg-[#1F52D6]",
          className,
        )}
        {...rest}
      />
    );
  }

  const { className, as, ...rest } = props;
  void as;
  return (
    <a
      className={cx(
        "inline-flex items-center justify-center rounded bg-[#2F6BFF] text-white px-4 py-2 text-sm disabled:opacity-40 hover:bg-[#275EE6] active:bg-[#1F52D6] dark:bg-[#2F6BFF] dark:hover:bg-[#275EE6] dark:active:bg-[#1F52D6]",
        className,
      )}
      {...rest}
    />
  );
}

type ButtonSecondaryProps = ({ as?: "a"; className?: string } & React.ComponentPropsWithoutRef<"a">) | ({
  as: "button";
  className?: string;
} & React.ComponentPropsWithoutRef<"button">);

function ButtonSecondary(props: ButtonSecondaryProps) {
  if (props.as === "button") {
    const { className, as, ...rest } = props;
    void as;
    return (
      <button
        className={cx(
          "inline-flex items-center justify-center rounded border border-neutral-200 px-4 py-2 text-sm dark:border-white/10 dark:text-[#EAF0FF]",
          className,
        )}
        {...rest}
      />
    );
  }

  const { className, as, ...rest } = props;
  void as;
  return (
    <a
      className={cx(
        "inline-flex items-center justify-center rounded border border-neutral-200 px-4 py-2 text-sm dark:border-white/10 dark:text-[#EAF0FF]",
        className,
      )}
      {...rest}
    />
  );
}

function IconUpload({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M12 3v12" />
      <path d="M7 8l5-5 5 5" />
      <path d="M5 21h14" />
    </svg>
  );
}

function IconEye({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconLock({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M7 11V8a5 5 0 0 1 10 0v3" />
      <path d="M6 11h12v10H6z" />
    </svg>
  );
}

function IconDoc({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h8" />
    </svg>
  );
}

function LogoDMWave() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden focusable={false}>
      <rect x="4" y="10" width="3" height="10" rx="1.2" className="fill-current text-neutral-400 dark:text-neutral-500" />
      <rect x="9" y="6" width="3" height="14" rx="1.2" className="fill-current text-neutral-400 dark:text-[#4F8CFF]" />
      <rect x="14" y="8" width="3" height="12" rx="1.2" className="fill-current text-neutral-400 dark:text-neutral-500" />
      <rect x="19" y="11" width="3" height="9" rx="1.2" className="fill-current text-neutral-400 dark:text-neutral-500" />
    </svg>
  );
}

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
    <main className="py-8 bg-white text-neutral-900 dark:bg-[#0B1220] dark:text-[#EAF0FF]">
      <Container className="space-y-16">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center gap-2 font-medium">
            <LogoDMWave />
            <span>DeepMeeting</span>
          </Link>

          <div className="flex items-center gap-3">
            <nav className="hidden md:flex items-center gap-4 text-sm text-neutral-600 dark:text-[#A8B3CF]">
              <a href="#pricing" className="hover:text-neutral-900 dark:hover:text-neutral-100">
                Pricing
              </a>
              <a href="#faq" className="hover:text-neutral-900 dark:hover:text-neutral-100">
                FAQ
              </a>
            </nav>

            {process.env.NODE_ENV !== "production" ? (
              <div className="hidden md:block text-[11px] text-neutral-500">Dev</div>
            ) : null}
            <AuthButton />
          </div>
        </div>

        {/* Hero */}
        <Section className="py-0">
          <div className="grid gap-10 md:grid-cols-2 md:items-center">
            <div className="space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full border border-neutral-200 px-3 py-1 text-xs text-neutral-600 dark:border-white/10 dark:text-[#A8B3CF]">
                Preview 5 min · Pay once to unlock · Word export
              </div>

              <h1 className="text-4xl md:text-5xl font-semibold tracking-tight">
                Turn meeting audio into cited minutes.
              </h1>

              <p className="text-sm md:text-base text-neutral-600 dark:text-[#A8B3CF] max-w-prose">
                Turn meeting audio into an editable transcript and cited meeting minutes. Preview the first 5 minutes,
                then unlock the full meeting with one payment.
              </p>

              <ul className="text-sm text-neutral-700 dark:text-neutral-300 space-y-1">
                <li>• Editable transcript (speaker + word level)</li>
                <li>• Minutes with clickable evidence (time + sentence refs)</li>
                <li>• Export to Word (Transcript + Minutes)</li>
              </ul>

              <div className="flex flex-wrap gap-3">
                <ButtonPrimary href="#upload">Upload audio</ButtonPrimary>
                <ButtonSecondary href="#example">See example</ButtonSecondary>
              </div>

              <div className="text-xs text-neutral-500">
                Audio access: 7 days after payment · Transcript/Minutes exports stay available
              </div>
            </div>

            {/* Placeholder visual (styled like a real UI) */}
            <Card className="bg-neutral-50 dark:bg-[#101B2F] p-5 shadow-none">
              <div className="rounded-xl border border-neutral-200 dark:border-white/10 bg-white/80 dark:bg-neutral-950/40 overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-white/10">
                  <div className="text-sm font-medium">Meeting minutes</div>
                  <div className="text-xs text-neutral-500">Preview</div>
                </div>

                <div className="p-4 space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs text-neutral-500">Action items</div>
                    {["Send revised proposal", "Confirm Friday deadline", "Assign owners"].map((t, i) => (
                      <div
                        key={i}
                        className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 dark:border-white/10 bg-white/70 dark:bg-neutral-950/30 px-3 py-2"
                      >
                        <div className="text-sm">• {t}</div>
                        <button
                          type="button"
                          className="text-[11px] rounded border border-neutral-200 dark:border-white/10 px-2 py-0.5 text-neutral-600 dark:text-[#A8B3CF]"
                        >
                          ⏱ 12:10–13:05
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#101B2F] p-3">
                    <div className="text-xs text-neutral-500">Citation (expanded)</div>
                    <div className="mt-2 text-xs text-neutral-700 dark:text-neutral-300 space-y-1">
                      <div>
                        <span className="text-neutral-500">[12:10–12:18] Alex:</span> we should ship by Friday.
                      </div>
                      <div>
                        <span className="text-neutral-500">[12:18–12:24] Sam:</span> I’ll own the final checklist.
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs text-neutral-500">Transcript</div>
                    <div className="rounded-lg border border-neutral-200 dark:border-white/10 bg-white/70 dark:bg-neutral-950/30 p-3 text-xs text-neutral-700 dark:text-neutral-300">
                      <div className="mb-2">
                        <span className="text-neutral-500">Alex</span> — Let’s align on the timeline…
                      </div>
                      <div>
                        <span className="text-neutral-500">Sam</span> — I can take the checklist and export…
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </Section>

        {/* Proof strip */}
        <Section className="py-0">
          <div className="grid gap-3 md:grid-cols-3">
            {[{ t: "Preview first", d: "See the first 5 minutes before you pay." }, { t: "Pay once", d: "€3.99 per meeting. Unlock full transcript + minutes." }, { t: "Export to Word", d: "Download Transcript.docx + Minutes.docx." }].map((x) => (
              <Card key={x.t} className="p-5 shadow-none">
                <div className="text-sm font-medium">{x.t}</div>
                <div className="mt-2 text-sm text-neutral-600 dark:text-[#A8B3CF]">{x.d}</div>
              </Card>
            ))}
          </div>
        </Section>

        {/* Example */}
        <Section id="example" className="space-y-4">
          <h2 className="text-2xl font-semibold">Example output</h2>
          <p className="text-sm text-neutral-600 max-w-prose dark:text-[#A8B3CF]">
            Minutes bullets can include time + sentence references so you can always trace claims back to the transcript.
          </p>

          <Card className="p-6 shadow-none">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Minutes</div>
                <div className="mt-1 text-xs text-neutral-500">Action items • Decisions • Risks</div>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-neutral-200 dark:border-white/10 px-3 py-1 text-xs text-neutral-600 dark:text-[#A8B3CF]">
                Preview
              </div>
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="space-y-3">
                <div className="text-xs text-neutral-500">Action items</div>
                {[
                  { t: "Send revised proposal", r: "12:10–13:05" },
                  { t: "Confirm Friday deadline", r: "13:05–13:40" },
                  { t: "Assign owners", r: "13:40–14:10" },
                ].map((x) => (
                  <div
                    key={x.t}
                    className="flex items-start justify-between gap-3 rounded-xl border border-neutral-200 dark:border-white/10 bg-white/70 dark:bg-neutral-950/30 px-4 py-3"
                  >
                    <div className="text-sm">• {x.t}</div>
                    <div className="text-[11px] rounded border border-neutral-200 dark:border-white/10 px-2 py-0.5 text-neutral-600 dark:text-[#A8B3CF]">
                      ⏱ {x.r}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3">
                <div className="text-xs text-neutral-500">Citation (expanded)</div>
                <div className="rounded-2xl border border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#101B2F] p-4">
                  <div className="text-xs text-neutral-700 dark:text-neutral-300 space-y-1">
                    <div>
                      <span className="text-neutral-500">[12:10–12:18] Alex:</span> we should ship by Friday.
                    </div>
                    <div>
                      <span className="text-neutral-500">[12:18–12:24] Sam:</span> I’ll own the final checklist.
                    </div>
                    <div>
                      <span className="text-neutral-500">[12:24–12:31] Alex:</span> export the minutes to Word for review.
                    </div>
                  </div>
                </div>

                <div className="text-xs text-neutral-500">Transcript snippet</div>
                <div className="rounded-2xl border border-neutral-200 dark:border-white/10 bg-white/70 dark:bg-neutral-950/30 p-4 text-xs text-neutral-700 dark:text-neutral-300">
                  <div className="mb-2">
                    <span className="text-neutral-500">Alex</span> — Let’s align on the timeline…
                  </div>
                  <div>
                    <span className="text-neutral-500">Sam</span> — I can take the checklist and export…
                  </div>
                </div>
              </div>
            </div>
          </Card>
        </Section>

        {/* How it works */}
        <Section className="space-y-4">
          <h2 className="text-2xl font-semibold">How it works</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {[
              { k: "1", t: "Upload", d: "Upload a recording (mp3/m4a/wav).", Icon: IconUpload },
              { k: "2", t: "Preview", d: "See the first 5 minutes to verify quality.", Icon: IconEye },
              { k: "3", t: "Unlock & export", d: "Pay once to unlock full transcript, minutes, and Word export.", Icon: IconLock },
            ].map((x) => (
              <Card key={x.k} className="p-5 shadow-none">
                <div className="flex items-center justify-between">
                  <div className="text-xs text-neutral-500">Step {x.k}</div>
                  <x.Icon className="h-4 w-4 text-neutral-500" />
                </div>
                <div className="mt-2 font-medium">{x.t}</div>
                <div className="mt-2 text-sm text-neutral-600 dark:text-[#A8B3CF]">{x.d}</div>
              </Card>
            ))}
          </div>
        </Section>

        {/* Results */}
        <Section className="space-y-4">
          <h2 className="text-2xl font-semibold">From audio to usable minutes</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Card className="p-5 shadow-none">
              <div className="text-sm font-medium">What you have</div>
              <ul className="mt-3 text-sm text-neutral-700 dark:text-neutral-300 space-y-1">
                <li>• Audio + scattered notes</li>
                <li>• Decisions and action items get lost</li>
                <li>• Hard to prove where a claim came from</li>
              </ul>
            </Card>
            <Card className="p-5 shadow-none">
              <div className="text-sm font-medium">What you get</div>
              <ul className="mt-3 text-sm text-neutral-700 dark:text-neutral-300 space-y-1">
                <li>• Clean transcript you can edit</li>
                <li>• Minutes with decisions & action items</li>
                <li>• Clickable citations back to the transcript</li>
              </ul>
            </Card>
          </div>
        </Section>

        {/* Features */}
        <Section className="space-y-4">
          <h2 className="text-2xl font-semibold">Key features</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {[
              {
                t: "Minutes modes",
                d: "Meeting / Interview / Panel / Keynote layouts.",
                Icon: IconDoc,
              },
              {
                t: "Cited minutes",
                d: "Bullets can include time + sentence references.",
                Icon: IconEye,
              },
              {
                t: "Transcript editor",
                d: "Edit text, merge/split, speaker labels, word-level view.",
                Icon: IconDoc,
              },
              {
                t: "Quality & repair",
                d: "Detect gaps and run repair when needed.",
                Icon: IconLock,
              },
              {
                t: "Paywall that makes sense",
                d: "Preview first. Unlock when you’re confident.",
                Icon: IconLock,
              },
              {
                t: "Word export",
                d: "Export Transcript.docx and Minutes.docx.",
                Icon: IconDoc,
              },
            ].map((x) => (
              <Card key={x.t} className="p-5 shadow-none">
                <div className="flex items-start justify-between gap-3">
                  <div className="font-medium">{x.t}</div>
                  <x.Icon className="h-4 w-4 text-neutral-500 mt-0.5" />
                </div>
                <div className="mt-2 text-sm text-neutral-600 dark:text-[#A8B3CF]">{x.d}</div>
              </Card>
            ))}
          </div>
        </Section>

        {/* Pricing */}
        <Section id="pricing" className="space-y-4">
          <h2 className="text-2xl font-semibold">Pricing</h2>
          <div className="grid gap-3 md:grid-cols-3">
            <Card className="md:col-span-1 p-6 shadow-none">
              <div className="text-sm text-neutral-500">Per meeting</div>
              <div className="mt-1 text-5xl font-semibold tracking-tight">€3.99</div>
              <div className="mt-2 text-sm text-neutral-600 dark:text-[#A8B3CF]">Pay once to unlock the full meeting.</div>
              <ul className="mt-4 text-sm text-neutral-700 dark:text-neutral-300 list-disc pl-5 space-y-1">
                <li>Transcript</li>
                <li>Minutes</li>
                <li>Word export</li>
              </ul>
              <ButtonPrimary href="#upload" className="mt-5">
                Upload audio
              </ButtonPrimary>
              <div className="mt-3 text-xs text-neutral-500">Audio access: 7 days after payment.</div>
            </Card>
            <Card className="md:col-span-2 p-6 bg-neutral-50 dark:bg-[#101B2F] shadow-none">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">Free preview</div>
                  <div className="mt-2 text-sm text-neutral-600 dark:text-[#A8B3CF]">Preview the first 5 minutes of transcript before you pay.</div>
                </div>
                <IconEye className="h-4 w-4 text-neutral-500 mt-1" />
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-neutral-200 dark:border-white/10 p-4 bg-white/80 dark:bg-neutral-950/40">
                  <div className="text-xs text-neutral-500">Preview includes</div>
                  <div className="mt-2 text-sm">First 5 minutes transcript</div>
                </div>
                <div className="rounded-xl border border-neutral-200 dark:border-white/10 p-4 bg-white/80 dark:bg-neutral-950/40">
                  <div className="text-xs text-neutral-500">Unlock includes</div>
                  <div className="mt-2 text-sm">Full transcript + minutes + Word export</div>
                </div>
              </div>
            </Card>
          </div>
        </Section>

        {/* Upload */}
        <Section id="upload">
          <Card className="p-6 space-y-4 shadow-none">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold">Upload audio</h2>
              <div className="text-sm text-neutral-600 dark:text-[#A8B3CF]">Start with a preview. Unlock when you’re ready.</div>
            </div>

            <form className="grid gap-4 md:grid-cols-12" onSubmit={onSubmit}>
              {/* File first (big + clear) */}
              <div className="md:col-span-5 space-y-2">
                <div className="text-sm font-medium">Audio file</div>
                <button
                  type="button"
                  className={cx(
                    "w-full rounded-2xl border border-dashed p-5 text-left transition",
                    "border-neutral-300 bg-neutral-50 hover:bg-neutral-100",
                    "dark:border-white/15 dark:bg-neutral-950/30 dark:hover:bg-neutral-950/40",
                  )}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <div className="text-sm">{file ? "Selected file" : "Select an audio file"}</div>
                  <div className="mt-1 text-xs text-neutral-500">
                    {file ? `${file.name} • ${Math.round(file.size / 1024 / 1024)} MB` : "Supported: common audio formats. We’ll start with a free 5-minute preview."}
                  </div>
                  <div className="mt-4">
                    <span className="inline-flex items-center rounded bg-[#2F6BFF] px-3 py-1.5 text-xs font-medium text-white">
                      {file ? "Change file" : "Choose file"}
                    </span>
                  </div>
                </button>
                <input
                  ref={fileInputRef}
                  className="hidden"
                  type="file"
                  accept="audio/*"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
                <div className="text-xs text-neutral-500">Tip: if your system UI shows Chinese for file selection, this custom button keeps the page copy in English.</div>
              </div>

              {/* Details */}
              <div className="md:col-span-7 grid gap-4 md:grid-cols-2">
                <label className="space-y-1 block md:col-span-2">
                  <div className="text-sm">Title</div>
                  <input
                    className="w-full rounded border border-neutral-200 dark:border-white/10 bg-transparent p-2"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
                    placeholder="e.g. Weekly sync"
                  />
                </label>

                <label className="space-y-1 block">
                  <div className="text-sm">Meeting date</div>
                  <input
                    className="w-full rounded border border-neutral-200 dark:border-white/10 bg-transparent p-2"
                    type="date"
                    lang="en"
                    value={meetingDate}
                    onChange={(e) => setMeetingDate(e.target.value)}
                  />
                </label>

                <label className="space-y-1 block">
                  <div className="text-sm">Meeting time</div>
                  <input
                    className="w-full rounded border border-neutral-200 dark:border-white/10 bg-transparent p-2"
                    type="time"
                    lang="en"
                    step={60}
                    value={meetingTime}
                    onChange={(e) => setMeetingTime(e.target.value)}
                  />
                </label>

                <label className="space-y-1 block md:col-span-2">
                  <div className="text-sm">Duration (optional)</div>
                  <select
                    className="w-full rounded border border-neutral-200 dark:border-white/10 bg-transparent p-2"
                    value={durationHours}
                    onChange={(e) => setDurationHours(e.target.value)}
                  >
                    <option value="">—</option>
                    {["0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5"].map((h) => (
                      <option key={h} value={h}>
                        {h}h
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 block md:col-span-2">
                  <div className="text-sm">Attendees</div>
                  <input
                    className="w-full rounded border border-neutral-200 dark:border-white/10 bg-transparent p-2"
                    value={attendees}
                    onChange={(e) => setAttendees(e.target.value)}
                    onInput={(e) => setAttendees((e.target as HTMLInputElement).value)}
                    placeholder="Alice, Bob"
                  />
                  <div className="text-xs text-neutral-500">Commas / Chinese punctuation / new lines are all supported.</div>
                </label>

                <label className="space-y-1 block md:col-span-2">
                  <div className="text-sm">Transcription language</div>
                  <select
                    className="w-full rounded border border-neutral-200 dark:border-white/10 bg-transparent p-2"
                    value={asrOutputLang}
                    onChange={(e) => setAsrOutputLang(e.target.value)}
                  >
                    <option value="en">English (translate to English)</option>
                    <option value="auto">Original language (auto-detect)</option>
                  </select>
                  <div className="text-xs text-neutral-500">
                    Choose English to translate non-English speech into English. Choose Auto to keep the original language.
                  </div>
                </label>

                <div className="md:col-span-2 flex flex-wrap items-center gap-3 pt-1">
                  <ButtonPrimary as="button" type="submit" disabled={!canSubmit}>
                    {busy ? "Uploading…" : "Upload"}
                  </ButtonPrimary>
                  <div className="text-xs text-neutral-500">{!canSubmit ? "Need: title + attendees + meeting date/time + file" : ""}</div>
                </div>
              </div>
            </form>
          </Card>
        </Section>

        {/* FAQ */}
        <Section id="faq" className="space-y-4">
          <h2 className="text-2xl font-semibold">FAQ</h2>
          <div className="space-y-2">
            {[
              {
                q: "What’s included in the free preview?",
                a: "You can preview the first 5 minutes of transcript before paying.",
              },
              {
                q: "Can I edit the transcript and keep exports consistent?",
                a: "Yes. Exports are generated from the same composed view you see in the UI.",
              },
              {
                q: "Which languages are supported?",
                a: "Use Auto to keep the original language. Use English to translate non-English speech into English.",
              },
              {
                q: "How long is my audio stored?",
                a: "Audio playback is available for 7 days after payment. Transcript/Minutes exports stay available.",
              },
              {
                q: "Do you offer refunds?",
                a: "If something goes wrong (e.g. corrupted audio or failed processing), contact support and we’ll help.",
              },
            ].map((x) => (
              <details key={x.q} className="rounded-2xl border border-neutral-200 dark:border-white/10 p-5">
                <summary className="cursor-pointer font-medium">{x.q}</summary>
                <div className="mt-2 text-sm text-neutral-600 dark:text-[#A8B3CF]">{x.a}</div>
              </details>
            ))}
          </div>
        </Section>

        {/* Recent meetings (only show after sign-in to keep landing conversion-focused) */}
        {authStatus === "authenticated" ? (
          <Section className="space-y-3">
            <h2 className="text-2xl font-semibold">Recent meetings</h2>
            <div className="rounded-2xl border border-neutral-200 dark:border-white/10 divide-y divide-neutral-200 dark:divide-white/10">
              {meetings.length === 0 ? (
                <div className="p-4 text-sm text-neutral-600 dark:text-[#A8B3CF]">No meetings yet.</div>
              ) : (
                meetings.map((m) => (
                  <a
                    key={m.id}
                    href={`/meetings/${m.id}`}
                    className="block p-4 hover:bg-neutral-50 dark:hover:bg-[#101B2F]"
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium">{m.title}</div>
                        <div className="text-xs text-neutral-600 dark:text-[#A8B3CF]">{new Date(m.createdAt).toLocaleString()}</div>
                      </div>
                      <div className="text-sm text-neutral-700">{m.status}</div>
                    </div>
                  </a>
                ))
              )}
            </div>
          </Section>
        ) : null}

        <footer className="pt-4 pb-10 text-xs text-neutral-500">
          © {new Date().getFullYear()} DeepMeeting
        </footer>
      </Container>
    </main>
  );
}
