const numericKeyState = require("./helpers/numeric-key-state.cjs");
const {
    attachSourceAliases,
    sourceNames,
} = require("./helpers/english-source-fixture.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const acorn = require("acorn");
const { JSDOM } = require("jsdom");
const { localizationRuntime } = require("./helpers/localization-runtime.cjs");

const root = path.resolve(__dirname, "..");
function source(file, names) {
    names = sourceNames(file, names);
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const selected = names
        ? ast.statements
              .filter(
                  (node) =>
                      ts.isFunctionDeclaration(node) &&
                      names.includes(node.name?.text)
              )
              .map((node) => node.getText(ast))
              .join("\n")
        : text;
    return ts
        .transpileModule(selected, {
            compilerOptions: {
                module: ts.ModuleKind.ES2015,
                target: ts.ScriptTarget.ES5,
            },
        })
        .outputText.replace(/^import[^;]*;\n/gm, "")
        .replace(/^export /gm, "");
}
const adapters = {
    shipped: fs.readFileSync(
        path.join(root, "devices/samsung/tizen/device.js"),
        "utf8"
    ),
    typescript: source("src/devices/samsung/tizen/device.ts"),
};
let handlers =
    localizationRuntime() +
    source("src/utils/helpers.ts", ["metadataText"]) +
    source("src/core/index.ts", ["stbEventToKeyCode"]) +
    source("src/key-handler/index.ts", [
        "cancelNativeListInertia",
        "keyHandler",
        "handleMainKey",
        "toggleMainPlayback",
    ]) +
    source("src/index.ts", [
        "selectLang",
        "loadInterfaceLanguage",
        "checkTauriUpdatesAfterLanguage",
    ]) +
    source("src/provider/index.ts", ["firstRun"]);
const useBundle = process.argv.includes("--bundle");
if (useBundle) {
    const bundle = fs.readFileSync(path.join(root, "dist/player.js"), "utf8");
    const ast = acorn.parse(bundle, { ecmaVersion: 5 });
    const selected = new Map();
    function includeDeclaration(name) {
        if (selected.has(name)) return;
        const declarations = ast.body.filter(
            (node) =>
                (node.type === "FunctionDeclaration" &&
                    node.id.name === name) ||
                (node.type === "VariableDeclaration" &&
                    node.declarations.some((item) => item.id.name === name))
        );
        assert.equal(
            declarations.length,
            1,
            "The classic bundle must expose one production " + name + " binding"
        );
        const declaration = declarations[0];
        selected.set(name, bundle.slice(declaration.start, declaration.end));
        // Keep actual linker-generated import readers as well: replacing them
        // with test stubs would conceal broken classic aliases in the handlers.
        function visit(node) {
            if (!node || typeof node !== "object") return;
            if (
                node.type === "Identifier" &&
                /^__ottReadImport\d+$/.test(node.name)
            )
                includeDeclaration(node.name);
            for (const value of Object.values(node)) {
                if (Array.isArray(value)) value.forEach(visit);
                else if (value && typeof value === "object") visit(value);
            }
        }
        visit(declaration.body || declaration);
    }
    for (const name of [
        "cancelNativeListInertia",
        "keyHandler",
        "handleMainKey",
        "toggleMainPlayback",
        "selectLang",
        "loadInterfaceLanguage",
        "checkTauriUpdatesAfterLanguage",
        "metadataText",
        "firstRun",
        "stbEventToKeyCode",
        "legacyPlayerBindings",
        "installEnglishPlayerAliases",
    ])
        includeDeclaration(name);
    handlers =
        localizationRuntime("dist/player.js") +
        Array.from(selected.values()).join("\n");
}

handlers = numericKeyState() + handlers;

// Independent platform contract, from Samsung's Remote Control guide:
// https://developer.samsung.com/smarttv/develop/guides/user-interaction/remote-control.html
const officialCodes = {
    ASPECT: 10140,
    AUDIO: 10195,
    BLUE: 406,
    CH_DOWN: 428,
    CH_LIST: 10073,
    CH_UP: 427,
    DOWN: 40,
    ENTER: 13,
    EPG: 458,
    EXIT: 10182,
    FF: 417,
    GREEN: 404,
    INFO: 457,
    LEFT: 37,
    MUTE: 449,
    NEXT: 10233,
    PAUSE: 19,
    PLAY: 415,
    PLAYPAUSE: 10252,
    PRECH: 10190,
    PREV: 10232,
    REC: 416,
    RED: 403,
    RETURN: 10009,
    RIGHT: 39,
    RW: 412,
    SETUP: 18,
    STOP: 413,
    TOOLS: 10135,
    UP: 38,
    VOL_DOWN: 448,
    VOL_UP: 447,
    YELLOW: 405,
};

function fixture(code, nativeMode = "working", options = {}) {
    const calls = [];
    const registered = [];
    const unregistered = [];
    const dom = new JSDOM("<!doctype html><html><body></body></html>");
    const document = dom.window.document;
    const elements = { body: document.body, html: document.documentElement };
    const storage = { ottplaylang: "_eng", ...options.storage };
    const video = document.createElement("video");
    video.id = "video";
    video.volume = options.videoVolume ?? 1;
    document.body.appendChild(video);
    elements.video = video;
    function element(id) {
        if (!elements[id]) {
            const node = document.createElement("div");
            node.id = id;
            document.body.appendChild(node);
            elements[id] = node;
        }
        return elements[id];
    }
    const chain = { hide() {}, is: () => false };
    const baseInit = () => {
        calls.push("baseInit");
        return false;
    };
    // The player's HTML5 volume functions, which the adapter wraps.
    const baseGetVolume = () => {
        calls.push("baseGetVolume");
        return 42;
    };
    const baseSetVolume = (value) => calls.push(["baseSetVolume", value]);
    const baseToggleMute = () => calls.push("baseToggleMute");
    const w = {
        _: (text) => text,
        $: () => chain,
        baseStbGetVolume: baseGetVolume,
        baseStbInit: baseInit,
        baseStbSetVolume: baseSetVolume,
        baseStbToggleMute: baseToggleMute,
        btnDiv: () => "",
        console: { log() {} },
        document,
        edit_dealer() {},
        edit_dealer_remote() {},
        focus() {},
        isEditMode: false,
        isListVisible: false,
        isPlayDistribution: () => false,
        isSelectBox: false,
        listCaptionElement: element("listCaption"),
        listDetail: element("listDetail"),
        listElement: element("list_window"),
        listPodval: element("listPodval"),
        loadProv(provider) {
            calls.push(["loadProv", provider]);
            if (!provider) w.firstRun();
        },
        loadSettings() {},
        nativeListInertia: null,
        nofun() {},
        optionsList: () => calls.push("settings"),
        playType: 0,
        popupList: () => calls.push("menu"),
        screen: {},
        selectProvaider() {},
        settings: { volumeStep: 5 },
        showPage() {
            w.isListVisible = true;
        },
        stbGetItem: (key) => storage[key],
        stbGetVolume: baseGetVolume,
        stbInit: baseInit,
        stbSetItem: (key, value) => {
            storage[key] = value;
        },
        stbSetVolume: baseSetVolume,
        stbToggleMute: baseToggleMute,
        translate: (text) => text,
        version: "test",
    };
    if (nativeMode !== "absent") {
        const input = {
            registerKey(name) {
                assert.equal(this, input, "Registration retains API receiver");
                registered.push(name);
                if (
                    nativeMode === "denied" ||
                    (nativeMode === "one-unsupported" && name === "0")
                )
                    throw new Error("TV input key unavailable");
            },
            unregisterKey(name) {
                unregistered.push(name);
            },
            ...(options.supportedKeys && {
                getSupportedKeys: () => options.supportedKeys,
            }),
        };
        w.tizen = { tvinputdevice: input };
        if (options.audio) {
            if (options.audioApi === "webapis")
                w.webapis = { audiocontrol: options.audio };
            else w.tizen.tvaudiocontrol = options.audio;
        }
        if (nativeMode === "throwing-getter")
            Object.defineProperty(w.tizen, "tvinputdevice", {
                get() {
                    throw new Error("Native input API unavailable");
                },
            });
    }
    w.window = w;
    vm.createContext(w);
    require("./helpers/screen-runtime.cjs")(w);
    vm.runInContext(handlers, w);
    // This remote-key fixture begins after a successful English bootstrap.
    // A stored language alone no longer represents a loaded dictionary.
    vm.runInContext(
        fs.readFileSync(path.join(root, "locales/english.js"), "utf8"),
        w
    );
    w.applyLanguageMetadata("_eng");
    if (useBundle) {
        // Extracted production handlers depend on the production bootstrap's
        // live alias map. Load it from this artifact, never from source fixtures.
        w.installEnglishPlayerAliases(w);
    } else attachSourceAliases(w);
    vm.runInContext(code, w);
    if (!process.argv.includes("--bundle")) attachSourceAliases(w);
    function key(keyCode) {
        w.keyHandler({
            keyCode,
            preventDefault() {},
            stopPropagation() {},
        });
    }
    return {
        calls,
        close: () => dom.window.close(),
        elements,
        key,
        registered,
        storage,
        unregistered,
        video,
        w,
    };
}

// Samsung's tizen.tvaudiocontrol, with controllable failures.
function audioMock(state) {
    const audio = {
        calls: [],
        getVolume() {
            if (state.failGet) throw new Error("getVolume failed");
            return state.volume;
        },
        setVolume(value) {
            audio.calls.push(["setVolume", value]);
            if (state.failSet) throw new Error("setVolume failed");
            state.volume = value;
        },
        setMute(value) {
            audio.calls.push(["setMute", value]);
            state.muted = value;
        },
    };
    audio[state.muteGetter || "getMute"] = () => state.muted;
    return audio;
}

for (const [name, code] of Object.entries(adapters)) {
    acorn.parse(code, { ecmaVersion: 5 });
    const f = fixture(code);
    assert.equal(f.calls.length, 0, name + " waits for initialization");
    assert.equal(f.registered.length, 0);
    f.w.stbInit();
    assert.deepEqual(f.calls, ["baseInit"]);
    for (const [key, expected] of Object.entries(officialCodes))
        assert.equal(f.w.keys[key], expected, name + " " + key);
    for (let digit = 0; digit < 10; digit++) {
        assert.equal(f.w.keys["N" + digit], 48 + digit);
        assert(f.registered.includes(String(digit)));
    }
    assert.equal(new Set(f.registered).size, f.registered.length);
    for (const key of ["ArrowLeft", "ArrowRight", "Enter", "Back"])
        assert(!f.registered.includes(key), "Basic keys are automatic");
    for (const key of [
        "ColorF0Red",
        "ColorF1Green",
        "ColorF2Yellow",
        "ColorF3Blue",
        "ChannelUp",
        "ChannelDown",
        "ChannelList",
        "PreviousChannel",
        "MediaPlayPause",
        "MediaPlay",
        "MediaPause",
        "MediaStop",
        "MediaRewind",
        "MediaFastForward",
        "MediaTrackPrevious",
        "MediaTrackNext",
        "VolumeUp",
        "VolumeDown",
        "VolumeMute",
        "Info",
        "Guide",
        "Menu",
        "Tools",
    ])
        assert(f.registered.includes(key), name + " registers " + key);
    for (const key of ["TTXMIX", "Caption"])
        assert(
            !f.registered.includes(key),
            name + " leaves " + key + " to the TV by default"
        );

    // Reproduce the simulator failure using real language/first-run handlers,
    // sending the TV's documented numeric OK rather than reading keys.ENTER.
    f.w.selectLang();
    assert.equal(f.elements.listCaption.innerHTML, "Choose language");
    f.key(13);
    assert.equal(f.elements.listCaption.innerHTML, "First-run setup");
    f.key(13);
    assert.equal(f.storage.ottplayprov, "demo", "OK activates the menu item");
    assert.deepEqual(f.calls.at(-1), ["loadProv", "demo"]);
    f.key(10009);
    assert.equal(f.elements.listCaption.innerHTML, "Choose language");

    f.w.isListVisible = false;
    f.key(18);
    assert.equal(f.calls.at(-1), "settings", "Menu key reaches setup");
    f.w.isListVisible = false;
    f.key(10135);
    assert.equal(f.calls.at(-1), "menu", "Tools opens the main menu");

    // Smart Remote long presses are ignored in normal number-key mode.
    f.storage.sNoNumbersKeys = "0";
    const beforeLongPress = f.calls.length;
    f.key(10200);
    f.key(10221);
    assert.equal(f.calls.length, beforeLongPress);
    // With "Remote (no number buttons)", long-press 123 sends TOOLS and
    // long-press Mute opens the audio track selection.
    f.storage.sNoNumbersKeys = "1";
    assert.equal(f.w.stbEventToKeyCode({ keyCode: 10200 }), 10135);
    assert.equal(f.w.stbEventToKeyCode({ key: "XF86TTXMIX" }), 10135);
    assert.equal(f.w.stbEventToKeyCode({ keyCode: 10221 }), 10195);
    assert.equal(f.w.stbEventToKeyCode({ key: "XF86Caption" }), 10195);
    f.key(10200);
    assert.equal(f.calls.at(-1), "menu", "long press 123 sends TOOLS");
    const previousAudio = f.w.stbToggleAudioTrack;
    f.w.stbToggleAudioTrack = () => f.calls.push("audio");
    f.key(10221);
    assert.equal(
        f.calls.at(-1),
        "audio",
        "long press Mute opens audio track selection"
    );
    f.w.stbToggleAudioTrack = previousAudio;
    f.storage.sNoNumbersKeys = "0";

    f.w.liveStop = () => f.calls.push("live-toggle");
    assert.equal(
        f.w.pauseLivePlayback,
        f.w.liveStop,
        "A late device replacement is visible through the production alias"
    );
    f.key(10252);
    assert.equal(f.calls.at(-1), "live-toggle");
    let playing = true;
    f.w.playType = -1e11;
    f.w.showShift = (text) => f.calls.push(["transport", text]);
    f.w.stbIsPlaying = () => playing;
    f.w.stbPause = () => {
        playing = false;
    };
    f.w.stbContinue = () => {
        playing = true;
    };
    f.key(10252);
    assert.equal(playing, false, "Smart Remote pauses VOD");
    assert.deepEqual(f.calls.at(-1), ["transport", "Pause"]);
    f.key(10252);
    assert.equal(playing, true, "Smart Remote resumes VOD");
    assert.deepEqual(f.calls.at(-1), ["transport", "Play"]);
    f.w.isListVisible = true;
    f.w.listKeyHandlerFn = (key) => {
        f.calls.push(["list-key", key]);
        return true;
    };
    f.key(10252);
    assert.deepEqual(f.calls.at(-1), ["list-key", 415]);
    f.storage.sNoNumbersKeys = "1";
    f.key(10200);
    assert.deepEqual(
        f.calls.at(-1),
        ["list-key", 10135],
        "long press 123 reaches channel lists as TOOLS"
    );
    f.key(10221);
    assert.deepEqual(
        f.calls.at(-1),
        ["list-key", 10195],
        "long press Mute reaches lists as AUDIO"
    );
    f.storage.sNoNumbersKeys = "0";

    for (const mode of [
        "absent",
        "one-unsupported",
        "denied",
        "throwing-getter",
    ]) {
        const broken = fixture(code, mode);
        assert.doesNotThrow(() => broken.w.stbInit(), name + " " + mode);
        assert.deepEqual(broken.calls, ["baseInit"]);
        if (mode === "one-unsupported" || mode === "denied")
            assert.deepEqual(broken.registered, f.registered);
        else assert.deepEqual(broken.registered, []);
        broken.w.selectLang();
        broken.key(13);
        assert.equal(broken.elements.listCaption.innerHTML, "First-run setup");
        broken.close();
    }
    // The long-press keys are registered at startup only while the setting is
    // on, and the setting registers or releases them without a restart.
    const longPress = fixture(code, "working", {
        storage: { sNoNumbersKeys: "1" },
    });
    longPress.w.stbInit();
    for (const key of ["TTXMIX", "Caption"])
        assert(longPress.registered.includes(key), name + " registers " + key);
    assert.deepEqual(longPress.unregistered, []);
    longPress.registered.length = 0;
    longPress.w.stbSetItem("sNoNumbersKeys", "0");
    longPress.w.applyNoNumbersKeys();
    assert.deepEqual(longPress.unregistered, ["TTXMIX", "Teletext", "Caption"]);
    assert.deepEqual(longPress.registered, []);
    longPress.w.stbSetItem("sNoNumbersKeys", "1");
    longPress.w.applyNoNumbersKeys();
    assert.deepEqual(longPress.registered, ["TTXMIX", "Teletext", "Caption"]);
    longPress.close();
    // Named-only browser media events use the configured Tizen key codes.
    const media = fixture(code, "working");
    assert.equal(
        media.w.stbEventToKeyCode({ key: "MediaPlay", keyCode: 0 }),
        415
    );
    assert.equal(
        media.w.stbEventToKeyCode({ key: "MediaPause", keyCode: 0 }),
        19
    );
    assert.equal(
        media.w.stbEventToKeyCode({ key: "MediaPlayPause", keyCode: 0 }),
        10252
    );
    assert.equal(media.w.stbEventToKeyCode({ key: "p", keyCode: 80 }), 80);
    media.close();
    // The registerable name of each long-press code comes from the TV, because
    // firmware names it differently; the fixed names are only a fallback.
    const named = fixture(code, "working", {
        storage: { sNoNumbersKeys: "1" },
        supportedKeys: [
            { code: 10200, name: "TeletextFirmware" },
            { code: 10221, name: "Caption" },
            { code: 10009, name: "Back" },
        ],
    });
    named.w.stbInit();
    assert(named.registered.includes("TeletextFirmware"), name + " TV name");
    assert(!named.registered.includes("TTXMIX"), name + " no fixed name");
    assert(named.registered.includes("Caption"), name + " Caption");
    assert(!named.registered.includes("Back"), name + " unrelated key");
    // Disabling still releases the firmware alias if lookup later fails.
    named.w.stbSetItem("sNoNumbersKeys", "0");
    named.w.tizen.tvinputdevice.getSupportedKeys = () => {
        throw new Error("Supported keys unavailable");
    };
    named.w.applyNoNumbersKeys();
    assert.deepEqual(named.unregistered, ["TeletextFirmware", "Caption"]);
    named.close();
    // Applying the setting without the TV input API must not throw.
    const noInput = fixture(code, "absent");
    assert.doesNotThrow(() => noInput.w.applyNoNumbersKeys());
    noInput.close();

    // Without audiocontrol the adapter keeps the player's HTML5 behavior.
    assert.equal(f.w.stbNativeVolumeActive(), false, name + " no native API");
    assert.equal(f.w.stbTvVolumeAvailable(), false, "Setting is hidden");
    assert.equal(f.w.stbTvMuted(), null);
    assert.equal(f.w.stbGetVolume(), 42);
    f.w.stbSetVolume(30);
    f.w.stbToggleMute();
    assert.deepEqual(f.calls.slice(-3), [
        "baseGetVolume",
        ["baseSetVolume", 30],
        "baseToggleMute",
    ]);
    f.close();

    // Default (setting absent): the TV owns the volume.
    const state = { volume: 37, muted: false };
    const audio = audioMock(state);
    const tv = fixture(code, "working", { audio, videoVolume: 0.4 });
    tv.w.stbInit();
    assert.equal(tv.video.volume, 1, name + " pins <video> to 100%");
    for (const key of ["VolumeUp", "VolumeDown", "VolumeMute"])
        assert(
            !tv.registered.includes(key),
            name + " leaves " + key + " to TV"
        );
    assert(tv.registered.includes("ChannelUp"), "Other keys stay registered");
    assert.equal(tv.w.stbNativeVolumeActive(), true);
    assert.equal(tv.w.stbTvVolumeAvailable(), true);
    assert.equal(tv.w.stbGetVolume(), 37, "Startup reads the actual TV level");
    tv.w.stbSetVolume(65);
    assert.equal(state.volume, 65);
    tv.w.stbSetVolume(150);
    assert.equal(state.volume, 100, "Upper limit is 100");
    tv.w.stbSetVolume(-8);
    assert.equal(state.volume, 0, "Lower limit is 0");
    tv.w.stbSetVolume(12.6);
    assert.equal(state.volume, 13, "Fractions are rounded");
    const before = audio.calls.length;
    for (const bad of [NaN, undefined, null, "loud", true])
        tv.w.stbSetVolume(bad);
    assert.equal(audio.calls.length, before, "Invalid values are ignored");
    assert.equal(tv.video.volume, 1, "<video> volume never changes");
    assert(
        !tv.calls.some(
            (call) => String(call).startsWith("base") && call !== "baseInit"
        ),
        "HTML5 volume functions are not used"
    );
    state.volume = 180;
    assert.equal(tv.w.stbGetVolume(), 100, "TV level is normalized");
    state.volume = "55";
    assert.equal(tv.w.stbGetVolume(), 55);
    state.volume = 20;
    assert.equal(tv.w.stbTvMuted(), false);
    tv.w.stbToggleMute();
    assert.equal(state.muted, true, "Mute uses the TV");
    assert.equal(tv.w.stbTvMuted(), true);
    assert.equal(state.volume, 20, "Mute keeps the TV level");
    tv.w.stbSetVolume(25);
    assert.equal(state.muted, false, "Raising the volume unmutes the TV");
    tv.w.stbToggleMute();
    tv.w.stbSetVolume(0);
    assert.equal(state.muted, true, "Zero level does not unmute");
    tv.w.stbToggleMute();
    assert.equal(state.muted, false);
    assert.equal(tv.video.muted, false, "<video> is not muted by the app");
    tv.close();

    // isMute is accepted as the mute getter name.
    const alt = { volume: 10, muted: true, muteGetter: "isMute" };
    const altTv = fixture(code, "working", { audio: audioMock(alt) });
    assert.equal(altTv.w.stbTvMuted(), true);
    altTv.w.stbToggleMute();
    assert.equal(alt.muted, false);
    altTv.close();

    // Disabled by the user: the player's volume and key registration return.
    const offState = { volume: 37, muted: false };
    const offAudio = audioMock(offState);
    const off = fixture(code, "working", {
        audio: offAudio,
        storage: { sTvVolumeControl: "0" },
    });
    off.w.stbInit();
    for (const key of ["VolumeUp", "VolumeDown", "VolumeMute"])
        assert(off.registered.includes(key), name + " registers " + key);
    assert.equal(off.w.stbNativeVolumeActive(), false);
    assert.equal(off.w.stbTvVolumeAvailable(), true, "Setting stays visible");
    assert.equal(off.w.stbTvMuted(), null);
    assert.equal(off.w.stbGetVolume(), 42);
    off.w.stbSetVolume(70);
    off.w.stbToggleMute();
    assert.deepEqual(off.calls.slice(-3), [
        "baseGetVolume",
        ["baseSetVolume", 70],
        "baseToggleMute",
    ]);
    assert.deepEqual(offAudio.calls, [], "TV is untouched when disabled");
    assert.equal(offState.volume, 37);

    // Toggling the setting hands the keys to Samsung and takes them back.
    off.w.stbSetItem("sTvVolumeControl", "1");
    off.w.applyTvVolumeControl();
    assert.deepEqual(off.unregistered, [
        "VolumeUp",
        "VolumeDown",
        "VolumeMute",
    ]);
    assert.equal(off.w.stbNativeVolumeActive(), true);
    off.registered.length = 0;
    off.w.stbSetItem("sTvVolumeControl", "0");
    off.w.applyTvVolumeControl();
    assert.deepEqual(off.registered, ["VolumeUp", "VolumeDown", "VolumeMute"]);
    off.close();

    // API failures fall back to the <video> behavior without throwing.
    for (const [label, failure] of [
        ["getVolume throws", { volume: 5, failGet: true }],
        ["getVolume is invalid", { volume: "n/a" }],
        ["getVolume is null", { volume: null }],
    ]) {
        const broken = fixture(code, "working", {
            audio: audioMock(failure),
        });
        assert.doesNotThrow(() => broken.w.stbInit(), name + " " + label);
        assert.equal(broken.w.stbNativeVolumeActive(), false, label);
        assert.equal(broken.w.stbTvVolumeAvailable(), false, label);
        assert(broken.registered.includes("VolumeUp"), label);
        assert.equal(broken.w.stbGetVolume(), 42, label);
        broken.w.stbSetVolume(50);
        assert.deepEqual(broken.calls.at(-1), ["baseSetVolume", 50], label);
        broken.close();
    }
    const failSet = { volume: 5, failSet: true };
    const setBroken = fixture(code, "working", { audio: audioMock(failSet) });
    assert.doesNotThrow(() => setBroken.w.stbSetVolume(50));
    assert.deepEqual(setBroken.calls.at(-1), ["baseSetVolume", 50]);
    assert.equal(setBroken.w.stbGetVolume(), 5, "Reads still use the TV");
    setBroken.close();
    const noWebapis = fixture(code, "working", { audio: { getVolume() {} } });
    assert.equal(noWebapis.w.stbNativeVolumeActive(), false, "No setVolume");
    noWebapis.close();
    // Firmware exposing webapis.audiocontrol instead of tizen.tvaudiocontrol.
    const viaWebapis = fixture(code, "working", {
        audio: audioMock({ volume: 12 }),
        audioApi: "webapis",
    });
    assert.equal(
        viaWebapis.w.stbNativeVolumeActive(),
        true,
        "webapis fallback"
    );
    assert.equal(viaWebapis.w.stbGetVolume(), 12);
    viaWebapis.close();
}

// The player draws its volume overlay unless the TV owns the volume.
function volumeUi(native) {
    const events = [];
    const chain = {
        css: (...args) => {
            events.push(["css", ...args]);
            return chain;
        },
        hide: () => {
            events.push("hide");
            return chain;
        },
        show: () => {
            events.push("show");
            return chain;
        },
    };
    const w = {
        $: () => chain,
        clearTimeout() {},
        setTimeout: () => 1,
        stbGetVolume: () => 50,
        stbSetVolume: (value) => events.push(["set", value]),
        volumeTimeout: null,
    };
    if (native !== undefined) w.stbNativeVolumeActive = () => native;
    w.window = w;
    vm.createContext(w);
    vm.runInContext(
        source("src/ui/index.ts", [
            "changeVolume",
            "_showVolume",
            "nativeVolumeActive",
        ]),
        w
    );
    return { events, w };
}
if (!useBundle) {
    for (const native of [undefined, false]) {
        const ui = volumeUi(native);
        ui.w.changeVolume(5);
        assert.deepEqual(ui.events[0], ["set", 55]);
        assert(ui.events.includes("show"), "Overlay is shown for HTML5 volume");
        assert.deepEqual(ui.events[1], ["css", "height", "55%"]);
    }
    const nativeUi = volumeUi(true);
    nativeUi.w.changeVolume(5);
    nativeUi.w.changeVolume(80);
    nativeUi.w.changeVolume(-80);
    assert.deepEqual(
        nativeUi.events,
        [
            ["set", 55],
            ["set", 100],
            ["set", 0],
        ],
        "Native mode sets clamped levels without drawing any overlay"
    );
}
console.log(
    "Samsung Tizen remote keys, real UI handlers and registration failures passed (" +
        (useBundle ? "dist/player.js" : "source") +
        ")"
);
