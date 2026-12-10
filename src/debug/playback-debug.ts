/**
 * Playback realtime debug (opt-in). Concat module — no imports; exposes window.__ottDebug.
 * Zero cost when off: intervals/network/HUD only after isDebugEnabled() at boot.
 * HS5-safe: ES5 classic script, full-width wrapping HUD banner (no flex/gap/grid).
 * Multi-port: tags port/origin/playerId on every event; auto-enable via GET /debug/config.
 */

var OTT_DEBUG_RING_MAX = 800;
var OTT_DEBUG_RING_BYTES = 512 * 1024;
var OTT_DEBUG_EVENT_BYTES = 32 * 1024;
var OTT_DEBUG_INGEST_MS = 2000;
var OTT_DEBUG_HUD_MS = 1000;
var OTT_DEBUG_STALL_MS = 3000;
var OTT_DEBUG_STATS_MS = 30000;

function ottDebugIsEnabled(): boolean {
    try {
        if ((window as any).__OTT_DEBUG__ === true) return true;
        if (
            typeof localStorage !== "undefined" &&
            localStorage.getItem("ottplay_debug") === "1"
        )
            return true;
        var q = typeof location !== "undefined" ? location.search || "" : "";
        if (/(?:^\?|&)debug=(?:1|true)(?:&|$)/.test(q)) return true;
    } catch (_e) {}
    return false;
}

type OttDebugCat = "video" | "hls" | "net" | "stall" | "sys";

interface OttDebugEvent {
    cat: OttDebugCat;
    data?: any;
    msg: string;
    origin?: string;
    playerId?: string;
    port?: string;
    session: string;
    t: number;
    ua?: string;
}

var _ottDbgEnabled = false;
var _ottDbgRing: OttDebugEvent[] = [];
var _ottDbgRingSizes: number[] = [];
var _ottDbgRingBytes = 0;
var _ottDbgDropped = 0;
var _ottDbgSession = "";
var _ottDbgPlayerId = "";
var _ottDbgHudOn = true;
var _ottDbgHudEl: HTMLElement | null = null;
var _ottDbgHudTimer: ReturnType<typeof setInterval> | null = null;
var _ottDbgHudChart: number[][] = [[], [], [], []];
var _ottDbgHudChartMax: number[] = [1, 1, 1, 1];
var OTT_DEBUG_CHART_N = 48;
var _ottDbgIngestTimer: ReturnType<typeof setInterval> | null = null;
var _ottDbgStatsTimer: ReturnType<typeof setInterval> | null = null;
var _ottDbgPending: OttDebugEvent[] = [];
var _ottDbgHls: any = null;
var _ottDbgVideo: HTMLVideoElement | null = null;
var _ottDbgStallTimer: ReturnType<typeof setTimeout> | null = null;
var _ottDbgStallSince = 0;
var _ottDbgLastError = "";
var _ottDbgLastDecodedBytes = 0;
var _ottDbgLastMbps = 0;

var _ottDbgLastTotalFrames = 0;
var _ottDbgLastDroppedFrames = 0;
var _ottDbgLastDroppedDelta = 0;
var _ottDbgLastFps = 0;

// Extended counters (flushed as periodic stats events)
var _ottDbgStallCount = 0;
var _ottDbgStallTotalMs = 0;
var _ottDbgStallMaxMs = 0;
var _ottDbgLastStallMs = 0;
var _ottDbgWaitingCount = 0;
var _ottDbgErrorCount = 0;
var _ottDbgRecoverCount = 0;
var _ottDbgSampleBufAhead = -1;
var _ottDbgSampleBw = -1;
var _ottDbgSampleLevel = -1;
var _ottDbgLocal = false;
var _ottDbgGeneration = 0;
var _ottDbgCleanup: (() => void)[] = [];
var _ottDbgXhrCleanup: (() => void)[] = [];
var _ottDbgHlsCleanup: (() => void) | null = null;
var _ottDbgCaptures: {
    event: (event: OttDebugEvent) => void;
    stopped?: () => void;
}[] = [];

function ottDebugListen(target: any, name: string, listener: any): void {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(name, listener, false);
    _ottDbgCleanup.push(function () {
        target.removeEventListener(name, listener, false);
    });
}

function ottDebugDetachHls(): void {
    var detach = _ottDbgHlsCleanup;
    _ottDbgHlsCleanup = null;
    _ottDbgHls = null;
    if (detach) detach();
    _ottDbgXhrCleanup.slice().forEach(function (dispose) {
        dispose();
    });
}

function ottDebugDeliver(event: OttDebugEvent): void {
    _ottDbgCaptures.slice().forEach(function (capture) {
        if (_ottDbgCaptures.indexOf(capture) < 0) return;
        try {
            // A consumer cannot mutate the local ring or another consumer's event.
            capture.event(JSON.parse(JSON.stringify(event)));
        } catch (_error) {}
    });
}

function ottDebugShortId(): string {
    return Math.random().toString(36).slice(2, 8);
}

function ottDebugPort(): string {
    try {
        if (typeof location === "undefined") return "";
        if (location.port) return String(location.port);
        if (location.protocol === "https:") return "443";
        if (location.protocol === "http:") return "80";
    } catch (_e) {}
    return "";
}

function ottDebugOrigin(): string {
    try {
        if (typeof location !== "undefined" && location.origin)
            return String(location.origin);
    } catch (_e) {}
    return "";
}

function ottDebugUaShort(): string {
    try {
        var ua =
            typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
        if (!ua) return "";
        // Keep short: browser family + OS hint
        var m = ua.match(/(Chrome|Firefox|Safari|Edg|OPR)\/[\d.]+/);
        var browser = m ? m[0] : ua.substring(0, 24);
        var os = "";
        if (ua.indexOf("Macintosh") !== -1) os = "mac";
        else if (ua.indexOf("Windows") !== -1) os = "win";
        else if (ua.indexOf("Android") !== -1) os = "and";
        else if (ua.indexOf("iPhone") !== -1 || ua.indexOf("iPad") !== -1)
            os = "ios";
        else if (ua.indexOf("Linux") !== -1) os = "linux";
        return os ? browser + "/" + os : browser;
    } catch (_e2) {
        return "";
    }
}

function ottDebugEnsurePlayerId(): string {
    if (_ottDbgPlayerId) return _ottDbgPlayerId;
    try {
        if (typeof sessionStorage !== "undefined") {
            var existing = sessionStorage.getItem("ottplay_player_id");
            if (existing) {
                _ottDbgPlayerId = existing;
                return _ottDbgPlayerId;
            }
            var id = "p" + ottDebugShortId();
            sessionStorage.setItem("ottplay_player_id", id);
            _ottDbgPlayerId = id;
            return _ottDbgPlayerId;
        }
    } catch (_e) {}
    _ottDbgPlayerId = "p" + ottDebugShortId();
    return _ottDbgPlayerId;
}

function ottDebugTagEvent(ev: OttDebugEvent): OttDebugEvent {
    ev.port = ottDebugPort();
    ev.origin = ottDebugOrigin();
    ev.playerId = ottDebugEnsurePlayerId();
    var ua = ottDebugUaShort();
    if (ua) ev.ua = ua;
    return ev;
}

