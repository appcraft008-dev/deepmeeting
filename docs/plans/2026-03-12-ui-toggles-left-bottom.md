# UI Toggles (Theme + Language) Left-Bottom Design

**Goal:** On narrow desktop windows, the floating Theme/Language controls must not interfere with the top-right auth area (Sign in / Sign out). Move both toggles to the left-bottom corner.

## Context
- Current placement is controlled in `src/app/layout.tsx` via two fixed-position wrappers:
  - ThemeToggle: `fixed bottom-3 right-3`
  - LanguageToggle: `fixed bottom-3 right-14`
- Both wrappers use `pointer-events-none` outer + `pointer-events-auto` inner.

## Decision
- Move **both** toggles to **left-bottom**.
- Arrange them **horizontally**.

## Spec
- Create a single wrapper container:
  - `className="fixed bottom-3 left-3 z-50 pointer-events-none"`
- Inside, create a horizontal row with gap:
  - `className="flex items-center gap-2 pointer-events-auto"`
- Render order:
  1. `LanguageToggle`
  2. `ThemeToggle`

## Success criteria
- On narrow desktop window widths, auth controls remain clickable and visually unobstructed.
- Toggles remain clickable (no pointer-events regression).
- No layout shift/scroll issues.

## Non-goals
- No new popover/setting panel.
- No responsive breakpoint logic.
