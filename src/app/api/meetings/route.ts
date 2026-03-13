import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";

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
    const session = await auth();
    const form = await req.formData();

  const title = String(form.get("title") || "").trim();
  const attendeesRawInput = String(form.get("attendees") || "").trim();
  const meetingAt = String(form.get("meetingAt") || "").trim();

  const durationMinutesRaw = String(form.get("durationMinutes") || "").trim();
  const durationMinutes = durationMinutesRaw ? Number.parseInt(durationMinutesRaw, 10) : null;

  const file = form.get("file");
  let asrOutputLang = String(form.get("asrOutputLang") || "en").trim().toLowerCase() || "en";
  if (asrOutputLang !== "en" && asrOutputLang !== "auto") asrOutputLang = "en";

  if (!title) return NextResponse.json({ error: "title required" }, { status: 400 });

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

  if (attendees.length === 0) return NextResponse.json({ error: "attendees required" }, { status: 400 });
  if (!meetingAt) return NextResponse.json({ error: "meetingAt required" }, { status: 400 });

  if (durationMinutes !== null) {
    if (!Number.isFinite(durationMinutes) || !Number.isInteger(durationMinutes)) {
      return NextResponse.json({ error: "durationMinutes invalid" }, { status: 400 });
    }
    if (durationMinutes % 30 !== 0) return NextResponse.json({ error: "durationMinutes invalid" }, { status: 400 });
    if (durationMinutes < 30 || durationMinutes > 300) return NextResponse.json({ error: "durationMinutes invalid" }, { status: 400 });
  }

  if (!file || !(file instanceof File)) return NextResponse.json({ error: "file required" }, { status: 400 });

  await ensureDirs();

  const { guestId, setCookie } = getOrCreateGuestId(req);

  const objectKey = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}-${file.name}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const audioHash = crypto.createHash("sha256").update(buf).digest("hex");

  // Dedupe: if the same identity uploads the same file within 24h and a preview is still valid,
  // reuse the existing meeting to avoid repeated preview cost.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const identity = {
    userId: (session?.user as unknown as { id?: string } | undefined)?.id,
    guestId,
  };
  const existing = await prisma.meeting.findFirst({
    where: {
      audioHash,
      createdAt: { gte: since },
      status: { in: ["PREVIEW_DONE", "DONE"] },
      OR: [
        { previewExpiresAt: null },
        { previewExpiresAt: { gt: new Date() } },
      ],
      ...(identity.userId ? { userId: identity.userId } : { guestId: identity.guestId }),
    },
    select: { id: true },
  });

  if (existing) {
    const res = NextResponse.json({ id: existing.id });
    if (setCookie) res.cookies.set("dm_guest", setCookie, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
    return res;
  }

  await fs.writeFile(path.join(uploadsDir, objectKey), buf);

  const meeting = await prisma.meeting.create({
    data: {
      title,
      attendees,
      attendeesRaw: attendeesRawInput,
      meetingAt: new Date(meetingAt),
      durationMinutes,
      audioObjectKey: objectKey,
      audioFilename: file.name,
      audioHash,
      guestId,
      userId: (session?.user as unknown as { id?: string } | undefined)?.id || null,
      asrOutputLang,
      status: "UPLOADED",
    },
    select: { id: true },
  });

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
    const session = await auth();
    const guestId = req.cookies.get("dm_guest")?.value;
    const userId = (session?.user as unknown as { id?: string } | undefined)?.id;

    const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "1";

    // User isolation:
    // - If signed in: show only their meetings.
    // - If not signed in: show only guest meetings (if cookie exists).
    const whereBase = userId ? { userId } : guestId ? { guestId, userId: null } : { id: "__none__" };
    const where = includeArchived ? whereBase : { ...whereBase, archivedAt: null };

    const meetings = await prisma.meeting.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        title: true,
        status: true,
        createdAt: true,
        archivedAt: true,
      },
    });

    return NextResponse.json({ meetings });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("GET /api/meetings failed", e);
    return NextResponse.json({ error: msg, meetings: [] }, { status: 500 });
  }
}
