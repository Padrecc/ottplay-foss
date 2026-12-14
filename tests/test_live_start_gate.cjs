// Real first-frame gate and live start helpers; only media/timers are fake.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const core = ts.createSourceFile(
    "src/core/index.ts",
    fs.readFileSync(path.join(root, "src/core/index.ts"), "utf8"),
    ts.ScriptTarget.Latest,
    true
);

function coreFunctions(names) {
    const source = names
        .map((name) => {
            const matches = core.statements.filter(
                (node) =>
                    ts.isFunctionDeclaration(node) &&
                    node.name &&
                    node.name.text === name
            );
            assert.equal(matches.length, 1, "actual core function " + name);
            return matches[0].getText(core).replace(/^export /, "");
        })
        .join("\n");
    return ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES5 },
    }).outputText;
}

function fixture() {
    const dom = new JSDOM('<body><video id="video"></video></body>', {
        runScripts: "outside-only",
    });
    const w = dom.window;
    let now = 0;
    let nextTimer = 0;
    const timers = new Map();
    const played = [];
    w.Date.now = () => now;
    w.setTimeout = (fn, delay = 0) => {
        const id = ++nextTimer;
        timers.set(id, { at: now + delay, fn });
        return id;
    };
    w.clearTimeout = (id) => timers.delete(id);
    function advance(ms) {
        const target = now + ms;
        for (;;) {
            let due = null;
            for (const [id, timer] of timers)
                if (timer.at <= target && (!due || timer.at < due[1].at))
                    due = [id, timer];
            if (!due) break;
            timers.delete(due[0]);
            now = due[1].at;
            due[1].fn();
        }
        now = target;
    }
    const video = w.document.getElementById("video");
    let buffered = [];
    Object.defineProperty(video, "buffered", {
        configurable: true,
        get: () => ({
            end: (index) => buffered[index][1],
            length: buffered.length,
            start: (index) => buffered[index][0],
        }),
    });
    Object.assign(w, {
        _corePauseRevision: 0,
        _playSession: 7,
        playCoreMedia: (media) => played.push(media.currentTime),
        video,
    });
    w.eval(
        coreFunctions([
            "cancelCoreStartGate",
            "coreBufferedAhead",
            "playCoreMediaWhenReady",
            "coreLiveSyncCount",
            "coreRecoveryStartPosition",
        ])
    );
    return {
        advance,
        played,
        setBuffered(ahead) {
            buffered = ahead > 0 ? [[100, 100 + ahead]] : [];
        },
        w,
        video,
    };
}

test("the first frame waits for the buffered minimum", () => {
    const f = fixture();
    f.setBuffered(1);
    f.w.playCoreMediaWhenReady(f.video, 7, 2);
    assert.deepEqual(f.played, [], "one second is not enough");
    f.setBuffered(3);
    f.video.dispatchEvent(new f.w.Event("progress"));
    assert.deepEqual(f.played, [0], "plays once the minimum is buffered");
    f.video.dispatchEvent(new f.w.Event("timeupdate"));
    assert.deepEqual(f.played, [0], "a second event must not start it again");
});

test("a decoder that never fills the buffer still starts at the deadline", () => {
    const f = fixture();
    f.w.playCoreMediaWhenReady(f.video, 7, 2);
    f.advance(5999);
    assert.deepEqual(f.played, []);
    f.advance(2);
    assert.deepEqual(f.played, [0], "the deadline owns the start");
    f.advance(60000);
    assert.deepEqual(f.played, [0], "the deadline fires once");
});

test("a pause or seek revision cancels the deferred start", () => {
    const f = fixture();
    f.w.playCoreMediaWhenReady(f.video, 7, 2);
    f.w._corePauseRevision = 1;
    f.setBuffered(5);
    f.video.dispatchEvent(new f.w.Event("progress"));
    assert.deepEqual(f.played, []);
    f.advance(7000);
    assert.deepEqual(f.played, [], "the deadline must not resurrect it");
});

test("a stopped session never starts", () => {
    const f = fixture();
    f.w.playCoreMediaWhenReady(f.video, 6, 2);
    f.setBuffered(5);
    f.video.dispatchEvent(new f.w.Event("progress"));
    f.advance(7000);
    assert.deepEqual(f.played, []);
});

test("forcePlay false keeps the element paused", () => {
    const f = fixture();
    f.w.forcePlay = false;
    f.w.playCoreMediaWhenReady(f.video, 7, 2);
    f.setBuffered(5);
    f.video.dispatchEvent(new f.w.Event("progress"));
    f.advance(7000);
    assert.deepEqual(f.played, []);
});

test("a visible native handoff starts one target duration from the edge", () => {
    const f = fixture();
    assert.equal(f.w.coreLiveSyncCount(0), 2, "silent native keeps headroom");
    assert.equal(f.w.coreLiveSyncCount(1), 1);
    assert.equal(f.w.coreLiveSyncCount(12.5), 1);
});

test("in-place live recovery keeps the shown position", () => {
    const f = fixture();
    assert.equal(f.w.coreRecoveryStartPosition(0), -1);
    assert.equal(f.w.coreRecoveryStartPosition(Number.NaN), -1);
    assert.equal(f.w.coreRecoveryStartPosition(-4), -1);
    assert.equal(f.w.coreRecoveryStartPosition(42.25), 42.25);
});
