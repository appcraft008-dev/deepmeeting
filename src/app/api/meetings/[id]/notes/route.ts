import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";

type Context = { params: Promise<{ id: string }> };
const missing = () => new Response(null, { status: 404 });

async function owner(ctx: Context) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return null;
  const meeting = await prisma.meeting.findUnique({ where: { id, userId }, select: { id: true } });
  return meeting ? { meetingId: id, userId } : null;
}

export async function GET(_req: Request, ctx: Context) {
  const key = await owner(ctx);
  if (!key) return missing();
  const note = await prisma.privateNote.findUnique({
    where: { meetingId_userId: key }, select: { content: true, revision: true },
  });
  return Response.json(note ?? { content: "", revision: 0 }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(req: Request, ctx: Context) {
  const key = await owner(ctx);
  if (!key) return missing();
  const body = await req.json().catch(() => null);
  if (!Number.isSafeInteger(body?.revision) || body.revision < 0 ||
      typeof body.content !== "string" || body.content.length > 200000) return new Response(null, { status: 400 });
  const { revision, content } = body;
  const conflict = () => new Response(null, { status: 409 });
  if (revision === 0) {
    try {
      await prisma.privateNote.create({ data: { ...key, content } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return conflict();
      throw error;
    }
  } else {
    const saved = await prisma.privateNote.updateMany({
      where: { ...key, revision, meeting: { userId: key.userId } },
      data: { content, revision: { increment: 1 } },
    });
    if (!saved.count) return conflict();
  }
  return Response.json({ revision: revision + 1 });
}
