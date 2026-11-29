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
            return { action: "categories", params: { op: "list" } };
        case "playChannel":
            return typeof params.query === "string"
                ? { action: "play", params: { query: params.query } }
                : null;
        case "key":
            return typeof params.command === "string"
                ? { action: "command", params: { command: params.command } }
                : null;
        case "setVolume":
            return Number.isInteger(params.level) &&
                params.level >= 0 &&
                params.level <= 100
                ? {
                      action: "command",
                      params: {
                          command: "set_volume",
                          volume: String(params.level),
                      },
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
    var count = 0;
    var parent = w.parent;

    function allowed(origin: any): boolean {
        return typeof origin === "string" && ancestors.indexOf(origin) !== -1;
    }
    function send(message: any): void {
        if (!parent || typeof parent.postMessage !== "function") return;
        // Target one exact allowlisted origin; never broadcast.
        parent.postMessage(message, ancestors[0]);
    }
    function settle(id: string, body: any): void {
        if (outstanding[id]) {
            delete outstanding[id];
            count--;
        }
        send({ channel: CHANNEL, v: VERSION, id: id, ...body });
    }
    function fail(id: string, error: string): void {
        settle(id, { ok: false, error: error });
    }
    function run(id: string, op: string, params: any): void {
        if (op === "configure") {
            // The panel supplies the control endpoint after `ready`. Only an
            // http(s) URL is accepted; the token is stored in the instance
            // namespace by the ordinary settings path.
            var url = params && params.url;
            if (typeof url !== "string" || !/^https?:\/\/[^\s"'<>\\]{1,2048}$/.test(url)) {
                fail(id, "invalid_request");
                return;
            }
            try {
                if (typeof w.__ottApplyEmbedConfiguration === "function")
                    w.__ottApplyEmbedConfiguration({
                        url: url,
                        token: typeof params.token === "string" ? params.token : "",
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
        var timer = w.setTimeout(function () {
            if (finished) return;
            finished = true;
            fail(id, "timeout");
        }, TIMEOUT_MS);
        try {
            executeRemoteRequest(request, function (outcome: any) {
                if (finished) return;
                finished = true;
                if (timer && w.clearTimeout) w.clearTimeout(timer);
                if (outcome && outcome.status === "ok")
                    settle(id, { ok: true, result: outcome.data });
                else fail(id, "unsupported");
            });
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
        if (count >= MAX_OUTSTANDING) {
            fail(message.id, "busy");
            return;
        }
        outstanding[message.id] = true;
        count++;
        run(message.id, message.op, message.params);
    }

    w.addEventListener("message", handle);
    // Announce readiness so the panel can push configuration exactly once.
    send({
        channel: CHANNEL,
        v: VERSION,
        event: "ready",
        instance: config.instance,
        capabilities: OPERATIONS.slice(),
    });
}
