export type ShareKind = "brief" | "minutes";

export type ShareLink = SharePermissions & {
  previous?: { title: string; content: string };
  id: string;
  kind: ShareKind;
  recipient: string;
  expiresAt: string;
  revision: number;
  changed: boolean;
};

// A text-only share has no permission to reference the recording.
export function shareText(text: string | null | undefined) {
  return (text ?? "").replace(/\{\{(?:s|t):[^}]*\}\}/g, "").trim();
}

export type SharePermissions = { publicRead: boolean; audio: boolean; download: boolean; transcript: string | null };

export function transcriptText(segments: { text: string; speakerRaw?: string; speakerEdited?: string; nameEdited?: string }[]) {
  return segments.map(s => [s.nameEdited || s.speakerEdited || s.speakerRaw, s.text].filter(Boolean).join(" · ")).join("\n");
}
