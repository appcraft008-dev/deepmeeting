# Meetings Archive/Hide (Soft Delete) — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Let users hide (archive) meetings from “Recent meetings” with confirmation, and restore hidden meetings later.

**Architecture:** Add an `archivedAt` nullable timestamp on `Meeting`. Default queries filter out archived meetings. Add two owner-guarded API routes (`archive`, `restore`). Update the homepage Recent meetings list to include a “…” menu + confirm dialog to hide, and a “Show hidden” toggle that reveals archived meetings with a Restore action.

**Tech Stack:** Next.js App Router, Prisma (SQLite), NextAuth v4, Tailwind.

---

## Product decisions (approved)

- Soft delete via **archive/hide** (not hard delete)
- UI: **confirm dialog** before hide
- Default list hides archived meetings; user can toggle “Show hidden”

## Data model

- Add to `Meeting`:
  - `archivedAt DateTime?` (nullable)

Semantics:
- `archivedAt = null` → normal meeting
- `archivedAt != null` → hidden/archived

## API

- `POST /api/meetings/[id]/archive`
  - Requires owner access (reuse `requireMeetingAccess`)
  - Sets `archivedAt = now`
  - Returns `{ ok: true }`

- `POST /api/meetings/[id]/restore`
  - Requires owner access
  - Sets `archivedAt = null`
  - Returns `{ ok: true }`

## UI

Homepage `Recent meetings` section (only for authenticated users):

- Row actions:
  - “…” button → opens a tiny menu
  - “Hide” menu item → opens confirm dialog

- Top controls:
  - Toggle: `Show hidden` (default off)

- When `Show hidden` is on:
  - List shows archived meetings with a subtle “Hidden” badge
  - Each archived row provides `Restore` action

## Error handling

- If archive/restore fails: show a small inline error or `alert()` (keep minimal)
- After success: call existing `refresh()` to refetch list

## Security

- All archive/restore operations must enforce owner check and return 404 on unauthorized (same pattern as other meeting APIs)

---

## Task 1: Add Prisma field + migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_meeting_archived_at/migration.sql`

**Step 1: Write the migration SQL (nullable column)**

SQLite:
```sql
ALTER TABLE "Meeting" ADD COLUMN "archivedAt" DATETIME;
```

**Step 2: Update Prisma schema**

Add:
```prisma
archivedAt DateTime?
```

**Step 3: Validate**

Run:
```bash
npx prisma validate
```
Expected: PASS

**Step 4: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(meetings): add archivedAt for soft delete"
```

---

## Task 2: Add archive/restore API routes

**Files:**
- Create: `src/app/api/meetings/[id]/archive/route.ts`
- Create: `src/app/api/meetings/[id]/restore/route.ts`
- Uses: `src/lib/requireMeetingAccess.ts`, `src/lib/db.ts`

**Step 1: Implement POST /archive**

Pseudo:
- `const meeting = await requireMeetingAccess(params.id)`
- `await prisma.meeting.update({ where:{ id: meeting.id }, data:{ archivedAt: new Date() } })`
- return JSON

**Step 2: Implement POST /restore**

Same, but `archivedAt: null`.

**Step 3: Quick manual test (dev)**

Run dev server, then:
```bash
curl -X POST http://localhost:4000/api/meetings/<id>/archive
curl -X POST http://localhost:4000/api/meetings/<id>/restore
```
Expected: 200 + `{ ok: true }` (when authenticated)

**Step 4: Commit**

```bash
git add src/app/api/meetings/[id]/archive/route.ts src/app/api/meetings/[id]/restore/route.ts
git commit -m "feat(meetings): add archive/restore endpoints"
```

---

## Task 3: Filter archived meetings out by default

**Files:**
- Modify: `src/app/api/meetings/route.ts`

**Step 1: Update list query**

Ensure it returns only `archivedAt: null` by default.

**Step 2: Support includeArchived option (optional)**

If we prefer not to change API shape, we can keep API returning all meetings and filter client-side.
Recommendation: server-side filter + allow `?includeArchived=1`.

**Step 3: Commit**

```bash
git add src/app/api/meetings/route.ts
git commit -m "feat(meetings): hide archived from list by default"
```

---

## Task 4: Homepage UI controls + actions

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Add state**

- `showHidden` boolean
- maybe `confirmingMeetingId` / `confirmingTitle`

**Step 2: Adjust rendering**

- If `showHidden` is false: show only `archivedAt == null`
- If true: show both; add “Hidden” badge and Restore button for archived

**Step 3: Add actions**

- `onHide(meetingId)` → `confirm()` → POST `/api/meetings/${id}/archive` → refresh
- `onRestore(meetingId)` → POST `/api/meetings/${id}/restore` → refresh

**Step 4: Commit**

```bash
git add src/app/page.tsx
git commit -m "feat(home): hide/restore meetings from recent list"
```

---

## Task 5: Verification

Run:
```bash
npm run lint
DATABASE_URL='file:./data/dev.db' npm run build
```
Expected: PASS

---

## Task 6: PR + deploy

- Push branch: `feat/meetings-archive-ui`
- Open PR to `staging`
- Merge (squash)
- If auto-promote still blocked by permissions, manually promote `staging -> main`.
