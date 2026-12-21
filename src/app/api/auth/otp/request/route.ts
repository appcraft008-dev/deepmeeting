import labels from "@/app/signin/signinCopy.json";
import { systemLanguage } from "@/lib/workspaceLanguage";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { issueEmailLoginCode } from "@/lib/emailLogin";
import { sendDeepMeetingMail } from "@/lib/mail";
import { normalizeMeetingEmail } from "@/lib/meetingLink";
import { readOtpRequest } from "../requestBody";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await readOtpRequest(request);
  const email = normalizeMeetingEmail(body?.email);
  if (!email) return NextResponse.json({ error: "invalid_email" }, { status: 400 });

  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  try {
    const issued = await issueEmailLoginCode(prisma, { email, secret });
    if (!issued) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

    const { challenge, code } = issued;
    const copy = labels[systemLanguage(typeof body?.lang === "string" ? body.lang : "en")];
    const message = {
      subject: "DeepMeeting · " + copy.subject,
      text: `DeepMeeting · ${copy.subject}\n${code}\n${copy.valid}\n\n${copy.ignore}`,
    };
    await sendDeepMeetingMail({ to: email, ...message }, "login");
    return NextResponse.json({ challenge }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Could not send DeepMeeting sign-in code");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
