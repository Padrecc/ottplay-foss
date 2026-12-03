/*
 * An embedded panel cannot autoplay with sound, so the player starts muted and
 * the panel's own volume request is the gesture that unmutes it. That debt must
 * be remembered: the next channel in the same panel has no new gesture, and
 * re-muting it would silently report a working volume control that does nothing.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const file = "src/core/index.ts";
const source = fs.readFileSync(path.join(root, file), "utf8");
const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
const names = [
    "isCoreThenable",
    "setCoreDemoMute",
    "playCoreMedia",
    "settleCoreEmbedAudio",
    "stbSetVolume",
    "stbToggleMute",
];
const nodes = ast.statements.filter(
    (node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)
);
assert.equal(nodes.length, names.length, "Every function must exist");
const code = ts.transpileModule(
    nodes.map((node) => node.getText(ast).replace(/^export\s+/, "")).join("\n"),
    {
        compilerOptions: {
            module: ts.ModuleKind.None,
            target: ts.ScriptTarget.ES5,
        },
    }
).outputText;

/** One panel page: the real functions, a fake element and the module flags. */
function page({ embedded, mutedStart = true } = {}) {
    const plays = [];
    const video = {
        muted: false,
        volume: 1,
        play() {
            plays.push({ muted: this.muted });
            return Promise.resolve();
        },
        paused: true,
    };
    const w = {
        _coreDemoMute: null,
        _coreEmbedAudible: false,
        _coreEmbedMute: false,
        _coreTransientPlayback: false,
        console: { log() {} },
        coreDeviceEffects: {},
        video,
    };
    if (embedded)
        w.OTTEmbedInstance = { v: 1, instance: "kitchen", mutedStart };
    w.window = w;
    vm.createContext(w);
    vm.runInContext(code, w);
    return { plays, video, w };
}

// --- an embedded panel starts muted, then stays audible ------------------
{
    const { plays, video, w } = page({ embedded: true });
    w.playCoreMedia(video);
    assert.equal(video.muted, true, "The first play is muted for autoplay");
    assert.deepEqual(plays, [{ muted: true }], "play() saw the muted element");
    assert.equal(
        w._coreEmbedMute,
        true,
        "The start mute is recorded as a debt"
    );

    w.stbSetVolume(40);
    assert.equal(video.volume, 0.4, "Volume is applied");
    assert.equal(
        video.muted,
        false,
        "The panel's volume request unmutes the frame"
    );
    assert.equal(w._coreEmbedMute, false, "The debt is paid");

    // The next channel in the same panel has no fresh gesture; re-muting here
    // would silence a player whose volume control just reported success.
    video.muted = false;
    w.playCoreMedia(video);
    assert.equal(video.muted, false, "A later channel keeps the panel audible");
    assert.deepEqual(plays[1], { muted: false });

    w.stbSetVolume(0);
    assert.equal(video.volume, 0, "A zero level still reaches the element");
    assert.equal(video.muted, false, "Zero volume is not a mute");
}

// --- volume before playback also counts as the gesture -------------------
{
    const { video, w } = page({ embedded: true });
    w.stbSetVolume(25);
    assert.equal(
        video.muted,
        false,
        "Nothing was muted yet, so nothing to lift"
    );
    w.playCoreMedia(video);
    assert.equal(
        video.muted,
        false,
        "A panel that already chose a level plays audibly"
    );
    assert.equal(w._coreEmbedMute, false);
}

// --- an ordinary player and a panel without the policy are untouched -----
{
    const plain = page({ embedded: false });
    plain.w.playCoreMedia(plain.video);
    assert.equal(plain.video.muted, false, "A normal page never starts muted");
    assert.equal(plain.w._coreEmbedMute, false);
    plain.w.stbSetVolume(70);
    assert.equal(
        plain.video.muted,
        false,
        "A normal page is not unmuted by volume"
    );

    const quiet = page({ embedded: true, mutedStart: false });
    quiet.w.playCoreMedia(quiet.video);
    assert.equal(
        quiet.video.muted,
        false,
        "Without the policy the panel audibly plays"
    );
    assert.equal(quiet.w._coreEmbedMute, false);
}

// --- a deliberate mute is not replayed onto the next channel -------------
{
    const { video, w } = page({ embedded: true });
    w.playCoreMedia(video);
    w.stbToggleMute(); // the panel unmuted: this pays the start debt
    assert.equal(video.muted, false);
    assert.equal(w._coreEmbedMute, false);
    w.stbToggleMute(); // and now mutes on purpose
    assert.equal(video.muted, true, "The viewer's own mute is respected");
    w.playCoreMedia(video);
    assert.equal(
        video.muted,
        true,
        "The start policy does not override a deliberate mute"
    );
    // Volume and mute are separate controls: raising the volume must not
    // silently undo a mute the viewer chose.
    w.stbSetVolume(60);
    assert.equal(video.volume, 0.6);
    assert.equal(
        video.muted,
        true,
        "A volume change leaves a deliberate mute alone"
    );
}

console.log(
    "PASS embed unmute: start-muted panel pays its debt once, later channels stay audible"
);
