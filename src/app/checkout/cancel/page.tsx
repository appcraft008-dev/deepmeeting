"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";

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

  return <div className="text-sm text-neutral-600">Payment canceled. Redirecting…</div>;
}

export default function CheckoutCancelPage() {
  return (
    <main className="p-6">
      <Suspense fallback={<div className="text-sm text-neutral-600">Redirecting…</div>}>
        <Inner />
      </Suspense>
    </main>
  );
}
