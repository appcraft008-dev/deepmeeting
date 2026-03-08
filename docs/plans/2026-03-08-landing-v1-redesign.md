# DM Landing (v1) Redesign Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the current landing page with a minimalist, flow-first layout that improves first-time comprehension and drives users to upload audio.

**Architecture:** Single page (`src/app/page.tsx`) refactor using a small internal component set (Section/Card/Nav/Steps) to enforce consistent spacing/typography. Keep everything client-compatible and avoid new heavy dependencies.

**Tech Stack:** Next.js App Router, React, Tailwind CSS.

---

## Constraints / Decisions
- Focus: **Landing only** (not meeting page).
- Hero concept: **A3 (flow-first)**.
- Nav: **B2** (Product / Pricing / FAQ / Sign in).
- Style: Minimalist Notion-like; 1 accent max; borders + subtle shadow; no gradients.
- Use placeholders for visuals (no screenshots yet).
- Local-only for now: commit ok, **no push** until approved.

## Pre-flight
### Task 0: Create a safe working branch (optional but recommended)
**Files:** none

**Step 1: Create branch**
Run:
```bash
cd /Users/hongyang/Projects/deepmeeting
git checkout staging
git checkout -b feat/landing-v1-flow
```
Expected: new branch checked out.

**Step 2: Verify baseline**
Run:
```bash
npm run lint
npm run build
```
Expected: PASS.

---

## Implementation

### Task 1: Add reusable layout primitives (local to page)
**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Introduce small internal components**
Add helpers inside `page.tsx` (or extracted to `src/app/(marketing)/components` if preferred):
- `Container`
- `Section`
- `Card`
- `ButtonPrimary` / `ButtonSecondary`

**Step 2: Apply consistent tokens**
Ensure consistent:
- container: `max-w-6xl px-6`
- section: `py-10 sm:py-16`
- card: `rounded-2xl border ... shadow-sm`

**Step 3: Run lint**
Run:
```bash
npm run lint
```
Expected: PASS.

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "refactor(landing): add minimalist layout primitives"
```

---

### Task 2: Implement B2 top nav (anchors)
**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Add nav links**
- Product → `#product`
- Pricing → `#pricing`
- FAQ → `#faq`
- Keep `AuthButton` as Sign in/out.

**Step 2: Verify anchors exist**
Make sure corresponding sections have ids.

**Step 3: Manual check**
Run:
```bash
npm run dev -- -p 4000
```
Expected: nav is stable; links scroll to sections.

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "feat(landing): add product/pricing/faq nav"
```

---

### Task 3: Hero (flow-first) + lightweight preview card
**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Hero copy + CTAs**
Implement:
- H1: “Write meeting minutes in minutes.”
- Subhead: “Upload audio → preview the first 5 minutes → unlock the full transcript and minutes for €3.99.”
- CTA: Upload audio (to `#upload`)
- Secondary: See pricing (to `#pricing`)

**Step 2: Add flow strip under hero**
Implement a horizontal 3-step strip:
- Upload
- Preview 5 min
- Unlock €3.99 + Export Word

**Step 3: Add a lightweight proof card**
Right column: a calm placeholder card showing:
- 2–3 bullet items (Decisions/Actions)
- One ⏱ chip to hint citations

**Step 4: Build + smoke**
Run:
```bash
npm run build
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:4000/
```
Expected: build PASS; 200.

**Step 5: Commit**
```bash
git add src/app/page.tsx
git commit -m "feat(landing): flow-first hero with 3-step strip"
```

---

### Task 4: Product section (What you get)
**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Create section id**
Add `id="product"`.

**Step 2: Add 3 cards**
- Structured minutes (decisions + actions)
- Editable transcript (speaker + word-level)
- Word export (Transcript + Minutes)

**Step 3: Commit**
```bash
git add src/app/page.tsx
git commit -m "feat(landing): add product highlights"
```

---

### Task 5: Pricing (single card) + tighten copy
**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Pricing section**
Ensure `id="pricing"`.

**Step 2: Make €3.99 the focal point**
- Keep 3 bullets maximum.
- Keep CTA to `#upload`.

**Step 3: Commit**
```bash
git add src/app/page.tsx
git commit -m "feat(landing): simplify pricing section"
```

---

### Task 6: FAQ (5 items) + ensure scannability
**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Ensure `id="faq"`**
**Step 2: Keep answers <= 2 lines**
**Step 3: Commit**
```bash
git add src/app/page.tsx
git commit -m "feat(landing): polish faq"
```

---

## Verification checklist
Run:
```bash
npm run lint
npm run build
```
Manual:
- First screen: user understands flow in <10s.
- Primary CTA stands out (Upload).
- Nav anchors scroll correctly.
- No layout jank on mobile.
- No new dependencies added.

---

## Execution options
Plan complete and saved to `docs/plans/2026-03-08-landing-v1-redesign.md`.

Two execution options:
1) **Subagent-Driven (this session)** — REQUIRED SUB-SKILL: superpowers:subagent-driven-development
2) **Parallel Session** — run with superpowers:executing-plans

Which approach do you want?
