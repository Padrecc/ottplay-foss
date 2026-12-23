"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const privateRuntime = require("./helpers/private-runtime.cjs");
const root = path.resolve(__dirname, "..");
const clone = (value) =>
    value === null || value === undefined
        ? value
        : JSON.parse(JSON.stringify(value));

const pending = [];
function test(name, run) {
    const result = run();
    if (result && typeof result.then === "function") {
        pending.push(
            result.then(() => console.log("PASS M3U metadata: " + name))
        );
        return result;
    }
    console.log("PASS M3U metadata: " + name);
}

function metadataRuntime() {
    const host = { window: null };
    host.window = host;
    vm.createContext(host);
    privateRuntime(host, "src/provider/m3u-metadata.ts");
    assert.equal(typeof host.__ottM3uMetadata.scan, "function");
    return host.__ottM3uMetadata;
}

const MODERN =
    '{"org.w3.clearkey":{"license":{"keyids":{"e4cce7421f2843fe94915343372ba185":"a55effc1eb5ccf1af1c4f09abbb1cd39"}}}}';
const LEGACY =
    "org.w3.clearkey|00112233445566778899aabbccddeeff:FFEEDDCCBBAA99887766554433221100";
const UA = "IBT-SIC/1.0";

test("modern JSON and legacy ClearKey entries preserve headers and per-URL order", () => {
    const api = metadataRuntime();
    const text = [
        "#EXTM3U",
        '#EXTVLCOPT:http-user-agent="' + UA + '"',
        "#EXTVLCOPT:http-origin=https://opto.sic.pt/",
        "#EXTVLCOPT:http-referrer='https://opto.sic.pt/'",
        "#EXTVLCOPT:http-unknown=ignored",
        "#KODIPROP:inputstream.adaptive.drm=" + MODERN,
        "#EXTINF:-1,One",
        "https://cdn.test/shared/index.m3u8",
        "#KODIPROP:inputstream.adaptive.drm_legacy=" + LEGACY,
        "#EXTINF:-1,Two",
        "https://cdn.test/shared/index.m3u8",
        "#EXTINF:-1,Three",
        "https://cdn.test/plain/index.m3u8",
    ].join("\r\n");
    const index = api.scan(text);
    const seen = Object.create(null);
    const first = clone(
        api.take(index, seen, "https://cdn.test/shared/index.m3u8")
    );
    const second = clone(
        api.take(index, seen, "https://cdn.test/shared/index.m3u8")
    );
    const plain = api.take(index, seen, "https://cdn.test/plain/index.m3u8");
    assert.deepEqual(first, {
        headers: {
            "User-Agent": UA,
            Origin: "https://opto.sic.pt/",
            Referer: "https://opto.sic.pt/",
        },
        clearKey: {
            keys: {
                e4cce7421f2843fe94915343372ba185:
                    "a55effc1eb5ccf1af1c4f09abbb1cd39",
            },
        },
    });
    assert.deepEqual(second, {
        clearKey: {
            keys: {
                "00112233445566778899aabbccddeeff":
                    "ffeeddccbbaa99887766554433221100",
            },
        },
    });
    assert.equal(plain, null);
    assert.equal(
        api.take(index, seen, "https://cdn.test/shared/index.m3u8"),
        null
    );
});

test("entry-aligned scan ignores dropped orphan and extra URL lines", () => {
    const api = metadataRuntime();
    const shared = "https://cdn.test/shared.m3u8";
    const text = [
        "#EXTM3U",
        shared,
        "#EXTVLCOPT:http-user-agent=Agent",
        "#EXTINF:-1,One",
        shared,
        "#KODIPROP:inputstream.adaptive.drm_legacy=" + LEGACY,
        "#EXTINF:-1,Two",
        shared,
    ].join("\n");
    for (const format of ["media", "generic", "m3u"]) {
        const index = api.scan(text, format);
        const seen = Object.create(null);
        assert.deepEqual(
            clone(api.take(index, seen, shared)),
            { headers: { "User-Agent": "Agent" } },
            format
        );
        assert.deepEqual(
            clone(api.take(index, seen, shared)),
            {
                clearKey: {
                    keys: {
                        "00112233445566778899aabbccddeeff":
                            "ffeeddccbbaa99887766554433221100",
                    },
                },
            },
            format
        );
    }
    const messy = [
        "#EXTINF:-1,One",
        "https://cdn.test/one.m3u8",
        "#EXTVLCOPT:http-user-agent=Trailing",
        "https://cdn.test/extra.m3u8",
        "#EXTINF -1,Malformed",
        "#EXTVLCOPT:http-user-agent=Next",
        "#EXTINF:-1,Two",
        "https://cdn.test/two.m3u8",
    ].join("\r\n");
    for (const format of ["media", "generic", "m3u"]) {
        const index = api.scan(messy, format);
        const seen = Object.create(null);
        assert.equal(api.take(index, seen, "https://cdn.test/one.m3u8"), null);
        assert.equal(
            api.take(index, seen, "https://cdn.test/extra.m3u8"),
            null
        );
        assert.deepEqual(
            clone(api.take(index, seen, "https://cdn.test/two.m3u8")),
            { headers: { "User-Agent": "Next" } },
            format
        );
    }
});