function ottDebugRedactText(text: string): string {
    if (text.length > 16384) return "[truncated]";
    // Paths may contain Xtream credentials, so retain only the authority.
    return text
        .replace(/(portal::(?:\[|%5b)key:)[\s\S]*?(\]|%5d)/gi, "$1[redacted]$2")
        .replace(/\b(?:https?|rtsp|rtmp):\/\/[^\s"'<>\\]+/gi, function (url) {
            var match = /^(https?):\/\/([^/?#]+)/i.exec(url);
            if (!match) return "[redacted URL]";
            return (
                match[1] + "://" + match[2].replace(/^.*@/, "") + "/[redacted]"
            );
        })
        .replace(
            /\b(?:username|user|password|passwd|pwd|token|access_token|refresh_token|secret|authorization|api[_-]?key)(?:=|%3d|:)\s*[^\s&"'<>]+/gi,
            "[redacted]"
        )
        .replace(/\b(?:Bearer|Basic)\s+[a-z0-9_~+./=-]+/gi, "[redacted]");
}

function ottDebugRedact(
    value: unknown,
    depth = 0,
    budget = { nodes: 256 }
): unknown {
    if (depth > 8 || budget.nodes-- <= 0) return "[truncated]";
    if (typeof value === "string")
        return ottDebugRedactText(value).slice(0, 2048);
    if (Array.isArray(value)) {
        return value.slice(0, 32).map(function (item) {
            return ottDebugRedact(item, depth + 1, budget);
        });
    }
    if (value && typeof value === "object") {
        var result: Record<string, unknown> = {};
        var keys = 0;
        for (var key in value) {
            if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
            if (++keys > 32 || budget.nodes <= 0) break;
            if (
                key.length > 80 ||
                key === "__proto__" ||
                key === "constructor" ||
                key === "toJSON"
            )
                continue;
            try {
                result[key] =
                    /^(user|pwd|cookie|setcookie|key|auth|credentials?|signature|sig)$|password|passwd|secret|token|authorization|username|apikey/i.test(
                        key.replace(/[-_]/g, "")
                    )
                        ? "[redacted]"
                        : ottDebugRedact(
                              (value as Record<string, unknown>)[key],
                              depth + 1,
                              budget
                          );
            } catch (_error) {
                result[key] = "[unavailable]";
            }
        }
        return result;
    }
    if (
        value === null ||
        typeof value === "boolean" ||
        (typeof value === "number" && isFinite(value))
    )
        return value;
    return "[unavailable]";
}

function ottDebugStore(event: OttDebugEvent): boolean {
    var bytes = ottDebugBodyBytes(JSON.stringify(event));
    if (bytes > OTT_DEBUG_EVENT_BYTES) {
        _ottDbgDropped++;
        return false;
    }
    while (
        _ottDbgRing.length &&
        (_ottDbgRing.length >= OTT_DEBUG_RING_MAX ||
            _ottDbgRingBytes + bytes > OTT_DEBUG_RING_BYTES)
    ) {
        _ottDbgRing.shift();
        _ottDbgRingBytes -= _ottDbgRingSizes.shift() || 0;
        _ottDbgDropped++;
    }
    _ottDbgRing.push(event);
    _ottDbgRingSizes.push(bytes);
    _ottDbgRingBytes += bytes;
    return true;
}

function ottDebugPush(cat: OttDebugCat, msg: string, data?: any): void {
    if (!_ottDbgEnabled) return;
    var ev: OttDebugEvent = ottDebugTagEvent({
        cat: cat,
        msg: ottDebugRedactText(msg).slice(0, 2048),
        session: _ottDbgSession || "-",
        t: Date.now(),
    });
    if (data !== undefined) ev.data = ottDebugRedact(data);
    if (!ottDebugStore(ev)) return;
    if (_ottDbgLocal) _ottDbgPending.push(ev);
    ottDebugDeliver(ev);
    if (
        cat === "stall" ||
        cat === "sys" ||
        msg === "error" ||
        msg === "stats" ||
        msg.indexOf("fatal") !== -1
    ) {
        ottDebugFlushIngest();
    }
}

function ottDebugDump(): string {
    var lines: string[] = [];
    for (var i = 0; i < _ottDbgRing.length; i++) {
        var e = _ottDbgRing[i];
        var extra = e.data !== undefined ? " " + JSON.stringify(e.data) : "";
        var tag =
            (e.port ? " :" + e.port : "") +
            (e.playerId ? " " + e.playerId : "");
        lines.push(
            e.t + " [" + e.session + tag + "] " + e.cat + " " + e.msg + extra
        );
    }
    return lines.join("\n");
}

function ottDebugClear(): void {
    _ottDbgRing = [];
    _ottDbgRingSizes = [];
    _ottDbgRingBytes = 0;
    _ottDbgDropped = 0;
    _ottDbgPending = [];
    _ottDbgLastError = "";
    _ottDbgStallSince = 0;
    _ottDbgStallCount = 0;
    _ottDbgStallTotalMs = 0;
    _ottDbgStallMaxMs = 0;
    _ottDbgLastStallMs = 0;
    _ottDbgWaitingCount = 0;
    _ottDbgErrorCount = 0;
    _ottDbgRecoverCount = 0;
    _ottDbgHudChart = [[], [], [], []];
    _ottDbgHudChartMax = [1, 1, 1, 1];
    _ottDbgLastTotalFrames = 0;
    _ottDbgLastDroppedFrames = 0;
    _ottDbgLastDroppedDelta = 0;
    _ottDbgLastFps = 0;
}

function ottDebugSetHud(on: boolean): void {
    _ottDbgHudOn = !!on;
    try {
        if (typeof localStorage !== "undefined") {
            localStorage.setItem("ottplay_debug_hud", on ? "1" : "0");
            if ((window as any).__ottExtraSettings)
                (window as any).__ottExtraSettings.changed("debugHud");
        }
    } catch (_e) {}
    if (!_ottDbgEnabled) return;
    if (_ottDbgHudOn) {
        ottDebugEnsureHud();
        ottDebugUpdateHud();
    } else if (_ottDbgHudEl && _ottDbgHudEl.parentNode) {
        _ottDbgHudEl.parentNode.removeChild(_ottDbgHudEl);
        _ottDbgHudEl = null;
    }
}

function ottDebugFullscreenActive(): boolean {
    try {
        var w = window as any;
        var d = document as any;
        if (w.__ottTauriNativeFs === true) return true;
        if (
            d.fullscreenElement ||
            d.webkitFullscreenElement ||
            d.mozFullScreenElement ||
            d.msFullscreenElement
        )
            return true;
        // In-app full video window mode (web/OTT targets).
        if (w.isFullscreen === true) return true;
        if (w.isFullscreen === false) return false;
        var box = d.getElementById("vdiv");
        if (box && box.style) {
            var st = box.style;
            if (st.display === "none") return false;
            // stbSetWindow() marks windowed layout.
            if (
                st.right === "auto" &&
                st.bottom === "auto" &&
                st.left &&
                st.left !== "0px" &&
                st.top &&
                st.top !== "0px"
            ) {
                return false;
            }
            // stbToFullScreen() pins to viewport edges.
            if (
                (st.top === "0px" || st.top === "0") &&
                (st.left === "0px" || st.left === "0") &&
                (st.right === "0px" || st.right === "0") &&
                (st.bottom === "0px" || st.bottom === "0")
            ) {
                return true;
            }
            // Fallback by geometry: treat near-full-viewport video box as fullscreen.
            var r = box.getBoundingClientRect
                ? box.getBoundingClientRect()
                : null;
            if (r && r.width > 0 && r.height > 0) {
                var vw =
                    w.innerWidth ||
                    (d.documentElement && d.documentElement.clientWidth) ||
                    0;
                var vh =
                    w.innerHeight ||
                    (d.documentElement && d.documentElement.clientHeight) ||
                    0;
                if (vw > 0 && vh > 0) {
                    var covers =
                        r.width >= vw * 0.9 &&
                        r.height >= vh * 0.9 &&
                        r.left <= vw * 0.05 &&
                        r.top <= vh * 0.05;
                    return covers;
                }
            }
        }
        // When no explicit signal exists, default to showing only when list is not visible.
        // (caller also checks list visibility).
        if (typeof w.isFullscreen === "undefined") return true;
    } catch (_e) {}
    return false;
}

function ottDebugListVisible(): boolean {
    try {
        var w = window as any;
        if (w.isListVisible === true) return true;
        var doc = document as any;
        var $ = w.$ || w.jQuery;
        if ($) {
            // Common list/menu overlays in foss UI.
            if (
                $("#list_osd").is(":visible") ||
                $("#list_window").is(":visible")
            )
                return true;
            if ($("#settings").length && $("#settings").is(":visible"))
                return true;
        } else {
            var ids = ["list_osd", "list_window", "settings"];
            for (var i = 0; i < ids.length; i++) {
                var el = doc.getElementById(ids[i]);
                if (
                    el &&
                    el.style &&
                    el.style.display !== "none" &&
                    el.offsetParent
                )
                    return true;
            }
        }
    } catch (_e) {}
    return false;
}

function ottDebugShouldShowHud(): boolean {
    if (!_ottDbgEnabled || !_ottDbgHudOn) return false;
    if (ottDebugListVisible()) return false;
    if (!ottDebugFullscreenActive()) return false;
    var v =
        _ottDbgVideo ||
        (document.getElementById("video") as HTMLVideoElement | null);
    // Stats are for the video window only. Allow temporary "no video" state before first attach.
    if (!v) {
        try {
            v = document.getElementById("video") as HTMLVideoElement | null;
        } catch (_e) {
            v = null;
        }
    }
    try {
        var box =
            document.getElementById("vdiv") || (v ? v.parentElement : null);
        if (box && (box as any).style && (box as any).style.display === "none")
            return false;
    } catch (_e) {}
    return true;
}

function ottDebugHideHud(): void {
    if (_ottDbgHudEl) _ottDbgHudEl.style.display = "none";
}

function ottDebugEnsureHud(): void {
    if (_ottDbgHudEl || !_ottDbgHudOn) return;
    var el = document.createElement("div");
    el.id = "ott_debug_hud";
    // HS5-safe (no flex/gap/grid/canvas). Absolute panel over fullscreen video only.
    el.style.cssText =
        "position:absolute;top:10px;right:10px;left:auto;width:780px;max-width:96%;" +
        "z-index:99999;background:rgba(8,12,16,0.88);color:#d7e2ea;" +
        "font:12px/1.3 monospace;padding:10px 12px;pointer-events:none;" +
        "white-space:normal;text-align:left;display:none;box-sizing:border-box;" +
        "border:1px solid rgba(140,170,190,0.35);";
    el.innerHTML =
        "<div style='color:#8fd3ff;font:bold 14px monospace;margin-bottom:6px'>Stats for nerds</div>" +
        "<div id='ott_debug_hud_body'>…</div>";
    var parent = document.body || document.documentElement;
    if (parent) parent.appendChild(el);
    _ottDbgHudEl = el;
}

function ottDebugHudFmtTime(v: HTMLVideoElement): string {
    try {
        var cur = v.currentTime || 0;
        var dur = v.duration;
        function fmt(sec: number): string {
            if (!isFinite(sec) || sec < 0) return "--:--";
            var s = Math.floor(sec);
            var h = Math.floor(s / 3600);
            var m = Math.floor((s % 3600) / 60);
            var ss = s % 60;
            var mm = (m < 10 ? "0" : "") + m;
            var sss = (ss < 10 ? "0" : "") + ss;
            return h > 0 ? h + ":" + mm + ":" + sss : m + ":" + sss;
        }
        return (
            fmt(cur) + " / " + (isFinite(dur) && dur > 0 ? fmt(dur) : "live")
        );
    } catch (_e) {
        return "-";
    }
}

function ottDebugHudEsc(v: any): string {
    return String(v === undefined || v === null ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function ottDebugHudPushSample(series: number, value: number): void {
    if (!isFinite(value) || value < 0) value = 0;
    var a = _ottDbgHudChart[series];
    if (!a) {
        a = [];
        _ottDbgHudChart[series] = a;
    }
    a.push(value);
    while (a.length > OTT_DEBUG_CHART_N) a.shift();
    var m = 1;
    for (var i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
    _ottDbgHudChartMax[series] = m;
}

function ottDebugRefreshSamples(): void {
    var v =
        _ottDbgVideo ||
        (document.getElementById("video") as HTMLVideoElement | null);
    if (v) _ottDbgSampleBufAhead = ottDebugBufferAhead(v);
    var hls = _ottDbgHls;
    if (hls) {
        _ottDbgSampleLevel =
            typeof hls.currentLevel === "number" ? hls.currentLevel : -1;
        _ottDbgSampleBw =
            hls.bandwidthEstimate != null
                ? Math.round(hls.bandwidthEstimate / 1000)
                : -1;
    } else {
        _ottDbgSampleLevel = -1;
        _ottDbgSampleBw = -1;
    }
}

function ottDebugCounters(): any {
    return {
        bufferAhead: _ottDbgSampleBufAhead,
        bwEstimate: _ottDbgSampleBw,
        errorCount: _ottDbgErrorCount,
        input: (window as any).__ottDebugInput
            ? (window as any).__ottDebugInput()
            : "",
        lastStallMs: _ottDbgLastStallMs,
        level: _ottDbgSampleLevel,
        recoverCount: _ottDbgRecoverCount,
        stallCount: _ottDbgStallCount,
        stallMaxMs: _ottDbgStallMaxMs,
        stallTotalMs: _ottDbgStallTotalMs,
        waitingCount: _ottDbgWaitingCount,
    };
}

function ottDebugPushStats(): void {
    if (!_ottDbgEnabled) return;
    ottDebugRefreshSamples();
    ottDebugPush("sys", "stats", ottDebugCounters());
}

function ottDebugDroppedFrames(v: HTMLVideoElement): number {
    try {
        if (typeof (v as any).getVideoPlaybackQuality === "function") {
            var q = (v as any).getVideoPlaybackQuality();
            if (q && typeof q.droppedVideoFrames === "number")
                return q.droppedVideoFrames;
        }
    } catch (_e) {}
    return -1;
}
function ottDebugHudConnection(): string {
    try {
        var c =
            (navigator as any).connection ||
            (navigator as any).mozConnection ||
            (navigator as any).webkitConnection;
        if (!c) return "";
        var parts: string[] = [];
        if (c.effectiveType) parts.push(String(c.effectiveType));
        if (typeof c.downlink === "number" && isFinite(c.downlink))
            parts.push(c.downlink + "Mbps");
        if (typeof c.rtt === "number" && isFinite(c.rtt))
            parts.push("rtt " + c.rtt + "ms");
        if (c.saveData) parts.push("save-data");
        return parts.join(" ");
    } catch (_e) {
        return "";
    }
}

function ottDebugHudMode(v: HTMLVideoElement): string {
    try {
        var hls = _ottDbgHls;
        if (hls) return "HLS.js";
        var src = (v.currentSrc || v.src || "").toLowerCase();
        if (src.indexOf(".m3u8") >= 0) return "native HLS";
        if (src.indexOf(".mpd") >= 0) return "DASH/native";
        if (src.indexOf(".mp4") >= 0) return "MP4/progressive";
        if (src) return "native";
    } catch (_e) {}
    return "-";
}

function ottDebugDroppedRate(v: HTMLVideoElement): string {
    try {
        var q: any = null;
        if (typeof (v as any).getVideoPlaybackQuality === "function")
            q = (v as any).getVideoPlaybackQuality();
        var total =
            q && typeof q.totalVideoFrames === "number"
                ? q.totalVideoFrames
                : -1;
        var dropped =
            q && typeof q.droppedVideoFrames === "number"
                ? q.droppedVideoFrames
                : -1;
        if (total < 0 || dropped < 0)
            return dropped >= 0 ? String(dropped) : "-";
        var dt = total - (_ottDbgLastTotalFrames || 0);
        var dd = dropped - (_ottDbgLastDroppedFrames || 0);
        _ottDbgLastTotalFrames = total;
        _ottDbgLastDroppedFrames = dropped;
        if (dt > 0) _ottDbgLastFps = dt;
        if (dd >= 0) _ottDbgLastDroppedDelta = dd;
        var out = dropped + "/" + total;
        if (_ottDbgLastFps > 0) out += " (" + _ottDbgLastFps + "fps";
        else out += " (";
        if (dd > 0 && dt > 0) out += ", +" + dd + " dropped";
        out += ")";
        return out;
    } catch (_e) {
        return "-";
    }
}

function ottDebugBufferAhead(v: HTMLVideoElement): number {
    try {
        var buf = v.buffered;
        var t = v.currentTime || 0;
        var ahead = 0;
        for (var i = 0; i < buf.length; i++) {
            if (buf.start(i) <= t + 0.2 && buf.end(i) >= t) {
                var a = buf.end(i) - t;
                if (a > ahead) ahead = a;
            }
        }
        return Math.round(ahead * 100) / 100;
    } catch (_e) {
        return -1;
    }
}

function ottDebugDecodedMbps(v: HTMLVideoElement): number {
    var anyV = v as any;
    if (anyV.webkitVideoDecodedByteCount !== undefined) {
        var cur = anyV.webkitVideoDecodedByteCount || 0;
        if (_ottDbgLastDecodedBytes > 0 && cur >= _ottDbgLastDecodedBytes) {
            _ottDbgLastMbps =
                Math.round(
                    (((cur - _ottDbgLastDecodedBytes) * 8) / 1024 / 1024) * 100
                ) / 100;
        }
        _ottDbgLastDecodedBytes = cur;
        return _ottDbgLastMbps;
    }
    return -1;
}

function ottDebugCurrentLevelInfo(): string {
    var hls = _ottDbgHls;
    if (!hls) return "";
    try {
        var lvls = hls.levels || [];
        var idx = typeof hls.currentLevel === "number" ? hls.currentLevel : -1;
        var l = idx >= 0 ? lvls[idx] : null;
        if (!l) return "";
        var parts: string[] = [];
        if (l.height) parts.push(l.height + "p");
        if (l.bitrate) parts.push(Math.round(l.bitrate / 1000) + "kbps");
        if (l.videoCodec) parts.push(String(l.videoCodec));
        if (l.audioCodec) parts.push(String(l.audioCodec));
        return parts.join(" ");
    } catch (_e) {
        return "";
    }
}

function ottDebugHudRow(k: string, v: string, bad?: boolean): string {
    return (
        "<tr>" +
        "<td style='color:#8ea3b8;padding:2px 10px 2px 0;white-space:nowrap;vertical-align:top;width:120px'>" +
        ottDebugHudEsc(k) +
        "</td>" +
        "<td style='color:" +
        (bad ? "#ff8a8a" : "#e8f0fb") +
        ";padding:2px 0;vertical-align:top;word-break:break-word'>" +
        ottDebugHudEsc(v) +
        "</td></tr>"
    );
}

function ottDebugHudSpark(series: number, color: string, h: number): string {
    var a = _ottDbgHudChart[series],
        max = _ottDbgHudChartMax[series] || 1,
        w = 3,
        tw = OTT_DEBUG_CHART_N * w,
        o =
            "<div style='width:" +
            tw +
            "px;max-width:100%;height:" +
            h +
            "px;background:rgba(255,255,255,.04);overflow:hidden;white-space:nowrap;border:1px solid rgba(255,255,255,.06);box-sizing:border-box'>";
    for (var i = 0; i < OTT_DEBUG_CHART_N; i++) {
        var v = i < a.length ? a[i] : 0,
            bh = Math.round((v / max) * (h - 4));
        if (bh < 1 && v > 0) bh = 1;
        o +=
            "<span style='display:inline-block;vertical-align:bottom;width:" +
            (w - 1) +
            "px;height:" +
            bh +
            "px;margin-right:1px;background:" +
            color +
            "'></span>";
    }
    return o + "</div>";
}

function ottDebugUpdateHud(): void {
    if (!_ottDbgEnabled || !_ottDbgHudOn) return;
    ottDebugEnsureHud();
    if (!_ottDbgHudEl) return;
    if (!ottDebugShouldShowHud()) {
        ottDebugHideHud();
        return;
    }
    _ottDbgHudEl.style.display = "block";
    var v =
        _ottDbgVideo ||
        (document.getElementById("video") as HTMLVideoElement | null);
    ottDebugRefreshSamples();
    var bw = _ottDbgSampleBw > 0 ? _ottDbgSampleBw : 0,
        buf = _ottDbgSampleBufAhead > 0 ? _ottDbgSampleBufAhead : 0,
        mbps = v ? ottDebugDecodedMbps(v) : -1;
    ottDebugHudPushSample(0, bw);
    ottDebugHudPushSample(1, buf);
    ottDebugHudPushSample(2, mbps > 0 ? mbps : 0);
    var droppedCount = v ? ottDebugDroppedFrames(v) : -1;
    ottDebugHudPushSample(3, droppedCount > 0 ? droppedCount : 0);
    var body =
        _ottDbgHudEl.children.length > 1
            ? (_ottDbgHudEl.children[1] as HTMLElement)
            : null;
    var target: HTMLElement = body || _ottDbgHudEl;
    var L: string[] = [],
        R: string[] = [];
    L.push(
        ottDebugHudRow(
            "Session",
            (_ottDbgSession || "-") +
                "  port " +
                (ottDebugPort() || "-") +
                "  id " +
                (ottDebugEnsurePlayerId() || "-")
        )
    );
    if (!v) {
        L.push(ottDebugHudRow("State", "no video"));
    } else {
        var conn = ottDebugHudConnection();
        var mode = ottDebugHudMode(v);
        var lvlInfo = ottDebugCurrentLevelInfo();
        L.push(
            ottDebugHudRow(
                "State",
                (v.paused ? "paused" : "playing") +
                    "  rs=" +
                    v.readyState +
                    "  ns=" +
                    v.networkState +
                    "  " +
                    mode,
                v.readyState < 2 && !v.paused
            )
        );
        L.push(
            ottDebugHudRow(
                "Time",
                ottDebugHudFmtTime(v) +
                    "  rate " +
                    (typeof v.playbackRate === "number" ? v.playbackRate : 1)
            )
        );
        L.push(
            ottDebugHudRow(
                "Video",
                (v.videoWidth || 0) +
                    "x" +
                    (v.videoHeight || 0) +
                    "  " +
                    (mbps >= 0 ? mbps + " Mbps" : "Mbps n/a") +
                    (lvlInfo ? "  " + lvlInfo : "")
            )
        );
        L.push(
            ottDebugHudRow(
                "Buffer",
                (buf.toFixed ? buf.toFixed(2) : String(buf)) + " s",
                buf > 0 && buf < 2
            )
        );
        L.push(
            ottDebugHudRow("Frames", ottDebugDroppedRate(v), droppedCount > 0)
        );
        if (conn) L.push(ottDebugHudRow("Network", conn));
        var hls = _ottDbgHls;
        if (hls) {
            var lvls = hls.levels || [];
            L.push(
                ottDebugHudRow(
                    "HLS",
                    "level " +
                        hls.currentLevel +
                        "/" +
                        lvls.length +
                        "  bw " +
                        (hls.bandwidthEstimate != null
                            ? Math.round(hls.bandwidthEstimate / 1000) + " kbps"
                            : "n/a") +
                        "  cap " +
                        hls.autoLevelCapping
                )
            );
        } else {
            L.push(ottDebugHudRow("HLS", "not active"));
        }
    }
    R.push(
        ottDebugHudRow(
            "Stalls",
            _ottDbgStallCount +
                "  total " +
                Math.round(_ottDbgStallTotalMs / 1000) +
                "s  max " +
                Math.round(_ottDbgStallMaxMs / 1000) +
                "s",
            _ottDbgStallCount > 0
        )
    );
    R.push(
        ottDebugHudRow(
            "Wait/Err",
            "waiting " +
                _ottDbgWaitingCount +
                "  errors " +
                _ottDbgErrorCount +
                "  stall " +
                (_ottDbgStallSince > 0
                    ? Math.round((Date.now() - _ottDbgStallSince) / 1000) + "s"
                    : "-"),
            _ottDbgErrorCount > 0 || _ottDbgStallSince > 0
        )
    );
    R.push(ottDebugHudRow("Recoveries", String(_ottDbgRecoverCount)));
    R.push(
        ottDebugHudRow(
            "Last err",
            ottDebugRedactText(_ottDbgLastError || "-"),
            !!_ottDbgLastError
        )
    );
    R.push(
        ottDebugHudRow(
            "Ring",
            _ottDbgRing.length +
                "/" +
                OTT_DEBUG_RING_MAX +
                "  drop " +
                _ottDbgDropped,
            _ottDbgDropped > 0
        )
    );
    if ((window as any).__ottDebugInput) {
        R.push(
            ottDebugHudRow(
                "Input",
                String((window as any).__ottDebugInput() || "-")
            )
        );
    }
    var html =
        "<table style='width:100%;border-collapse:collapse;table-layout:fixed'><tr>" +
        "<td style='width:55%;vertical-align:top;padding-right:10px'><table style='width:100%;border-collapse:collapse;table-layout:fixed'>";
    for (var i = 0; i < L.length; i++) html += L[i];
    html +=
        "</table></td><td style='width:45%;vertical-align:top;border-left:1px solid rgba(255,255,255,.12);padding-left:10px'><table style='width:100%;border-collapse:collapse;table-layout:fixed'>";
    for (var j = 0; j < R.length; j++) html += R[j];
    html += "</table></td></tr></table>";
    html +=
        "<div style='margin-top:8px;border-top:1px solid rgba(255,255,255,.12);padding-top:6px'>";
    html +=
        "<table style='width:100%;border-collapse:collapse;table-layout:fixed'><tr>";
    html +=
        "<td style='width:25%;vertical-align:top;padding-right:8px'><div style='color:#8ea3b8;margin-bottom:2px'>BW <span style='color:#d7e2ea'>" +
        (bw > 0 ? bw + " kbps" : "n/a") +
        "</span></div>" +
        ottDebugHudSpark(0, "#6dc7ff", 44) +
        "</td>";
    html +=
        "<td style='width:25%;vertical-align:top;padding-right:8px'><div style='color:#8ea3b8;margin-bottom:2px'>Buffer <span style='color:#d7e2ea'>" +
        (buf > 0 ? (buf.toFixed ? buf.toFixed(2) : buf) + " s" : "n/a") +
        "</span></div>" +
        ottDebugHudSpark(1, "#7ee08a", 44) +
        "</td>";
    html +=
        "<td style='width:25%;vertical-align:top;padding-right:8px'><div style='color:#8ea3b8;margin-bottom:2px'>Video <span style='color:#d7e2ea'>" +
        (mbps > 0 ? mbps + " Mbps" : "n/a") +
        "</span></div>" +
        ottDebugHudSpark(2, "#ffd36d", 44) +
        "</td>";
    html +=
        "<td style='width:25%;vertical-align:top'><div style='color:#8ea3b8;margin-bottom:2px'>Dropped <span style='color:#d7e2ea'>" +
        (droppedCount >= 0 ? String(droppedCount) : "n/a") +
        "</span></div>" +
        ottDebugHudSpark(3, "#ff8a8a", 44) +
        "</td>";
    html += "</tr></table></div>";
    target.innerHTML = html;
}

function ottDebugBuildIngestBody(batch: OttDebugEvent[]): string {
    return JSON.stringify({
        events: batch,
        origin: ottDebugOrigin(),
        playerId: ottDebugEnsurePlayerId(),
        port: ottDebugPort(),
        session: _ottDbgSession || "-",
        ua: ottDebugUaShort() || undefined,
    });
}

function ottDebugAuthToken(): string {
    try {
        var token = window.sessionStorage.getItem("ottplay_debug_token") || "";
        return /^[!-~]{32,}$/.test(token) ? token : "";
    } catch (_e) {
        return "";
    }
}

function ottDebugRetryBatch(batch: OttDebugEvent[]): void {
    if (_ottDbgEnabled)
        _ottDbgPending = batch
            .concat(_ottDbgPending)
            .slice(-OTT_DEBUG_RING_MAX);
}

function ottDebugBodyBytes(body: string): number {
    var bytes = 0;
    for (var i = 0; i < body.length; i++) {
        var code = body.charCodeAt(i);
        if (code < 128) bytes++;
        else if (code < 2048) bytes += 2;
        else if (
            code >= 0xd800 &&
            code <= 0xdbff &&
            body.charCodeAt(i + 1) >= 0xdc00 &&
            body.charCodeAt(i + 1) <= 0xdfff
        ) {
            bytes += 4;
            i++;
        } else bytes += 3;
    }
    return bytes;
}

function ottDebugTakeBatch(): OttDebugEvent[] {
    while (_ottDbgPending.length) {
        var count = Math.min(500, _ottDbgPending.length);
        while (count > 0) {
            var batch = _ottDbgPending.slice(0, count);
            // Stay below both the server body limit and fetch keepalive's 64 KiB budget.
            if (
                ottDebugBodyBytes(ottDebugBuildIngestBody(batch)) <=
                60 * 1024
            ) {
                _ottDbgPending.splice(0, count);
                return batch;
            }
            count = Math.floor(count / 2);
        }
        // A single oversize event remains inspectable in the local ring.
        _ottDbgPending.shift();
    }
    return [];
}

function ottDebugRetryStatus(status: number): boolean {
    return status === 0 || status === 429 || status >= 500;
}

function ottDebugFlushIngest(): void {
    if (!_ottDbgEnabled || !_ottDbgLocal || !_ottDbgPending.length) return;
    var generation = _ottDbgGeneration;
    function retry(batch: OttDebugEvent[]): void {
        if (generation === _ottDbgGeneration) ottDebugRetryBatch(batch);
    }
    var token = ottDebugAuthToken();
    if (!token) {
        _ottDbgPending = [];
        return;
    }
    var batch = ottDebugTakeBatch();
    if (!batch.length) return;
    var body = ottDebugBuildIngestBody(batch);
    try {
        if (typeof fetch === "function") {
            fetch("/debug/ingest", {
                body: body,
                headers: {
                    Authorization: "Bearer " + token,
                    "Content-Type": "application/json",
                },
                method: "POST",
            })
                .then(function (response) {
                    if (ottDebugRetryStatus(response.status)) retry(batch);
                })
                .catch(function () {
                    retry(batch);
                });
            return;
        }
    } catch (_e) {}
    try {
        var xhr = new XMLHttpRequest();
        xhr.open("POST", "/debug/ingest", true);
        xhr.setRequestHeader("Content-Type", "application/json");
        xhr.setRequestHeader("Authorization", "Bearer " + token);
        xhr.onreadystatechange = function () {
            if (xhr.readyState === 4 && ottDebugRetryStatus(xhr.status))
                retry(batch);
        };
        xhr.send(body);
    } catch (_e2) {
        retry(batch);
    }
}

/** Unload/hide flush with authentication; Beacon cannot carry the required header. */
function ottDebugFlushIngestUrgent(): void {
    if (!_ottDbgEnabled || !_ottDbgLocal || !_ottDbgPending.length) return;
    var generation = _ottDbgGeneration;
    function retry(batch: OttDebugEvent[]): void {
        if (generation === _ottDbgGeneration) ottDebugRetryBatch(batch);
    }
    var token = ottDebugAuthToken();
    if (!token) {
        _ottDbgPending = [];
        return;
    }
    var batch = ottDebugTakeBatch();
    if (!batch.length) return;
    var body = ottDebugBuildIngestBody(batch);
    var sent = false;
    try {
        if (typeof fetch === "function") {
            fetch("/debug/ingest", {
                body: body,
                headers: {
                    Authorization: "Bearer " + token,
                    "Content-Type": "application/json",
                },
                keepalive: true,
                method: "POST",
            })
                .then(function (response) {
                    if (ottDebugRetryStatus(response.status)) retry(batch);
                })
                .catch(function () {
                    retry(batch);
                });
            sent = true;
        }
    } catch (_e) {}
    if (!sent) {
        try {
            var xhr = new XMLHttpRequest();
            xhr.open("POST", "/debug/ingest", false);
            xhr.setRequestHeader("Content-Type", "application/json");
            xhr.setRequestHeader("Authorization", "Bearer " + token);
            xhr.send(body);
            if (ottDebugRetryStatus(xhr.status)) retry(batch);
            sent = true;
        } catch (_e2) {}
    }
    if (!sent) {
        retry(batch);
    }
}

function ottDebugClearStallTimer(): void {
    if (_ottDbgStallTimer !== null) {
        clearTimeout(_ottDbgStallTimer);
        _ottDbgStallTimer = null;
    }
}

function ottDebugEndStallIfAny(): void {
    if (!_ottDbgStallSince) return;
    var dur = Date.now() - _ottDbgStallSince;
    _ottDbgLastStallMs = dur;
    if (dur >= OTT_DEBUG_STALL_MS) {
        _ottDbgStallCount++;
        _ottDbgStallTotalMs += dur;
        if (dur > _ottDbgStallMaxMs) _ottDbgStallMaxMs = dur;
    }
    _ottDbgStallSince = 0;
}

function ottDebugOnVideoEvent(event: Event): void {
    if (!_ottDbgEnabled || !event || !event.type) return;
    var generation = _ottDbgGeneration;
    var t = event.type;
    if (
        t !== "waiting" &&
        t !== "stalled" &&
        t !== "playing" &&
        t !== "error" &&
        t !== "pause" &&
        t !== "play" &&
        t !== "canplay" &&
        t !== "emptied" &&
        t !== "abort" &&
        t !== "ended"
    ) {
        return;
    }
    var data: any = undefined;
    if (t === "error") {
        _ottDbgErrorCount++;
        var v =
            _ottDbgVideo ||
            (document.getElementById("video") as HTMLVideoElement | null);
        var me = v && v.error ? v.error : null;
        if (me) {
            data = { code: me.code, message: me.message };
            _ottDbgLastError =
                String(me.code) + (me.message ? " " + me.message : "");
        } else {
            _ottDbgLastError = "error";
        }
    }
    ottDebugPush("video", t, data);
    if (!_ottDbgEnabled || generation !== _ottDbgGeneration) return;
    if (t === "waiting" || t === "stalled") {
        _ottDbgWaitingCount++;
        if (!_ottDbgStallSince) _ottDbgStallSince = Date.now();
        ottDebugClearStallTimer();
        _ottDbgStallTimer = setTimeout(function () {
            if (!_ottDbgEnabled || generation !== _ottDbgGeneration) return;
            _ottDbgStallTimer = null;
            var v2 =
                _ottDbgVideo ||
                (document.getElementById("video") as HTMLVideoElement | null);
            if (v2 && !v2.paused && v2.readyState < 3) {
                ottDebugPush("stall", "waiting>3s", {
                    ageMs: Date.now() - (_ottDbgStallSince || Date.now()),
                    bufAhead: ottDebugBufferAhead(v2),
                    networkState: v2.networkState,
                    readyState: v2.readyState,
                });
            }
        }, OTT_DEBUG_STALL_MS);
    }
    if (t === "playing") {
        ottDebugClearStallTimer();
        ottDebugEndStallIfAny();
    }
}

function ottDebugBeginSession(_url?: string): void {
    if (!_ottDbgEnabled) return;
    _ottDbgSession = ottDebugShortId();
    ottDebugDetachHls();
    _ottDbgVideo = document.getElementById("video") as HTMLVideoElement | null;
    _ottDbgLastDecodedBytes = 0;
    _ottDbgLastMbps = 0;
    _ottDbgStallSince = 0;
    ottDebugClearStallTimer();
    ottDebugPush(
        "sys",
        "stbPlay",
        _url
            ? { url: ottDebugRedactText(String(_url)).substring(0, 120) }
            : undefined
    );
}

function ottDebugWrapXhrSetup(
    prevXhr?: any
): (xhr: XMLHttpRequest, url: string) => any {
    var generation = _ottDbgGeneration;
    return function (this: any, xhr: XMLHttpRequest, url: string) {
        var result =
            typeof prevXhr === "function"
                ? prevXhr.apply(this, arguments)
                : undefined;
        if (
            !_ottDbgEnabled ||
            generation !== _ottDbgGeneration ||
            !xhr ||
            typeof xhr.addEventListener !== "function" ||
            _ottDbgXhrCleanup.length >= 64
        )
            return result;
        var disposed = false;
        function loaded(): void {
            if (disposed || !_ottDbgEnabled || generation !== _ottDbgGeneration)
                return;
            if (xhr.status >= 400) {
                ottDebugPush("net", "xhr status", {
                    status: xhr.status,
                    url: ottDebugRedactText(String(url)).substring(0, 160),
                });
            }
        }
        function failed(): void {
            if (disposed || !_ottDbgEnabled || generation !== _ottDbgGeneration)
                return;
            ottDebugPush("net", "xhr error", {
                url: ottDebugRedactText(String(url)).substring(0, 160),
            });
        }
        function dispose(): void {
            if (disposed) return;
            disposed = true;
            xhr.removeEventListener("load", loaded);
            xhr.removeEventListener("error", failed);
            xhr.removeEventListener("loadend", dispose);
            var index = _ottDbgXhrCleanup.indexOf(dispose);
            if (index >= 0) _ottDbgXhrCleanup.splice(index, 1);
        }
        _ottDbgXhrCleanup.push(dispose);
        xhr.addEventListener("load", loaded);
        xhr.addEventListener("error", failed);
        xhr.addEventListener("loadend", dispose);
        return result;
    };
}

function ottDebugAttachHls(hls: any): void {
    if (!_ottDbgEnabled || !hls || hls === _ottDbgHls) return;
    ottDebugDetachHls();
    if (typeof hls.on !== "function" || typeof hls.off !== "function") return;
    _ottDbgHls = hls;
    var HlsRef = typeof Hls !== "undefined" ? Hls : (window as any).Hls;
    if (!HlsRef || !HlsRef.Events) return;
    var Ev = HlsRef.Events;
    var cleanup: (() => void)[] = [];
    var generation = _ottDbgGeneration;
    function current(): boolean {
        return (
            _ottDbgEnabled &&
            generation === _ottDbgGeneration &&
            _ottDbgHls === hls
        );
    }
    function listen(name: string, callback: any): void {
        if (!name) return;
        var guarded = function (event: any, data: any) {
            if (current()) callback(event, data);
        };
        hls.on(name, guarded);
        cleanup.push(function () {
            hls.off(name, guarded);
        });
    }
    function wrap(name: string): void {
        var previous = hls[name];
        if (typeof previous !== "function") return;
        var wrapped = function (this: any) {
            if (current()) {
                _ottDbgRecoverCount++;
                ottDebugPush("hls", name, {
                    recoverCount: _ottDbgRecoverCount,
                });
            }
            return previous.apply(this, arguments);
        };
        hls[name] = wrapped;
        cleanup.push(function () {
            if (hls[name] === wrapped) hls[name] = previous;
        });
    }
    _ottDbgHlsCleanup = function () {
        cleanup.forEach(function (dispose) {
            try {
                dispose();
            } catch (_error) {}
        });
    };
    wrap("recoverMediaError");
    wrap("startLoad");
    if (hls.config) {
        var previousXhr = hls.config.xhrSetup;
        var wrappedXhr = ottDebugWrapXhrSetup(previousXhr);
        hls.config.xhrSetup = wrappedXhr;
        cleanup.push(function () {
            if (hls.config.xhrSetup === wrappedXhr)
                hls.config.xhrSetup = previousXhr;
        });
    }

    listen(Ev.ERROR, function (_e: any, data: any) {
        var fatal = !!(data && data.fatal);
        if (fatal) {
            _ottDbgErrorCount++;
            _ottDbgLastError =
                "hls:" +
                String((data && data.type) || "") +
                "/" +
                String((data && data.details) || "");
        }
        ottDebugPush(fatal ? "hls" : "hls", fatal ? "ERROR fatal" : "ERROR", {
            details: data && data.details,
            fatal: fatal,
            level: data && data.level,
            type: data && data.type,
        });
    });

    listen(Ev.FRAG_LOADED, function (_e: any, data: any) {
        var frag = data && data.frag;
        var stats =
            data && ((data.part && data.part.stats) || (frag && frag.stats));
        ottDebugPush("hls", "FRAG_LOADED", {
            level: frag && frag.level,
            loadMs:
                stats && stats.loading
                    ? stats.loading.end - stats.loading.start
                    : undefined,
            size: stats && (stats.total || stats.loaded),
            sn: frag && frag.sn,
        });
    });

    listen(Ev.LEVEL_SWITCHED, function (_e: any, data: any) {
        ottDebugPush("hls", "LEVEL_SWITCHED", { level: data && data.level });
    });

    listen(Ev.LEVEL_LOADED, function (_e: any, data: any) {
        ottDebugPush("hls", "LEVEL_LOADED", {
            details:
                data && data.details ? { live: data.details.live } : undefined,
            level: data && data.level,
        });
    });

    listen(Ev.MANIFEST_PARSED, function (_e: any, data: any) {
        var levels = (data && data.levels) || hls.levels || [];
        var summary: any[] = [];
        for (var i = 0; i < levels.length; i++) {
            var L = levels[i];
            summary.push({
                bw: L && L.bitrate,
                h: L && L.height,
                i: i,
            });
        }
        ottDebugPush("hls", "MANIFEST_PARSED", {
            levels: summary.length,
            summary: summary,
        });
    });
}

function ottDebugOnVisibilityFlush(): void {
    if (!_ottDbgEnabled || !_ottDbgLocal) return;
    try {
        // Final stats into pending without async auto-flush (ottDebugPush would
        // fire fetch for msg===stats); the urgent flush must carry the last batch.
        ottDebugRefreshSamples();
        var ev: OttDebugEvent = ottDebugTagEvent({
            cat: "sys",
            msg: "unload-stats",
            session: _ottDbgSession || "-",
            t: Date.now(),
        });
        ev.data = ottDebugCounters();
        if (!ottDebugStore(ev)) return;
        _ottDbgPending.push(ev);
        ottDebugFlushIngestUrgent();
    } catch (_e) {}
}

function ottDebugInstallFlushHooks(): void {
    ottDebugListen(document, "visibilitychange", function () {
        if (document.visibilityState === "hidden") ottDebugOnVisibilityFlush();
    });
    ottDebugListen(window, "pagehide", ottDebugOnVisibilityFlush);
    ottDebugListen(window, "beforeunload", ottDebugOnVisibilityFlush);
}

function ottDebugDeactivate(): void {
    if (!_ottDbgEnabled) return;
    _ottDbgEnabled = false;
    _ottDbgGeneration++;
    ottDebugDetachHls();
    ottDebugClearStallTimer();
    if (_ottDbgHudTimer !== null) clearInterval(_ottDbgHudTimer);
    if (_ottDbgIngestTimer !== null) clearInterval(_ottDbgIngestTimer);
    if (_ottDbgStatsTimer !== null) clearInterval(_ottDbgStatsTimer);
    _ottDbgHudTimer = _ottDbgIngestTimer = _ottDbgStatsTimer = null;
    var cleanup = _ottDbgCleanup;
    _ottDbgCleanup = [];
    cleanup.forEach(function (dispose) {
        try {
            dispose();
        } catch (_error) {}
    });
    _ottDbgXhrCleanup.slice().forEach(function (dispose) {
        try {
            dispose();
        } catch (_error) {}
    });
    _ottDbgXhrCleanup = [];
    if ((window as any).__ottDebugInputStop)
        (window as any).__ottDebugInputStop();
    if (_ottDbgHudEl && _ottDbgHudEl.parentNode)
        _ottDbgHudEl.parentNode.removeChild(_ottDbgHudEl);
    _ottDbgHudEl = null;
    _ottDbgPending = [];
    _ottDbgVideo = null;
    ottDebugClear();
    ottDebugInstallApi(false);
}

/** Stop all local and remote consumers without leaving instrumentation installed. */
function ottDebugDisable(): void {
    _ottDbgLocal = false;
    _ottDbgGeneration++;
    (window as any).__OTT_DEBUG__ = false;
    var captures = _ottDbgCaptures;
    _ottDbgCaptures = [];
    ottDebugDeactivate();
    captures.forEach(function (capture) {
        try {
            if (capture.stopped) capture.stopped();
        } catch (_error) {}
    });
}

/** Remote capture owns only its subscription; local opt-in survives its release. */
function ottDebugCapture(
    event: (event: OttDebugEvent) => void,
    stopped?: () => void
): () => void {
    if (
        typeof event !== "function" ||
        (stopped !== undefined && typeof stopped !== "function")
    ) {
        throw new Error("Invalid diagnostic consumer");
    }
    if (_ottDbgCaptures.length >= 4)
        throw new Error("Too many diagnostic consumers");
    var capture = { event: event, stopped: stopped };
    _ottDbgCaptures.push(capture);
    if (!_ottDbgEnabled) ottDebugActivate(false);
    return function () {
        var index = _ottDbgCaptures.indexOf(capture);
        if (index < 0) return;
        _ottDbgCaptures.splice(index, 1);
        if (!_ottDbgLocal && !_ottDbgCaptures.length) ottDebugDeactivate();
    };
}

function ottDebugSnapshot(): any {
    function number(value: any): number | null {
        return typeof value === "number" && isFinite(value) && value >= 0
            ? value
            : null;
    }
    var video = document.getElementById("video") as HTMLVideoElement | null;
    return {
        available: true,
        counters: _ottDbgEnabled
            ? {
                  dropped: _ottDbgDropped,
                  errors: _ottDbgErrorCount,
                  recoveries: _ottDbgRecoverCount,
                  stalls: _ottDbgStallCount,
                  waiting: _ottDbgWaitingCount,
              }
            : null,
        enabled: _ottDbgEnabled,
        video: video
            ? {
                  bufferAhead: number(ottDebugBufferAhead(video)),
                  currentTime: number(video.currentTime),
                  droppedFrames: number(ottDebugDroppedFrames(video)),
                  ended: video.ended === true,
                  errorCode: video.error ? number(video.error.code) : null,
                  networkState: number(video.networkState),
                  paused: video.paused === true,
                  readyState: number(video.readyState),
                  videoHeight: number(video.videoHeight),
                  videoWidth: number(video.videoWidth),
              }
            : null,
    };
}

function ottDebugInstallApi(enabled: boolean): void {
    function noop(): void {}
    (window as any).__ottDebug = {
        attachHls: enabled ? ottDebugAttachHls : noop,
        beginSession: enabled ? ottDebugBeginSession : noop,
        capture: ottDebugCapture,
        clear: enabled ? ottDebugClear : noop,
        disable: ottDebugDisable,
        dump: enabled
            ? ottDebugDump
            : function () {
                  return "";
              },
        enable: ottDebugEnable,
        enabled: enabled,
        isDebugEnabled: ottDebugIsEnabled,
        onVideoEvent: enabled ? ottDebugOnVideoEvent : noop,
        push: enabled ? ottDebugPush : noop,
        setHud: enabled ? ottDebugSetHud : noop,
        snapshot: ottDebugSnapshot,
        toggleHud: function () {
            // Menu opt-in lasts for this page; further toggles hide/show HUD.
            if (!_ottDbgLocal) ottDebugEnable();
            ottDebugSetHud(enabled ? !_ottDbgHudOn : true);
        },
        wrapXhrSetup: enabled
            ? ottDebugWrapXhrSetup
            : function (prev: any) {
                  return prev;
              },
    };
}

function ottDebugEnable(preserveHud?: boolean): void {
    _ottDbgLocal = true;
    (window as any).__OTT_DEBUG__ = true;
    if (_ottDbgEnabled) {
        if (!preserveHud) ottDebugSetHud(true);
        return;
    }
    ottDebugActivate(true);
}

function ottDebugActivate(local: boolean): void {
    if (_ottDbgEnabled) return;
    _ottDbgEnabled = true;
    _ottDbgGeneration++;
    if ((window as any).__ottDebugInputInit)
        (window as any).__ottDebugInputInit();
    try {
        if (local) (window as any).__OTT_DEBUG__ = true;
    } catch (_e) {}
    ottDebugEnsurePlayerId();
    console.info(
        "[ottDebug] enabled port=" + ottDebugPort() + " id=" + _ottDbgPlayerId
    );
    _ottDbgHudOn = local;
    // Restore local HUD preference without persisting a remote session.
    try {
        if (local && typeof localStorage !== "undefined")
            _ottDbgHudOn = localStorage.getItem("ottplay_debug_hud") !== "0";
    } catch (_e) {}
    ottDebugEnsureHud();

    if (_ottDbgHudTimer === null) {
        _ottDbgHudTimer = setInterval(ottDebugUpdateHud, OTT_DEBUG_HUD_MS);
    }
    if (_ottDbgIngestTimer === null) {
        _ottDbgIngestTimer = setInterval(
            ottDebugFlushIngest,
            OTT_DEBUG_INGEST_MS
        );
    }
    if (_ottDbgStatsTimer === null) {
        _ottDbgStatsTimer = setInterval(ottDebugPushStats, OTT_DEBUG_STATS_MS);
    }
    ottDebugInstallFlushHooks();

    // D hotkey: toggle HUD strip. Installed once here so listener is only active
    // when debug is enabled. Safe on PC (keyCode 68 unused) and on MAG/Maple
    // (e.key avoids their PLAY/PREV=68 mapping).
    try {
        function _ottDbgOnKeyDown(e: KeyboardEvent) {
            var target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === "INPUT" ||
                    target.tagName === "TEXTAREA" ||
                    target.isContentEditable)
            ) {
                return;
            }
            // On-screen keyboard / list editor — let letters type into editvar.
            try {
                if (
                    typeof (window as any).$ !== "undefined" &&
                    (window as any).$("#listEdit").is(":visible")
                ) {
                    return;
                }
            } catch (_eVis) {}
            var match = false;
            if (e.key === "d" || e.key === "D") {
                match = true;
            } else if (e.keyCode === 68) {
                var k = (window as any).keys;
                // MAG/Maple map 68 to PLAY/PREV — do not steal those keys.
                if (!k || (k.PLAY !== 68 && k.PREV !== 68)) match = true;
            }
            if (match) {
                e.preventDefault();
                e.stopPropagation();
                ottDebugSetHud(!_ottDbgHudOn);
                console.info("[ottDebug] HUD " + (_ottDbgHudOn ? "on" : "off"));
            }
        }
        ottDebugListen(document, "keydown", _ottDbgOnKeyDown);
    } catch (_e3) {}

    ottDebugInstallApi(true);
    if ((window as any).__ottDebugAttachCurrent)
        (window as any).__ottDebugAttachCurrent();
    ottDebugUpdateHud();
    ottDebugPush("sys", "boot", {
        href: typeof location !== "undefined" ? location.href : "",
        origin: ottDebugOrigin(),
        playerId: _ottDbgPlayerId,
        port: ottDebugPort(),
    });
}

function ottDebugTryServerConfig(): void {
    try {
        if (typeof fetch !== "function") return;
        var token = ottDebugAuthToken();
        if (!token) return;
        var generation = _ottDbgGeneration;
        fetch("/debug/config", {
            headers: { Authorization: "Bearer " + token },
        })
            .then(function (r) {
                if (!r || !r.ok) return null;
                return r.json();
            })
            .then(function (cfg) {
                if (
                    generation === _ottDbgGeneration &&
                    cfg &&
                    cfg.enabled === true
                ) {
                    ottDebugEnable();
                }
            })
            .catch(function () {});
    } catch (_e) {}
}

function ottDebugBoot(): void {
    if (ottDebugIsEnabled()) {
        ottDebugEnable();
        return;
    }
    ottDebugInstallApi(false);
    // Auto-enable from server (OTTPLAY_DEBUG=1 or debug.enabled file) — silent fail.
    ottDebugTryServerConfig();
}

declare var Hls: any;

ottDebugBoot();
