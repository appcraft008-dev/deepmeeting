"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { pickEditableSegments } from "@/lib/transcriptSegments";
import styles from "./result.module.css";

type TextSelectionInfo = {
  segIndex: number;
  start: number;
  end: number;
  text: string;
};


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
  transcript?: { revision?: number; editedJson?: unknown; rawJson?: unknown };
};

type TranscriptDocLike = {
  segments?: Seg[];
  segmentsFine?: Seg[];
  raw?: unknown;
};

type Word = {
  word: string;
  punctuated_word?: string;
  start: number;
  end: number;
  speaker?: number;
  speaker_confidence?: number;
};

function parseAttendees(attendees: string) {
  return attendees
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function TranscriptEditor({ meeting, audioSrc, onSaved, onDirtyChange, initialSpeaker }: {
  meeting: MeetingLike;
  audioSrc: string;
  initialSpeaker?: string;
  onSaved?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, lang } = useI18n();
  const attendees = useMemo(() => parseAttendees(meeting.attendees), [meeting.attendees]);
  const edited = meeting.transcript?.editedJson as { segments?: Seg[]; userSegments?: Seg[]; speakerNameMap?: Record<string, string> } | undefined;
  const initialSpeakerNames = edited?.speakerNameMap;
  const fine: Seg[] = (Array.isArray((meeting.transcript?.rawJson as unknown as TranscriptDocLike)?.segmentsFine)
    ? ((meeting.transcript?.rawJson as unknown as TranscriptDocLike).segmentsFine as Seg[])
    : []) || [];

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playUntilRef = useRef<number | null>(null);
  const lastUndoTsRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastAutoScrollIdxRef = useRef<number | null>(null);

  const editedMeta = ((meeting.transcript?.editedJson as Record<string, unknown> | undefined) || {}).meta as
    | Record<string, unknown>
    | undefined;
  const initialLastSavedAt = typeof editedMeta?.lastSavedAt === "string" ? editedMeta.lastSavedAt : "";

  const [segments, setSegments] = useState<Seg[]>(() => {
    const initial = pickEditableSegments(edited, meeting.transcript?.rawJson as { segments?: unknown } | undefined) as Seg[];
    if (edited?.userSegments || !initialSpeakerNames) return initial;
    // The composed view adds global speaker names. Keep those names separate from manual segment edits.
    return initial.map((segment) => {
      const globalName = initialSpeakerNames[segment.speakerEdited || segment.speakerRaw];
      return globalName && globalName === segment.nameEdited ? { ...segment, nameEdited: undefined } : segment;
    });
  });
  const revision = useRef(meeting.transcript?.revision ?? 0);
  const [savedSegments, setSavedSegments] = useState(segments);
  const [saveError, setSaveError] = useState("");
  const [lastSavedAt, setLastSavedAt] = useState<string>(initialLastSavedAt);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState("");
  const dirty = savedSegments !== segments;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
  const [undoStack, setUndoStack] = useState<Seg[][]>([]);
  const [redoStack, setRedoStack] = useState<Seg[][]>([]);
  const [status, setStatus] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [rate, setRate] = useState(1);
  const [audioTime, setAudioTime] = useState<number | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [speakerPanel, setSpeakerPanel] = useState(!!initialSpeaker);
  const [speakerNameMap, setSpeakerNameMap] = useState<Record<string, string>>(() => ({ ...initialSpeakerNames }));
  const [speakerNameDraft, setSpeakerNameDraft] = useState(speakerNameMap);

  // Debug/observability: expose current playback time for automation/assertions.
  useEffect(() => {
    const t = audioTime;
    const el = document.getElementById("playback-debug");
    if (!el) return;
    (el as HTMLElement).dataset.audioTime = t === null ? "" : String(t);
  }, [audioTime]);

  const activeSegIdx = useMemo(() => {
    if (audioTime === null) return null;
    const t = audioTime;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      if (t >= s.startSec && t < s.endSec) return i;
    }
    return null;
  }, [audioTime, segments]);

  // Auto-scroll to keep active segment near top 1/3.
  useEffect(() => {
    if (!autoScroll) return;
    if (activeSegIdx === null) return;
    if (lastAutoScrollIdxRef.current === activeSegIdx) return;

    const container = listRef.current;
    if (!container) return;

    const el = container.querySelector(`[data-seg-index="${activeSegIdx}"]`) as HTMLElement | null;
    if (!el) return;

    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();

    const desiredTopInViewport = cRect.top + cRect.height / 3;
    const delta = eRect.top - desiredTopInViewport;

    // Only scroll when it's meaningfully off position to avoid jitter.
    if (Math.abs(delta) < 12) {
      lastAutoScrollIdxRef.current = activeSegIdx;
      return;
    }

    const nextTop = container.scrollTop + delta;
    container.scrollTo({ top: nextTop, behavior: "smooth" });
    lastAutoScrollIdxRef.current = activeSegIdx;
  }, [activeSegIdx, autoScroll]);
  const [textSel, setTextSel] = useState<TextSelectionInfo | null>(null);
  const [wordModeIdx, setWordModeIdx] = useState<number | null>(null);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [textEdited, setTextEdited] = useState<Record<number, boolean>>({});

  const speakerOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of segments) set.add(s.speakerEdited || s.speakerRaw);
    return Array.from(set).sort();
  }, [segments]);

  function pushUndoSnapshot(snapshot: Seg[]) {
    setUndoStack((prev) => {
      const next = [...prev, snapshot];
      return next.length > 10 ? next.slice(next.length - 10) : next;
    });
    setRedoStack([]);
  }

  function pushUndoSnapshotCoalesced(snapshot: Seg[]) {
    const now = Date.now();
    if (now - lastUndoTsRef.current < 800) return;
    lastUndoTsRef.current = now;
    pushUndoSnapshot(snapshot);
  }

  function commit(mutator: (prev: Seg[]) => Seg[]) {
    pushUndoSnapshot(segments);
    setSegments(mutator);
  }

  function toggle(i: number) {
    setSelected((p) => ({ ...p, [i]: !p[i] }));
  }

  function applySpeaker(newSpeaker: string) {
    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k));
    if (idx.length === 0) {
      setStatus("Select at least one segment first.");
      return;
    }

    commit((prev) => prev.map((s, i) => (idx.includes(i) ? { ...s, speakerEdited: newSpeaker, nameEdited: undefined } : s)));
    setStatus(`Speaker set to: ${newSpeaker}`);
    setTimeout(() => setStatus(""), 1200);
  }

  function speakerOf(s: Seg) {
    return (s.nameEdited || s.speakerEdited || s.speakerRaw || "").trim();
  }

  function applyName(newName: string) {
    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k));
    if (idx.length === 0) {
      setStatus("Select at least one segment first.");
      return;
    }

    commit((prev) => prev.map((s, i) => (idx.includes(i) ? { ...s, nameEdited: newName } : s)));
    setStatus(`Name set to: ${newName}`);
    setTimeout(() => setStatus(""), 1200);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  function mergeSelected(dir: "prev" | "next") {
    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k))
      .sort((a, b) => a - b);

    if (idx.length === 0) {
      setStatus("Select segments to merge first.");
      return;
    }

    // If only one selected, behave like before: merge with neighbor.
    if (idx.length === 1) {
      const i = idx[0];
      const j = dir === "prev" ? i - 1 : i + 1;
      if (j < 0 || j >= segments.length) {
        setStatus("No adjacent segment to merge.");
        return;
      }
      idx.push(j);
      idx.sort((a, b) => a - b);
    }

    // Must be contiguous.
    for (let k = 1; k < idx.length; k++) {
      if (idx[k] !== idx[k - 1] + 1) {
        setStatus("Only contiguous segments can be merged.");
        return;
      }
    }

    const segs = idx.map((i) => segments[i]);

    const targetSpeaker = speakerOf(segs[0]);
    if (!segs.every((s) => speakerOf(s) === targetSpeaker)) {
      setStatus("Only segments with the same speaker can be merged.");
      return;
    }

    const merged: Seg = {
      ...segs[0],
      startSec: Math.min(...segs.map((s) => s.startSec)),
      endSec: Math.max(...segs.map((s) => s.endSec)),
      text: segs
        .map((s) => s.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
      speakerEdited: segs.map((s) => s.speakerEdited).find(Boolean),
      nameEdited: segs.map((s) => s.nameEdited).find(Boolean),
    };

    commit((prev) => {
      const next = [...prev];
      next.splice(idx[0], idx.length, merged);
      return next;
    });
    setSelected({});
    setStatus(`Merged ${idx.length} segment(s) (${targetSpeaker}).`);
    setTimeout(() => setStatus(""), 1200);
  }

  function renameSpeakerLabel(label: string, newName: string) {
    // Rename (apply) to ALL segments of the same speaker label.
    const name = newName.trim();
    pushUndoSnapshotCoalesced(segments);
    setSegments((prev) =>
      prev.map((s) => {
        const cur = s.speakerEdited || s.speakerRaw;
        if (cur !== label) return s;
        if (!name) return { ...s, nameEdited: undefined };
        return { ...s, nameEdited: name };
      }),
    );
  }

  function renameOnlyThisSegment(i: number, newName: string) {
    const name = newName.trim();
    pushUndoSnapshotCoalesced(segments);
    setSegments((prev) =>
      prev.map((s, idx) => {
        if (idx !== i) return s;
        if (!name) return { ...s, nameEdited: undefined };
        return { ...s, nameEdited: name };
      }),
    );
  }

  function mergeConsecutiveSameSpeaker(range?: { start: number; end: number }) {
    const start = range ? Math.max(0, range.start) : 0;
    const end = range ? Math.min(segments.length - 1, range.end) : segments.length - 1;
    if (segments.length === 0 || start > end) return;

    const MAX_SEC = 90;
    const MAX_WORDS = 250;

    commit((prev) => {
      const out: Seg[] = [];
      for (let i = 0; i < prev.length; i++) {
        const s = prev[i];

        // Outside target range: keep as-is.
        if (i < start || i > end) {
          out.push({ ...s });
          continue;
        }

        const last = out[out.length - 1];
        const sameSpeaker = last && speakerOf(last) === speakerOf(s);
        if (sameSpeaker) {
          const nextText = `${last.text} ${s.text}`.replace(/\s+/g, " ").trim();
          const nextEnd = Math.max(last.endSec, s.endSec);
          const nextDur = nextEnd - last.startSec;
          const nextWords = nextText ? nextText.split(/\s+/).filter(Boolean).length : 0;

          // Guardrails: prevent giant paragraphs.
          if (nextDur <= MAX_SEC && nextWords <= MAX_WORDS) {
            last.endSec = nextEnd;
            last.text = nextText;
            last.speakerEdited = last.speakerEdited || s.speakerEdited;
            last.nameEdited = last.nameEdited || s.nameEdited;
            continue;
          }
        }

        out.push({ ...s });
      }
      return out;
    });

    setSelected({});
    setStatus(range ? "Merged consecutive same-speaker segments (selection) (<90s / <=250 words)" : "Merged consecutive same-speaker segments (global) (<90s / <=250 words)");
    setTimeout(() => setStatus(""), 1500);
  }

  function doUndo() {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const snapshot = prev[prev.length - 1];
      setRedoStack((r) => {
        const next = [...r, segments];
        return next.length > 10 ? next.slice(next.length - 10) : next;
      });
      setSegments(snapshot);
      return prev.slice(0, -1);
    });
  }

  function doRedo() {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const snapshot = prev[prev.length - 1];
      setUndoStack((u) => {
        const next = [...u, segments];
        return next.length > 10 ? next.slice(next.length - 10) : next;
      });
      setSegments(snapshot);
      return prev.slice(0, -1);
    });
  }

  async function patchTranscript(changes: { segments?: Seg[]; speakerNameMap?: Record<string, string> }) {
    const res = await fetch(`/api/meetings/${meeting.id}/transcript`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...changes, revision: revision.current }),
    });
    if (res.status === 409) throw new Error(lang === "zh" ? "版本已变化，请复制修改后刷新。" : "Changed elsewhere. Copy edits before reloading.");
    if (!res.ok) throw new Error(lang === "zh" ? "保存失败，请重试。" : "Could not save. Try again.");
    revision.current = (await res.json()).revision;
  }

  async function save() {
    if (saving || !dirty) return;
    setSaving(true);
    setSaveError("");
    try {
      await patchTranscript({ segments });
      setSavedSegments(segments);
      setLastSavedAt(new Date().toISOString());
      onSaved?.();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  const autosave = useEffectEvent(save);
  useEffect(() => {
    if (!dirty || saving || saveError) return;
    const timer = window.setTimeout(() => void autosave(), 850);
    return () => window.clearTimeout(timer);
  }, [dirty, saving, saveError, segments]);

  function matches(segment: Seg) {
    return (!speakerFilter || (segment.speakerEdited || segment.speakerRaw) === speakerFilter) &&
      segment.text.includes(query);
  }

  function getAudio() {
    return audioRef.current;
  }

  function pickWordsMerged(): Word[] {
    const rawUnknown = (meeting.transcript?.rawJson as TranscriptDocLike | undefined)?.raw as unknown;
    const raw = rawUnknown as {
      results?: {
        channels?: Array<{
          alternatives?: Array<{
            words?: unknown;
          }>;
        }>;
      };
    };
    const baseWordsUnknown = raw?.results?.channels?.[0]?.alternatives?.[0]?.words;
    const baseWords: Word[] = Array.isArray(baseWordsUnknown) ? (baseWordsUnknown as Word[]) : [];

    const editedAny = meeting.transcript?.editedJson as unknown as { wordPatches?: unknown } | undefined;
    const patches = Array.isArray(editedAny?.wordPatches)
      ? (editedAny?.wordPatches as Array<{ fromSec?: unknown; toSec?: unknown; words?: unknown }>)
      : [];

    // Merge base words with patch words (patch wins in its range).
    let words = baseWords;
    for (const p of patches) {
      const fromSec = Number(p?.fromSec);
      const toSec = Number(p?.toSec);
      const pw = Array.isArray(p?.words) ? (p.words as Word[]) : [];
      if (!Number.isFinite(fromSec) || !Number.isFinite(toSec) || toSec <= fromSec || pw.length === 0) continue;
      words = words.filter((w) => !(w.start < toSec && w.end > fromSec));
      words = [...words, ...pw];
      words.sort((a, b) => a.start - b.start);
    }

    return words;
  }

  function normalizeTokenText(s: string) {
    return String(s || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildTextFromWords(ws: Word[]) {
    // Keep punctuation as provided by Deepgram.
    return normalizeTokenText(
      ws
        .map((w) => String((w.punctuated_word || w.word || "").trim()))
        .filter(Boolean)
        .join(" "),
    );
  }

  function splitSegmentAtTime(i: number, t: number) {
    const seg = segments[i];

    if (!(t > seg.startSec && t < seg.endSec)) {
      setStatus("Split point is outside the selected segment.");
      return;
    }

    const words = pickWordsMerged();
    const ws = words.filter((w) => typeof w.start === "number" && typeof w.end === "number" && w.end > seg.startSec && w.start < seg.endSec);
    if (!ws.length) {
      setStatus("No word-level data available. Please re-transcribe or rebuild.");
      return;
    }

    const leftW: Word[] = [];
    const rightW: Word[] = [];
    for (const w of ws) {
      if (w.end <= t) leftW.push(w);
      else if (w.start >= t) rightW.push(w);
      else {
        // Word overlaps boundary; assign to closer side.
        const toLeft = t - w.start;
        const toRight = w.end - t;
        (toLeft >= toRight ? leftW : rightW).push(w);
      }
    }

    if (!leftW.length || !rightW.length) {
      setStatus("Split point too close to the boundary. Pick another word.");
      return;
    }

    const left: Seg = {
      ...seg,
      startSec: Math.min(...leftW.map((w) => w.start)),
      endSec: t,
      text: buildTextFromWords(leftW) || seg.text,
    };
    const right: Seg = {
      ...seg,
      startSec: t,
      endSec: Math.max(...rightW.map((w) => w.end)),
      text: buildTextFromWords(rightW) || seg.text,
    };

    commit((prev) => {
      const next = [...prev];
      next.splice(i, 1, left, right);
      return next;
    });
    setSelected({});
    setStatus("Split by word");
    setTimeout(() => setStatus(""), 1200);
  }

  function captureTextSelection(segIndex: number, container: HTMLElement) {
    const sel = window.getSelection?.();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return;

    // Compute offsets within the container text.
    const preStart = document.createRange();
    preStart.selectNodeContents(container);
    preStart.setEnd(range.startContainer, range.startOffset);
    const start = preStart.toString().length;

    const preEnd = document.createRange();
    preEnd.selectNodeContents(container);
    preEnd.setEnd(range.endContainer, range.endOffset);
    const end = preEnd.toString().length;

    const a = Math.min(start, end);
    const b = Math.max(start, end);
    const text = container.innerText.slice(a, b).trim();
    if (!text) return;

    setTextSel({ segIndex, start: a, end: b, text });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  function splitAtTextSelection(mode: "after" | "before" = "after") {
    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k));

    if (idx.length !== 1) {
      setStatus("Select exactly one segment to split.");
      return;
    }

    const i = idx[0];
    const seg = segments[i];

    if (!textSel || textSel.segIndex !== i) {
      setStatus("Select some text inside the chosen segment first.");
      return;
    }

    // Use fine segments (word-based) to locate a precise boundary by text position.
    const fineSlice = fine.filter((s) => s.endSec > seg.startSec && s.startSec < seg.endSec);
    if (fineSlice.length === 0) {
      setStatus("Missing fine-grained segments; cannot split by selected text.");
      return;
    }

    // Build a char-position → boundary-time mapping using fineSlice text order.
    // Prefer anchoring on the *end* of selected text (more intuitive: split after what you selected).
    const normalize = (s: string) => s.replace(/\s+/g, " ").trim();

    const parts = fineSlice.map((s) => normalize(s.text || "")).filter(Boolean);
    const full = parts.join(" ");

    const selectedText = normalize(textSel.text);

    // Where to anchor in the fine text stream.
    // - after: split AFTER selected text (selected text goes to left)
    // - before: split BEFORE selected text (selected text goes to right)
    // If exact match fails (ASR mismatch), fall back to the selection offset.
    const matchIdx = selectedText ? full.indexOf(selectedText) : -1;
    let anchorPos = mode === "after" ? textSel.end : textSel.start;
    if (matchIdx >= 0) {
      anchorPos = mode === "after" ? matchIdx + selectedText.length : matchIdx;
    }

    let bestDist = Infinity;
    let bestT: number | null = null;

    let cursor = 0;
    for (let idx2 = 0; idx2 < parts.length; idx2++) {
      const part = parts[idx2];
      cursor += part.length;
      const boundaryPos = cursor;
      const dist = Math.abs(boundaryPos - anchorPos);
      if (dist < bestDist) {
        bestDist = dist;
        // Map boundary to the same-index fine segment end.
        bestT = fineSlice[Math.min(idx2, fineSlice.length - 1)]?.endSec ?? null;
      }
      cursor += 1; // space
    }

    if (bestT === null) {
      setStatus("Unable to locate split point. Try selecting a clearer phrase.");
      return;
    }

    let t = bestT;
    // Snap again to nearest time boundary to keep time continuity stable.
    t = snapToNearestBoundary(seg, t, fineSlice);

    if (!(t > seg.startSec && t < seg.endSec)) {
      setStatus("Split point too close to segment boundary. Select text closer to the middle.");
      return;
    }

    const leftParts: Seg[] = [];
    const rightParts: Seg[] = [];
    for (const s of fineSlice) {
      if (s.endSec <= t) leftParts.push(s);
      else if (s.startSec >= t) rightParts.push(s);
      else {
        const toLeft = t - s.startSec;
        const toRight = s.endSec - t;
        (toLeft >= toRight ? leftParts : rightParts).push(s);
      }
    }

    if (leftParts.length === 0 || rightParts.length === 0) {
      setStatus("Split point too close to segment boundary. Select text closer to the middle.");
      return;
    }

    const left: Seg = {
      ...seg,
      startSec: Math.min(...leftParts.map((s) => s.startSec)),
      endSec: t,
      text: leftParts.map((s) => s.text).join(" "),
    };

    const right: Seg = {
      ...seg,
      startSec: t,
      endSec: Math.max(...rightParts.map((s) => s.endSec)),
      text: rightParts.map((s) => s.text).join(" "),
    };

    pushUndoSnapshot(segments);
    setSegments((prev) => {
      const next = [...prev];
      next.splice(i, 1, left, right);
      return next;
    });

    setSelected({});
    setTextSel(null);
    setStatus(mode === "after" ? "Split by selection (selection on left)" : "Split by selection (selection on right)");
    setTimeout(() => setStatus(""), 1200);
  }

  function showTime(el: HTMLAudioElement) {
    if (Number.isFinite(el.currentTime)) {
      const t = el.currentTime;
      setAudioTime(t);

      // Stop segment-playback when reaching the end.
      const until = playUntilRef.current;
      if (typeof until === "number" && t >= until - 0.02) {
        playUntilRef.current = null;
        el.pause();
      }
    }
  }

  function playSegment(startSec: number, endSec: number) {
    const el = getAudio();
    if (!el) {
      setStatus("Audio player not found.");
      return;
    }
    playUntilRef.current = Number.isFinite(el.duration) ? Math.min(el.duration, endSec) : endSec;
    el.currentTime = Math.max(0, startSec);
    el.play().catch(() => setStatus("Couldn’t play the recording."));
  }

  function nudgeTime(deltaSec: number) {
    const el = getAudio();
    if (!el) {
      setStatus("Audio player not found.");
      return;
    }

    // If the browser can't seek (no range support) or metadata isn't ready, currentTime may snap to 0.
    if (!Number.isFinite(el.duration) || el.duration <= 0) {
      setStatus("Audio not ready yet (press play/pause once)." );
      return;
    }
    if (!Number.isFinite(el.currentTime)) {
      setStatus("Current time unavailable (press play/pause once).");
      return;
    }

    const next = Math.min(el.duration, Math.max(0, el.currentTime + deltaSec));
    el.currentTime = next;
    showTime(el);
  }

  function setPlaybackRate(next: number) {
    const el = getAudio();
    if (!el) {
      setStatus("Audio player not found.");
      return;
    }
    el.playbackRate = next;
    setRate(next);
    // Keep this quiet; display is already on the toolbar.
    setStatus("");
  }

  function snapToNearestBoundary(seg: Seg, t: number, fineSlice: Seg[]) {
    // Snap to nearest boundary to make splitting easier and avoid tiny gaps.
    const candidates: number[] = [];
    for (const s of fineSlice) {
      candidates.push(s.startSec, s.endSec);
    }
    // Also allow snapping to segment bounds.
    candidates.push(seg.startSec, seg.endSec);

    let best = t;
    let bestDist = Infinity;
    for (const c of candidates) {
      if (!(c > seg.startSec && c < seg.endSec)) continue;
      const d = Math.abs(c - t);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  }

  async function jumpTo(startSec: number) {
    const el = getAudio();
    if (!el) {
      setStatus("Audio player not found.");
      return;
    }
    el.currentTime = Math.max(0, startSec - 0.2);
    await el.play().catch(() => {});
  }

  function scrollToTime(startSec: number) {
    const i = segments.findIndex((s) => startSec >= s.startSec && startSec < s.endSec);
    if (i < 0) return;
    const container = listRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-seg-index="${i}"]`) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // Allow other UI (Minutes evidence links) to jump to transcript/audio.
  useEffect(() => {
    function onJump(e: Event) {
      const ce = e as CustomEvent<{ startSec?: number }>;
      const t = Number(ce?.detail?.startSec);
      if (!Number.isFinite(t)) return;
      scrollToTime(t);
      jumpTo(t).catch(() => {});
    }
    window.addEventListener("dm:jumpTo", onJump as EventListener);
    return () => window.removeEventListener("dm:jumpTo", onJump as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments]);

  // (removed from UI) kept for potential future use
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  function splitAtCurrentTime() {
    const el = getAudio();
    if (!el) {
      setStatus("Audio player not found.");
      return;
    }

    const idx = Object.keys(selected)
      .filter((k) => selected[Number(k)])
      .map((k) => Number(k));

    if (idx.length !== 1) {
      setStatus("Select exactly one segment to split.");
      return;
    }

    const i = idx[0];
    const seg = segments[i];
    let t = el.currentTime;
    if (!(t > seg.startSec && t < seg.endSec)) {
      setStatus("Current playback time is outside the selected segment.");
      return;
    }

    // Use fine segments (word-based) to split accurately.
    const fineSlice = fine.filter((s) => s.endSec > seg.startSec && s.startSec < seg.endSec);
    if (fineSlice.length === 0) {
      setStatus("Missing fine-grained segments; cannot split accurately.");
      return;
    }

    // Snap to a nearby boundary to reduce time-point precision burden.
    t = snapToNearestBoundary(seg, t, fineSlice);

    const leftParts: Seg[] = [];
    const rightParts: Seg[] = [];
    for (const s of fineSlice) {
      if (s.endSec <= t) leftParts.push(s);
      else if (s.startSec >= t) rightParts.push(s);
      else {
        // Segment overlaps the split time; assign it to the closer side to avoid dropping text.
        const toLeft = t - s.startSec;
        const toRight = s.endSec - t;
        (toLeft >= toRight ? leftParts : rightParts).push(s);
      }
    }

    if (leftParts.length === 0 || rightParts.length === 0) {
      setStatus("Split point too close to the boundary. Move playback a bit and retry.");
      return;
    }

    const leftEnd = t;
    const rightStart = t;

    const left: Seg = {
      ...seg,
      startSec: Math.min(...leftParts.map((s) => s.startSec)),
      endSec: leftEnd,
      text: leftParts.map((s) => s.text).join(" "),
    };

    const right: Seg = {
      ...seg,
      startSec: rightStart,
      endSec: Math.max(...rightParts.map((s) => s.endSec)),
      text: rightParts.map((s) => s.text).join(" "),
    };

    pushUndoSnapshot(segments);
    setSegments((prev) => {
      const next = [...prev];
      next.splice(i, 1, left, right);
      return next;
    });

    setSelected({});
  }

  const anySelected = Object.values(selected).some(Boolean);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Ctrl/Cmd + Enter:
      // - If editing text: Save
      // - Else: split AFTER selected text (selected on left)
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        // Ctrl/Cmd + Enter: Save (when editing)
        if (editingIdx !== null) {
          e.preventDefault();
          save().catch((err) => setStatus(String(err?.message || err)));
        }
      }

      // Esc: exit edit mode
      if (e.key === "Escape") {
        setEditingIdx(null);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingIdx, segments, dirty, saving]);

  return (
    <div className="dm-editor">
      <div className="dm-editor-toolbar">
        <div className="p-2">
          {/* For E2E automation/debug: exposes playback time & allows querying active word/segment via data-* attributes */}
          <div id="playback-debug" data-audio-time="" style={{ display: "none" }} />

          {audioSrc && <audio
            ref={audioRef}
            className="w-full"
            controls
            src={audioSrc}
            onTimeUpdate={(e) => showTime(e.currentTarget)}
            onLoadedMetadata={(e) => showTime(e.currentTarget)}
          />}
        </div>

        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
          {speakerPanel ? (
            <div className="w-full rounded border border-dm-line p-2 text-sm space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium">{lang === "zh" ? "为发言人命名" : "Rename speakers"}</div>
                <button type="button" className="dm-button dm-compact" disabled={saving} onClick={() => setSpeakerPanel(false)}>{lang === "zh" ? "关闭" : "Close"}</button>
              </div>

              {Array.from(
                new Set(
                  segments.map((s) => String(s.speakerEdited || s.speakerRaw || "Speaker").trim()).filter(Boolean),
                ),
              ).map((sp) => {
                const sample = segments.find((segment) => (segment.speakerEdited || segment.speakerRaw) === sp);
                return (
                  <div key={sp} className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 text-xs text-dm-muted wrap-anywhere">{sp}</div>
                    {sample && audioSrc && <button type="button" className="dm-button dm-compact" onClick={() => playSegment(sample.startSec, Math.min(sample.startSec + 8, sample.endSec))} aria-label={lang === "zh" ? `试听 ${sp}` : `Play sample for ${sp}`}>
                      {lang === "zh" ? "试听" : "Play sample"}
                    </button>}
                    <input
                      className="dm-field flex-2 text-sm"
                      placeholder={lang === "zh" ? "显示名称" : "Display name"}
                      aria-label={lang === "zh" ? `${sp} 的名称` : `Name for ${sp}`}
                      disabled={saving}
                      autoFocus={initialSpeaker === sp}
                      maxLength={80}
                      value={speakerNameDraft[sp] || ""}
                      onChange={(e) => setSpeakerNameDraft((m) => ({ ...m, [sp]: e.target.value }))}
                    />
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="dm-primary"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    setStatus("Saving speaker names...");
                    try {
                      await patchTranscript({ speakerNameMap: speakerNameDraft });
                      setSpeakerNameMap(speakerNameDraft);
                      setStatus("Saved speaker names.");
                      onSaved?.();
                      setSpeakerPanel(false);
                    } catch (e: unknown) {
                      const msg = e instanceof Error ? e.message : String(e);
                      setStatus(`Save failed: ${msg}`);
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  {lang === "zh" ? "保存名称" : "Save names"}
                </button>

                <button
                  type="button"
                  className="dm-button dm-compact"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    setStatus("Clearing speaker names...");
                    try {
                      await patchTranscript({ speakerNameMap: {} });
                      setSpeakerNameMap({});
                      setSpeakerNameDraft({});
                      setStatus("Cleared speaker names.");
                      onSaved?.();
                    } catch (e: unknown) {
                      const msg = e instanceof Error ? e.message : String(e);
                      setStatus(`Clear failed: ${msg}`);
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  Clear
                </button>

                <div className="text-xs text-dm-muted">Applies to composed view and exports.</div>
              </div>
            </div>
          ) : null}
          {/* 1) Edit */}
          <div className="dm-editor-tools">
            <span className="px-1 text-xs text-dm-muted">{t("te.edit")}</span>
            <span className={`px-1 text-xs ${dirty ? "text-dm-accent" : "text-dm-muted"}`}>
              {saving ? t("te.saving") : dirty ? (lang === "zh" ? "尚未保存" : "Unsaved changes") :
                lastSavedAt ? (lang === "zh" ? "已保存 " : "Saved ") + new Date(lastSavedAt).toLocaleString() : ""}
            </span>
            <button
              className="dm-button dm-compact"
              disabled={undoStack.length === 0}
              onClick={doUndo}
              type="button"
            >
              {lang === "zh" ? "撤销" : "Undo"}
            </button>
            <button
              className="dm-button dm-compact"
              disabled={redoStack.length === 0}
              onClick={doRedo}
              type="button"
            >
              {lang === "zh" ? "重做" : "Redo"}
            </button>
            <button
              className="dm-primary"
              disabled={!dirty || saving}
              onClick={() => {
                save().catch((e) => setStatus(String((e as Error)?.message || e)));
              }}
              type="button"
              title={!dirty ? "No changes to save" : saving ? "Saving…" : "Save edits"}
            >
              {saving ? t("te.saving") : t("te.save")}
            </button>
          </div>

          <details className={styles.editorTools}>
            <summary>{lang === "zh" ? "查找替换与发言人筛选" : "Find, replace and filter speakers"}</summary>
            <div className={styles.actions}>
              <input className="dm-field" type="search" aria-label={lang === "zh" ? "查找" : "Find"} placeholder={lang === "zh" ? "查找" : "Find"}
                value={query} onChange={event => setQuery(event.target.value)} />
              <input className="dm-field" aria-label={lang === "zh" ? "替换为" : "Replace with"} placeholder={lang === "zh" ? "替换为" : "Replace with"}
                value={replacement} onChange={event => setReplacement(event.target.value)} />
              <select className="dm-field" aria-label={lang === "zh" ? "筛选发言人" : "Filter speakers"} value={speakerFilter}
                onChange={event => setSpeakerFilter(event.target.value)}>
                <option value="">{lang === "zh" ? "全部发言人" : "All speakers"}</option>
                {speakerOptions.map(key => <option key={key} value={key}>{speakerNameMap[key] || key}</option>)}
              </select>
              <button type="button" className="dm-button" disabled={!query || !segments.some(matches)} onClick={() => {
                commit(prev => prev.map(s => matches(s) ? { ...s, text: s.text.split(query).join(replacement) } : s));
                setQuery("");
              }}>{lang === "zh" ? "替换匹配片段" : "Replace matches"} ({segments.filter(matches).length})</button>
            </div>
          </details>
          {/* Speakers */}
          <div className="dm-editor-tools">
            <span className="px-1 text-xs text-dm-muted">Speakers</span>
            <button
              className="dm-button dm-compact"
              type="button"
              onClick={() => {
                if (!speakerPanel) setSpeakerNameDraft(speakerNameMap);
                setSpeakerPanel((v) => !v);
              }}
            >
              {speakerPanel ? (lang === "zh" ? "隐藏" : "Hide") : (lang === "zh" ? "为发言人命名" : "Rename speakers")}
            </button>
          </div>

          <details className={styles.editorTools} open={anySelected ? true : undefined}>
            <summary>{lang === "zh" ? "播放和分段工具" : "Playback and segment tools"}</summary>
            <div className={styles.advancedTools}>
              {/* 2) 微调 */}
              <div className="dm-editor-tools">
                <span className="px-1 text-xs text-dm-muted">{t("te.nudge")}</span>
                <button className="dm-button dm-compact" onClick={() => nudgeTime(-10)} type="button">
                  -10s
                </button>
                <button className="dm-button dm-compact" onClick={() => nudgeTime(-5)} type="button">
                  -5s
                </button>
                <button className="dm-button dm-compact" onClick={() => nudgeTime(-3)} type="button">
                  -3s
                </button>
                <button className="dm-button dm-compact" onClick={() => nudgeTime(3)} type="button">
                  +3s
                </button>
                <button className="dm-button dm-compact" onClick={() => nudgeTime(5)} type="button">
                  +5s
                </button>
                <button className="dm-button dm-compact" onClick={() => nudgeTime(10)} type="button">
                  +10s
                </button>
              </div>

              {/* 3) 播放 */}
              <div className="dm-editor-tools">
                <span className="px-1 text-xs text-dm-muted">{t("te.playback")}</span>
                <span className="px-1 text-xs text-dm-muted">{t("te.rate")} {rate}x</span>
                <span className="px-1 text-xs text-dm-muted">{t("te.time")} {audioTime === null ? "—" : `${audioTime.toFixed(2)}s`}</span>
                <button className="dm-button dm-compact" onClick={() => setPlaybackRate(0.25)} type="button">
                  0.25x
                </button>
                <button className="dm-button dm-compact" onClick={() => setPlaybackRate(0.5)} type="button">
                  0.5x
                </button>
                <button className="dm-button dm-compact" onClick={() => setPlaybackRate(1)} type="button">
                  1x
                </button>
                <button className="dm-button dm-compact" onClick={() => setPlaybackRate(2)} type="button">
                  2x
                </button>
                <button className="dm-button dm-compact" onClick={() => setPlaybackRate(5)} type="button">
                  5x
                </button>
                <button
                  className="dm-button dm-compact"
                  aria-pressed={autoScroll}
                  onClick={() => setAutoScroll((v) => !v)}
                  type="button"
                  title="Auto-scroll during playback to keep the active segment near the top third"
                >
                  {t("te.autoscroll")}:{autoScroll ? "ON" : "OFF"}
                </button>
              </div>

              {/* 4) 合并 */}
              <div className="dm-editor-tools">
                <span className="px-1 text-xs text-dm-muted">{t("te.merge")}</span>
                <button
                  className="dm-button dm-compact"
                  onClick={() => mergeConsecutiveSameSpeaker()}
                  type="button"
                  title="Merge consecutive segments with the same speaker"
                >
                  Merge same-speaker (global)
                </button>
                <button
                  className="dm-button dm-compact"
                  onClick={() => {
                    const idx = Object.keys(selected)
                      .filter((k) => selected[Number(k)])
                      .map((k) => Number(k))
                      .sort((a, b) => a - b);
                    if (idx.length === 0) {
                      setStatus("Select a range first (start/end segments)." );
                      return;
                    }
                    mergeConsecutiveSameSpeaker({ start: idx[0], end: idx[idx.length - 1] });
                  }}
                  disabled={!anySelected}
                  type="button"
                  title="Merge consecutive same-speaker segments within the selected range"
                >
                  Merge same-speaker (selection)
                </button>

                <select
                  className="dm-button dm-compact"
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
                  className="dm-button dm-compact"
                  disabled={!anySelected}
                  defaultValue=""
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) return;
                    applyName(v);
                    e.currentTarget.value = "";
                  }}
                >
                  <option value="">Quick assign name…</option>
                  {attendees.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </details>

          {saveError && <p role="alert">{saveError}</p>}
          {status ? <div className="px-2 pb-2 text-sm text-dm-accent" role="status">{status}</div> : null}
        </div>
      </div>

      <div ref={listRef} className="max-h-[70vh] overflow-auto divide-y divide-dm-line">
        {segments.length === 0 ? (
          <div className="p-3 text-sm text-dm-muted">(no transcript yet)</div>
        ) : (
          segments.map((s, i) => {
            if (!matches(s)) return null;
            const label = s.speakerEdited || s.speakerRaw;
            const speaker = s.nameEdited || speakerNameMap[label] || label;
            const isActive = audioTime !== null && audioTime >= s.startSec && audioTime < s.endSec;
            return (
              <div
                key={i}
                data-seg-index={i}
                data-seg-start={s.startSec}
                data-seg-end={s.endSec}
                data-active-seg={isActive ? "1" : "0"}
                className={`p-3 flex gap-3 ${isActive ? "bg-dm-soft" : ""}`}
              >
                <input type="checkbox" aria-label={`Select transcript segment ${i + 1}`} checked={!!selected[i]} onChange={() => toggle(i)} />
                <div className="min-w-0 flex-1 space-y-2 wrap-anywhere">
                  <div className="text-xs text-dm-muted flex items-center gap-2 flex-wrap">
                    <button
                      className="dm-button dm-compact"
                      type="button"
                      onClick={() => playSegment(s.startSec, s.endSec)}
                      title="Play this segment"
                    >
                      ▶
                    </button>

                    <button className="dm-link font-mono underline" onClick={() => jumpTo(s.startSec)} title="Jump to segment start">
                      {s.startSec.toFixed(1)}s
                    </button>
                    <span>→ {s.endSec.toFixed(1)}s</span>

                    <button
                      className="dm-button dm-compact"
                      type="button"
                      disabled={s.speakerRaw === "(silence)"}
                      onClick={() => setWordModeIdx((cur) => (cur === i ? null : i))}
                      title={s.speakerRaw === "(silence)" ? "Silence segment" : "Split by word: click a word to split at its boundary (Shift+click = before)"}
                    >
                      {wordModeIdx === i ? "Word split: ON" : "Word split"}
                    </button>

                    <button
                      className="dm-button dm-compact"
                      type="button"
                      onClick={() => setEditingIdx((cur) => (cur === i ? null : i))}
                      title="Edit this segment (Esc to exit, Cmd/Ctrl+Enter to save)"
                    >
                      {editingIdx === i ? "Edit: ON" : "Edit"}
                    </button>

                    <select className="dm-field" aria-label={lang === "zh" ? "仅改派本段" : "Reassign this segment"} value={label}
                      onChange={event => {
                        const speakerEdited = event.target.value;
                        commit(prev => prev.map((row, index) => i === index ? { ...row, speakerEdited, nameEdited: undefined } : row));
                      }}>
                      {speakerOptions.map(key => <option key={key} value={key}>{speakerNameMap[key] || key}</option>)}
                    </select>
                    <input
                      className="rounded border px-2 py-1 text-xs bg-transparent"
                      value={speaker}
                      onChange={(e) => renameOnlyThisSegment(i, e.target.value)}
                      title="Rename only this segment (does not affect others)"
                    />

                    <button
                      className="dm-button dm-compact"
                      type="button"
                      onClick={() => {
                        const label = s.speakerEdited || s.speakerRaw;
                        renameSpeakerLabel(label, speaker);
                        setStatus("Applied to all segments with the same speaker");
                        setTimeout(() => setStatus(""), 1500);
                      }}
                      title="Apply this name to all segments with the same speaker"
                    >
                      Apply to same speaker
                    </button>

                    {s.language ? <span className="text-dm-muted">[{s.language}]</span> : null}
                  </div>
                  {editingIdx === i ? (
                    <textarea
                      className="dm-field text-sm leading-6"
                      value={s.text}
                      rows={Math.min(12, Math.max(3, Math.ceil(s.text.length / 80)))}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (!textEdited[i]) pushUndoSnapshot(segments);
                        setSegments((prev) => prev.map((x, idx) => (idx === i ? { ...x, text: v } : x)));
                        setRedoStack([]);
                        setTextEdited((p) => ({ ...p, [i]: true }));
                      }}
                    />
                  ) : wordModeIdx === i || (isActive && !textEdited[i]) ? (
                    <div className="text-sm leading-7" title={wordModeIdx === i ? "Word mode" : "Playing: auto word highlight"}>
                      {s.speakerRaw === "(silence)" ? (
                        <span className="text-xs text-dm-muted italic">(silence)</span>
                      ) : (
                        (() => {
                          const words = pickWordsMerged();
                          const ws = words.filter(
                            (w) =>
                              typeof w.start === "number" &&
                              typeof w.end === "number" &&
                              w.end > s.startSec &&
                              w.start < s.endSec &&
                              (w.word || w.punctuated_word),
                          );
                          if (!ws.length) {
                            return <div className="text-xs text-dm-accent">(No word-level data available)</div>;
                          }
                          return ws.map((w, wi) => {
                            const token = String((w.punctuated_word || w.word || "").trim());
                            const splitTime = w.end;
                            const activeWord = audioTime !== null && audioTime >= w.start && audioTime < w.end;

                            // Default behavior (auto highlight while playing) should NOT split on click.
                            // Only enable click-to-split when user explicitly turns on Word split.
                            if (wordModeIdx !== i) {
                              return (
                                <span
                                  key={wi}
                                  data-word-index={wi}
                                  data-word-start={w.start}
                                  data-word-end={w.end}
                                  data-active-word={activeWord ? "1" : "0"}
                                  className={`inline-block rounded px-1 ${activeWord ? "bg-dm-soft text-dm-accent" : ""}`}
                                  title={activeWord ? "Playing" : ""}
                                >
                                  {token}{" "}
                                </span>
                              );
                            }

                            return (
                              <button
                                key={wi}
                                type="button"
                                data-word-index={wi}
                                data-word-start={w.start}
                                data-word-end={w.end}
                                data-active-word={activeWord ? "1" : "0"}
                                className={`inline-block rounded px-1 hover:bg-dm-soft ${
                                  activeWord ? "bg-dm-soft text-dm-accent" : ""
                                }`}
                                title="Click: split after this word; Shift+click: split before"
                                onClick={(e) => {
                                  const t = e.shiftKey ? w.start : splitTime;
                                  // If shiftKey, split BEFORE this word; else AFTER this word.
                                  splitSegmentAtTime(i, t);
                                }}
                              >
                                {token}{" "}
                              </button>
                            );
                          });
                        })()
                      )}
                    </div>
                  ) : (
                    <div
                      className="text-sm whitespace-pre-wrap"
                      data-seg-index={i}
                      tabIndex={0}
                      onMouseUp={(e) => captureTextSelection(i, e.currentTarget)}
                      onKeyUp={(e) => captureTextSelection(i, e.currentTarget as HTMLElement)}
                      onPointerUp={(e) => captureTextSelection(i, e.currentTarget as HTMLElement)}
                      title={
                        "(Note: split-by-selection is disabled)\n" +
                        (textSel?.segIndex === i ? `Selected: ${textSel.text.slice(0, 40)}…` : "")
                      }
                    >
                      {s.text}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
