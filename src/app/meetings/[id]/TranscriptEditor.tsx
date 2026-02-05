"use client";

import { useMemo, useState } from "react";

type Seg = {
  startSec: number;
  endSec: number;
  speakerRaw: string;
  text: string;
  language?: string;
  speakerEdited?: string;
  nameEdited?: string;
};

type MeetingLike = {
  id: string;
  attendees: string;
  transcript?: { editedJson?: unknown; rawJson?: unknown };
};

function parseAttendees(attendees: string) {
  return attendees
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function TranscriptEditor({ meeting }: { meeting: MeetingLike }) {
  const attendees = useMemo(() => parseAttendees(meeting.attendees), [meeting.attendees]);
  const base = (meeting.transcript?.editedJson ?? meeting.transcript?.rawJson) as unknown as { segments?: unknown };
  const initial: Seg[] = (Array.isArray(base?.segments) ? (base.segments as Seg[]) : []) || [];

  const [segments, setSegments] = useState<Seg[]>(initial);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [undo, setUndo] = useState<Seg[] | null>(null);

  const speakerOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of segments) set.add(s.speakerEdited || s.speakerRaw);
    return Array.from(set).sort();
  }, [segments]);

  function toggle(i: number) {
    setSelected((p) => ({ ...p, [i]: !p[i] }));
  }

  function applySpeaker(newSpeaker: string) {
    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k));
    if (idx.length === 0) return;

    setUndo(segments);
    setSegments((prev) =>
      prev.map((s, i) => (idx.includes(i) ? { ...s, speakerEdited: newSpeaker, nameEdited: undefined } : s)),
    );
  }

  function applyName(newName: string) {
    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k));
    if (idx.length === 0) return;

    setUndo(segments);
    setSegments((prev) => prev.map((s, i) => (idx.includes(i) ? { ...s, nameEdited: newName } : s)));
  }

  function doUndo() {
    if (!undo) return;
    setSegments(undo);
    setUndo(null);
  }

  async function save() {
    const res = await fetch(`/api/meetings/${meeting.id}/transcript`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ segments }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "save failed");
    }
  }

  async function jumpTo(startSec: number) {
    const el = document.querySelector("audio") as HTMLAudioElement | null;
    if (!el) return;
    el.currentTime = Math.max(0, startSec - 0.2);
    await el.play().catch(() => {});
  }

  const anySelected = Object.values(selected).some(Boolean);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="rounded border px-2 py-1 text-sm disabled:opacity-40"
          disabled={!undo}
          onClick={doUndo}
        >
          Undo
        </button>
        <button
          className="rounded border px-2 py-1 text-sm"
          onClick={() => {
            save().catch((e) => alert(String(e.message || e)));
          }}
        >
          Save edits
        </button>

        <select
          className="rounded border px-2 py-1 text-sm"
          disabled={!anySelected}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            applySpeaker(v);
            e.currentTarget.value = "";
          }}
        >
          <option value="">Change speaker…</option>
          {speakerOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          <option value="Speaker 1">Speaker 1</option>
          <option value="Speaker 2">Speaker 2</option>
          <option value="Speaker 3">Speaker 3</option>
          <option value="Speaker 4">Speaker 4</option>
        </select>

        <select
          className="rounded border px-2 py-1 text-sm"
          disabled={!anySelected}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            applyName(v);
            e.currentTarget.value = "";
          }}
        >
          <option value="">Assign name…</option>
          {attendees.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded border divide-y">
        {segments.length === 0 ? (
          <div className="p-3 text-sm text-neutral-600">(no transcript yet)</div>
        ) : (
          segments.map((s, i) => {
            const speaker = s.nameEdited || s.speakerEdited || s.speakerRaw;
            return (
              <div key={i} className="p-3 flex gap-3">
                <input type="checkbox" checked={!!selected[i]} onChange={() => toggle(i)} />
                <div className="flex-1 space-y-1">
                  <div className="text-xs text-neutral-600 flex items-center gap-2">
                    <button className="underline" onClick={() => jumpTo(s.startSec)}>
                      {s.startSec.toFixed(1)}s
                    </button>
                    <span>→ {s.endSec.toFixed(1)}s</span>
                    <span className="font-medium text-neutral-800">{speaker}</span>
                    {s.language ? <span className="text-neutral-500">[{s.language}]</span> : null}
                  </div>
                  <div className="text-sm whitespace-pre-wrap">{s.text}</div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
