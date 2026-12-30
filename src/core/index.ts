/**
 * Core STB player — video element management, playback control,
 * fullscreen, PiP, aspect ratio, audio/subtitle tracks.
 *
 * Ported from devices/legacy-core.js.
 */

declare var Hls: any;
declare var shaka: any;
declare var $: any;
declare function showSelectBox(
    current: number,
    items: string[],
    callback: (val: number) => void,
    exitKey?: number
): void;
declare function showShift(msg: string): void;
declare function _(key: string, ...args: any[]): string;
declare function saveChannelPreference(key: string, val: number): boolean;
declare function captureChannelPreference(key: string): any;
declare function applyChannelPreference(
    key: string,
    callback: (val: number) => void
): void;

import {
    portableSettingsSnapshot,
    providerHasItemValue,
    restoreLocalSettingsSnapshot,
} from "../storage/index";
import { listPreviewRect } from "../utils/helpers";
import { watchAutoNativePlayback } from "./auto-playback";
import {
    coreBufferPolicy,
    snapshotInitialHlsBufferPolicy,
} from "./buffer-policy";
import { createNativeHlsTransport, isNativeHlsUrl } from "./native-hls";

/** Reference to the primary <video> DOM element. */
export var video: HTMLVideoElement | null = null;
/** Reference to the PiP (picture-in-picture) <video> DOM element. */
export var videoPip: HTMLVideoElement | null = null;
/**
 * Active playback engine mode:
 * 0 = native HTML5, 1 = hls.js, 2 = shaka-player, 3 = per-stream Auto.
 */
export var playerMode = 0;

/**
 * Set the playback engine mode.
 * @param v - 0 (HTML5), 1 (hls.js), 2 (shaka), or 3 (Auto).
 * webOS always uses Auto without rewriting the stored provider preference.
 */
export function setPlayerMode(v: number): void {
    var nextMode = normalizePlayerMode(v);
    if (nextMode !== playerMode) cancelCoreAutoPlayback(true);
    playerMode = nextMode;
}
/** Human-readable labels for each playerMode value. */
export var playerModeNames =
    getDefaultPlayerMode() === 3
        ? ["html5", "hls.js", "shaka", "auto"]
        : ["html5", "hls.js", "shaka"];

/** Identify only the standalone Android TV test host, never a native app shell. */
export function isOttplayTestWebView(): boolean {
    if (typeof window === "undefined") return false;
    var w = window as any;
    try {
        if (
            w.ott_device !== "android" ||
            typeof w.Capacitor !== "undefined" ||
            typeof w.__ottNativeRuntime !== "undefined" ||
            typeof w.Android !== "undefined" ||
            typeof w.__TAURI__ !== "undefined" ||
            typeof w.__TAURI_INTERNALS__ !== "undefined"
        )
            return false;
        var ua = w.navigator && w.navigator.userAgent;
        return (
            typeof ua === "string" &&
            /(?:^|\s)OttplayTestWebView\/1\.0(?=\s|$)/.test(ua)
        );
    } catch (_bridgeError) {
        return false;
    }
}

