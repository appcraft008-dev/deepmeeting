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
    <StatusPanel title={meetingId ? "Returning to your meeting" : "Return to DeepMeeting"}>
      <p role="status">{meetingId ? "The meeting page will show the latest payment and processing status." : "Open your meeting to check its current status."}</p>
      <Link className="dm-primary" href={meetingId ? `/meetings/${meetingId}?paid=1` : "/"}>
        {meetingId ? "Return to meeting" : "Back to home"}
      </Link>
    </StatusPanel>
  );
}

export default function CheckoutSuccessPage() {
  return (
    <PageFrame>
      <Suspense fallback={<StatusPanel title="Returning to DeepMeeting" />}>
        <Inner />
      </Suspense>
    </PageFrame>
  );
}
