import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { redeemEmailLoginCode } from "@/lib/emailLogin";
import { normalizeMeetingEmail } from "@/lib/meetingLink";
import { readOtpRequest } from "../requestBody";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const body = await readOtpRequest(request);
  const email = normalizeMeetingEmail(body?.email);
  const challenge = body?.challenge;
  const code = body?.code;
  const invalid = () => NextResponse.json({ error: "invalid_code" }, { status: 400 });
  if (!email || typeof challenge !== "string" || !/^[\da-f-]{36}$/.test(challenge) ||
      typeof code !== "string" || !/^\d{6}$/.test(code)) return invalid();

  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  // Match NextAuth's secure-cookie selection behind the configured public URL or trusted proxy.
  const trustHost = process.env.VERCEL ?? process.env.AUTH_TRUST_HOST;
  const authUrl = process.env.NEXTAUTH_URL;
  const secure = trustHost ? request.headers.get("x-forwarded-proto") !== "http" : !!authUrl && !authUrl.startsWith("http://");
  const cookie = `${secure ? "__Secure-" : ""}next-auth.session-token`;
  try {
    const session = await redeemEmailLoginCode(prisma, {
      email, secret, challenge, code, previousSessionToken: request.cookies.get(cookie)?.value,
    });
    if (!session) return invalid();

    const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(cookie, session.sessionToken, {
      httpOnly: true, secure, sameSite: "lax", path: "/", expires: session.expires,
    });
    return response;
  } catch {
    console.error("Could not verify DeepMeeting sign-in code");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
