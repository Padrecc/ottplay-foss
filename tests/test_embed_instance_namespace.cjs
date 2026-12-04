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
function boot(origin, { instance, search = "", cookies = "" } = {}) {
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
            document: { cookie: cookies },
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

// --- the logical PIN check survives the instance prefix -------------------
{
    const origin = new Map();
    origin.set("ottplay:embed:kitchen:parentPIN", "1234");
    const kitchen = boot(origin, { instance: "kitchen" });
    assert.equal(
        kitchen.storage.get("parentPIN"),
        "1234",
        "A panel reads its own PIN under the prefixed key"
    );
    // The incomplete-read fail-closed branch compares the logical key; a
    // prefixed key must not make it report "no PIN" for a locked player.
    assert.equal(
        kitchen.storage.hasValue("parentPIN"),
        true,
        "hasValue still sees the panel's PIN"
    );
    // A corrupt override marker makes the cookie fallback incomplete, which is
    // the fail-closed branch the logical-key check exists for.
    const locked = boot(new Map(), {
        instance: "kitchen",
        cookies: "ottplayStorageFallback=pending",
    });
    assert.equal(
        locked.storage.get("parentPIN"),
        "!locked-invalid-pin",
        "An unreadable store still fails closed for parentPIN in a panel"
    );
}

// --- an ordinary backup never reads or erases another instance ------------
{
    const origin = new Map();
    const kitchen = boot(origin, { instance: "kitchen" });
    kitchen.storage.set("m3uArr", "kitchen-playlist");
    kitchen.storage.set("parentPIN", "1234");
    const plain = boot(origin);
    // Restore needs the shared core snapshot helpers; a key-by-key copy that
    // reports installation keys is enough to exercise the deletion set.
    plain.host.OttPlayCore = {
        classicInstallationState: () => ({}),
        classicPortableKey: () => true,
        classicPortableSnapshot: (items) => ({ ...items }),
    };
    plain.host.stbGetAllItems = plain.stbGetAllItems;
    plain.host.stbGetItem = (key) => plain.storage.get(key);
    plain.host.stbSetItem = (key, value) => plain.storage.set(key, value);
    plain.host.stbDelItem = (key) => plain.storage.del(key);
    plain.host.ottpStorage = plain.storage;
    // The real store batches writes through this host callback; applying each
    // write in order is enough for a deletion-set assertion.
    plain.host.commitSettingsWrites = (writes) => {
        for (const write of writes) {
            if (write.after === null) write.storage.remove();
            else write.storage.write(write.after);
        }
    };
    plain.host.__ottPinSecurity = {
        prepare: (value) => value,
        protectRollback: (value) => value,
    };
    assert.equal(
        Object.keys(plain.stbGetAllItems()).indexOf(
            "ottplay:embed:kitchen:m3uArr"
        ),
        -1,
        "Another instance's physical key never enters an ordinary backup"
    );
    plain.restoreLocalSettingsSnapshot({ m3uArr: "restored" });
    assert.equal(
        origin.get("ottplay:embed:kitchen:m3uArr"),
        "kitchen-playlist",
        "Restoring an ordinary backup cannot delete a panel's playlist"
    );
    assert.equal(
        origin.get("ottplay:embed:kitchen:parentPIN"),
        "1234",
        "Restoring an ordinary backup cannot delete a panel's PIN"
    );
    assert.equal(plain.storage.get("m3uArr"), "restored");
}

console.log(
    "PASS embed instance namespace: isolation, per-instance identity, scoped clear, byte-identical default"
);
