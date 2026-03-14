# Business Minutes + Evidence Links Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Upgrade Minutes for B/C (PM + Sales/CS) to be concrete, business-relevant, and verifiable via clickable Evidence timestamps.

**Architecture:** Two-stage LLM pipeline (Evidence extraction → Minutes writing) using keyed transcript sentences. Persist Minutes JSON (with refs containing fromSec/toSec) and render Evidence links in UI that jump to Transcript/audio.

**Tech Stack:** Next.js 16 (App Router), NextAuth v4, Prisma (SQLite), OpenAI chat, React 19.

---

## Preconditions / Safety
- Work in a new git worktree for isolation.
- Do **not** commit secrets.
- Keep changes minimal: reuse existing `minutesLLM.ts` sentence-key system.

---

## Task 1: Create minimal test harness (Node built-in test)

**Files:**
- Modify: `package.json` (add test script)
- Create: `src/lib/__tests__/minutesBusiness.test.ts`

**Step 1: Add test script**
- Add to `package.json`:
  - `"test": "node --test"`

**Step 2: Write failing test skeleton**
Create `src/lib/__tests__/minutesBusiness.test.ts`:
```ts
import test from "node:test";
import assert from "node:assert/strict";

test("placeholder", () => {
  assert.equal(1, 1);
});
```

**Step 3: Run tests**
Run: `npm test`
Expected: PASS

**Step 4: Commit**
Run:
```bash
git add package.json src/lib/__tests__/minutesBusiness.test.ts
git commit -m "test: add node test harness"
```

---

## Task 2: Extend minutes sections for business meeting mode

**Files:**
- Modify: `src/lib/minutesLLM.ts`
- Modify: `src/lib/minutesModes.ts` (types if needed)
- Test: `src/lib/__tests__/minutesBusiness.test.ts`

**Step 1: Write failing test for section titles**
Add test:
```ts
import { _test_sectionTitles } from "../minutesLLM";

test("business meeting sections are stable and ordered", () => {
  const secs = _test_sectionTitles("meeting");
  const keys = secs.map((s) => s.key);
  assert.deepEqual(keys, [
    "context",
    "decisions",
    "customer_signals",
    "metrics_impact",
    "risks_blockers",
    "action_items",
    "open_questions",
  ]);
});
```
Expected (before implementation): FAIL (export missing / old sections)

**Step 2: Implement new sectionTitles for meeting mode**
- Update `sectionTitles()` in `minutesLLM.ts` so `mode === "meeting"` returns the new business keys/titles.
- Export a test-only helper (named export) to avoid tight coupling:
  - `export function _test_sectionTitles(mode: MinutesMode) { return sectionTitles(mode); }`

**Step 3: Run tests**
Run: `npm test`
Expected: PASS

**Step 4: Commit**
```bash
git add src/lib/minutesLLM.ts src/lib/minutesModes.ts src/lib/__tests__/minutesBusiness.test.ts
git commit -m "feat: business meeting section structure"
```

---

## Task 3: Implement Stage A — Evidence extraction (LLM)

**Files:**
- Modify: `src/lib/minutesLLM.ts`
- Test: `src/lib/__tests__/minutesBusiness.test.ts`

**Step 1: Add types for Evidence JSON**
In `minutesLLM.ts` add TS types for:
- `BusinessEvidence`
- `EvidenceItem` with:
  - `text`, `quote`, `whyImportant`, `refs: [{fromSec,toSec,sentenceKeys: string[]}]`, optional `owner`, `due`, etc.

