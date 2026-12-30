import sharp from "sharp";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";

export async function PUT(request: Request) {
  const user = (await auth())?.user;
  if (!user || request.headers.get("x-owner") !== user.id) return new Response(null, { status: 401 });
  const size = Number(request.headers.get("content-length"));
  if (!Number.isInteger(size) || size > 5 * 1024 * 1024) return new Response(null, { status: 413 });
  let image: string | null = null;
  if (request.headers.get("content-type") !== "application/x-remove-avatar") {
    if (!size) return new Response(null, { status: 400 });
    try {
      const input = sharp(Buffer.from(await request.arrayBuffer()), { limitInputPixels: 25000000 });
      const { format } = await input.metadata();
      if (!["jpeg", "png", "webp"].includes(format)) return new Response(null, { status: 415 });
      const bytes = await input.rotate().resize(128, 128).webp({ quality: 82 }).toBuffer();
      image = "data:image/webp;base64," + bytes.toString("base64");
    } catch {
      return new Response(null, { status: 400 });
    }
  }
  await prisma.user.update({ where: { id: user.id }, data: { image } });
  return new Response(null, { status: 204 });
}
