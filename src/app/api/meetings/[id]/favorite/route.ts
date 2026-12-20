import { auth } from "@/auth";
import { prisma } from "@/lib/db";

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null, { status: 404 });
  const body = await req.json().catch(() => null);
  if (typeof body?.favorite !== "boolean") return new Response(null, { status: 400 });
  const result = await prisma.meeting.updateMany({
    where: { id, userId, archivedAt: null },
    data: { favorite: body.favorite },
  });
  return new Response(null, { status: result.count ? 204 : 404 });
}
