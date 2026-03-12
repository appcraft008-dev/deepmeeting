# Homepage Audio Tool Redesign v3 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Redesign the homepage (`/`) to feel like a meeting/recording tool (Descript/Zoom vibe) with a DM+waveform logo, highlighted key info, and a premium dark-mode theme while keeping light mode as default.

**Architecture:** Refactor `src/app/page.tsx` into a small set of local components (still in the same file initially) to clarify layout sections. Add a tiny logo component and a hero “player/timeline mock” component. Use Tailwind `dark:` tokens to apply the audio-tool theme in dark mode only.

**Tech Stack:** Next.js App Router, React client component, Tailwind CSS.

---

### Task 1: Baseline verification & quick snapshot

**Files:**
- (none)

**Step 1: Start dev**
Run: `./scripts/dev/dev-restart.sh`
Expected: prints `OK: web healthy`.

**Step 2: Capture baseline UI issues**
- Open `http://localhost:4000/`.
- Narrow the window.
- Confirm current shortcomings: weak theme, no logo, key info not highlighted.

**Step 3: Lint**
Run: `npm run lint`
Expected: exit code 0.

---

### Task 2: Add DM + waveform logo component

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Implement `LogoDMWave()`**
Add a small inline SVG mark next to “DeepMeeting”.
- Keep SVG minimal (3–5 waveform bars).
- Use accent color for one bar in dark mode: `dark:text-[#4F8CFF]` (or `dark:fill-[#4F8CFF]`).

**Step 2: Wire into top bar**
Replace the plain `DeepMeeting` text link with:
- `<LogoDMWave />` + `DeepMeeting`.

**Step 3: Manual verify**
- Light mode: logo is subtle (neutral).
- Dark mode: logo reads as “audio tool”.

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: add DM waveform logo to homepage"
```

---

### Task 3: Dark-mode “audio tool” theming tokens on homepage

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Apply dark background + surface to main wrapper**
Ensure the main sections have dark equivalents:
- Background: `dark:bg-[#0B1220]`
- Text: `dark:text-[#EAF0FF]`
- Cards: `dark:bg-[#101B2F]` and `dark:border-white/10`

**Step 2: Add accent tokens**
Create small helper classes (inline `className`) for:
- Accent: `text-[#4F8CFF]` / `bg-[#4F8CFF]` in dark mode.

**Step 3: Manual verify**
Toggle dark mode:
- Page looks like a professional audio tool.
- Contrast remains readable.

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: add dark-mode audio tool theme to homepage"
```

---

### Task 4: Hero improvements: highlight chips + stronger hierarchy

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Update hero copy**
Set H1 to: `Turn meeting audio into minutes you can cite.`

**Step 2: Add/upgrade the 3 key chips**
Chips:
- Preview 5 min
- Pay once (€3.99)
- Export to Word

Style:
- Light: neutral pill
- Dark: surface pill with accent border or accent dot

**Step 3: Verify CTAs**
- Primary: Upload audio
- Secondary: See example

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: improve hero hierarchy and highlight key facts"
```

---

### Task 5: Add hero “player/timeline mock” card

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Create a mock component**
Implement a right-column card that includes:
- Waveform row (bars)
- Timeline row (ticks)
- Example minutes item + evidence timecode (mono font)

**Step 2: Ensure the motif is consistent**
- Use `Geist_Mono` feel via `font-mono` for timecodes.
- Accent the evidence link style in dark mode.

**Step 3: Manual verify**
- Reads as “tool UI” at a glance.

**Step 4: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: add hero player/timeline mock"
```

---

### Task 6: Rebalance section spacing + proof cards

**Files:**
- Modify: `src/app/page.tsx`

**Step 1: Proof cards**
Ensure the three proof cards reinforce the motif:
- Cited minutes
- Editable transcript (word-level)
- Word export

**Step 2: Ensure responsive layout**
Verify at ~375px / ~768px / ~1024px.

**Step 3: Commit**
```bash
git add src/app/page.tsx
git commit -m "ui: polish proof section and responsive spacing"
```

---

### Task 7: Verification + PR workflow

**Files:**
- Modify: `docs/plans/2026-03-12-homepage-audio-tool-redesign-v3-design.md`
- Modify: `src/app/page.tsx`

**Step 1: Lint**
Run: `npm run lint`
Expected: exit code 0.

**Step 2: Build (with env)**
Run: `npm run build`
Expected: build success.

> Note: `next build` requires `DATABASE_URL`. If missing in this worktree, ensure `.env.local` is present.

**Step 3: Push branch**
```bash
git push
```

**Step 4: Create PR**
- `feat/homepage-audio-tool-v3` → `staging`

**Step 5: After merge**
- Verify staging on `:4001`
- Then PR `staging` → `main`.
