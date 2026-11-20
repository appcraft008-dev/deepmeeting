"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { PageFrame, StatusPanel } from "../PageFrame";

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
    <StatusPanel title="Sign in">
      <p>Access your meeting recordings, transcripts and minutes.</p>

      <div className="mt-6 grid gap-5">
        {msg ? <div role="alert" className="dm-alert text-sm" data-tone="error">{msg}</div> : null}
        <button
          className="dm-button w-full"
          onClick={() => signIn("google", { callbackUrl: "/" })}
          type="button"
        >
          Continue with Google
        </button>

        <div className="grid gap-3 border-t border-dm-line pt-5">
          <label className="grid gap-2 text-sm font-medium">
            Email address
            <input
              className="dm-field"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <button
            className="dm-primary w-full"
            onClick={() => signIn("email", { email, callbackUrl: "/" })}
            type="button"
            disabled={!email.trim()}
          >
            Send sign-in link
          </button>
        </div>
      </div>
    </StatusPanel>
  );
}

export default function SignInPage() {
  return (
    <PageFrame>
      <Suspense fallback={<StatusPanel title="Sign in" />}>
        <SignInInner />
      </Suspense>
    </PageFrame>
  );
}
