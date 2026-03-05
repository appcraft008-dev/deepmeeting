"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";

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

  return <div className="text-sm text-neutral-600">Payment successful. Redirecting…</div>;
}

export default function CheckoutSuccessPage() {
  return (
    <main className="p-6">
      <Suspense fallback={<div className="text-sm text-neutral-600">Redirecting…</div>}>
        <Inner />
      </Suspense>
    </main>
  );
}
