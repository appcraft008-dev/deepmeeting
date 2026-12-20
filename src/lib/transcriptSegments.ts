export type EditableTranscriptSegment = {
  startSec: number;
  endSec: number;
  speakerRaw: string;
  text: string;
  speakerEdited?: string;
  nameEdited?: string;
};

// Limit the source before merging adjacent turns, including edits and repair overlays.
export function previewSegments<T extends EditableTranscriptSegment>(segments: T[], limit: number) {
  return segments.filter(s => s.startSec >= 0 && s.startSec < limit && s.endSec <= limit);
}

function countWordsOrHan(text: string) {
  const value = String(text || "").trim();
  if (!value) return 0;

  const han = value.match(/\p{Script=Han}/gu)?.length || 0;
  if (han > 0) return han;

  return value.split(/\s+/).filter(Boolean).length;
}

function speakerIdentity(segment: EditableTranscriptSegment) {
  return String(segment.nameEdited || segment.speakerEdited || segment.speakerRaw || "").trim();
}

export function autoMergeSameSpeaker(
  segments: EditableTranscriptSegment[],
  opts?: { maxWords?: number; maxSec?: number; maxGapSec?: number },
) {
  const maxWords = opts?.maxWords ?? 300;
  const maxSec = opts?.maxSec ?? 150;
  const maxGapSec = opts?.maxGapSec ?? 1.5;

  const out: EditableTranscriptSegment[] = [];
  const sorted = segments.slice().sort((a, b) => a.startSec - b.startSec);

  for (const segment of sorted) {
    const previous = out[out.length - 1];
    if (!previous) {
      out.push({ ...segment });
      continue;
    }

    const sameSpeaker = speakerIdentity(previous) && speakerIdentity(previous) === speakerIdentity(segment);
    const gap = Math.max(0, segment.startSec - previous.endSec);

    if (!sameSpeaker || gap > maxGapSec) {
      out.push({ ...segment });
      continue;
    }

    const mergedText = previous.text.trim()
      ? `${previous.text.trim()} ${segment.text.trim()}`.trim()
      : segment.text.trim();
    const mergedSec = Math.max(previous.endSec, segment.endSec) - previous.startSec;

    if (mergedSec > maxSec || countWordsOrHan(mergedText) > maxWords) {
      out.push({ ...segment });
      continue;
    }

    previous.endSec = Math.max(previous.endSec, segment.endSec);
    previous.text = mergedText;
  }

  return out;
}

export function pickEditableSegments(
  editedJson: { segments?: unknown; userSegments?: unknown } | null | undefined,
  rawJson: { segments?: unknown } | null | undefined,
): EditableTranscriptSegment[] {
  if (Array.isArray(editedJson?.userSegments)) {
    return editedJson.userSegments as EditableTranscriptSegment[];
  }
  if (Array.isArray(editedJson?.segments)) {
    return editedJson.segments as EditableTranscriptSegment[];
  }
  return Array.isArray(rawJson?.segments)
    ? (rawJson.segments as EditableTranscriptSegment[])
    : [];
}