test("license URLs, multiple keys and metadata without directives are bounded", () => {
    const api = metadataRuntime();
    const text = [
        "#KODIPROP:inputstream.adaptive.drm=" +
            JSON.stringify({
                "org.w3.clearkey": {
                    license: {
                        keyids: {
                            E4CCE7421F2843FE94915343372BA185:
                                "a55effc1eb5ccf1af1c4f09abbb1cd39",
                            "00112233445566778899aabbccddeeff":
                                "ffeeddccbbaa99887766554433221100",
                        },
                        license_url: "https://license.test/clearkey",
                    },
                },
            }),
        "https://cdn.test/drm/index.mpd",
        "#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|https://license.test/legacy",
        "https://cdn.test/legacy/index.mpd",
        "#EXTINF:-1,Plain",
        "https://cdn.test/plain/index.m3u8",
    ].join("\n");
    const index = api.scan(text);
    const seen = Object.create(null);
    assert.deepEqual(
        clone(api.take(index, seen, "https://cdn.test/drm/index.mpd")),
        {
            clearKey: {
                keys: {
                    e4cce7421f2843fe94915343372ba185:
                        "a55effc1eb5ccf1af1c4f09abbb1cd39",
                    "00112233445566778899aabbccddeeff":
                        "ffeeddccbbaa99887766554433221100",
                },
                licenseUrl: "https://license.test/clearkey",
            },
        }
    );
    assert.deepEqual(
        clone(api.take(index, seen, "https://cdn.test/legacy/index.mpd")),
        { clearKey: { licenseUrl: "https://license.test/legacy" } }
    );
    assert.equal(
        api.take(index, seen, "https://cdn.test/plain/index.m3u8"),
        null
    );
});

