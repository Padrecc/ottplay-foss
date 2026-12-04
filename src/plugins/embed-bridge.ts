/**
 * Embed bridge — postMessage facade for an embedded player instance.
 *
 * A Home Assistant sidebar panel owns the framed player and drives it from the
 * parent document. The bridge accepts only the operations in
 * `contracts/ottplay-embed-v1.json`, from an exact allowlisted origin, and
 * forwards them to the same dispatcher the authenticated control server uses.
 * Credentials never appear in the URL: the parent pushes them once via
 * `configure`, after this module has announced `ready`.
 */

import { executeRemoteRequest } from "../commands/remote-requests";

const CHANNEL = "ottplay-embed";
const VERSION = 1;
const MAX_ID = 64;
const MAX_OUTSTANDING = 32;
const TIMEOUT_MS = 5000;
const MAX_MESSAGE = 200;

/** Operations the panel may call. Anything else is refused before dispatch. */
const OPERATIONS = [
    "status",
    "providers",
    "provider",
    "channels",
    "categories",
    "playChannel",
    "key",
    "setVolume",
    "configure",
    "fullscreen",
];

/** Inputs the player's remote surface already exposes as named keys. */
const KEYS = [
    "up",
    "down",
    "left",
    "right",
    "ok",
    "back",
    "menu",
    "settings",
    "channels",
    "guide",
    "info",
    "channel_up",
    "channel_down",
    "volume_up",
    "volume_down",
    "mute",
    "play_pause",
    "audio",
    "aspect",
    "zoom",
    "pip",
    "fullscreen",
];

/** Map a panel operation onto the control-server request the player already serves. */
function requestFor(op: string, params: any): any | null {
    switch (op) {
        case "status":
            return { action: "status", params: {} };
        case "providers":
            return { action: "providers", params: {} };
        case "provider":
            return typeof params.query === "string"
                ? { action: "provider", params: { query: params.query } }
                : null;
        case "channels":
            return { action: "channels", params: { search: params.search } };
        case "categories":
            // The dispatcher only lists Modern media catalogues, and it refuses a
            // request that does not name the owner, the page window and the
            // catalogue generation it read. The panel asks for page zero and
            // accepts the current runtime; the reply carries the receipt it
            // needs for a later `select`.
            return typeof params.runtime === "string" &&
                /^[a-z0-9-]{1,64}$/.test(params.runtime) &&
                Object.keys(params).every(function (key: string) {
                    return (
                        ["runtime", "catalog", "offset", "limit"].indexOf(
                            key
                        ) >= 0
                    );
                })
                ? {
                      action: "categories",
                      params: {
                          catalog: params.catalog,
                          limit: 200,
                          offset: 0,
                          op: "list",
                          runtime: params.runtime,
                      },
                  }
                : null;
        case "playChannel":
            return typeof params.query === "string"
                ? { action: "play", params: { query: params.query } }
                : null;
        case "key":
            // Navigation and transport keys are acknowledged input, not
            // `handleCommand` verbs; the input lane owns their permission and
            // surface checks and defers the effect until the reply is sent.
            return typeof params.key === "string" &&
                KEYS.indexOf(params.key) >= 0
                ? { action: "input", params: { key: params.key } }
                : null;
        case "setVolume":
            // `validPlayerCommand` requires a finite number; the player clamps
            // the range itself, but a panel typo should still be refused here.
            return typeof params.level === "number" &&
                isFinite(params.level) &&
                params.level >= 0 &&
                params.level <= 100
                ? {
                      action: "command",
                      params: { command: "set_volume", volume: params.level },
                  }
                : null;
        default:
            return null;
    }
}

function validId(value: any): boolean {
    return (
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= MAX_ID &&
        /^[A-Za-z0-9_-]+$/.test(value)
    );
}

function bytes(value: any): number {
    try {
        return JSON.stringify(value).length;
    } catch (_) {
        return Infinity;
    }
}

/** Resolve the bootstrap the server injected, or refuse to run unembedded. */
function bootstrap(w: any): any | null {
    var value = w.OTTEmbedInstance;
    if (
        !value ||
        typeof value !== "object" ||
        value.v !== VERSION ||
        typeof value.instance !== "string" ||
        !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(value.instance) ||
        !Array.isArray(value.ancestors) ||
        !value.ancestors.length
    )
        return null;
    return value;
}

