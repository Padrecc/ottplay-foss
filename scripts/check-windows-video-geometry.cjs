// Native Windows pixels are the verdict; CDP only drives the production player.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "build/windows-video-geometry-report");
const hash = (file) =>
    crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sizes = [
    [800, 450],
    [799, 450],
    [801, 450],
    [800, 449],
    [800, 451],
    [802, 451],
    [800, 452],
    [802, 450],
    [1280, 720],
    [1279, 720],
    [1281, 720],
    [1280, 719],
    [1280, 721],
];
function cases() {
    const mp4 = sizes.flatMap(([width, height]) =>
        (width * 9 === height * 16 || (width === 802 && height === 451)
            ? [false, true]
            : [false]
        ).map((lock) => ({
            height,
            lock,
            width,
        }))
    );
    const hlsSizes = [
        [800, 450],
        [802, 451],
        [1280, 720],
        [800, 451],
        [1280, 721],
    ];
    const hls = hlsSizes.flatMap(([width, height]) =>
        (width * 9 === height * 16 || (width === 802 && height === 451)
            ? [false, true]
            : [false]
        ).map((lock) => ({
            engine: "hls.js",
            height,
            lock,
            width,
        }))
    );
    return [...mp4.map((item) => ({ ...item, engine: "html5" })), ...hls];
}
function nativeStartupUrl(origin, id, engine) {
    if (
        !/^http:\/\/127\.0\.0\.1:844[3-6]$/.test(origin) ||
        !/^[a-f0-9]{10}$/.test(id) ||
        !["html5", "hls.js"].includes(engine)
    )
        throw new Error("Invalid owned native startup URL");
    return (
        origin +
        "/index.html?nativecase=" +
        id +
        "&nativeengine=" +
        (engine === "hls.js" ? "hls" : "html5")
    );
}
// The native HLS transport relays an HTTP playlist through the app's own
// loopback listener, so hls.js loads `/hls/<session>/<resource>` and the
// fixture URL only reaches the app from that listener (`src/core/index.ts`).
// An https source, or a build without the bridge, keeps the fixture URL.
const NATIVE_RELAY_MEDIA_URL =
    /^http:\/\/127\.0\.0\.1:\d{2,5}\/hls\/[0-9a-f]{32}\/[0-9a-f]{32}(?:\.m3u8)?(?:\?[!-~]*)?$/;
