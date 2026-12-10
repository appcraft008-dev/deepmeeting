# DeepMeeting repository workflow

- Start every change on a feature/<topic> branch based on the current remote staging branch. Keep unfinished work on its feature branch.
- Open a pull request from feature/<topic> into staging. Review the diff and wait for CI to pass before merging. Staging CD deploys that merge to the VPS test instance.
- Verify the actual staging deployment, including the user flow changed by the PR, and record the successful staging commit in the release PR.
- Promote through a staging-to-main pull request only after the owner explicitly approves the exact release. Never commit or push directly to main. Do not merge a production PR on the owner's behalf without explicit approval for that PR.
- Release production from main with the verified staging commit is the only production deployment path. Never deploy directly to the production VPS. Do not dispatch the workflow on the owner's behalf without explicit approval for that exact release.
- Keep staging and production credentials, data, and deployment targets separate. A failed CI or VPS smoke check blocks promotion. Never force-push staging or main to synchronize them.
