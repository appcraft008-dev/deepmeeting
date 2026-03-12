# DeepMeeting Homepage (Audio Tool Theme) Redesign v3 — Design

**Goal:** Redesign the homepage (`/`) to feel like a professional meeting/recording tool (Descript/Zoom vibe), with clear visual theme, a simple logo, and strong highlighting of key conversion info.

**Primary conversion goal:** Upload audio (create a meeting).

**Constraints:**
- Stack: Next.js App Router + Tailwind.
- Keep current product constraints/flow: preview 5 min → pay once (€3.99) → unlock full content + Word export.
- Default appearance remains **Light mode**; Dark mode becomes the “audio tool” theme.
- Must not introduce new complex components unless needed; prefer static/illustrative UI mock.

---

## Visual theme

### Theme concept
A hybrid of **product landing page** + **app UI**:
- Above the fold: feels like a tool with a player / waveform / timeline / citations.
- Below the fold: proof, pricing, FAQ.

### Color direction
- **Accent (key highlight):** `#4F8CFF` (tool blue)
- **Light mode:** clean, white-first, subtle borders, calm typography.
- **Dark mode (audio tool):**
  - Background: `#0B1220`
  - Surface/card: `#101B2F`
  - Border: `rgba(255,255,255,0.08)`
  - Text: `#EAF0FF` and secondary `rgba(234,240,255,0.72)`

### Typography
- Headings: Geist Sans (existing)
- Numbers/timecodes: Geist Mono (existing) to reinforce “evidence/time” tooling feel.

### Effects
- Subtle hover transitions (150–200ms)
- Focus rings visible
- Chips/badges for key facts

---

## Logo

**Choice:** DM + waveform.

Implementation options (pick one in implementation):
- A) Inline SVG mark (preferred)
- B) Pure CSS (three bars) + DM text

Keep it minimal; no brand system overhaul.

---

## Page structure

### 0) Top bar
- Left: logo + product name (DeepMeeting)
- Right: anchors (Pricing / FAQ), auth button.
- Keep responsive behavior (hide anchors on small widths).

### 1) Hero (two-column)
**Left column:**
- H1: “Turn meeting audio into minutes you can cite.”
- 3 highlight chips:
  - Preview 5 min
  - Pay once (€3.99)
  - Export to Word
- Primary CTA: Upload audio → `#upload`
- Secondary CTA: See example → `#example`
- Microcopy: audio access 7 days after payment; exports remain available.

**Right column:**
- A stylized **player/timeline mock** card showing:
  - waveform-ish bar
  - timecode (mono)
  - a “Minutes item” with a clickable-looking evidence reference (e.g., 12:34)
  - reinforces “cited minutes” concept visually.

### 2) Upload panel (move up, make it feel like the tool’s main entry)
- Drag/drop area and fields.
- Tool-like panel styling.

### 3) How it works (3 steps)
- Upload → Preview → Pay + Export.

### 4) Proof
3 cards:
- Cited minutes
- Editable transcript (word-level)
- Word export (Transcript + Minutes)

### 5) Pricing
- Single price, pay-after-preview emphasis.

### 6) FAQ
- Short, tool-oriented questions.

---

## Success criteria
- Page looks “tool-like” and coherent (theme + motif: waveform/timeline/citations).
- Key info is visually highlighted (preview/price/export).
- Light mode remains clean; dark mode looks premium and app-like.
- No regression in auth button visibility/clickability on narrow windows.

---

## Non-goals
- No full design-system refactor across all pages.
- No new marketing pages.
- No heavy animation.
