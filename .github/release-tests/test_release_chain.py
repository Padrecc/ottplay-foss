"""Skip logic for scripts/release_chain.py: done steps target exact HEAD."""

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "release_chain", ROOT / "scripts" / "release_chain.py")
chain = importlib.util.module_from_spec(spec)
spec.loader.exec_module(chain)

HEAD = "b1242c92fb8ec094bc881d751081916d32ae441d"
OTHER = "46f1ec6e4dd639b19a37c638bcf9a33ff298cfc2"
BASE = "1.1.75"


def rel(tag, target, prerelease=True):
    return {"tagName": tag, "targetCommitish": target, "isPrerelease": prerelease}


class FindExistingTests(unittest.TestCase):
    def test_beta_at_head_skips_and_picks_newest(self):
        rels = [rel("v1.1.75-beta.2", HEAD), rel("v1.1.75-beta.4", HEAD),
                rel("v1.1.75-beta.9", OTHER)]
        self.assertEqual(
            chain.find_existing(rels, BASE, "beta", HEAD), "v1.1.75-beta.4")

    def test_rc_at_other_head_not_skipped(self):
        rels = [rel("v1.1.75-rc.1", OTHER)]
        self.assertEqual(chain.find_existing(rels, BASE, "rc", HEAD), "")

    def test_stable_requires_plain_tag_and_non_prerelease(self):
        rels = [rel("v1.1.75-beta.4", HEAD),
                rel("v1.1.75", HEAD, prerelease=False)]
        self.assertEqual(chain.find_existing(rels, BASE, "stable", HEAD), "v1.1.75")

    def test_short_target_prefix_matches(self):
        rels = [rel("v1.1.75-rc.1", HEAD[:7])]
        self.assertEqual(
            chain.find_existing(rels, BASE, "rc", HEAD), "v1.1.75-rc.1")

    def test_other_base_ignored(self):
        rels = [rel("v1.1.74-rc.2", HEAD)]
        self.assertEqual(chain.find_existing(rels, BASE, "rc", HEAD), "")


if __name__ == "__main__":
    unittest.main()
