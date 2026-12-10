import unittest

from verify_github import OWNER, REPO, verify


class ProductionGateTest(unittest.TestCase):
    def setUp(self):
        self.stage, self.main = "a" * 40, "b" * 40
        self.run = dict(
            status="in_progress", run_attempt=1, event="workflow_dispatch", head_branch="main",
            path=".github/workflows/release-production.yml", head_sha=self.main,
            display_title="Production approval " + self.stage,
            actor={"login": OWNER}, triggering_actor={"login": OWNER},
        )
        self.responses = {
            "branches/main": {"commit": {"sha": self.main}},
            f"git/commits/{self.stage}": {"tree": {"sha": "source"}},
            f"git/commits/{self.main}": {"tree": {"sha": "source"}},
            "actions/runs/12": dict(
                head_sha=self.stage, path=".github/workflows/cd-staging.yml", conclusion="success",
                event="push", head_branch="staging",
            ),
            f"commits/{self.main}/pulls": [dict(
                merged_at="2026-12-10", merge_commit_sha=self.main, base={"ref": "main"},
                head={"ref": "staging", "sha": self.stage, "repo": {"full_name": REPO}},
            )],
        }

    def verify_production(self):
        verify("production", self.stage, 1, self.run, self.responses.__getitem__, "12")

    def test_owner_approval_of_verified_staging_passes(self):
        self.verify_production()

    def test_someone_else_cannot_rerun_owner_approval(self):
        self.run["triggering_actor"] = {"login": "not-the-owner"}
        with self.assertRaises(ValueError):
            self.verify_production()

    def test_approval_is_bound_to_the_exact_requested_commit(self):
        self.run["display_title"] = "Production approval " + "c" * 40
        with self.assertRaises(ValueError):
            self.verify_production()

    def test_direct_push_to_main_is_denied(self):
        self.responses[f"commits/{self.main}/pulls"] = []
        with self.assertRaises(ValueError):
            self.verify_production()

    def test_differing_main_source_is_denied(self):
        self.add_changed_tree(self.runtime_blob("changed"))
        with self.assertRaises(ValueError):
            self.verify_production()

    def test_docs_only_difference_does_not_require_another_image(self):
        self.add_changed_tree(self.runtime_blob("unchanged"))
        self.verify_production()

    @staticmethod
    def runtime_blob(sha):
        return dict(path="src/app/page.tsx", sha=sha, mode="100644", type="blob")

    def add_changed_tree(self, runtime_blob):
        self.responses[f"git/commits/{self.main}"] = {"tree": {"sha": "changed"}}
        self.responses["git/trees/source?recursive=1"] = {
            "truncated": False, "tree": [self.runtime_blob("unchanged")],
        }
        self.responses["git/trees/changed?recursive=1"] = {
            "truncated": False,
            "tree": [runtime_blob, dict(path="README.md", sha="docs", mode="100644", type="blob")],
        }

    def test_staging_workflow_cannot_request_a_production_release(self):
        self.run["path"] = ".github/workflows/cd-staging.yml"
        with self.assertRaises(ValueError):
            self.verify_production()

    def test_staging_rejects_a_direct_push(self):
        run = dict(self.run, event="push", path=".github/workflows/cd-staging.yml",
                   head_branch="staging", head_sha=self.stage)
        self.responses[f"commits/{self.stage}/pulls"] = []
        with self.assertRaises(ValueError):
            verify("staging", self.stage, 1, run, self.responses.__getitem__)
