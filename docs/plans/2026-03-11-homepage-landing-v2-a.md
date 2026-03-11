# DeepMeeting Landing (Homepage) v2 — Approach A

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Increase new-user conversion by pushing a single primary CTA (Upload) and clarifying the Preview → Unlock → Export flow.

**Architecture:** This is a content/structure refactor of the homepage client component (`src/app/page.tsx`). No backend logic changes.

**Tech Stack:** Next.js App Router, Tailwind CSS, next-auth.

---

## Decisions

- Approach **A (recommended)**: single primary CTA = **Upload audio**.
- Secondary CTA = **See example** (scrolls to static example section).
- Keep example **static** (no demo meetingId / no extra backend access rules).
- Keep landing conversion-focused: **hide Recent meetings** unless the user is authenticated.
- Add top-nav anchors: Pricing + FAQ.

## Content structure

Order:
1) Top bar (logo + Pricing/FAQ anchors + Auth)
2) Hero (value prop + 1 CTA + 1 secondary)
3) Proof strip (3 promises)
4) Example output (static, shows citations)
5) How it works (3 steps)
6) Results (Before/After)
7) Features
8) Pricing
9) FAQ
10) Upload
11) Recent meetings (auth only)

## Acceptance criteria

- [ ] Hero headline is direct and outcome-based.
- [ ] Only one primary CTA exists across hero and pricing blocks (Upload).
- [ ] `#example` section exists and is reachable from hero.
- [ ] `#pricing` and `#faq` anchors exist in top nav.
- [ ] Recent meetings section is not rendered for unauthenticated users.
- [ ] `npm run lint` passes.
- [ ] `next build` passes with `DATABASE_URL=file:./data/dev.db` for local verification.
