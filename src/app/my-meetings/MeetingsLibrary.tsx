"use client";

import { hasFullResults } from "@/lib/meetingPayments";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import MeetingSave from "../MeetingSave";
import { useI18n } from "@/lib/i18n";

type MeetingRow = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  archivedAt: string | null;
  payStatus: string;
  saved: boolean;
  canSave: boolean;
};

const labels = {
  en: {
    title: "My Meetings", signOut: "Sign out", newMeeting: "New meeting", loading: "Loading meetings…",
    signIn: "Sign in", browserMeetings: "Meetings on this browser", keepMeetings: "Sign in to find your saved meetings on other devices.",
    savedMeetings: "Saved to your account",
    loadError: "Could not load your meetings.", retry: "Try again", empty: "Your meetings will appear here when you record or upload audio.",
    archived: "Archived", ready: "Ready", preview: "Preview ready", expired: "Preview expired", processing: "Processing", failed: "Needs attention",
    previewUnavailable: "Preview unavailable", preparing: "Preparing full results",
  },
  zh: {
    title: "我的会议", signOut: "退出登录", newMeeting: "新会议", loading: "正在加载会议…",
    signIn: "登录", browserMeetings: "此浏览器的会议", keepMeetings: "登录后，可在其他设备找回已保存的会议。",
    savedMeetings: "已保存到账号",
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

export default function MeetingsLibrary({ email, signedIn, openSave }: { email?: string | null; signedIn: boolean; openSave: boolean }) {
  const { lang } = useI18n();
  const copy = labels[lang];
  const [rows, setRows] = useState<MeetingRow[] | "error" | null>(null);
  const date = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", { dateStyle: "medium" });

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/meetings?includeArchived=1", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load meetings");
      const result = await response.json() as { meetings: MeetingRow[] };
      if (!signal?.aborted) setRows(result.meetings);
    } catch {
      if (!signal?.aborted) setRows("error");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1>{copy.title}</h1>
          <p className="mt-2 break-all text-sm text-dm-muted">{email || copy.browserMeetings}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="dm-primary" href="/">{copy.newMeeting}</Link>
          {signedIn
            ? <button className="dm-button" type="button" onClick={() => signOut({ callbackUrl: "/" })}>{copy.signOut}</button>
            : <Link className="dm-button" href="/signin?callbackUrl=%2Fmy-meetings">{copy.signIn}</Link>}
        </div>
      </div>

      {Array.isArray(rows) && rows.some(meeting => meeting.canSave) && (
        <div className="grid justify-items-start gap-2">
          <p className="text-sm text-dm-muted">{copy.keepMeetings}</p>
          <MeetingSave signedIn={signedIn} openOnReturn={openSave} onSaved={() => { void load(); }} />
        </div>
      )}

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
                    <div className="grid justify-items-start gap-1">
                      <span className="dm-meeting-state">{statusLabel(meeting, copy)}</span>
                      {signedIn && meeting.saved && <span className="text-xs text-dm-muted">{copy.savedMeetings}</span>}
                      {signedIn && meeting.canSave && <span className="text-xs text-dm-muted">{copy.browserMeetings}</span>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
    </>
  );
}
