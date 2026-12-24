"""Protect pending release requests and the macOS acceptance lane's queue position."""

import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def workflow(name):
    """Read the committed consumer workflow, not the canonical generator."""
    return yaml.safe_load((ROOT / ".github/workflows" / name).read_text())


class ReleaseQueueTest(unittest.TestCase):
    """Release publication stays serialized while pending requests are retained."""

    def test_release_requests_share_one_non_cancelling_pending_queue(self):
        """All release events retain the same publication lock and pending queue."""
        self.assertEqual(
            workflow("release-pipeline.yml")["concurrency"],
            {
                "group": "release-${{ github.repository }}",
                "cancel-in-progress": False,
                "queue": "max",
            },
        )

    def test_macos_acceptance_lane_never_cancels_pull_request_validation(self):
        """A macOS lane's queue position is its whole value, so the gate keeps it."""
        concurrency = workflow("quality-gate.yml")["concurrency"]
        self.assertIs(concurrency["cancel-in-progress"], False)
        self.assertTrue(
            concurrency["group"].startswith("quality-${{ github.event_name }}-")
        )
        self.assertNotIn("queue", concurrency)
        self.assertNotEqual(
            concurrency["group"], "release-${{ github.repository }}"
        )


if __name__ == "__main__":
    unittest.main()
