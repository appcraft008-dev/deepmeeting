export type ShareKind = "brief" | "minutes";

export type ShareLink = {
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
