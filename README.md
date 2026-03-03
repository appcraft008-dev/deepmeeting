# DeepMeeting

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