/** Auto handles stream formats on webOS, Tauri and the marked Android test host. */
export function getDefaultPlayerMode(): number {
    if (typeof window === "undefined") return 0;
    return (window as any).OttPlayCore.classicPlaybackDefaultMode(
        (window as any).ott_device === "lg/webos",
        !!((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__),
        isOttplayTestWebView
    );
}

/** Decode capability probes are lazy: unused engines must not be initialized. */
export function normalizePlayerMode(mode: number): number {
    return (window as any).OttPlayCore.classicPlaybackMode(
        mode,
        (window as any).ott_device === "lg/webos",
        function () {
            return getDefaultPlayerMode() === 3;
        },
        function () {
            return (
                !video ||
                typeof video.canPlayType !== "function" ||
                !!video.canPlayType("application/vnd.apple.mpegurl")
            );
        },
        function () {
            return coreHlsAvailable();
        }
    );
}
/** Availability before download must not rewrite a saved MSE preference. */
function coreHlsAvailable(): boolean {
    return typeof Hls !== "undefined"
        ? !!Hls.isSupported()
        : typeof (window as any).__ottLoadMediaEngine === "function";
}

function loadCoreMediaEngine(
    engine: string,
    ready: (ok: boolean) => void
): void {
    var load = (window as any).__ottLoadMediaEngine;
    if (typeof load === "function") load(engine, ready);
    else
        ready(
            engine === "hls"
                ? typeof Hls !== "undefined" && !!Hls.isSupported()
                : typeof shaka !== "undefined" && !!shaka.Player
        );
}

/** Useful explicit buffer seconds; zero retains automatic buffering. */
export var bufferSizes = [
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "15",
    "20",
    "30",
    "45",
    "60",
    "90",
    "120",
];

/** Button label for the Exit key. */
export var strEXIT = "Esc";
/** Button label for the Enter key. */
export var strENTER = "ENTER";
/** Button label for the Tools key (wrench icon). */
export var strTools = '<span class="fontello">&#xe808;</span>';
/** Button label for the Info key. */
export var strInfo = '<span class="fontello">&#xe810;</span>';
/** Button label for the EPG key (empty by default). */
export var strEPG = "";
/** Button label for the PiP key. */
export var strPip = "W";
/** Button label for the Aspect Ratio key. */
export var strAspect = "A";
/** Button label for the Zoom key. */
export var strZoom = "E";
/** Button label for the Audio track key. */
export var strAudio = "S";
/** Button label for the Pre-Channel key. */
export var strPRECH = "?";
/** Button label for the Return key (left arrow icon). */
export var strRETURN = '<span class="fontello">&#xe804;</span>';
/** Button label for the Setup key. */
export var strSETUP = "§";
/** Button label for the Language key. */
export var strLANG = "SHIFT";

/** Active hls.js instance for the main video!. */
var hlsInstance: any = null;
var initialHlsBufferPolicy: any = null;
/** Pending first-frame start gate; window fields keep partial test harnesses valid. */
function coreStartGate(): (() => void) | null {
    return (window as any).__ottCoreStartGate || null;
}
function setCoreStartGate(value: (() => void) | null): void {
    (window as any).__ottCoreStartGate = value;
    if (!value) (window as any).__ottCoreStartGateCheck = null;
}
// True only after this core attached a native source to the owned element.
var coreNativeAttached = false;
var corePipNativeAttached = false;
// Late opt-in attaches to the active engine without restarting playback.
(window as any).__ottDebugAttachCurrent = function (): void {
    if (window.__ottDebug && window.__ottDebug.enabled) {
        window.__ottDebug.attachHls(hlsInstance);
    }
};
/** Identifies the current user-requested playback session. */
var _playSession = 0;
/** The previous Shaka must release this video before another engine attaches. */
type CoreShakaRetirement = {
    error?: unknown;
    resume: (() => void) | null;
};
var _coreShakaTeardown: CoreShakaRetirement | null = null;
var _corePendingSeek: (() => void) | null = null;
var _corePendingSeekPosition: number | null = null;
var _coreSeekRevision = 0;
var _corePauseRevision = 0;
var _coreArchiveEnded = 0;
var _coreAutoCancel: ReturnType<typeof watchAutoNativePlayback> | null = null;
var _coreAutoHlsUsed = false;
var _corePlaybackMode = 0;
/** A temporary diagnostic owns the main decoder, independently of the Demo provider. */
var _coreTransientPlayback = false;
var _coreNativeHls: ReturnType<typeof createNativeHlsTransport> = null;
/** Rust relay for HTTP hls.js playlists. */
var _r: ReturnType<typeof createNativeHlsTransport> = null;
/** Rust relay for HTTP PiP hls.js playlists. */
var _p: ReturnType<typeof createNativeHlsTransport> = null;
var _coreNativeAttempt = 0;
var _coreNativeHlsCleanup: (() => void) | null = null;

function cancelCoreNativeHls(): void {
    _coreNativeAttempt++;
    if (_coreNativeHls) _coreNativeHls.cancel();
    _coreNativeHls = null;
    if (_r) _r.cancel();
    _r = null;
    if (_coreNativeHlsCleanup) _coreNativeHlsCleanup();
    _coreNativeHlsCleanup = null;
}
/** Demo autoplay is temporarily muted; never persist it as the user's choice. */
var _coreDemoMute: {
    media: HTMLVideoElement;
    muted: boolean;
} | null = null;

/**
 * The embed start policy muted this player, and no gesture has lifted it yet.
 *
 * A framed page cannot autoplay with sound, so an embedded instance starts
 * muted and the panel's first volume request is the gesture that unmutes it.
 * Remember the debt so a later `playCoreMedia` does not mute the panel again.
 */
var _coreEmbedMute = false;

/**
 * The panel has supplied its autoplay gesture, so future plays leave audio on.
 *
 * The browser only needs `play()` muted until the first user gesture inside the
 * frame. After that the panel may keep playing channels without one, so the
 * start policy must not mute it again.
 */
var _coreEmbedAudible = false;

/**
 * The panel made its own audio decision; stop treating playback as muted-start.
 *
 * A volume change or a mute toggle is exactly the gesture the browser wanted, so
 * the debt is paid either way: the element's own `muted` state belongs to the
 * viewer from here on, not to the start policy.
 */
function settleCoreEmbedAudio(): void {
    _coreEmbedMute = false;
    if ((window as any).OTTEmbedInstance) _coreEmbedAudible = true;
}

function cancelCoreAutoPlayback(modeChange?: boolean): void {
    if (_coreAutoCancel) _coreAutoCancel(modeChange);
    _coreAutoCancel = null;
    if (modeChange) {
        if (_corePipAutoCancel) _corePipAutoCancel(true);
        _corePipAutoCancel = null;
    }
}

function coreAutoMode(url: string, media: HTMLVideoElement | null): number {
    return (window as any).OttPlayCore.classicPlaybackAutoMode(
        url,
        function () {
            return (
                !media || !!media.canPlayType("application/vnd.apple.mpegurl")
            );
        },
        isOttplayTestWebView,
        function () {
            return coreHlsAvailable();
        }
    );
}

/** A resolved Plex format belongs to this catalog item, never to the next channel. */
function corePlexPlaybackHint(url: string): "file" | "mse" | null {
    var library = (window as any).__ottMedia;
    var current =
        library && typeof library.current === "function"
            ? library.current()
            : null;
    var payload = current && current.payload;
    if (!payload || payload.stream_url !== url || !payload.__ottPlexPlayback)
        return null;
    var hint = payload.__ottPlexPlayback;
    if (hint.type === "file") return "file";
    return hint.type === "hls" && hint.engine === "mse" ? "mse" : null;
}

function setCoreDemoMute(enabled: boolean): void {
    enabled = enabled && !_coreTransientPlayback;
    if (_coreDemoMute && (!enabled || _coreDemoMute.media !== video)) {
        _coreDemoMute.media.muted = _coreDemoMute.muted;
        _coreDemoMute = null;
    }
    if (enabled && video) {
        if (!_coreDemoMute)
            _coreDemoMute = { media: video, muted: video.muted };
        video.muted = true;
    }
}

/** Restore the user's mute choice when leaving demo, including paused media. */
export function restoreDemoMute(): void {
    setCoreDemoMute(false);
}

function isCoreThenable(value: unknown): value is PromiseLike<unknown> {
    return (
        !!value && typeof (value as PromiseLike<unknown>).then === "function"
    );
}

/** Older WebKit play() returns void; modern autoplay failures must be consumed. */
function playCoreMedia(media: HTMLVideoElement): void {
    if (media === video)
        setCoreDemoMute((window as any).ottplayDemoActive === true);
    // An embedded panel is cross-origin: an unmuted play() without a fresh user
    // gesture is refused. Start muted there until the panel's own volume control
    // supplies the gesture; `_coreEmbedAudible` then keeps later channels
    // audible, and `_coreEmbedMute` records the debt the gesture has to pay.
    var embedded = (window as any).OTTEmbedInstance;
    if (
        embedded &&
        embedded.mutedStart === true &&
        media === video &&
        !_coreEmbedAudible
    ) {
        (media as any).muted = true;
        _coreEmbedMute = true;
    }
    try {
        var result = media.play();
        if (isCoreThenable(result)) {
            result.then(undefined, function (error) {
                console.log("[video] play() rejected:", error);
            });
        }
    } catch (error) {
        console.log("[video] play() failed:", error);
    }
}

function cancelCoreSeek(): void {
    if (_corePendingSeek) _corePendingSeek();
    _corePendingSeek = null;
    _corePendingSeekPosition = null;
}

/**
 * The first-frame gate is enabled where a native HLS attempt can silently
 * stall before hls.js takes over. Other platforms keep their immediate start.
 */
function coreLiveStartGate(): boolean {
    var device = String((window as any).ott_device || "");
    if (device === "lg/webos" || device === "lg/netcast") return true;
    return (window as any).__ottLiveStartGate === true;
}

/** Live sync distance in target durations for a fresh hls.js load. */
function coreLiveSyncCount(shown: number): number {
    // A native attempt that already displayed the edge must not replay it.
    return shown > 0 ? 1 : 2;
}

/** hls.js startLoad position for an in-place live recovery. */
function coreRecoveryStartPosition(shown: number): number {
    // Argument-less startLoad() re-applies the live sync position.
    return shown && Number.isFinite(shown) && shown > 0 ? shown : -1;
}

/** Buffered seconds ahead of the current cursor for the active media element. */
function coreBufferedAhead(media: HTMLVideoElement): number {
    var ahead = 0;
    try {
        var ranges = media.buffered;
        for (var i = 0; i < ranges.length; i++) {
            var start = ranges.start(i);
            var end = ranges.end(i);
            var cursor = Math.max(media.currentTime, start);
            if (end > cursor) ahead = Math.max(ahead, end - cursor);
        }
    } catch (_) {
        return 0;
    }
    return ahead;
}

/** Whether the buffered range containing the cursor has playable data ahead. */
function coreBufferedAtCursor(media: HTMLVideoElement): boolean {
    try {
        var ranges = media.buffered;
        for (var i = 0; i < ranges.length; i++)
            if (
                ranges.start(i) <= media.currentTime &&
                ranges.end(i) > media.currentTime
            )
                return true;
    } catch (_) {}
    return false;
}

/** Pending first-frame start gate; window fields keep partial harnesses valid. */
function cancelCoreStartGate(): void {
    var gate = (window as any).__ottCoreStartGate;
    if (gate) gate();
    (window as any).__ottCoreStartGate = null;
    (window as any).__ottCoreStartGateCheck = null;
}

/**
 * Live streams must present their first frame once.
 *
 * hls.js emits MANIFEST_PARSED and the native element fires metadata events
 * before any media is decoded. Playing there shows an empty element, and every
 * subsequent recovery looks like another start. Wait until a bounded amount is
 * buffered, then play once; keep a deadline so a silent decoder cannot hang.
 */
function playCoreMediaWhenReady(
    media: HTMLVideoElement,
    session: number,
    minimum: number,
    deadlineMs = 6000
): void {
    cancelCoreStartGate();
    // A pause or seek while the gate waits must win over the deferred start.
    var pauseRevision = _corePauseRevision;
    var live = function (): boolean {
        return session === _playSession && _corePauseRevision === pauseRevision;
    };
    var play = function (): void {
        if (!live()) return;
        cancelCoreStartGate();
        if ((window as any).forcePlay === false) return;
        playCoreMedia(media);
    };
    var check = function (): void {
        if (!live()) {
            cancelCoreStartGate();
            return;
        }
        if (coreBufferedAhead(media) >= minimum) play();
    };
    // MSE appends do not emit media events while the element stays paused;
    // the hls.js buffer handler re-runs this check.
    (window as any).__ottCoreStartGateCheck = check;
    // A decoder that never fills its buffer must not leave a black element:
    // start anyway at the deadline and let the recovery ladder own the failure.
    var deadline: any = setTimeout(function (): void {
        deadline = null;
        play();
    }, deadlineMs);
    var events = ["progress", "loadeddata", "canplay", "timeupdate", "playing"];
    for (var i = 0; i < events.length; i++)
        media.addEventListener(events[i], check);
    (window as any).__ottCoreStartGate = function (): void {
        for (var j = 0; j < events.length; j++)
            media.removeEventListener(events[j], check);
        if (deadline !== null) {
            clearTimeout(deadline);
            deadline = null;
        }
    };
    check();
}
/** Some STB engines reject currentTime until loadedmetadata has arrived. */
function seekCoreMedia(
    position: number,
    session: number,
    startup = false
): void {
    if (
        !video ||
        session !== _playSession ||
        !isFinite(position) ||
        position < 0
    )
        return;
    if (!startup) {
        _coreSeekRevision++;
        if (coreStreamAttempt?.droppedHttp())
            coreStreamAttempt.bookmark(position);
    }
    cancelCoreSeek();
    var local = (window as any).__ottLocalMedia;
    var compatibilityUrl = (window as any).__ottCoreCompatibilityUrl;
    if (
        !startup &&
        compatibilityUrl &&
        coreCall(local, "compatibilityPlayback", [compatibilityUrl], 3)
    ) {
        var seekCancelled = false;
        var sourceUrl = local.playbackSourceUrl(compatibilityUrl);
        _corePendingSeekPosition = position;
        video.pause();
        if (coreField(hlsInstance, "stopLoad")) hlsInstance.stopLoad();
        local.cancelPlayback(compatibilityUrl);
        var preparing = local.preparePlayback(compatibilityUrl, function () {
            return !seekCancelled && session === _playSession;
        });
        var cancel = function () {
            seekCancelled = true;
            if (preparing.cancel) preparing.cancel();
        };
        _corePendingSeek = cancel;
        _corePendingSeekPosition = position;
        preparing.then(
            function (url: string) {
                if (seekCancelled || session !== _playSession) return;
                _corePendingSeek = null;
                _corePendingSeekPosition = null;
                if (hlsInstance) {
                    hlsInstance.destroy();
                    hlsInstance = null;
                    initialHlsBufferPolicy = null;
                }
                destroyCoreShaka();
                coreNativeAttached = false;
                video!.removeAttribute("src");
                startCorePlayback(
                    url,
                    position,
                    session,
                    sourceUrl,
                    false,
                    true
                );
            },
            function () {
                if (seekCancelled || session !== _playSession) return;
                _corePendingSeek = null;
                _corePendingSeekPosition = null;
                coreStreamFailure("network", undefined, position);
            }
        );
        return;
    }
    if (hlsInstance) {
        hlsInstance.config.startPosition = position;
        if (!hlsInstance.hasEnoughToStart) {
            hlsInstance.startLoad(position);
            return;
        }
    }
    var media = video;
    function apply(): boolean {
        if (session !== _playSession || video !== media) return true;
        try {
            var duration = media.duration;
            media.currentTime =
                startup &&
                coreField((window as any).__ottActiveProviderDriver, "id") ===
                    "offline" &&
                isFinite(duration) &&
                duration > 0 &&
                position >= duration
                    ? 0
                    : position;
            return true;
        } catch (_notReady) {
            return false;
        }
    }
    var applied = apply();
    if (
        (!applied || media.readyState === 0) &&
        typeof media.addEventListener === "function"
    ) {
        var clear = function (): void {
            media.removeEventListener("loadedmetadata", onMetadata);
            if (_corePendingSeek === clear) {
                _corePendingSeek = null;
                _corePendingSeekPosition = null;
            }
        };
        var onMetadata = function (): void {
            apply();
            clear();
        };
        _corePendingSeek = clear;
        _corePendingSeekPosition = position;
        media.addEventListener("loadedmetadata", onMetadata);
        if (hlsInstance) hlsInstance.startLoad(position);
    }
}

function destroyCoreShaka(): void {
    // Retain a failed retirement: another destroy() cannot repair a player that
    // already entered DESTROYED, and rejection is not proof of media release.
    if (_coreShakaTeardown) return;
    var player = window.player;
    window.player = null;
    if (!player || typeof player.destroy !== "function") return;
    var retirement: CoreShakaRetirement = { resume: null };
    _coreShakaTeardown = retirement;
    var media: HTMLVideoElement | null = null;
    var source: string | null = null;
    var selected = "";
    function failed(error: unknown): void {
        if (retirement.error === undefined) retirement.error = error;
        if (window.__ottStandby) window.__ottStandby.failed();
        console.error("[Shaka] destroy failed:", error);
    }
    function released(): void {
        if (_coreShakaTeardown !== retirement) return;
        try {
            if (
                typeof player.getMediaElement !== "function" ||
                player.getMediaElement() !== null
            ) {
                failed(
                    new Error("Shaka retained media ownership after destroy")
                );
                return;
            }
            if (window.player) throw new Error("Shaka retired player changed");
            if (media) {
                // A later owner or changed source is never ours to reset.
                if (video !== media)
                    throw new Error("Shaka retired media owner changed");
                var current = media.getAttribute("src");
                var currentSelected = media.currentSrc;
                if (
                    currentSelected &&
                    currentSelected !== selected &&
                    currentSelected !== source
                )
                    throw new Error("Shaka retired selected resource changed");
                if (current !== source && current !== null && current !== "")
                    throw new Error("Shaka retired media source changed");
                // NETWORK_EMPTY can retain the last reported URL in WebKit.
                if (current || (currentSelected && media.networkState !== 0)) {
                    if (current) media.removeAttribute("src");
                    if (media.getAttribute("src"))
                        throw new Error(
                            "Shaka retired media reset was refused"
                        );
                    media.load();
                }
                if (
                    video !== media ||
                    window.player ||
                    media.getAttribute("src") ||
                    (media.currentSrc &&
                        media.currentSrc !== selected &&
                        media.currentSrc !== source) ||
                    player.getMediaElement() !== null
                )
                    throw new Error("Shaka retired media changed during reset");
            }
            var resume = retirement.resume;
            _coreShakaTeardown = null;
        } catch (error) {
            failed(error);
            return;
        }
        if (resume) resume();
    }
    try {
        media = player.getMediaElement();
        source = media && media.getAttribute("src");
        selected = media ? media.currentSrc : "";
    } catch (error) {
        failed(error);
        return;
    }
    try {
        var pending = player.destroy();
        if (isCoreThenable(pending)) {
            if (window.__ottStandby) window.__ottStandby.observe(pending, true);
            pending.then(released, function (error) {
                failed(error);
                released();
            });
        } else
            failed(new Error("Shaka destroy returned no completion promise"));
    } catch (error) {
        // No asynchronous completion proved release; retain the failure barrier.
        failed(error);
    }
}

/**
 * Compatibility hook for retained archive callers. The backend owns timing.
 */
export function clearPlayTimeInterval(): void {
    // No per-stream timer to clear.
}
/** Active hls.js instance for the PiP video!. */
var hlsPipInstance: any = null;
var initialPipHlsBufferPolicy: any = null;
var _corePipSession = 0;
var _corePipAutoCancel: ((restoreNative?: boolean) => void) | null = null;
/** Whether the player is currently in fullscreen mode. */
var isFullscreen = true;
/**
 * Current aspect ratio index: 0 = "contain" (letterbox), 1 = "cover" (crop).
 * Default contain matches OTT companion / classic PC stb — whole frame visible
 * (bars OK). Toggle Aspect Ratio still switches contain|cover; per-channel
 * aAspects overrides when set.
 */
var aspectRatio = 0;
var aspectGeneration = 0;
/**
 * Digital zoom index for HTML5: 0 = 100%, 1 = 125%, 2 = 150%, 3 = 175%.
 * Persisted per-channel in aZooms. Legacy only toggled body.stb-zoom with no CSS.
 */
var zoomLevel = 0;
var zoomScales = [1, 1.25, 1.5, 1.75];
var zoomLabels = ["100%", "125%", "150%", "175%"];

/** Active PiP size preset index (0 = small, 1 = medium, 2 = large). */
export var pipSize = 0;
/** Active PiP corner position index (0 = top-right, 1 = bottom-right, 2 = bottom-left, 3 = top-left). */
export var pipPosition = 0;
/** Whether the channel list is positioned on the right side (1) or left (0). */
export var listPos = 0;
/** Editor mode flag (1 = edit enabled, 0 = disabled). */
export var editorMode = 1;
/** Desired buffer size preference (string parsed from settings). */
export var bufSize: any = 0;

/** Read the persisted preference for each newly opened media lane. */
function coreBufferPreference(): any {
    var preference = bufSize;
    try {
        if (!preference && typeof window.stbGetItem === "function")
            preference = window.stbGetItem("sBufSize");
    } catch (_) {
        /* Storage is optional for playback. */
    }
    return preference;
}
/** Encoded bytes per second of media, independent of download/playback speed. */
var prevDecodedBytes = -1;
var prevDecodedMediaTime = -1;
var _coreNativeMbps = 0;
var _coreHlsBitrate: ReturnType<typeof createCoreHlsBitrateMeter> | null = null;

function resetCoreNativeBitrate(): void {
    prevDecodedBytes = -1;
    prevDecodedMediaTime = -1;
    _coreNativeMbps = 0;
}

function createCoreHlsBitrateMeter(): {
    add: (data: any) => void;
    mbps: () => number;
} {
    var samples: {
        fragment: string;
        part: number;
        bytes: number;
        seconds: number;
    }[] = [];
    return {
        add: function (data: any): void {
            var frag = data && data.frag;
            var part = data && data.part;
            if (
                !frag ||
                frag.type !== "main" ||
                typeof frag.sn !== "number" ||
                frag.bitrateTest
            )
                return;
            var stats = (part ? part.stats : frag.stats) || data.stats;
            if (stats && stats.aborted) return;
            var bytes = stats && stats.loaded;
            if (!(bytes > 0) && data.payload) bytes = data.payload.byteLength;
            var seconds = part ? part.duration : frag.duration;
            if (
                typeof bytes !== "number" ||
                !(bytes > 0) ||
                !isFinite(bytes) ||
                typeof seconds !== "number" ||
                !(seconds > 0) ||
                !isFinite(seconds)
            )
                return;
            var fragment = [frag.level, frag.cc, frag.sn].join(":");
            var partIndex = part ? part.index : -1;
            for (var i = samples.length - 1; i >= 0; i--) {
                var sample = samples[i];
                if (sample.fragment !== fragment) continue;
                // A complete segment supersedes its LL-HLS parts. Retries
                // replace an existing observation rather than counting twice.
                if (part && sample.part === -1) return;
                if (!part || sample.part === partIndex) samples.splice(i, 1);
            }
            samples.push({
                bytes: bytes,
                fragment: fragment,
                part: partIndex,
                seconds: seconds,
            });
            if (samples.length > 8) samples.shift();
        },
        mbps: function (): number {
            var bytes = 0;
            var seconds = 0;
            for (var i = 0; i < samples.length; i++) {
                bytes += samples[i].bytes;
                seconds += samples[i].seconds;
            }
            return seconds > 0 ? (bytes * 8) / seconds / 1e6 : 0;
        },
    };
}
export function updateCoreVideoInfo(opening = false): void {
    if (coreCall((window as any).__ottStandby, "blocked", [], 1)) return;
    if (!video || !video.videoWidth || video.error) return;
    var res = "<br>" + video.videoWidth + "x" + video.videoHeight;
    var mbps = 0;
    if (hlsInstance) {
        // bandwidthEstimate is network throughput, which can reach hundreds
        // of Mbps on localhost. Manifest BANDWIDTH may also be a placeholder.
        // Measure the main media segments (including muxed audio/container).
        if (_coreHlsBitrate) mbps = _coreHlsBitrate.mbps();
    } else {
        var decoded = (video as any).webkitVideoDecodedByteCount;
        var position = video.currentTime;
        if (typeof decoded === "number" && decoded >= 0 && isFinite(decoded)) {
            if (
                video.seeking ||
                decoded < prevDecodedBytes ||
                position < prevDecodedMediaTime
            ) {
                _coreNativeMbps = 0;
                prevDecodedBytes = decoded;
                prevDecodedMediaTime = position;
            } else if (prevDecodedBytes < 0) {
                prevDecodedBytes = decoded;
                prevDecodedMediaTime = position;
            } else if (
                decoded > prevDecodedBytes &&
                position > prevDecodedMediaTime
            ) {
                _coreNativeMbps =
                    ((decoded - prevDecodedBytes) * 8) /
                    (position - prevDecodedMediaTime) /
                    1e6;
                // Decoder counters update in batches. Keep the full media-time
                // interval when another UI refresh observes no additional bytes.
                prevDecodedBytes = decoded;
                prevDecodedMediaTime = position;
            }
            mbps = _coreNativeMbps;
        }
        if (_coreNativeHls) {
            _coreNativeHls.poll();
            if (!mbps) mbps = _coreNativeHls.mbps();
        }
    }
    // Playback status owns this label until frames resume or playback stops.
    if (coreCall((window as any).__ottPlaybackFeedback, "visible", [], 1))
        return;
    // Keep native sampling above alive while the footer is hidden. The UI
    // refreshes metadata before showing it; inline visibility needs no layout.
    var panel = document.getElementById("info1");
    if (!opening && panel && panel.style.display === "none") return;
    var label = document.getElementById("video_res");
    if (!label) return;
    // An unknown bitrate is omitted, never replaced by a network estimate.
    var html =
        res +
        (mbps > 0 && isFinite(mbps)
            ? " <br>" + Math.round(mbps * 100) / 100 + " Mbps"
            : "");
    if (label.innerHTML !== html) label.innerHTML = html;
}
/** PiP dimension presets in pixels: [small, medium, large]. */
var pipPresets = [
    { x: 256, y: 144 },
    { x: 384, y: 216 },
    { x: 512, y: 288 },
];

/**
 * Check whether the browser is currently NOT in fullscreen mode.
 * Uses vendor-prefixed fullscreen properties for cross-browser support.
 *
 * @returns `true` if no fullscreen API is active, `false` if in fullscreen.
 *          Returns `true` on error (defensive fallback).
 */
export function isNormalScreen(): boolean {
    try {
        return !(
            document.fullscreen ||
            (document as any).mozFullScreen ||
            (document as any).webkitFullScreen ||
            (document as any).msRequestFullscreen
        );
    } catch (e) {
        return true;
    }
}

/**
 * Request fullscreen on the entire document element.
 * Tries every vendor-prefixed API (standard, Moz, WebKit, MS).
 *
 * Side effects: Requests fullscreen from the browser; user gesture may be required.
 */
export function openFullscreen(): void {
    // Inside a framed panel, fullscreen must be requested by the parent: a child
    // frame's request is rejected and would leave the panel half-sized.
    var embedded = (window as any).OTTEmbedInstance;
    if (embedded && embedded.delegatedFullscreen === true) {
        var parent = (window as any).parent;
        if (parent && parent !== window && parent.postMessage) {
            parent.postMessage(
                { channel: "ottplay-embed", event: "fullscreen", v: 1 },
                embedded.ancestors && embedded.ancestors[0]
                    ? embedded.ancestors[0]
                    : "*"
            );
            return;
        }
    }
    var elem = document.documentElement as any;
    if (elem.requestFullscreen) elem.requestFullscreen();
    else if (elem.mozRequestFullScreen) elem.mozRequestFullScreen();
    else if (elem.webkitRequestFullscreen) elem.webkitRequestFullscreen();
    else if (elem.msRequestFullscreen) elem.msRequestFullscreen();
}

/**
 * Exit fullscreen mode.
 * Uses the same vendor-prefixed strategy as openFullscreen.
 *
 * Side effects: Exits fullscreen; may trigger a resize event.
 */
export function closeFullscreen(): void {
    var doc = document as any;
    if (doc.exitFullscreen) doc.exitFullscreen();
    else if (doc.mozCancelFullScreen) doc.mozCancelFullScreen();
    else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
    else if (doc.msExitFullscreen) doc.msExitFullscreen();
}

/** Execute native calls immediately, adopting their result without an ES5 generator. */
function runTauriFullscreenCall(action: () => any): Promise<any> {
    return new Promise(function (resolve) {
        resolve(action());
    });
}

function reportTauriFullscreenError(message: string, error?: any): void {
    try {
        if (error === undefined) console.warn(message);
        else console.warn(message, error);
    } catch (_) {}
}

/** Both public commands publish the native result before collapsing the list. */
function publishTauriFullscreen(next: boolean): void {
    var w = window as any;
    w.__ottTauriNativeFs = next;
    try {
        if (next && typeof w.closeList === "function") {
            var visible = !!w.isListVisible;
            try {
                if (
                    typeof w.$ !== "undefined" &&
                    (w.$("#list_window").is(":visible") ||
                        w.$("#list_osd").is(":visible"))
                )
                    visible = true;
            } catch (_) {}
            if (visible) w.closeList();
        }
    } catch (_) {}
}

/** Select an available path before dispatch; never replay an attempted native mutation. */
export function stbToggleTauriNativeFullscreen(): Promise<void> {
    var w = window as any,
        error: any = null;
    // Menu, L and Escape share an epoch: older replies cannot publish over a newer request.
    var epoch = (w.__ottTauriFsEpoch = (w.__ottTauriFsEpoch || 0) + 1);
    function isCurrentRequest(): boolean {
        return w.__ottTauriFsEpoch === epoch;
    }
    function fallback(): Promise<boolean | null> {
        return runTauriFullscreenCall(function () {
            var api = w.__TAURI__,
                tw = api && api.window;
            var current =
                tw && typeof tw.getCurrentWindow === "function"
                    ? tw.getCurrentWindow()
                    : tw && typeof tw.getCurrent === "function"
                      ? tw.getCurrent()
                      : null;
            if (!current) {
                var updated = w.__TAURI__,
                    webview = updated && updated.webviewWindow;
                if (webview && typeof webview.getCurrent === "function")
                    current = webview.getCurrent();
            }
            var cached = !!w.__ottTauriNativeFs;
            function set(probed: any): any {
                if (!isCurrentRequest()) return null;
                var want = !(typeof probed === "boolean" ? probed : cached);
                var latest = w.__TAURI__,
                    core = latest && latest.core;
                if (core && typeof core.invoke === "function")
                    return runTauriFullscreenCall(function () {
                        return core.invoke("set_fullscreen", {
                            fullscreen: want,
                        });
                    }).then(function (result) {
                        if (
                            !result ||
                            result.ok === false ||
                            typeof result.fullscreen !== "boolean"
                        )
                            throw new Error("Unconfirmed fullscreen state");
                        return result.fullscreen;
                    });
                if (current && typeof current.setFullscreen === "function")
                    return runTauriFullscreenCall(function () {
                        return current.setFullscreen(want);
                    }).then(function () {
                        return want;
                    });
                return null;
            }
            var probed: any = cached;
            if (current && typeof current.isFullscreen === "function") {
                try {
                    probed = current.isFullscreen();
                    if (probed && typeof probed.then === "function")
                        return Promise.resolve(probed).then(set, function () {
                            return set(cached);
                        });
                } catch (_) {
                    probed = cached;
                }
            }
            return set(probed);
        }).then(undefined, function (caught) {
            error = caught;
            return null;
        });
    }
    function request(index: number): Promise<boolean | null> {
        if (!isCurrentRequest()) return Promise.resolve(null);
        if (index === 2) return fallback();
        var api: any;
        try {
            var tauri = index === 0 ? w.__TAURI__ : null;
            api = index === 0 ? tauri && tauri.core : w.__TAURI_INTERNALS__;
            if (!api || typeof api.invoke !== "function")
                return request(index + 1);
        } catch (caught) {
            error = caught;
            return request(index + 1);
        }
        return runTauriFullscreenCall(function () {
            return api.invoke("toggle_fullscreen");
        })
            .then(function (result) {
                if (
                    !result ||
                    result.ok === false ||
                    typeof result.fullscreen !== "boolean"
                )
                    throw new Error("Unconfirmed fullscreen state");
                return result.fullscreen;
            })
            .then(undefined, function (caught) {
                // Even a synchronous throw may follow native dispatch. A failed
                // readback can mean the toggle applied: retrying would undo it.
                // Only the pre-dispatch API selection above may try another path.
                error = caught;
                return null;
            });
    }
    return request(0)
        .then(function (next) {
            if (!isCurrentRequest()) return;
            if (next === null)
                reportTauriFullscreenError(
                    "[Tauri] toggle_fullscreen failed:",
                    error || "no invoke path"
                );
            else publishTauriFullscreen(next);
        })
        .then(undefined, function (caught) {
            reportTauriFullscreenError(
                "[Tauri] L fullscreen toggle failed:",
                caught
            );
        });
}

/** Explicit set selects an invoke owner once; command rejection must not toggle or retry. */
export function stbSetTauriNativeFullscreen(want: boolean): Promise<void> {
    var w = window as any,
        api: any = null;
    var epoch = (w.__ottTauriFsEpoch = (w.__ottTauriFsEpoch || 0) + 1);
    try {
        var tauri = w.__TAURI__,
            core = tauri && tauri.core;
        if (core && typeof core.invoke === "function") api = core;
    } catch (_) {}
    if (!api) {
        try {
            var internals = w.__TAURI_INTERNALS__;
            if (internals && typeof internals.invoke === "function")
                api = internals;
        } catch (_) {}
    }
    if (!api) {
        reportTauriFullscreenError("[Tauri] set_fullscreen: no invoke path");
        return Promise.resolve();
    }
    return runTauriFullscreenCall(function () {
        return api.invoke("set_fullscreen", { fullscreen: !!want });
    })
        .then(function (result) {
            if (w.__ottTauriFsEpoch !== epoch) return;
            if (
                !result ||
                result.ok === false ||
                typeof result.fullscreen !== "boolean"
            )
                throw new Error("Unconfirmed fullscreen state");
            publishTauriFullscreen(result.fullscreen);
        })
        .then(undefined, function (caught) {
            reportTauriFullscreenError(
                "[Tauri] set_fullscreen failed:",
                caught
            );
        });
}

/**
 * Process a raw key event to toggle fullscreen when keyCode === 76 ('L').
 *
 * @param event - A raw keyboard event object (or null/undefined).
 * @returns The numeric keyCode from the event, or 0 if the key was consumed
 *          by fullscreen handling or if no event.
 *
 * Side effects: Toggles fullscreen when 'L' is pressed and prevents the
 *               default browser action (typing 'l' in input fields).
 */

/**
 * Tauri/macOS: native <video> often keeps focus in full-video mode so
 * window.onkeydown never sees L/Escape, while the channel list (no video
 * focus) still does. Capture-phase document listener toggles/exits simple
 * fullscreen without any global KeyL shortcut.
 */
export function installTauriFsKeyCapture(): void {
    if (typeof window === "undefined") return;
    if (typeof (window as any).__TAURI__ === "undefined") return;
    if ((window as any).__ottTauriFsKeyCapture) return;
    (window as any).__ottTauriFsKeyCapture = true;
    document.addEventListener(
        "keydown",
        function (ev: KeyboardEvent) {
            try {
                var t = ev.target as HTMLElement | null;
                if (
                    t &&
                    (t.tagName === "INPUT" ||
                        t.tagName === "TEXTAREA" ||
                        t.isContentEditable)
                ) {
                    return;
                }
                // The native editor owns Escape on its remote-input button,
                // just as it does while its text field has focus.
                if (t && t.id === "editRemoteInput") {
                    var port = (window as any).__ottClassicScreenPort;
                    var editor = port && port.owner("editor");
                    if (editor && editor.foreground()) return;
                }
            } catch (_t) {}
            var key = ev.key || "";
            var code = ev.code || "";
            var kc =
                typeof ev.keyCode === "number" && ev.keyCode
                    ? ev.keyCode
                    : typeof ev.which === "number" && ev.which
                      ? ev.which
                      : 0;
            var isL =
                kc === 76 || key === "l" || key === "L" || code === "KeyL";
            var isEsc = kc === 27 || key === "Escape" || code === "Escape";
            if (!isL && !isEsc) return;

            if (isL) {
                var editing = false;
                try {
                    if (
                        typeof (window as any).$ !== "undefined" &&
                        (window as any).$("#listEdit").is(":visible")
                    )
                        editing = true;
                } catch (_e) {}
                if (editing) return;
                // Rust toggle_fullscreen is the source of truth (simple FS
                // flag + geometry). Always toggle — do not guess from JS.
                void stbToggleTauriNativeFullscreen();
                if (ev.preventDefault) ev.preventDefault();
                if (ev.stopPropagation) ev.stopPropagation();
                if (typeof (ev as any).stopImmediatePropagation === "function")
                    (ev as any).stopImmediatePropagation();
                return;
            }

            // Escape: force exit simple FS when flagged; otherwise let
            // keyHandler run (list close / exitPortal).
            if (isEsc && (window as any).__ottTauriNativeFs) {
                void stbSetTauriNativeFullscreen(false);
                if (ev.preventDefault) ev.preventDefault();
                if (ev.stopPropagation) ev.stopPropagation();
                if (typeof (ev as any).stopImmediatePropagation === "function")
                    (ev as any).stopImmediatePropagation();
            }
        },
        true
    );
}

export function stbEventToKeyCode(event: any): number {
    if (!event) return 0;

    // Prefer classic keyCode/which; some hosts (incl. Tauri webview) report 0.
    var keyCode =
        typeof event.keyCode === "number" && event.keyCode
            ? event.keyCode
            : typeof event.which === "number" && event.which
              ? event.which
              : 0;
    var key = event.key || "";
    var code = event.code || "";
    var digit = /^[0-9]$/.test(key) ? Number(key) : -1;
    var deviceKeys = (window as any).keys || {};
    // A named transport key is distinct from the PC's advertised S audio key,
    // even when a browser reports the old colliding numeric code.
    if (key === "MediaStop" || code === "MediaStop")
        keyCode = deviceKeys.STOP || 178;
    // Named Play/Pause keys identify their action even when the browser reports
    // keyCode 0 (or a colliding PC code such as 80 for "p"). Use the configured
    // device code so TV keys reach their own editor and playback handlers.
    var mediaName = "";
    if (key === "MediaPlayPause" || code === "MediaPlayPause")
        mediaName = "PLAYPAUSE";
    else if (key === "MediaPlay" || code === "MediaPlay") mediaName = "PLAY";
    else if (key === "MediaPause" || code === "MediaPause") mediaName = "PAUSE";
    if (mediaName) {
        var mediaCode = deviceKeys[mediaName];
        if (!mediaCode && mediaName === "PLAYPAUSE")
            mediaCode = deviceKeys.PLAY;
        if (mediaCode) keyCode = mediaCode;
        else if (!keyCode) keyCode = 80;
    }
    // Firefox uses 61/173 for these keyboard keys. Require keyboard identity:
    // bare 173 is also a remote-control mute code on some platforms.
    if (
        (!keyCode || keyCode === 61 || keyCode === 187) &&
        (code === "Equal" || key === "=" || key === "+")
    )
        keyCode = deviceKeys.CH_UP || 187;
    else if (
        (!keyCode || keyCode === 173 || keyCode === 189) &&
        (code === "Minus" || key === "-" || key === "_")
    )
        keyCode = deviceKeys.CH_DOWN || 189;
    // NumLock/Shift can report a navigation legacy code with a numeric DOM key.
    if (digit >= 0 && (/^Numpad[0-9]$/.test(code) || event.location === 3))
        keyCode = deviceKeys["N" + digit] || 48 + digit;
    if (
        keyCode >= 96 &&
        keyCode <= 105 &&
        (!key || key === "Unidentified" || digit >= 0)
    ) {
        // Bare TV codes can overlap DOM numpad codes (Maple INFO is 99).
        // Explicit keyboard identity wins; otherwise retain declared hardware keys.
        var hardware =
            !/^Numpad[0-9]$/.test(code) &&
            event.location !== 3 &&
            Object.keys(deviceKeys).some(function (name) {
                return deviceKeys[name] === keyCode;
            });
        if (!hardware) {
            var number = keyCode - 96;
            keyCode = deviceKeys["N" + number] || 48 + number;
        }
    }

    if (!keyCode) {
        var physicalDigit = /^Digit([0-9])$/.exec(code);
        if (!physicalDigit && (!key || key === "Unidentified" || digit >= 0))
            physicalDigit = /^Numpad([0-9])$/.exec(code);
        if (digit < 0 && physicalDigit) digit = Number(physicalDigit[1]);
        // Map common keys when keyCode/which is missing (sync; no Tauri invoke).
        if (digit >= 0) keyCode = deviceKeys["N" + digit] || 48 + digit;
        else if (key === "ArrowLeft" || code === "ArrowLeft") keyCode = 37;
        else if (key === "ArrowUp" || code === "ArrowUp") keyCode = 38;
        else if (key === "ArrowRight" || code === "ArrowRight") keyCode = 39;
        else if (key === "ArrowDown" || code === "ArrowDown") keyCode = 40;
        else if (key === "Enter" || code === "Enter" || code === "NumpadEnter")
            keyCode = 13;
        else if (key === "Escape" || code === "Escape") keyCode = 27;
        else if (key === " " || key === "Spacebar" || code === "Space")
            keyCode = 32;
        else if (key === "Backspace" || code === "Backspace") keyCode = 8;
        else if (key === "Delete" || code === "Delete") keyCode = 46;
        else if (key === "PageUp" || code === "PageUp") keyCode = 33;
        else if (key === "PageDown" || code === "PageDown") keyCode = 34;
        else if (key === "Home" || code === "Home") keyCode = 36;
        else if (key === "End" || code === "End") keyCode = 35;
        else if (key === "AudioVolumeMute" || code === "AudioVolumeMute")
            keyCode = 173; // keys.MUTE
        else if (key === "AudioVolumeDown" || code === "AudioVolumeDown")
            keyCode = 174; // keys.VOL_DOWN
        else if (key === "AudioVolumeUp" || code === "AudioVolumeUp")
            keyCode = 175; // keys.VOL_UP
        else if (key === "GoBack" || code === "GoBack" || key === "BrowserBack")
            keyCode = 27; // keys.EXIT (menu/back remotes; Android BACK parity)
        else if (key === "l" || key === "L" || code === "KeyL") keyCode = 76;
    }

    // Escape while Tauri native/simple fullscreen → force EXIT (not toggle).
    // Do not open exitPortal. Relies on macOS simple fullscreen so Escape
    // reaches the webview; never register a system-wide letter shortcut.
    if (keyCode === 27) {
        var inTauriEsc = typeof (window as any).__TAURI__ !== "undefined";
        if (inTauriEsc && (window as any).__ottTauriNativeFs) {
            void stbSetTauriNativeFullscreen(false);
            if (event.preventDefault) event.preventDefault();
            if (event.stopPropagation) event.stopPropagation();
            return 0;
        }
    }

    if (keyCode === 76) {
        var screenPort = (window as any).__ottClassicScreenPort;
        var textEditor = screenPort && screenPort.owner("editor");
        if (
            textEditor &&
            textEditor.foreground() &&
            textEditor.model.nativeInputSecret === undefined &&
            (key === "l" || key === "L") &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.metaKey
        )
            return keyCode;
        // L/l/KeyL — fullscreen toggle on non-Tauri platforms.
        // On Tauri the capture-phase document listener in
        // installTauriFsKeyCapture owns L (stopImmediatePropagation
        // keeps window.onkeydown from running), so do NOT toggle here.
        var inTauri = typeof (window as any).__TAURI__ !== "undefined";
        if (!inTauri) {
            if (isNormalScreen()) openFullscreen();
            else closeFullscreen();
            if (event.preventDefault) event.preventDefault();
            if (event.stopPropagation) event.stopPropagation();
            return 0; // Indicate key was consumed
        }
    }
    return keyCode;
}
/**
 * Start playback of a given URL on the main video element.
 * Supports three engine modes: native HTML5, hls.js, and shaka-player.
 *
 * Playback start timing (exactly once per stream start):
 * - HLS path:    play() is invoked from the MANIFEST_PARSED event.
 * - Shaka path:  play() is invoked immediately after player.load().
 * - Native path: play() is invoked at the end of stbPlay().
 *
 * @param url      - Stream URL to play.
 * @param position - Optional start offset in seconds. Used as `#t=` fragment for
 *                   HLS (browser handles it on attach), and as a direct
 *                   currentTime assignment for native HTML5 (shaka does not
 *                   need it; Shaka receives it as its load startTime).
 *
 * Side effects:
 * - Destroys any previous hls.js or shaka instance.
 * - Attaches hls.js or shaka to the video element if that engine is active.
 * - Calls video!.play() exactly once.
 * - Automatically restores previous audio/subtitle track settings via applyChannelPreference.
 */
interface CoreStreamAttempt {
    bookmark(position: number): void;
    dispose(): void;
    droppedHttp(): boolean;
    fail(kind: string, status?: number, position?: number): void;
    loading(): boolean;
    nativeFailureKind(code: number): "network" | "decode";
    pause(): void;
    progress(resetRetryBudget?: boolean): void;
    resume(): boolean;
    state(): {
        pending: boolean;
        terminal: boolean;
    };
    wantsReconnect(): boolean;
}
var coreStreamAttempt: CoreStreamAttempt | null = null;
// Retained for the whole engine lease: an internal retry must not erase history.
var coreAttemptCounters: {
    engineStarts: number;
    fatalErrors: number;
    nativeFallbacks: number;
    streamRetries: number;
};
function reportCorePerformance(key?: string, error?: any): void {
    try {
        var sink = (window as any).__ottPerfSink;
        if (sink) {
            if (error) sink.hlsError(hlsInstance, error);
            else if (key) sink.recovery(key);
            else sink.changed();
        }
    } catch (_) {}
}
function countCoreAttempt(
    session: number,
    key: keyof typeof coreAttemptCounters
): void {
    if (session === _playSession) {
        coreAttemptCounters[key] = Math.min(
            9007199254740991,
            coreAttemptCounters[key] + 1
        );
        reportCorePerformance(key);
    }
}
function cancelCoreStreamAttempt(): void {
    if (coreStreamAttempt) coreStreamAttempt.dispose();
    coreStreamAttempt = null;
}
function createCoreStreamAttempt(
    session: number,
    primary: string,
    restart: (url: string, position?: number) => void,
    admitted?: () => boolean,
    captureRetryIntent?: () => (() => boolean) | null,
    notify?: (type: string) => void,
    droppedHttp?: () => boolean,
    recoverLive?: () => boolean,
    initialPosition?: number
): CoreStreamAttempt {
    var policy = (window as any).__ottStreamPolicy;
    var owner = policy && policy.capture();
    if (policy) policy.reset();
    var endpoints = policy ? policy.endpoints(primary) : [primary];
    // Only an MSE engine that can recover in place may refuse live re-creation.
    function liveInPlace(): boolean {
        return !!(
            owner &&
            owner.live &&
            recoverLive &&
            _corePlaybackMode === 1
        );
    }
    var resumePosition = initialPosition;
    var endpoint = 0,
        attempts = 0,
        retries = 0,
        liveRecoveries = 0,
        liveResets = 0,
        livePlayed = 0,
        parseRetried = false,
        decodeRetried = false;
    var retryIntent: (() => boolean) | null = null;
    var droppedNetworkFailure = false;
    var livePosition: number | null = null;
    // A live provider restart resets the media sequence; keep the budget per
    // incident and renew it only after the source played a healthy window.
    // Elapsed time is not health: only an advancing decoder counts, and a new
    // engine timeline re-baselines instead of subtracting.
    function sampleLivePlayback(): void {
        if (
            !video ||
            video.readyState === 0 ||
            !Number.isFinite(video.currentTime)
        )
            return;
        var position = video.currentTime;
        if (livePosition !== null && position >= livePosition)
            livePlayed += position - livePosition;
        livePosition = position;
    }
    if (video && typeof video.addEventListener === "function")
        video.addEventListener("timeupdate", sampleLivePlayback);
    function admitLiveReset(): boolean {
        sampleLivePlayback();
        if (livePlayed >= 30) {
            liveResets = 0;
            livePlayed = 0;
        }
        if (liveResets >= 3) return false;
        liveResets++;
        return true;
    }
    // Intent changes cancel this retry without retiring the playback watcher.
    function intentCurrent(): boolean {
        if (!retryIntent || retryIntent()) return true;
        clear();
        pending = false;
        retryIntent = null;
        return false;
    }
    var timer: any = null,
        pending = false,
        disposed = false,
        ended = false,
        reportedLoading = false;
    function active(): boolean {
        if (disposed || session !== _playSession || (owner && !owner.active()))
            return false;
        if (admitted && !admitted()) {
            clear();
            pending = false;
            ended = true;
            disposed = true;
            return false;
        }
        return true;
    }
    function report(state: string): void {
        if (policy)
            policy.report({
                attempts: attempts,
                endpoint: endpoint,
                state: state,
            });
    }
    function loading(): boolean {
        if (!active()) return false;
        reportedLoading = true;
        if (notify) notify("error");
        return active();
    }
    function clear(): void {
        if (timer !== null) clearTimeout(timer);
        timer = null;
    }
    function schedule(): void {
        if (!active() || !pending || (window as any).forcePlay === false)
            return;
        clear();
        timer = setTimeout(
            function () {
                timer = null;
                if (
                    !active() ||
                    !intentCurrent() ||
                    !pending ||
                    (window as any).forcePlay === false
                )
                    return;
                pending = false;
                attempts++;
                countCoreAttempt(session, "streamRetries");
                if (
                    !active() ||
                    !intentCurrent() ||
                    (window as any).forcePlay === false
                )
                    return;
                report("retrying");
                if ((window as any).__ottPlaybackFeedback)
                    (window as any).__ottPlaybackFeedback.retry();
                // Reporting can synchronously end or replace this playback.
                if (
                    !active() ||
                    !intentCurrent() ||
                    (window as any).forcePlay === false
                )
                    return;
                restart(endpoints[endpoint], resumePosition);
            },
            droppedHttp
                ? Math.min(30000, 500 * 2 ** Math.min(retries - 1, 6))
                : Math.min(2000, 500 * Math.max(1, attempts + 1))
        );
    }
    return {
        bookmark: function (position: number) {
            if (isFinite(position) && position >= 0) resumePosition = position;
        },
        dispose: function () {
            disposed = true;
            clear();
            if (video && typeof video.removeEventListener === "function")
                video.removeEventListener("timeupdate", sampleLivePlayback);
        },
        droppedHttp: function () {
            return !!droppedHttp && droppedHttp() && active();
        },
        fail: function (kind: string, status?: number, position?: number) {
            if (ended || !loading()) return;
            var denied = status === 401 || status === 403 || kind === "auth";
            coreDiag(
                "fail",
                kind +
                    " " +
                    (status || 0) +
                    " retry=" +
                    retries +
                    " ep=" +
                    endpoint +
                    "/" +
                    endpoints.length +
                    " live=" +
                    liveRecoveries +
                    (pending ? " pending" : "")
            );
            var parsing = kind === "parse";
            // A native live decoder can be reclaimed while the app is suspended
            // (TV standby) and reports a decode error on return. The stream is
            // fine; re-attach at the live edge like a live reset.
            var liveReset =
                kind === "live-reset" ||
                (kind === "decode" &&
                    !!owner &&
                    owner.live &&
                    _corePlaybackMode === 0);
            var recoverable =
                kind === "network" || kind === "decode" || parsing || liveReset;
            // Parallel requests may report denial/DRM after a transient failure.
            // Terminal errors cancel that scheduled retry and any future attempts.
            if (pending && !denied && recoverable) return;
            var latestPosition =
                position !== undefined
                    ? position
                    : video &&
                        video.readyState > 0 &&
                        isFinite(video.currentTime)
                      ? video.currentTime
                      : undefined;
            // A connection refusal can leave a fresh decoder without a clock.
            // Keep the last cursor through consecutive failed attachments.
            if (!droppedHttp) resumePosition = latestPosition;
            else if (latestPosition !== undefined)
                resumePosition = Math.max(resumePosition || 0, latestPosition);
            var transient =
                !status || status === 408 || status === 429 || status >= 500;
            if (droppedHttp && !denied && transient && kind === "network") {
                droppedNetworkFailure = true;
                retries++;
            } else if (!denied && liveReset && admitLiveReset()) {
                // A live encoder restart can rewind the media sequence, and a
                // frozen or emptied live playlist is the same event from the
                // other side. hls.js cannot merge the new timeline over its
                // old level details, so the engine is recreated at the live
                // edge instead of retrying the stale one.
                coreDiag("live-reset", kind);
            } else if (
                !denied &&
                transient &&
                kind === "network" &&
                liveInPlace() &&
                liveRecoveries < 2 &&
                recoverLive!()
            ) {
                // A live buffer survives a transport hiccup. Re-enter the
                // loader in place instead of destroying the engine, so the
                // viewer sees one start rather than a fresh fragment per retry.
                liveRecoveries++;
                pending = false;
                report("waiting");
                return;
            } else if (
                !denied &&
                transient &&
                retries < 2 &&
                ((kind === "network" && !liveInPlace()) ||
                    (parsing && !parseRetried) ||
                    (kind === "decode" &&
                        owner &&
                        !owner.live &&
                        !decodeRetried))
            ) {
                retries++;
                parseRetried = parseRetried || parsing;
                decodeRetried = decodeRetried || kind === "decode";
            } else if (
                !denied &&
                recoverable &&
                endpoint + 1 < endpoints.length
            )
                endpoint++;
            else {
                clear();
                pending = false;
                ended = true;
                report(denied ? "access-denied" : "failed");
                if (!active()) return;
                if ((window as any).__ottPlaybackFeedback)
                    (window as any).__ottPlaybackFeedback.fail(kind, status);
                if (!active()) return;
                $("#buffering").hide();
                showShift(
                    denied
                        ? _("Source sign-in required")
                        : kind === "quality"
                          ? _("No stream meets the quality limits")
                          : _("Stream could not be played")
                );
                if (active() && notify) notify("failed");
                return;
            }
            retryIntent =
                !droppedHttp && captureRetryIntent
                    ? captureRetryIntent()
                    : null;
            pending = true;
            report("waiting");
            showShift(_("Reconnecting…"));
            coreDiag("peek");
            schedule();
        },
        loading: loading,
        nativeFailureKind: function (code: number) {
            return code === 2 ||
                (code === 4 &&
                    droppedHttp &&
                    (droppedNetworkFailure || navigator.onLine === false))
                ? "network"
                : "decode";
        },
        pause: clear,
        progress: function (resetRetryBudget = true) {
            if (droppedHttp && pending && active()) {
                // Native range loading can resume before our timeout. An
                // advancing decoder already owns the correct connection.
                clear();
                pending = false;
            }
            if (!active() || pending || ended) return;
            if (resetRetryBudget) {
                retries = 0;
                droppedNetworkFailure = false;
            }
            // A local decoder can recover before a queued retry. Its clock
            // invalidates the retry intent without emitting another playing
            // event, so retire only our own earlier loading notification.
            if (reportedLoading && notify) {
                reportedLoading = false;
                notify("playing");
            }
        },
        resume: function () {
            if (ended) return true;
            if (!pending || !intentCurrent()) return false;
            schedule();
            return true;
        },
        state: function () {
            return { pending: pending, terminal: ended };
        },
        wantsReconnect: function () {
            return (
                droppedNetworkFailure &&
                !ended &&
                (window as any).forcePlay !== false &&
                active()
            );
        },
    };
}
function coreStreamFailure(
    kind: string,
    status?: number,
    position?: number
): void {
    if (_corePendingSeekPosition !== null) position = _corePendingSeekPosition;
    else if (
        hlsInstance &&
        !hlsInstance.hasEnoughToStart &&
        hlsInstance.config.startPosition >= 0
    )
        position = hlsInstance.config.startPosition;
    if (coreStreamAttempt) coreStreamAttempt.fail(kind, status, position);
}
var coreSourcePreparationCancel: (() => void) | null = null;
var coreCompanionRelease: (() => void) | null = null;
var coreCompanionPreparing = false;
function releaseCoreCompanion(): void {
    coreCompanionPreparing = false;
    if (coreCompanionRelease) coreCompanionRelease();
    coreCompanionRelease = null;
}
function cancelCoreSourcePreparation(): void {
    var cancel = coreSourcePreparationCancel;
    coreSourcePreparationCancel = null;
    if (cancel) cancel();
}
function startCoreEngine(
    url: string,
    position?: number,
    observe?: () => void,
    paused = false,
    sourceUrl = url,
    transient = false,
    transport?: MediaSourceTransport,
    notify?: (type: string) => void,
    metadata?: any
): void {
    function retireCompatibility(next?: string): void {
        var previous = (window as any).__ottCoreCompatibilityUrl;
        if (previous && previous !== next) {
            (window as any).__ottCoreCompatibilityUrl = "";
            cancelCoreCompat(previous);
        }
    }
    retireCompatibility(url);
    if (video) {
        if ((video as any).__ottReveal) {
            (video as any).__ottReveal();
            (video as any).__ottReveal = null;
        }
        if (video.style) video.style.visibility = "hidden";
    }
    releaseCoreCompanion();
    cancelCoreStreamAttempt();
    coreNativeAttached = false;
    _coreTransientPlayback = transient;
    setCoreDemoMute(!transient && (window as any).ottplayDemoActive === true);
    if (video)
        video.loop = !transient && (window as any).ottplayDemoActive === true;
    _playSession++;
    coreAttemptCounters = {
        engineStarts: 0,
        fatalErrors: 0,
        nativeFallbacks: 0,
        streamRetries: 0,
    };
    _coreAutoHlsUsed = false;
    cancelCoreSourcePreparation();
    cancelCoreAutoPlayback();
    cancelCoreNativeHls();
    // Set intent before source preparation, HLS manifests or Shaka attachment.
    (window as any).forcePlay = !paused;
    if (video && paused) video.autoplay = false;
    if ((window as any).__ottPlaybackFeedback)
        (window as any).__ottPlaybackFeedback.begin(
            paused,
            false,
            coreNormalizedTimeout(url)
        );
    var session = _playSession;
    var plexHint = corePlexPlaybackHint(url);
    if (hlsInstance) {
        hlsInstance.destroy();
        hlsInstance = null;
        initialHlsBufferPolicy = null;
    }
    cancelCoreSeek();
    destroyCoreShaka();
    clearPlayTimeInterval();
    if (
        window.__ottDebug &&
        window.__ottDebug.enabled &&
        typeof window.__ottDebug.beginSession === "function"
    ) {
        window.__ottDebug.beginSession(url);
    }
    // Shaka detach is asynchronous and may otherwise clear the next engine's src.
    var revision = 0;
    var liveShownHint = 0;
    var droppedHttp = transient
        ? undefined
        : (coreCall(
              (window as any).__ottLocalMedia,
              "captureDroppedHttpFile",
              [sourceUrl],
              3
          ) as (() => boolean) | undefined);
    var localRetryCurrent: (() => boolean) | null = null;
    var localRetryIntent: (() => boolean) | null = null;
    function captureLocalRetryIntent(): (() => boolean) | null {
        if (!localRetryCurrent) return null;
        var media = video!,
            seekRevision = _coreSeekRevision,
            queuedPosition = media.currentTime;
        localRetryIntent = function (): boolean {
            return (
                !media.paused &&
                !media.seeking &&
                seekRevision === _coreSeekRevision &&
                media.currentTime === queuedPosition
            );
        };
        return localRetryIntent;
    }
    function retryCurrent(): boolean {
        return droppedHttp
            ? droppedHttp()
            : !localRetryCurrent || localRetryCurrent();
    }
    function watchLocal(): void {
        cancelCoreAutoPlayback();
        var media = video!;
        var driver = (window as any).__ottActiveProviderDriver;
        localRetryCurrent = function (): boolean {
            return (
                !media.ended &&
                session === _playSession &&
                video === media &&
                driver === (window as any).__ottActiveProviderDriver &&
                (!streamOwner || streamOwner.active())
            );
        };
        var timer: ReturnType<typeof setTimeout>;
        var sampled = Date.now(),
            last = media.currentTime,
            progress = 0,
            seekRevision = _coreSeekRevision,
            pauseRevision = _corePauseRevision,
            interrupted = false,
            cancelled = false;
        var stalled = sampled;
        var interruptions = [
            "pause",
            "play",
            "seeking",
            "seeked",
            "waiting",
            "stalled",
        ];
        function interrupt(): void {
            if (!cancelled) interrupted = true;
        }
        interruptions.forEach(function (name) {
            media.addEventListener(name, interrupt);
        });
        function cancel(): void {
            cancelled = true;
            clearTimeout(timer);
            interruptions.forEach(function (name) {
                media.removeEventListener(name, interrupt);
            });
        }
        cancel.pending = function (): boolean {
            return false;
        };
        _coreAutoCancel = cancel;
        function tick(): void {
            if (
                cancelled ||
                media.ended ||
                session !== _playSession ||
                video !== media ||
                driver !== (window as any).__ottActiveProviderDriver ||
                (streamOwner && !streamOwner.active())
            )
                return;
            var now = Date.now(),
                next = media.currentTime;
            var elapsed = (now - sampled) / 1000,
                delta = next - last;
            var discontinuity =
                interrupted ||
                seekRevision !== _coreSeekRevision ||
                pauseRevision !== _corePauseRevision;
            sampled = now;
            last = next;
            if (
                (window as any).forcePlay === false ||
                (media.paused &&
                    (!droppedHttp ||
                        (media.readyState >= 3 && !media.error))) ||
                (!droppedHttp && media.seeking) ||
                elapsed <= 0 ||
                (elapsed > 2.5 && !droppedHttp)
            ) {
                stalled = now;
                progress = 0;
            } else if (
                media.readyState >= 2 &&
                !media.paused &&
                !media.seeking &&
                delta > 0 &&
                delta <= elapsed * (media.playbackRate || 1) + 0.5
            ) {
                stalled = now;
                // Brief reads from an unstable mount must not renew the retry
                // budget. Count observed wall time, not seek/rate advancement.
                progress = discontinuity ? 0 : progress + elapsed;
                if (progress > 0 && coreStreamAttempt) {
                    if (droppedHttp) coreStreamAttempt.bookmark(next);
                    coreStreamAttempt.progress(progress >= 10);
                }
            } else {
                progress = 0;
                if (now - stalled >= 30000 && coreStreamAttempt) {
                    if (!coreStreamAttempt.state().pending) {
                        coreStreamFailure(
                            "network",
                            undefined,
                            _corePendingSeekPosition !== null
                                ? _corePendingSeekPosition
                                : media.readyState > 0 && isFinite(next)
                                  ? next
                                  : droppedHttp
                                    ? undefined
                                    : position
                        );
                    }
                    stalled = now;
                }
            }
            // Commands and native events can begin and end between samples.
            // Credit resumes only after observing a fresh uninterrupted interval.
            interrupted = false;
            seekRevision = _coreSeekRevision;
            pauseRevision = _corePauseRevision;
            if (
                !cancelled &&
                session === _playSession &&
                !media.ended &&
                coreStreamAttempt &&
                !coreStreamAttempt.state().terminal
            )
                timer = setTimeout(tick, 1000);
        }
        timer = setTimeout(tick, 1000);
    }
    var start = function (): void {
        if (session !== _playSession || (streamOwner && !streamOwner.active()))
            return;
        var currentRevision = ++revision;
        var settled = false;
        var ready = function (playbackUrl: string): void {
            if (
                session !== _playSession ||
                currentRevision !== revision ||
                (streamOwner && !streamOwner.active())
            )
                return;
            settled = true;
            coreSourcePreparationCancel = null;
            if (observe) {
                observe();
                observe = undefined;
            }
            var localTransport = coreCall(
                (window as any).__ottLocalMedia,
                "playbackTransport",
                [url],
                3
            );
            var localFile = !!(
                (window as any).__ottLocalMedia &&
                (window as any).__ottLocalMedia.isPlaybackUrl(url) &&
                localTransport !== "stream" &&
                !coreCompat(url)
            );
            if (localFile)
                coreCall(
                    (window as any).__ottLocalMedia,
                    "warmDiagnostics",
                    [url],
                    3
                );
            startCorePlayback(
                playbackUrl,
                position,
                session,
                url,
                transport === "file" ||
                    (transport !== "stream" &&
                        localTransport !== "stream" &&
                        (transient || plexHint === "file" || localFile)),
                (!transient && plexHint === "mse") || !!coreCompat(url),
                false,
                liveShownHint,
                metadata
            );
            if (
                localFile &&
                !transient &&
                session === _playSession &&
                currentRevision === revision &&
                (!streamOwner || streamOwner.active())
            )
                watchLocal();
        };
        function prepare(resolved: string): void {
            if (
                session !== _playSession ||
                currentRevision !== revision ||
                (streamOwner && !streamOwner.active())
            )
                return;
            if (!coreDeviceEffects.prepareSource) {
                ready(resolved);
                return;
            }
            var cancel = coreDeviceEffects.prepareSource(
                resolved,
                ready,
                function () {
                    if (
                        session !== _playSession ||
                        currentRevision !== revision
                    )
                        return;
                    settled = true;
                    coreSourcePreparationCancel = null;
                    coreStreamFailure("auth");
                }
            );
            if (!settled && typeof cancel === "function")
                coreSourcePreparationCancel = cancel;
        }
        var companion = (window as any).__ottMediaCompanion;
        if (companion && companion.isSource(url)) {
            releaseCoreCompanion();
            coreCompanionPreparing = true;
            var feedback = (window as any).__ottPlaybackFeedback;
            if (feedback) feedback.prepare((window as any).forcePlay === false);
            coreCompanionRelease = companion.resolve(
                url,
                function (
                    resolved: string | null,
                    resolvedTransport?: MediaSourceTransport
                ) {
                    if (
                        session !== _playSession ||
                        currentRevision !== revision ||
                        (streamOwner && !streamOwner.active())
                    )
                        return;
                    coreCompanionPreparing = false;
                    transport = resolvedTransport;
                    if (resolved) {
                        if (feedback)
                            feedback.begin(
                                (window as any).forcePlay === false,
                                false,
                                coreNormalizedTimeout(resolved)
                            );
                        prepare(resolved);
                    } else {
                        coreStreamFailure("network");
                        if (!coreStreamAttempt && feedback)
                            feedback.fail("network");
                    }
                }
            );
        } else if (url.indexOf("ottplay-stalker:") === 0 || coreCompat(url)) {
            var driver = (window as any).__ottActiveProviderDriver;
            if (!driver || !driver.resolveStream) {
                coreStreamFailure("auth");
                return;
            }
            var resolving = true;
            var cancelResolve = driver.resolveStream(
                url,
                function (resolved: string | null) {
                    resolving = false;
                    if (
                        session !== _playSession ||
                        currentRevision !== revision
                    )
                        return;
                    coreSourcePreparationCancel = null;
                    if (resolved) prepare(resolved);
                    else coreStreamFailure("auth");
                }
            );
            if (resolving) coreSourcePreparationCancel = cancelResolve;
        } else prepare(url);
    };
    var streamPolicy = transient ? null : (window as any).__ottStreamPolicy;
    var streamOwner = streamPolicy && streamPolicy.capture();
    coreStreamAttempt = transient
        ? null
        : createCoreStreamAttempt(
              session,
              sourceUrl,
              function (next: string, savedPosition?: number) {
                  if (
                      session !== _playSession ||
                      !retryCurrent() ||
                      (localRetryIntent && !localRetryIntent())
                  )
                      return;
                  var resumePosition =
                      _corePendingSeekPosition !== null
                          ? _corePendingSeekPosition
                          : savedPosition;
                  revision++;
                  retireCompatibility();
                  if (
                      session !== _playSession ||
                      !retryCurrent() ||
                      (localRetryIntent && !localRetryIntent())
                  )
                      return;
                  cancelCoreSourcePreparation();
                  cancelCoreAutoPlayback();
                  cancelCoreNativeHls();
                  cancelCoreSeek();
                  coreNativeAttached = false;
                  if (hlsInstance) {
                      hlsInstance.destroy();
                      hlsInstance = null;
                      initialHlsBufferPolicy = null;
                  }
                  destroyCoreShaka();
                  if (video) {
                      // Read before destroy(): decoder teardown may reset currentTime.
                      // Live endpoints always start at their own live edge.
                      if (droppedHttp || !streamOwner || !streamOwner.live)
                          position =
                              resumePosition !== undefined
                                  ? resumePosition
                                  : position;
                      else if (resumePosition && resumePosition > 0)
                          liveShownHint = resumePosition;
                      video.pause();
                      // Shaka must finish its own pending MediaSource transition.
                      if (!_coreShakaTeardown) video.removeAttribute("src");
                  }
                  transport = undefined;
                  url = next;
                  // Preserve Auto's native->hls.js fallback decision across
                  // source retries. Resetting it here can loop a Tauri/WKWebView
                  // stream that decodes but drops all native frames back into
                  // the same broken native path after hls.js exhausts recovery.
                  if (
                      playerMode !== 3 ||
                      getDefaultPlayerMode() !== 3 ||
                      transient
                  )
                      _coreAutoHlsUsed = false;
                  if (_coreShakaTeardown) {
                      if (session === _playSession)
                          _coreShakaTeardown.resume = start;
                  } else start();
              },
              retryCurrent,
              captureLocalRetryIntent,
              notify,
              droppedHttp,
              function (): boolean {
                  if (session !== _playSession || !hlsInstance) return false;
                  try {
                      // Recover in place: keep the picture where it is. An
                      // argument-less startLoad() re-applies the live sync
                      // position, which replays already shown seconds.
                      var shown = video ? video.currentTime : 0;
                      hlsInstance.startLoad(coreRecoveryStartPosition(shown));
                      return true;
                  } catch (_) {
                      return false;
                  }
              },
              droppedHttp ? position : undefined
          );
    if (_coreShakaTeardown) {
        if (session === _playSession) _coreShakaTeardown.resume = start;
    } else start();
    window.playType = window.playType ?? 0;
    window.playTime = window.playTime ?? 0;
}

/** The registered normalization routes require separate rendition playback. */
function coreNormalizedMse(url: string): boolean {
    try {
        // RegExp stringifies the parsed URL; only empty query/fragment suffixes are allowed.
        return /^https?:\/\/[^@/?#]+\/normalize\/(?:play\/[\w-]{1,64}\/[\w-]{32,128}\/|lease\/[\da-f]{32}\/[\da-f]{32}\/)master\.m3u8\??#?$/.test(
            new URL(url) as unknown as string
        );
    } catch (error) {
        return false;
    }
}
/** Only registered preparation routes extend the initial loading deadline. */
function coreNormalizedTimeout(url: string): number {
    if (coreCompat(url)) return 35000;
    return coreNormalizedMse(url) && url.indexOf("/play/") > 0 ? 75000 : 0;
}
function coreHlsConfig(config: any, url: string): any {
    var timeout = coreNormalizedTimeout(url);
    if (timeout) config.manifestLoadingTimeOut = timeout;
    return config;
}
/**
 * A provider-declared header: a lowercased RFC 7230 token. Transport fields
 * (host, content-length, accept-encoding, hop-by-hop) are refused by the native
 * relay, the only transport that transmits a declared header to a provider.
 */
function corePlaybackHeaderName(value: any): string {
    var key = String(value || "")
        .trim()
        .toLowerCase()
        .replace(/^http-/, "");
    if (key === "user-agent") return "User-Agent";
    if (key === "referer" || key === "referrer") return "Referer";
    if (key === "origin") return "Origin";
    return /^[a-z0-9_-]+$/.test(key) ? key : "";
}
function corePlaybackUrl(value: any): string {
    if (typeof value !== "string") return "";
    var text = value.trim();
    if (!text || text.length > 8192) return "";
    if (/[\x00-\x20\x7f]/.test(text)) return "";
    if (!/^https?:\/\/[^/?#]+/i.test(text)) return "";
    return text;
}
function corePlaybackHeaderValue(name: string, value: any): string {
    if (typeof value !== "string") return "";
    var text = value.trim();
    if (
        text.length >= 2 &&
        ((text.charAt(0) === '"' && text.charAt(text.length - 1) === '"') ||
            (text.charAt(0) === "'" && text.charAt(text.length - 1) === "'"))
    )
        text = text.slice(1, -1).trim();
    if (!text || text.length > 2048) return "";
    if (/[\x00-\x1f\x7f]/.test(text)) return "";
    if (name === "Origin" || name === "Referer") return corePlaybackUrl(text);
    return text;
}
function coreSanitizePlaybackHeaders(value: any): any {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
    var result: any = null;
    var keys = Object.keys(value).slice(0, 32);
    for (var i = 0; i < keys.length; i++) {
        var name = corePlaybackHeaderName(keys[i]);
        if (!name) continue;
        if (result && Object.prototype.hasOwnProperty.call(result, name))
            continue;
        var text = corePlaybackHeaderValue(name, value[keys[i]]);
        if (!text) continue;
        if (!result) result = {};
        result[name] = text;
    }
    return result;
}
function coreSanitizePlaybackKeys(value: any): any {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
    var names = Object.keys(value);
    if (names.length > 64) return null;
    var result: any = {};
    for (var i = 0; i < names.length; i++) {
        var kid = String(names[i]).trim();
        var key =
            typeof value[names[i]] === "string" ? value[names[i]].trim() : "";
        if (!/^[0-9a-f]{32}$/i.test(kid) || !/^[0-9a-f]{32}$/i.test(key))
            return null;
        result[kid.toLowerCase()] = key.toLowerCase();
    }
    return result;
}
function coreSanitizePlaybackClearKey(value: any): any {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
    if (value.clearKey && typeof value.clearKey === "object")
        value = value.clearKey;
    else if (value.clearkey && typeof value.clearkey === "object")
        value = value.clearkey;
    var rawKeys =
        value.keys !== undefined
            ? value.keys
            : value.keyids !== undefined
              ? value.keyids
              : undefined;
    var keys: any = null;
    if (rawKeys !== undefined) {
        keys = coreSanitizePlaybackKeys(rawKeys);
        if (!keys) return null;
    }
    var rawLicense =
        value.licenseUrl !== undefined
            ? value.licenseUrl
            : value.license_url !== undefined
              ? value.license_url
              : value.server_url !== undefined
                ? value.server_url
                : value.url !== undefined
                  ? value.url
                  : "";
    var licenseUrl = "";
    if (rawLicense !== "" && rawLicense !== null && rawLicense !== undefined) {
        licenseUrl = corePlaybackUrl(rawLicense);
        if (!licenseUrl) return null;
    }
    if (!keys && !licenseUrl) return null;
    var result: any = {};
    if (keys) result.keys = keys;
    if (licenseUrl) result.licenseUrl = licenseUrl;
    return result;
}
function coreSanitizePlaybackMetadata(value: any): any {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
    var headers = coreSanitizePlaybackHeaders(
        value.headers !== undefined
            ? value.headers
            : value.requestHeaders !== undefined
              ? value.requestHeaders
              : value.__ottRequestHeaders !== undefined
                ? value.__ottRequestHeaders
                : value.httpHeaders
    );
    var drmSource =
        value.clearKey !== undefined
            ? value.clearKey
            : value.clearkey !== undefined
              ? value.clearkey
              : value.__ottClearKey !== undefined
                ? value.__ottClearKey
                : value.__ottDrm !== undefined
                  ? value.__ottDrm
                  : value.drm;
    var clearKey = coreSanitizePlaybackClearKey(drmSource);
    if (!headers && !clearKey) return null;
    var result: any = {};
    if (headers) result.headers = headers;
    if (clearKey) result.clearKey = clearKey;
    return result;
}
function coreResolvePlaybackMetadata(url: string, provided?: any): any {
    if (provided !== undefined) return coreSanitizePlaybackMetadata(provided);
    var metadata: any;
    try {
        var host = window as any;
        var api = host.__ottM3uMetadata;
        if (api && typeof api.resolve === "function") {
            metadata = coreSanitizePlaybackMetadata(api.resolve(url));
            if (metadata) return metadata;
        }
        var registry = host.__ottPlaybackMetadata;
        if (
            registry &&
            typeof registry === "object" &&
            Object.prototype.hasOwnProperty.call(registry, url)
        ) {
            metadata = coreSanitizePlaybackMetadata(registry[url]);
            if (metadata) return metadata;
        }
        var channels = host.channels;
        if (channels && typeof channels === "object") {
            var currentId = host.curList && host.curList[host.primaryIndex];
            if (currentId !== undefined && channels[currentId]) {
                var currentRow = channels[currentId];
                if (
                    currentRow.url === url ||
                    currentRow.cmd === url ||
                    currentRow.stream_url === url
                ) {
                    metadata = coreSanitizePlaybackMetadata(currentRow);
                    if (metadata) return metadata;
                }
            }
            var ids = Object.keys(channels);
            if (ids.length > 20000) ids = ids.slice(0, 20000);
            for (var i = 0; i < ids.length; i++) {
                var row = channels[ids[i]];
                if (
                    row &&
                    (row.url === url ||
                        row.cmd === url ||
                        row.stream_url === url)
                ) {
                    metadata = coreSanitizePlaybackMetadata(row);
                    if (metadata) return metadata;
                }
            }
        }
    } catch (_) {}
    return null;
}
/** Browser engines cannot override these forbidden request headers. */
function corePlaybackEngineHeaders(headers: any): any {
    if (!headers || typeof headers !== "object") return null;
    var result: any = null;
    var unsupported: string[] = [];
    Object.keys(headers).forEach(function (name) {
        if (name === "Origin" || name === "Referer") {
            if (unsupported.indexOf(name) < 0) unsupported.push(name);
            return;
        }
        if (!result) result = {};
        result[name] = headers[name];
    });
    if (unsupported.length) {
        try {
            console.warn(
                "[Playback] Browser playback cannot override " +
                    unsupported.join(", ") +
                    " request headers; use a native or proxy transport for these playlist headers."
            );
        } catch (_) {}
    }
    return result;
}
function coreApplyPlaybackHeadersToXhr(xhr: any, headers: any): void {
    if (!xhr || !headers || typeof xhr.setRequestHeader !== "function") return;
    Object.keys(headers).forEach(function (name) {
        xhr.setRequestHeader(name, headers[name]);
    });
}
function coreApplyPlaybackHeadersToShaka(player: any, headers: any): void {
    if (!player || !headers) return;
    try {
        var engine =
            typeof player.getNetworkingEngine === "function"
                ? player.getNetworkingEngine()
                : player.networkingEngine;
        if (!engine || typeof engine.registerRequestFilter !== "function")
            return;
        engine.registerRequestFilter(function (_type: any, request: any) {
            if (!request || typeof request !== "object") return;
            if (!request.headers || typeof request.headers !== "object")
                request.headers = {};
            Object.keys(headers).forEach(function (name) {
                request.headers[name] = headers[name];
            });
        });
    } catch (_) {}
}
function coreShakaDrmConfig(metadata: any): any {
    if (!metadata || !metadata.clearKey) return null;
    var clearKey = metadata.clearKey;
    var keys = clearKey.keys;
    var licenseUrl = clearKey.licenseUrl;
    var drm: any = null;
    if (keys && Object.keys(keys).length) {
        drm = { clearKeys: {} };
        Object.keys(keys).forEach(function (kid) {
            drm.clearKeys[kid] = keys[kid];
        });
    }
    if (licenseUrl) {
        if (!drm) drm = {};
        drm.servers = {};
        drm.servers["org.w3.clearkey"] = licenseUrl;
    }
    return drm;
}
/**
 * Start main-video playback using hls.js, Shaka, or native HTML5.
 * Configure transport, resume seeking, and session-scoped Auto HLS fallback.
 *
 * @param url - Prepared media URL to load.
 * @param position - Optional playback start offset in seconds.
 * @param session - Playback session identifier used to ignore stale callbacks.
 * @param originalUrl - Original stream URL retained for recovery.
 * @param nativeFile - Use native playback for a prepared local file.
 * @param forceMse - Prefer hls.js when Media Source Extensions are supported.
 */
function startCorePlayback(
    url: string,
    position: number | undefined,
    session: number,
    originalUrl: string = url,
    nativeFile = false,
    forceMse = false,
    engineLoaded = false,
    liveShown = 0,
    playbackMetadata?: any
): void {
    forceMse = forceMse || (!nativeFile && coreNormalizedMse(originalUrl));
    var playbackMeta = coreResolvePlaybackMetadata(
        originalUrl || url,
        playbackMetadata
    );
    // An engine replacement must not inherit the previous start gate.
    cancelCoreStartGate();
    if (video) {
        if ((video as any).__ottReveal) {
            (video as any).__ottReveal();
            (video as any).__ottReveal = null;
        }
        if (video.style) video.style.visibility = "hidden";
    }
    if (coreCompat(url)) (window as any).__ottCoreCompatibilityUrl = url;
    if (
        !engineLoaded &&
        !nativeFile &&
        !(
            (window as any).ottplayDemoActive === true &&
            /\/demo\/pattern\.mp4(?:[?#]|$)/i.test(url)
        )
    ) {
        var requestedPreference = playerMode;
        var requestedMode = forceMse
            ? 1
            : playerMode === 3
              ? _coreAutoHlsUsed
                  ? 1
                  : coreAutoMode(url, video)
              : playerMode;
        var engine =
            requestedMode === 1 ? "hls" : requestedMode === 2 ? "shaka" : "";
        if (
            engine &&
            typeof (window as any).__ottLoadMediaEngine === "function"
        ) {
            var attempt = _coreNativeAttempt;
            loadCoreMediaEngine(engine, function (ok) {
                if (session !== _playSession || attempt !== _coreNativeAttempt)
                    return;
                if (
                    !ok &&
                    (engine === "shaka" ||
                        !video ||
                        !video.canPlayType("application/vnd.apple.mpegurl"))
                ) {
                    coreStreamFailure("network", undefined, position);
                    return;
                }
                startCorePlayback(
                    url,
                    position,
                    session,
                    originalUrl,
                    nativeFile,
                    forceMse,
                    requestedPreference === playerMode,
                    liveShown,
                    playbackMeta
                );
            });
            return;
        }
    }
    if (video && typeof video.addEventListener === "function") {
        var revealMedia = video;
        var revealVideo = function (): void {
            if (session !== _playSession) return;
            if (revealMedia.style) revealMedia.style.visibility = "";
            if ((revealMedia as any).__ottReveal === revealVideo)
                (revealMedia as any).__ottReveal = null;
            revealMedia.removeEventListener("loadeddata", revealVideo);
        };
        revealMedia.addEventListener("loadeddata", revealVideo);
        (revealMedia as any).__ottReveal = function (): void {
            revealMedia.removeEventListener("loadeddata", revealVideo);
        };
    }
    countCoreAttempt(session, "engineStarts");
    cancelCoreNativeHls();
    _coreHlsBitrate = null;
    resetCoreNativeBitrate();
    forceMse = forceMse && typeof Hls !== "undefined" && Hls.isSupported();
    var auto =
        !nativeFile &&
        !forceMse &&
        playerMode === 3 &&
        getDefaultPlayerMode() === 3;
    var mode = forceMse
        ? 1
        : auto
          ? _coreAutoHlsUsed
              ? 1
              : coreAutoMode(url, video)
          : playerMode;
    // Decode-fail: try hls.js first, drop failing level, recover once; native only if Safari
    // Demo includes an MP4 as well as HLS. HLS auto-selection must not send
    // the MP4 into the manifest loader, or alter the saved engine preference.
    var _forceNative =
        nativeFile ||
        ((window as any).ottplayDemoActive === true &&
            /\/demo\/pattern\.mp4(?:[?#]|$)/i.test(url));
    var _pm =
        mode === 1 &&
        !_forceNative &&
        typeof Hls !== "undefined" &&
        Hls.isSupported()
            ? "hls.js"
            : mode === 2 && !_forceNative
              ? "shaka"
              : "html5";
    var useHls =
        mode === 1 &&
        !_forceNative &&
        typeof Hls !== "undefined" &&
        Hls.isSupported();
    _corePlaybackMode = useHls ? 1 : mode === 2 && !_forceNative ? 2 : 0;
    coreDiag(
        "engine",
        _pm +
            " pref=" +
            playerMode +
            " auto=" +
            auto +
            " pos=" +
            (position || 0),
        url
    );
    coreNativeAttached = false;
    var streamPolicy = (window as any).__ottStreamPolicy;
    var limits = streamPolicy
        ? streamPolicy.begin(_pm, _corePlaybackMode !== 0)
        : { maxBitrate: 0, maxHeight: 0 };
    var owner = streamPolicy && streamPolicy.capture();
    // A stream is live unless the caller asked for a positive archive offset.
    var coreLive = owner ? !!owner.live : !(position && position > 0);
    // Only HLS live streams gate the first frame; MP4/MPD keep immediate play().
    // The hls.js engine already proves HLS, including proxy URLs without an
    // .m3u8 suffix or MAG gateways that carry it in the query string.
    var coreLiveHls = coreLive && useHls && !nativeFile;
    var bufferPolicy = coreBufferPolicy(
        window,
        url,
        originalUrl,
        coreBufferPreference(),
        owner ? owner.live : !(position && position > 0)
    );
    // Diagnostics contain only policy values, never a media URL or credentials.
    (window as any).__ottBufferPolicy = bufferPolicy;
    if (useHls) {
        var startHls = function (playbackUrl: string): void {
            // #167 retry caps are archive-only: live FHD fragments are large and a
            // single timeout was aborting the stream (then video error 3 DECODE).
            var _isArchive =
                (position && position > 0) ||
                (typeof window.playType === "number" && window.playType > 0);
            var hlsConfig: any = {
                backBufferLength: bufferPolicy.hls.backBufferLength,
                capLevelToPlayerSize: false,
                enableWorker: true,
                lowLatencyMode: false,
                maxBufferLength: bufferPolicy.hls.maxBufferLength,
                maxBufferSize: bufferPolicy.hls.maxBufferSize,
                maxMaxBufferLength: bufferPolicy.hls.maxMaxBufferLength,
                overrideNative: false,
                startLevel: -1,
            };
            if (playbackUrl === url && playbackMeta && playbackMeta.headers) {
                var hlsHeaders = corePlaybackEngineHeaders(
                    playbackMeta.headers
                );
                if (hlsHeaders) {
                    hlsConfig.xhrSetup = function (xhr: any): void {
                        coreApplyPlaybackHeadersToXhr(xhr, hlsHeaders);
                    };
                }
            }
            if (limits.maxHeight || limits.maxBitrate)
                hlsConfig.autoStartLoad = false;
            // HLS owns the initial seek after its first fragment is buffered.
            // Seeking at manifest/metadata time can stall WebKit's MSE decoder.
            if (position && isFinite(position) && position > 0)
                hlsConfig.startPosition = position;
            if (_isArchive) {
                hlsConfig.fragLoadingMaxRetry = 1;
                hlsConfig.levelLoadingMaxRetry = 1;
                hlsConfig.manifestLoadingMaxRetry = 1;
            } else if (owner && owner.live) {
                // Make the live start position explicit instead of inheriting a
                // version-dependent library default: settle two target durations
                // behind the edge and bound how far latency may drift. After a
                // native attempt already showed the edge, one duration avoids
                // replaying the seconds the viewer has just seen.
                hlsConfig.liveSyncDurationCount = coreLiveSyncCount(liveShown);
                hlsConfig.liveMaxLatencyDurationCount = 4;
            }
            // hls.js reports a live playlist that stopped advancing only when this
            // threshold is finite; its default Infinity never fires, so a frozen
            // playlist would keep reloading the same stale level details.
            if (coreLive && !_isArchive)
                hlsConfig.liveMaxUnchangedPlaylistRefresh = 4;
            hlsInstance = new Hls(coreHlsConfig(hlsConfig, originalUrl));
            hlsInstance.__ottPerfErrors = true;
            initialHlsBufferPolicy =
                snapshotInitialHlsBufferPolicy(hlsInstance);
            reportCorePerformance();
            var playbackHls = hlsInstance;
            var currentHls = function (): boolean {
                return session === _playSession && hlsInstance === playbackHls;
            };
            var livePlaylistTimer: any = null;
            var livePlaylistNudges = -1;
            var clearLivePlaylistWait = function (): void {
                if (livePlaylistTimer !== null) clearTimeout(livePlaylistTimer);
                livePlaylistTimer = null;
                livePlaylistNudges = -1;
            };
            var detachHls = function (): void {
                if (!currentHls()) return;
                clearLivePlaylistWait();
                if (_r) _r.cancel();
                _r = null;
                hlsInstance = null;
                initialHlsBufferPolicy = null;
                playbackHls.destroy();
            };
            var failHls = function (
                kind: string,
                status?: number,
                position?: number
            ): void {
                // Failure observers can synchronously stop or replace this source.
                coreStreamFailure(kind, status, position);
                detachHls();
            };
            var scheduleLivePlaylistNudge = function (): void {
                livePlaylistTimer = setTimeout(function (): void {
                    livePlaylistTimer = null;
                    if (!currentHls() || livePlaylistNudges < 0) return;
                    if (
                        livePlaylistNudges >= 6 ||
                        (video &&
                            !video.paused &&
                            video.readyState < 3 &&
                            video.currentTime > 0 &&
                            !coreBufferedAtCursor(video))
                    ) {
                        clearLivePlaylistWait();
                        failHls("live-reset");
                        return;
                    }
                    livePlaylistNudges++;
                    try {
                        // Reload only the playlist: hls.startLoad() also
                        // restarts the stream controller and aborts active
                        // fragment downloads.
                        var level = playbackHls.levelController;
                        if (level && typeof level.startLoad === "function")
                            level.startLoad();
                        else
                            playbackHls.startLoad(
                                coreRecoveryStartPosition(
                                    video ? video.currentTime : 0
                                )
                            );
                    } catch (_) {
                        clearLivePlaylistWait();
                        failHls("live-reset");
                        return;
                    }
                    scheduleLivePlaylistNudge();
                }, 2000);
            };
            var bitrateMeter = createCoreHlsBitrateMeter();
            _coreHlsBitrate = bitrateMeter;
            hlsInstance.on(
                Hls.Events.FRAG_LOADED,
                function (_event: any, data: any) {
                    if (!currentHls()) return;
                    bitrateMeter.add(data);
                }
            );
            hlsInstance.on(Hls.Events.FRAG_BUFFERED, function () {
                if (!currentHls()) return;
                var gateCheck = (window as any).__ottCoreStartGateCheck;
                if (gateCheck) gateCheck();
            });
            hlsInstance.on(
                Hls.Events.LEVEL_UPDATED,
                function (_event: any, data: any) {
                    if (!currentHls()) return;
                    var details = data && data.details;
                    if (details && details.misses === 0)
                        clearLivePlaylistWait();
                }
            );
            if (
                window.__ottDebug &&
                window.__ottDebug.enabled &&
                typeof window.__ottDebug.attachHls === "function"
            ) {
                window.__ottDebug.attachHls(hlsInstance);
            }
            var recovery = new window.OttPlayCore.PlaybackRecovery(2);
            hlsInstance.loadSource(playbackUrl);
            hlsInstance.attachMedia(video);
            hlsInstance.on(Hls.Events.ERROR, function (_event: any, data: any) {
                if (!currentHls()) return;
                // Record while this owner still exists: failure can dispose it synchronously.
                reportCorePerformance(undefined, data);
                if (!currentHls()) return;
                coreDiag(
                    "hls",
                    String(data && data.type) +
                        "/" +
                        String(data && data.details) +
                        (data && data.fatal ? " FATAL" : "") +
                        (data && data.response
                            ? " http=" + data.response.code
                            : "")
                );
                var det = String((data && data.details) || "");
                // A live provider may restart its encoder: the playlist freezes,
                // empties or rewinds its media sequence. hls.js reports a frozen
                // live playlist non-fatally and never promotes it, so this must
                // run before the fatal-only routing below. A frozen alternate
                // rendition must not tear down healthy main video.
                var trackPlaylist =
                    data.parent === "audio" || data.parent === "subtitle";
                if (
                    det === "playlistUnchangedError" &&
                    coreLive &&
                    !_isArchive &&
                    !trackPlaylist
                ) {
                    // A momentarily unchanged live playlist is not an encoder
                    // restart: keep the current engine and its buffer playing
                    // while nudging hls.js to reload the playlist. Reset only
                    // after a bounded grace or when the buffer runs dry.
                    if (livePlaylistNudges < 0) {
                        livePlaylistNudges = 0;
                        scheduleLivePlaylistNudge();
                    }
                    return;
                }
                if (data.fatal) {
                    countCoreAttempt(session, "fatalErrors");
                    if (!currentHls()) return;
                    console.error(
                        "[HLS] fatal error:",
                        data.type,
                        data.details
                    );
                    var httpStatus =
                        data.response && Number(data.response.code);
                    if (httpStatus === 401 || httpStatus === 403) {
                        failHls("auth", httpStatus);
                        return;
                    }
                    if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                        if (coreStreamAttempt && !coreStreamAttempt.loading())
                            return;
                        if (!currentHls()) return;
                        // Recovery reattaches media and may reset currentTime.
                        // Preserve pending user seeks before sampling the decoder.
                        if (playbackHls.hasEnoughToStart && !_corePendingSeek)
                            playbackHls.config.startPosition =
                                video!.currentTime;
                        var lvls = playbackHls.levels || [];
                        var failed =
                            data.frag && typeof data.frag.level === "number"
                                ? data.frag.level
                                : typeof data.level === "number"
                                  ? data.level
                                  : playbackHls.currentLevel;
                        if (lvls.length > 1 && failed > 0) {
                            var cap = failed - 1;
                            playbackHls.autoLevelCapping = cap;
                            if (!currentHls()) return;
                            if (typeof playbackHls.removeLevel === "function") {
                                playbackHls.removeLevel(failed);
                                if (!currentHls()) return;
                                playbackHls.startLoad(
                                    _corePendingSeek ||
                                        !playbackHls.hasEnoughToStart
                                        ? playbackHls.config.startPosition
                                        : -1
                                );
                                return;
                            }
                            playbackHls.currentLevel = cap;
                            if (!currentHls()) return;
                        }
                        if (recovery.media()) {
                            cancelCoreSeek();
                            playbackHls.recoverMediaError();
                            if (
                                currentHls() &&
                                playbackHls.config.startPosition >= 0
                            )
                                playbackHls.startLoad(
                                    playbackHls.config.startPosition
                                );
                        } else {
                            // Chrome/Edge MSE cannot play HLS natively. Setting
                            // video.src to an .m3u8 only yields SRC_NOT_SUPPORTED
                            // and hides the real cause (often mp2/ac3 audio on
                            // "HD Orig" streams — use remuxed "HD" / AAC instead).
                            var canNative = false;
                            try {
                                canNative = !!(
                                    video &&
                                    typeof video.canPlayType === "function" &&
                                    video.canPlayType(
                                        "application/vnd.apple.mpegurl"
                                    )
                                );
                            } catch (_e) {
                                canNative = false;
                            }
                            // destroy() clears currentTime. Preserve the requested/resumed
                            // VOD position before moving from MSE to native HLS.
                            var nativePosition =
                                playbackHls.config.startPosition;
                            var failedPosition =
                                video && video.readyState > 0
                                    ? video.currentTime
                                    : nativePosition;
                            // Auto already tried native. Never loop back to the
                            // decoder that silently dropped this stream's video.
                            if (
                                canNative &&
                                !auto &&
                                !limits.maxHeight &&
                                !limits.maxBitrate
                            ) {
                                detachHls();
                                if (session !== _playSession) return;
                                _corePlaybackMode = 0;
                                coreDiag(
                                    "native-fallback",
                                    "hls.js media error"
                                );
                                countCoreAttempt(session, "nativeFallbacks");
                                countCoreAttempt(session, "engineStarts");
                                if (session !== _playSession) return;
                                if (streamPolicy)
                                    streamPolicy.begin("html5", false);
                                if (session !== _playSession) return;
                                video!.src = url;
                                if (session === _playSession)
                                    coreNativeAttached = true;
                                if (nativePosition > 0)
                                    seekCoreMedia(nativePosition, session);
                                if ((window as any).forcePlay !== false) {
                                    if (owner && owner.live && video)
                                        playCoreMediaWhenReady(
                                            video,
                                            session,
                                            1
                                        );
                                    else playCoreMedia(video!);
                                }
                            } else {
                                failHls(
                                    "decode",
                                    undefined,
                                    failedPosition >= 0
                                        ? failedPosition
                                        : undefined
                                );
                            }
                        }
                    } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                        // levelParsingError / manifest parse are not transient —
                        // startLoad() would loop forever (no-EPG archive bad URL,
                        // purged segments, proxy HTML error pages).
                        // A live provider may restart its encoder: the playlist's
                        // media sequence jumps and hls.js rejects the merge, or a
                        // live playlist empties. startLoad() keeps the stale level
                        // details and fails again, so let the bounded outer retry
                        // recreate the engine at the live edge.
                        if (
                            coreLive &&
                            !_isArchive &&
                            (det === "levelParsingError" ||
                                det === "levelEmptyError")
                        ) {
                            failHls("live-reset", httpStatus);
                        } else if (
                            // startLoad resumes level/fragment controllers, but cannot
                            // fetch a manifest that never loaded. Let the bounded outer
                            // source retry create a fresh loader instead of waiting forever.
                            det === "manifestLoadError" ||
                            det === "manifestLoadTimeOut" ||
                            !recovery.network(det)
                        ) {
                            failHls(
                                window.OttPlayCore.playbackParsingFailure(det)
                                    ? "parse"
                                    : "network",
                                httpStatus
                            );
                        } else {
                            playbackHls.startLoad(
                                _corePendingSeek ||
                                    !playbackHls.hasEnoughToStart
                                    ? playbackHls.config.startPosition
                                    : -1
                            );
                        }
                    } else {
                        failHls("decode");
                    }
                }
            });
            hlsInstance.on(Hls.Events.MANIFEST_PARSED, function () {
                if (!currentHls()) return;
                if (streamPolicy && !streamPolicy.hls(playbackHls, limits)) {
                    failHls("quality");
                    return;
                }
                if (limits.maxHeight || limits.maxBitrate)
                    playbackHls.startLoad(
                        position && isFinite(position) && position > 0
                            ? position
                            : -1
                    );
                if ((window as any).forcePlay !== false) {
                    if (
                        coreLiveHls &&
                        coreLiveStartGate() &&
                        !_isArchive &&
                        video
                    )
                        playCoreMediaWhenReady(video, session, 2);
                    else playCoreMedia(video!);
                }
            });
            hlsInstance.on(
                Hls.Events.AUDIO_TRACKS_UPDATED,
                function (_e: any, d: any) {
                    if (!currentHls()) return;
                    applyChannelPreference("aAudios", function (i: number) {
                        if (hlsInstance) hlsInstance.audioTrack = i;
                    });
                    if (typeof (window as any).refreshAudioBadge === "function")
                        (window as any).refreshAudioBadge();
                }
            );
            hlsInstance.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, function () {
                if (!currentHls()) return;
                setSubtitleTrack();
            });
            applyChannelPreference("aSubs", setSubtitleTrack);
        };
        if (/^http:/.test(url))
            _r = createNativeHlsTransport(url, {
                active: function (): boolean {
                    return session === _playSession;
                },
                failed: startHls.bind(null, url),
                meta: playbackMeta,
                ready: startHls,
            });
        _r || startHls(url);
    } else if (
        mode === 2 &&
        !_forceNative &&
        typeof shaka !== "undefined" &&
        shaka.Player &&
        shaka.Player.isBrowserSupported()
    ) {
        var modernShaka = !!(window as any).__ottNativeRuntime;
        var playbackShaka = modernShaka
            ? new shaka.Player()
            : new shaka.Player(video);
        window.player = playbackShaka;
        if (typeof playbackShaka.configure === "function") {
            var shakaConfig: any = {
                restrictions: {
                    maxBandwidth: limits.maxBitrate || Infinity,
                    maxHeight: limits.maxHeight || Infinity,
                },
                streaming: bufferPolicy.shaka,
            };
            var shakaDrm = coreShakaDrmConfig(playbackMeta);
            if (shakaDrm) shakaConfig.drm = shakaDrm;
            playbackShaka.configure(shakaConfig);
        }
        if (playbackMeta && playbackMeta.headers) {
            var shakaHeaders = corePlaybackEngineHeaders(playbackMeta.headers);
            if (shakaHeaders)
                coreApplyPlaybackHeadersToShaka(playbackShaka, shakaHeaders);
        }
        var restoringTracks = false;
        var restoreTracks = function (): void {
            if (
                restoringTracks ||
                session !== _playSession ||
                window.player !== playbackShaka
            )
                return;
            restoringTracks = true;
            setSubtitleTrack(undefined, true);
            setSubtitleTrack();
            restoringTracks = false;
            if (typeof (window as any).refreshAudioBadge === "function")
                (window as any).refreshAudioBadge();
        };
        var loaded = function (): void {
            restoreTracks();
            if (
                session === _playSession &&
                window.player === playbackShaka &&
                (window as any).forcePlay !== false
            ) {
                playCoreMedia(video!);
            }
        };
        var failed = function (error: unknown): void {
            if (session !== _playSession || window.player !== playbackShaka)
                return;
            console.error("[Shaka] load failed:", error);
            var detail: any = error;
            if (detail && (detail.code === 7000 || detail.code === 7001))
                return;
            var status =
                detail && detail.code === 1001 && detail.data
                    ? Number(detail.data[1])
                    : undefined;
            coreStreamFailure(
                detail && detail.code === 4012
                    ? "quality"
                    : detail && detail.category === 1
                      ? "network"
                      : detail && detail.category === 6
                        ? "drm"
                        : "decode",
                status
            );
        };
        if (typeof playbackShaka.addEventListener === "function") {
            playbackShaka.addEventListener("error", function (event: any) {
                if (event.detail && event.detail.severity === 2)
                    failed(event.detail);
            });
            [
                "trackschanged",
                "variantchanged",
                "textchanged",
                "texttrackvisibility",
            ].forEach(function (name) {
                playbackShaka.addEventListener(name, restoreTracks);
            });
        }
        var loadShaka = function (): void {
            // attach() in current Shaka is asynchronous. A stop/channel switch
            // during attachment must not load an obsolete stream afterwards.
            if (session !== _playSession || window.player !== playbackShaka)
                return;
            try {
                var loading = playbackShaka.load(
                    url,
                    position && position > 0 ? position : undefined
                );
                if (isCoreThenable(loading)) loading.then(loaded, failed);
                else loaded();
            } catch (error) {
                failed(error);
            }
        };
        try {
            if (modernShaka) {
                var attached = playbackShaka.attach(video);
                if (isCoreThenable(attached)) attached.then(loadShaka, failed);
                else loadShaka();
            } else loadShaka();
        } catch (error) {
            failed(error);
        }
    } else {
        var media = video!;
        var attempt = _coreNativeAttempt;
        var nativeAttached = false;
        var initialSeekRevision = _coreSeekRevision;
        var active = function (): boolean {
            return (
                session === _playSession &&
                video === media &&
                attempt === _coreNativeAttempt
            );
        };
        var resumePosition = function (): number | undefined {
            // Native live and MSE timelines need not share an origin.
            return position || (window as any).playType
                ? media.currentTime || position
                : undefined;
        };
        var attachNative = function (
            sourceUrl: string,
            directRetry?: boolean
        ): void {
            if (!active()) return;
            nativeAttached = true;
            media.src = sourceUrl;
            if (active()) coreNativeAttached = true;
            if (position && position > 0)
                seekCoreMedia(position, session, true);
            if (sourceUrl !== url) {
                // An unsupported relay response must not take away a stream
                // that the platform could play directly. Retry direct once.
                var directFallback = function (): void {
                    if (!active()) return;
                    position = resumePosition();
                    cancelCoreAutoPlayback();
                    cancelCoreSeek();
                    if (_coreNativeHls) _coreNativeHls.cancel();
                    _coreNativeHls = null;
                    if (_coreNativeHlsCleanup) _coreNativeHlsCleanup();
                    _coreNativeHlsCleanup = null;
                    resetCoreNativeBitrate();
                    attachNative(url, true);
                };
                media.addEventListener("error", directFallback);
                _coreNativeHlsCleanup = function (): void {
                    media.removeEventListener("error", directFallback);
                };
            }
            if (
                auto &&
                !_coreAutoHlsUsed &&
                (/\.m3u8(?:[?#]|$)/i.test(url) || isNativeHlsUrl(url)) &&
                coreHlsAvailable()
            ) {
                _coreAutoCancel = watchAutoNativePlayback(
                    media,
                    sourceUrl,
                    typeof Hls !== "undefined" ? Hls : null,
                    {
                        active: function () {
                            return active() && playerMode === 3;
                        },
                        fallback: function () {
                            _coreAutoCancel = null;
                            _coreAutoHlsUsed = true;
                            var nextPosition = resumePosition();
                            // Native may already have shown the live edge. A
                            // fresh hls.js start two target durations back
                            // replays those seconds; keep the handoff closer.
                            var shownLive =
                                owner && owner.live && media.currentTime > 0
                                    ? media.currentTime
                                    : 0;
                            cancelCoreSeek();
                            cancelCoreStartGate();
                            media.pause();
                            coreNativeAttached = false;
                            // Detach and reset the native resource so its own
                            // playlist request cannot compete with the hls.js
                            // attach that follows on the same URL.
                            media.removeAttribute("src");
                            try {
                                if (typeof media.load === "function")
                                    media.load();
                            } catch (_) {
                                /* no native loader to reset */
                            }
                            startCorePlayback(
                                url,
                                nextPosition,
                                session,
                                originalUrl,
                                false,
                                false,
                                false,
                                shownLive,
                                playbackMeta
                            );
                        },
                        loadHls: function (ready) {
                            loadCoreMediaEngine("hls", function (ok) {
                                ready(
                                    ok && typeof Hls !== "undefined"
                                        ? Hls
                                        : null
                                );
                            });
                        },
                        monitorDroppedFrames: !!(
                            (window as any).__TAURI__ ||
                            (window as any).__TAURI_INTERNALS__
                        ),
                        // A failed relay gets one direct native chance before Auto
                        // gives up on a buffered attempt which never displays video.
                        monitorInitialStall: directRetry,
                        // webOS advertises HLS but its element can stay silent
                        // on a provider transport stream; hand over sooner.
                        nativeStartTimeoutMs:
                            (window as any).ott_device === "lg/webos"
                                ? 4000
                                : 10000,
                        recoveryRevision: function () {
                            return initialSeekRevision === _coreSeekRevision
                                ? _corePauseRevision
                                : null;
                        },
                        restore: function () {
                            var nextPosition = resumePosition();
                            cancelCoreSeek();
                            // A codec probe may replace the upstream session.
                            // Reload through the same transport, preserving native.
                            media.src = sourceUrl;
                            if (nextPosition)
                                seekCoreMedia(nextPosition, session, true);
                            if ((window as any).forcePlay !== false)
                                playCoreMedia(media);
                        },
                    }
                );
            }
            if ((window as any).forcePlay !== false) playCoreMedia(media);
        };
        // Prepare the transport before assigning src: only the player's actual
        // requests fetch playlists/segments, never an extra statistics probe.
        _coreNativeHls = nativeFile
            ? null
            : createNativeHlsTransport(url, {
                  active: active,
                  changed: updateCoreVideoInfo,
                  failed: function (): void {
                      attachNative(url, true);
                  },
                  meta: playbackMeta,
                  ready: attachNative,
              });
        if (!_coreNativeHls) attachNative(url);
        else if (!nativeAttached) {
            media.pause();
            media.removeAttribute("src");
        }
    }
}
/**
 * Stop playback: pause, remove the src attribute, and destroy the hls.js instance.
 * Side effects: Mutates video element; may free decoder resources.
 */
function stopCoreEngine(): void {
    var failed = coreStreamAttempt && coreStreamAttempt.state().terminal;
    releaseCoreCompanion();
    var compatibilityUrl = (window as any).__ottCoreCompatibilityUrl;
    (window as any).__ottCoreCompatibilityUrl = "";
    if (compatibilityUrl) cancelCoreCompat(compatibilityUrl);
    if (!failed && (window as any).__ottPlaybackFeedback)
        (window as any).__ottPlaybackFeedback.stop();
    coreNativeAttached = false;
    if (video) video.loop = false;
    _coreTransientPlayback = false;
    cancelCoreStreamAttempt();
    var policy = (window as any).__ottStreamPolicy;
    if (policy && !failed) policy.report({ state: "stopped" });
    _playSession++;
    cancelCoreSourcePreparation();
    cancelCoreSeek();
    cancelCoreStartGate();
    cancelCoreAutoPlayback();
    cancelCoreNativeHls();
    _coreHlsBitrate = null;
    resetCoreNativeBitrate();
    (window as any).forcePlay = false;
    video!.pause();
    if (video) {
        if ((video as any).__ottReveal) {
            (video as any).__ottReveal();
            (video as any).__ottReveal = null;
        }
        if (video.style) video.style.visibility = "hidden";
    }
    setCoreDemoMute(false);
    destroyCoreShaka();
    // Removing Shaka's blob before sourceopen can strand destroy() forever.
    if (!_coreShakaTeardown) video!.removeAttribute("src");
    if (hlsInstance) {
        hlsInstance.destroy();
        hlsInstance = null;
        initialHlsBufferPolicy = null;
    }
    // Removing src alone can leave the selected native resource buffering.
    // Reset it after detaching engines so Stop also aborts its network fetch.
    try {
        if (!_coreShakaTeardown && typeof video!.load === "function")
            video!.load();
    } catch (_) {
        console.warn("[Stop] Could not reset the main media resource.");
    }
    clearPlayTimeInterval();
}
/**
 * Pause playback.
 * Side effects: Sets video!.pause().
 */
/** Device ABI delegates to the backend's current lease. */
export function stbPlay(url: string, position?: number, metadata?: any): void {
    if (stbIsStandby()) return;
    var playback = (window as any).__ottClassicPlayback;
    if (playback) playback.importLegacy();
    var openRequest: any = { position: position, url: url };
    var resolved = coreResolvePlaybackMetadata(url, metadata);
    // Preserve an explicit absence through native/backend restart paths.
    openRequest.metadata = resolved;
    getCoreMediaBackend().open(openRequest);
}
export function stbStop(): void {
    (window as any).__ottGlobalFavorites?.navigation?.retire();
    stopCorePlayback();
}
function stopCorePlayback(): void {
    cancelFit();
    var media = (window as any).__ottMedia;
    if (media && media.cancelAuto) media.cancelAuto();
    if ((window as any).__ottClassicPlayback)
        (window as any).__ottClassicPlayback.cancel();
    getCoreMediaBackend().stop();
}
function stopCoreForSelection(): any {
    var w = window as any;
    var playback = w.__ottClassicPlayback;
    if (!playback?.cancelForSource || !playback.finishSourceStop) return null;
    // Capture cancellation ownership before any teardown callback can reenter.
    var ticket = playback.cancelForSource();
    try {
        if (!ticket?.current()) return null;
        var before = playback.snapshot();
        if (!ticket.current()) return null;
        var ownedHandoff = w.__ottGlobalFavoritesHandoff?.current();
        if (!ticket.current()) return null;
        if (!ownedHandoff) {
            w.__ottGlobalFavorites?.navigation?.retire();
            if (!ticket.current()) return null;
        }
        if (w.__ottMedia?.cancelAuto) w.__ottMedia.cancelAuto();
        if (!ticket.current()) return null;
        var backend = getCoreMediaBackend();
        if (!ticket.current()) return null;
        backend.stop(undefined, ticket);
        if (
            !ticket.current() ||
            backend.current() ||
            (before.target && !ticket.used)
        )
            return null;
        return function (): boolean {
            return (
                ticket.current() &&
                backend === getCoreMediaBackend() &&
                !backend.current()
            );
        };
    } finally {
        playback.finishSourceStop(ticket);
    }
}
export function stbPause(): void {
    var handle = getCoreMediaBackend().current();
    if (handle) handle.pause();
}
/** Explicit Play must not toggle a loading or already playing lease to pause. */
export function stbResume(): void {
    if (stbIsStandby()) return;
    var handle = getCoreMediaBackend().current();
    if (handle) handle.resume();
}
export function stbContinue(): void {
    if (stbIsStandby()) return;
    var handle = getCoreMediaBackend().current();
    if (!handle) return;
    if (coreStreamAttempt?.droppedHttp() || (video && video.paused))
        handle.resume();
    else handle.pause();
}
export function stbIsPlaying(forToggle = false): boolean {
    // A diagnostic clip is not the live channel: do not enter its catch-up path.
    if (coreAvTest && coreAvTest.active()) return false;
    var handle = getCoreMediaBackend().current();
    return (
        !!handle &&
        !!video &&
        ((forToggle && coreStreamAttempt?.wantsReconnect() === true) ||
            (!video.paused &&
                (handle.snapshot().phase !== "loading" ||
                    video.readyState >= 2)))
    );
}
/**
 * Toggle the muted state on the video element.
 * Side effects: Flips video!.muted.
 */
export function stbToggleMute(): void {
    if (_coreDemoMute && (window as any).ottplayDemoActive === true) {
        video!.muted = true;
        return;
    }
    setCoreDemoMute(false);
    // An explicit unmute is the gesture the embed start policy was waiting for;
    // a deliberate mute must survive the next channel instead of being replayed.
    if (video!.muted) settleCoreEmbedAudio();
    video!.muted = !video!.muted;
}
/**
 * Get the current volume level as a percentage.
 * @returns Volume in range 0–100.
 */
export function stbGetVolume(): number {
    return video!.volume * 100;
}
/**
 * Set the volume level.
 * @param v - Volume in range 0–100 (will be divided by 100 for the video element).
 * Side effects: Sets video!.volume.
 */
export function stbSetVolume(v: number): void {
    video!.volume = v / 100;
    // The panel's volume request is also its autoplay gesture: lift the embed
    // start mute instead of reporting success while the frame stays silent.
    if (_coreEmbedMute) video!.muted = false;
    settleCoreEmbedAudio();
    if (coreDeviceEffects.volume) coreDeviceEffects.volume(v);
    (window as any).__ottPlayerState?.changed();
}
/**
 * Get the current playback position.
 * @returns Current time in seconds.
 */
export function stbGetPosTime(): number {
    return video!.currentTime;
}
/**
 * Seek to a specific playback position.
 * @param v - Target time in seconds.
 * Side effects: Sets video!.currentTime.
 */
export function stbSetPosTime(v: number): void {
    getCoreMediaBackend().seek(v);
    if (
        (window as any).playType < 0 &&
        typeof (window as any).updateMediaInfo === "function"
    )
        (window as any).updateMediaInfo();
}
/**
 * Get the total duration of the loaded media.
 * @returns Duration in seconds (may be NaN or Infinity for live streams).
 */
export function stbGetLen(): number {
    return video!.duration;
}

/**
 * Expand the video container to fill the entire viewport (in-page fullscreen,
 * not browser fullscreen API). Sets the isFullscreen flag and reapplies
 * the aspect ratio CSS.
 *
 * Side effects: Mutates #video and #vdiv element positions/sizes via jQuery.
 */
export function stbToFullScreen(): void {
    if (coreDeviceEffects.fullscreen) coreDeviceEffects.fullscreen(true);
    isFullscreen = true;
    // Pin #vdiv to the visible viewport edges (not height/width 100% of an
    // oversized body — same failure mode as the 1.1.28 info-band bug). Flex
    // centers letterboxed frames when aspect is contain (WKWebView object-position
    // on <video> is unreliable).
    $("#vdiv").css({
        "align-items": "center",
        bottom: 0,
        display: "flex",
        height: "auto",
        "justify-content": "center",
        left: 0,
        position: "absolute",
        right: 0,
        top: 0,
        width: "auto",
    });
    // applyAspectRatio flushes the updated plane before measuring it.
    applyAspectRatio();
    applyZoom();
}

/**
 * Shrink the video to a small window (picture-in-window) rather than fullscreen.
 * Position is calculated relative to a 1280×720 design canvas.
 *
 * Side effects: Mutates #video and #vdiv CSS dimensions; sets isFullscreen to false.
 */
export function stbSetWindow(): void {
    if (coreDeviceEffects.fullscreen) coreDeviceEffects.fullscreen(false);
    isFullscreen = false;
    var h = window.innerHeight / 720,
        w = window.innerWidth / 1280;
    var preview = listPreviewRect(
        (window as any).sInterfaceTheme,
        window.sListPos
    );
    $("#vdiv").css({
        "align-items": "center",
        bottom: "auto",
        display: "flex",
        height: preview.height * h + "px",
        "justify-content": "center",
        left: preview.left * w + "px",
        position: "absolute",
        right: "auto",
        top: preview.top * h + "px",
        width: preview.width * w + "px",
    });
    applyAspectRatio();
    applyZoom();
}

/**
 * Append local diagnostic info to the #listAbout element.
 *
 * Full also looks up the public IP; Play removes that request at build time.
 */
export function stbInfo(): void {
    $("#listAbout").append("<br/>userAgent: " + navigator.userAgent);
    var devId =
        typeof localStorage !== "undefined"
            ? localStorage.getItem(
                  ((window as any).OTTInstanceNamespace || "") + "deviceId"
              )
            : null;
    if (devId) $("#listAbout").append("<br/>Device ID: " + devId);
    var localUrl =
        typeof localStorage !== "undefined"
            ? localStorage.getItem("local_poll_url")
            : null;
    if (localUrl) $("#listAbout").append("<br/>Local Poll URL: " + localUrl);
    // OTTPLAY_FULL_ONLY_BEGIN
    $.get("http://api.ipify.org", function (d: any) {
        $("#listAbout").append("<br/>Ip address: " + d);
    });
    // OTTPLAY_FULL_ONLY_END
}

/**
 * Set the aspect ratio index and immediately apply it to the video element.
 * @param v - 0 = "contain" (letterbox), 1 = "cover" (crop/fill).
 * Side effects: Calls applyAspectRatio which mutates video CSS object-fit.
 */
export function setAspect(v: number): void {
    aspectRatio = v === 1 ? 1 : 0;
    aspectGeneration++;
    applyAspectRatio();
    applyZoom();
}

/** Observe the current main-video aspect and capture a fenced durable setter. */
export function captureAspectTarget(): any {
    var media = video;
    var backend = coreMediaBackend;
    var owner = backend && backend.current();
    var transport = (window as any).__ottCoreTransport;
    var play = transport && transport.play;
    var preference =
        typeof captureChannelPreference === "function"
            ? captureChannelPreference("aAspects")
            : null;
    var generation = aspectGeneration;
    function active(): boolean {
        var element = document.getElementById("video");
        return !!(
            preference &&
            preference.active() &&
            media &&
            media === video &&
            element &&
            (element === media || element.contains(media)) &&
            transport &&
            transport === (window as any).__ottCoreTransport &&
            transport.play === play &&
            play === window.stbPlay &&
            backend === coreMediaBackend &&
            owner &&
            owner.active() &&
            backend.current() === owner &&
            generation === aspectGeneration
        );
    }
    if (!active()) return null;
    var initial = preference.get();
    var saved = preference.saved();
    function current(): boolean {
        return active() && preference.get() === initial;
    }
    return {
        current: current,
        mode: aspectRatio === 1 ? "fill" : "fit",
        savedMode: saved === 1 ? "fill" : saved === 0 ? "fit" : null,
        set: function (mode: string): boolean {
            if ((mode !== "fit" && mode !== "fill") || !current()) return false;
            var value = mode === "fill" ? 1 : 0;
            if (!preference.set(value) || !active()) return false;
            setAspect(value);
            return true;
        },
    };
}

function refreshSubtitleStyle(): void {
    var apply = (window as any).applySubtitleAppearance;
    if (apply) apply();
}

/**
 * Apply the current aspectRatio to the #video element's CSS `object-fit` property.
 * Index 0 → "contain", index 1 → "cover".
 *
 * Side effects: Direct DOM CSS mutation on #video!.
 */
export function applyAspectRatio(): void {
    var contain = aspectRatio !== 1;
    var box = document.getElementById("vdiv");
    // Optional engines may put #video on a wrapper; intrinsic dimensions
    // always belong to the retained media element. CSS still sizes #video.
    var vEl = video;
    // Force layout after stbToFullScreen / resize CSS so client* is not stale
    // (1.1.29 explicit px geometry otherwise froze the previous crop size).
    if (box) void (box as HTMLElement).offsetWidth;
    // Full-video uses the viewport; preview uses its actual laid-out plane.
    var cw = (isFullscreen ? window.innerWidth : box && box.clientWidth) || 0;
    var ch = (isFullscreen ? window.innerHeight : box && box.clientHeight) || 0;
    var vw = (vEl && vEl.videoWidth) || 0;
    var vh = (vEl && vEl.videoHeight) || 0;
    var host = window as any;
    // WebView2 owns the decoded surface's aspect transform. Keep its media box
    // stable across metadata/source changes instead of switching from percent
    // contain to pixel-sized fill while that surface is being initialized.
    // WKWebView still needs the explicit fitted frame below. Optional engines
    // that move #video to a wrapper retain that existing sizing contract too.
    var nativePlane = !!(
        (host.__TAURI__ || host.__TAURI_INTERNALS__) &&
        /Windows/.test((host.navigator && host.navigator.userAgent) || "") &&
        document.getElementById("video") === vEl
    );
    // Explicit geometry: WKWebView often top-aligns letterboxed <video> frames
    // despite object-position:center. Size the element to the fitted frame and
    // let flex (#vdiv) center it (contain) or absolute-center the cover crop.
    var measured = !nativePlane && cw > 0 && ch > 0 && vw > 0 && vh > 0;
    var w = 0;
    var h = 0;
    if (measured) {
        var scale = contain
            ? Math.min(cw / vw, ch / vh)
            : Math.max(cw / vw, ch / vh);
        w = Math.max(1, Math.round(vw * scale));
        h = Math.max(1, Math.round(vh * scale));
    }
    // Before metadata, occupy the complete plane instead of the browser's
    // intrinsic 300x150 video box. object-fit preserves the first frame's aspect
    // until intrinsic dimensions arrive and explicit geometry takes over.
    // Keep crop offsets inside the object: selecting #video precedes their math.
    $("#video").css({
        bottom: measured || contain ? "" : 0,
        height: measured ? h + "px" : "100%",
        left: contain ? "" : measured ? Math.round((cw - w) / 2) + "px" : 0,
        "max-height": contain ? "100%" : "",
        "max-width": contain ? "100%" : "",
        "object-fit": measured ? "fill" : contain ? "contain" : "cover",
        "object-position": "center center",
        position: contain ? "relative" : "absolute",
        right: measured || contain ? "" : 0,
        top: contain ? "" : measured ? Math.round((ch - h) / 2) + "px" : 0,
        width: measured ? w + "px" : "100%",
    });
    refreshSubtitleStyle();
}

function cancelFit(event?: Event): void {
    if (event && event.target !== video) return;
    var cancel = (window as any).__ottVideoFit;
    if (cancel) cancel();
}

/** Reconcile layout after playing, not just synchronous media metadata. */
function deferFit(media: HTMLVideoElement): void {
    cancelFit();
    var host = window as any;
    var backend = coreMediaBackend;
    var owner = backend && backend.current();
    if (!owner || !owner.active() || media !== video) return;
    var raf: number | null = null;
    var timer: number | null = null;
    var steps = 2;
    function cancel(): void {
        if (host.__ottVideoFit === cancel) host.__ottVideoFit = null;
        if (timer !== null) window.clearTimeout(timer);
        if (raf !== null && window.cancelAnimationFrame)
            window.cancelAnimationFrame(raf);
        timer = raf = null;
    }
    host.__ottVideoFit = cancel;
    function current(): boolean {
        return (
            host.__ottVideoFit === cancel &&
            media === video &&
            backend === coreMediaBackend &&
            backend.current() === owner &&
            owner.active()
        );
    }
    function refresh(): void {
        var active = current();
        // Retire handles before applying geometry, including if styling throws.
        cancel();
        if (active) {
            // Read current preview/Fit/Fill/zoom, never restore captured UI.
            applyAspectRatio();
            applyZoom();
        }
    }
    function afterFrame(): void {
        if (!current()) cancel();
        else if (steps-- > 0) {
            // Match the two post-layout frames already used by window.resize.
            // Missing/throwing/suspended RAF is covered by the watchdog below.
            try {
                raf = window.requestAnimationFrame(afterFrame);
            } catch (_animationFrame) {}
        } else refresh();
    }
    // Suspended or unavailable RAF must also settle. This is a single deadline,
    // never a playback polling loop or a wait for another decoded video frame.
    timer = window.setTimeout(refresh, 250);
    afterFrame();
}

/**
 * Open a selection box to let the user toggle between "contain" and "cover" aspect ratios.
 * On selection, persists the choice via saveChannelPreference.
 *
 * Side effects: Shows a select-box UI; writes to per-channel storage (aAspects).
 */
export function stbToggleAspectRatio(): void {
    showSelectBox(
        aspectRatio,
        [_("Fit to screen"), _("Fill screen")],
        function (v: number) {
            setAspect(v);
            saveChannelPreference("aAspects", v);
        }
    );
}

/**
 * Check whether more than one audio track is available (HLS, Shaka, or native).
 * @returns `true` if multiple audio tracks exist.
 */
export function stbAudioTracksExists(): boolean {
    return avTracks(video, undefined, true).length > 1;
}

/** Preserve identified native captions when Off clears their active cues. */
function hasText(t: any): boolean {
    if (!t || (t.kind && t.kind !== "subtitles" && t.kind !== "captions"))
        return false;
    if (t.mode === "showing" || (t.cues && t.cues.length)) t._ottCC = true;
    return !!(
        t.kind === "captions" ||
        t.label ||
        t.name ||
        t.language ||
        t.lang ||
        t._ottCC
    );
}

function avTracks(
    media: HTMLVideoElement | null,
    selected?: number,
    audio?: boolean
): any[] {
    if (media === video && window.player && (window as any).__ottShakaTracks)
        return (window as any).__ottShakaTracks(window.player, selected, audio);
    var hls =
            media === video
                ? hlsInstance
                : media === videoPip
                  ? hlsPipInstance
                  : null,
        key = audio ? "audioTrack" : "subtitleTrack";
    var rows: any[] = [],
        manifest = (hls && hls[key + "s"]) || [];
    function collect(source: any, native: boolean): void {
        for (var i = 0; source && i < source.length; i++) {
            var track = source[i],
                managed = -1;
            if (native && !audio) {
                if (!hasText(track)) continue;
                for (var j = 0; j < manifest.length; j++)
                    if (
                        manifest[j].trackNode &&
                        manifest[j].trackNode.track === track
                    )
                        managed = j;
            }
            // Zero stays Off; native in-band IDs do not shift when HLS adds renditions.
            var id = audio
                ? i
                : managed >= 0
                  ? managed + 1
                  : i + 1 + (native && hls ? 10000 : 0);
            if (selected !== undefined) {
                var mode: TextTrackMode =
                    id === selected ? "showing" : "disabled";
                if (native) {
                    if (audio) track.enabled = id === selected;
                    else if (track.mode !== mode) track.mode = mode;
                }
            } else if (managed < 0)
                rows.push({
                    id: id,
                    language:
                        track.language ||
                        track.lang ||
                        (audio ? undefined : "?"),
                    name:
                        track.label ||
                        track.name ||
                        (audio ? undefined : "#" + (i + 1)),
                    selected: native
                        ? audio
                            ? !!track.enabled
                            : track.mode === "showing"
                        : hls[key] === i,
                });
        }
    }
    var native = media && (media as any)[audio ? "audioTracks" : "textTracks"];
    if (
        audio &&
        selected !== undefined &&
        (Math.floor(selected) !== selected ||
            selected < 0 ||
            selected >= ((hls ? manifest : native) || []).length)
    )
        return rows;
    collect(hls ? manifest : native, !hls);
    if (hls) {
        if (!audio) collect(native, true);
        if (selected !== undefined) {
            var index = audio
                ? selected
                : selected > 0 && selected < 10000
                  ? selected - 1
                  : -1;
            if (hls[key] !== index) hls[key] = index;
            if (!audio && hls.subtitleDisplay !== index >= 0)
                hls.subtitleDisplay = index >= 0;
        }
    }
    return rows;
}

function setSubtitleTrack(index?: number, audio?: boolean): void {
    var session = _playSession;
    var apply = function (value: number): void {
        if (session !== _playSession) return;
        var owner: any = getCoreMediaBackend().current();
        var choice =
            owner &&
            owner.active() &&
            owner.__ottExplicitTracks &&
            owner.__ottExplicitTracks[audio ? "audio" : "subtitle"];
        avTracks(
            video,
            index !== undefined ? index : choice ? choice - 1 : value,
            audio
        );
    };
    var owner: any = getCoreMediaBackend().current();
    if (
        index !== undefined ||
        (owner &&
            owner.__ottExplicitTracks &&
            owner.__ottExplicitTracks[audio ? "audio" : "subtitle"])
    )
        apply(0);
    else applyChannelPreference(audio ? "aAudios" : "aSubs", apply);
}

/** The menu and picker use the same engine-aware track discovery. */
export function stbSubtitleExists(): number {
    return avTracks(video).length;
}
/**
 * Start PiP (picture-in-picture) playback for a given stream URL.
 * Supports hls.js when playerMode === 1.
 *
 * @param url - Stream URL for the PiP window.
 *
 * Side effects: Shows #videopip; attaches hls.js or native src; calls videoPip!.play().
 */
function startCorePipEngine(
    url: string,
    engineLoaded = false,
    transport?: MediaSourceTransport
): void {
    var previousCompatibilityUrl = (window as any).__ottCorePipCompatibilityUrl;
    if (previousCompatibilityUrl && previousCompatibilityUrl !== url)
        cancelCoreCompat(previousCompatibilityUrl);
    (window as any).__ottCorePipCompatibilityUrl = coreCompat(url) ? url : "";
    // Loading an optional engine is part of this same lease, not another play.
    // Advancing twice makes the original lease unable to pause or dispose it.
    var session = engineLoaded ? _corePipSession : ++_corePipSession;
    var normalized = coreNormalizedMse(url) || !!coreCompat(url);
    var requestedMode = normalized
        ? 1
        : playerMode === 3
          ? coreAutoMode(url, videoPip)
          : playerMode;
    var local =
        transport === "file" ||
        (transport !== "stream" &&
            !!(
                (window as any).__ottLocalMedia &&
                (window as any).__ottLocalMedia.isPlaybackUrl(url) &&
                coreCall(
                    (window as any).__ottLocalMedia,
                    "playbackTransport",
                    [url],
                    3
                ) !== "stream" &&
                !coreCompat(url)
            ));
    if (
        !engineLoaded &&
        !local &&
        requestedMode === 1 &&
        typeof (window as any).__ottLoadMediaEngine === "function"
    ) {
        loadCoreMediaEngine("hls", function () {
            if (session === _corePipSession)
                startCorePipEngine(url, true, transport);
        });
        return;
    }
    corePipNativeAttached = false;
    videoPip!.loop = (window as any).ottplayDemoActive === true;
    var demoMp4 =
        ((window as any).ottplayDemoActive === true &&
            /\/demo\/pattern\.mp4(?:[?#]|$)/i.test(url)) ||
        local;
    if (_corePipAutoCancel) _corePipAutoCancel();
    _corePipAutoCancel = null;
    if (_p) _p.cancel();
    _p = null;
    if (hlsPipInstance) {
        hlsPipInstance.destroy();
        hlsPipInstance = null;
        initialPipHlsBufferPolicy = null;
    }
    var auto = playerMode === 3 && getDefaultPlayerMode() === 3;
    var canHls = typeof Hls !== "undefined" && Hls.isSupported();
    var mode =
        normalized && canHls
            ? 1
            : auto
              ? coreAutoMode(url, videoPip)
              : playerMode;
    var startHls = function (playbackUrl: string): void {
        var pipHls = new Hls(
            coreHlsConfig(
                coreBufferPolicy(
                    window,
                    url,
                    url,
                    coreBufferPreference(),
                    true,
                    true
                ).hls,
                url
            )
        );
        hlsPipInstance = pipHls;
        initialPipHlsBufferPolicy = snapshotInitialHlsBufferPolicy(pipHls);
        reportCorePerformance();
        pipHls.on(Hls.Events.MANIFEST_PARSED, function () {
            if (session === _corePipSession && hlsPipInstance === pipHls)
                playCoreMedia(videoPip!);
        });
        pipHls.on(Hls.Events.ERROR, function (_event: any, data: any) {
            if (data && data.fatal && _p) {
                _p.cancel();
                _p = null;
            }
        });
        pipHls.loadSource(playbackUrl);
        pipHls.attachMedia(videoPip);
    };
    var playHls = function (): void {
        if (/^http:/.test(url))
            _p = createNativeHlsTransport(url, {
                active: function (): boolean {
                    return session === _corePipSession;
                },
                failed: startHls.bind(null, url),
                meta: coreResolvePlaybackMetadata(url),
                ready: startHls,
            });
        _p || startHls(url);
    };
    if (!demoMp4 && mode === 1 && canHls) {
        playHls();
    } else {
        videoPip!.src = url;
        if (session === _corePipSession) corePipNativeAttached = true;
        if (
            auto &&
            (/\.m3u8(?:[?#]|$)/i.test(url) || isNativeHlsUrl(url)) &&
            coreHlsAvailable()
        ) {
            var media = videoPip!;
            _corePipAutoCancel = watchAutoNativePlayback(
                media,
                url,
                typeof Hls !== "undefined" ? Hls : null,
                {
                    active: function () {
                        return (
                            session === _corePipSession &&
                            videoPip === media &&
                            playerMode === 3
                        );
                    },
                    fallback: function () {
                        _corePipAutoCancel = null;
                        media.pause();
                        corePipNativeAttached = false;
                        media.removeAttribute("src");
                        loadCoreMediaEngine("hls", function (ok) {
                            if (
                                session !== _corePipSession ||
                                videoPip !== media
                            )
                                return;
                            if (
                                ok &&
                                typeof Hls !== "undefined" &&
                                Hls.isSupported()
                            )
                                playHls();
                            else {
                                media.src = url;
                                corePipNativeAttached = true;
                                playCoreMedia(media);
                            }
                        });
                    },
                    loadHls: function (ready) {
                        loadCoreMediaEngine("hls", function (ok) {
                            ready(
                                ok && typeof Hls !== "undefined" ? Hls : null
                            );
                        });
                    },
                    restore: function () {
                        _corePipAutoCancel = null;
                        media.src = url;
                        if (session === _corePipSession)
                            corePipNativeAttached = true;
                        playCoreMedia(media);
                    },
                }
            );
        }
        playCoreMedia(videoPip!);
    }
    $("#videopip").show();
    setPipPosition();
}
/** Stop PiP, cancel its callbacks, and release the decoder and buffering OSD. */
function stopCorePipEngine(): void {
    var compatibilityUrl = (window as any).__ottCorePipCompatibilityUrl;
    (window as any).__ottCorePipCompatibilityUrl = "";
    if (compatibilityUrl) cancelCoreCompat(compatibilityUrl);
    corePipNativeAttached = false;
    videoPip!.loop = false;
    _corePipSession++;
    if (_corePipAutoCancel) _corePipAutoCancel();
    _corePipAutoCancel = null;
    videoPip!.pause();
    if (_p) _p.cancel();
    _p = null;
    if (hlsPipInstance) {
        hlsPipInstance.destroy();
        hlsPipInstance = null;
        initialPipHlsBufferPolicy = null;
    }
    videoPip!.removeAttribute("src");
    try {
        if (typeof videoPip!.load === "function") videoPip!.load();
    } catch (_) {
        console.warn("[Stop] Could not reset the PiP media resource.");
    }
    $("#videopip").hide();
    $("#pip_buffering").hide();
}
/**
 * Reposition and resize the PiP overlay based on the current pipSize and pipPosition
 * settings. All coordinates are computed relative to a 1280×720 design canvas.
 *
 * Positions: 0 = top-right, 1 = bottom-right, 2 = bottom-left, 3 = top-left.
 *
 * Side effects: Positions #videopip and its compact, centered buffering indicator.
 */
export function setPipPosition(): void {
    if (coreDeviceEffects.pipBounds) coreDeviceEffects.pipBounds();
    // Legacy setPipPosBuf reads sPipSize / sPipPos globals — keep in sync.
    var win = window as any;
    function num(v: any, fallback: number): number {
        var n = typeof v === "number" ? v : parseInt(v, 10);
        return isNaN(n) ? fallback : n;
    }
    if (win.sPipSize !== undefined) pipSize = num(win.sPipSize, pipSize);
    if (win.sPipPos !== undefined) pipPosition = num(win.sPipPos, pipPosition);
    pipSize = Math.max(0, Math.min(pipPresets.length - 1, pipSize | 0));
    pipPosition = (((pipPosition | 0) % 4) + 4) % 4;

    var m = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    // Legacy: set all four sides (auto clears the opposite corner).
    var css: any = {
        bottom: pipPosition == 1 || pipPosition == 2 ? 20 * m + "px" : "auto",
        height: pipPresets[pipSize].y * m + "px",
        left: pipPosition > 1 ? 20 * m + "px" : "auto",
        right: pipPosition < 2 ? 20 * m + "px" : "auto",
        top: pipPosition == 0 || pipPosition == 3 ? 20 * m + "px" : "auto",
        width: pipPresets[pipSize].x * m + "px",
    };
    $("#videopip").css(css);
    // The indicator's percentage-sized blobs must use a compact square, not
    // the full video rectangle. Keep both opposite edges cleared on every move.
    var bufferX = (20 + (pipPresets[pipSize].x - 30) / 2) * m + "px";
    var bufferY = (20 + (pipPresets[pipSize].y - 30) / 2) * m + "px";
    $("#pip_buffering").css({
        bottom: pipPosition == 1 || pipPosition == 2 ? bufferY : "auto",
        height: 30 * m + "px",
        left: pipPosition > 1 ? bufferX : "auto",
        right: pipPosition < 2 ? bufferX : "auto",
        top: pipPosition == 0 || pipPosition == 3 ? bufferY : "auto",
        width: 30 * m + "px",
    });
    refreshSubtitleStyle();
}

/**
 * Configure the video preload behaviour based on the stored buffer size setting.
 * If a positive buffer size is found, sets `preload = "auto"`.
 *
 * Side effects: Sets video!.preload attribute (may trigger early buffering).
 */
export function stbSetBuffer(): void {
    try {
        var b = Number.parseInt(
            (bufSize as any) || window.stbGetItem("sBufSize"),
            10
        );
        if (!isNaN(b) && b > 0 && video) {
            video!.preload = "auto";
        }
    } catch (e) {
        console.error("[stb] stbSetBuffer error:", e);
    }
}

/**
 * Inject custom CSS stored in STB settings (key `stb_custom_css`) into the document head.
 *
 * Side effects: Creates and appends a <style> element to document.head if CSS exists.
 */
export function stbCSS(): void {
    if (typeof window.stbGetItem !== "function") return;
    var css = window.stbGetItem("stb_custom_css");
    if (css) {
        var s = document.createElement("style");
        s.textContent = css;
        document.head.appendChild(s);
    }
}

/**
 * webOS always selects the engine per stream. Elsewhere, preserve explicit
 * provider preferences; choose Auto in Tauri/the Android test host, or hls.js
 * when native HLS is absent.
 *
 * Side effects: May update `playerMode`; never changes the stored preference.
 */
export function setPlayer(): void {
    if (
        typeof window !== "undefined" &&
        (window as any).ott_device === "lg/webos"
    ) {
        setPlayerMode(3);
        return;
    }
    if (!providerHasItemValue("sPlayers") && getDefaultPlayerMode() === 3) {
        playerMode = 3;
        return;
    }
    if (
        video &&
        !providerHasItemValue("sPlayers") &&
        !video!.canPlayType("application/vnd.apple.mpegurl") &&
        coreHlsAvailable()
    ) {
        playerMode = 1;
    }
}

/**
 * Close the current browser window/tab (standard STB exit behaviour).
 */
export function stbExit(): void {
    if ((window as any).__ottRemoteInputActive) return;
    setCoreDemoMute(false);
    window.close();
}

/** Keep remote input working when an embedding host replaces window.onkeydown. */
export function stbBindKeyHandler(): void {
    var w = window as any;
    if (typeof w.__ottKeydownListener !== "function") {
        w.__ottKeydownListener = function (event: KeyboardEvent): void {
            if (typeof w.keyHandler === "function") w.keyHandler(event);
        };
    }
    // Initialization historically replaced the property handler. Clear it so
    // an earlier property binding cannot deliver the same key a second time.
    w.onkeydown = null;
    if (typeof w.addEventListener === "function") {
        // Reusing this callback makes repeated initialization idempotent.
        w.addEventListener("keydown", w.__ottKeydownListener, false);
    } else {
        w.onkeydown = w.__ottKeydownListener;
    }
}

var _viewportSizeTimer: ReturnType<typeof setTimeout> | null = null;
var _viewportSizeElement: HTMLElement | null = null;

/** Briefly show the live viewport dimensions while the player window is resized. */
function showViewportSizeIndicator(): void {
    try {
        var el = _viewportSizeElement;
        if (!el || !el.parentNode) {
            el = document.getElementById(
                "ott_viewport_size"
            ) as HTMLElement | null;
            if (!el) {
                el = document.createElement("div");
                el.id = "ott_viewport_size";
                el.setAttribute("aria-hidden", "true");
                el.style.cssText =
                    "position:fixed;top:10px;right:10px;z-index:2147483000;" +
                    "padding:6px 9px;border:1px solid rgba(255,255,255,0.18);" +
                    "border-radius:5px;background:rgba(72,72,72,0.41);color:#fff;" +
                    "box-shadow:0 2px 8px rgba(0,0,0,0.3);font:600 13px/1.2 monospace;" +
                    "letter-spacing:0.2px;white-space:nowrap;pointer-events:none;" +
                    "user-select:none;-webkit-user-select:none;";
                (document.body || document.documentElement).appendChild(el);
            }
            _viewportSizeElement = el;
        }
        el.textContent =
            Math.round(window.innerWidth || 0) +
            " × " +
            Math.round(window.innerHeight || 0) +
            " px";
        el.style.display = "block";
        if (_viewportSizeTimer) clearTimeout(_viewportSizeTimer);
        _viewportSizeTimer = setTimeout(function () {
            if (_viewportSizeElement)
                _viewportSizeElement.style.display = "none";
            _viewportSizeTimer = null;
        }, 900);
    } catch (_e) {}
}
/**
 * Initialise the STB player: inject video DOM elements, attach event handlers,
 * go fullscreen, and set the global key handler.
 *
 * This is the bootstrap entry point for the player UI, also used after standby.
 * Reuse listeners on existing nodes and replace the owned information timer.
 *
 * Side effects:
 * - Creates #vdiv, #video, and #videopip elements in the DOM if they do not exist.
 * - Sets up event listeners on the main video element (waiting, loadstart, canplay, error, etc.).
 * - Shows/hides #buffering and #video_res on playback events.
 * - Starts a 1-second interval to calculate and display decoded bitrate.
 * - Calls stbToFullScreen().
 * - Installs the remote key listener through stbBindKeyHandler().
 */
export function stbInit(): void {
    var host = window as any;
    cancelFit();
    $("body").css({ "background-color": "#111" });
    if (!host.__ottCoreResizeListener)
        host.__ottCoreResizeListener = function () {
            showViewportSizeIndicator();
            if (typeof window.setFontSize === "function") window.setFontSize();
            if (typeof window.setListPos === "function") window.setListPos();
            if (typeof window.setColor === "function") window.setColor();
            // Re-apply video fit/center after layout — sync path alone left explicit
            // px sizes from 1.1.29 stuck at the pre-resize crop.
            var refreshVideo = function () {
                // The full plane already tracks the viewport through inset:0;
                // resizing must not repeat the device's fullscreen transition.
                applyAspectRatio();
                applyZoom();
            };
            refreshVideo();
            try {
                requestAnimationFrame(function () {
                    requestAnimationFrame(refreshVideo);
                });
            } catch (_raf) {
                refreshVideo();
            }
        };
    window.addEventListener("resize", host.__ottCoreResizeListener);
    try {
        if (!document.getElementById("vdiv")) {
            $("body").prepend(
                '<div id="vdiv" style="position: absolute; overflow: hidden; background-color: black; display: flex; align-items: center; justify-content: center;"><video id="video" playsinline style="object-fit: contain; object-position: center center; max-width: 100%; max-height: 100%;"></video></div><video id="videopip" playsinline muted style="position: absolute; display: none; background-color: black; object-fit: cover; object-position: center center;"></video>'
            );
        }
        video = document.getElementById("video") as HTMLVideoElement;
        if (video && video.style && !video.currentSrc && !video.src)
            video.style.visibility = "hidden";
        // Suppress Android WebView's default play icon, including the PiP surface.
        $("video").attr(
            "poster",
            "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAkQBADs="
        );
        if (!(video as any).__ottCoreEventsBound) {
            try {
                // Keep focus off native <video> so L/Escape reach the document
                // key path in full-video mode (list overlay already did).
                video!.setAttribute("tabindex", "-1");
                var _blurVid = function () {
                    try {
                        video!.blur();
                    } catch (_b) {}
                };
                video!.addEventListener("playing", _blurVid);
                video!.addEventListener("click", _blurVid);
            } catch (_tab) {}
            var feedbackMedia = video!;
            var feedbackOwnsMedia = function (): boolean {
                return !!coreCall(
                    host.__ottPlaybackFeedback,
                    "ownsMedia",
                    [feedbackMedia],
                    3
                );
            };
            video!.addEventListener("waiting", function () {
                if (video !== feedbackMedia || feedbackOwnsMedia()) return;
                $("#buffering").show();
                $("#video_res").text(_("Connecting..."));
            });
            video!.addEventListener("loadstart", function () {
                if (video !== feedbackMedia || feedbackOwnsMedia()) return;
                $("#buffering").show();
                $("#video_res").text(_("Loading..."));
            });
            video!.addEventListener("canplay", function () {
                if (video !== feedbackMedia) return;
                if (
                    !feedbackOwnsMedia() ||
                    !coreCall(host.__ottPlaybackFeedback, "visible", [], 1)
                ) {
                    $("#buffering").hide();
                    $("#video_res").text("");
                }
                updateCoreVideoInfo();
                if (typeof applyChannelPreference === "function") {
                    applyChannelPreference("aAspects", setAspect);
                    applyChannelPreference("aZooms", setZoom);
                    setSubtitleTrack();
                    setSubtitleTrack(undefined, true);
                }
            });
            video!.addEventListener("playing", function () {
                if (video !== feedbackMedia) return;
                deferFit(feedbackMedia);
                if (feedbackOwnsMedia()) return;
                $("#buffering").hide();
            });
            video!.addEventListener("loadstart", cancelFit);
            video!.addEventListener("emptied", cancelFit);
            video!.addEventListener("error", function () {
                var _p =
                    coreDeviceEffects.engineName ||
                    (_corePlaybackMode === 1
                        ? "hls.js"
                        : _corePlaybackMode === 2
                          ? "shaka"
                          : "html5");
                var err = coreField(video, "error");
                var me = [
                    "",
                    "ABORTED",
                    "NETWORK",
                    "DECODE",
                    "SRC_NOT_SUPPORTED",
                ];
                var errName = coreField(err, "code")
                    ? me[err.code] || String(err.code)
                    : "";
                console.log(
                    "video > error: " +
                        (coreField(err, "code") || "") +
                        (errName ? "-" + errName : "") +
                        (coreField(err, "message")
                            ? " (" + err.message + ")"
                            : "") +
                        " player=" +
                        _p
                );
                if (
                    coreCall(host.__ottPlaybackFeedback, "inactive", [], 1) ||
                    coreCall(host.__ottPlaybackFeedback, "visible", [], 1)
                )
                    return;
                $("#buffering").hide();
                $("#video_res").html(
                    "<br/>error " +
                        (coreField(err, "code") ?? 0) +
                        (errName ? " " + errName : "") +
                        " (" +
                        _p +
                        ")"
                );
            });
            var refreshVideoSize = function (): void {
                if (video !== feedbackMedia) return;
                applyAspectRatio();
                applyZoom();
                updateCoreVideoInfo();
            };
            video!.addEventListener("loadedmetadata", refreshVideoSize);
            video!.addEventListener("resize", refreshVideoSize);
            // Seeks may finish between footer ticks; discard any sample spanning one.
            video!.addEventListener("seeking", resetCoreNativeBitrate);
            video!.addEventListener("seeked", resetCoreNativeBitrate);
            [
                "waiting",
                "loadstart",
                "loadeddata",
                "loadedmetadata",
                "durationchange",
                "canplay",
                "canplaythrough",
                "playing",
                "error",
                "progress",
                "ratechange",
                "ended",
                "suspend",
                "emptied",
                "stalled",
                "abort",
                "play",
                "pause",
                "resize",
            ].forEach(function (e) {
                video!.addEventListener(e, videoEvent);
            });
            if (host.__ottPlaybackFeedback)
                host.__ottPlaybackFeedback.bind(video, updateCoreVideoInfo);
            (video as any).__ottCoreEventsBound = true;
        }
        var previousTimer = host.__ottCoreVideoInfoTimer;
        if (previousTimer) clearInterval(previousTimer.id);
        var infoTimer: any = (host.__ottCoreVideoInfoTimer = { id: null });
        var startInfoTimer = function (): void {
            if (host.__ottCoreVideoInfoTimer !== infoTimer || stbIsStandby())
                return;
            infoTimer.id = setInterval(function () {
                if (
                    host.__ottCoreVideoInfoTimer !== infoTimer ||
                    stbIsStandby()
                )
                    return;
                updateCoreVideoInfo();
            }, 1000);
        };
        if (host.__ottStandby && typeof host.__ottStandby.ready === "function")
            host.__ottStandby.ready(startInfoTimer);
        else startInfoTimer();
        videoPip = document.getElementById("videopip") as HTMLVideoElement;
        if (!(videoPip as any).__ottCoreEventsBound) {
            videoPip!.addEventListener("loadstart", function () {
                if (videoPip!.style.display != "none")
                    $("#pip_buffering").show();
            });
            videoPip!.addEventListener("playing", function () {
                $("#pip_buffering").hide();
            });
            (videoPip as any).__ottCoreEventsBound = true;
        }
    } catch (e) {
        console.error(e);
    }
    stbToFullScreen();
    stbBindKeyHandler();
    try {
        installTauriFsKeyCapture();
    } catch (_fsKey) {}
}

/**
 * Forward video events to the debug collector and report media errors.
 *
 * @param event - Raw video DOM event.
 *
 * Side effects: Console output.
 */
function videoEvent(event: Event): void {
    if (event && event.type) {
        if (event.type === "error") {
            var me = video ? video!.error : null;
            if (me)
                console.error(
                    "[video] MediaError: code=" + me.code + " msg=" + me.message
                );
        }
        if (
            window.__ottDebug &&
            window.__ottDebug.enabled &&
            typeof window.__ottDebug.onVideoEvent === "function"
        ) {
            window.__ottDebug.onVideoEvent(event);
        }
    }
}

/**
 * Switch to a specific audio track.
 * For hls.js, sets hlsInstance.audioTrack directly.
 * For native HTML5, iterates video!.audioTracks and enables only the target index.
 *
 * @param index - Zero-based audio track index.
 *
 * Side effects: Mutates hlsInstance.audioTrack or video!.audioTracks[i].enabled.
 */
function setAudioTrack(index: number): void {
    avTracks(video, index, true);
}

/**
 * Open a selection box listing all available audio tracks.
 * On selection, switches to the chosen track and persists the choice via saveChannelPreference.
 *
 * Side effects: Shows a select-box UI; calls setAudioTrack; writes to aAudios storage.
 */
export function stbToggleAudioTrack(): void {
    chooseCoreTrack("audio");
}

function chooseCoreTrack(kind: string): void {
    var audio = kind === "audio";
    var owner = getCoreMediaBackend().current();
    var tracks = owner ? owner.tracks(kind) : [];
    var labels: string[] = !audio ? [_("Off")] : [];
    var ids: number[] = !audio ? [0] : [];
    var current = 0;
    tracks.forEach(function (track: any, index: number) {
        if (track.selected) current = labels.length;
        ids.push(track.id);
        labels.push(
            index +
                1 +
                "/" +
                tracks.length +
                " (" +
                track.name +
                "/" +
                track.language +
                ")"
        );
    });
    if (!tracks.length) {
        showSelectBox(0, [_("Not found")], function () {}, 1500);
        return;
    }
    showSelectBox(
        current,
        labels,
        function (choice: number) {
            if (!owner.active() || ids[choice] === undefined) return;
            // Track-list events must not override an explicit choice in this session,
            // including media playback where no per-channel preference is stored.
            var choices =
                (owner as any).__ottExplicitTracks ||
                ((owner as any).__ottExplicitTracks = {});
            // Encode Off as a truthy explicit choice, including sources without storage targets.
            choices[kind] = ids[choice] + 1;
            if (choice !== current) owner.selectTrack(kind, ids[choice]);
            saveChannelPreference(audio ? "aAudios" : "aSubs", ids[choice]);
        },
        -1
    );
}

/**
 * Open a selection box listing all available subtitle tracks (including "Off").
 * On selection, switches to the chosen track and persists via saveChannelPreference.
 *
 * Side effects: Shows a select-box UI; calls setSubtitleTrack; writes to aSubs storage.
 */
export function stbToggleSubtitle(): void {
    chooseCoreTrack("subtitle");
}

/**
 * Apply the current zoomLevel to #video (CSS transform scale) and body.stb-zoom.
 * Overflow crop is on #vdiv (see styles/player.css). HS5-safe: also sets -webkit-transform.
 */
export function applyZoom(): void {
    var scale = zoomScales[zoomLevel] || 1;
    var el = document.getElementById("video") as HTMLElement | null;
    if (el) {
        var t = scale === 1 ? "" : "scale(" + scale + ")";
        el.style.transform = t;
        (el.style as any).webkitTransform = t;
        el.style.transformOrigin = "center center";
        (el.style as any).webkitTransformOrigin = "center center";
    }
    if (scale > 1) document.body.classList.add("stb-zoom");
    else document.body.classList.remove("stb-zoom");
}

/** Set zoom index and apply immediately. */
export function setZoom(v: number): void {
    zoomLevel = v;
    applyZoom();
}

/**
 * Open a selection box for digital zoom (100–175%). Persists via saveChannelPreference(aZooms).
 * Replaces the old body.stb-zoom toggle that had no CSS and looked like a no-op.
 */
export function stbToggleZoom(): void {
    showSelectBox(zoomLevel, zoomLabels, function (v: number) {
        setZoom(v);
        saveChannelPreference("aZooms", v);
    });
}

/** Internal standby state flag. */
var _standby = false;

/** Report shared standby state without toggling playback or native wake locks. */
export function stbIsStandby(): boolean {
    return (window as any).__ottStandby
        ? (window as any).__ottStandby.isStandby()
        : _standby;
}

/**
 * Set standby mode (black screen + stopped playback).
 *
 * When entering standby: stops video, closes all lists, sets background to black,
 * and shows a "STANDBY" message in #launch.
 * Repeated standby is idempotent; new playback remains blocked until wake.
 * When exiting standby: restores background and calls startPlayer once.
 *
 * Side effects: DOM mutations, video stop, global key handler may be affected.
 */
export function stbSetStandby(standby: boolean): void {
    if (!standby && !stbIsStandby()) return;
    var w = window as any;
    function attempt(effect: () => void): void {
        try {
            effect();
        } catch (_) {
            if (w.__ottStandby) w.__ottStandby.failed();
            console.warn("[Standby] A cleanup step failed.");
        }
    }
    if (w.__ottStandby && !standby) {
        w.__ottStandby.set(false, function () {
            _standby = false;
            attempt(function () {
                if (coreDeviceEffects.standby) coreDeviceEffects.standby(false);
            });
            document.body.style.backgroundColor = "";
            if (typeof w.startPlayer === "function") w.startPlayer();
            if (typeof w.setSleepTimeout === "function") w.setSleepTimeout();
        });
        return;
    }
    _standby = standby;
    if (w.__ottStandby) w.__ottStandby.set(standby);
    attempt(function () {
        if (coreDeviceEffects.standby) coreDeviceEffects.standby(_standby);
    });
    if (_standby) {
        var infoTimer = w.__ottCoreVideoInfoTimer;
        w.__ottCoreVideoInfoTimer = null;
        if (infoTimer) clearInterval(infoTimer.id);
        // Closing a browsing overlay must not restore its preview or PiP stream.
        clearTimeout(w.previewTimer);
        w.previewChan = null;
        w.pipIndex = null;
        attempt(function () {
            if (typeof w.closeList === "function") w.closeList(false);
        });
        attempt(function () {
            var queue = w.__ottPlexQueue;
            if (queue && typeof queue.stop === "function") queue.stop();
        });
        attempt(function () {
            if (typeof stbStop === "function") stbStop();
        });
        attempt(function () {
            if (typeof stbStopPip === "function") stbStopPip();
        });
        document.body.style.backgroundColor = "#000";
        var launchEl = document.getElementById("launch");
        if (launchEl) {
            launchEl.style.display = "block";
            launchEl.innerHTML =
                '<div style="text-align:center;padding-top:40%;color:#666;font-size:200%;">' +
                (window.standbyText || "STANDBY") +
                "</div>";
        }
    } else {
        document.body.style.backgroundColor = "";
        if (typeof window.startPlayer === "function") window.startPlayer();
    }
    if (typeof window.setSleepTimeout === "function") window.setSleepTimeout();
}

/** Toggle standby; remote Stop can reassert teardown without waking. */
export function stbToggleStandby(): void {
    stbSetStandby(!stbIsStandby());
}

/** Convenience wrapper for stbToggleStandby. */
export function toggleStandby(): void {
    stbToggleStandby();
}

/** Safely invoke stbToggleAspectRatio if it exists. */
export function toggleAspectRatio(): void {
    if (typeof stbToggleAspectRatio === "function") stbToggleAspectRatio();
}

/** Safely invoke stbToggleZoom if it exists. */
export function toggleZoom(): void {
    if (typeof stbToggleZoom === "function") stbToggleZoom();
}

/** Safely invoke stbToggleAudioTrack if it exists. */
export function toggleAudioTrack(): void {
    if (typeof stbToggleAudioTrack === "function") stbToggleAudioTrack();
}

/** Safely invoke stbToggleSubtitle if it exists. */
export function toggleSubtitle(): void {
    if (typeof stbToggleSubtitle === "function") stbToggleSubtitle();
}

/**
 * Back up portable STB preferences locally, excluding credentials, consent and nested backups.
 *
 * Side effects: Writes to localStorage; calls showShift on success.
 */
export function saveAllOptions(): void {
    try {
        var items = portableSettingsSnapshot(window.stbGetAllItems());
        // An embedded panel owns its own backup slot on the shared origin.
        localStorage.setItem(
            ((window as any).OTTInstanceNamespace || "") +
                "stb_settings_backup",
            JSON.stringify(items)
        );
        window.showShift(_("Settings saved to storage"));
    } catch (e) {}
}

/**
 * Restore ordinary preferences from a local backup (created by saveAllOptions).
 * Preserves local credentials and disconnects outbound command delivery.
 *
 * Side effects: Reads from localStorage; calls stbClearAllItems and stbSetItem for each key.
 */
export function loadAllOptions(): void {
    try {
        var d = localStorage.getItem(
            ((window as any).OTTInstanceNamespace || "") + "stb_settings_backup"
        );
        if (!d) {
            window.showShift(_("No saved settings found"));
            return;
        }
        restoreLocalSettingsSnapshot(JSON.parse(d));
        window.showShift(_("Settings loaded from storage"));
    } catch (e) {}
}

/**
 * Scale the entire body element to fit within the viewport while maintaining
 * the design canvas aspect ratio (1280×720 by default).
 *
 * Side effects: Sets CSS `transform: scale(...)` on <body>.
 */
export function setTransform(): void {
    var wi = window.wi || 1280;
    var hi = window.hi || 720;
    $("body").css(
        "transform",
        "scale(" +
            Math.min(window.innerWidth / wi, window.innerHeight / hi) +
            ")"
    );
}

/** Cleanup handler: stop playback on page unload. */
export function unload(): void {
    stbStop();
}

/**
 * Legacy player-initialization helper. This does not configure OS startup.
 * Prefer the registered key; preserve old installs only when it is absent.
 *
 * Side effects: Calls startPlayer() if autorun is enabled.
 */
export function setAutorun(): void {
    var autorun = window.stbGetItem ? window.stbGetItem("sAutorun") : null;
    if (autorun == null && window.stbGetItem)
        autorun = window.stbGetItem("stb_autorun");
    if (autorun === "1" && typeof window.startPlayer === "function") {
        window.startPlayer();
    }
}

/** On DOM ready, set a pointer cursor on the body (touch/STB UI convention). */
if (typeof document !== "undefined" && document.body) {
    document.body.style.cursor = "pointer";
}

/** Modern browser engines are ports; the backend owns the request and observations. */
var coreMediaBackend: any = null;
var coreLiveRecovery: any = null;
/** Called by committed settings effects; disabled mode creates no polling timer. */
function configureLiveRecovery(): void {
    if (!coreLiveRecovery) return;
    if (coreLiveRecovery.detachUI) coreLiveRecovery.detachUI();
    coreLiveRecovery.detachUI = null;
    coreLiveRecovery.configure();
    var w = window as any;
    if (!(w.sLiveRecoveryAttempts > 0 && w.sLiveRecoveryAttempts <= 5)) return;
    // Observe presentation only while enabled. Zero retains the original engine listeners.
    var refresh = function () {
        coreLiveRecovery.refresh();
        if (w.__ottLiveRecoveryOSD)
            w.__ottLiveRecoveryOSD.render(coreLiveRecovery.snapshot().status);
    };
    var unsubscribe = coreMediaBackend.subscribe(refresh);
    var media = typeof video !== "undefined" ? video : null;
    var events = [
        "timeupdate",
        "playing",
        "pause",
        "seeking",
        "emptied",
        "enterpictureinpicture",
        "leavepictureinpicture",
    ];
    if (media && typeof media.addEventListener === "function")
        events.forEach(function (name) {
            media!.addEventListener(name, refresh);
        });
    if (
        typeof document !== "undefined" &&
        typeof document.addEventListener === "function"
    )
        document.addEventListener("visibilitychange", refresh);
    coreLiveRecovery.detachUI = function () {
        unsubscribe();
        if (media && typeof media.removeEventListener === "function")
            events.forEach(function (name) {
                media!.removeEventListener(name, refresh);
            });
        if (
            typeof document !== "undefined" &&
            typeof document.removeEventListener === "function"
        )
            document.removeEventListener("visibilitychange", refresh);
    };
}
(window as any).configureLiveRecovery = configureLiveRecovery;
function sampleCoreLiveRecovery(): LiveRecoverySample | null {
    var w = window as any;
    var playback = w.__ottClassicPlayback;
    var handle = coreMediaBackend.current();
    if (
        !playback ||
        !handle ||
        !handle.active() ||
        !w.__ottCoreTransport ||
        w.stbPlay !== w.__ottCoreTransport.play
    )
        return null;
    var state = playback.snapshot();
    if (
        !state.target ||
        state.target.kind !== "live" ||
        state.phase === "stopped"
    )
        return null;
    var media = video;
    if (!media) return null;
    var attempt = coreStreamAttempt && coreStreamAttempt.state();
    return {
        activity: JSON.stringify(coreAttemptCounters || {}),
        blocked:
            state.phase === "paused" ||
            w.forcePlay === false ||
            media.seeking ||
            media.ended ||
            (media.paused && handle.snapshot().phase !== "loading") ||
            document.visibilityState === "hidden" ||
            w.navigator.onLine === false ||
            !!(w.__ottKiosk && w.__ottKiosk.enabled()) ||
            !!(coreAvTest && coreAvTest.active()),
        handleId: handle.id,
        key: JSON.stringify([
            state.target.sourceId,
            state.target.channelId,
            state.generation,
        ]),
        position: media.currentTime,
        ready: !media.paused && media.readyState >= 2,
        recovering: !!(attempt && attempt.pending),
        terminal: !!(attempt && attempt.terminal),
    };
}

var coreDeviceEffects: any = {};
export function getCoreMediaBackend(): any {
    if (coreMediaBackend) return coreMediaBackend;
    coreMediaBackend = (window as any).__ottMediaBackend.create({
        admitted: function () {
            return !stbIsStandby();
        },
        beforeIntent: function (): boolean {
            var globalRouter = (window as any).__ottGlobalFavorites?.router;
            var intentSession = _playSession,
                intentDriver = (window as any).__ottActiveProviderDriver;
            if (globalRouter?.busy()) globalRouter.cancel();
            if (
                intentSession !== _playSession ||
                intentDriver !== (window as any).__ottActiveProviderDriver
            )
                return false;
            var driver = (window as any).__ottActiveProviderDriver;
            if (
                !driver ||
                driver.id !== "offline" ||
                typeof driver.commitStartupPreview !== "function"
            )
                return true;
            var session = _playSession;
            var committed = driver.commitStartupPreview();
            return (
                committed !== false &&
                session === _playSession &&
                driver === (window as any).__ottActiveProviderDriver
            );
        },
        beforeSeek: function (position: number): (() => void) | void {
            var playback = (window as any).__ottClassicPlayback;
            if (playback && playback.beforeSeek)
                return playback.beforeSeek(position);
        },
        clearInterval: function (timer: any) {
            clearInterval(timer);
        },
        context: function () {
            var playback = (window as any).__ottClassicPlayback;
            if (!playback) return null;
            var state = playback.snapshot();
            var owner = playback.context();
            return state.target
                ? {
                      active: owner.isCurrentBackend,
                      generation: state.generation,
                      kind: state.target.kind,
                      position: state.position,
                      sourceActive: owner.isCurrentSource,
                  }
                : null;
        },
        emit: function (
            context: any,
            type: string,
            position: number,
            duration: number,
            sourceStop?: any
        ) {
            var playback = (window as any).__ottClassicPlayback;
            if (playback) {
                var completion =
                    type === "ended" && context.kind === "vod"
                        ? (
                              window as any
                          ).__ottGlobalFavorites?.navigation?.prepareEnded(
                              context.generation
                          )
                        : null;
                var command: any = {
                    duration: duration,
                    generation: context.generation,
                    position: position,
                    type: type === "ended" ? "stop" : type,
                };
                if (type === "stop" && sourceStop)
                    command.sourceStop = sourceStop;
                // A finite provider archive stream ends at its request time or
                // programme end: continue from the same instant, no jump.
                var ended = type === "ended" ? playback.snapshot() : null;
                var resumeAt =
                    ended &&
                    context.kind === "archive" &&
                    ended.generation === context.generation &&
                    ended.target &&
                    ended.target.kind === "archive"
                        ? ended.target.archiveStart + ended.position
                        : 0;
                playback.command(command);
                if (resumeAt && Math.abs(resumeAt - _coreArchiveEnded) > 1) {
                    _coreArchiveEnded = resumeAt;
                    setTimeout(function () {
                        var host = window as any;
                        var now = playback.snapshot();
                        // Stopping advances the generation by one; any other
                        // change means the viewer already started something else.
                        if (
                            now.generation !== context.generation + 1 ||
                            now.phase !== "stopped" ||
                            typeof host.playArchive !== "function" ||
                            host.fileArchive ||
                            Date.now() / 1000 - resumeAt < 30
                        )
                            return;
                        host.playArchive(resumeAt);
                    }, 0);
                }
                var media = (window as any).__ottMedia;
                if (type === "ended" && context.kind === "vod" && media)
                    media.ended(context.generation + 1, completion);
            }
        },
        observedPosition: function (position: number): void {
            var playback = (window as any).__ottClassicPlayback;
            if (playback && playback.observedPosition)
                playback.observedPosition(position);
        },
        open: openCoreEngineLease,
        resolve: function (
            url: string,
            done: (url: string | null, transport?: MediaSourceTransport) => void
        ) {
            var companion = (window as any).__ottMediaCompanion;
            if (companion && companion.isSource(url))
                return companion.resolve(url, done);
            var driver = (window as any).__ottActiveProviderDriver;
            if (url.indexOf("ottplay-stalker:") === 0 || coreCompat(url)) {
                if (driver && driver.resolveStream)
                    return driver.resolveStream(url, done);
                done(null);
            } else done(url);
            return function () {};
        },
        setInterval: function (callback: () => void, delay: number) {
            return setInterval(callback, delay);
        },
    });
    coreLiveRecovery = (window as any).__ottLiveRecovery.create({
        clearInterval: function (timer: any) {
            clearInterval(timer);
        },
        now: function () {
            return performance.now();
        },
        report: function (status: LiveRecoveryStatus) {
            var osd = (window as any).__ottLiveRecoveryOSD;
            if (osd) osd.render(status);
        },
        restart: function () {
            return coreMediaBackend.restart(false);
        },
        sample: sampleCoreLiveRecovery,
        setInterval: function (callback: () => void, delay: number) {
            return setInterval(callback, delay);
        },
        settings: function () {
            var w = window as any;
            return {
                attempts: w.sLiveRecoveryAttempts,
                timeout: w.sLiveRecoveryTimeout,
            };
        },
    });
    configureLiveRecovery();
    return coreMediaBackend;
}
function openCoreEngineLease(
    request: any,
    event: (type: string) => void,
    cssOnly = false
): MediaEngineLease {
    var pip = request.lane === "pip";
    if (!pip && typeof applyChannelPreference === "function") {
        applyChannelPreference("aAspects", setAspect);
        applyChannelPreference("aZooms", setZoom);
    }
    if (pip && coreDeviceEffects.pip && !cssOnly) {
        stopCorePipEngine();
        var nativePipLease = coreDeviceEffects.pip.open(
            request,
            function (playbackUrl: string) {
                // Keep request identity on the original source while the fallback
                // decoder uses the same authenticated transport as native PiP.
                var fallbackRequest =
                    playbackUrl === request.url
                        ? request
                        : Object.assign({}, request, { url: playbackUrl });
                return openCoreEngineLease(fallbackRequest, event, true);
            }
        );
        var disposePipLease = nativePipLease.dispose;
        nativePipLease.dispose = function (replaced?: boolean) {
            disposePipLease(replaced);
            if (coreCompat(request.url)) cancelCoreCompat(request.url);
        };
        return nativePipLease;
    }
    var media = pip ? videoPip : video;
    // Optional device engines retain the same request ownership and UI commands.
    if (coreDeviceEffects.engine) {
        if (!pip) {
            setCoreDemoMute((window as any).ottplayDemoActive === true);
            resetCoreNativeBitrate();
            var policy = (window as any).__ottStreamPolicy;
            if (policy) {
                policy.reset();
                policy.begin("native", false);
            }
        }
        var optionalEngine = coreDeviceEffects.engine(request, event, media);
        var disposeEngine = optionalEngine.dispose;
        optionalEngine.dispose = function (replaced?: boolean) {
            disposeEngine(replaced);
            if (coreCompat(request.url)) cancelCoreCompat(request.url);
            if (!pip) setCoreDemoMute(false);
        };
        return optionalEngine;
    }
    var listeners: Array<{
        name: string;
        callback: () => void;
    }> = [];
    var trackListeners: Array<{
        target: any;
        callback: () => void;
    }> = [];
    var session = pip ? _corePipSession + 1 : _playSession + 1;
    function sourcePosition(): number {
        if (!pip) {
            if (_corePendingSeekPosition !== null)
                return _corePendingSeekPosition;
            // Before the replacement HLS has buffered, currentTime may still
            // be zero. Keep the requested source position through pause/quit.
            if (
                hlsInstance &&
                !hlsInstance.hasEnoughToStart &&
                isFinite(hlsInstance.config.startPosition) &&
                hlsInstance.config.startPosition >= 0
            )
                return hlsInstance.config.startPosition;
        }
        return media ? media.currentTime : 0;
    }
    function active() {
        return (
            session === (pip ? _corePipSession : _playSession) &&
            media === (pip ? videoPip : video)
        );
    }
    function observe() {
        if (media && typeof media.addEventListener === "function")
            [
                "playing",
                "pause",
                "timeupdate",
                "ended",
                "error",
                "loadedmetadata",
            ].forEach(function (name) {
                var callback = function () {
                    if (
                        !pip &&
                        name === "ended" &&
                        active() &&
                        media &&
                        (window as any).forcePlay !== false &&
                        coreStreamAttempt?.droppedHttp() &&
                        (media.error ||
                            (isFinite(media.duration) &&
                                media.currentTime + 0.25 < media.duration))
                    ) {
                        if (!media.error) coreStreamFailure("network");
                        return;
                    }
                    if (active()) event(name);
                    if (!pip && name === "playing" && active()) {
                        var policy = (window as any).__ottStreamPolicy;
                        if (policy) policy.report({ state: "playing" });
                    }
                    if (!pip && name === "error" && active()) {
                        var nativeAttempt = _coreNativeAttempt;
                        setTimeout(function () {
                            if (
                                active() &&
                                nativeAttempt === _coreNativeAttempt &&
                                _corePlaybackMode === 0 &&
                                !(
                                    _coreAutoCancel && _coreAutoCancel.pending()
                                ) &&
                                media &&
                                media.error
                            )
                                coreStreamFailure(
                                    coreStreamAttempt?.nativeFailureKind(
                                        media.error.code
                                    ) || "decode"
                                );
                        }, 0);
                    }
                };
                listeners.push({ callback: callback, name: name });
                media!.addEventListener(name, callback);
            });
    }
    if (!pip && media) {
        ["audio", "subtitle"].forEach(function (kind) {
            var list =
                kind === "audio"
                    ? (media as any).audioTracks
                    : media!.textTracks;
            if (
                !list ||
                typeof list.addEventListener !== "function" ||
                typeof list.removeEventListener !== "function"
            )
                return;
            var callback = function () {
                if (!active()) return;
                if (kind === "subtitle") setSubtitleTrack();
                else setSubtitleTrack(undefined, true);
            };
            list.addEventListener("addtrack", callback);
            if (kind === "subtitle") list.addEventListener("change", callback);
            trackListeners.push({ callback: callback, target: list });
        });
    }
    var lease: MediaEngineLease = {
        diagnosticAttempt: function () {
            return active() && !pip
                ? Object.assign({}, coreAttemptCounters)
                : null;
        },
        diagnosticEngine: function () {
            if (!active() || !media) return null;
            var hls = pip ? hlsPipInstance : hlsInstance;
            if (hls && hls.media === media) return "hls.js";
            var shaka = !pip && window.player;
            if (
                shaka &&
                shaka.getMediaElement &&
                shaka.getMediaElement() === media
            )
                return "shaka";
            return (pip ? corePipNativeAttached : coreNativeAttached)
                ? "html5"
                : null;
        },
        diagnosticMedia: function () {
            if (!active() || !media) return null;
            var hls = pip ? hlsPipInstance : hlsInstance,
                policy = pip
                    ? initialPipHlsBufferPolicy
                    : initialHlsBufferPolicy;
            return {
                hls: hls,
                initialHlsBufferPolicy:
                    hls && policy ? Object.assign({}, policy) : null,
                media: media,
            };
        },
        dispose: function () {
            listeners.forEach(function (listener) {
                if (media && typeof media.removeEventListener === "function")
                    media.removeEventListener(listener.name, listener.callback);
            });
            listeners = [];
            trackListeners.forEach(function (listener) {
                listener.target.removeEventListener(
                    "addtrack",
                    listener.callback
                );
                listener.target.removeEventListener(
                    "change",
                    listener.callback
                );
            });
            trackListeners = [];
            if (!active()) return;
            if (pip) stopCorePipEngine();
            else stopCoreEngine();
        },
        pause: function () {
            if (!active() || !media) return;
            if (!pip) _corePauseRevision++;
            (window as any).forcePlay = false;
            if (!pip && coreStreamAttempt) coreStreamAttempt.pause();
            if (!pip && (window as any).__ottPlaybackFeedback)
                (window as any).__ottPlaybackFeedback.stop();
            media.pause();
            if (!pip && (window as any).__ottCoreCompatibilityUrl) {
                if (coreField(hlsInstance, "stopLoad")) hlsInstance.stopLoad();
                cancelCoreCompat((window as any).__ottCoreCompatibilityUrl);
            }
        },
        relativeSample: function () {
            if (
                !active() ||
                pip ||
                !media ||
                media.seeking ||
                media.ended ||
                !media.seekable ||
                media.seekable.length === 0
            )
                return null;
            return {
                duration: media.duration,
                paused: media.paused,
                position: media.currentTime,
                ready: media.readyState,
            };
        },
        relativeSeek: function (position: number, paused: boolean) {
            if (
                !active() ||
                pip ||
                !media ||
                media.seeking ||
                media.ended ||
                !media.seekable ||
                _corePendingSeek !== null
            )
                return false;
            var inRange = false;
            for (var i = 0; i < media.seekable.length; i++)
                if (
                    position >= media.seekable.start(i) &&
                    position <= media.seekable.end(i)
                )
                    inRange = true;
            if (!inRange || !active()) return false;
            (window as any).forcePlay = !paused;
            seekCoreMedia(position, session);
            return true;
        },
        resume: function () {
            if (!active() || !media) return;
            var waitingForPlayback =
                media.paused ||
                media.readyState < 3 ||
                (window as any).forcePlay === false;
            if (!pip && waitingForPlayback) _corePauseRevision++;
            (window as any).forcePlay = true;
            var feedback = !pip && (window as any).__ottPlaybackFeedback;
            if (!pip && coreCompanionPreparing) {
                if (feedback) feedback.prepare();
                return;
            }
            if (
                !pip &&
                waitingForPlayback &&
                (window as any).__ottCoreCompatibilityUrl
            ) {
                seekCoreMedia(sourcePosition(), session);
                return;
            }
            // Repeated Play on ready media emits no new playing event. It must
            // neither create a deadline nor extend an existing buffering wait.
            if (feedback && waitingForPlayback && !feedback.visible())
                feedback.begin(false, true);
            if (!pip && coreStreamAttempt && coreStreamAttempt.resume()) return;
            playCoreMedia(media);
        },
        sample: function () {
            return {
                duration: media ? media.duration : NaN,
                paused: !media || media.paused,
                position: sourcePosition(),
                ready: media ? media.readyState : 0,
            };
        },
        seek: function (position: number) {
            if (active() && !pip) seekCoreMedia(position, session);
        },
        selectTrack: function (kind: string, index: number) {
            if (!active()) return;
            if (kind === "audio" || kind === "subtitle")
                avTracks(media, index, kind === "audio");
        },
        supportsPausedStart: !pip,
        tracks: function (kind: string) {
            if (!active() || !media) return [];
            return avTracks(media, undefined, kind === "audio");
        },
    };
    try {
        if (pip) {
            observe();
            startCorePipEngine(request.url, false, request.transport);
        } else
            startCoreEngine(
                request.url,
                request.position,
                observe,
                request.paused === true,
                request.sourceUrl || request.url,
                request.transient === true,
                request.transport,
                function (type) {
                    if (active()) event(type);
                },
                request.metadata
            );
    } catch (error) {
        lease.dispose();
        throw error;
    }
    return lease;
}

var coreAvTest: any = null;
var coreAvTestTimer: any = null;
function finishCoreAvTest(): void {
    if (coreAvTest) coreAvTest.finish();
}
function startCoreAvTest(): boolean {
    if (!video || coreDeviceEffects.engine || stbIsStandby()) return false;
    if (coreAvTest && coreAvTest.active()) return true;
    var media = video,
        muted = _coreDemoMute ? _coreDemoMute.muted : media.muted;
    var test = getCoreMediaBackend().preview(
        "https://mantra-basin-76mq.here.now/diagnostics/av-v1.mp4",
        function (reason: string) {
            if (reason === "error") showShift(_("Stream could not be played"));
            if (coreAvTestTimer !== null) clearTimeout(coreAvTestTimer);
            coreAvTestTimer = null;
            coreAvTest = null;
            if (video === media && !media.muted) media.muted = muted;
        }
    );
    if (!test) return false;
    if (test.active()) {
        coreAvTest = test;
        media.muted = false;
        // A failed/missing end event must not leave the diagnostic decoder forever.
        coreAvTestTimer = setTimeout(function () {
            test.finish();
        }, 15000);
    }
    return true;
}
(window as any).__ottAvTest = {
    start: startCoreAvTest,
    stop: finishCoreAvTest,
};

export function stbPlayPip(url: string): void {
    if (stbIsStandby()) return;
    if ((window as any).__ottKiosk && (window as any).__ottKiosk.enabled())
        return;
    getCoreMediaBackend().open({ lane: "pip", url: url });
}
export function stbStopPip(): void {
    getCoreMediaBackend().stop("pip");
}
if (typeof window !== "undefined") {
    (window as any).__ottCoreBackend = getCoreMediaBackend;
    // Observers must not create a backend or trigger transport reconciliation.
    (window as any).__ottCoreBackendPeek = function () {
        return coreMediaBackend;
    };
    (window as any).__ottCoreTransport = {
        configure: function (effects: any) {
            Object.keys(effects).forEach(function (key) {
                coreDeviceEffects[key] = effects[key];
            });
        },
        play: stbPlay,
        // Only fixed source/catalogue dispatch call sites use this internal stop.
        stopForSelection: stopCoreForSelection,
        stopForSource: function () {
            if ((window as any).__ottGlobalFavoritesHandoff?.current())
                stopCorePlayback();
            else stbStop();
        },
    };
}
/** Shared guards avoid duplicating ES5 optional-call expansion in every engine. */
function coreCompat(url: string): boolean {
    var local = (window as any).__ottLocalMedia;
    return !!(
        local &&
        local.compatibilityPlayback &&
        local.compatibilityPlayback(url)
    );
}
function cancelCoreCompat(url: string): void {
    var local = (window as any).__ottLocalMedia;
    if (local && local.cancelPlayback) local.cancelPlayback(url);
}
function coreField(owner: any, key: string): any {
    return owner == null ? undefined : owner[key];
}
function coreDiag(type: string, detail?: string, url?: string): void {
    var feedback = (window as any).__ottPlaybackFeedback;
    if (type === "peek") {
        if (feedback && feedback.peek) feedback.peek();
    } else if (feedback && feedback.note) feedback.note(type, detail, url);
}
/** Engine facts for the terminal-failure diagnostics screen. */
(window as any).__ottFailureContext = function (): string[] {
    var error = coreField(video, "error");
    return [
        "engine=" +
            (coreDeviceEffects.engineName || _corePlaybackMode) +
            " pref=" +
            playerMode +
            " autoHls=" +
            _coreAutoHlsUsed +
            " native=" +
            coreNativeAttached,
        "n=" + JSON.stringify(coreAttemptCounters || {}),
        "verr=" +
            (coreField(error, "code") || 0) +
            " t=" +
            (video ? Number(video.currentTime).toFixed(1) : "?") +
            " " +
            (video ? video.videoWidth + "x" + video.videoHeight : ""),
    ];
};

function coreCall(owner: any, key: string, args: any[], flags: number): any {
    if (flags & 1 && owner == null) return;
    var fn = owner[key];
    if (flags & 2 && fn == null) return;
    return fn.apply(owner, args);
}
