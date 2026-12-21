import { auth } from "@/auth";
import { prisma } from "@/lib/db";

export async function PUT(req: Request, ctx: { params: Promise<{id:string}> }) {
  const { id } = await ctx.params;
  const userId = (await auth())?.user?.id;
  if (!userId) return new Response(null,{status:404});
  const body = await req.json().catch(()=>null);
  if (typeof body?.folder !== "string" || body.folder.length > 60 ||
      typeof body.tags !== "string" || body.tags.length > 240) return new Response(null,{status:400});
  const tags = [...new Set(body.tags.split(/[,，]/).map((tag:string)=>tag.trim()).filter(Boolean))];
  const data = {folder:body.folder.trim(),tags:tags.join(", ")};
  const saved = await prisma.$transaction(async tx => {
    const meeting = await tx.meeting.findFirst({where:{id,userId,archivedAt:null},select:{id:true}});
    if (!meeting) return false;
    await tx.libraryEntry.upsert({
      where:{meetingId_userId:{meetingId:id,userId}},
      create:{meetingId:id,userId,...data},update:data,
    });
    return true;
  });
  return new Response(null,{status:saved?204:404});
}
