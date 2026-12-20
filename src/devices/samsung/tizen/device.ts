/**
 * Samsung Tizen device stub.
 *
 * Keycodes and platform-specific init for Samsung Tizen TVs.
 * Sets window.keys and overrides stbInit.
 */

import {
    stbGetVolume as baseStbGetVolume,
    stbInit as baseStbInit,
    stbSetVolume as baseStbSetVolume,
    stbToggleMute as baseStbToggleMute,
} from "../../../core";

// https://developer.samsung.com/smarttv/develop/guides/user-interaction/remote-control.html
var tizenKeys = {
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
    LANG: 0,
    LEFT: 37,
    MUTE: 449,
    N0: 48,
    N1: 49,
    N2: 50,
    N3: 51,
    N4: 52,
    N5: 53,
    N6: 54,
    N7: 55,
    N8: 56,
    N9: 57,
    NEXT: 10233,
    PAUSE: 19,
    PIP: 0,
    PLAY: 415,
    PLAYPAUSE: 10252,
    POWER: 10005,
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
    ZOOM: 10122,
};

// Set globals expected by the player
(window as any).keys = tizenKeys;
(window as any).strEXIT = "RETURN";
(window as any).strENTER = "ENTER";
(window as any).strTools = "TOOLS";
(window as any).strRETURN = "RETURN";
(window as any).strSETUP = "MENU";

// Samsung handles these keys and shows its own volume OSD when the TV volume
// control is in use, so they must not be registered with the application.
var tizenVolumeKeys = ["VolumeUp", "VolumeDown", "VolumeMute"];

function tizenInputDevice(): any {
    try {
        var input =
            (window as any).tizen && (window as any).tizen.tvinputdevice;
        return input && typeof input.registerKey === "function" ? input : null;
    } catch {
        return null;
    }
}

// The Samsung Smart Remote without TOOLS and number keys reports the long
// press of "123" as XF86TTXMIX (10200) and the long press of Mute as
// XF86Caption (10221) after TTXMIX and Caption are registered. With
// "Remote (no number buttons)" enabled, map them to TOOLS and AUDIO.
var tizenLongPressToolsKey = 10200;
var tizenLongPressAudioKey = 10221;
// Registered only while the setting is on, so the TV keeps handling these
// long presses itself otherwise. The TV reports the registerable name of each
// code in getSupportedKeys(); firmware differs, so the fixed names are only a
// fallback.
var tizenLongPressKeys = [
    { code: tizenLongPressToolsKey, names: ["TTXMIX", "Teletext"] },
    { code: tizenLongPressAudioKey, names: ["Caption"] },
];
// Names actually accepted by registerKey, so disabling still releases a
// firmware alias even if getSupportedKeys() later fails.
var tizenRegisteredLongPressNames: string[] = [];
function tizenLongPressNames(
    input: any,
    entry: { code: number; names: string[] }
): string[] {
    try {
        var supported =
            typeof input.getSupportedKeys === "function"
                ? input.getSupportedKeys()
                : null;
        var found: string[] = [];
        if (supported) {
            for (var i = 0; i < supported.length; i++)
                if (supported[i] && supported[i].code === entry.code)
                    found.push(supported[i].name);
        }
        if (found.length) return found;
    } catch {
        // Fall back to the fixed names.
    }
    return entry.names;
}

// The setting is persisted before the settings registry is loaded, so read the
// stored value first and fall back to the window global during tests/hosted use.
function tizenNoNumberKeysEnabled(): boolean {
    var host = window as any;
    try {
        if (typeof host.stbGetItem === "function") {
            var stored = host.stbGetItem("sNoNumbersKeys");
            if (stored !== undefined && stored !== null && stored !== "")
                return String(stored) === "1";
        }
    } catch {
        // Fall back to the runtime global below.
    }
    try {
        return !!host.sNoNumbersKeys;
    } catch {
        return false;
    }
}

var baseTizenEventToKeyCode = (window as any).stbEventToKeyCode;
(window as any).stbEventToKeyCode = function (event: any): number {
    if (event && tizenNoNumberKeysEnabled()) {
        var code = event.keyCode || event.which || 0;
        var key = event.key || "";
        if (code === tizenLongPressToolsKey || key === "XF86TTXMIX")
            return tizenKeys.TOOLS;
        if (code === tizenLongPressAudioKey || key === "XF86Caption")
            return tizenKeys.AUDIO;
    }
    return typeof baseTizenEventToKeyCode === "function"
        ? baseTizenEventToKeyCode.call(this, event)
        : (event && (event.keyCode || event.which)) || 0;
};

// Samsung's TV audio API (tizen.tvaudiocontrol, or webapis.audiocontrol where
// a firmware exposes it), or null when the platform does not provide it.
function tizenAudioControl(): any {
    try {
        var host = window as any,
            api =
                (host.tizen && host.tizen.tvaudiocontrol) ||
                (host.webapis && host.webapis.audiocontrol);
        if (
            !api ||
            typeof api.getVolume !== "function" ||
            typeof api.setVolume !== "function"
        )
            return null;
        normalizeTvVolume(api.getVolume());
        return api;
    } catch {
        return null;
    }
}

