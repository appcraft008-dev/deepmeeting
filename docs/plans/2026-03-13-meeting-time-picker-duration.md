# Meeting Time Picker + Duration (hours UI) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the manual meeting time text input with click-to-select date+time controls, and add an optional meeting duration selector (0.5h..5h) stored in DB as `durationMinutes`.

**Architecture:** Frontend collects `meetingDate` + `meetingTime` using native inputs (`type=date`/`type=time`) and optionally `durationHours` (select). On submit, frontend sends `meetingAt` as an ISO-like string and `durationMinutes` (int). Backend validates and stores `meetingAt` + `durationMinutes`. Prisma schema adds `Meeting.durationMinutes Int?`.

**Tech Stack:** Next.js App Router, Prisma SQLite, Tailwind.

---

### Task 1: Add Prisma field `durationMinutes` and migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<new>/migration.sql` (via Prisma migrate)

**Step 1: Update schema**
Add to `model Meeting`:
- `durationMinutes Int?`

**Step 2: Create migration**
Run:
- `npx prisma migrate dev -n meeting-duration-minutes`
Expected: migration created/applied.

**Step 3: Generate client**
Run:
- `npx prisma generate`

**Step 4: Commit**
```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat: add meeting durationMinutes"
```

---

### Task 2: Update meetings create API to accept `durationMinutes`

**Files:**
- Modify: `src/app/api/meetings/route.ts`

**Step 1: Parse optional durationMinutes**
- Read `durationMinutes` from `formData`
- Accept empty/missing → `null`
- If present: parse int
- Validate:
  - must be finite int
  - must be multiple of 30
  - range 30..300

**Step 2: Store into DB**
In `prisma.meeting.create({ data: { ... } })`, set:
- `durationMinutes: parsedOrNull`

**Step 3: Manual verification**
Run dev server and POST a form with:
- `durationMinutes=30` (success)
- `durationMinutes=45` (400)
- `durationMinutes=999` (400)

**Step 4: Commit**
```bash
git add src/app/api/meetings/route.ts
git commit -m "feat: store optional meeting durationMinutes"
```

---

### Task 3: Replace meetingAt text input with date+time pickers in homepage form

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Replace state**
- Replace `meetingAt` string state with:
  - `meetingDate` (YYYY-MM-DD)
  - `meetingTime` (HH:MM)

**Step 2: UI controls**
- Use `<input type="date">` and `<input type="time" step="60">`.
- Keep the existing label “Meeting time”.

**Step 3: Compose meetingAt for backend**
On submit, build:
- `const meetingAt = `${meetingDate} ${meetingTime}`` (same server-side parse behavior as before)
- Append `fd.append("meetingAt", meetingAt)`

**Step 4: Update `canSubmit`**
Require:
- title, attendees, meetingDate, meetingTime, file

**Step 5: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: use date+time picker for meeting time"
```

---

### Task 4: Add duration selector (hours UI) to homepage form

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Add duration state**
- `durationHours` as string ("" | "0.5" | "1" ... "5")

**Step 2: Add `<select>`**
- Label: `Duration (optional)`
- Options (display in hours): 0.5, 1, 1.5, …, 5

**Step 3: Convert to minutes at submit**
- If empty: do not append
- Else:
  - `durationMinutes = Math.round(parseFloat(durationHours) * 60)`
  - Append `fd.append("durationMinutes", String(durationMinutes))`

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: add optional duration selector"
```

---

### Task 5: Verification + CI + PR flow

**Step 1: Local verification**
Run:
- `npm run lint`
- `npm run build`

**Step 2: Push branch**
- `git push -u origin feat/meeting-time-duration`

**Step 3: PR to staging, wait CI + CD**
- Create PR `feat/meeting-time-duration` -> `staging`
- Ensure CI passes
- Merge (squash)
- Confirm staging CI + CD pass

**Step 4: PR staging -> main, wait CI + CD**
- Create PR `staging` -> `main`
- Ensure CI passes
- Merge (squash)
- Confirm main CI + CD pass
