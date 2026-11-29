/*
 * Contract test for the postMessage bridge: origin gating, operation mapping,
 * envelope shape, and the deliberate absence of destructive operations.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const bridgeSource = ts.transpileModule(
    fs.readFileSync(path.join(root, "src/plugins/embed-bridge.ts"), "utf8"),
    {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES5,
        },
    }
).outputText;
const contract = JSON.parse(
    fs.readFileSync(path.join(root, "contracts/ottplay-embed-v1.json"), "utf8")
);

const PARENT = "https://ha.example:8123";

function boot(options = {}) {
    const posted = [];
    const listeners = [];
    const dispatched = [];
    const held = [];
    const timeouts = [];
    const host = {
        addEventListener(type, handler) {
            assert.equal(type, "message");
            listeners.push(handler);
        },
        clearTimeout(id) {
            timeouts[id] = null;
        },
        document: {
            documentElement: { requestFullscreen: () => dispatched.push("fs") },
            exitFullscreen: () => dispatched.push("exit"),
        },
        location: { search: "" },
        setTimeout(fn) {
            timeouts.push(fn);
            return timeouts.length - 1;
        },
        parent: {
            postMessage(message, origin) {
                posted.push({ message, origin });
            },
        },
    };
    if (options.bootstrap !== null) {
        host.OTTEmbedInstance = options.bootstrap || {
            v: 1,
            instance: "kitchen",
            ancestors: [PARENT, "https://ha.example"],
            protocol: 1,
            delegatedFullscreen: true,
            mutedStart: true,
        };
    }
    if (options.apply) host.__ottApplyEmbedConfiguration = options.apply;
    const exported = {};
    vm.runInNewContext(
        bridgeSource,
        {
            console,
            exports: exported,
            require(name) {
                if (name === "../commands/remote-requests")
                    return {
                        executeRemoteRequest(request, done) {
                            dispatched.push(request);
                            if (options.hold) {
                                held.push(() =>
                                    done({ status: "ok", data: {} })
                                );
                                return;
                            }
                            done(
                                options.fail
                                    ? { status: "rejected", data: { error: "x" } }
                                    : { status: "ok", data: { echo: request.action } }
                            );
                        },
                    };
                throw new Error("Unexpected dependency " + name);
            },
            window: host,
        },
        { filename: "embed-bridge" }
    );
    exported.installEmbedBridge(host);
    const deliver = (data, origin = PARENT, source = host.parent) =>
        listeners.forEach((handler) => handler({ data, origin, source }));
    return {
        deliver,
        dispatched,
        host,
        listeners,
        posted,
        release: () => held.splice(0).forEach((fn) => fn()),
        timeouts,
    };
}

function request(bridge, op, params = {}, id = "req-1") {
    bridge.deliver({ channel: "ottplay-embed", v: 1, id, op, params });
    return bridge.posted[bridge.posted.length - 1];
}

// --- not embedded: nothing installs --------------------------------------
{
    const bridge = boot({ bootstrap: null });
    assert.equal(bridge.listeners.length, 0, "No listener without bootstrap");
    assert.equal(bridge.posted.length, 0, "No ready event without bootstrap");
}
{
    for (const bad of [
        { v: 2, instance: "kitchen", ancestors: [PARENT] },
        { v: 1, instance: "Kitchen", ancestors: [PARENT] },
        { v: 1, instance: "kitchen", ancestors: [] },
        { v: 1, instance: "kitchen" },
    ]) {
        const bridge = boot({ bootstrap: bad });
        assert.equal(bridge.listeners.length, 0, JSON.stringify(bad));
    }
}

// --- ready announcement ---------------------------------------------------
{
    const bridge = boot();
    assert.equal(bridge.listeners.length, 1);
    assert.equal(bridge.posted.length, 1);
    const ready = bridge.posted[0];
    assert.equal(ready.origin, PARENT, "Ready targets one exact origin");
    assert.equal(ready.message.event, "ready");
    assert.equal(ready.message.instance, "kitchen");
    // Arrays from the vm realm have a different prototype; compare as JSON.
    assert.equal(
        JSON.stringify(ready.message.capabilities.slice().sort()),
        JSON.stringify(contract.operations.slice().sort()),
        "Advertised capabilities equal the contract"
    );
}

// --- every contract operation is routed ----------------------------------
{
    const bridge = boot();
    const cases = {
        status: [{}, "status"],
        providers: [{}, "providers"],
        provider: [{ query: "1" }, "provider"],
        channels: [{ search: "news" }, "channels"],
        categories: [{}, "categories"],
        playChannel: [{ query: "1" }, "play"],
        key: [{ command: "back" }, "command"],
        setVolume: [{ level: 25 }, "command"],
    };
    for (const [op, [params, action]] of Object.entries(cases)) {
        const reply = request(bridge, op, params);
        assert.equal(reply.origin, PARENT);
        assert.equal(reply.message.ok, true, op);
        assert.equal(
            bridge.dispatched[bridge.dispatched.length - 1].action,
            action,
            op
        );
    }
    // fullscreen is local, not a control-server request.
    const fsReply = request(bridge, "fullscreen");
    assert.equal(fsReply.message.ok, true);
    assert.equal(bridge.dispatched.filter((e) => e === "fs").length, 1);
    const exitReply = request(bridge, "fullscreen", { exit: true });
    assert.equal(exitReply.message.ok, true);
    assert.equal(bridge.dispatched.filter((e) => e === "exit").length, 1);
}

// --- configure: URL only, token stays out of the URL ----------------------
{
    const applied = [];
    const bridge = boot({ apply: (value) => applied.push(value) });
    const ok = request(bridge, "configure", {
        url: "https://control.example:8090",
        token: "a".repeat(32),
    });
    assert.equal(ok.message.ok, true);
    assert.equal(
        JSON.stringify(applied),
        JSON.stringify([
            { url: "https://control.example:8090", token: "a".repeat(32) },
        ])
    );
    for (const bad of [
        {},
        { url: "javascript:alert(1)" },
        { url: "ftp://control.example" },
        { url: "control.example" },
        { url: 42 },
    ]) {
        const reply = request(bridge, "configure", bad);
        assert.equal(reply.message.ok, false, JSON.stringify(bad));
        assert.equal(reply.message.error, "invalid_request");
    }
    assert.equal(applied.length, 1, "Only the valid configuration applied");
}

// --- parameter validation -------------------------------------------------
{
    const bridge = boot();
    for (const [op, params] of [
        ["provider", {}],
        ["playChannel", { query: 7 }],
        ["key", {}],
        ["setVolume", { level: 101 }],
        ["setVolume", { level: "-1" }],
    ]) {
        const reply = request(bridge, op, params);
        assert.equal(reply.message.error, "invalid_request", op);
    }
}

// --- origin and envelope gating ------------------------------------------
{
    const bridge = boot();
    const before = bridge.posted.length;
    for (const [data, origin, source] of [
        [{ channel: "ottplay-embed", v: 1, id: "a", op: "status" }, "https://evil.example", undefined],
        [{ channel: "other", v: 1, id: "a", op: "status" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 2, id: "a", op: "status" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "", op: "status" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "a".repeat(65), op: "status" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "has space", op: "status" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "a", op: "clear" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "a", op: "settings" }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "a", op: "status", params: { pad: "x".repeat(9000) } }, PARENT, undefined],
        [{ channel: "ottplay-embed", v: 1, id: "a", op: "status" }, PARENT, { malicious: true }],
        [null, PARENT, undefined],
        ["ottplay-embed", PARENT, undefined],
    ]) {
        bridge.deliver(data, origin, source === undefined ? bridge.host.parent : source);
    }
    assert.equal(
        bridge.posted.length,
        before,
        "Rejected envelopes produce no reply and no dispatch: " +
            JSON.stringify(bridge.posted.slice(before))
    );
    assert.equal(bridge.dispatched.length, 0);
}

// --- concurrency and timeout ---------------------------------------------
{
    const bridge = boot({ fail: true });
    request(bridge, "configure", { url: "https://control.example" });
    const reply = request(bridge, "status");
    assert.equal(reply.message.ok, false);
    assert.equal(reply.message.error, "unsupported", "Rejections are normalized");
    assert(
        !("data" in reply.message),
        "No raw dispatcher payload leaks to the panel"
    );
}
{
    // A repeated id while the first request is still pending is refused.
    const bridge = boot({ hold: true });
    request(bridge, "status", {}, "dup");
    assert.equal(bridge.dispatched.length, 1);
    const after = bridge.posted.length;
    request(bridge, "status", {}, "dup");
    assert.equal(bridge.dispatched.length, 1, "Pending duplicate not redelivered");
    assert.equal(bridge.posted.length, after, "Pending duplicate not answered");
    // The same id is reusable once the first request settles.
    bridge.release();
    assert.equal(bridge.posted.length, after + 1);
    request(bridge, "status", {}, "dup");
    assert.equal(bridge.dispatched.length, 2, "Settled ids are reusable");
}

{
    // At most `max_outstanding` requests may be pending; the rest get `busy`.
    const bridge = boot({ hold: true });
    for (let i = 0; i < contract.max_outstanding; i++)
        request(bridge, "status", {}, "r" + i);
    assert.equal(bridge.dispatched.length, contract.max_outstanding);
    const overflow = request(bridge, "status", {}, "overflow");
    assert.equal(overflow.message.ok, false);
    assert.equal(overflow.message.error, "busy", "Overflow is refused, not queued");
    assert.equal(bridge.dispatched.length, contract.max_outstanding);
    bridge.release();
    assert.equal(
        bridge.posted.length,
        contract.max_outstanding + 2,
        "Every admitted request answers exactly once"
    );
}
{
    // An unanswered request times out instead of leaking a pending id.
    const bridge = boot({ hold: true });
    request(bridge, "status", {}, "slow");
    assert.equal(bridge.posted.length, 1, "Only the ready event so far");
    bridge.timeouts.forEach((fn) => fn && fn());
    const reply = bridge.posted[bridge.posted.length - 1];
    assert.equal(reply.message.id, "slow");
    assert.equal(reply.message.error, "timeout");
}

console.log(
    `PASS embed bridge: ${contract.operations.length} operations, exact-origin gating, no destructive path`
);