test("malformed, unsafe and oversized directives are ignored without evaluation", () => {
    const api = metadataRuntime();
    const hostile = [
        "#KODIPROP:inputstream.adaptive.drm=" +
            '{"org.w3.clearkey":{"license":{"keyids":{"zzzz":"' +
            "a".repeat(32) +
            '"}}}}',
        "#KODIPROP:inputstream.adaptive.drm=" +
            '{"org.w3.clearkey":{"license":{"keyids":{"' +
            "a".repeat(32) +
            '":"' +
            "b".repeat(31) +
            '"}}}}',
        "#KODIPROP:inputstream.adaptive.drm=" +
            '{"org.w3.clearkey":{"license":{"server_url":"javascript:alert(1)"}}}',
        "#KODIPROP:inputstream.adaptive.drm=" +
            '{"org.w3.clearkey":{"license":{"server_url":"file:///etc/passwd"}}}',
        "#KODIPROP:inputstream.adaptive.drm=" +
            '{"org.w3.clearkey":{"license":{"server_url":"https://license.test/ok\\nUser-Agent: bad"}}}',
        "#KODIPROP:inputstream.adaptive.drm=" +
            JSON.stringify({
                "org.w3.clearkey": {
                    license: {
                        keyids: Object.fromEntries(
                            Array.from({ length: 65 }, (_, i) => [
                                i.toString(16).padStart(32, "0"),
                                "b".repeat(32),
                            ])
                        ),
                    },
                },
            }),
        "#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|" +
            "a".repeat(32) +
            ":" +
            "b".repeat(31),
        "#KODIPROP:inputstream.adaptive.drm_legacy=com.widevine.alpha|" +
            "a".repeat(32) +
            ":" +
            "b".repeat(32),
        "#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|ftp://license.test/key",
        "#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|" +
            "a".repeat(32) +
            ":" +
            "b".repeat(32) +
            ",bad",
        "#EXTVLCOPT:http-origin=not-a-url",
        "#EXTVLCOPT:http-referrer=https://ref.test/\rInjected: yes",
        "#EXTVLCOPT:http-user-agent=" + "u".repeat(3000),
        "#EXTVLCOPT:http-user-agent=ok\r\nInjected: yes",
        "#KODIPROP:inputstream.adaptive.drm=" + '{"x":'.repeat(7000),
    ];
    for (let i = 0; i < hostile.length; i++) {
        const url = "https://cdn.test/bad/" + i + ".m3u8";
        const index = api.scan(hostile[i] + "\n#EXTINF:-1,Bad\n" + url + "\n");
        const seen = Object.create(null);
        assert.equal(api.take(index, seen, url), null, hostile[i].slice(0, 80));
    }
    const evaluatedText = [
        "#KODIPROP:inputstream.adaptive.drm=" +
            '{"org.w3.clearkey":{"license":{"keyids":' +
            '{"' +
            "a".repeat(32) +
            '":"' +
            "b".repeat(32) +
            '"},' +
            '"server_url":(globalThis.__m3uEval=1,"https://license.test/x")}}}',
        "https://cdn.test/eval/index.m3u8",
    ].join("\n");
    const parsed = api.scan(evaluatedText);
    assert.equal(globalThis.__m3uEval, undefined);
    assert.equal(
        api.take(
            parsed,
            Object.create(null),
            "https://cdn.test/eval/index.m3u8"
        ),
        null
    );
    const overLine =
        "#EXTVLCOPT:http-user-agent=" +
        "x".repeat(1048577) +
        "\nhttps://cdn.test/line.m3u8\n";
    assert.equal(
        api.take(
            api.scan(overLine),
            Object.create(null),
            "https://cdn.test/line.m3u8"
        ),
        null
    );
    const overLines =
        "#EXTM3U\n".repeat(250000) + "https://cdn.test/lines.m3u8\n";
    if (overLines.length < 33554432)
        assert.equal(
            api.take(
                api.scan(overLines),
                Object.create(null),
                "https://cdn.test/lines.m3u8"
            ),
            null
        );
});

test("attach, register and resolve sanitize copies and reject invalid metadata", () => {
    const api = metadataRuntime();
    const row = {};
    api.attach(row, {
        headers: {
            "http-user-agent": UA,
            "X-Playback-Token": "fixture-token",
            referer: "https://ref.test/",
        },
        clearKey: {
            keys: {
                E4CCE7421F2843FE94915343372BA185:
                    "A55EFFC1EB5CCF1AF1C4F09ABBB1CD39",
            },
        },
    });
    assert.deepEqual(clone(row), {
        __ottRequestHeaders: {
            "User-Agent": UA,
            Referer: "https://ref.test/",
            "x-playback-token": "fixture-token",
        },
        __ottDrm: {
            clearKey: {
                keys: {
                    e4cce7421f2843fe94915343372ba185:
                        "a55effc1eb5ccf1af1c4f09abbb1cd39",
                },
            },
        },
    });
    api.register("https://cdn.test/reg.m3u8", row);
    row.__ottRequestHeaders["User-Agent"] = "mutated";
    const resolved = clone(api.resolve("https://cdn.test/reg.m3u8"));
    assert.equal(resolved.headers["User-Agent"], UA);
    resolved.headers["User-Agent"] = "mutated-again";
    assert.equal(
        api.resolve("https://cdn.test/reg.m3u8").headers["User-Agent"],
        UA
    );
    const invalid = {};
    api.attach(invalid, {
        headers: { origin: "javascript:alert(1)" },
        clearKey: {
            keys: {
                ["a".repeat(32)]: "not-hex",
            },
            licenseUrl: "data:text/plain,evil",
        },
    });
    assert.deepEqual(clone(invalid), {});
    api.register("https://cdn.test/invalid.m3u8", invalid);
    assert.equal(api.resolve("https://cdn.test/invalid.m3u8"), null);
    api.register("https://cdn.test/reg.m3u8", null);
    assert.equal(api.resolve("https://cdn.test/reg.m3u8"), null);
    api.register("https://cdn.test/reg.m3u8", {
        headers: { "User-Agent": UA },
    });
    assert.equal(
        api.resolve("https://cdn.test/reg.m3u8").headers["User-Agent"],
        UA
    );
    for (let i = 0; i <= 4096; i++)
        api.register("https://cdn.test/r/" + i, {
            headers: { "User-Agent": "U" + i },
        });
    assert.equal(api.resolve("https://cdn.test/r/0"), null);
    assert.equal(
        api.resolve("https://cdn.test/r/4096").headers["User-Agent"],
        "U4096"
    );
});