function nativeRelayOrigin(raw) {
    if (typeof raw !== "string" || !NATIVE_RELAY_MEDIA_URL.test(raw))
        return null;
    return new URL(raw).origin;
}
// A relayed playlist is fetched by the app, never by the page, so the owned
// fixture server is the only place that can confirm the upstream media served
// was this fixture. It logs route classes and never request queries.
function mediaUrl(origin, engine, source, id) {
    return (
        origin +
        (engine === "hls.js"
            ? "/__native_video_geometry/hls/" + source + "/index.m3u8?case="
            : "/__native_video_geometry/" + source + ".mp4?case=") +
        id
    );
}
// A relayed playlist is fetched by the app, never by the page, so the owned
// fixture server is the only place that can confirm the upstream media served
// was this fixture. It logs route classes and never request queries.
function fixtureHlsManifestFetches() {
    let log;
    try {
        log = fs.readFileSync(path.join(OUT, "server.log"), "utf8");
    } catch (_) {
        return 0;
    }
    return (log.match(/Native fixture route: hls-manifest -> 200/g) || [])
        .length;
}
// Page functions are serialized into the page, so the accepted relay shape
// travels as the one source of truth in `NATIVE_RELAY_MEDIA_URL`.
function nativeSourceAttached({ engine, expected, relay }) {
    if (engine === "hls.js") {
        const owner = window.__ottCoreBackendPeek?.()?.current?.();
        const attached = owner?.diagnosticMedia?.()?.hls?.url;
        return (
            owner?.diagnosticEngine?.() === "hls.js" &&
            (attached === expected || new RegExp(relay).test(String(attached)))
        );
    }
    return document.querySelector("#video")?.src === expected;
}
function nativeChannelIds() {
    const w = window;
    if (!Array.isArray(w.curList) || w.curList.length !== 2)
        throw new Error("Expected exactly two owned fixture channels");
    return Object.fromEntries(
        ["wide", "standard"].map((source) => {
            const ids = w.curList.filter(
                (id) =>
                    w.channels[id]?.channel_name === "Native geometry " + source
            );
            if (ids.length !== 1 || !Number.isSafeInteger(ids[0]))
                throw new Error("Missing unique fixture channel identity");
            return [source, ids[0]];
        })
    );
}
function saveNativeFill(channelIds) {
    for (const id of channelIds) {
        const preference = window.__ottChannels.capturePreference(
            "aAspects",
            id
        );
        if (
            !preference?.active() ||
            !preference.set(1) ||
            !preference.active() ||
            preference.get() !== 1 ||
            preference.saved() !== 1
        )
            throw new Error(
                "Could not persist the fixture channel Fill preference"
            );
    }
}
async function advanceNativePlayback(page, label, url) {
    if (label === "replay")
        await page.evaluate((source) => window.stbPlay(source), url);
    else await page.keyboard.press("Equal");
}
function nativePlaybackSample() {
    const w = window;
    const v = document.querySelector("#video");
    if (v !== w.__nativeGeometryRetained)
        throw new Error("Replay replaced the retained media element");
    const state = w.__ottClassicPlayback.snapshot();
    const playbackContext = w.__ottClassicPlayback.context?.();
    const channelId = w.curList[w.primaryIndex];
    const owner = w.__ottCoreBackendPeek()?.current();
    const target = w.captureAspectTarget();
    const engine = owner?.diagnosticEngine?.() || null;
    const media = owner?.diagnosticMedia?.() || null;
    if (
        w.isListVisible !== false ||
        state.target?.kind !== "live" ||
        String(state.target.channelId) !== String(channelId) ||
        !state.target.sourceId ||
        !Number.isSafeInteger(state.generation) ||
        playbackContext?.isCurrentBackend?.() !== true ||
        !owner?.active() ||
        !Number.isSafeInteger(owner.id) ||
        !target?.current()
    )
        throw new Error(
            "Fixture playback selection or engine owner is not current"
        );
    const r = v.getBoundingClientRect();
    return {
        aspect: target.mode,
        channelId,
        engine,
        frames: v.getVideoPlaybackQuality().totalVideoFrames,
        generation: state.generation,
        generationMatchesBackend:
            playbackContext?.isCurrentBackend?.() === true,
        height: innerHeight,
        mediaHlsUrl: typeof media?.hls?.url === "string" ? media.hls.url : null,
        mediaMatchesRetained: media?.media === v,
        ownerId: owner.id,
        rect: { height: r.height, width: r.width, x: r.x, y: r.y },
        savedAspect: target.savedMode,
        source: v.currentSrc,
        sourceId: state.target.sourceId,
        time: v.currentTime,
        width: innerWidth,
    };
}
function validateNativeSelection(sample, expected, prior, label) {
    if (!["html5", "hls.js"].includes(expected.engine))
        throw new Error("Expected an explicit fixture engine");
    const sourceMatches =
        expected.engine === "hls.js"
            ? sample.engine === "hls.js" &&
              sample.mediaMatchesRetained === true &&
              (sample.mediaHlsUrl === expected.url ||
                  nativeRelayOrigin(sample.mediaHlsUrl) !== null) &&
              typeof sample.source === "string" &&
              sample.source.startsWith(
                  "blob:" + new URL(expected.url).origin + "/"
              )
            : sample.engine === expected.engine &&
              sample.source === expected.url;
    if (
        sample.channelId !== expected.channelId ||
        !sourceMatches ||
        sample.generationMatchesBackend !== true ||
        sample.aspect !== expected.mode ||
        (expected.mode === "fill" && sample.savedAspect !== "fill")
    )
        throw new Error(
            "Fixture channel, source or saved aspect does not match"
        );
    if (
        prior &&
        (sample.sourceId !== prior.sourceId ||
            sample.ownerId === prior.ownerId ||
            (label === "replay"
                ? sample.channelId !== prior.channelId
                : sample.channelId === prior.channelId ||
                  sample.generation <= prior.generation))
    )
        throw new Error(
            "Playback transition did not replace the expected owner"
        );
}
function validateCaptureInterval(before, after, phase) {
    const start = phase * 1.5 + 0.4;
    const end = phase * 1.5 + 1.1;
    if (
        ![before, after].every(
            (value) => Number.isFinite(value) && value > start && value < end
        ) ||
        after < before
    )
        throw new Error(
            "Capture missed its absolute initial phase window; no automatic retry"
        );
}
function python(args, allowPixelFailure = false) {
    const result = spawnSync(process.env.PYTHON || "python", args, {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 20000,
        windowsHide: true,
    });
    if (result.error || (result.status !== 0 && !allowPixelFailure))
        throw new Error(
            "Native evidence helper failed: " +
                (result.stderr || result.stdout || result.error)
        );
    return JSON.parse(result.stdout);
}
function captureOwnedImage(image, ownedImages, pid, invoke = python) {
    if (fs.lstatSync(image, { throwIfNoEntry: false }))
        throw new Error(
            "Fresh capture path required; existing file was preserved"
        );
    // Register before the subprocess can write pixels or fail JSON parsing.
    ownedImages.push(image);
    return invoke([
        "scripts/windows-video-capture.py",
        "--pid",
        String(pid),
        "--output",
        image,
    ]);
}
function removeOwnedImages(ownedImages) {
    let failure;
    for (const image of ownedImages) {
        try {
            fs.rmSync(image, { force: true });
        } catch (error) {
            failure ||= error;
        }
    }
    if (failure) throw failure;
}
async function removeOwnedDataDirectory(data, remove = fs.promises.rm) {
    const retryable = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);
    let lastError;
    for (let attempt = 0; attempt < 10; attempt++) {
        try {
            await remove(data, {
                force: true,
                maxRetries: 0,
                recursive: true,
            });
            return;
        } catch (error) {
            lastError = error;
            if (!retryable.has(error?.code) || attempt === 9) throw error;
            await sleep(100 * (attempt + 1));
        }
    }
    throw lastError;
}
async function cleanupOwnedDataDirectory(record, data, remove) {
    try {
        await removeOwnedDataDirectory(data, remove);
    } catch (error) {
        record.cleanupError = redactDiagnosticText(error, 300);
        record.status = "fail";
        throw error;
    }
}
async function freePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    return port;
}
async function nativeFrontendPort() {
    // Use the production capability allowlist; do not grant test-only IPC origins.
    for (const port of [8443, 8444, 8445, 8446]) {
        const server = net.createServer();
        try {
            await new Promise((resolve, reject) => {
                server.once("error", reject);
                server.listen(
                    { exclusive: true, host: "127.0.0.1", port },
                    resolve
                );
            });
            await new Promise((resolve) => server.close(resolve));
            return port;
        } catch (_) {
            server.close();
        }
    }
    throw new Error(
        "No owned port from the production Tauri IPC allowlist is available"
    );
}
async function waitJson(url, process) {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
        if (process.exitCode !== null)
            throw new Error("Owned process exited before ready");
        try {
            const response = await fetch(url, {
                signal: AbortSignal.timeout(1500),
            });
            if (response.ok) return await response.json();
        } catch (_) {
            /* bounded readiness only, never a test retry */
        }
        await sleep(100);
    }
    throw new Error("Owned loopback endpoint did not start within 60 seconds");
}
async function stopOwned(child) {
    if (!child || child.exitCode !== null) return;
    // /T terminates only the process tree rooted at our just-spawned PID.
    const done = new Promise((resolve) => child.once("exit", resolve));
    const result = spawnSync(
        "taskkill",
        ["/PID", String(child.pid), "/T", "/F"],
        {
            encoding: "utf8",
            timeout: 10000,
            windowsHide: true,
        }
    );
    if (result.status !== 0 && child.exitCode === null)
        throw new Error(
            "Could not clean up owned fixture process " + child.pid
        );
    await Promise.race([done, sleep(5000)]);
    if (child.exitCode === null)
        throw new Error("Owned fixture remains running");
}
function verifyDebugListener(pid, port) {
    const command = `
$ErrorActionPreference='Stop'
$rows=@(Get-NetTCPConnection -State Listen -LocalPort ([int]$env:OTT_FIXTURE_PORT))
if ($rows.Count -eq 0) { throw 'No debug listener' }
$result=@()
foreach ($row in $rows) {
  if ($row.LocalAddress -notin @('127.0.0.1','::1')) { throw 'Debug listener exposed beyond loopback' }
  $current=[int]$row.OwningProcess; $chain=@(); $owned=$false
  for ($i=0; $i -lt 16; $i++) {
    $chain += $current
    if ($current -eq [int]$env:OTT_FIXTURE_PID) { $owned=$true; break }
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$current"
    if (!$p -or $p.ParentProcessId -eq $current) { break }
    $current=[int]$p.ParentProcessId
  }
  if (!$owned) { throw 'Debug listener is not in the owned process tree' }
  $result += @{address=$row.LocalAddress;pid=$row.OwningProcess;parents=$chain}
}
ConvertTo-Json -InputObject @($result) -Depth 4 -Compress
`;
    const result = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", command],
        {
            encoding: "utf8",
            env: {
                ...process.env,
                OTT_FIXTURE_PID: String(pid),
                OTT_FIXTURE_PORT: String(port),
            },
            timeout: 20000,
            windowsHide: true,
        }
    );
    if (result.error || result.status !== 0)
        throw new Error("Unqualified CDP listener: " + result.stderr);
    return JSON.parse(result.stdout);
}
function powershellFile(file, args) {
    const result = spawnSync(
        "pwsh.exe",
        [
            "-NoProfile",
            "-NonInteractive",
            "-File",
            path.join(ROOT, file),
            ...args,
        ],
        {
            cwd: ROOT,
            encoding: "utf8",
            timeout: 20000,
            windowsHide: true,
        }
    );
    if (result.error || result.status !== 0)
        throw new Error(
            "Windows fixture helper failed: " +
                (result.stderr || result.stdout || result.error)
        );
    return JSON.parse(result.stdout.replace(/^\uFEFF/, "").trim());
}
function startupDiagnostic(pid, port) {
    try {
        return powershellFile("scripts/windows-video-startup-diagnostics.ps1", [
            "-RootPid",
            String(pid),
            "-DebugPort",
            String(port),
        ]);
    } catch (error) {
        return { error: redactDiagnosticText(error, 600), ok: false };
    }
}
function redactDiagnosticText(value, maxLength = 600) {
    return String(value || "")
        .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, "[URL]")
        .replace(
            /\b(token|password|passwd|authorization|api[_-]?key)\s*[:=]\s*[^\s"'<>]+/gi,
            "$1=[REDACTED]"
        )
        .replace(/\b[A-Za-z0-9_+/-]{24,}={0,2}\b/g, "[LONG_TOKEN]")
        .replace(/(?:[A-Za-z]:\\|\\\\)[^\s"'<>]*/g, "[PATH]")
        .slice(0, maxLength);
}
async function pageStartupDiagnostic(
    page,
    origin,
    expectedCase,
    engine = "html5"
) {
    if (!page || page.isClosed()) return { status: "page-unavailable" };
    let timer;
    try {
        return await Promise.race([
            page.evaluate(
                async ({
                    expectedCaseId,
                    expectedEngine,
                    expectedOrigin,
                    relayMediaPattern,
                }) => {
                    const text = (value, limit) =>
                        String(value || "")
                            .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, "[URL]")
                            .replace(
                                /\b(token|password|passwd|authorization|api[_-]?key)\s*[:=]\s*[^\s"'<>]+/gi,
                                "$1=[REDACTED]"
                            )
                            .replace(
                                /\b[A-Za-z0-9_+/-]{24,}={0,2}\b/g,
                                "[LONG_TOKEN]"
                            )
                            .replace(
                                /(?:[A-Za-z]:\\|\\\\)[^\s"'<>]*/g,
                                "[PATH]"
                            )
                            .replace(/\s+/g, " ")
                            .trim()
                            .slice(0, limit);
                    const knownDevices = new Set([
                        "tauri",
                        "pc",
                        "pc2",
                        "desktop",
                        "nodejs",
                        "android",
                        "androidtv",
                        "lg/webos",
                        "webos",
                        "tizen",
                        "ios",
                    ]);
                    const knownDrivers = new Set([
                        "demo",
                        "m3u",
                        "vportal",
                        "plex",
                        "stalker",
                        "classic-stalker",
                        "offline",
                        "torrent",
                        "xtream",
                        "edem",
                        "kb-team",
                    ]);
                    const routeClass = (pathname) => {
                        if (pathname === "/index.html") return "app-index";
                        const fixture = pathname.match(
                            /^\/__native_video_geometry\/(wide|standard)\.mp4$/
                        );
                        if (fixture) return `fixture-${fixture[1]}`;
                        const hlsManifest = pathname.match(
                            /^\/__native_video_geometry\/hls\/(wide|standard)\/index\.m3u8$/
                        );
                        if (hlsManifest) return `fixture-${hlsManifest[1]}-hls`;
                        if (
                            /^\/__native_video_geometry\/hls\/(wide|standard)\/(?:init\.mp4|segment\d{3}\.m4s)$/.test(
                                pathname
                            )
                        )
                            return "fixture-hls-media";
                        if (pathname === "/__native_video_geometry/admit")
                            return "fixture-admit";
                        if (pathname.startsWith("/__native_video_geometry/"))
                            return "fixture-other";
                        return "same-origin-other";
                    };
                    const classifySource = (raw) => {
                        if (!raw) return { kind: "empty" };
                        try {
                            const parsed = new URL(raw, location.href);
                            if (parsed.origin !== expectedOrigin)
                                return { kind: "other-origin" };
                            if (parsed.protocol === "blob:")
                                return { kind: "owned-blob" };
                            const kind = routeClass(parsed.pathname);
                            return { kind };
                        } catch (_) {
                            return { kind: "invalid" };
                        }
                    };
                    const visible = (element) => {
                        if (!element) return false;
                        const style = getComputedStyle(element);
                        const rect = element.getBoundingClientRect();
                        return (
                            style.display !== "none" &&
                            style.visibility !== "hidden" &&
                            Number(style.opacity || 1) > 0 &&
                            rect.width > 0 &&
                            rect.height > 0
                        );
                    };
                    const video = document.querySelector("#video");
                    const standby = window.__ottStandby;
                    let standbyBlocked = null;
                    let standbyGeneration = null;
                    let standbySnapshot = null;
                    try {
                        if (typeof standby?.blocked === "function")
                            standbyBlocked = !!standby.blocked();
                    } catch (_) {}
                    try {
                        if (typeof standby?.generation === "function") {
                            const value = standby.generation();
                            if (Number.isSafeInteger(value) && value >= 0)
                                standbyGeneration = value;
                        }
                    } catch (_) {}
                    try {
                        const value =
                            typeof standby?.snapshot === "function"
                                ? standby.snapshot()
                                : null;
                        const states = new Set([
                            "running",
                            "suspended",
                            "suspending",
                            "error",
                            "unsupported",
                        ]);
                        if (value && states.has(value.state)) {
                            standbySnapshot = {
                                pending:
                                    Number.isSafeInteger(value.pending) &&
                                    value.pending >= 0
                                        ? value.pending
                                        : null,
                                state: value.state,
                            };
                        }
                    } catch (_) {}
                    const driverId = String(
                        window.__ottActiveProviderDriver?.id || ""
                    );
                    const device = String(window.ott_device || "");
                    const language = String(
                        localStorage.getItem("ottplaylang") || ""
                    );
                    let seededM3uValid = false;
                    try {
                        const config = JSON.parse(
                            localStorage.getItem("m3um3uArr") || "null"
                        );
                        const expectedPlaylist =
                            expectedOrigin +
                            "/__native_video_geometry/channels.m3u?case=" +
                            expectedCaseId +
                            "&engine=" +
                            (expectedEngine === "hls.js" ? "hls" : "html5");
                        seededM3uValid =
                            config?.active === 0 &&
                            typeof config?.M3Us?.[0]?.www === "string" &&
                            config.M3Us[0].www === expectedPlaylist;
                    } catch (_) {}
                    const events = Array.isArray(window.__nativeGeometryEvents)
                        ? window.__nativeGeometryEvents
                        : null;
                    const eventCounts = {};
                    if (events) {
                        for (const event of events.slice(0, 128)) {
                            const kind =
                                typeof event?.kind === "string" &&
                                /^[A-Za-z0-9_-]{1,32}$/.test(event.kind)
                                    ? event.kind
                                    : "other";
                            eventCounts[kind] = Math.min(
                                128,
                                (eventCounts[kind] || 0) + 1
                            );
                        }
                    }
                    const resources = [];
                    for (const entry of performance
                        .getEntriesByType("resource")
                        .slice(-256)) {
                        if (typeof entry.name !== "string") continue;
                        try {
                            const parsed = new URL(entry.name, location.href);
                            if (parsed.origin !== expectedOrigin) continue;
                            const status = Number(entry.responseStatus);
                            if (
                                Number.isFinite(status) &&
                                (status === 0 || status >= 400)
                            ) {
                                resources.push({
                                    route: routeClass(parsed.pathname),
                                    status,
                                });
                            }
                        } catch (_) {}
                    }
                    const visibleLists = [];
                    for (const selector of [
                        "#channelList",
                        "#channels",
                        "#list",
                        "#cList",
                        ".channel-list",
                        ".channelList",
                    ]) {
                        const element = document.querySelector(selector);
                        if (element)
                            visibleLists.push({
                                selector,
                                visible: visible(element),
                            });
                        if (visibleLists.length === 4) break;
                    }
                    const launch = document.querySelector("#launch");
                    const launchText = visible(launch)
                        ? text(launch.innerText, 300)
                        : "";
                    const query = new URLSearchParams(location.search);
                    const expectedSource =
                        expectedOrigin +
                        (expectedEngine === "hls.js"
                            ? "/__native_video_geometry/hls/wide/index.m3u8?case="
                            : "/__native_video_geometry/wide.mp4?case=") +
                        expectedCaseId;
                    // An HTTP playlist is served to hls.js by the app's own
                    // native relay, never by the page.
                    const isRelayUrl = (raw) =>
                        typeof raw === "string" &&
                        new RegExp(relayMediaPattern).test(raw);
                    const backend = window
                        .__ottCoreBackendPeek?.()
                        ?.current?.();
                    const engine = backend?.diagnosticEngine?.() || null;
                    const engineMedia = backend?.diagnosticMedia?.() || null;
                    const engineHlsUrl =
                        typeof engineMedia?.hls?.url === "string"
                            ? engineMedia.hls.url
                            : null;
                    const engineHlsAccepted =
                        engineHlsUrl === expectedSource ||
                        isRelayUrl(engineHlsUrl);
                    const videoRect = video?.getBoundingClientRect?.() || null;
                    const sourceAttribute = classifySource(
                        video?.getAttribute("src") || ""
                    );
                    const sourceProperty = classifySource(video?.src || "");
                    const currentSource = classifySource(
                        video?.currentSrc || ""
                    );
                    let nativeStandbyStatus = { status: "unavailable" };
                    try {
                        const invoke = window.__TAURI__?.core?.invoke;
                        if (typeof invoke === "function") {
                            nativeStandbyStatus = await Promise.race([
                                invoke("background_standby_status", {})
                                    .then((value) => {
                                        if (
                                            !value ||
                                            typeof value.standby !==
                                                "boolean" ||
                                            typeof value.quiescent !==
                                                "boolean" ||
                                            !Number.isSafeInteger(
                                                value.pending
                                            ) ||
                                            value.pending < 0
                                        ) {
                                            return {
                                                status: "invalid-response",
                                            };
                                        }
                                        return {
                                            pending: Math.min(
                                                value.pending,
                                                2147483647
                                            ),
                                            quiescent: value.quiescent,
                                            standby: value.standby,
                                            status: "ok",
                                        };
                                    })
                                    .catch((error) => ({
                                        errorName: String(
                                            error?.name || "Error"
                                        ).slice(0, 48),
                                        status: "error",
                                    })),
                                new Promise((resolve) =>
                                    setTimeout(
                                        () => resolve({ status: "timeout" }),
                                        1200
                                    )
                                ),
                            ]);
                        }
                    } catch (error) {
                        nativeStandbyStatus = {
                            errorName: String(error?.name || "Error").slice(
                                0,
                                48
                            ),
                            status: "error",
                        };
                    }
                    return {
                        launchText,
                        launchVisible: !!(launch && visible(launch)),
                        nativeGeometryEvents: events
                            ? { count: events.length, kindCounts: eventCounts }
                            : null,
                        ownOriginResourceFailures: resources.slice(0, 32),
                        page: {
                            nativecaseMatchesExpected:
                                query.get("nativecase") === expectedCaseId,
                            originMatchesExpected:
                                location.origin === expectedOrigin,
                            pathClass:
                                location.pathname === "/index.html"
                                    ? "app-index"
                                    : "other",
                            readyState: document.readyState,
                            title: text(document.title, 120),
                            visibilityState: document.visibilityState,
                        },
                        runtime: {
                            activeProviderKnown: knownDrivers.has(driverId),
                            bootstrapPresent:
                                !!window.__ottDevice &&
                                typeof window.__ottDevice === "object",
                            cListLength: Array.isArray(window.cList)
                                ? Math.min(1000000, window.cList.length)
                                : null,
                            commandChannelsReady:
                                typeof window.commandChannelsReady === "boolean"
                                    ? window.commandChannelsReady
                                    : null,
                            languageEnumMatch: language === "_eng",
                            ottDeviceKnown: knownDevices.has(device),
                            playerMode:
                                Number.isInteger(window.playerMode) &&
                                window.playerMode >= 0 &&
                                window.playerMode <= 16
                                    ? window.playerMode
                                    : null,
                            seededM3uValid,
                            streamingEngineMatchesExpected:
                                engine === expectedEngine,
                        },
                        standby: {
                            blocked: standbyBlocked,
                            generation: standbyGeneration,
                            nativeStatus: nativeStandbyStatus,
                            snapshot: standbySnapshot,
                        },
                        status: "captured",
                        engine,
                        viewport: {
                            dpr:
                                typeof devicePixelRatio === "number"
                                    ? devicePixelRatio
                                    : null,
                            height:
                                typeof innerHeight === "number"
                                    ? innerHeight
                                    : null,
                            width:
                                typeof innerWidth === "number"
                                    ? innerWidth
                                    : null,
                        },
                        videoRect: videoRect
                            ? {
                                  height:
                                      Math.round(videoRect.height * 100) / 100,
                                  width:
                                      Math.round(videoRect.width * 100) / 100,
                                  x: Math.round(videoRect.x * 100) / 100,
                                  y: Math.round(videoRect.y * 100) / 100,
                              }
                            : null,
                        video: video
                            ? {
                                  currentSource: currentSource.kind,
                                  currentSourceMatchesFixture:
                                      expectedEngine === "hls.js"
                                          ? currentSource.kind ===
                                                "owned-blob" &&
                                            engine === "hls.js" &&
                                            engineMedia?.media === video &&
                                            engineHlsAccepted
                                          : video.currentSrc === expectedSource,
                                  currentTime: Number.isFinite(
                                      video.currentTime
                                  )
                                      ? Number(video.currentTime.toFixed(3))
                                      : null,
                                  errorCode: video.error
                                      ? Number(video.error.code) || null
                                      : null,
                                  firstSourceMatchesFixture:
                                      expectedEngine === "html5"
                                          ? video.src === expectedSource
                                          : engineHlsAccepted,
                                  height: Number(video.videoHeight) || 0,
                                  hlsManifestMatchesFixture:
                                      expectedEngine === "hls.js" &&
                                      engineHlsAccepted,
                                  hlsMediaUrl: engineHlsUrl,
                                  hlsRelayed: isRelayUrl(engineHlsUrl),
                                  networkState: Number(video.networkState),
                                  paused: !!video.paused,
                                  readyState: Number(video.readyState),
                                  sourceAttribute: sourceAttribute.kind,
                                  sourceProperty: sourceProperty.kind,
                                  width: Number(video.videoWidth) || 0,
                              }
                            : null,
                        visibleLists,
                    };
                },
                {
                    expectedCaseId: expectedCase,
                    expectedEngine: engine,
                    expectedOrigin: origin,
                    relayMediaPattern: NATIVE_RELAY_MEDIA_URL.source,
                }
            ),
            new Promise((resolve) => {
                timer = setTimeout(
                    () => resolve({ status: "diagnostic-timeout" }),
                    2500
                );
            }),
        ]);
    } catch (error) {
        return {
            errorName: String(error?.name || "Error").slice(0, 48),
            status: "diagnostic-unavailable",
        };
    } finally {
        if (timer) clearTimeout(timer);
    }
}
async function admitNativeBoot(
    page,
    origin,
    id,
    record,
    request = fetch,
    markPhase = () => {}
) {
    const bootAdmitted = await request(
        origin + "/__native_video_geometry/boot-admit?case=" + id
    );
    if (!bootAdmitted.ok)
        throw new Error(
            "Native boot admission rejected (HTTP " + bootAdmitted.status + ")"
        );
    record.bootAdmission =
        "CDP routes installed before first production script";
    markPhase("bootAdmitted");
    await page.waitForURL(nativeStartupUrl(origin, id, record.engine), {
        timeout: 30000,
        waitUntil: "domcontentloaded",
    });
    markPhase("documentReady");
}

/**
 * WebView2 command line for one owned fixture launch. Windows randomizes its
 * ephemeral ports per outbound connect (TcpPortRandomizationWin); across the
 * thousands of loopback connects this harness makes, that randomization
 * intermittently fails a socket connect with WSAENOBUFS, which the browser
 * reports as net::ERR_NO_BUFFER_SPACE. The page then never loads its own
 * scripts and the case dies without ever producing pixels. Only the fixture
 * browser disables the feature, and wry's default feature list is repeated so
 * the player keeps the WebView2 settings it already ships with.
 */
function fixtureBrowserArguments(debugPort) {
    if (
        !Number.isSafeInteger(debugPort) ||
        debugPort < 1024 ||
        debugPort > 65535
    )
        throw new Error("Invalid owned debug port");
    return (
        "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" +
        debugPort +
        " --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection," +
        "TcpPortRandomizationWin"
    );
}
/**
 * The browser-level CDP handshake is the one step that can stall while
 * `/json/version` already answers: WebView2 serves the HTTP endpoint before the
 * browser target accepts a websocket, and a job's first launch pays the
 * initialization. Retry the attach only — never an assertion — and record every
 * attempt so a recurrence names itself instead of printing a bare timeout.
 */
const CDP_ATTACH_ATTEMPTS = 3;
const CDP_ATTACH_RETRY_MS = 5000;
async function attachCdp(connect, endpoint, wait = sleep) {
    const record = { attempts: 0, lastError: null };
    for (let attempt = 1; attempt <= CDP_ATTACH_ATTEMPTS; attempt++) {
        record.attempts = attempt;
        try {
            return { browser: await connect(endpoint), record };
        } catch (error) {
            record.lastError = redactDiagnosticText(
                (error && error.message) || String(error),
                300
            );
            if (attempt < CDP_ATTACH_ATTEMPTS) await wait(CDP_ATTACH_RETRY_MS);
        }
    }
    throw new Error(
        "CDP attach failed after " +
            CDP_ATTACH_ATTEMPTS +
            " attempts: " +
            record.lastError
    );
}
async function exercise(binary, origin, item, index, report, debugPort) {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "ott-video-geometry-"));
    const id = crypto.createHash("md5").update(data).digest("hex").slice(0, 10);
    const pageUrl = nativeStartupUrl(origin, id, item.engine);
    const config = path.join(process.env.APPDATA, "com.ottplay.foss");
    fs.mkdirSync(config, { recursive: true });
    const state = path.join(config, ".window-state.dir" + id + ".json");
    const stem =
        String(index).padStart(2, "0") +
        "-" +
        item.engine +
        "-" +
        item.width +
        "x" +
        item.height +
        "-" +
        item.lock;
    // Exercise the normal saved-window startup path, not a post-play resize.
    fs.writeFileSync(
        state,
        JSON.stringify({
            main: {
                decorated: false,
                fullscreen: false,
                height: item.height,
                maximized: false,
                prev_x: 16,
                prev_y: 16,
                visible: true,
                width: item.width,
                x: 16,
                y: 16,
            },
        }),
        { flag: "wx" }
    );
    fs.writeFileSync(
        path.join(data, "window-aspect-lock"),
        item.lock ? "1\n" : "0\n"
    );
    const log = fs.openSync(path.join(OUT, stem + ".log"), "wx");
    let child, browser, page;
    const pageErrors = [];
    const ownedImages = [];
    const record = { ...item, samples: [], status: "fail", startupTimings: {} };
    const fixtureHlsBefore = fixtureHlsManifestFetches();
    const startupStarted = performance.now();
    const markStartup = (phase) => {
        record.startupTimings[phase] = Math.round(
            performance.now() - startupStarted
        );
    };
    report.cases.push(record);
    try {
        child = spawn(binary, [], {
            cwd: ROOT,
            env: {
                ...process.env,
                EPG_URLS: origin + "/__native_video_geometry/guide.xml",
                OTTPLAY_DATA_DIR: data,
                OTTPLAY_INSTANCE: "video-geometry-" + id,
                OTTPLAY_WEB_URL: pageUrl,
                WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
                    fixtureBrowserArguments(debugPort),
            },
            stdio: ["ignore", log, log],
        });
        child.on("error", (error) => {
            record.spawnError = redactDiagnosticText(error.message, 300);
        });
        record.pid = child.pid;
        markStartup("spawned");
        if (!child.pid)
            throw new Error("Could not spawn owned release executable");
        const version = await waitJson(
            "http://127.0.0.1:" + debugPort + "/json/version",
            child
        );
        record.debugListener = verifyDebugListener(child.pid, debugPort);
        markStartup("debugListenerReady");
        record.webview = {
            browser: version.Browser,
            protocol: version["Protocol-Version"],
        };
        const attached = await attachCdp(
            (endpoint) => chromium.connectOverCDP(endpoint),
            "http://127.0.0.1:" + debugPort
        );
        browser = attached.browser;
        record.cdpAttach = attached.record;
        markStartup("cdpAttached");
        // Optional SystemInfo collection must not delay the held first document.
        record.gpu = {
            status: "Not collected; GPU diagnostics are not a startup prerequisite",
        };
        const context = browser.contexts()[0];
        if (context) context.setDefaultTimeout(30000);
        if (!context) throw new Error("Missing owned WebView2 context");
        record.networkFailures = [];
        record.nativeRelayOrigins = [];
        context.on("requestfailed", (request) => {
            if (record.networkFailures.length >= 16) return;
            let kind;
            try {
                const url = new URL(request.url());
                // Expected external fence aborts must not crowd out fixture failures.
                if (url.origin !== origin && !nativeRelayOrigin(request.url()))
                    return;
                kind = nativeRelayOrigin(request.url())
                    ? "native-relay"
                    : url.pathname.startsWith("/__native_video_geometry/")
                      ? "fixture"
                      : "asset";
            } catch (_) {
                return;
            }
            const reason = String(request.failure()?.errorText || "");
            record.networkFailures.push({
                kind,
                reason: /^net::[A-Z0-9_]+$/.test(reason)
                    ? reason
                    : "unclassified",
            });
        });
        // The owned fixture origin plus the app's own native HLS relay listener:
        // the relay is the production transport for an HTTP playlist, and its
        // upstream request still reaches the fixture origin. Every other origin
        // stays aborted.
        await context.route("**/*", (route) => {
            const requestUrl = route.request().url();
            if (new URL(requestUrl).origin === origin) return route.continue();
            const relayOrigin = nativeRelayOrigin(requestUrl);
            if (!relayOrigin) return route.abort();
            if (!record.nativeRelayOrigins.includes(relayOrigin))
                record.nativeRelayOrigins.push(relayOrigin);
            return route.continue();
        });
        await context.routeWebSocket("**/*", (socket) => socket.close());
        page = context.pages()[0];
        if (!page) throw new Error("No owned WebView2 page");
        page.on("pageerror", (error) => {
            if (pageErrors.length < 8)
                pageErrors.push(
                    redactDiagnosticText(error?.stack || error?.message, 360)
                );
        });
        markStartup("networkFenced");
        await admitNativeBoot(page, origin, id, record, fetch, markStartup);
        await page.waitForFunction(
            () => window.__ottDevice && typeof window.stbPlay === "function"
        );
        record.nativeBridge = await page.evaluate(() =>
            window.__TAURI__.core.invoke("ping")
        );
        if (index === 0)
            record.startup = startupDiagnostic(child.pid, debugPort);
        record.runtime = await page.evaluate(() => ({
            device: window.__ottDevice,
            dpr: devicePixelRatio,
            userAgent: navigator.userAgent,
        }));
        await page.waitForFunction(
            nativeSourceAttached,
            {
                engine: item.engine,
                expected: mediaUrl(origin, item.engine, "wide", id),
                relay: NATIVE_RELAY_MEDIA_URL.source,
            },
            { timeout: 30000 }
        );
        record.mediaTransport = record.nativeRelayOrigins.length
            ? "native-relay"
            : "direct";
        const channelIds = await page.evaluate(nativeChannelIds);
        record.channelIds = channelIds;
        let priorSelection;
        for (const mode of ["fit", "fill"]) {
            if (mode === "fill")
                await page.evaluate(saveNativeFill, Object.values(channelIds));
            for (const [label, source, width, height] of [
                [mode === "fit" ? "cold" : "mode-change", "wide", 640, 360],
                ["replay", "wide", 640, 360],
                ["channel-change", "standard", 480, 360],
            ]) {
                const first = mode === "fit" && label === "cold";
                const url = mediaUrl(origin, item.engine, source, id);
                if (first) {
                    record.beforeSourceWindow = python([
                        "scripts/windows-video-capture.py",
                        "--pid",
                        String(child.pid),
                        "--inspect-only",
                    ]);
                    if (
                        record.beforeSourceWindow.action !== "inspect-only" ||
                        record.beforeSourceWindow.pid !== child.pid ||
                        record.beforeSourceWindow.window.client_size[0] !==
                            item.width ||
                        record.beforeSourceWindow.window.client_size[1] !==
                            item.height
                    )
                        throw new Error(
                            "Native client was not at the requested saved geometry before first media admission"
                        );
                    record.beforeAdmission = await page.evaluate(() => {
                        const events = window.__nativeGeometryEvents;
                        if (
                            !Array.isArray(events) ||
                            events.filter((event) => event.kind === "loadstart")
                                .length !== 1 ||
                            events.some(
                                (e) =>
                                    e.kind === "loadeddata" ||
                                    e.kind === "playing"
                            )
                        )
                            throw new Error(
                                "A frame was decoded before cold capture admission"
                            );
                        if (window.isListVisible !== false)
                            throw new Error(
                                "Cold playback did not enter the normal full-video view; no layout repair allowed"
                            );
                        window.__nativeGeometryRetained =
                            document.querySelector("#video");
                        window.__nativeGeometryRetained.muted = true;
                        return events;
                    });
                    const admitted = await fetch(
                        origin + "/__native_video_geometry/admit?case=" + id
                    );
                    if (!admitted.ok)
                        throw new Error(
                            "Could not admit the first owned media source"
                        );
                } else await advanceNativePlayback(page, label, url);
                let previous;
                for (const phase of [0, 1]) {
                    await page.waitForFunction(
                        ({ phase, width, height }) => {
                            const v = document.querySelector("#video");
                            return (
                                v &&
                                !v.paused &&
                                v.videoWidth === width &&
                                v.videoHeight === height &&
                                v.currentTime > phase * 1.5 + 0.4 &&
                                v.currentTime < phase * 1.5 + 1.1 &&
                                v.getVideoPlaybackQuality().totalVideoFrames > 0
                            );
                        },
                        { height, phase, width },
                        { timeout: 12000 }
                    );
                    const before = await page.evaluate(nativePlaybackSample);
                    validateNativeSelection(
                        before,
                        {
                            channelId: channelIds[source],
                            engine: item.engine,
                            mode,
                            url,
                        },
                        phase === 0 ? priorSelection : null,
                        label
                    );
                    const image = path.join(
                        OUT,
                        stem +
                            "-" +
                            mode +
                            "-" +
                            label +
                            "-" +
                            phase +
                            "-" +
                            crypto.randomBytes(12).toString("hex") +
                            ".bmp"
                    );
                    const capture = captureOwnedImage(
                        image,
                        ownedImages,
                        child.pid
                    );
                    if (
                        capture.hwnd !== record.beforeSourceWindow.hwnd ||
                        JSON.stringify(capture.window) !==
                            JSON.stringify(record.beforeSourceWindow.window)
                    )
                        throw new Error(
                            "Native window geometry changed after first media admission"
                        );
                    const after = await page.evaluate(
                        () => document.querySelector("#video").currentTime
                    );
                    validateCaptureInterval(before.time, after, phase);
                    if (
                        capture.window.client_size[0] !== item.width ||
                        capture.window.client_size[1] !== item.height
                    )
                        throw new Error(
                            "Native client differs from requested saved geometry"
                        );
                    if (
                        previous &&
                        (before.ownerId !== previous.ownerId ||
                            before.generation !== previous.generation ||
                            before.sourceId !== previous.sourceId ||
                            before.time <= previous.time ||
                            before.frames <= previous.frames)
                    )
                        throw new Error(
                            "Decoded video did not advance between native captures"
                        );
                    const verdict = python(
                        [
                            "scripts/windows-video-oracle.py",
                            "--bmp",
                            image,
                            "--phase",
                            String(phase),
                            "--mode",
                            mode,
                            "--video-width",
                            String(width),
                            "--video-height",
                            String(height),
                            "--client-width",
                            String(item.width),
                            "--client-height",
                            String(item.height),
                        ],
                        true
                    );
                    record.samples.push({
                        after,
                        before,
                        capture,
                        label,
                        mode,
                        phase,
                        source,
                        verdict,
                    });
                    if (verdict.status !== "pass")
                        throw new Error("Native pixel geometry rejected");
                    previous = before;
                }
                priorSelection = previous;
            }
        }
        record.fixtureHlsManifestFetches =
            fixtureHlsManifestFetches() - fixtureHlsBefore;
        if (item.engine === "hls.js" && record.fixtureHlsManifestFetches < 1)
            throw new Error(
                "The owned fixture HLS manifest was never fetched upstream; the attached hls.js source is not this fixture"
            );
        record.status = "pass";
        return record;
    } catch (error) {
        record.error = redactDiagnosticText(error.stack || String(error), 1600);
        record.processExitCode = child?.exitCode;
        record.pageErrors = pageErrors;
        record.startupPage = await pageStartupDiagnostic(
            page,
            origin,
            id,
            item.engine
        );
        if (child?.pid && child.exitCode === null) {
            record.startupFailure = startupDiagnostic(child.pid, debugPort);
            try {
                record.failureWindow = python([
                    "scripts/windows-video-capture.py",
                    "--pid",
                    String(child.pid),
                    "--inspect-only",
                ]);
            } catch (_) {
                record.failureWindow = { status: "unavailable" };
            }
        }
        record.fixtureHlsManifestFetches =
            fixtureHlsManifestFetches() - fixtureHlsBefore;
        record.expectedMedia = mediaUrl(origin, item.engine, "wide", id);
        throw error;
    } finally {
        // CDP disconnect, then owned process-tree cleanup; no installed players.
        if (browser)
            await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
        try {
            await stopOwned(child);
        } catch (error) {
            record.cleanupError = redactDiagnosticText(error, 300);
            record.status = "fail";
            throw error;
        } finally {
            try {
                fs.closeSync(log);
                // Raw desktop pixels are transient oracle input, never public artifacts.
                removeOwnedImages(ownedImages);
                if (!child || child.exitCode !== null) {
                    fs.rmSync(state, { force: true });
                    await cleanupOwnedDataDirectory(record, data);
                }
            } catch (error) {
                record.cleanupError ||= redactDiagnosticText(error, 300);
                record.status = "fail";
                throw error;
            }
        }
    }
}
function mediaKind(raw) {
    const relay = nativeRelayOrigin(raw);
    if (relay) return "native relay on port " + new URL(relay).port;
    if (raw === null || raw === undefined) return "none attached";
    try {
        return new URL(raw).pathname.startsWith("/__native_video_geometry/")
            ? "owned fixture"
            : "an unowned URL";
    } catch (_) {
        return "an unparseable URL";
    }
}
/**
 * A non-interactive runner keeps only what this process prints, so the failing
 * case has to name its own expected geometry, its measured geometry and the
 * window it measured. URLs stay redacted; the artifact keeps the full record.
 */
function describeGeometryFailure(report) {
    const failed = report.cases
        .slice()
        .reverse()
        .find((item) => item.status !== "pass");
    if (!failed)
        return ["Windows video geometry acceptance failed before any case ran"];
    const page =
        failed.startupPage?.status === "captured" ? failed.startupPage : null;
    const video = page?.video || null;
    const measuredWindow =
        failed.failureWindow?.window ||
        failed.beforeSourceWindow?.window ||
        failed.samples.at(-1)?.capture?.window ||
        null;
    const hwnd =
        failed.failureWindow?.hwnd || failed.beforeSourceWindow?.hwnd || null;
    const measuredEngine = page
        ? (page.engine ?? "none (no media engine owns the element)")
        : `unavailable (${failed.startupPage?.status || "no page"})`;
    const total = report.caseTotal || report.cases.length;
    const lines = [
        `Windows video geometry acceptance failed at case ${report.cases.indexOf(failed) + 1}/${total}: ${failed.engine} client ${failed.width}x${failed.height} aspect-lock=${failed.lock ? "on" : "off"}`,
        `expected: ${failed.engine === "hls.js" ? "hls.js owning the media element with the owned HLS fixture attached" : "the shared media element playing the owned MP4 fixture"}, retained client exactly ${failed.width}x${failed.height} with live pixels`,
        `measured engine: ${measuredEngine}`,
        `measured media: ${mediaKind(video?.hlsMediaUrl)}; element currentSrc=${video?.currentSource || "unknown"}; transport=${failed.mediaTransport || "not reached"}${failed.nativeRelayOrigins?.length ? ` via ${failed.nativeRelayOrigins.map((entry) => "port " + new URL(entry).port).join(", ")}` : ""}`,
        `measured video: ${video ? `${video.width}x${video.height} readyState=${video.readyState} paused=${video.paused} time=${video.currentTime} error=${video.errorCode ?? "none"}` : "no media element state"}`,
        `measured page: ${page?.viewport ? `${page.viewport.width}x${page.viewport.height} dpr=${page.viewport.dpr}` : "unknown"} with video rect ${page?.videoRect ? `${page.videoRect.width}x${page.videoRect.height} at ${page.videoRect.x},${page.videoRect.y}` : "unknown"}`,
        measuredWindow
            ? `measured window: hwnd=${hwnd || "unknown"} client ${measuredWindow.client_size.join("x")} at ${measuredWindow.client_origin.join(",")} dpi=${measuredWindow.dpi}, window rect ${measuredWindow.window_rect.join(",")}, monitor work area ${measuredWindow.monitor_work_area.join(",")}`
            : "measured window: no owned visible window at failure",
        `fixture HLS manifests fetched upstream during this case: ${failed.fixtureHlsManifestFetches ?? "unknown"}`,
        `network failures: ${failed.networkFailures?.length ? failed.networkFailures.map((entry) => `${entry.kind}:${entry.reason}`).join(", ") : "none"}`,
        `reason: ${redactDiagnosticText(failed.error || report.error || "unreported", 1200)}`,
    ];
    return lines;
}
function printGeometryFailure(report) {
    const lines = describeGeometryFailure(report);
    console.error(lines.join("\n"));
    if (process.env.GITHUB_ACTIONS !== "true") return;
    console.log("::error::" + lines[0]);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!summary) return;
    try {
        fs.appendFileSync(summary, "```\n" + lines.join("\n") + "\n```\n");
    } catch (_) {}
}
async function main() {
    if (process.platform !== "win32")
        throw new Error("Native Windows runner required; no portable pass");
    const binary = path.resolve(
        process.argv[2] || "target/release/ottplay-tauri.exe"
    );
    if (!fs.existsSync(binary))
        throw new Error("Build the production release executable first");
    if (
        !fs
            .realpathSync(binary)
            .startsWith(fs.realpathSync(path.join(ROOT, "target")) + path.sep)
    )
        throw new Error(
            "Refusing to launch an installed player outside the owned build tree"
        );
    if (!process.env.APPDATA)
        throw new Error("Windows app config directory unavailable");
    fs.mkdirSync(OUT, { recursive: true });
    if (fs.existsSync(path.join(OUT, "result.json")))
        throw new Error("Fresh evidence directory required");
    const report = {
        caseTotal: cases().length,
        cases: [],
        executable: { path: binary, sha256: hash(binary) },
        fixtureHashes: Object.fromEntries(
            ["wide", "standard"].map((name) => [
                name,
                hash(
                    path.join(
                        ROOT,
                        "tests/fixtures/windows-video-geometry/" + name + ".mp4"
                    )
                ),
            ])
        ),
        frontend: {
            index: hash(path.join(ROOT, "src-tauri/frontend/index.html")),
            player: hash(path.join(ROOT, "src-tauri/frontend/dist/player.js")),
        },
        hlsFixtureManifestSha256: hash(
            path.join(
                ROOT,
                "tests/fixtures/windows-video-geometry/hls/manifest.json"
            )
        ),
        limitation:
            "Hosted WebView2/GPU path only; affected physical Windows hardware acceptance remains open.",
        os: { arch: os.arch(), release: os.release(), version: os.version() },
        schema: 1,
        source: process.env.GITHUB_SHA || null,
        status: "fail",
    };
    const debugPort = await freePort();
    const policyReceipt = path.join(OUT, "debug-policy.json");
    const displayReceipt = path.join(OUT, "display-mode.json");
    const hosted =
        process.env.GITHUB_ACTIONS === "true" &&
        process.env.RUNNER_ENVIRONMENT === "github-hosted";
    let fixtureBinary = binary;
    let copiedBinary;
    const port = await nativeFrontendPort();
    const serverLog = fs.openSync(path.join(OUT, "server.log"), "wx");
    const server = spawn(
        process.execPath,
        ["tests/helpers/device-browser-server.cjs"],
        {
            cwd: ROOT,
            env: {
                ...process.env,
                CI_BROWSER_WEB_ROOT: path.join(ROOT, "src-tauri/frontend"),
                OTTP_DEVICE_TEST_PORT: String(port),
                OTTP_NATIVE_VIDEO_GEOMETRY: "1",
            },
            stdio: ["ignore", serverLog, serverLog],
            windowsHide: true,
        }
    );
    try {
        const origin = "http://127.0.0.1:" + port;
        await waitJson(origin + "/__device_test_health", server);
        report.fixtureListener = verifyDebugListener(server.pid, port);
        if (hosted) {
            report.displayPreparation = powershellFile(
                "scripts/windows-video-display.ps1",
                ["-Action", "Apply", "-Receipt", displayReceipt]
            );
            if (
                !["applied", "unchanged"].includes(
                    report.displayPreparation.status
                )
            )
                throw new Error(
                    "Hosted desktop display was not qualified before app launch"
                );
            const name =
                "ottplay-video-fixture-" +
                crypto.randomBytes(16).toString("hex") +
                ".exe";
            const candidate = path.join(path.dirname(binary), name);
            fs.copyFileSync(binary, candidate, fs.constants.COPYFILE_EXCL);
            copiedBinary = candidate;
            if (hash(copiedBinary) !== report.executable.sha256)
                throw new Error(
                    "Native fixture copy differs from production EXE"
                );
            fixtureBinary = copiedBinary;
            report.fixtureExecutable = {
                byteIdentical: true,
                name,
                sha256: hash(copiedBinary),
            };
            report.debugPolicyInstall = powershellFile(
                "scripts/windows-video-debug-policy.ps1",
                [
                    "-Action",
                    "Install",
                    "-Name",
                    name,
                    "-Port",
                    String(debugPort),
                    "-Receipt",
                    policyReceipt,
                ]
            );
        }
        if (hosted && report.debugPolicyInstall?.status !== "installed")
            throw new Error("Debug policy was not confirmed installed");
        const total = cases().length;
        for (const [index, item] of cases().entries()) {
            const accepted = await exercise(
                fixtureBinary,
                origin,
                item,
                index,
                report,
                debugPort
            );
            console.log(
                `case ${index + 1}/${total} ${item.engine} ${item.width}x${item.height} aspect-lock=${item.lock ? "on" : "off"} pass transport=${accepted.mediaTransport}`
            );
        }
        report.status = "pass";
    } catch (error) {
        report.error = redactDiagnosticText(error.stack || String(error), 1600);
        process.exitCode = 1;
        printGeometryFailure(report);
    } finally {
        try {
            await stopOwned(server);
        } catch (error) {
            report.cleanupError = redactDiagnosticText(error, 600);
            report.status = "fail";
            process.exitCode = 1;
        }
        fs.closeSync(serverLog);
        if (fs.existsSync(policyReceipt)) {
            try {
                report.debugPolicyRestore = powershellFile(
                    "scripts/windows-video-debug-policy.ps1",
                    ["-Action", "Restore", "-Receipt", policyReceipt]
                );
                if (report.debugPolicyRestore.status !== "restored")
                    throw new Error(
                        "Debug policy restoration was not confirmed"
                    );
            } catch (error) {
                report.policyCleanupError = redactDiagnosticText(error, 600);
                report.status = "fail";
                process.exitCode = 1;
            }
        }
        if (copiedBinary && fs.existsSync(copiedBinary)) {
            try {
                fs.rmSync(copiedBinary, { maxRetries: 3, retryDelay: 100 });
            } catch (error) {
                report.executableCleanupError = redactDiagnosticText(
                    error,
                    600
                );
                report.status = "fail";
                process.exitCode = 1;
            }
        }
        if (fs.existsSync(displayReceipt)) {
            try {
                report.displayRestore = powershellFile(
                    "scripts/windows-video-display.ps1",
                    ["-Action", "Restore", "-Receipt", displayReceipt]
                );
                if (report.displayRestore.status !== "restored")
                    throw new Error(
                        "Owned desktop display restoration was not confirmed"
                    );
            } catch (error) {
                report.displayCleanupError = redactDiagnosticText(error, 600);
                report.status = "fail";
                process.exitCode = 1;
            }
        }
        fs.writeFileSync(
            path.join(OUT, "result.json"),
            JSON.stringify(report, null, 2) + "\n"
        );
    }
}
module.exports = {
    NATIVE_RELAY_MEDIA_URL,
    admitNativeBoot,
    attachCdp,
    advanceNativePlayback,
    captureOwnedImage,
    cases,
    cleanupOwnedDataDirectory,
    describeGeometryFailure,
    fixtureBrowserArguments,
    mediaUrl,
    nativeChannelIds,
    nativePlaybackSample,
    nativeRelayOrigin,
    nativeSourceAttached,
    nativeStartupUrl,
    pageStartupDiagnostic,
    redactDiagnosticText,
    removeOwnedDataDirectory,
    removeOwnedImages,
    saveNativeFill,
    validateCaptureInterval,
    validateNativeSelection,
};
if (require.main === module)
    main().catch((error) => {
        console.error(redactDiagnosticText(error.stack || String(error), 1600));
        process.exitCode = 1;
    });
