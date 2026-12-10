# DeepMeeting

## Development and release

1. Branch from the latest remote staging as `feature/<topic>`. Open a PR into staging and wait for CI. CI installs the locked dependencies, runs lint and tests, applies migrations to a disposable database, builds the app and smoke-tests the web server.
2. Merge only after CI passes. Staging CD repeats verification, backs up the staging database, applies migrations and checks the staging web and worker. Verify the changed feature at the [staging HTTPS site](https://deepmeeting-preview.38-242-207-219.sslip.io).
3. Open a PR from staging to main. Include the tested staging SHA and the successful staging CD run. Wait for the owner's explicit approval of that PR before merging. Direct pushes to main and automatic promotion are prohibited.
4. The owner (`appcraft008-dev`) dispatches **Release production** on main with the full verified staging commit. It checks the merged PR, matching source trees, and successful staging CD before it can deploy. Merging main alone does not deploy production.

Staging and production use separate Docker projects, data volumes, and runtime environment files on the VPS. Each release tags its image with the source commit. If staging and main have diverged, reconcile them on a feature branch and validate again on staging before approving a production PR.

Local MVP: Upload audio → Transcription → Minutes → (Paywall) unlock.

## Quick start (dev)

1) Create `.env.local` in the project root.

Minimum required for transcription:

```bash
DEEPGRAM_API_KEY=... 
```

If you enable paywall:

```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

2) Start the dev server **and** background worker together:

```bash
PORT=4000 npm run dev
```

- Web: http://localhost:4000
- Worker: continuously processes meetings with `status=UPLOADED` (transcribe → minutes).

## Worker behavior

- Picks the oldest meeting with `status=UPLOADED`.
- Updates status in order:
  - `UPLOADED` → `TRANSCRIBING` → `TRANSCRIBED` → `SUMMARIZING` → `DONE`
- On error:
  - `ERROR` with `meeting.error` set.

## Notes

- In dev, you can watch progress from the meeting detail page (auto-refresh).
- For production, run the worker as a separate service/process.
