/** Bounded M3U header and ClearKey metadata parsing for playlist entries. */
(function (host: any) {
    var MAX_TEXT = 33554432;
    var MAX_LINE = 1048576;
    var MAX_LINES = 200000;
    var MAX_HEADER = 2048;
    var MAX_JSON = 32768;
    var MAX_URL = 8192;
    var MAX_KEYS = 64;
    var MAX_REGISTRY = 4096;
    var HEX_KEY = /^[0-9a-f]{32}$/i;
    var registry: { [url: string]: any } = Object.create(null);
    var registryOrder: string[] = [];

    function own(object: any, key: string): boolean {
        return Object.prototype.hasOwnProperty.call(object, key);
    }

    /**
     * A provider-declared header, lowercased. Names are only mapped here; the
     * playback sanitizer that consumes this metadata is the one authority for
     * which names may reach a transport.
     */
    function cleanHeaderName(value: any): string {
        var key = String(value || "")
            .trim()
            .toLowerCase()
            .replace(/^http-/, "");
        if (key === "user-agent") return "User-Agent";
        if (key === "referer" || key === "referrer") return "Referer";
        if (key === "origin") return "Origin";
        return key;
    }
    /** VLC's EXTVLCOPT carries only its documented request headers. */
    function headerName(value: any): string {
        var key = String(value || "")
            .trim()
            .toLowerCase();
        if (key === "http-user-agent" || key === "user-agent")
            return "User-Agent";
        if (
            key === "http-referrer" ||
            key === "http-referer" ||
            key === "referer"
        )
            return "Referer";
        if (key === "http-origin" || key === "origin") return "Origin";
        return "";
    }

    function unquote(value: string): string {
        var text = value.trim();
        if (
            text.length >= 2 &&
            ((text.charAt(0) === '"' && text.charAt(text.length - 1) === '"') ||
                (text.charAt(0) === "'" &&
                    text.charAt(text.length - 1) === "'"))
        )
            text = text.slice(1, -1).trim();
        return text;
    }

    function validUrl(value: any): string {
        if (typeof value !== "string") return "";
        var text = value.trim();
        if (!text || text.length > MAX_URL) return "";
        if (/[\x00-\x20\x7f]/.test(text)) return "";
        if (!/^https?:\/\/[^/?#]+/i.test(text)) return "";
        return text;
    }

    function headerValue(name: string, value: any): string {
        if (typeof value !== "string") return "";
        var text = unquote(value);
        if (!text || text.length > MAX_HEADER) return "";
        if (/[\x00-\x1f\x7f]/.test(text)) return "";
        if (name === "Origin" || name === "Referer") return validUrl(text);
        return text;
    }

    function sanitizeHeaders(value: any): any {
        if (!value || typeof value !== "object" || Array.isArray(value))
            return null;
        var result: any = null;
        var keys = Object.keys(value).slice(0, 32);
        for (var i = 0; i < keys.length; i++) {
            var name = cleanHeaderName(keys[i]);
            if (!name) continue;
            if (result && own(result, name)) continue;
            var text = headerValue(name, value[keys[i]]);
            if (!text) continue;
            if (!result) result = {};
            result[name] = text;
        }
        return result;
    }

    function sanitizeKeys(value: any): any {
        if (!value || typeof value !== "object" || Array.isArray(value))
            return null;
        var keys = Object.keys(value);
        if (keys.length > MAX_KEYS) return null;
        var result: any = {};
        for (var i = 0; i < keys.length; i++) {
            var kid = String(keys[i]).trim();
            var key =
                typeof value[keys[i]] === "string" ? value[keys[i]].trim() : "";
            if (!HEX_KEY.test(kid) || !HEX_KEY.test(key)) return null;
            result[kid.toLowerCase()] = key.toLowerCase();
        }
        return result;
    }

    function sanitizeClearKey(value: any): any {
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
            keys = sanitizeKeys(rawKeys);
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
        if (
            rawLicense !== "" &&
            rawLicense !== null &&
            rawLicense !== undefined
        ) {
            licenseUrl = validUrl(rawLicense);
            if (!licenseUrl) return null;
        }
        if (!keys && !licenseUrl) return null;
        var result: any = {};
        if (keys) result.keys = keys;
        if (licenseUrl) result.licenseUrl = licenseUrl;
        return result;
    }

    function sanitize(value: any): any {
        if (!value || typeof value !== "object" || Array.isArray(value))
            return null;
        var headers = sanitizeHeaders(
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
        var clearKey = sanitizeClearKey(drmSource);
        if (!headers && !clearKey) return null;
        var result: any = {};
        if (headers) result.headers = headers;
        if (clearKey) result.clearKey = clearKey;
        return result;
    }

    function copyMetadata(value: any): any {
        var clean = sanitize(value);
        if (!clean) return null;
        var result: any = {};
        if (clean.headers) {
            result.headers = {};
            Object.keys(clean.headers).forEach(function (name) {
                result.headers[name] = clean.headers[name];
            });
        }
        if (clean.clearKey) {
            result.clearKey = {};
            if (clean.clearKey.keys) {
                result.clearKey.keys = {};
                Object.keys(clean.clearKey.keys).forEach(function (kid) {
                    result.clearKey.keys[kid] = clean.clearKey.keys[kid];
                });
            }
            if (clean.clearKey.licenseUrl)
                result.clearKey.licenseUrl = clean.clearKey.licenseUrl;
        }
        return result;
    }

    function mergeClearKey(current: any, next: any): any {
        if (!next) return current;
        var result: any = {};
        if (current && current.keys) {
            result.keys = {};
            Object.keys(current.keys).forEach(function (kid) {
                result.keys[kid] = current.keys[kid];
            });
        }
        if (next.keys) {
            if (!result.keys) result.keys = {};
            Object.keys(next.keys).forEach(function (kid) {
                if (Object.keys(result.keys).length >= MAX_KEYS) return;
                result.keys[kid] = next.keys[kid];
            });
        }
        var license = next.licenseUrl || (current && current.licenseUrl) || "";
        if (license) result.licenseUrl = license;
        if (!result.keys && !result.licenseUrl) return null;
        return result;
    }

    function parseModern(value: string): any {
        if (value.length > MAX_JSON) return null;
        var parsed: any;
        try {
            parsed = JSON.parse(value);
        } catch (_) {
            return null;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            return null;
        var config: any = null;
        var names = Object.keys(parsed);
        for (var i = 0; i < names.length; i++) {
            if (String(names[i]).toLowerCase() === "org.w3.clearkey") {
                config = parsed[names[i]];
                break;
            }
        }
        if (!config || typeof config !== "object" || Array.isArray(config))
            return null;
        var license = config.license;
        var keysSource: any;
        var licenseUrlSource: any = "";
        if (license && typeof license === "object" && !Array.isArray(license)) {
            keysSource =
                license.keyids !== undefined
                    ? license.keyids
                    : license.keys !== undefined
                      ? license.keys
                      : undefined;
            licenseUrlSource =
                license.server_url !== undefined
                    ? license.server_url
                    : license.license_url !== undefined
                      ? license.license_url
                      : license.url !== undefined
                        ? license.url
                        : "";
        } else if (license !== undefined && license !== null) {
            return null;
        }
        if (keysSource === undefined) {
            keysSource =
                config.keyids !== undefined ? config.keyids : config.keys;
        }
        if (!licenseUrlSource) {
            licenseUrlSource =
                config.license_url !== undefined
                    ? config.license_url
                    : config.server_url !== undefined
                      ? config.server_url
                      : "";
        }
        var keys: any = null;
        if (keysSource !== undefined) {
            keys = sanitizeKeys(keysSource);
            if (!keys) return null;
        }
        var licenseUrl = "";
        if (licenseUrlSource) {
            licenseUrl = validUrl(licenseUrlSource);
            if (!licenseUrl) return null;
        }
        if (!keys && !licenseUrl) return null;
        var result: any = {};
        if (keys) result.keys = keys;
        if (licenseUrl) result.licenseUrl = licenseUrl;
        return result;
    }

    function parseLegacy(value: string): any {
        if (value.length > MAX_JSON) return null;
        var parts = value.split("|");
        if (
            String(parts[0] || "")
                .trim()
                .toLowerCase() !== "org.w3.clearkey"
        )
            return null;
        var target = unquote(parts[1] || "");
        if (!target) return null;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
            var licenseUrl = validUrl(target);
            return licenseUrl ? { licenseUrl: licenseUrl } : null;
        }
        var result: any = {};
        var pairs = target.split(",");
        if (pairs.length > MAX_KEYS) return null;
        var keys: any = {};
        for (var i = 0; i < pairs.length; i++) {
            var pair = pairs[i].trim();
            if (!pair) return null;
            var at = pair.indexOf(":");
            if (at <= 0 || at !== pair.lastIndexOf(":")) return null;
            var kid = pair.slice(0, at).trim();
            var key = pair.slice(at + 1).trim();
            if (!HEX_KEY.test(kid) || !HEX_KEY.test(key)) return null;
            keys[kid.toLowerCase()] = key.toLowerCase();
        }
        result.keys = keys;
        return result;
    }

    function register(url: string, value: any): void {
        if (typeof url !== "string" || !url) return;
        var clean = copyMetadata(value);
        if (!clean) {
            if (own(registry, url)) {
                delete registry[url];
                var at = registryOrder.indexOf(url);
                if (at >= 0) registryOrder.splice(at, 1);
            }
            return;
        }
        if (!own(registry, url)) {
            registryOrder.push(url);
            if (registryOrder.length > MAX_REGISTRY) {
                var old = registryOrder.shift();
                if (old && own(registry, old)) delete registry[old];
            }
        }
        registry[url] = clean;
    }

    function resolve(url: string): any {
        if (typeof url !== "string" || !url || !own(registry, url)) return null;
        return copyMetadata(registry[url]);
    }

    function attach(target: any, value: any): void {
        if (!target || typeof target !== "object") return;
        var clean = copyMetadata(value);
        if (!clean) return;
        if (clean.headers) target.__ottRequestHeaders = clean.headers;
        if (clean.clearKey) target.__ottDrm = { clearKey: clean.clearKey };
    }

    function directive(trimmed: string, state: any): void {
        if (/^#EXTVLCOPT:/i.test(trimmed)) {
            var option = trimmed.slice("#EXTVLCOPT:".length);
            var equals = option.indexOf("=");
            if (equals <= 0) return;
            var name = headerName(option.slice(0, equals));
            if (!name) return;
            var header = headerValue(name, option.slice(equals + 1));
            if (!header) return;
            if (!state.headers) state.headers = {};
            state.headers[name] = header;
        } else if (/^#KODIPROP:/i.test(trimmed)) {
            var property = trimmed.slice("#KODIPROP:".length);
            var at = property.indexOf("=");
            if (at <= 0) return;
            var key = property.slice(0, at).trim().toLowerCase();
            if (key === "inputstream.adaptive.drm")
                state.clearKey = mergeClearKey(
                    state.clearKey,
                    parseModern(property.slice(at + 1))
                );
            else if (key === "inputstream.adaptive.drm_legacy")
                state.clearKey = mergeClearKey(
                    state.clearKey,
                    parseLegacy(property.slice(at + 1))
                );
        }
    }

    function readMetadata(state: any): any {
        var metadata: any = null;
        if (state.headers || state.clearKey) {
            metadata = {};
            if (state.headers) {
                metadata.headers = {};
                Object.keys(state.headers).forEach(function (name) {
                    metadata.headers[name] = state.headers[name];
                });
            }
            if (state.clearKey) metadata.clearKey = state.clearKey;
        }
        state.headers = null;
        state.clearKey = null;
        return metadata;
    }

    function pushEntry(index: any, url: string, state: any): void {
        var entries = index[url];
        if (!entries) {
            entries = [];
            index[url] = entries;
        }
        entries.push(readMetadata(state));
    }

    function scanLines(lines: string[], index: any): any {
        var state: any = { clearKey: null, headers: null };
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if (line.length > MAX_LINE) return Object.create(null);
            var trimmed = line.trim();
            if (!trimmed) continue;
            if (trimmed.charAt(0) === "#") {
                directive(trimmed, state);
                continue;
            }
            pushEntry(index, trimmed, state);
        }
        return index;
    }

    // Core playlists split on exact `#EXTINF:` and use the first non-comment
    // line after each marker as that entry's URL. Dropped orphan, empty and
    // malformed chunks must not consume metadata slots.
    function scanEntries(text: string, index: any): any {
        var chunks = text.split("#EXTINF:");
        if (chunks.length < 2) return index;
        var state: any = { clearKey: null, headers: null };
        var first = chunks[0].split("\n");
        for (var i = 0; i < first.length; i++) {
            var trimmed = first[i].trim();
            if (trimmed.charAt(0) === "#") directive(trimmed, state);
        }
        for (var c = 1; c < chunks.length; c++) {
            var lines = chunks[c].split("\n");
            var selected = false;
            for (var j = 1; j < lines.length; j++) {
                var value = lines[j].trim();
                if (!value) continue;
                if (value.charAt(0) === "#") {
                    directive(value, state);
                    continue;
                }
                if (selected) continue;
                selected = true;
                pushEntry(index, value, state);
            }
        }
        return index;
    }

    function scan(text: any, format?: string): any {
        var index: any = Object.create(null);
        if (typeof text !== "string" || text.length > MAX_TEXT) return index;
        var lines = text.split(/\r\n|\n|\r/);
        if (lines.length > MAX_LINES) return index;
        for (var i = 0; i < lines.length; i++)
            if (lines[i].length > MAX_LINE) return Object.create(null);
        if (format === "media" || format === "generic" || format === "m3u")
            return scanEntries(text, index);
        return scanLines(lines, index);
    }

    function take(index: any, seen: any, url: string): any {
        if (!index || !seen || typeof url !== "string") return null;
        if (!own(index, url) || !Array.isArray(index[url])) return null;
        var position = Number(seen[url]) || 0;
        seen[url] = position + 1;
        var value = index[url][position];
        return value ? copyMetadata(value) : null;
    }

    host.__ottM3uMetadata = {
        attach: attach,
        register: register,
        resolve: resolve,
        sanitize: sanitize,
        scan: scan,
        take: take,
    };
})(window);
