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
    const target = `/meetings/${meetingId}?canceled=1`;

    try {
      if (window.opener && !window.opener.closed) {
        window.opener.location.href = target;
        window.close();
        return;
      }
    } catch {
      // ignore
    }

    window.location.href = target;
  }, [meetingId]);

  return (
    <StatusPanel icon="card" title={meetingId ? ui.canceled : ui.returnHome}>
      <p role="status">{meetingId ? ui.retryPayment : ui.checkStatus}</p>
      <Link className="dm-primary" href={meetingId ? `/meetings/${meetingId}?canceled=1` : "/"}>
        {meetingId ? ui.returnMeeting : ui.back}
      </Link>
    </StatusPanel>
  );
}

export default function CheckoutCancelPage() {
  const ui = copy[useI18n().locale];
  return (
    <PageFrame>
      <Suspense fallback={<StatusPanel icon="card" title={ui.returning} />}>
        <Inner />
      </Suspense>
    </PageFrame>
  );
}
