import { isMeetingLanguage, isMinutesLanguage } from "@/lib/minutesModes";
import { displayName, readingSizes, shareDurations } from "@/lib/readingPreferences";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { speakerModes } from "@/lib/speakerReview";
import { languages } from "@/lib/workspaceLanguage";

export async function PUT(request: Request) {
  const user = (await auth())?.user;
  const body = await request.json().catch(() => null);
  if (!user || body?.owner !== user.id) return new Response(null, { status: 401 });
  if (body.meetingLanguage !== undefined || body.minutesLanguage !== undefined) {
    const recognition = body.meetingLanguage !== undefined;
    if (recognition ? !isMeetingLanguage(body.meetingLanguage) || body.minutesLanguage !== undefined : !isMinutesLanguage(body.minutesLanguage)) {
      return new Response(null, { status: 400 });
    }
    await prisma.user.update({
      where: { id: user.id },
      data: recognition ? { meetingLanguage: body.meetingLanguage } : { minutesLanguage: body.minutesLanguage },
    });
    return new Response(null, { status: 204 });
  }
  if (body.name !== undefined) {
    const name = displayName(body.name);
    if (!name) return new Response(null, { status: 400 });
    await prisma.user.update({ where: { id: user.id }, data: { name } });
    return new Response(null, { status: 204 });
  }
  if (body.readingSize !== undefined || body.shareDays !== undefined) {
    const reading = body.readingSize !== undefined;
    if (!(reading ? readingSizes.includes(body.readingSize) : shareDurations.includes(body.shareDays))) {
      return new Response(null, { status: 400 });
    }
    await prisma.user.update({
      where: { id: user.id },
      data: reading ? { readingSize: body.readingSize } : { shareDays: body.shareDays },
    });
    return new Response(null, { status: 204 });
  }
  if (body.timeZone !== undefined) {
    const zone = body.timeZone;
    if (typeof zone !== "string" || (zone !== "system" && zone !== "UTC" && !Intl.supportedValuesOf("timeZone").includes(zone))) {
      return new Response(null, { status: 400 });
    }
    await prisma.user.update({where:{id:user.id},data:{timeZone:zone === "system" ? null : zone}});
    return new Response(null,{status:204});
  }
  if (body.speakerMode !== undefined) {
    if (!speakerModes.includes(body.speakerMode)) return new Response(null, { status: 400 });
    await prisma.user.update({ where: { id: user.id }, data: { speakerMode: body.speakerMode } });
    return new Response(null, { status: 204 });
  }
  const language = body.language;
  if (typeof language !== "string" || (language !== "system" && !Object.hasOwn(languages, language))) {
    return new Response(null, { status: 400 });
  }
  await prisma.user.update({ where: { id: user.id }, data: { uiLanguage: language } });
  return new Response(null, { status: 204 });
}
