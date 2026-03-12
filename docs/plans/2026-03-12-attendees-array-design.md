# Attendees Array (display + norm) — Design

**Goal:** Make attendees parsing robust across Chinese/English separators and store as a structured list for reliable speaker mapping.

## Problem
Current `Meeting.attendees` is a single comma-separated string. If users enter Chinese punctuation (，、；) or newline, it can be treated as one “speaker name”, breaking downstream speaker assignment.

## Requirements
- Accept common separators: `,` `，` `、` `;` `；` newlines `\n`/`\r\n` and `|`.
- Store attendees as an array with both display and normalized forms.
- Backward-compatible: existing meetings with string attendees must be migrated.
- API compatibility: accept both new structured payload and old string field (fallback parsing).

## Data model
Change `Meeting.attendees` from `String` to `Json`:

```ts
type Attendee = { display: string; norm: string };
Meeting.attendees: Attendee[]
```

Optional (recommended):
- Add `Meeting.attendeesRaw: String?` to keep original user input for debugging/UI (not used for matching).

## Normalization (norm)
We normalize for matching while preserving `display` for UI.

Rules for `norm`:
- Trim.
- Collapse internal whitespace to single spaces.
- For Latin letters: lowercase.
- Do **not** remove diacritics or CJK characters.

Parsing rules:
- Split on separators: `[ , ， 、 ; ； | \n \r ]` (treat consecutive separators as one).
- Trim each token; drop empty tokens.
- Deduplicate by `norm` (keep first `display`).

## API contract
### Frontend → Backend
- Prefer a new field `attendeesJson` (stringified JSON array of Attendee objects or strings).
- Backend accepts:
  1) `attendeesJson` (preferred)
  2) legacy `attendees` string (fallback: parse with same rules)

### Backend → LLM / minutes
- Render attendees as a human-friendly string when needed:
  - `attendeesStr = attendees.map(a => a.display).join(", ")`

## UI changes (homepage upload)
- Update label/copy to reflect multi-separator support:
  - EN: `Attendees (separate with commas, Chinese commas/顿号, or new lines)`
  - ZH: `参会人（支持逗号/中文逗号/顿号/换行分隔）`

## Migration
- Prisma migration to change the column type to JSON.
- One-off data migration script:
  - Read existing `Meeting.attendees` string.
  - Parse to Attendee[] and store as JSON.
  - Optionally store original string into `attendeesRaw`.

## Success criteria
- Users can input attendees separated by Chinese punctuation or newlines and it is stored as an array.
- Existing meetings still work (migrated and/or fallback path).
- Minutes generation and other prompts render attendees correctly.
