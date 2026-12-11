#!/usr/bin/env bash
set -euo pipefail

commit=$1
fingerprint=$2

prs=$(gh api --paginate "repos/$GITHUB_REPOSITORY/commits/$commit/pulls" --jq '.[]')
pr=$(jq -cs --arg commit "$commit" --arg repo "$GITHUB_REPOSITORY" '
  map(select(.merged_at != null and .merge_commit_sha == $commit and
    .base.ref == "staging" and (.head.ref | startswith("feature/")) and .head.repo.full_name == $repo)) | first // empty
' <<<"$prs")
if [[ -z "$pr" ]]; then
  echo "::error::staging deployments must originate from a merged feature/* PR." >&2
  exit 1
fi

head=$(jq -r '.head.sha' <<<"$pr")
number=$(jq -r '.number' <<<"$pr")
# Missing or inaccessible CI evidence falls back to fresh verification.
# The workflow-specific endpoint can omit an existing run when filtered by head SHA.
if ! runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs?event=pull_request&head_sha=$head&per_page=50"); then
  echo 'passed=false'
  exit 0
fi
while read -r run; do
  if gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs" |
    jq -e --arg label "Verified PR $number release $fingerprint" '
      any(.jobs[]; .name == "Verify pull request" and .conclusion == "success" and
        any(.steps[]; .name == $label and .conclusion == "success"))
    ' >/dev/null; then
    echo "Reused CI run $run for PR #$number." >&2
    echo 'passed=true'
    exit 0
  fi
  # GitHub can remove pull_requests from run metadata once a PR is merged.
  # The successful step records the exact PR number and fingerprint instead.
done < <(jq -r --arg head "$head" '
  .workflow_runs[] | select(.path == ".github/workflows/ci.yml" and .head_sha == $head and
    .event == "pull_request" and .conclusion == "success") | .id
' <<<"$runs")
echo 'passed=false'
