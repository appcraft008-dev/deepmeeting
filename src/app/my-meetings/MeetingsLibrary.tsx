"use client";

import { hasFullResults } from "@/lib/meetingPayments";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";

type MeetingRow = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  archivedAt: string | null;
  payStatus: string;
};

const labels = {
  en: {
    title: "My Meetings", signOut: "Sign out", newMeeting: "New meeting", loading: "Loading meetings…",
    loadError: "Could not load your meetings.", retry: "Try again", empty: "Your meetings will appear here when you record or upload audio.",
    archived: "Archived", ready: "Ready", preview: "Preview ready", expired: "Preview expired", processing: "Processing", failed: "Needs attention",
    previewUnavailable: "Preview unavailable", preparing: "Preparing full results",
  },
  zh: {
    title: "我的会议", signOut: "退出登录", newMeeting: "新会议", loading: "正在加载会议…",
    loadError: "无法加载你的会议。", retry: "重试", empty: "录制或上传音频后，你的会议会显示在这里。",
    archived: "已归档", ready: "已完成", preview: "可查看预览", expired: "预览已过期", processing: "正在处理", failed: "处理失败",
    previewUnavailable: "无法预览", preparing: "正在生成完整结果",
  },
};

function statusLabel(meeting: MeetingRow, copy: (typeof labels)[keyof typeof labels]) {
  if (meeting.archivedAt) return copy.archived;
  if (meeting.status === "ERROR" || meeting.status === "FAILED") return copy.failed;
  if (meeting.status === "PREVIEW_EXPIRED") return copy.expired;
  if (meeting.status === "PREVIEW_LIMIT") return copy.previewUnavailable;
  if (meeting.status === "DONE" && hasFullResults(meeting.payStatus)) return copy.ready;
  if (hasFullResults(meeting.payStatus)) return copy.preparing;
  if (meeting.status === "PREVIEW_DONE" || meeting.status === "DONE") return copy.preview;
  return copy.processing;
}

export default function MeetingsLibrary({ email }: { email?: string | null }) {
  const { lang } = useI18n();
  const copy = labels[lang];
  const [rows, setRows] = useState<MeetingRow[] | "error" | null>(null);
  const date = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", { dateStyle: "medium" });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      await fetch("/api/auth/claim-guest", { method: "POST", signal }).catch(() => undefined);
      if (signal.aborted) return;
      try {
        const response = await fetch("/api/meetings?includeArchived=1", { cache: "no-store", signal });
        if (!response.ok) throw new Error("Could not load meetings");
        const result = await response.json() as { meetings: MeetingRow[] };
        if (!signal.aborted) setRows(result.meetings);
      } catch {
        if (!signal.aborted) setRows("error");
      }
    }

    void load();
    return () => controller.abort();
  }, []);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1>{copy.title}</h1>
          {email ? <p className="mt-2 break-all text-sm text-dm-muted">{email}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="dm-primary" href="/">{copy.newMeeting}</Link>
          <button className="dm-button" type="button" onClick={() => signOut({ callbackUrl: "/" })}>{copy.signOut}</button>
        </div>
      </div>

      {rows === null ? <p className="dm-panel text-dm-muted" role="status">{copy.loading}</p>
        : rows === "error" ? (
          <div className="dm-alert flex flex-wrap items-center justify-between gap-3" data-tone="error" role="alert">
            <p>{copy.loadError}</p>
            <button className="dm-button" type="button" onClick={() => window.location.reload()}>{copy.retry}</button>
          </div>
        ) : rows.length === 0 ? <p className="dm-panel text-dm-muted">{copy.empty}</p>
          : (
            <ul className="divide-y divide-dm-line overflow-hidden rounded-xl border border-dm-line">
              {rows.map((meeting) => (
                <li key={meeting.id}>
                  <Link className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-dm-surface px-4 py-4 hover:bg-dm-soft focus-visible:-outline-offset-2" href={`/meetings/${meeting.id}`}>
                    <div className="min-w-0">
                      <p className="break-words font-medium">{meeting.title}</p>
                      <time className="mt-1 block text-sm text-dm-muted" dateTime={meeting.createdAt}>{date.format(new Date(meeting.createdAt))}</time>
                    </div>
                    <span className="dm-meeting-state">{statusLabel(meeting, copy)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
    </>
  );
}
