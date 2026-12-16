"""Keep the Windows MSI leg stamping its version before it compiles.

The MSI target refuses the semver placeholder the committed tree carries, and the
release build is the only place a plan stamps it. A validation leg that bundles
MSI therefore has to materialize the authored version itself, and it has to do so
before anything is compiled.
"""

import importlib.util
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("contracts", ROOT / "scripts/workflow_contracts.py")
CONTRACTS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CONTRACTS)

MATERIALIZE = "scripts/version_state.py materialize"
PLACEHOLDER = "0.0.0-state"


def workflow(name):
    return yaml.load((ROOT / ".github/workflows" / name).read_text(), Loader=CONTRACTS.UniqueKeyLoader)


def commands(job):
    """Flatten every step's command, whether it is one line or a block."""
    return [(step.get("name", ""), str(step.get("run", ""))) for step in job.get("steps") or []]


class WindowsInstallerVersion(unittest.TestCase):
    def test_every_msi_leg_materializes_the_authored_version_first(self):
        legs = 0
        for path in sorted((ROOT / ".github/workflows").glob("*.yml")):
            document = workflow(path.name)
            for job_name, job in (document.get("jobs") or {}).items():
                steps = commands(job)
                bundling = [
                    index
                    for index, (_, run) in enumerate(steps)
                    if "tauri build" in run and "msi" in run
                ]
                if not bundling:
                    continue
                legs += 1
                materialized = [
                    index for index, (_, run) in enumerate(steps) if MATERIALIZE in run
                ]
                self.assertTrue(
                    materialized,
                    f"{path.name}:{job_name} bundles MSI without materializing the version",
                )
                self.assertLess(
                    materialized[0],
                    bundling[0],
                    f"{path.name}:{job_name} must materialize the version before bundling",
                )
        self.assertGreater(legs, 0, "no MSI bundling leg was found; the contract is unchecked")

    def test_the_committed_tree_still_carries_the_placeholder(self):
        # materialize only accepts a tree holding the placeholder it replaces, so a
        # hand-written version here would break both this leg and the release stamp.
        for relative in ("src-tauri/tauri.conf.json", "package.json"):
            self.assertIn(PLACEHOLDER, (ROOT / relative).read_text(encoding="utf-8"), relative)


if __name__ == "__main__":
    unittest.main()
