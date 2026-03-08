# DM Auto-Promotion (CI→staging CD→main) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fully automate DM’s workflow: push to `feat/*` triggers CI; on CI success auto PR+Squash-merge `feat/*` → `staging`; on staging CD success auto PR+Squash-merge `staging` → `main`.

**Architecture:** Add a single GitHub Actions workflow (`.github/workflows/auto-promote.yml`) that listens to `workflow_run` events for `CI` and `CD (staging)`. It uses GitHub API via `actions/github-script` (no extra secrets) to create PRs and attempt squash merges. If merge is not possible (conflict, checks pending), it leaves the PR open and comments with next steps.

**Tech Stack:** GitHub Actions, `actions/github-script`, GitHub REST API, existing workflows (`CI`, `CD (staging)`, `CD (production)`).

---

## Constraints / Decisions
- Merge strategy: **Squash**.
- Only act on:
  - `CI` workflow success where `head_branch` matches `feat/**` and event is `push`.
  - `CD (staging)` workflow success where `head_branch` is `staging`.
- Avoid infinite loops.
- Use `GITHUB_TOKEN` (no new secrets). Requires workflow `permissions` for PR write + contents write.
- If auto-merge cannot proceed, do not retry aggressively; leave PR open with a comment.

## Pre-flight
### Task 0: Verify repository settings and workflow names
**Files:** none

**Step 1: Confirm workflow names**
Check that workflow names match exactly:
- `CI`
- `CD (staging)`
- `CD (production)`

Run:
```bash
cd /Users/hongyang/Projects/deepmeeting
ls .github/workflows
```
Expected: files exist; names in YAML `name:` match above.

---

## Implementation

### Task 1: Add auto promotion workflow
**Files:**
- Create: `.github/workflows/auto-promote.yml`

**Step 1: Create workflow skeleton**
- Trigger: `workflow_run` for workflows `["CI", "CD (staging)"]` with `types: [completed]`
- Set `permissions`: `contents: write`, `pull-requests: write`
- Add concurrency group (optional) to avoid duplicate merges on rapid pushes.

**Step 2: Implement logic for CI success (feat -> staging)**
In `actions/github-script`:
- Ensure `workflow_run.conclusion == "success"`
- Ensure `workflow_run.name == "CI"`
- Ensure `workflow_run.head_branch` startsWith `feat/`
- Ensure `workflow_run.event == "push"`
- Create PR `head=head_branch`, `base=staging` if not existing.
- Attempt squash merge:
  - Use `pulls.merge` with `merge_method: "squash"`
- If merge fails, create a comment on PR with reason.

**Step 3: Implement logic for staging CD success (staging -> main)**
- Ensure `workflow_run.name == "CD (staging)"`
- Ensure `workflow_run.head_branch == "staging"`
- Create PR `head=staging`, `base=main` if not existing.
- Attempt squash merge; on failure comment.

**Step 4: Add guard rails**
- Do nothing if repo is a fork.
- Skip if actor is the automation itself and PR already exists/merged.
- Ensure idempotency: if PR already merged, exit.

**Step 5: Commit**
```bash
git add .github/workflows/auto-promote.yml
git commit -m "ci: auto promote feat->staging and staging->main"
```

---

### Task 2: Verify behavior on a test feat branch
**Files:** none (uses CI)

**Step 1: Create a trivial commit on a test branch**
```bash
git checkout -b feat/auto-promote-smoke
# make a trivial change (e.g., README whitespace)
git commit -am "chore: smoke auto-promote" || true
```

**Step 2: Push and observe**
```bash
git push -u origin feat/auto-promote-smoke
```
Expected:
- CI runs on feat branch.
- After CI success, automation opens PR to staging and squash merges it.
- staging push triggers staging CI+CD.
- After staging CD success, automation opens PR staging->main and squash merges it.
- main CI+CD runs.

(If this is too risky for production, run only up to PR creation and stop short of auto-merge by setting a temporary env flag.)

---

## Verification checklist
- `feat/*` push triggers CI.
- On CI success, PR `feat/* -> staging` created and merged with squash.
- staging CD succeeds and deploys.
- On staging CD success, PR `staging -> main` created and merged with squash.
- main CI+CD succeeds and deploys.
- No infinite promotion loops.

---

## Execution options
Plan saved to `docs/plans/2026-03-08-auto-promote-cicd.md`.
