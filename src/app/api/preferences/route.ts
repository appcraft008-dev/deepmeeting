import { isMeetingLanguage, isMinutesLanguage } from "@/lib/minutesModes";
import { displayName, readingSizes, shareDurations } from "@/lib/readingPreferences";
import { cleanContacts, cleanTerms, exportTemplates, minutesTemplates } from "@/lib/accountSettings";
import { exportLayout } from "@/lib/launchExport";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { speakerModes } from "@/lib/speakerReview";
import { languages } from "@/lib/workspaceLanguage";

export async function GET() {
  const user = (await auth())?.user;
  if (!user) return new Response(null, { status: 401 });
  const account = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { id: true, contacts: true, glossary: true, accounts: { select: { provider: true } } },
  });
  return Response.json({ owner: account.id, contacts: account.contacts, glossary: account.glossary,
    google: account.accounts.some(a => a.provider === "google") }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = (await auth())?.user;
  const body = await request.json().catch(() => null);
  if (!user || body?.owner !== user.id) return new Response(null, { status: 401 });
  const invalid = () => new Response(null, { status: 400 });
  if (Object.keys(body).length !== 2) return invalid();
  const field = Object.keys(body).find(key => key !== "owner")!;
  const value = body[field];
  if (field === "glossary" || field === "contacts") {
    const cleaned = field === "glossary" ? cleanTerms(value) : cleanContacts(value);
    if (cleaned === null) return invalid();
    await prisma.user.update({ where: { id: user.id }, data: { [field]: cleaned } });
    return new Response(null, { status: 204 });
  }
  if (field === "customInstructions" || field === "customLayout") {
    if (typeof value !== "string" || value.length > 200) return invalid();
    const clean = field === "customLayout" && value ? JSON.stringify(exportLayout(new URLSearchParams(value))) : value.trim();
    await prisma.$transaction(async tx => {
      await tx.user.update({where:{id:user.id},data:{[field]:clean}});
      if (!clean) {
        const preset = field === "customLayout" ? "exportTemplate" : "minutesTemplate";
        await tx.user.updateMany({where:{id:user.id,[preset]:"custom"},data:{[preset]:preset==="exportTemplate"?"normal":"standard"}});
      }
    });
    return new Response(null,{status:204});
  }
  if (field === "minutesTemplate" || field === "exportTemplate") {
    if (value === "custom" && !(field === "minutesTemplate" ? user.customInstructions : user.customLayout)) return invalid();
    const options: readonly string[] = field === "minutesTemplate" ? minutesTemplates : exportTemplates;
    if (!options.includes(value)) return invalid();
    await prisma.user.update({ where: { id: user.id }, data: { [field]: value } });
    return new Response(null, { status: 204 });
  }
  if (["notifyReady","publicDefault","downloadDefault"].includes(field)) {
    if (typeof value !== "boolean" || (value && field === "notifyReady" && (!user.emailVerified || !user.email)) ||
        (value && field === "publicDefault" && !user.publicAvailable)) return invalid();
    await prisma.user.update({ where: { id: user.id }, data: { [field]: value } });
    return new Response(null, { status: 204 });
  }
  if (field === "disconnectGoogle" && value === true && user.emailVerified && user.email) {
    await prisma.account.deleteMany({ where: { userId: user.id, provider: "google" } });
    return new Response(null, { status: 204 });
  }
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
