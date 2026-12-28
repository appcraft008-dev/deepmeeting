import { auth } from "@/auth";
import { prisma } from "@/lib/db";

export async function POST(request: Request) {
  const userId = (await auth())?.user?.id;
  const body = await request.json().catch(() => null);
  if (!userId || userId !== body?.owner) return new Response(null, { status: 403 });
  const path = body.path;
  if (typeof path !== "string" || path.length > 60 || path.split("/").some(part => !part.trim() || part !== part.trim())) {
    return new Response(null, { status: 400 });
  }
  await prisma.libraryFolder.upsert({
    where: { userId_path: { userId, path } }, create: { userId, path }, update: {},
  });
  return new Response(null, { status: 204 });
}
