#!/usr/bin/env node
// Run the cheap default-branch checks that break release runs, locally.
//
// Every step below corresponds to a published CI step: the lint job of
// `beta-checks.yml`, the documentation contract of `quality-gate.yml` and the
// bundle-budget receipts of `test:port`. A push that passes here cannot lose the
// release to a formatter, an unreviewed manual digest or a stale size receipt.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

const STEPS = [
    {
        name: "declared test inventory",
        run: ["node", "scripts/check-test-inventory.cjs"],
        hint: "A workflow step, npm script or test file edge is inconsistent.",
    },
    {
        name: "biome lint and correctness",
        run: ["npm", "run", "lint"],
        hint: 'Run "npx biome check --write ." to apply the formatter.',
    },
    {
        name: "typescript",
        run: ["npm", "run", "typecheck"],
        hint: "Fix the reported type errors.",
    },
    {
        name: "manual translation contracts",
        run: ["node", "tests/test_readme_docs.cjs"],
        hint:
            "An English manual page changed: translate it into every listed " +
            "language and refresh sourceSha256 in docs/manual-languages.json.",
    },
    {
        name: "bundle budget receipts",
        run: ["node", "tests/test_classic_size.cjs"],
        hint:
            "A new allowance needs its recorded receipts projected out by name " +
            "in tests/test_classic_size.cjs, or the caps need a fresh receipt.",
    },
    {
        name: "localization catalog",
        run: ["node", "tests/test_localization_catalog.cjs"],
        hint: "A locale key or placeholder set diverges from English.",
    },
    {
        name: "budget ledger diagnostics",
        run: ["node", "tests/test_classic_size_diagnostics.cjs"],
        hint: "The size ledger or its strict API changed shape.",
    },
];

function main() {
    const failed = [];
    for (const [index, step] of STEPS.entries()) {
        const label = `${index + 1}/${STEPS.length} ${step.name}`;
        process.stdout.write(`\n[${label}] ${step.run.join(" ")}\n`);
        const started = Date.now();
        const result = spawnSync(step.run[0], step.run.slice(1), {
            cwd: root,
            stdio: "inherit",
            shell: process.platform === "win32",
        });
        const seconds = ((Date.now() - started) / 1000).toFixed(1);
        if (result.status === 0) {
            process.stdout.write(`[${label}] ok in ${seconds}s\n`);
            continue;
        }
        failed.push({ hint: step.hint, label, status: result.status });
        break;
    }
    if (failed.length) {
        for (const { hint, label, status } of failed)
            process.stderr.write(
                `\nFAILED [${label}] exit ${status}\n${hint}\n`
            );
        process.stderr.write(
            "\nCI would reject this push. Fix the step above and run " +
                "npm run check:preflight again.\n"
        );
        return 1;
    }
    process.stdout.write(
        "\nPreflight passed: lint, types, docs and receipts.\n"
    );
    return 0;
}

process.exitCode = main();
