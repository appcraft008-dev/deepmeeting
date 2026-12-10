import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { meetingCookieName, meetingLinkAge, siteOrigin, validMeetingToken } from "@/lib/meetingLink";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = `/meetings/${encodeURIComponent(id)}`;
  const token = req.nextUrl.searchParams.get("token");
  const origin = siteOrigin();
  const meeting = token ? await prisma.meeting.findUnique({ where: { id }, select: { resultEmail: true } }) : null;
  if (!token || !meeting?.resultEmail || !validMeetingToken(token, id, meeting.resultEmail)) {
    const signIn = new URL("/signin", origin);
    signIn.searchParams.set("callbackUrl", path);
    const response = NextResponse.redirect(signIn);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  const response = NextResponse.redirect(new URL(path, origin));
  response.cookies.set(meetingCookieName(id), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https:"),
    path: "/",
    maxAge: meetingLinkAge,
  });
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  return response;
}
