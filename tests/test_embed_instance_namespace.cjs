/*
 * Two embedded instances share one origin (port). They must not see each
 * other's playlist, favorites, profile or device identity, and the ordinary
 * (non-embedded) player must stay byte-identical to the pre-embed behaviour.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = ts.transpileModule(
    fs.readFileSync(path.join(root, "src/storage/index.ts"), "utf8"),
    {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES5,
        },
    }
).outputText;
const physicalSource = ts.transpileModule(
    fs.readFileSync(
        path.join(root, "src/storage/favorites-physical-storage.ts"),
        "utf8"
    ),
    {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES5,
        },
    }
).outputText;
const namespaceFor = (instance) =>
    /^[a-z0-9][a-z0-9_-]{0,31}$/.test(instance)
        ? "ottplay:embed:" + instance + ":"
        : "";

/** Boot the real storage module against one shared physical origin. */
function boot(origin, { instance, search = "" } = {}) {
    const host = {
        localStorage: {
            getItem: (key) => (origin.has(key) ? origin.get(key) : null),
            key: (index) => [...origin.keys()][index] ?? null,
            get length() {
                return origin.size;
            },
            removeItem: (key) => origin.delete(key),
            setItem: (key, value) => origin.set(key, String(value)),
            clear: () => origin.clear(),
        },
        location: { search },
    };
    if (instance !== undefined)
        host.OTTEmbedInstance = {
            v: 1,
            instance,
            ancestors: ["https://ha.test"],
        };
    const colors = {};
    const physical = {};
    vm.runInNewContext(physicalSource, {
        exports: physical,
        Object,
        Promise,
    });
    const exported = {};
    vm.runInNewContext(
        source,
        {
            ...colors,
            ...physical,
            console,
            document: { cookie: "" },
            exports: exported,
            require(name) {
                if (name === "./favorites-physical-storage") return physical;
                if (name === "../settings/interface-colors") return colors;
                throw new Error("Unexpected dependency " + name);
            },
            window: host,
        },
        { filename: "storage" }
    );
    return { ...exported, host };
}

// --- ordinary player is unchanged -----------------------------------------
{
    const origin = new Map();
    const plain = boot(origin);
    assert.equal(plain.instanceNamespace(), "", "No bootstrap, no namespace");
    plain.storage.set("m3uArr", '{"M3Us":[]}');
    plain.storage.set("sDeviceUuid", "dev_plain");
    assert(origin.has("m3uArr"), "Ordinary key keeps its exact name");
    assert(origin.has("sDeviceUuid"));
    assert.deepEqual(
        [...origin.keys()].sort(),
        ["m3uArr", "sDeviceUuid"],
        "No hidden namespace keys appear for the ordinary player"
    );
    assert.equal(plain.deviceKeyFor === undefined, true);
}

// --- two instances are isolated on one origin -----------------------------
{
    const origin = new Map();
    const kitchen = boot(origin, { instance: "kitchen" });
    const bedroom = boot(origin, { instance: "bedroom" });
    assert.equal(kitchen.instanceNamespace(), namespaceFor("kitchen"));
    assert.notEqual(
        kitchen.instanceNamespace(),
        bedroom.instanceNamespace(),
        "Distinct instances get distinct namespaces"
    );

    kitchen.storage.set("m3uArr", "kitchen-playlist");
    kitchen.storage.set("gateway", "kitchen-device");
    kitchen.storage.set("offlineProfiles", '{"v":1}');
    bedroom.storage.set("m3uArr", "bedroom-playlist");

    assert.equal(kitchen.storage.get("m3uArr"), "kitchen-playlist");
    assert.equal(bedroom.storage.get("m3uArr"), "bedroom-playlist");
    assert.equal(
        bedroom.storage.get("offlineProfiles"),
        null,
        "Unset keys in another instance are absent, not inherited"
    );
    assert.equal(
        kitchen.storage.get("gateway"),
        "kitchen-device",
        "Device identity is per instance"
    );
    assert.equal(bedroom.storage.get("gateway"), null);

    // dump() reports logical names, so a settings backup restores in place.
    assert.deepEqual(Object.keys(kitchen.storage.dump()).sort(), [
        "gateway",
        "m3uArr",
        "offlineProfiles",
    ]);
    assert.deepEqual(Object.keys(bedroom.storage.dump()), ["m3uArr"]);
    assert(
        [...origin.keys()].every(
            (key) =>
                key.startsWith("ottplay:embed:kitchen:") ||
                key.startsWith("ottplay:embed:bedroom:")
        ),
        "Every physical key is namespaced"
    );
}

// --- clearing one panel leaves the other intact ---------------------------
{
    const origin = new Map();
    const kitchen = boot(origin, { instance: "kitchen" });
    const bedroom = boot(origin, { instance: "bedroom" });
    kitchen.storage.set("m3uArr", "kitchen-playlist");
    bedroom.storage.set("m3uArr", "bedroom-playlist");
    bedroom.storage.set("gateway", "bedroom-device");
    kitchen.storage.clear();
    assert.equal(kitchen.storage.get("m3uArr"), null, "Cleared panel is empty");
    assert.equal(
        bedroom.storage.get("m3uArr"),
        "bedroom-playlist",
        "Other panel survives a clear"
    );
    assert.equal(bedroom.storage.get("gateway"), "bedroom-device");
}

// --- metadata stays shared so recovery still works ------------------------
{
    const origin = new Map();
    const kitchen = boot(origin, { instance: "kitchen" });
    assert.equal(
        kitchen.storage.get("ottplayStorageFallback"),
        null,
        "Origin metadata is never namespaced or exposed as a player key"
    );
}

// --- invalid input falls back to the ordinary namespace -------------------
{
    for (const bad of [
        "",
        "Kitchen",
        "-kitchen",
        "kitchen.tv",
        "kitchen:1",
        "a".repeat(33),
        "../etc",
        "кириллица",
    ]) {
        const origin = new Map();
        const page = boot(origin, { instance: bad });
        assert.equal(
            page.instanceNamespace(),
            "",
            `Rejects ${JSON.stringify(bad)}`
        );
    }
    // The dev-only `?instance=` fallback mirrors the embed namespace.
    const origin = new Map();
    assert.equal(
        boot(origin, { search: "?instance=kitchen&x=1" }).instanceNamespace(),
        namespaceFor("kitchen")
    );
    assert.equal(
        boot(origin, { search: "?instance=Bad" }).instanceNamespace(),
        ""
    );
    // The injected bootstrap always wins over the query string.
    assert.equal(
        boot(origin, {
            instance: "kitchen",
            search: "?instance=bedroom",
        }).instanceNamespace(),
        namespaceFor("kitchen")
    );
}

// --- a rejected namespace value cannot smuggle a prefix -------------------
{
    const origin = new Map();
    const page = boot(origin, { instance: "kitchen" });
    page.setInstanceNamespace("ottplay:embed:../../etc:");
    assert.equal(page.instanceNamespace(), "", "Invalid explicit value resets");
    page.storage.set("m3uArr", "plain");
    assert.equal(page.storage.get("m3uArr"), "plain");
    assert(origin.has("m3uArr"), "Writes go to the unnamespaced key");
}

console.log(
    "PASS embed instance namespace: isolation, per-instance identity, scoped clear, byte-identical default"
);