// "Use TV volume control" is stored before the settings registry is loaded, so
// read the persisted value directly. Missing or invalid values use the default.
function tvVolumeControlEnabled(): boolean {
    try {
        var host = window as any;
        return !(
            typeof host.stbGetItem === "function" &&
            host.stbGetItem("sTvVolumeControl") === "0"
        );
    } catch {
        return true;
    }
}

// Native audiocontrol when it is selected and working; otherwise null so the
// caller keeps the player's <video> behavior.
function nativeAudio(): any {
    return tvVolumeControlEnabled() ? tizenAudioControl() : null;
}

function normalizeTvVolume(value: any): number {
    var level = Number(value);
    if (typeof value === "boolean" || value === null || !isFinite(level))
        throw new Error("Invalid TV volume");
    return Math.max(0, Math.min(100, Math.round(level)));
}

// null when the platform cannot report the mute state.
function tvMuteState(api: any): boolean | null {
    try {
        if (typeof api.getMute === "function") return api.getMute() === true;
        if (typeof api.isMute === "function") return api.isMute() === true;
    } catch {
        // ponytail: unknown state
    }
    return null;
}

// The native volume owns loudness, so the media element stays at full scale.
function pinVideoVolume(): void {
    try {
        var media = document.getElementById("video") as HTMLVideoElement | null;
        if (media && media.volume !== 1) media.volume = 1;
    } catch {
        // ponytail: degrade silently
    }
}

function notifyPlayerState(): void {
    try {
        (window as any).__ottPlayerState?.changed();
    } catch {
        // ponytail: degrade silently
    }
}

// Register the long-press keys while the setting is on and release them when
// it is off.
function syncLongPressKeys(input: any): void {
    var wanted = tizenNoNumberKeysEnabled();
    var i: number;
    var j: number;
    if (wanted) {
        for (i = 0; i < tizenLongPressKeys.length; i++) {
            var names = tizenLongPressNames(input, tizenLongPressKeys[i]);
            for (j = 0; j < names.length; j++) {
                try {
                    input.registerKey(names[j]);
                    if (tizenRegisteredLongPressNames.indexOf(names[j]) === -1)
                        tizenRegisteredLongPressNames.push(names[j]);
                } catch {
                    // ponytail: the key may already be in the requested state
                }
            }
        }
        return;
    }
    if (typeof input.unregisterKey !== "function") return;
    var release = tizenRegisteredLongPressNames.slice();
    if (!release.length) {
        for (i = 0; i < tizenLongPressKeys.length; i++) {
            var fallback = tizenLongPressNames(input, tizenLongPressKeys[i]);
            for (j = 0; j < fallback.length; j++) release.push(fallback[j]);
        }
    }
    for (i = 0; i < release.length; i++) {
        try {
            input.unregisterKey(release[i]);
        } catch {
            // ponytail: the key may already be in the requested state
        }
    }
    tizenRegisteredLongPressNames.length = 0;
}

function registerTizenRemoteKeys(): void {
    var input = tizenInputDevice();
    if (!input) return;
    var nativeVolume = nativeAudio() !== null;
    // Arrows, Enter and Back arrive automatically. Other keys require the
    // tv.inputdevice privilege in the containing Tizen application's manifest.
    var names = [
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
        "VolumeUp",
        "VolumeDown",
        "VolumeMute",
        "ChannelUp",
        "ChannelDown",
        "ChannelList",
        "PreviousChannel",
        "MediaPlayPause",
        "MediaRewind",
        "MediaFastForward",
        "MediaPlay",
        "MediaPause",
        "MediaStop",
        "MediaRecord",
        "MediaTrackPrevious",
        "MediaTrackNext",
        "ColorF0Red",
        "ColorF1Green",
        "ColorF2Yellow",
        "ColorF3Blue",
        "Menu",
        "Tools",
        "Info",
        "Exit",
        "PictureSize",
        "MTS",
        "Guide",
    ];
    for (var i = 0; i < names.length; i++) {
        if (nativeVolume && tizenVolumeKeys.indexOf(names[i]) !== -1) continue;
        try {
            input.registerKey(names[i]);
        } catch {
            // Keep startup and the remaining keys working if a key or the
            // containing application's tv.inputdevice privilege is unavailable.
        }
    }
    if (tizenNoNumberKeysEnabled()) syncLongPressKeys(input);
}

// Hide Samsung launch splash — Tizen 5.5+ exposes setSplashEnabled on webapis.appcommon
function hideSplash(): void {
    try {
        const webapis = (window as any).webapis;
        if (webapis?.appcommon?.setSplashEnabled) {
            webapis.appcommon.setSplashEnabled(false);
        }
    } catch {
        // ponytail: degrade silently
    }
}

