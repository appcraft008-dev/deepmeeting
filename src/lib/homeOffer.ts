export function homeOffer(labels: { free: string; paid: string }, locale: string, previewSeconds: number | null) {
  if (previewSeconds === null) return labels.free;
  const minutes = previewSeconds % 60 === 0;
  const time = new Intl.NumberFormat(locale, {
    style: "unit", unit: minutes ? "minute" : "second",
  }).format(minutes ? previewSeconds / 60 : previewSeconds);
  return labels.paid.replace("{time}", time);
}
