# Attendees Array (display + norm) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Store meeting attendees as a structured list (`display` + `norm`) and accept multiple separators (English/Chinese/newlines) reliably.

**Architecture:** Add a shared parser/normalizer utility, migrate Prisma `Meeting.attendees` to `Json`, update API to accept `attendeesJson` (preferred) and legacy `attendees` (fallback), and update LLM/minutes inputs to render attendees from the new structure.

**Tech Stack:** Next.js App Router, Prisma (SQLite), TypeScript.

---

### Task 1: Add attendee parsing + normalization utility

**Files:**
- Create: `src/lib/attendees.ts`
- Test: (optional) `src/lib/attendees.test.ts` (if test runner exists); otherwise add a quick script.

**Step 1: Add minimal failing verification (script-based if no tests)**
Create a scratch script:
- Create: `scripts/dev/test-attendees-parse.ts`

Expected cases:
- `"Alice, Bob"` → 2
- `"张三，李四"` → 2
- `"张三、李四\n王五"` → 3
- `" Alice ;  Bob  | Charlie "` → 3

Run:
- `node --loader tsx scripts/dev/test-attendees-parse.ts`
Expected: prints parsed array with correct `display` and `norm`.

**Step 2: Implement utility**
In `src/lib/attendees.ts`:
- `type Attendee = { display: string; norm: string }`
- `parseAttendees(input: string): Attendee[]`
- `normalizeAttendeeName(display: string): string`

**Step 3: Verify**
Run the script again; ensure output matches expected.

**Step 4: Commit**
- `git add src/lib/attendees.ts scripts/dev/test-attendees-parse.ts`
- `git commit -m "feat: add robust attendees parser"`

---

### Task 2: Update Prisma schema (Meeting.attendees → Json, add attendeesRaw?)

**Files:**
- Modify: `prisma/schema.prisma`

**Step 1: Edit schema**
- Change `attendees String` → `attendees Json`
- Add `attendeesRaw String?` (recommended)

**Step 2: Create migration**
Run:
- `npx prisma migrate dev -n attendees-json`
Expected: migration created, prisma client regenerated.

**Step 3: Commit**
- `git add prisma/schema.prisma prisma/migrations`
- `git commit -m "feat: store attendees as json array"`

---

### Task 3: Data migration for existing meetings

**Files:**
- Create: `scripts/migrate-attendees-to-json.ts`

**Step 1: Implement script**
- For each meeting:
  - If `attendees` is a string (legacy), parse it.
  - Save parsed array into `attendees` JSON.
  - If `attendeesRaw` exists and empty, set it to the original string.

**Step 2: Run locally**
Run:
- `node --loader tsx scripts/migrate-attendees-to-json.ts`
Expected: prints counts migrated; no crashes.

**Step 3: Commit**
- `git add scripts/migrate-attendees-to-json.ts`
- `git commit -m "chore: migrate legacy attendees strings to json"`

---

### Task 4: Update meetings create API to accept attendeesJson and fallback

**Files:**
- Modify: `src/app/api/meetings/route.ts`
- Modify (if needed): `src/lib/minutesGenerate.ts`, `src/lib/minutesLLM.ts` types

**Step 1: Update request parsing**
- Read `attendeesJson` from form data.
  - If present: `JSON.parse` and validate shape.
  - Else: read legacy `attendees` string and parse via `parseAttendees`.
- Store `attendees` JSON array.
- Store `attendeesRaw` (if field added):
  - If using legacy string, set raw = input string.
  - If using json, optionally set raw = attendees.map(display).join(", ").

**Step 2: Update validation errors**
- If parsed list is empty: return 400 `attendees required`.

**Step 3: Verify manually**
- Run dev server.
- Submit upload with attendees containing `，` / `、` / newline and confirm meeting created.

**Step 4: Commit**
- `git add src/app/api/meetings/route.ts`
- `git commit -m "feat: accept attendeesJson and robust separators"`

---

### Task 5: Update homepage upload form to send attendeesJson

**Files:**
- Modify: `src/app/page.tsx`
- Modify: `src/lib/i18n.tsx` (labels)

**Step 1: Update copy**
- Replace `Attendees (comma-separated)` with multi-separator guidance.

**Step 2: Parse in client and submit structured list**
- On submit, build `attendeesJson = JSON.stringify(parseAttendees(attendeesInput))`.
- Append to FormData as `attendeesJson`.
- Keep appending legacy `attendees` for backward compatibility if desired (optional).

**Step 3: Verify**
- Create a meeting using Chinese punctuation; confirm attendees list stored.

**Step 4: Commit**
- `git add src/app/page.tsx src/lib/i18n.tsx`
- `git commit -m "ui: improve attendees input and submit structured list"`

---

### Task 6: Update minutes generation inputs to handle new attendees type

**Files:**
- Modify: `src/lib/minutesGenerate.ts`
- Modify: `src/lib/minutesLLM.ts`

**Step 1: Convert attendees JSON to display string**
- If callers expect string, set:
  - `attendeesStr = attendees.map(a => a.display).join(", ")`

**Step 2: Verify by generating minutes**
- Trigger minutes regeneration for an existing meeting.
- Ensure prompts include attendees as expected.

**Step 3: Commit**
- `git add src/lib/minutesGenerate.ts src/lib/minutesLLM.ts`
- `git commit -m "feat: render attendees from json list for minutes"`

---

### Task 7: Verification + cleanup

**Step 1: Run lint**
- `npm run lint`

**Step 2: Run build (ensure DATABASE_URL present)**
- `npm run build`

**Step 3: Run migrations**
- `npx prisma migrate dev` should be clean.

**Step 4: Final commit if needed**
- `git status` clean.

---

## Rollout notes
- Run the migration script once in each environment (staging/prod) after deploying the Prisma migration.
- If you keep backward compatibility in API, old clients still work.
