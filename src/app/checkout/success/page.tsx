"use client";

import { Suspense, useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import copy from "@/app/flowCopy.json";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageFrame, StatusPanel } from "../../PageFrame";

function Inner() {
  const ui = copy[useI18n().locale];
  const sp = useSearchParams();
  const meetingId = sp.get("meetingId") || "";

  useEffect(() => {
    if (!meetingId) return;
    const target = `/meetings/${meetingId}?paid=1`;

    // If opened as a popup from the meeting page, refresh the opener and close.
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.location.href = target;
        window.close();
        return;
      }
    } catch {
      // ignore
    }

    // Fallback: normal navigation.
    window.location.href = target;
  }, [meetingId]);

  return (
    <StatusPanel icon="clock" title={meetingId ? ui.returningMeeting : ui.returnHome}>
      <p role="status">{meetingId ? ui.checkPaid : ui.checkStatus}</p>
      <Link className="dm-primary" href={meetingId ? `/meetings/${meetingId}?paid=1` : "/"}>
        {meetingId ? ui.returnMeeting : ui.back}
      </Link>
    </StatusPanel>
  );
}

export default function CheckoutSuccessPage() {
  const ui = copy[useI18n().locale];
  return (
    <PageFrame>
      <Suspense fallback={<StatusPanel icon="clock" title={ui.returning} />}>
        <Inner />
      </Suspense>
    </PageFrame>
  );
}
