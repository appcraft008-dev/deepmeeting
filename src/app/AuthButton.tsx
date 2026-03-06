"use client";

import { signIn, signOut, useSession } from "next-auth/react";

export default function AuthButton() {
  const { data, status } = useSession();

  if (status === "loading") return <div className="text-xs text-neutral-500">Loading…</div>;

  if (!data?.user) {
    return (
      <button className="rounded border px-3 py-1.5 text-sm" onClick={() => signIn(undefined, { callbackUrl: "/" })} type="button">
        Sign in
      </button>
    );
  }

  const userId = (data.user as unknown as { id?: string }).id;

  return (
    <div className="flex items-center gap-2">
      <div className="text-xs text-neutral-500 max-w-[260px] truncate">
        {data.user.email || data.user.name}
        {process.env.NODE_ENV !== "production" && userId ? (
          <span className="ml-2 text-[11px] text-neutral-400">(id: {userId})</span>
        ) : null}
      </div>
      <button className="rounded border px-3 py-1.5 text-sm" onClick={() => signOut({ callbackUrl: "/" })} type="button">
        Sign out
      </button>
    </div>
  );
}
