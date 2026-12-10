#!/usr/bin/env python3
import json
import re
import sys
import urllib.request

REPO = "appcraft008-dev/deepmeeting"
OWNER = "appcraft008-dev"


def verify(target, candidate, attempt, run, git_api, staging_run=None):
    if run["status"] != "in_progress" or run["run_attempt"] != attempt:
        raise ValueError("The workflow attempt is not active.")
    if target == "staging":
        if (run["event"], run["path"], run["head_branch"], run["head_sha"]) != (
            "push", ".github/workflows/cd-staging.yml", "staging", candidate
        ):
            raise ValueError("The run is not the staging CD for this commit.")
        expected_base = "staging"
    else:
        if (run["event"], run["path"], run["head_branch"], run["display_title"]) != (
            "workflow_dispatch", ".github/workflows/release-production.yml", "main",
            f"Production approval {candidate}",
        ):
            raise ValueError("The owner did not approve this exact staging commit.")
        if any(run[key]["login"] != OWNER for key in ("actor", "triggering_actor")):
            raise ValueError("Only the owner may approve production.")
        if run["head_sha"] != git_api("branches/main")["commit"]["sha"]:
            raise ValueError("The approval is no longer for current main.")
        if git_api(f"git/commits/{candidate}")["tree"]["sha"] != git_api(
            f"git/commits/{run['head_sha']}"
        )["tree"]["sha"]:
            raise ValueError("The staging and main source trees differ.")
        tested = git_api(f"actions/runs/{staging_run}")
        if (tested["head_sha"], tested["path"], tested["conclusion"], tested["event"], tested["head_branch"]) != (
            candidate, ".github/workflows/cd-staging.yml", "success", "push", "staging"
        ):
            raise ValueError("Staging has no successful deployment for this commit.")
        expected_base = "main"

    prs = git_api(f"commits/{run['head_sha']}/pulls")
    if not any(
        pr["merged_at"]
        and pr["merge_commit_sha"] == run["head_sha"]
        and pr["base"]["ref"] == expected_base
        and pr["head"]["repo"]["full_name"] == REPO
        and (pr["head"]["ref"].startswith("feature/") if target == "staging"
             else pr["head"]["ref"] == "staging" and pr["head"]["sha"] == candidate)
        for pr in prs
    ):
        raise ValueError("The commit lacks the required merged pull request.")


def main():
    target, run_id, attempt, commit, *staging = sys.argv[1:]
    token = sys.stdin.readline().strip()
    if (target not in ("staging", "production") or not run_id.isdecimal()
            or not attempt.isdecimal() or not re.fullmatch(r"[a-f0-9]{40}", commit)
            or not re.fullmatch(r"[A-Za-z0-9_.-]+", token)
            or (target == "production" and (len(staging) != 1 or not staging[0].isdecimal()))):
        raise SystemExit("Invalid release request")

    def api(path):
        request = urllib.request.Request(
            f"https://api.github.com/repos/{REPO}/{path}",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)

    try:
        verify(target, commit, int(attempt), api(f"actions/runs/{run_id}"), api, staging[0] if staging else None)
    except (ValueError, KeyError, OSError) as exc:
        raise SystemExit(f"Release refused: {exc}") from None


if __name__ == "__main__":
    main()
