import { reserveCredit, testBillingKey } from "@/lib/billing";
import { isMinutesLanguage } from "@/lib/minutesModes";
import { auth } from "@/auth";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { eligibleForTrial } from "@/lib/proTrial";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!["generate", "later", "cancel", "credit"].includes(body?.action) || !Number.isInteger(body.revision)) {
    return new Response(null, { status: 400 });
  }
  if (body.outputLang !== undefined && !isMinutesLanguage(body.outputLang)) return new Response(null, { status: 400 });
  const meeting = await prisma.meeting.findUnique({
    where: { id, userId, archivedAt: null, payStatus: "FREE", NOT: { transcription: { prefix: true } } },
    select: {
      trialState: true, transcript: { select: { rawJson: true, revision: true } },
      user: { select: { proTrial: true } },
    },
  });
  const grant = meeting?.user?.proTrial;
  if (body.action === "credit") {
    if (!testBillingKey() || !meeting?.trialState) return new Response(null,{status:404});
    if (grant && !grant.usedAt && !grant.meetingId && eligibleForTrial(meeting.transcript?.rawJson,grant.maxSeconds)) {
      return new Response(null,{status:409});
    }
    try {
      const queued = await prisma.$transaction(async tx => {
        if (!await reserveCredit(tx,userId,id)) return false;
        await tx.meeting.update({
          where:{id,userId,status:"BRIEF_READY",archivedAt:null,payStatus:"FREE",
            trialState:{in:["BRIEF","LATER","FAILED"]},minutes:{revision:body.revision},
            transcript:{revision:meeting.transcript?.revision}},
          data:{status:"MINUTES_QUEUED",trialState:"CREDIT",minutes:{update:{
            revision:{increment:1},...(body.outputLang && {outputLang:body.outputLang}),
          }}},
        });
        return true;
      });
      return new Response(null,{status:queued?204:409});
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2025","P2002"].includes(error.code)) return new Response(null,{status:409});
      throw error;
    }
  }
  if (!meeting?.trialState || !grant) return new Response(null, { status: 404 });
  if (grant.meetingId === id && body.action === "generate") return Response.json({ ok: true });
  const conflict = () => new Response(null, { status: 409 });
  const cancel = body.action === "cancel";
  if (grant.usedAt || (cancel ? grant.meetingId !== id :
    grant.meetingId || !eligibleForTrial(meeting.transcript?.rawJson, grant.maxSeconds))) return conflict();
  const generate = body.action === "generate";
  try {
    await prisma.$transaction(async tx => {
      if (cancel) {
        await tx.meeting.update({
          where: {
            id, userId, status: { in: ["MINUTES_QUEUED", "GENERATING"] },
            trialState: "RESERVED", minutes: { revision: body.revision },
          },
          data: { status: "BRIEF_READY", trialState: "LATER", minutes: { update: { revision: { increment: 1 } } } },
        });
        await tx.proTrial.update({ where: { userId, meetingId: id, usedAt: null }, data: { meetingId: null } });
        return;
      }
      if (generate) {
        await tx.proTrial.update({
          where: { userId, AND: { meetingId: null }, usedAt: null, maxSeconds: grant.maxSeconds },
          data: { meetingId: id },
        });
      }
      await tx.meeting.update({
        where: {
          id, userId, archivedAt: null, payStatus: "FREE", status: "BRIEF_READY",
          trialState: { in: ["BRIEF", "LATER", "FAILED"] },
          minutes: { revision: body.revision }, transcript: { revision: meeting.transcript?.revision },
        },
        data: {
          trialState: generate ? "RESERVED" : "LATER",
          ...(generate && { status: "MINUTES_QUEUED" }),
          minutes: { update: {
            revision: { increment: 1 }, ...(generate && body.outputLang && { outputLang: body.outputLang }),
          } },
        },
      });
    });
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return conflict();
    throw error;
  }
}