export function installEmbedBridge(w: any): void {
    var config = bootstrap(w);
    // Ordinary pages (no `/embed/` route, no injected bootstrap) stay untouched.
    if (!config) return;
    var ancestors: string[] = config.ancestors.slice(0, 8);
    var outstanding: Record<string, boolean> = Object.create(null);
    // The origin each request arrived from. A reply goes back there, so an
    // operator may list any allowlisted ancestor first without silencing the
    // other one. Only ever an allowlisted origin, never a wildcard.
    var replyTo: Record<string, string> = Object.create(null);
    var count = 0;
    var parent = w.parent;

    function allowed(origin: any): boolean {
        return typeof origin === "string" && ancestors.indexOf(origin) !== -1;
    }
    function send(message: any, origin?: string): void {
        if (!parent || typeof parent.postMessage !== "function") return;
        parent.postMessage(message, origin || ancestors[0]);
    }
    function settle(id: string, body: any): void {
        var target = replyTo[id];
        if (outstanding[id]) {
            delete outstanding[id];
            count--;
        }
        delete replyTo[id];
        send({ channel: CHANNEL, id: id, v: VERSION, ...body }, target);
    }
    function fail(id: string, error: string, message?: any): void {
        // The code is the contract; the message is a bounded convenience so a
        // parent can explain a refusal without translating codes itself.
        var detail = "";
        if (typeof message === "string")
            detail = message
                .replace(/[\x00-\x1f\x7f]/g, " ")
                .slice(0, MAX_MESSAGE);
        settle(
            id,
            detail
                ? { error: error, message: detail, ok: false }
                : { error: error, ok: false }
        );
    }
    function run(id: string, op: string, params: any): void {
        if (op === "configure") {
            // The panel supplies the control endpoint after `ready`. Only an
            // http(s) URL is accepted; the token is stored in the instance
            // namespace by the ordinary settings path.
            var url = params && params.url;
            if (
                typeof url !== "string" ||
                !/^https?:\/\/[^\s"'<>\\]{1,2048}$/.test(url)
            ) {
                fail(id, "invalid_request");
                return;
            }
            if (typeof w.__ottApplyEmbedConfiguration !== "function") {
                // Reporting success without applying anything would leave the
                // parent believing the instance is connected.
                fail(id, "unsupported");
                return;
            }
            try {
                w.__ottApplyEmbedConfiguration({
                    token: typeof params.token === "string" ? params.token : "",
                    url: url,
                });
            } catch (_) {
                fail(id, "storage_unavailable");
                return;
            }
            settle(id, { ok: true, result: { configured: true } });
            return;
        }
        if (op === "fullscreen") {
            var element = w.document && w.document.documentElement;
            try {
                if (params && params.exit === true) {
                    if (w.document.exitFullscreen) w.document.exitFullscreen();
                } else if (element && element.requestFullscreen) {
                    element.requestFullscreen();
                }
            } catch (_) {
                fail(id, "unsupported");
                return;
            }
            settle(id, { ok: true, result: {} });
            return;
        }
        var request = requestFor(op, params || {});
        if (!request) {
            fail(id, "invalid_request");
            return;
        }
        var finished = false;
        // Acknowledged input defers its key press until after the reply, so the
        // panel learns the outcome before the UI it triggered can change.
        var deferred: any = null;
        var timer = w.setTimeout(function () {
            if (finished) return;
            finished = true;
            fail(id, "timeout");
        }, TIMEOUT_MS);
        var complete = function (outcome: any): void {
            if (finished) return;
            finished = true;
            if (timer && w.clearTimeout) w.clearTimeout(timer);
            if (outcome && outcome.status === "ok")
                settle(id, { ok: true, result: outcome.data });
            else
                fail(
                    id,
                    "unsupported",
                    outcome && outcome.data && outcome.data.error
                );
            if (deferred) {
                var effect = deferred;
                deferred = null;
                try {
                    effect();
                } catch (_) {
                    /* The reply is already posted; a failed effect is local. */
                }
            }
        };
        try {
            executeRemoteRequest(
                request,
                complete,
                function (effect: () => void) {
                    deferred = effect;
                }
            );
        } catch (_) {
            if (!finished) {
                finished = true;
                if (timer && w.clearTimeout) w.clearTimeout(timer);
                fail(id, "busy");
            }
        }
    }
    function handle(event: any): void {
        if (!event || !allowed(event.origin)) return;
        // Never accept a message from a nested frame of the panel.
        if (event.source !== parent) return;
        var message = event.data;
        if (
            !message ||
            typeof message !== "object" ||
            message.channel !== CHANNEL ||
            message.v !== VERSION ||
            !validId(message.id) ||
            typeof message.op !== "string" ||
            OPERATIONS.indexOf(message.op) < 0 ||
            bytes(message) > 8192
        )
            return;
        if (outstanding[message.id]) return;
        // Remember the asker before any reply, including the `busy` refusal.
        replyTo[message.id] = event.origin;
        if (count >= MAX_OUTSTANDING) {
            fail(message.id, "busy");
            return;
        }
        outstanding[message.id] = true;
        count++;
        run(message.id, message.op, message.params);
    }

    w.addEventListener("message", handle);
    // Announce readiness so the panel knows it may drive this instance. The
    // announcement goes to every operator-approved ancestor, so the panel's
    // address need not be first in the allowlist. Never to a wildcard.
    var announcement = {
        capabilities: OPERATIONS.slice(),
        channel: CHANNEL,
        event: "ready",
        instance: config.instance,
        v: VERSION,
    };
    ancestors.forEach(function (origin: string) {
        send(announcement, origin);
    });
}
