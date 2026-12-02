/*
 * The embed contract is hand-authored, so this test is the only thing that
 * keeps the JSON, the Rust bootstrap and the bridge in one shape.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const contract = JSON.parse(
    fs.readFileSync(path.join(root, "contracts/ottplay-embed-v1.json"), "utf8")
);
const main = fs.readFileSync(
    path.join(root, "src-rs/server/src/main.rs"),
    "utf8"
);
const bridge = fs.readFileSync(
    path.join(root, "src/plugins/embed-bridge.ts"),
    "utf8"
);
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

const keys = ["version", "protocol", "direction"];
assert.deepEqual(
    keys.map((key) => contract[key]),
    [1, "postMessage", "parent-to-iframe"],
    "Contract identity"
);

// --- instance slug + namespace must agree everywhere -----------------------
const pattern = contract.instance_pattern;
assert.equal(pattern, "^[a-z0-9][a-z0-9_-]{0,31}$");
assert(pattern.includes("0,31"), "Slug limit matches the 32-byte storage cap");
assert.equal(contract.namespace_format, "ottplay:embed:<instance>:");
assert.equal(contract.ancestors_max, 8);

// Rust spells the same rule byte by byte; the JS/TS side uses the regex.
assert(
    main.includes("fn valid_instance") &&
        main.includes("is_ascii_lowercase() || first.is_ascii_digit()") &&
        main.includes("b == b'_' || b == b'-'") &&
        main.includes("EMBED_INSTANCE_MAX"),
    "Rust validates the slug charset and length"
);
for (const [file, text] of [
    ["index.html", html],
    ["src/plugins/embed-bridge.ts", bridge],
    [
        "src/storage/index.ts",
        fs.readFileSync(path.join(root, "src/storage/index.ts"), "utf8"),
    ],
]) {
    assert(
        text.includes("[a-z0-9][a-z0-9_-]{0,31}"),
        `${file} validates the instance slug`
    );
}
assert(main.includes("ottplay:embed:{instance}:"), "Rust builds the namespace");
assert(main.includes("EMBED_ANCESTORS_MAX: usize = 8"));

// --- bootstrap the page reads ----------------------------------------------
for (const field of ["v", "instance", "ancestors", "ns", "protocol"]) {
    assert(
        main.includes(`${field}:`) ||
            main.includes(`${field}: `.replace(": ", ":")),
        `Rust bootstrap declares ${field}`
    );
}
assert(
    main.includes("delegatedFullscreen: true") &&
        main.includes("mutedStart: true"),
    "Rust bootstrap delegates fullscreen and requests a muted start"
);
for (const field of Object.keys(contract.bootstrap)) {
    assert(
        /^(v|protocol|instance|ancestors|delegatedFullscreen|mutedStart)$/.test(
            field
        ),
        `Unknown bootstrap field ${field}`
    );
}

// --- origin rule -----------------------------------------------------------
assert(/exact ASCII origin equality/.test(contract.origin_rule));
assert(
    main.includes("frame-ancestors 'self'{sources}"),
    "Server emits the allowlist, not a wildcard"
);
assert(!main.includes("frame-ancestors *"), "Never a wildcard ancestor");
assert(
    !/header::X_FRAME_OPTIONS/.test(
        main.slice(
            main.indexOf("fn embed_root"),
            main.indexOf("fn player_asset_routes")
        )
    ),
    "The embed response must not send X-Frame-Options"
);

// --- operations ------------------------------------------------------------
assert(contract.operations.includes("configure"));
assert(
    !contract.operations.includes("clear"),
    "clear() wipes the origin and must stay unavailable"
);
assert(contract.operations.includes("fullscreen"));
for (const op of contract.operations) {
    assert(
        bridge.includes(`case "${op}"`) || bridge.includes(`"${op}"`),
        `Bridge implements ${op}`
    );
}
assert(
    bridge.includes('"configure"') && bridge.includes("parent.postMessage"),
    "Bridge answers configure and only posts to the parent"
);
assert(
    bridge.includes("ancestors[0]") && !bridge.includes("'*'"),
    "Bridge targets an exact origin"
);
assert.equal(contract.max_message_bytes, 8192);
assert(bridge.includes("8192"), "Bridge enforces the byte cap");
assert(bridge.includes("MAX_OUTSTANDING") && contract.max_outstanding === 32);
assert(bridge.includes("TIMEOUT_MS") && contract.request_timeout_ms === 5000);
assert(bridge.includes("event.source !== parent"), "No nested-frame messages");
assert(
    bridge.includes("event.origin") && bridge.includes("allowed("),
    "Bridge checks the origin before dispatch"
);

// --- events ----------------------------------------------------------------
assert(contract.events.includes("ready"));
assert(bridge.includes('event: "ready"'), "Bridge announces ready");
assert(
    fs
        .readFileSync(path.join(root, "src/core/index.ts"), "utf8")
        .includes('event: "fullscreen"'),
    "Delegated fullscreen posts an event to the panel"
);

console.log(
    `PASS embed contract v1: ${contract.operations.length} operations, ${contract.errors.length} errors, one exact-origin allowlist`
);