**Step 2: Write failing test for JSON sanitation**
Add a pure helper and test it:
- Helper: `sanitizeJsonFromLLM(text: string): string`
Test:
```ts
test("sanitizeJsonFromLLM strips code fences", () => {
  const raw = "```json\n{\"a\":1}\n```";
  assert.equal(sanitizeJsonFromLLM(raw), '{"a":1}');
});
```

**Step 3: Implement `extractBusinessEvidenceLLM(...)`**
- Input: `segments`, `mode` (meeting), `detailLevel`, optional `focus`
- Build keyed sentence lines as currently done (reuse `buildSentenceRefs`)
- Prompt rules:
  - Output ONLY valid JSON
  - Each item must include `refs` with 1–3 sentenceKeys and from/to secs matching
  - Prioritize B/C signals (pricing, conversion, objections, next steps)
  - No invented numbers/dates; use `TBD`/`Unassigned`

**Step 4: Run tests**
Run: `npm test`
Expected: PASS

**Step 5: Commit**
```bash
git add src/lib/minutesLLM.ts src/lib/__tests__/minutesBusiness.test.ts
git commit -m "feat: add business evidence extraction (stage A)"
```

---

## Task 4: Implement Stage B — Minutes writing from Evidence (LLM)

**Files:**
- Modify: `src/lib/minutesLLM.ts`
- Test: `src/lib/__tests__/minutesBusiness.test.ts`

**Step 1: Implement `writeBusinessMinutesJsonLLM({ evidence, ...meta })`**
- Prompt takes Evidence JSON and outputs the existing `MinutesJson` schema:
  - `version`, `mode`, `detailLevel`, `sections[{key,title,items[{id,text,refs[]}]}]`
- Hard constraints:
  - Must not add new facts outside evidence
  - Every item must include refs

**Step 2: Implement `generateMinutesJsonLLM` routing**
- For `mode === "meeting"`: call stage A then stage B.
- For other modes: keep current single-pass behavior.

**Step 3: Add unit test for meeting normalization**
Test that returned JSON always includes the new keys in order, even if LLM omits sections:
```ts
import { normalizeMinutesJsonForMode } from "../minutesLLM";
```
(Implement a pure normalizer; test with partial input.)

**Step 4: Run tests**
Run: `npm test`
Expected: PASS

**Step 5: Commit**
```bash
git add src/lib/minutesLLM.ts src/lib/__tests__/minutesBusiness.test.ts
git commit -m "feat: generate business minutes from evidence (stage B)"
```

---

## Task 5: API — accept `focus` and persist to minutesJson.meta

**Files:**
- Modify: `src/app/api/meetings/[id]/minutes/regenerate/route.ts`

**Step 1: Extend request body parsing**
- Accept: `{ mode?, detailLevel?, focus? }`

**Step 2: Pass focus into minutes generation**
- Extend `generateMinutesJsonLLM` args to include `focus?: string`

**Step 3: Persist focus**
- Save to `minutesJson.meta.focus`
- Also save `minutesJson.meta.generatedAt` and `minutesJson.meta.sourceHash`

**Step 4: Manual verification**
Run dev, call regenerate endpoint with focus:
```bash
curl -s -X POST http://localhost:4000/api/meetings/<id>/minutes/regenerate \
  -H 'content-type: application/json' \
  -d '{"detailLevel":"short","focus":"Pricing + funnel + objections"}' | jq
```
Expected: `{ ok: true, ... }`

**Step 5: Commit**
```bash
git add src/app/api/meetings/[id]/minutes/regenerate/route.ts src/lib/minutesLLM.ts
git commit -m "feat: minutes regenerate accepts focus and stores meta"
```

---

## Task 6: UI — render Evidence links in Minutes tab

**Files:**
- Modify: `src/app/meetings/[id]/TranscriptEditor.tsx`
- Modify (or create): `src/lib/minutesRender.ts` (pure helpers)

**Step 1: Add Focus input UI**
- In Minutes tab, add a small input `Focus (optional)`.
- Store locally in component state.

**Step 2: On Regenerate minutes, send focus**
- Include `focus` in POST body.

**Step 3: Render business sections**
- Use `minutes.minutesJson.sections` to render headings + bullets.
- Under each bullet, add:
  - `Evidence: [mm:ss–mm:ss]` (and optional speaker if easily derived)

**Step 4: Implement click-to-jump**
- When user clicks evidence:
  - Switch to Transcript tab
  - Seek audio to `fromSec`
  - Scroll to nearest segment where `startSec <= fromSec <= endSec` (best-effort)
  - Temporarily highlight

**Step 5: Manual verification**
- Open a meeting with minutes.
- Click evidence link: should jump/seek.

**Step 6: Commit**
```bash
git add src/app/meetings/[id]/TranscriptEditor.tsx src/lib/minutesRender.ts
git commit -m "feat: minutes evidence links + focus input + jump to transcript"
```

---

## Task 7: Polish + docs

**Files:**
- Modify: `docs/plans/2026-03-14-minutes-business-evidence-design.md` (if deltas)

**Steps:**
- Ensure wording aligns with final behavior.
- Add a short note in minutes meta about `TBD/Unassigned` policy.

**Commit:**
```bash
git add docs/plans/2026-03-14-minutes-business-evidence-design.md
git commit -m "docs: update business minutes design with implementation notes"
```

---

## Verification checklist (before PR)
- `npm run lint`
- `npm test`
- Manual: regenerate minutes with/without focus; minutes items show evidence; clicking evidence seeks + scrolls.