test("M3U provider attaches headers and ClearKey to channel rows only when present", () => {
    const fixture = require("./helpers/m3u-driver-fixture.cjs");
    const body =
        "#EXTM3U\n" +
        '#EXTVLCOPT:http-user-agent="' +
        UA +
        '"\n' +
        "#EXTVLCOPT:http-origin=https://opto.sic.pt/\n" +
        "#KODIPROP:inputstream.adaptive.drm=" +
        MODERN +
        '\n#EXTINF:-1 tvg-id="one" group-title="News",One\n' +
        "https://cdn.test/one/index.m3u8\n" +
        '#EXTINF:-1 tvg-id="two" group-title="News",Two\n' +
        "https://cdn.test/two/index.m3u8\n";
    const f = fixture();
    f.start();
    f.host.getChannelsArray(() => {});
    f.requests[0].resolve(body);
    const channels = Object.values(f.host.channels);
    const one = channels.find((row) => row.channel_name === "One");
    const two = channels.find((row) => row.channel_name === "Two");
    assert.deepEqual(clone(one.__ottRequestHeaders), {
        "User-Agent": UA,
        Origin: "https://opto.sic.pt/",
    });
    assert.deepEqual(clone(one.__ottDrm), {
        clearKey: {
            keys: {
                e4cce7421f2843fe94915343372ba185:
                    "a55effc1eb5ccf1af1c4f09abbb1cd39",
            },
        },
    });
    assert.equal(two.__ottRequestHeaders, undefined);
    assert.equal(two.__ottDrm, undefined);
    assert.equal(
        f.host.__ottM3uMetadata.resolve("https://cdn.test/one/index.m3u8")
            .headers["User-Agent"],
        UA
    );
    f.dom.window.close();
});

test("M3U provider aligns metadata after a dropped orphan URL", () => {
    const fixture = require("./helpers/m3u-driver-fixture.cjs");
    const shared = "https://cdn.test/shared/index.m3u8";
    const body = [
        "#EXTM3U",
        shared,
        '#EXTVLCOPT:http-user-agent="' + UA + '"',
        '#EXTINF:-1 tvg-id="one" group-title="News",One',
        shared,
    ].join("\n");
    const f = fixture();
    f.start();
    f.host.getChannelsArray(() => {});
    f.requests[0].resolve(body);
    const one = Object.values(f.host.channels).find(
        (row) => row.channel_name === "One"
    );
    assert.deepEqual(clone(one.__ottRequestHeaders), { "User-Agent": UA });
    assert.equal(
        f.host.__ottM3uMetadata.resolve(shared).headers["User-Agent"],
        UA
    );
    f.dom.window.close();
});

// Playback wiring checks use the real src/core/index.ts against mocked engines.
const coreSource = [
    "src/core/standby.ts",
    "src/plugins/access-media.ts",
    "src/core/buffer-policy.ts",
    "src/core/native-hls.ts",
    "src/playback/stream-policy.ts",
    "src/core/index.ts",
    "src/core/shaka-tracks.ts",
]
    .map((file) => fs.readFileSync(path.join(root, file), "utf8"))
    .join("\n");
const coreCode = ts
    .transpileModule(coreSource, {
        compilerOptions: {
            module: ts.ModuleKind.ES2015,
            target: ts.ScriptTarget.ES5,
        },
    })
    .outputText.replace(/^import .*\n/gm, "")
    .replace(/^export /gm, "");

function mediaElement() {
    const listeners = {};
    let src = "";
    return {
        addEventListener(name, cb) {
            (listeners[name] ||= []).push(cb);
        },
        canPlayType() {
            return "probably";
        },
        get currentSrc() {
            return src;
        },
        currentTime: 0,
        getAttribute(name) {
            return name === "src" ? src || null : null;
        },
        listeners,
        load() {},
        networkState: 0,
        pause() {},
        paused: true,
        play() {},
        readyState: 0,
        removeAttribute(name) {
            if (name === "src") src = "";
        },
        removeEventListener() {},
        get src() {
            return src;
        },
        set src(value) {
            src = value;
        },
    };
}

