import copy from "@/app/share/shareCopy.json";
import { systemLanguage } from "@/lib/workspaceLanguage";
import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { createMeetingToken, normalizeMeetingEmail, validMeetingToken } from "@/lib/meetingLink";
import { hasFullResults, meetingAudioExpiresAt } from "@/lib/meetingPayments";
import { issueEmailLoginCode, consumeEmailCode } from "@/lib/emailLogin";
import { readOtpRequest } from "../../auth/otp/requestBody";
import { sendDeepMeetingMail } from "@/lib/mail";
import { streamAudio } from "@/lib/streamAudio";

type Context = { params: Promise<{ token: string }> };
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const stop = (status: number, reason = "") => new Response(null, { status, headers: { ...headers, "X-Share-State": reason } });
const secret = () => process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;

async function access(ctx: Context) {
  const { token } = await ctx.params;
  const link = await prisma.meetingShare.findUnique({
    where: { id: token },
    select: { id: true, ownerId: true, recipient: true, publicRead: true, expiresAt: true, revokedAt: true, revision: true,
      meeting: { select: { userId: true, payStatus: true, archivedAt: true, createdAt: true, paidAt: true, audioObjectKey: true, audioFilename: true } } },
  });
  if (!link || link.ownerId !== link.meeting.userId || !hasFullResults(link.meeting.payStatus)) return stop(410);
  if (link.revokedAt || link.meeting.archivedAt) return stop(410,"revoked");
  if (link.expiresAt <= new Date()) return stop(410,"expired");
  if (link.publicRead && process.env.DEEPMEETING_PUBLIC_SHARES !== "true") return stop(410);
  return link;
}

export async function GET(req: NextRequest, ctx: Context) {
  const link = await access(ctx);
  if (link instanceof Response) return link;
  const user = (await auth())?.user;
  const invited = user?.emailVerified && normalizeMeetingEmail(user.email) === link.recipient;
  if (!link.publicRead && !invited && !validMeetingToken(req.cookies.get("dm_share")?.value,
    "share:"+link.id, link.recipient, Date.now(), secret())) return stop(user ? 403 : 401);

  const snapshot = await prisma.meetingShare.findUnique({
    where: { id: link.id, revokedAt: null, revision: link.revision, expiresAt: { gt: new Date() },
      meeting: { userId: link.ownerId, archivedAt: null, payStatus: link.meeting.payStatus } },
    select: { title: true, content: true, kind: true, expiresAt: true, transcript: true, audio: true, download: true },
  });
  if (!snapshot) return stop(410);
  const { audio, download, transcript, ...text } = snapshot;
  const expires = meetingAudioExpiresAt(link.meeting);
  const resource = req.nextUrl.searchParams.get("resource");
  if (resource === "audio") {
    if (!audio || (req.nextUrl.searchParams.has("download") && !download)) return stop(403);
    if (!expires || expires <= new Date()) return stop(410);
    const filename = "audio" + path.extname(link.meeting.audioFilename);
    const file = path.join(process.cwd(),"data","uploads",link.meeting.audioObjectKey);
    const response = await streamAudio(req,file,filename,req.nextUrl.searchParams.has("download")).catch(()=>null);
    if (!response) return stop(410);
    response.headers.set("X-Content-Type-Options","nosniff");
    return response;
  }
  if (resource === "download") {
    if (!download) return stop(403);
    return new Response([text.title,text.content,transcript].filter(Boolean).join("\n\n"), { headers: {
      ...headers, "Content-Type":"text/plain; charset=utf-8", "Content-Disposition":'attachment; filename="meeting.txt"',
    } });
  }
  if (resource) return stop(404);
  return Response.json({ ...text, ...(audio && { audioExpiresAt: expires }), ...(download && { download }),
    ...(transcript && { transcript }) }, { headers: { ...headers, "X-Share-Guest": user ? "0" : "1", "X-Share-Public": link.publicRead ? "1" : "0" } });
}

export async function POST(req: NextRequest, ctx: Context) {
  const link = await access(ctx);
  if (link instanceof Response) return link;
  const body = await readOtpRequest(req);
  const recipient = normalizeMeetingEmail(body?.email);
  if (!body || link.publicRead || !recipient || recipient !== link.recipient) return stop(403);
  const key = secret();
  if (!key) return stop(503);
  // This namespace cannot be used as a login address, even for the same recipient.
  const scope = { email: "share:"+link.id+":"+recipient, secret: key };
  if (body.action === "send") {
    const issued = await issueEmailLoginCode(prisma, scope);
    if (!issued) return stop(429);
    try {
      const t = copy[systemLanguage(typeof body.lang === "string" ? body.lang : "en")];
      await sendDeepMeetingMail({ to: recipient, subject: "DeepMeeting · " + t.mailCode,
          text: [t.mailCode, issued.code, t.valid, t.warning].join("\n") }, "login");
    } catch { return stop(503); }
    return Response.json({ challenge: issued.challenge }, { headers });
  }
  const { challenge, code } = body;
  if (body.action !== "verify" || typeof challenge !== "string" || typeof code !== "string" || !/^\d{6}$/.test(code)) return stop(400);
  const accepted = await prisma.$transaction(tx => consumeEmailCode(tx,{...scope,challenge,code}));
  if (!accepted) return stop(400);
  const response = NextResponse.json({ ok: true },{ headers });
  const until = Math.min(link.expiresAt.getTime(), Date.now()+3600000);
  response.cookies.set("dm_share", createMeetingToken("share:"+link.id,recipient,until,key), {
    path: "/api/share/"+link.id, httpOnly: true, sameSite: "lax", secure: process.env.NEXTAUTH_URL?.startsWith("https://"),
  });
  return response;
}
