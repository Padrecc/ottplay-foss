# Contributing

Use [GitHub issues](https://github.com/open-ott-play/ottplay-foss/issues) for non-sensitive bug reports, questions and
feature proposals. Include the exact version/commit, environment, expected and
actual behavior, and a minimal sanitized reproduction. Check existing issues
first and keep follow-up evidence in the original thread. For vulnerabilities,
use the [private security process](SECURITY.md).

Submit a focused pull request against `main`. Describe the user-visible problem,
the resulting behavior, compatibility implications and checks performed. Preserve
existing authorship and third-party license/provenance records. Discuss changes
to protocols, storage, device safety or dependency/runtime requirements before
making an incompatible change. English is the common language for code review
and project documentation.

## Development and validation

Use Node.js 22.22.2 or newer on the Node 22 line (CI uses Node 22),
or Node.js 24.15 or newer, as required by the Ultracite 8.1 tooling.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
cargo test --locked -p ottplay-core -p ottplay-server
```

`npm run check:preflight` runs the cheap checks the release gate needs in about
ten seconds: the declared test inventory, Biome, TypeScript, the manual
translation contracts, the bundle budget receipts and the localization catalog.
Run it before every push to `main`. Translation contracts fail when an English
manual page changes without translated pages and a refreshed `sourceSha256`;
bundle budgets fail when a new allowance is not projected out of the recorded
receipts.

`pre-commit install -t pre-push` runs the same preflight automatically before a
push. The hook never rewrites the working tree.

See README Build from Source and docs/build-pipeline.md for browser/native build prerequisites. CI includes browser journeys, Python contracts, Rust tests and bundle/ES5 checks. A headless browser run does not qualify every TV firmware, decoder, DRM provider or native device.

The [CI workflow](.github/workflows/ci.yml) is the authoritative list of required jobs.
Use isolated test data and temporary outputs. Never run a device write, unlock,
deployment or publication command merely to validate a documentation change.

## Test and review policy

Changes to behavior must add or update automated tests that fail for the old
defect and cover the new boundary; regression fixes should include the relevant
failure case. If automation is infeasible, explain why in the PR and document
the reproducible manual procedure and limits. Update user/API documentation and
release notes for user-visible changes. Keep compiler, lint, static-analysis and
test assertions enabled, resolve new warnings, and document any remaining
warning with its reason and scope. Do not suppress a real security finding to
obtain a passing check. Wait for required checks and independent review before
merging; do not use an administrator bypass.

## Python test dependency lock

Install coverage with `python3 -m pip install --require-hashes --only-binary=:all: -r requirements-test.txt`. The `.in` file contains the direct requirement;
regenerate the reviewed cross-platform hashes with:

```sh
uv pip compile requirements-test.in --generate-hashes --universal --python-version=3.12 --output-file=requirements-test.txt
```

Run `npm run test:python` in the resulting Python environment.

## Project decisions and conduct

See [governance](GOVERNANCE.md), the [maintenance roadmap](ROADMAP.md) and
[Code of Conduct](CODE_OF_CONDUCT.md), including confidential reporting.

## Gradle wrapper updates

Renovate updates Gradle dependency declarations without executing repository build
scripts. Wrapper updates, including security fixes, remain a reviewed manual unit:
update `android/gradlew`, `android/gradlew.bat`,
`android/gradle/wrapper/gradle-wrapper.jar` and
`android/gradle/wrapper/gradle-wrapper.properties` together using a trusted
Gradle installation. Verify the distribution and wrapper against the official
Gradle checksums and retain the matching `distributionSha256Sum`. For security
updates, verify the chosen Gradle version is in the advisory's fixed range.
Run the existing Gradle tests and full platform CI qualification; do not enable
unsafe wrapper execution in the dependency updater to bypass this procedure.