function playbackFixture() {
    const players = [];
    const shakas = [];
    function Hls(config) {
        this.config = config;
        players.push(this);
    }
    Hls.Events = {
        AUDIO_TRACKS_UPDATED: "audio",
        ERROR: "error",
        MANIFEST_PARSED: "manifest",
        SUBTITLE_TRACKS_UPDATED: "subtitles",
    };
    Hls.ErrorTypes = { MEDIA_ERROR: "media", NETWORK_ERROR: "network" };
    Hls.isSupported = () => true;
    Hls.prototype.on = function (name, cb) {
        this.events ||= {};
        this.events[name] = cb;
    };
    Hls.prototype.loadSource = function (url) {
        this.url = url;
    };
    Hls.prototype.attachMedia = function (media) {
        this.media = media;
    };
    Hls.prototype.destroy = function () {};
    Hls.prototype.recoverMediaError = function () {};
    Hls.prototype.removeLevel = function () {};
    Hls.prototype.startLoad = function () {};
    function Shaka(media) {
        this.media = media;
        this.filters = [];
        this.networking = {
            registerRequestFilter: (filter) => this.filters.push(filter),
        };
        shakas.push(this);
    }
    Shaka.isBrowserSupported = () => true;
    Shaka.prototype.configure = function (config) {
        this.config = config;
    };
    Shaka.prototype.addEventListener = function () {};
    Shaka.prototype.getNetworkingEngine = function () {
        return this.networking;
    };
    Shaka.prototype.attach = function (media) {
        this.media = media;
        return Promise.resolve();
    };
    Shaka.prototype.load = function (url, position) {
        this.url = url;
        this.position = position;
        return Promise.resolve();
    };
    Shaka.prototype.destroy = function () {
        return Promise.resolve();
    };
    Shaka.prototype.getMediaElement = function () {
        return this.media;
    };
    const warnings = [];
    const w = {
        _: (s) => s,
        $: () => ({
            css() {},
            hide() {},
            html() {},
            show() {},
        }),
        applyChannelPreference() {},
        clearInterval,
        clearTimeout,
        console: {
            error() {},
            log() {},
            warn: (message) => warnings.push(message),
        },
        document: { body: { style: {} }, getElementById: () => null },
        Hls,
        innerHeight: 720,
        innerWidth: 1280,
        saveChannelPreference() {},
        setInterval,
        setTimeout,
        shaka: { Player: Shaka },
        showSelectBox() {},
        showShift() {},
    };
    w.window = w;
    vm.createContext(w);
    require("./helpers/shared-core-runtime.cjs")(w);
    // Test-only execution of transpiled repository playback source.
    vm.runInContext(coreCode, w); // NOSONAR test-only repository source
    w.Promise = Promise;
    w.video = mediaElement();
    w.videoPip = mediaElement();
    return { players, shakas, w, warnings };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const PLAYBACK_METADATA = {
    headers: {
        "User-Agent": UA,
        Origin: "https://opto.sic.pt/",
        Referer: "https://opto.sic.pt/",
        "X-Playback-Token": "fixture-token",
    },
    clearKey: {
        keys: {
            e4cce7421f2843fe94915343372ba185:
                "a55effc1eb5ccf1af1c4f09abbb1cd39",
        },
        licenseUrl: "https://license.test/clearkey",
    },
};

test("hls.js applies effective headers after xhr open and reports forbidden headers", () => {
    const { players, w, warnings } = playbackFixture();
    w.playerMode = 1;
    w.stbPlay("https://cdn.test/hls/index.m3u8", 0, PLAYBACK_METADATA);
    assert.equal(players.length, 1);
    const config = players[0].config;
    assert.equal(typeof config.xhrSetup, "function");
    assert.ok(
        warnings.some((message) => message.includes("Origin, Referer")),
        "forbidden header override limitation is reported"
    );
    const headers = {};
    const xhr = {
        readyState: 0,
        open(method, url, async) {
            this.opened = [method, url, async];
            this.readyState = 1;
        },
        setRequestHeader(name, value) {
            if (this.readyState !== 1) {
                const error = new Error("InvalidStateError");
                error.name = "InvalidStateError";
                throw error;
            }
            headers[name] = value;
        },
    };
    // hls.js calls xhrSetup before xhr.open(), catches the throw, opens and retries.
    assert.throws(() => config.xhrSetup(xhr), /InvalidStateError/);
    assert.deepEqual(clone(headers), {});
    xhr.open("GET", "https://cdn.test/hls/index.m3u8", true);
    config.xhrSetup(xhr);
    assert.deepEqual(clone(headers), {
        "User-Agent": UA,
        "x-playback-token": "fixture-token",
    });
    assert.equal(config.drm, undefined);
});

test("Shaka mode applies ClearKey DRM and request headers from metadata or registry", async () => {
    for (const viaRegistry of [false, true]) {
        const { shakas, w, warnings } = playbackFixture();
        w.playerMode = 2;
        const url = "https://cdn.test/shaka/index.mpd";
        if (viaRegistry) {
            w.__ottM3uMetadata.register(url, PLAYBACK_METADATA);
            w.stbPlay(url);
        } else w.stbPlay(url, 0, PLAYBACK_METADATA);
        await tick();
        assert.equal(shakas.length, 1);
        const shaka = shakas[0];
        assert.deepEqual(clone(shaka.config.drm), {
            clearKeys: {
                e4cce7421f2843fe94915343372ba185:
                    "a55effc1eb5ccf1af1c4f09abbb1cd39",
            },
            servers: { "org.w3.clearkey": "https://license.test/clearkey" },
        });
        assert.equal(shaka.filters.length, 1);
        const request = { headers: {} };
        shaka.filters[0](0, request);
        assert.deepEqual(clone(request.headers), {
            "User-Agent": UA,
            "x-playback-token": "fixture-token",
        });
        assert.ok(
            warnings.some((message) => message.includes("Origin, Referer")),
            "forbidden header override limitation is reported"
        );
    }
});

test("selected entry absence is authoritative over URL registry", async () => {
    const url = "https://cdn.test/shared/index.m3u8";
    {
        const { players, w } = playbackFixture();
        w.playerMode = 1;
        w.__ottM3uMetadata.register(url, PLAYBACK_METADATA);
        w.stbPlay(url, 0, { stream_url: url });
        assert.equal(players.length, 1);
        assert.equal(players[0].config.xhrSetup, undefined);
    }
    {
        const { shakas, w } = playbackFixture();
        w.playerMode = 2;
        w.__ottM3uMetadata.register(url, PLAYBACK_METADATA);
        w.stbPlay(url, 0, { stream_url: url });
        await tick();
        assert.equal(shakas.length, 1);
        assert.equal(shakas[0].config.drm, undefined);
        assert.equal(shakas[0].filters.length, 0);
    }
    {
        const { players, w } = playbackFixture();
        w.playerMode = 1;
        w.__ottM3uMetadata.register(url, PLAYBACK_METADATA);
        w.stbPlay(url, 0, {
            __ottRequestHeaders: { "User-Agent": "SelectedAgent" },
        });
        assert.equal(players.length, 1);
        const config = players[0].config;
        const headers = {};
        config.xhrSetup({
            setRequestHeader(name, value) {
                headers[name] = value;
            },
        });
        assert.deepEqual(clone(headers), { "User-Agent": "SelectedAgent" });
        assert.equal(config.drm, undefined);
    }
});

test("Shaka mode ignores invalid ClearKey and metadata-free playback stays unchanged", async () => {
    {
        const { shakas, w } = playbackFixture();
        w.playerMode = 2;
        w.stbPlay("https://cdn.test/shaka/bad.mpd", 0, {
            headers: { "User-Agent": "Bad\r\nInjected: 1" },
            clearKey: { keys: { a: "b" } },
        });
        await tick();
        assert.equal(shakas[0].config.drm, undefined);
        assert.equal(shakas[0].filters.length, 0);
    }
    {
        const { players, shakas, w } = playbackFixture();
        w.playerMode = 2;
        w.stbPlay("https://cdn.test/shaka/plain.mpd");
        await tick();
        assert.equal(shakas[0].config.drm, undefined);
        assert.equal(shakas[0].filters.length, 0);
        assert.equal(players.length, 0);
    }
    {
        const { players, w } = playbackFixture();
        w.playerMode = 1;
        w.channels = {
            row: {
                url: "https://cdn.test/row/index.m3u8",
                __ottRequestHeaders: { "User-Agent": "RowAgent" },
            },
        };
        w.stbPlay("https://cdn.test/row/index.m3u8");
        assert.equal(players.length, 1);
        const headers = {};
        players[0].config.xhrSetup({
            setRequestHeader(name, value) {
                headers[name] = value;
            },
        });
        assert.deepEqual(clone(headers), { "User-Agent": "RowAgent" });
    }
});

Promise.all(pending).catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
