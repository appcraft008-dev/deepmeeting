import { auth } from "@/auth";
import { purgeTrash } from "@/lib/purgeTrash";

export async function DELETE(request: Request) {
  const user = (await auth())?.user;
  const body = await request.json().catch(()=>null);
  if (!user || body?.owner !== user.id) return new Response(null,{status:401});
  if (!Array.isArray(body.items) || !body.items.every((row: Record<string,unknown>) =>
    typeof row?.id === "string" && typeof row.archivedAt === "string")) return new Response(null,{status:400});
  return new Response(null,{status:await purgeTrash(user.id,body.items) ? 204 : 409});
}
