import { minutesFallback } from "@/lib/minutesModes";
import { systemLanguage } from "@/lib/workspaceLanguage";
import { currentQuote, availableQuota } from "@/lib/transcriptionQuota";
import { getAudioDurationSec } from "@/lib/audioInfo";
import { fullMeetingStatuses, meetingPaymentsEnabled } from "@/lib/meetingPayments";
import { NextRequest, NextResponse } from "next/server";
import { meetingViewer } from "@/lib/requireMeetingAccess";
import { normalizeMeetingEmail } from "@/lib/meetingLink";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

function getOrCreateGuestId(req: NextRequest) {
  const existing = req.cookies.get("dm_guest")?.value;
  if (existing && existing.length >= 8) return { guestId: existing, setCookie: null as null | string };
  const guestId = crypto.randomUUID();
  return { guestId, setCookie: guestId };
}

import { prisma } from "@/lib/db";
import { parseAttendees, type Attendee } from "@/lib/attendees";

const dataDir = path.join(process.cwd(), "data");
const uploadsDir = path.join(dataDir, "uploads");

async function ensureDirs() {
  await fs.mkdir(uploadsDir, { recursive: true });
}

export async function POST(req: NextRequest) {
  try {
    const { userId, session } = await meetingViewer(req);
    const form = await req.formData();

  const uploadId = form.get("uploadId");
  if (uploadId !== null) {
    if (!userId || form.get("owner") !== userId) return NextResponse.json({ error: "Session changed" }, { status: 401 });
    if (typeof uploadId !== "string" || !/^[a-f0-9-]{36}$/i.test(uploadId)) {
      return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
    }
  }

  const title = String(form.get("title") || "").trim();
  const rawEmail = form.get("resultEmail");
  const resultEmail = normalizeMeetingEmail(rawEmail);
  if (rawEmail && !resultEmail) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  const attendeesRawInput = String(form.get("attendees") || "").trim();
  const location = String(form.get("location") || "").trim() || null;
  const meetingBackground = String(form.get("meetingBackground") || "").trim() || null;
  const recognitionTerms = String(form.get("recognitionTerms") || "").trim() || null;
  const meetingAt = new Date(String(form.get("meetingAt") || "").trim());

  const durationMinutesRaw = String(form.get("durationMinutes") || "").trim();
  const durationMinutes = durationMinutesRaw ? Number.parseInt(durationMinutesRaw, 10) : null;

  const file = form.get("file");
  let asrOutputLang = String(form.get("asrOutputLang") || "auto").trim().toLowerCase();
  if (asrOutputLang !== "en" && asrOutputLang !== "auto") asrOutputLang = "auto";

  if (!title) return NextResponse.json({ error: "title required" }, { status: 400 });
  if ([title.length > 200, attendeesRawInput.length > 2000, (location?.length ?? 0) > 250,
    (meetingBackground?.length ?? 0) > 1200, (recognitionTerms?.length ?? 0) > 500].some(Boolean)) {
    return NextResponse.json({ error: "Meeting details are too long." }, { status: 400 });
  }

  let attendees: Attendee[] = [];
  const attendeesJson = form.get("attendeesJson");
  if (typeof attendeesJson === "string" && attendeesJson.trim()) {
    try {
      const parsed = JSON.parse(attendeesJson) as unknown;
      if (Array.isArray(parsed)) {
        // Accept either Attendee[] or string[]
        attendees = parsed
          .map((v) => {
            if (typeof v === "string") {
              const t = v.trim();
              if (!t) return null;
              const [first] = parseAttendees(t);
              return first || null;
            }
            if (
              v &&
              typeof v === "object" &&
              typeof (v as { display?: unknown }).display === "string" &&
              typeof (v as { norm?: unknown }).norm === "string"
            ) {
              const display = String((v as { display: string }).display).trim();
              const norm = String((v as { norm: string }).norm).trim();
              if (!display || !norm) return null;
              return { display, norm };
            }
            return null;
          })
          .filter(Boolean) as Attendee[];
      }
    } catch {
      // ignore, fallback to raw parsing
    }
  }

  if (attendees.length === 0) {
    attendees = parseAttendees(attendeesRawInput);
  }

  if (!Number.isFinite(meetingAt.getTime())) return NextResponse.json({ error: "A valid meeting date is required." }, { status: 400 });

  if (durationMinutes !== null) {
    if (!Number.isFinite(durationMinutes) || !Number.isInteger(durationMinutes)) {
      return NextResponse.json({ error: "durationMinutes invalid" }, { status: 400 });
    }
    if (durationMinutes % 30 !== 0) return NextResponse.json({ error: "durationMinutes invalid" }, { status: 400 });
    if (durationMinutes < 30 || durationMinutes > 300) return NextResponse.json({ error: "durationMinutes invalid" }, { status: 400 });
  }

  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "audio file required" }, { status: 400 });

  await ensureDirs();

  const { guestId, setCookie } = getOrCreateGuestId(req);

  const objectKey = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}-${path.basename(file.name)}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const audioHash = crypto.createHash("sha256").update(buf).digest("hex");

  async function replay() {
    if (!userId || typeof uploadId !== "string") return null;
    const match = await prisma.meeting.findUnique({
      where: { userId_uploadId: { userId, uploadId } },
      select: { id: true, audioHash: true },
    });
    if (!match) return null;
    return match.audioHash === audioHash ? NextResponse.json({ id: match.id })
      : NextResponse.json({ error: "Upload ID already used" }, { status: 409 });
  }
  const previous = await replay();
  if (previous) return previous;

  // Reuse work already running or an existing result with the requested outputs.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const paymentsEnabled = meetingPaymentsEnabled();
  const pilot = !paymentsEnabled && userId && await prisma.proTrial.findUnique({ where: { userId }, select: { userId: true } });
  const metered = !paymentsEnabled && userId && await prisma.transcriptionQuota.findUnique({ where: { userId } });
  if ((pilot || metered) && resultEmail) return NextResponse.json({ error: "Email delivery requires full minutes" }, { status: 409 });
  const batch = form.get("batch") === "1";
  if (batch && (!metered || !uploadId)) return NextResponse.json({ error: "Batch unavailable" }, { status: 409 });
  const account = session?.user;
  const meetingLanguage = account?.meetingLanguage ?? "auto";
  const locale = account?.uiLanguage && account.uiLanguage !== "system" ? account.uiLanguage
    : systemLanguage(req.cookies.get("ui.lang")?.value || req.headers.get("accept-language")?.split(",")[0] || "en");
  const fallback = minutesFallback(account?.minutesLanguage, locale);
  const existing = batch ? null : await prisma.meeting.findFirst({
    where: {
      audioHash,
      archivedAt: null,
      asrOutputLang, meetingLanguage, minutesFallback: fallback,
      meetingBackground,
      recognitionTerms,
      location,
      attendees: { equals: attendees },
      ...(form.get("customTitle") === "1" ? { title } : {}),
      ...(form.get("customDate") === "1" ? { meetingAt } : {}),
      createdAt: { gte: since },
      OR: [
        { status: { in: ["QUOTA_REQUIRED", "QUOTA_PENDING", "UPLOADED", "TRANSCRIBING", "NORMALIZING", "REPAIRING", "TRANSCRIBED", "SPEAKER_REVIEW", "MINUTES_QUEUED", "GENERATING", "SUMMARIZING", "RETRANSCRIBE_REQUESTED"] } },
        ...(paymentsEnabled ? [
          { status: "PREVIEW_DONE", previewExpiresAt: { gt: new Date() }, minutes: { isNot: null } },
          { status: "PREVIEW_DONE", resultEmail: { not: null }, minutes: { isNot: null } },
          { status: "PREVIEW_DONE", userId: { not: null }, minutes: { isNot: null } },
        ] : []),
        { status: { in: ["PREVIEW_DONE", "DONE", "BRIEF_READY"] }, payStatus: { in: fullMeetingStatuses } },
      ],
      ...(resultEmail ? { resultEmail } : {}),
      ...(userId ? { userId } : { guestId, userId: null }),
    },
    select: { id: true },
  });

  if (existing) {
    const res = NextResponse.json({ id: existing.id });
    if (setCookie) res.cookies.set("dm_guest", setCookie, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
    return res;
  }

  await fs.writeFile(path.join(uploadsDir, objectKey), buf);

  const data = {
    title,
    attendees,
    attendeesRaw: attendeesRawInput,
    location,
    meetingBackground,
    recognitionTerms,
    meetingAt,
    durationMinutes,
    audioObjectKey: objectKey,
    audioFilename: file.name,
    uploadId,
    audioHash,
    guestId,
    userId: userId || null,
    resultEmail,
    ...(resultEmail ? { deliveryStatus: "PENDING", deliveryNextAt: new Date() } : {}),
    asrOutputLang, meetingLanguage, minutesFallback: fallback,
    status: "UPLOADED",
    trialState: pilot || metered ? "BRIEF" : null,
    payStatus: paymentsEnabled ? "UNPAID" : "FREE",
  };
  async function createMeeting() {
    const select = { id: true } as const;
    if (!metered) return prisma.meeting.create({ data, select });
    const minutes = Math.ceil(await getAudioDurationSec(path.join(uploadsDir, objectKey)) / 60);
    return prisma.$transaction(async tx => {
      const { month, extra } = await currentQuote(tx, metered.userId, minutes);
      return tx.meeting.create({ select, data: {
        ...data, status: extra || batch ? "QUOTA_REQUIRED" : "UPLOADED",
        transcription: { create: { userId: metered.userId, minutes, ...(!batch && !extra && { month, free: minutes }) } },
      } });
    });
  }
  const meeting = await createMeeting().catch(async (error) => {
    await fs.unlink(path.join(uploadsDir, objectKey));
    const concurrent = await replay();
    if (concurrent) return concurrent;
    throw error;
  });
  if (meeting instanceof NextResponse) return meeting;

  const res = NextResponse.json({ id: meeting.id });
  if (setCookie) res.cookies.set("dm_guest", setCookie, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return res;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("POST /api/meetings failed", e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const { guestId, userId, email } = await meetingViewer(req);

    const workspace = req.nextUrl.searchParams.get("workspace");
    if (workspace && workspace !== userId) return NextResponse.json({ error: "Session changed" }, { status: 401 });
    const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "1";

    const latestOnly = req.nextUrl.searchParams.get("latest") === "1";
    const access = [
      ...(userId ? [{ userId }] : []),
      ...(email ? [{ resultEmail: email }] : []),
      ...(guestId ? [{ guestId, userId: null }] : []),
    ];
    const where = {
      ...(workspace ? { userId } : access.length ? { OR: access } : { id: "__none__" }),
      ...(!includeArchived || latestOnly ? { archivedAt: null } : {}),
    };

    const meetings = await prisma.meeting.findMany({
      where,
      orderBy: { createdAt: "desc" },
      ...(latestOnly ? { take: 1 } : {}),
      select: {
        id: true,
        title: true,
        status: true,
        createdAt: true,
        durationMinutes: true,
        archivedAt: true,
        favorite: true,
        transcript: includeArchived ? { select: { durationSec: true } } : false,
        minutes: includeArchived ? { select: { outputLang: true } } : false,
        organization: userId && includeArchived ? { where: { userId }, select: { folder: true, tags: true } } : false,
        transcription: { select: { batchId: true } },
        payStatus: true,
        resultEmail: true,
        userId: true,
        guestId: true,
      },
    });

    const grant = workspace && userId && !meetingPaymentsEnabled()
      ? await prisma.proTrial.findUnique({ where: { userId } }) : null;
    return NextResponse.json({
      folders: userId && (workspace || includeArchived)
        ? (await prisma.libraryFolder.findMany({ where: { userId }, select: { path: true } })).map(row => row.path)
        : undefined,
      batch: workspace && userId && !meetingPaymentsEnabled() ? await availableQuota(prisma, userId) : null,
      trialSeconds: grant && !grant.meetingId ? grant.maxSeconds : null,
      meetings: meetings.map(({ userId: owner, guestId: browser, favorite, transcription, organization, ...meeting }) => ({
        ...meeting,
        organization: owner && owner === userId ? organization?.[0] : undefined,
        batchId: owner && owner === userId ? transcription?.batchId : undefined,
        favorite: owner === userId && !!userId && favorite,
        saved: !!owner && owner === userId,
        canSave: !owner && !!guestId && guestId === browser && (!userId || !meeting.resultEmail || meeting.resultEmail === email),
      })),
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("GET /api/meetings failed", e);
    return NextResponse.json({ error: msg, meetings: [] }, { status: 500 });
  }
}
