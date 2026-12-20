import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { fullMeetingStatuses } from "@/lib/meetingPayments";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null, { status: 404 });
  const body = await req.json().catch(() => null);
  if (!Number.isSafeInteger(body?.revision) || typeof body.content !== "string" ||
      !body.content.trim() || body.content.length > 500000) return new Response(null, { status: 400 });

  const minutes = await prisma.minutes.findUnique({
    where: { meetingId: id, meeting: { userId } },
  });
  if (!minutes) return new Response(null, { status: 404 });
  const doc = minutes.minutesJson as { preview?: boolean; partialTranscript?: boolean; sections?: unknown[] } | null;
  if (doc?.preview || doc?.partialTranscript || doc?.sections?.length || minutes.revision !== body.revision) {
    return new Response(null, { status: 409 });
  }
  const saved = await prisma.minutes.updateMany({
    where: { meetingId: id, revision: minutes.revision, meeting: { userId, status: "DONE", payStatus: { in: fullMeetingStatuses } } },
    data: { minutesText: body.content, revision: { increment: 1 } },
  });
  if (!saved.count) return new Response(null, { status: 409 });
  return Response.json({ revision: minutes.revision + 1 });
}
