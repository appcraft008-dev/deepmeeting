"use client";

import copy from "./flowCopy.json";
import { useI18n } from "@/lib/i18n";

export default function RecordingDownload({ filename, href, originalFilename }: { filename: string; href?: string; originalFilename?: string }) {
  const { locale } = useI18n();
  const ui = copy[locale];
  const title = ui.backup;

  return (
    <section className="dm-alert grid gap-2 text-start text-sm wrap-anywhere" aria-label={title}>
      <p><strong>{title}</strong> <bdi>{filename}</bdi></p>
      <p className="text-dm-muted">
        {ui.findFile}
      </p>
      <details>
        <summary className="cursor-pointer">{ui.locations}</summary>
        <ul className="mt-2 list-disc space-y-1 ps-5 text-dm-muted">
          <li>{ui.computer}</li>
          <li>{ui.android}</li>
          <li>{ui.ios}</li>
        </ul>
      </details>
      {href && <a className="dm-link w-fit" href={href} download={originalFilename ?? filename}>{originalFilename ? ui.original : ui.downloadAgain}</a>}
    </section>
  );
}
