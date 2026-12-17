# DeepMeeting

## Development and release

1. Branch from the latest remote staging as `feature/<topic>`. Open a PR into staging and wait for CI. Every PR checks branch direction and scans its commits for credentials. App, release configuration, migrations and dependency changes run lint, tests, a build and browser smoke checks on a disposable database. New commits cancel superseded PR checks.
2. Merge only after CI passes. Staging CD reuses the successful check from the merged PR only when all deployable inputs match. Otherwise, it runs fresh verification. Docs-only changes do not deploy. The VPS builds a release image, tests upload, the worker and free preview offline, then backs up and migrates staging before checking its web and worker. Verify the changed feature at the [staging HTTPS site](https://deepmeeting-preview.38-242-207-219.sslip.io).
3. Open a PR from staging to main. Include the tested staging SHA and the successful staging CD run. Wait for the owner's explicit approval before merging. Direct pushes to main and automatic promotion are prohibited.
4. The owner (`appcraft008-dev`) dispatches **Release production** on main with the full verified staging commit. The VPS checks the exact approval, merged PR, matching deployable contents and successful staging CD. Production uses the verified staging image ID. Merging main alone does not deploy production.

Staging and production use separate Docker projects, data volumes, runtime files and SSH identities. The VPS administrator installs the root-owned scripts and Compose files from `deployment/deepmeeting/` in `/opt/deepmeeting/release/`. Each deployment key may only run the fixed release command for its environment. Keep the old unrestricted repository deploy keys out of use. If staging and main diverge, reconcile them on a feature branch and verify staging again before a production PR.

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

## Minutes model

Set `TOKENHUB_API_KEY` in the environment shared by the web and worker to use Tencent Hy4 Flash for meeting minutes. Set `TOKENHUB_REGION` to `singapore` for a key issued in Singapore or use the default `guangzhou` region. Hy4 Flash uses non-thinking mode for this pipeline. When the key is absent, minutes use the existing OpenAI configuration. Configure credentials separately per environment.

## Trial access and Stripe

New meetings receive full results without payment by default. To restore the five-minute preview and Stripe checkout, set `DEEPMEETING_PAYMENTS_ENABLED=true` in the environment shared by the web and worker services and restart them through the release workflow. Meetings completed during the free trial retain full access.

## Worker behavior

- Picks the oldest meeting with `status=UPLOADED`.
- Updates status in order:
  - `UPLOADED` → `TRANSCRIBING` → `TRANSCRIBED` → `SUMMARIZING` → `DONE`
- On error:
  - `ERROR` with `meeting.error` set.

## Notes

- In dev, you can watch progress from the meeting detail page (auto-refresh).
- For production, run the worker as a separate service/process.
