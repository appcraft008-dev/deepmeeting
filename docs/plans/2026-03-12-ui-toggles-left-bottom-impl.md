# UI Toggles Left-Bottom Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Move Theme + Language floating toggles to the left-bottom corner so they never interfere with the top-right auth area on narrow desktop windows.

**Architecture:** Keep the toggles as fixed-position UI controls, but render them inside a single left-bottom fixed container with `pointer-events-none` wrapper and `pointer-events-auto` inner row.

**Tech Stack:** Next.js App Router, React, Tailwind CSS.

---

### Task 1: Reposition floating toggles

**Files:**
- Modify: `src/app/layout.tsx`

**Step 1: Create a quick manual repro checklist (pre-change)**
1. Start dev: `npm run dev`
2. Open: `http://localhost:4000/`
3. Make the browser window narrow enough that the top-right area becomes cramped.
4. Confirm current floating controls are on the right-bottom.
5. Verify whether Sign in is hard to click.

**Step 2: Implement minimal layout change**
In `src/app/layout.tsx`, replace the two right-bottom fixed wrappers with a single left-bottom wrapper:

```tsx
{/* UI controls */}
<div className="fixed bottom-3 left-3 z-50 pointer-events-none">
  <div className="flex items-center gap-2 pointer-events-auto">
    <LanguageToggle />
    <ThemeToggle />
  </div>
</div>
```

Remove (or comment out) the previous `bottom-3 right-3` / `bottom-3 right-14` blocks.

**Step 3: Run lint**
Run: `npm run lint`
Expected: exit code 0.

**Step 4: Run build**
Run: `npm run build`
Expected: build completes successfully.

**Step 5: Manual verification (post-change)**
1. Reload home page.
2. Confirm toggles are now in the left-bottom corner.
3. Confirm both buttons are clickable.
4. Narrow the window; confirm Sign in / Sign out remains clickable.

**Step 6: Commit**
```bash
git add src/app/layout.tsx docs/plans/2026-03-12-ui-toggles-left-bottom.md docs/plans/2026-03-12-ui-toggles-left-bottom-impl.md
git commit -m "ui: move theme/lang toggles to left-bottom"
```
