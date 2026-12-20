version += " samsung-tizen-0219";
// Samsung TV Web keycodes, not the legacy platform's remote constants.
// https://developer.samsung.com/smarttv/develop/guides/user-interaction/remote-control.html
var keys = {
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
var strEXIT = "RETURN";
var strENTER = "ENTER";
var strTools = "TOOLS";
var strRETURN = "RETURN";
var strSETUP = "MENU";
// Samsung handles these keys and shows its own volume OSD when the TV volume
// control is in use, so they must not be registered with the application.
var tizenVolumeKeys = ["VolumeUp", "VolumeDown", "VolumeMute"];
function tizenInputDevice() {
    try {
        var input = window.tizen && window.tizen.tvinputdevice;
        return input && typeof input.registerKey === "function" ? input : null;
    } catch (e) {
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
var tizenRegisteredLongPressNames = [];
function tizenLongPressNames(input, entry) {
    try {
        var supported =
            typeof input.getSupportedKeys === "function"
                ? input.getSupportedKeys()
                : null;
        var found = [];
        if (supported) {
            for (var i = 0; i < supported.length; i++)
                if (supported[i] && supported[i].code === entry.code)
                    found.push(supported[i].name);
        }
        if (found.length) return found;
    } catch (e) {}
    return entry.names;
}
// The setting is persisted before the settings registry is loaded, so read the
// stored value first and fall back to the window global during tests/hosted use.
function tizenNoNumberKeysEnabled() {
    var host = window;
    try {
        if (typeof host.stbGetItem === "function") {
            var stored = host.stbGetItem("sNoNumbersKeys");
            if (stored !== undefined && stored !== null && stored !== "")
                return String(stored) === "1";
        }
    } catch (e) {}
    try {
        return !!host.sNoNumbersKeys;
    } catch (e) {
        return false;
    }
}
var baseTizenEventToKeyCode = window.stbEventToKeyCode;
window.stbEventToKeyCode = function (event) {
    if (event && tizenNoNumberKeysEnabled()) {
        var code = event.keyCode || event.which || 0;
        var key = event.key || "";
        if (code === tizenLongPressToolsKey || key === "XF86TTXMIX")
            return keys.TOOLS;
        if (code === tizenLongPressAudioKey || key === "XF86Caption")
            return keys.AUDIO;
    }
    return typeof baseTizenEventToKeyCode === "function"
        ? baseTizenEventToKeyCode.call(this, event)
        : (event && (event.keyCode || event.which)) || 0;
};
// Samsung's TV audio API (tizen.tvaudiocontrol, or webapis.audiocontrol where
// a firmware exposes it), or null when the platform does not provide it.
function tizenAudioControl() {
    try {
        var api =
            (window.tizen && window.tizen.tvaudiocontrol) ||
            (window.webapis && window.webapis.audiocontrol);
        if (
            !api ||
            typeof api.getVolume !== "function" ||
            typeof api.setVolume !== "function"
        )
            return null;
        tizenNormalizeVolume(api.getVolume());
        return api;
    } catch (e) {
        return null;
    }
}
// "Use TV volume control" is stored before the settings registry is loaded, so
// read the persisted value directly. Missing or invalid values use the default.
function tizenTvVolumeEnabled() {
    try {
        return !(
            typeof window.stbGetItem === "function" &&
            window.stbGetItem("sTvVolumeControl") === "0"
        );
    } catch (e) {
        return true;
    }
}
// Native audiocontrol when it is selected and working; otherwise null so the
// caller keeps the player's <video> behavior.
function tizenNativeAudio() {
    return tizenTvVolumeEnabled() ? tizenAudioControl() : null;
}
function tizenNormalizeVolume(value) {
    var level = Number(value);
    if (typeof value === "boolean" || value === null || !isFinite(level))
        throw new Error("Invalid TV volume");
    return Math.max(0, Math.min(100, Math.round(level)));
}
// null when the platform cannot report the mute state.
function tizenMuteState(api) {
    try {
        if (typeof api.getMute === "function") return api.getMute() === true;
        if (typeof api.isMute === "function") return api.isMute() === true;
    } catch (e) {}
    return null;
}
// The native volume owns loudness, so the media element stays at full scale.
function tizenPinVideoVolume() {
    try {
        var media = document.getElementById("video");
        if (media && media.volume !== 1) media.volume = 1;
    } catch (e) {}
}
function tizenNotifyPlayerState() {
    try {
        if (window.__ottPlayerState) window.__ottPlayerState.changed();
    } catch (e) {}
}
// Register the long-press keys while the setting is on and release them when
// it is off.
function tizenSyncLongPressKeys(input) {
    var wanted = tizenNoNumberKeysEnabled();
    var i;
    var j;
    if (wanted) {
        for (i = 0; i < tizenLongPressKeys.length; i++) {
            var names = tizenLongPressNames(input, tizenLongPressKeys[i]);
            for (j = 0; j < names.length; j++) {
                try {
                    input.registerKey(names[j]);
                    if (tizenRegisteredLongPressNames.indexOf(names[j]) === -1)
                        tizenRegisteredLongPressNames.push(names[j]);
                } catch (e) {}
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
        } catch (e) {}
    }
    tizenRegisteredLongPressNames.length = 0;
}
function registerTizenRemoteKeys() {
    var input = tizenInputDevice();
    if (!input) return;
    var nativeVolume = tizenNativeAudio() !== null;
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
        } catch (e) {
            // One unavailable key or privilege must not stop player startup
            // or prevent registration of the remaining supported keys.
        }
    }
    if (tizenNoNumberKeysEnabled()) tizenSyncLongPressKeys(input);
}
// Capture the existing initializer before assigning the device wrapper.
var _baseStbInit = typeof stbInit === "function" ? stbInit : function () {};
stbInit = function () {
    var baseInitResult = _baseStbInit.apply(this, arguments);
    registerTizenRemoteKeys();
    try {
        if (typeof tizen !== "undefined") {
            console.log("[stb] Samsung Tizen platform detected");
        }
    } catch (e) {}
    try {
        var nativeAudio = tizenNativeAudio();
        if (nativeAudio) {
            // The TV volume is the source of truth; read it instead of restoring one.
            tizenPinVideoVolume();
            console.log(
                "[stb] Samsung TV volume " +
                    tizenNormalizeVolume(nativeAudio.getVolume())
            );
        }
    } catch (e) {}
    return baseInitResult;
};
// TV volume: read and write the native level (0-100). Without the API, with
// the setting off, or when the API throws, the <video> element behavior stays.
var _baseStbGetVolume =
    typeof stbGetVolume === "function"
        ? stbGetVolume
        : function () {
              return 100;
          };
var _baseStbSetVolume =
    typeof stbSetVolume === "function" ? stbSetVolume : function () {};
var _baseStbToggleMute =
    typeof stbToggleMute === "function" ? stbToggleMute : function () {};
stbGetVolume = function () {
    var api = tizenNativeAudio();
    if (api) {
        try {
            return tizenNormalizeVolume(api.getVolume());
        } catch (e) {}
    }
    return _baseStbGetVolume.apply(this, arguments);
};
stbSetVolume = function (v) {
    var api = tizenNativeAudio();
    if (api) {
        var level;
        try {
            level = tizenNormalizeVolume(v);
        } catch (e) {
            return;
        }
        try {
            api.setVolume(level);
            // Raising the level while muted must be audible, as on the remote.
            if (
                level > 0 &&
                typeof api.setMute === "function" &&
                tizenMuteState(api) === true
            )
                api.setMute(false);
            tizenPinVideoVolume();
            tizenNotifyPlayerState();
            return;
        } catch (e) {}
    }
    return _baseStbSetVolume.apply(this, arguments);
};
stbToggleMute = function () {
    var api = tizenNativeAudio();
    if (api && typeof api.setMute === "function") {
        try {
            var muted = tizenMuteState(api);
            if (muted !== null) {
                api.setMute(!muted);
                tizenNotifyPlayerState();
                return;
            }
        } catch (e) {}
    }
    return _baseStbToggleMute.apply(this, arguments);
};
// Native mode is active: the application draws no volume or mute overlay.
window.stbNativeVolumeActive = function () {
    return tizenNativeAudio() !== null;
};
// TV mute state, or null outside native mode so callers use the media element.
window.stbTvMuted = function () {
    var api = tizenNativeAudio();
    return api ? tizenMuteState(api) : null;
};
// Settings UI availability, independent of the saved choice.
window.stbTvVolumeAvailable = function () {
    return tizenAudioControl() !== null;
};
// Settings effect: hand the volume keys to Samsung, or take them back.
window.applyTvVolumeControl = function () {
    var input = tizenInputDevice();
    var nativeMode = tizenNativeAudio() !== null;
    if (nativeMode) tizenPinVideoVolume();
    if (!input) return;
    for (var i = 0; i < tizenVolumeKeys.length; i++) {
        try {
            if (nativeMode) {
                if (typeof input.unregisterKey === "function")
                    input.unregisterKey(tizenVolumeKeys[i]);
            } else input.registerKey(tizenVolumeKeys[i]);
        } catch (e) {}
    }
};
// Settings effect: register or release the long-press keys.
window.applyNoNumbersKeys = function () {
    var input = tizenInputDevice();
    if (input) tizenSyncLongPressKeys(input);
};
