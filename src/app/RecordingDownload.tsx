"use client";

import { useI18n } from "@/lib/i18n";

export default function RecordingDownload({ filename, href, originalFilename }: { filename: string; href?: string; originalFilename?: string }) {
  const { lang } = useI18n();
  const zh = lang === "zh";
  const title = zh ? "本地录音备份" : "Local recording backup";

  return (
    <section className="dm-alert grid gap-2 text-start text-sm wrap-anywhere" aria-label={title}>
      <p><strong>{title}</strong> <bdi>{filename}</bdi></p>
      <p className="text-dm-muted">
        {zh
          ? "在浏览器的「下载」列表中按文件名查找，那里会显示保存位置。"
          : "Find this file by name in your browser’s downloads to see where it was saved."}
      </p>
      <details>
        <summary className="cursor-pointer">{zh ? "各设备的默认下载位置" : "Default download locations"}</summary>
        <ul className="mt-2 list-disc space-y-1 ps-5 text-dm-muted">
          <li>{zh ? "电脑 ·「下载」文件夹" : "Computer · Downloads folder"}</li>
          <li>{zh ? "Android · Chrome 菜单 → 下载内容，或文件管理器 → 下载" : "Android · Chrome menu → Downloads, or your file manager → Downloads"}</li>
          <li>{zh ? "iPhone 或 iPad · 文件 → 浏览 → 下载项。根据设置，可能位于「我的 iPhone」或 iCloud Drive 下" : "iPhone or iPad · Files → Browse → Downloads, under On My iPhone/iPad or iCloud Drive depending on your settings"}</li>
        </ul>
      </details>
      {href && <a className="dm-link w-fit" href={href} download={originalFilename ?? filename}>{originalFilename ? (zh ? "下载浏览器原始格式" : "Download in original browser format") : (zh ? "重新下载录音" : "Download recording again")}</a>}
    </section>
  );
}
