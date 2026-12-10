"use client";

import { Suspense, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageFrame, StatusPanel } from "../../PageFrame";

function Inner() {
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
    <StatusPanel title={meetingId ? "Payment canceled" : "Return to DeepMeeting"}>
      <p role="status">{meetingId ? "You can return to the meeting and try again when you’re ready." : "Open your meeting to check its current status."}</p>
      <Link className="dm-primary" href={meetingId ? `/meetings/${meetingId}?canceled=1` : "/"}>
        {meetingId ? "Return to meeting" : "Back to home"}
      </Link>
    </StatusPanel>
  );
}

export default function CheckoutCancelPage() {
  return (
    <PageFrame>
      <Suspense fallback={<StatusPanel title="Returning to DeepMeeting" />}>
        <Inner />
      </Suspense>
    </PageFrame>
  );
}
