export const readingSizes = [16, 18, 20];
export const shareDurations = [1, 7, 30];

export function displayName(value: unknown) {
  if (typeof value !== "string" || value.length > 80 || /[\p{Cc}\p{Bidi_Control}]/u.test(value)) return null;
  return value.trim() || null;
}