// Hide smart-remote cursor — Tizen SDK has no setCursorVisible JS API, use CSS
function hideCursor(): void {
    try {
        document.documentElement.style.cursor = "none";
        document.body.style.cursor = "none";
    } catch {
        // ponytail: degrade silently
    }
}

// Lock window to landscape — Tizen supports portrait, we don't
function lockLandscape(): void {
    try {
        const so = (screen as any).orientation;
        if (so?.lock) {
            so.lock("landscape").catch(() => {
                /* ponytail: some Tizen builds reject; ignore */
            });
        }
    } catch {
        // ponytail: degrade silently
    }
}

// Bring app to foreground — prevent OS from stealing focus during playback
function focusApp(): void {
    try {
        const tizen = (window as any).tizen;
        if (tizen?.application?.getCurrentApplication) {
            tizen.application.getCurrentApplication().requestForeground();
        }
        if (typeof window.focus === "function") window.focus();
    } catch {
        // ponytail: degrade silently
    }
}

// Override stbInit with Tizen-specific init
function stbInit(): void {
    baseStbInit();
    registerTizenRemoteKeys();
    const win = window as any;
    if (typeof win.tizen === "undefined") {
        return;
    }
    console.log("[stb] Samsung Tizen platform detected");
    const nativeVolume = nativeAudio();
    if (nativeVolume) {
        // The TV volume is the source of truth; read it instead of restoring one.
        pinVideoVolume();
        console.log(
            "[stb] Samsung TV volume " +
                normalizeTvVolume(nativeVolume.getVolume())
        );
    }
    hideSplash();
    hideCursor();
    lockLandscape();
    focusApp();
}
(window as any).stbInit = stbInit;

// TV volume: read and write the native level (0-100). Without the API or with
// the setting off, or when the API throws, the <video> element behavior stays.
function stbGetVolume(): number {
    const api = nativeAudio();
    if (api) {
        try {
            return normalizeTvVolume(api.getVolume());
        } catch {
            // ponytail: fall back to the <video> element
        }
    }
    return baseStbGetVolume();
}

function stbSetVolume(v: number): void {
    const api = nativeAudio();
    if (api) {
        let level: number;
        try {
            level = normalizeTvVolume(v);
        } catch {
            return;
        }
        try {
            api.setVolume(level);
            // Raising the level while muted must be audible, as on the remote.
            if (
                level > 0 &&
                typeof api.setMute === "function" &&
                tvMuteState(api) === true
            )
                api.setMute(false);
            pinVideoVolume();
            notifyPlayerState();
            return;
        } catch {
            // ponytail: fall back to the <video> element
        }
    }
    baseStbSetVolume(v);
}

function stbToggleMute(): void {
    const api = nativeAudio();
    if (api && typeof api.setMute === "function") {
        try {
            const muted = tvMuteState(api);
            if (muted !== null) {
                api.setMute(!muted);
                notifyPlayerState();
                return;
            }
        } catch {
            // ponytail: fall back to the <video> element
        }
    }
    baseStbToggleMute();
}

// Native mode is active: the application draws no volume or mute overlay.
function stbNativeVolumeActive(): boolean {
    return nativeAudio() !== null;
}

// TV mute state, or null outside native mode so callers use the media element.
function stbTvMuted(): boolean | null {
    const api = nativeAudio();
    return api ? tvMuteState(api) : null;
}

// Settings UI availability, independent of the saved choice.
function stbTvVolumeAvailable(): boolean {
    return tizenAudioControl() !== null;
}

// Settings effect: hand the volume keys to Samsung, or take them back.
function applyTvVolumeControl(): void {
    const input = tizenInputDevice();
    const nativeMode = nativeAudio() !== null;
    if (nativeMode) pinVideoVolume();
    if (!input) return;
    for (let i = 0; i < tizenVolumeKeys.length; i++) {
        try {
            if (nativeMode) {
                if (typeof input.unregisterKey === "function")
                    input.unregisterKey(tizenVolumeKeys[i]);
            } else input.registerKey(tizenVolumeKeys[i]);
        } catch {
            // ponytail: the key may already be in the requested state
        }
    }
}

(window as any).stbGetVolume = stbGetVolume;
(window as any).stbSetVolume = stbSetVolume;
(window as any).stbToggleMute = stbToggleMute;
(window as any).stbNativeVolumeActive = stbNativeVolumeActive;
(window as any).stbTvMuted = stbTvMuted;
(window as any).stbTvVolumeAvailable = stbTvVolumeAvailable;
(window as any).applyTvVolumeControl = applyTvVolumeControl;

// Settings effect: register or release the long-press keys.
function applyNoNumbersKeys(): void {
    const input = tizenInputDevice();
    if (input) syncLongPressKeys(input);
}
(window as any).applyNoNumbersKeys = applyNoNumbersKeys;
