#!/usr/bin/env python3
"""Run beta -> rc -> stable for current main HEAD, skipping done steps.

A step is skipped when a published release for the channel already targets
the exact current HEAD commit (tag target == origin/main). Dispatch goes
through scripts/release.py (the reviewed client); this script only
orchestrates: probe -> dispatch -> wait -> verify, per channel in order.
Stable promotion waits on the protected `release` environment if the repo
configures reviewers; approve the run in the GitHub UI, this script polls.
"""

import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path

CHANNELS = ("beta", "rc", "stable")
ROOT = Path(__file__).resolve().parent.parent


def run(*args: str) -> str:
    out = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, check=True)
    return out.stdout.strip()


def base_version() -> str:
    return json.loads((ROOT / "package.json").read_text())["version"]


def main_head() -> str:
    run("git", "fetch", "origin", "main", "--tags", "--quiet")
    return run("git", "rev-parse", "origin/main")


def releases() -> list[dict]:
    slug = run("git", "remote", "get-url", "origin")
    slug = slug.split("github.com:")[-1].split("github.com/")[-1].removesuffix(".git")
    out = run("gh", "api", f"repos/{slug}/releases?per_page=100")
    return [{"tagName": r["tag_name"], "targetCommitish": r["target_commitish"],
             "isPrerelease": r["prerelease"]} for r in json.loads(out)
            if not r["draft"]]


def find_existing(rels: list[dict], base: str, channel: str, head: str) -> str:
    """Tag of a published `channel` release whose target is `head`, else ''."""
    pat = re.compile(rf"^v{re.escape(base)}-{channel}\.(\d+)$")
    if channel == "stable":
        pat = re.compile(rf"^v{re.escape(base)}$")
    best, best_seq = "", -1
    for rel in rels:
        m = pat.match(rel["tagName"])
        if not m or rel.get("isPrerelease") == (channel == "stable"):
            continue
        target = rel.get("targetCommitish") or ""
        if target and not head.startswith(target) and not target.startswith(head):
            continue
        if not target:  # targetCommitish absent: resolve via tag ref
            target = run("git", "rev-parse", f"{rel['tagName']}^{{commit}}")
            if target != head:
                continue
        seq = int(m.group(1)) if m.lastindex else 0
        if seq > best_seq:
            best, best_seq = rel["tagName"], seq
    return best


def dispatch(channel: str, rc_tag: str = "") -> str:
    args = [sys.executable, "scripts/release.py", channel]
    if rc_tag:
        args += ["--rc", rc_tag]
    out = run(*args)
    m = re.search(r"/actions/runs/(\d+)", out)
    if not m:
        raise SystemExit(f"dispatch {channel}: no run id in output:\n{out}")
    return m.group(1)


def wait_run(run_id: str, timeout: int, poll: int) -> str:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            data = json.loads(run("gh", "run", "view", run_id,
                                   "--json", "status,conclusion,url"))
        except (subprocess.CalledProcessError, json.JSONDecodeError) as error:
            # ponytail: transient gh/network failures are common here; the
            # deadline, not a retry count, bounds total waiting.
            print(f"  poll failed ({error}); retrying in {poll}s")
            time.sleep(poll)
            continue
        if data["status"] == "completed":
            return data["conclusion"]
        if data["status"] == "waiting":
            print(f"  run {run_id} waiting (environment approval?): {data['url']}")
        time.sleep(poll)
    raise SystemExit(f"run {run_id} exceeded timeout {timeout}s; track it in the UI")


def step(channel: str, head: str, base: str, args: argparse.Namespace) -> str:
    existing = find_existing(releases(), base, channel, head)
    if existing:
        print(f"[{channel}] skip: {existing} already published for {head[:9]}")
        return existing
    if args.dry_run:
        print(f"[{channel}] would dispatch for {head[:9]}")
        return ""
    rc_tag = ""
    if channel == "stable":
        rc_tag = find_existing(releases(), base, "rc", head)
        if not rc_tag:
            raise SystemExit("stable: no published rc for current HEAD; run rc first")
    run_id = dispatch(channel, rc_tag)
    print(f"[{channel}] dispatched run {run_id}, waiting...")
    conclusion = wait_run(run_id, args.timeout, args.poll)
    if conclusion != "success":
        raise SystemExit(f"[{channel}] run {run_id} concluded: {conclusion}")
    tag = find_existing(releases(), base, channel, head)
    if not tag:
        raise SystemExit(
            f"[{channel}] run {run_id} succeeded but no release for {head[:9]} "
            "(superseded/reused?); re-run this script")
    print(f"[{channel}] published {tag}")
    return tag


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--from", dest="start", choices=CHANNELS, default="beta")
    p.add_argument("--to", choices=CHANNELS, default="stable")
    p.add_argument("--timeout", type=int, default=7200)
    p.add_argument("--poll", type=int, default=30)
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()
    if CHANNELS.index(args.start) > CHANNELS.index(args.to):
        p.error("--from must not be after --to")
    if run("git", "status", "--porcelain"):
        raise SystemExit("working tree dirty; release.py requires a clean checkout")
    head, base = main_head(), base_version()
    print(f"main HEAD {head[:9]} base v{base}")
    if not args.dry_run and run("git", "rev-parse", "HEAD") != head:
        raise SystemExit("local checkout is not at origin/main; update it first")
    for channel in CHANNELS[CHANNELS.index(args.start): CHANNELS.index(args.to) + 1]:
        new_head = main_head()
        if new_head != head:
            raise SystemExit(
                f"main moved during chain ({head[:9]} -> {new_head[:9]}); re-run")
        step(channel, head, base, args)
    print("chain done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
