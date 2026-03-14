# DeepMeeting — Business Minutes v1 (B/C) with Evidence Links (Design)

Date: 2026-03-14

## Goal
Make Minutes less generic and more business-relevant for **PM / Sales / CS** use cases by:
- Forcing a business-first structure (decisions, metrics, customer signals, actions)
- Using a **two-stage pipeline**: extract evidence → write minutes
- Attaching **Evidence timestamps** to each key item, clickable to jump to transcript/audio

Non-goal: perfect diarization or full semantic CRM extraction; v1 aims for a reliable, concrete minutes that users trust.

---

## User story
As a user, after uploading a meeting audio and getting a transcript, I want Minutes to:
- Surface the **business-critical points** (pricing, funnel, objections, commitments, owners)
- Be **actionable** (owner + due, even if due is TBD)
- Be **verifiable** via evidence links to the original transcript/audio

---

## UX / Information Architecture
### Location
- `Meeting workspace (/meetings/[id])` → top-level tabs: **Transcript | Minutes**

### Minutes tab
- Top: optional single-line field:
  - Label: `Focus (optional)`
  - Placeholder: `Pricing + funnel + launch timeline`
  - Purpose: provide minimal business context to improve extraction relevance

- Body: business minutes sections (see template below)

### Evidence links
- Rendered under each item as small muted text, e.g.
  - `Evidence: [12:40–13:05] (Hong)`
- Click behavior:
  1) Switch to **Transcript** tab
  2) Scroll to the nearest segment covering `startSec`
  3) Seek audio to `startSec` (best-effort)
  4) Highlight the target segment briefly

---

## Output template (business minutes)
Minutes is rendered as the following sections:

1) **Context** (1–2 lines)
2) **Key decisions (with rationale)**
3) **Customer & sales signals**
4) **Metrics & business impact**
5) **Risks / blockers**
6) **Action items (owner + due)**
7) **Open questions**

Rules:
- Each bullet in sections 2–6 must include an **Evidence link**.
- If numeric values are absent, the minutes must say **"Not specified"** and add an open question.
- If owner/due missing:
  - `owner = Unassigned` (or nearest speaker if explicitly implied)
  - `due = TBD`

---

## Two-stage generation pipeline
### Stage A — Evidence extraction
Produce structured evidence items with quotes and timestamps.

**Input**
- Transcript view (the same one users see; includes edits/overlays)
- Optional `focus` text

**Output (JSON schema)**
```ts
type EvidenceItemBase = {
  id: string; // stable within generation run
  startSec: number;
  endSec: number;
  speaker?: string;
  quote: string; // short verbatim quote
  whyImportant: string; // 1 sentence, business framing
};

type Evidence = {
  context: { summary: string };
  decisions: Array<EvidenceItemBase & { decision: string; rationale?: string }>;
  customerSignals: Array<EvidenceItemBase & { signalType: "pain"|"objection"|"commitment"|"next_step"; note: string }>;
  metrics: Array<EvidenceItemBase & { metric: string; value?: string; impact?: string }>;
  risks: Array<EvidenceItemBase & { risk: string; mitigation?: string }>;
  actions: Array<EvidenceItemBase & { action: string; owner?: string; due?: string }>;
  openQuestions: Array<{ question: string }>; // no evidence required
};
```

**Extraction prioritization (B/C bias)**
High priority sentences include:
- Pricing/plan/payment/refund
- Conversion/funnel/activation/retention
- Leads/pipeline/demos/closing/objections
- KPI/targets/%/CAC/LTV/MRR
- Timeline/deadlines/Qx/"by Friday"
- Budget/cost/headcount
- Competitors/positioning/differentiation

**Hard constraints**
- Every evidence item must include a quote + timestamp range.
- No hallucinated numbers/dates.

### Stage B — Minutes writing
Take Evidence JSON and render the final Minutes text blocks.

Hard constraints:
- Must not introduce new facts beyond Evidence.
- Must attach Evidence link for each item.

---

## Data model
### Storage
- `Meeting.minutesJson` continues to store the rendered minutes (current system)
- Add optional `Meeting.minutesFocus` (string) OR store in `Meeting.editedJson.minutesFocus` (v1 can go into editedJson to avoid a migration)

### Regeneration
- Existing endpoint `POST /api/meetings/[id]/minutes/regenerate` updated to run two-stage pipeline and include evidence.

---

## Implementation notes
- Use `composeTranscriptView()` output as generation input so minutes matches user edits.
- Evidence timestamp display formatting: `mm:ss` or `hh:mm:ss` when >= 1h.
- UI click-to-jump uses existing transcript segment timing and audio seek.

---

## Success criteria
- Minutes contains concrete decisions/actions with business framing.
- Users can click evidence and quickly verify context.
- No obvious fabricated numbers/dates.
- For meetings without explicit owner/due, items show `Unassigned`/`TBD` rather than guessing.
