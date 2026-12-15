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
    const message = body?.lang === "zh"
      ? { subject: "DeepMeeting 登录验证码", text: `你的 DeepMeeting 登录验证码为 ${code}，10 分钟内有效。\n\n如果你没有请求验证码，可以忽略这封邮件。` }
      : { subject: "Your DeepMeeting sign-in code", text: `Your DeepMeeting sign-in code is ${code}. It expires in 10 minutes.\n\nIf you didn't request a code, you can ignore this email.` };
    await sendDeepMeetingMail({ to: email, ...message }, "login");
    return NextResponse.json({ challenge }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Could not send DeepMeeting sign-in code");
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
