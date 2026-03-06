"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import React, { Suspense, useMemo, useState } from "react";

function SignInInner() {
  const [email, setEmail] = useState("");
  const sp = useSearchParams();
  const error = sp.get("error");

  const msg = useMemo(() => {
    if (!error) return null;
    if (error === "OAuthCallback") return "Google login failed during callback. See server logs for details.";
    if (error === "OAuthAccountNotLinked") return "This email is already linked to a different sign-in method.";
    if (error === "Configuration") return "Auth server configuration error.";
    return `Sign-in error: ${error}`;
  }, [error]);

  return (
    <main className="mx-auto max-w-lg p-6 space-y-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>

      {msg ? <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{msg}</div> : null}

      <div className="space-y-3">
        <button
          className="w-full rounded bg-black text-white px-4 py-2 text-sm"
          onClick={() => signIn("google", { callbackUrl: "/" })}
          type="button"
        >
          Continue with Google
        </button>
      </div>

      <div className="rounded border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <div className="text-sm font-medium">Email magic link</div>
        <input
          className="w-full rounded border border-neutral-200 dark:border-neutral-800 bg-transparent p-2 text-sm"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button
          className="rounded border px-3 py-2 text-sm"
          onClick={() => signIn("email", { email, callbackUrl: "/" })}
          type="button"
          disabled={!email.trim()}
        >
          Send magic link
        </button>
        <div className="text-xs text-neutral-500">Requires EMAIL_SERVER + EMAIL_FROM configured on the server.</div>
      </div>
    </main>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInInner />
    </Suspense>
  );
}
