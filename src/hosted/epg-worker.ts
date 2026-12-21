/** Browser-owned XMLTV cache. This factory is also exercised without a browser. */
function createHostedEpgWorker(env: any): void {
    var core = env.OttPlayCore;
    var database: any = null;
    var active: any = null;
    var loading = false;
    var request: any = null;
    var downloadTimer: any = null;
    var generation = "";
    var configuration: any = null;
    var timer: any = null;
    var leaseTimer: any = null;
    var databaseName = "";
    var owner = "";
    var releasing = false;
    var released: any[] = [];
    var published = "";
    var publishedStale = false;
    var signature = "";
    var retainedBytes = 0;
    var retainedRecords = 0;
    var closed = false;
    var phase = "starting";
    var source = -1;
    var downloaded = 0;
    var total = 0;
    var httpStatus = 0;
    var lastProgress = 0;
    var WIRE_LIMIT = 96 * 1024 * 1024;
    var XML_LIMIT = 512 * 1024 * 1024;
    var CACHE_BYTES = 192 * 1024 * 1024;
    var CHANNEL_BYTES = 8 * 1024 * 1024;
    var CHANNEL_RECORDS = 20000;
    var parseChannel: any = null;
    var parseNext: (() => void) | null = null;
    // Nested zero-delay timers are clamped by browsers. A message yields to
    // other worker tasks without adding that delay to every parser slice.
    if (typeof env.MessageChannel === "function") {
        try {
            parseChannel = new env.MessageChannel();
            parseChannel.port1.onmessage = continueParse;
        } catch (_) {
            parseChannel = null;
        }
    }
    function continueParse(): void {
        var next = parseNext;
        parseNext = null;
        if (!closed && next) next();
    }
    function yieldParse(next: () => void): void {
        if (closed) return;
        parseNext = next;
        if (parseChannel) parseChannel.port2.postMessage(null);
        else env.setTimeout(continueParse, 0);
    }
    function xmlByteLength(value: string): number {
        // The input limit is UTF-8 XML bytes, not the cumulative UTF-16 storage
        // of transient parser chunks. Only bounded chunks are held in memory.
        var size = 0;
        for (var i = 0; i < value.length; i++) {
            var code = value.charCodeAt(i);
            if (code < 128) size++;
            else if (code < 2048) size += 2;
            else if (
                code >= 0xd800 &&
                code <= 0xdbff &&
                value.charCodeAt(i + 1) >= 0xdc00 &&
                value.charCodeAt(i + 1) <= 0xdfff
            ) {
                size += 4;
                i++;
            } else size += 3;
        }
        return size;
    }
    function send(value: any): void {
        if (!closed) env.postMessage(value);
    }
    function progress(next: string, loaded = 0, size = 0): void {
        phase = next;
        send({
            loaded: loaded,
            phase: phase,
            records: retainedRecords,
            source: source,
            total: size,
            type: "progress",
        });
    }
    function clearDownload(abort: boolean): void {
        env.clearTimeout(downloadTimer);
        downloadTimer = null;
        var xhr = request;
        request = null;
        if (!xhr) return;
        xhr.onload = xhr.onerror = xhr.ontimeout = xhr.onprogress = null;
        if (abort) xhr.abort();
    }
    function fail(code: string): void {
        if (closed) return;
        loading = false;
        release();
        clearDownload(true);
        send({
            cached: !!active,
            code: code,
            httpStatus: httpStatus,
            phase: phase,
            source: source,
            type: "error",
        });
    }
    function release(callback?: (success: boolean) => void): void {
        if (callback) released.push(callback);
        env.clearInterval(leaseTimer);
        leaseTimer = null;
        if (releasing) return;
        function complete(success: boolean): void {
            releasing = false;
            var callbacks = released;
            released = [];
            callbacks.forEach(function (done) {
                done(success);
            });
        }
        if (!database || !owner) {
            complete(true);
            return;
        }
        var token = owner;
        owner = "";
        releasing = true;
        try {
            var tx = transaction(["meta"], true),
                store = tx.objectStore("meta"),
                read = store.get("lease");
            read.onsuccess = function () {
                if (read.result && read.result.owner === token)
                    store.delete("lease");
            };
            tx.oncomplete = function () {
                complete(true);
            };
            tx.onabort = function () {
                complete(false);
            };
        } catch (_) {
            complete(false);
        }
    }
    function close(): void {
        closed = true;
        parseNext = null;
        if (parseChannel) {
            parseChannel.port1.onmessage = null;
            parseChannel.port1.close();
            parseChannel.port2.close();
            parseChannel = null;
        }
        loading = false;
        env.clearTimeout(timer);
        clearDownload(true);
        release(function (success) {
            if (database) database.close();
            database = null;
            // This acknowledgement follows the committed lease deletion.
            if (success) env.postMessage({ type: "closed" });
        });
    }
    function lease(callback: () => void): void {
        var tx = transaction(["meta"], true),
            store = tx.objectStore("meta"),
            read = store.get("lease");
        var granted = false;
        read.onsuccess = function () {
            if (closed) return;
            if (!read.result || read.result.until < Date.now()) {
                owner =
                    String(Date.now()) +
                    "-" +
                    Math.random().toString(36).slice(2);
                store.put({
                    key: "lease",
                    owner: owner,
                    until: Date.now() + 30000,
                });
                granted = true;
            }
        };
        tx.onabort = function () {
            fail("EPG_STORAGE_FAILED");
        };
        tx.oncomplete = function () {
            if (closed) return;
            if (!granted) {
                progress("waiting");
                loading = false;
                timer = env.setTimeout(function () {
                    load(configuration);
                }, 1000);
                return;
            }
            leaseTimer = env.setInterval(function () {
                if (!owner || closed) return;
                var renew = transaction(["meta"], true),
                    values = renew.objectStore("meta"),
                    current = values.get("lease");
                current.onsuccess = function () {
                    if (
                        current.result &&
                        current.result.owner === owner &&
                        current.result.until > Date.now()
                    )
                        values.put({
                            key: "lease",
                            owner: owner,
                            until: Date.now() + 30000,
                        });
                };
            }, 10000);
            callback();
        };
    }
    function identity(value: string): string {
        var first = 2166136261,
            second = 5381;
        for (var i = 0; i < value.length; i++) {
            first = Math.imul(first ^ value.charCodeAt(i), 16777619);
            second = (Math.imul(second, 33) ^ value.charCodeAt(i)) >>> 0;
        }
        return (
            (first >>> 0).toString(16) +
            "-" +
            second.toString(16) +
            "-" +
            value.length
        );
    }
    function transaction(stores: string[], write: boolean): any {
        return database.transaction(stores, write ? "readwrite" : "readonly");
    }
    function open(callback: () => void): void {
        if (!env.indexedDB) {
            fail("EPG_STORAGE_UNAVAILABLE");
            return;
        }
        var opening = env.indexedDB.open(databaseName, 1);
        opening.onupgradeneeded = function () {
            var db = opening.result;
            db.createObjectStore("meta", { keyPath: "key" });
            var rows = db.createObjectStore("rows", { keyPath: "key" });
            rows.createIndex("channel", "channel");
            rows.createIndex("generation", "generation");
        };
        opening.onerror = function () {
            fail("EPG_STORAGE_UNAVAILABLE");
        };
        opening.onblocked = function () {
            fail("EPG_STORAGE_BLOCKED");
        };
        opening.onsuccess = function () {
            if (closed) {
                opening.result.close();
                return;
            }
            database = opening.result;
            database.onversionchange = function () {
                fail("EPG_STORAGE_CHANGED");
                close();
            };
            callback();
        };
    }
    function cleanup(callback: (snapshot: any) => void): void {
        // The lease and retained pointer must be read under the same write lock
        // as deletion. Neither an earlier load snapshot nor an expired owner
        // may choose which generation is still live.
        var tx = transaction(["meta", "rows"], true);
        var meta = tx.objectStore("meta");
        var lock = meta.get("lease");
        var read = meta.get("active");
        var snapshot: any = null;
        var lostLease = false;
        lock.onsuccess = function () {
            if (
                !lock.result ||
                lock.result.owner !== owner ||
                lock.result.until <= Date.now()
            ) {
                lostLease = true;
                tx.abort();
            }
        };
        read.onsuccess = function () {
            snapshot = read.result || null;
            if (snapshot && snapshot.signature !== signature) {
                tx.abort();
                return;
            }
            var keep = snapshot ? snapshot.generation : "";
            var rows = tx.objectStore("rows");
            // Generation keys suffice; do not clone every programme description
            // from the retained snapshot merely to decide which rows to keep.
            var cursor = rows.index("generation").openKeyCursor();
            cursor.onsuccess = function () {
                var item = cursor.result;
                if (!item) return;
                if (item.key !== keep) rows.delete(item.primaryKey);
                item.continue();
            };
        };
        tx.oncomplete = function () {
            callback(snapshot);
        };
        tx.onabort = function () {
            fail(lostLease ? "EPG_LEASE_LOST" : "EPG_STORAGE_FAILED");
            schedule();
        };
    }
    function ready(stale: boolean): void {
        if (
            closed ||
            (stale && publishedStale && published === active.generation)
        )
            return;
        published = active.generation;
        publishedStale = stale;
        send({
            cacheName: databaseName,
            fetched: active.fetched,
            generation: active.generation,
            mappings: active.mappings,
            records: active.records,
            stale: stale,
            type: "ready",
        });
    }
    function validUrl(value: string): boolean {
        return /^https?:\/\/[^\s]+$/i.test(value);
    }
    function load(input: any): void {
        if (loading || closed) return;
        if (
            !input ||
            !Array.isArray(input.channels) ||
            input.channels.length > 16384 ||
            !Array.isArray(input.sources) ||
            !input.sources.length ||
            input.sources.length > 10 ||
            !input.sources.every(validUrl) ||
            !input.channels.every(function (row: any) {
                return (
                    row &&
                    typeof row.id === "string" &&
                    row.id.length <= 512 &&
                    typeof row.name === "string" &&
                    row.name.length <= 512 &&
                    isFinite(row.archiveHours) &&
                    row.archiveHours >= 0 &&
                    row.archiveHours <= 366 * 24 &&
                    Array.isArray(row.sources) &&
                    row.sources.length <= 10 &&
                    row.sources.every(validUrl)
                );
            })
        ) {
            fail("EPG_CONFIGURATION");
            return;
        }
        configuration = input;
        loading = true;
        progress("cache");
        signature = JSON.stringify([input.sources, input.channels]);
        // The numeric-brand policy changes admitted windows as well as mappings.
        databaseName = "ottplay-hosted-epg-v2-" + identity(signature);
        if (database && database.name !== databaseName) {
            release();
            database.close();
            database = null;
            active = null;
        }
        function begin(): void {
            if (closed) return;
            var tx = transaction(["meta"], false);
            var read = tx.objectStore("meta").get("active");
            read.onsuccess = function () {
                if (closed) return;
                var previous = read.result;
                if (previous && previous.signature !== signature) {
                    fail("EPG_CACHE_IDENTITY");
                    return;
                }
                active =
                    previous && previous.signature === signature
                        ? previous
                        : null;
                if (active)
                    ready(
                        !!input.force ||
                            Date.now() - active.fetched >= input.refreshMs
                    );
                if (
                    active &&
                    !input.force &&
                    Date.now() - active.fetched < input.refreshMs
                ) {
                    loading = false;
                    schedule(active.fetched);
                    return;
                }
                // Orphan writes from interrupted refreshes never replace the last good generation.
                lease(function () {
                    cleanup(function (snapshot: any) {
                        if (closed) return;
                        // Another tab may have completed between the first read
                        // and this lease acquisition. Reuse its accepted result.
                        if (
                            snapshot &&
                            !input.force &&
                            Date.now() - snapshot.fetched < input.refreshMs
                        ) {
                            active = snapshot;
                            loading = false;
                            ready(false);
                            release();
                            schedule(snapshot.fetched);
                            return;
                        }
                        refresh(signature);
                    });
                });
            };
            read.onerror = function () {
                fail("EPG_STORAGE_FAILED");
            };
        }
        if (database) begin();
        else open(begin);
    }
    function schedule(fetched?: number): void {
        if (closed) return;
        env.clearTimeout(timer);
        var delay = configuration.refreshMs;
        // Reusing a snapshot must not restart its full freshness interval.
        if (fetched !== undefined)
            delay = Math.max(1, Math.min(delay, fetched + delay - Date.now()));
        timer = env.setTimeout(function () {
            load(configuration);
        }, delay);
    }
    function refresh(signature: string): void {
        generation =
            String(Date.now()) + "-" + Math.random().toString(36).slice(2);
        retainedBytes = 0;
        retainedRecords = 0;
        configuration.force = false;
        var mappings: any = Object.create(null);
        var count = 0;
        var sourceIndex = 0;
        function next(): void {
            if (closed) return;
            if (sourceIndex < configuration.sources.length) {
                var index = sourceIndex++;
                fetchSource(
                    configuration.sources[index],
                    index,
                    mappings,
                    function (added: number) {
                        count += added;
                        next();
                    }
                );
                return;
            }
            if (!count || !Object.keys(mappings).length) {
                fail("EPG_EMPTY");
                schedule();
                return;
            }
            var replacement = {
                fetched: Date.now(),
                generation: generation,
                key: "active",
                mappings: mappings,
                records: retainedRecords,
                signature: signature,
            };
            var tx = transaction(["meta"], true);
            var store = tx.objectStore("meta"),
                lock = store.get("lease");
            lock.onsuccess = function () {
                if (
                    !lock.result ||
                    lock.result.owner !== owner ||
                    lock.result.until <= Date.now()
                ) {
                    tx.abort();
                    return;
                }
                store.put(replacement);
            };
            tx.onabort = function () {
                fail("EPG_STORAGE_FAILED");
                schedule();
            };
            tx.oncomplete = function () {
                if (closed) return;
                active = replacement;
                loading = false;
                ready(false);
                // Collect the previous snapshot only after the pointer transaction committed.
                cleanup(function () {
                    release();
                    schedule();
                });
            };
        }
        next();
    }
    function fetchSource(
        url: string,
        sourceIndex: number,
        mappings: any,
        complete: (count: number) => void
    ): void {
        var xhr = new env.XMLHttpRequest();
        request = xhr;
        source = sourceIndex;
        downloaded = total = httpStatus = 0;
        progress("download");
        if (
            env.location &&
            env.location.protocol === "https:" &&
            /^http:\/\//i.test(url)
        ) {
            fail("EPG_INSECURE_SOURCE");
            schedule();
            return;
        }
        // Source sends a many-month max-age. Freeze this bucket for this entire download.
        var address = url.split("#")[0];
        var separator = address.indexOf("?") < 0 ? "?" : "&";
        // Do not alter signed/private provider query strings. Only this known
        // public publisher needs a bucket to override its unusually long max-age.
        var refreshUrl = /^https:\/\/cdn\.epg\.one\//i.test(address)
            ? address +
              separator +
              "_ott_epg=" +
              Math.floor(Date.now() / configuration.refreshMs)
            : address;
        xhr.open("GET", refreshUrl, true);
        xhr.responseType = "arraybuffer";
        // A full public feed can take longer than three minutes on a TV.
        // Bound total time separately from a stall with no new response bytes.
        xhr.timeout = 600000;
        function watchProgress(): void {
            env.clearTimeout(downloadTimer);
            downloadTimer = env.setTimeout(function () {
                if (closed || request !== xhr) return;
                fail("EPG_TIMEOUT");
                schedule();
            }, 60000);
        }
        xhr.onprogress = function (event: any) {
            if (closed || request !== xhr) return;
            if (event.loaded > WIRE_LIMIT) {
                fail("EPG_WIRE_LIMIT");
                schedule();
                return;
            }
            if (event.loaded > downloaded) {
                downloaded = event.loaded;
                watchProgress();
            }
            total = event.total || 0;
            progress("download", downloaded, total);
        };
        xhr.onerror = function () {
            if (closed || request !== xhr) return;
            fail("EPG_NETWORK");
            schedule();
        };
        xhr.ontimeout = function () {
            if (closed || request !== xhr) return;
            fail("EPG_TIMEOUT");
            schedule();
        };
        xhr.onload = function () {
            if (closed || request !== xhr) return;
            clearDownload(false);
            httpStatus = xhr.status;
            if (xhr.status < 200 || xhr.status >= 300 || !xhr.response) {
                fail(xhr.status ? "EPG_HTTP" : "EPG_NETWORK");
                schedule();
                return;
            }
            var buffer = xhr.response;
            downloaded = total = buffer.byteLength;
            progress("download", downloaded, total);
            if (!buffer.byteLength || buffer.byteLength > WIRE_LIMIT) {
                fail("EPG_WIRE_LIMIT");
                schedule();
                return;
            }
            parse(buffer, url, sourceIndex, mappings, complete);
        };
        watchProgress();
        xhr.send(null);
    }
    function parse(
        buffer: ArrayBuffer,
        url: string,
        sourceIndex: number,
        mappings: any,
        complete: (count: number) => void
    ): void {
        var bytes = new Uint8Array(buffer);
        var compressed = bytes[0] === 31 && bytes[1] === 139;
        var xzCompressed =
            bytes[0] === 0xfd &&
            bytes[1] === 0x37 &&
            bytes[2] === 0x7a &&
            bytes[3] === 0x58 &&
            bytes[4] === 0x5a &&
            bytes[5] === 0x00;
        var xz = xzCompressed ? createHostedXzDecoder(bytes) : null;
        progress("parse", 0, bytes.length);
        var offset = 0,
            decoded = 0,
            retained = 0,
            sequence = 0,
            depth = 0;
        var ended = false,
            sawRoot = false,
            failed = false,
            indexed = false;
        var metadata: any = Object.create(null),
            metadataCount = 0,
            aliases: string[][] = [],
            admitted: any = Object.create(null);
        var pending: any = Object.create(null),
            pendingBytes = 0;
        var channelSizes: any = Object.create(null);
        var carry: number[] = [];
        var now = Math.floor(Date.now() / 1000);
        var parser = env.sax.parser(true, {
            normalize: false,
            strictEntities: true,
            trim: false,
        });
        var records = new core.WebXmltvRecords(
            "node-streaming",
            function (id: string, start: number, stop: number) {
                var window = admitted[id];
                return (
                    !!window &&
                    isFinite(start) &&
                    isFinite(stop) &&
                    stop > start &&
                    stop > window.from &&
                    start < window.until
                );
            },
            function (icon: string) {
                if (!/^https?:\/\//i.test(icon)) return "";
                return icon.replace(
                    /^http:\/\/(?:epg\.one|epg\.it999\.ru)\//i,
                    "https://cdn.epg.one/"
                );
            }
        );
        function error(code: string): void {
            if (failed) return;
            failed = true;
            pending = Object.create(null);
            bytes = new Uint8Array(0);
            fail(code);
            schedule();
        }
        function indexChannels(): void {
            if (indexed) return;
            indexed = true;
            var index = new core.NativeGuide(
                aliases,
                "web",
                function (value: string) {
                    return value.length;
                },
                function (value: number) {
                    return value;
                }
            );
            configuration.channels.forEach(function (channel: any) {
                var priority = channel.sources.indexOf(url);
                if (priority < 0) return;
                var xmlId = index.resolve(channel.tvgId || "", [
                    channel.tvgName || "",
                    channel.name || "",
                ]);
                if (typeof xmlId !== "string") return;
                var shift =
                    core.nativeGuideShift(channel.name || "", "web") * 3600;
                var hours = Number(channel.archiveHours);
                var from = now - (hours > 0 ? hours : 48) * 3600 - shift;
                var until = now + 48 * 3600 - shift;
                var window = admitted[xmlId];
                if (!window) admitted[xmlId] = { from: from, until: until };
                else {
                    window.from = Math.min(window.from, from);
                    window.until = Math.max(window.until, until);
                }
                var old = mappings[channel.id];
                if (!old || priority < old.priority)
                    mappings[channel.id] = {
                        archiveHours: hours > 0 ? hours : 48,
                        channel: generation + "|" + sourceIndex + "|" + xmlId,
                        logo: (metadata[xmlId] && metadata[xmlId].icon) || "",
                        priority: priority,
                        shift: shift,
                    };
            });
            progress("parse", 0, bytes.length);
        }
        parser.ondoctype = function (value: string) {
            // Permit the feed's inert external declaration; never resolve a DTD or entities.
            if (
                !/^\s*tv(?:\s+SYSTEM\s+(?:"[^"<>]*"|'[^'<>]*'))?\s*$/.test(
                    value
                )
            )
                throw new Error("EPG_XML");
        };
        parser.onerror = function () {
            throw new Error("EPG_XML");
        };
        parser.onopentag = function (tag: any) {
            depth++;
            if (depth > 16 || (depth === 1 && (sawRoot || tag.name !== "tv")))
                throw new Error("EPG_XML");
            if (depth === 1) sawRoot = true;
            if (tag.name === "programme" && depth === 2) indexChannels();
            records.start(tag.name, tag.attributes);
        };
        parser.ontext = parser.oncdata = function (text: string) {
            if (text.length > 65536) throw new Error("EPG_FIELD_LIMIT");
            records.text(text);
        };
        parser.onclosetag = function (name: string) {
            var result = records.end(name);
            depth--;
            if (!result) return;
            var row = result.value;
            if (result.kind === "channel") {
                if (indexed) throw new Error("EPG_XML_ORDER");
                if (!metadata[row.id]) {
                    metadata[row.id] = row;
                    metadataCount++;
                }
                if (aliases.length > 65536 || metadataCount > 16384)
                    throw new Error("EPG_CHANNEL_LIMIT");
                (row.names.length ? row.names : [""]).forEach(function (
                    name: string
                ) {
                    aliases.push([row.id, name]);
                });
            } else {
                var channel = generation + "|" + sourceIndex + "|" + row.id;
                var item = {
                    descr: row.desc,
                    icon: "",
                    name: row.title,
                    time: row.begin,
                    time_to: row.end,
                };
                if (!pending[channel]) pending[channel] = [];
                pending[channel].push(item);
                var size = 80 + 2 * (item.name.length + item.descr.length);
                var usage =
                    channelSizes[channel] ||
                    (channelSizes[channel] = { bytes: 0, rows: 0 });
                usage.bytes += size;
                usage.rows++;
                retainedBytes += size;
                retainedRecords++;
                if (usage.bytes > CHANNEL_BYTES || usage.rows > CHANNEL_RECORDS)
                    throw new Error("EPG_CHANNEL_LIMIT");
                if (retainedBytes > CACHE_BYTES || retainedRecords > 300000)
                    throw new Error("EPG_CACHE_LIMIT");
                pendingBytes += size;
                if (pendingBytes > 4 * 1024 * 1024)
                    throw new Error("EPG_BATCH_LIMIT");
                retained++;
            }
        };
        function text(value: string): void {
            decoded += xmlByteLength(value);
            if (decoded > XML_LIMIT) throw new Error("EPG_XML_LIMIT");
            parser.write(value);
        }
        var inflate = compressed
            ? new env.pako.Inflate({ chunkSize: 16384, to: "string" })
            : null;
        if (inflate) inflate.onData = text;
        function plain(chunk: Uint8Array, last: boolean): string {
            var value = carry.concat(Array.prototype.slice.call(chunk));
            var end = value.length,
                start = end - 1;
            while (start >= 0 && (value[start] & 192) === 128) start--;
            if (start >= 0) {
                var lead = value[start],
                    length =
                        lead < 128 ? 1 : lead < 224 ? 2 : lead < 240 ? 3 : 4;
                if (end - start < length) end = start;
            }
            carry = value.slice(end);
            if (last && carry.length) throw new Error("EPG_UTF8");
            var binary = "";
            for (var i = 0; i < end; i++)
                binary += String.fromCharCode(value[i]);
            return decodeURIComponent(escape(binary));
        }
        function flush(next: () => void): void {
            var keys = Object.keys(pending);
            // Yield short parser slices without a transaction for every slice.
            // The final partial batch still commits before publishing readiness.
            if (!keys.length || (!ended && pendingBytes < 256 * 1024)) {
                next();
                return;
            }
            var tx = transaction(["rows", "meta"], true);
            var store = tx.objectStore("rows"),
                lock = tx.objectStore("meta").get("lease");
            var batch = pending;
            lock.onsuccess = function () {
                if (
                    !lock.result ||
                    lock.result.owner !== owner ||
                    lock.result.until <= Date.now()
                ) {
                    tx.abort();
                    return;
                }
                keys.forEach(function (channel: string) {
                    store.put({
                        channel: channel,
                        generation: generation,
                        // At most 300000 retained rows: six digits keep new
                        // blocks in source order, including equal-time entries.
                        key:
                            generation +
                            ":" +
                            sourceIndex +
                            ":" +
                            ("000000" + sequence++).slice(-6),
                        rows: batch[channel],
                    });
                });
            };
            pending = Object.create(null);
            pendingBytes = 0;
            tx.oncomplete = next;
            tx.onabort = function () {
                error("EPG_STORAGE_FAILED");
            };
        }
        function step(): void {
            if (failed || closed) return;
            var started = Date.now();
            try {
                if (xz) {
                    do {
                        offset = xz.position();
                        var piece = xz.read();
                        if (piece.length) text(plain(piece, !!xz.done));
                        else if (xz.done) text(plain(piece, true));
                        if (xz.done) {
                            offset = bytes.length;
                            parser.close();
                            if (!sawRoot || depth !== 0)
                                throw new Error("EPG_XML");
                            indexChannels();
                            ended = true;
                            break;
                        }
                    } while (
                        pendingBytes < 256 * 1024 &&
                        Date.now() - started < (parseChannel ? 4 : 12)
                    );
                } else {
                    do {
                        // Even a near-maximum gzip expansion stays below the pending batch budget.
                        var end = Math.min(offset + 1024, bytes.length);
                        var chunk = bytes.subarray(offset, end);
                        offset = end;
                        if (inflate) {
                            if (!inflate.push(chunk, offset === bytes.length))
                                throw new Error("EPG_GZIP");
                        } else text(plain(chunk, offset === bytes.length));
                    } while (
                        offset < bytes.length &&
                        pendingBytes < 256 * 1024 &&
                        // Shorter message-driven slices keep guide/close messages
                        // responsive; legacy timer scheduling retains its budget.
                        Date.now() - started < (parseChannel ? 4 : 12)
                    );
                    if (offset === bytes.length) {
                        if (inflate && (!inflate.ended || inflate.err))
                            throw new Error("EPG_GZIP");
                        parser.close();
                        if (!sawRoot || depth !== 0) throw new Error("EPG_XML");
                        // Channel declarations retain source priority even in an
                        // otherwise valid feed without any programme elements.
                        indexChannels();
                        ended = true;
                    }
                }
            } catch (exception) {
                error(
                    exception instanceof Error &&
                        /^EPG_/.test(exception.message)
                        ? exception.message
                        : "EPG_XML"
                );
                return;
            }
            flush(function () {
                if (failed || closed) return;
                if (ended || Date.now() - lastProgress >= 250) {
                    lastProgress = Date.now();
                    progress("parse", offset, bytes.length);
                }
                if (ended) {
                    bytes = new Uint8Array(0);
                    complete(retained);
                } else yieldParse(step);
            });
        }
        step();
    }
    function guide(id: string, query: number): void {
        if (!database) {
            send({ query: query, rows: null, type: "guide" });
            return;
        }
        // The pointer and programmes share a read transaction: another tab cannot
        // collect this generation between resolving the pointer and reading rows.
        var tx = transaction(["rows", "meta"], false);
        var read = tx.objectStore("meta").get("active");
        var rows: any[] = [];
        var rowBytes = 0;
        var found = false;
        read.onsuccess = function () {
            var snapshot = read.result;
            var mapping =
                snapshot &&
                snapshot.signature === signature &&
                snapshot.mappings[id];
            if (!mapping) return;
            found = true;
            var cursor = tx
                .objectStore("rows")
                .index("channel")
                .openCursor(env.IDBKeyRange.only(mapping.channel));
            cursor.onsuccess = function () {
                var item = cursor.result;
                if (!item) return;
                for (var index = 0; index < item.value.rows.length; index++) {
                    var entry = item.value.rows[index];
                    var now = Math.floor(Date.now() / 1000);
                    if (
                        entry.time_to + mapping.shift <=
                            now - mapping.archiveHours * 3600 ||
                        entry.time + mapping.shift >= now + 48 * 3600
                    )
                        continue;
                    rowBytes +=
                        80 + 2 * (entry.name.length + entry.descr.length);
                    if (
                        rowBytes > CHANNEL_BYTES ||
                        rows.length >= CHANNEL_RECORDS
                    ) {
                        tx.abort();
                        return;
                    }
                    rows.push({
                        descr: entry.descr,
                        icon: entry.icon,
                        name: entry.name,
                        time: entry.time + mapping.shift,
                        time_to: entry.time_to + mapping.shift,
                    });
                }
                item.continue();
            };
        };
        tx.oncomplete = function () {
            rows.sort(function (left: any, right: any) {
                return left.time - right.time || left.time_to - right.time_to;
            });
            send({ query: query, rows: found ? rows : null, type: "guide" });
        };
        tx.onabort = function () {
            send({ query: query, rows: null, type: "guide" });
        };
    }
    env.onmessage = function (event: any) {
        var message = event.data || {};
        if (closed && message.type !== "close") return;
        if (message.type === "load") load(message);
        else if (message.type === "guide")
            guide(String(message.id), message.query);
        else if (message.type === "close") close();
    };
}

/** Streaming XZ/LZMA2 pull decoder. Input is bounded by WIRE_LIMIT; output stays bounded. */
function createHostedXzDecoder(input: Uint8Array): any {
    var XZ_MAGIC = [253, 55, 122, 88, 90, 0];
    var CHUNK_TARGET = 16384;
    var OUT_CAPACITY = CHUNK_TARGET + 300;
    var MAX_BLOCK_HEADER = 1024;
    var MAX_BLOCKS = 100000;
    var MAX_HISTORY = 128 * 1024 * 1024;
    var pos = 0;
    var state = "streamHeader";
    var done = false;
    var out = new Uint8Array(OUT_CAPACITY);
    var outLen = 0;
    var checkDone = 0;
    var checkType = 0;
    var checkSize = 0;
    var streamFlags0 = 0;
    var streamFlags1 = 0;
    var blockRecords: number[][] = [];
    var indexStart = 0;
    var indexSize = 0;

    function fail(): never {
        throw new Error("EPG_XZ");
    }
    function ensure(offset: number, length: number, limit: number): void {
        if (offset + length > limit) fail();
    }
    function readLE32(offset: number): number {
        ensure(offset, 4, input.length);
        return (
            input[offset] +
            input[offset + 1] * 256 +
            input[offset + 2] * 65536 +
            input[offset + 3] * 16777216
        );
    }
    var crc32Table: any = null;
    function getCrc32Table(): any {
        if (crc32Table) return crc32Table;
        var table = new Uint32Array(256);
        for (var i = 0; i < 256; i++) {
            var value = i;
            for (var bit = 0; bit < 8; bit++)
                value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
            table[i] = value >>> 0;
        }
        crc32Table = table;
        return table;
    }
    function crc32Update(
        raw: number,
        bytes: Uint8Array,
        start: number,
        end: number
    ): number {
        var table = getCrc32Table();
        for (var i = start; i < end; i++)
            raw = (table[(raw ^ bytes[i]) & 255] ^ (raw >>> 8)) >>> 0;
        return raw >>> 0;
    }
    function crc32Bytes(
        bytes: Uint8Array,
        start: number,
        length: number
    ): number {
        return (
            (crc32Update(0xffffffff, bytes, start, start + length) ^
                0xffffffff) >>>
            0
        );
    }
    var crc64Low: any = null;
    var crc64High: any = null;
    function getCrc64Tables(): void {
        if (crc64Low) return;
        var low = new Uint32Array(256);
        var high = new Uint32Array(256);
        for (var i = 0; i < 256; i++) {
            var l = i;
            var h = 0;
            for (var bit = 0; bit < 8; bit++) {
                var odd = l & 1;
                var nl = ((l >>> 1) | ((h & 1) << 31)) >>> 0;
                var nh = (h >>> 1) >>> 0;
                if (odd) {
                    nl = (nl ^ 0xd7870f42) >>> 0;
                    nh = (nh ^ 0xc96c5795) >>> 0;
                }
                l = nl;
                h = nh;
            }
            low[i] = l;
            high[i] = h;
        }
        crc64Low = low;
        crc64High = high;
    }
    function createSha256(): any {
        var H = [
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f,
            0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
        ];
        var K = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b,
            0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
            0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7,
            0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
            0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152,
            0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
            0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
            0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
            0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
            0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
            0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
            0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];
        var block = new Uint8Array(64);
        var blockLen = 0;
        var total = 0;
        var w = new Uint32Array(64);
        function rotr(value: number, bits: number): number {
            return ((value >>> bits) | (value << (32 - bits))) >>> 0;
        }
        function process(bytes: Uint8Array, offset: number): void {
            var i: number;
            for (i = 0; i < 16; i++)
                w[i] =
                    ((bytes[offset + i * 4] << 24) |
                        (bytes[offset + i * 4 + 1] << 16) |
                        (bytes[offset + i * 4 + 2] << 8) |
                        bytes[offset + i * 4 + 3]) >>>
                    0;
            for (i = 16; i < 64; i++) {
                var x = w[i - 15];
                var y = w[i - 2];
                var s0 = (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0;
                var s1 = (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)) >>> 0;
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
            }
            var a = H[0],
                b = H[1],
                c = H[2],
                d = H[3];
            var e = H[4],
                f = H[5],
                g = H[6],
                h = H[7];
            for (i = 0; i < 64; i++) {
                var S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
                var ch = ((e & f) ^ (~e & g)) >>> 0;
                var temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
                var S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
                var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
                var temp2 = (S0 + maj) >>> 0;
                h = g;
                g = f;
                f = e;
                e = (d + temp1) >>> 0;
                d = c;
                c = b;
                b = a;
                a = (temp1 + temp2) >>> 0;
            }
            H[0] = (H[0] + a) >>> 0;
            H[1] = (H[1] + b) >>> 0;
            H[2] = (H[2] + c) >>> 0;
            H[3] = (H[3] + d) >>> 0;
            H[4] = (H[4] + e) >>> 0;
            H[5] = (H[5] + f) >>> 0;
            H[6] = (H[6] + g) >>> 0;
            H[7] = (H[7] + h) >>> 0;
        }
        return {
            finish: function (): Uint8Array {
                var bitHi = Math.floor(total / 536870912);
                var bitLo = (total * 8) >>> 0;
                if (blockLen >= 56) {
                    block[blockLen++] = 0x80;
                    while (blockLen < 64) block[blockLen++] = 0;
                    process(block, 0);
                    blockLen = 0;
                } else {
                    block[blockLen++] = 0x80;
                }
                while (blockLen < 56) block[blockLen++] = 0;
                block[56] = (bitHi >>> 24) & 255;
                block[57] = (bitHi >>> 16) & 255;
                block[58] = (bitHi >>> 8) & 255;
                block[59] = bitHi & 255;
                block[60] = (bitLo >>> 24) & 255;
                block[61] = (bitLo >>> 16) & 255;
                block[62] = (bitLo >>> 8) & 255;
                block[63] = bitLo & 255;
                process(block, 0);
                var result = new Uint8Array(32);
                for (var i = 0; i < 8; i++) {
                    result[i * 4] = (H[i] >>> 24) & 255;
                    result[i * 4 + 1] = (H[i] >>> 16) & 255;
                    result[i * 4 + 2] = (H[i] >>> 8) & 255;
                    result[i * 4 + 3] = H[i] & 255;
                }
                return result;
            },
            update: function (
                bytes: Uint8Array,
                start: number,
                end: number
            ): void {
                for (var i = start; i < end; i++) {
                    block[blockLen++] = bytes[i];
                    total++;
                    if (blockLen === 64) {
                        process(block, 0);
                        blockLen = 0;
                    }
                }
            },
        };
    }
    var checkCrc32 = 0xffffffff;
    var checkCrc64Hi = 0xffffffff;
    var checkCrc64Lo = 0xffffffff;
    var checkSha: any = null;
    function checkSizeFor(type: number): number {
        if (type === 0) return 0;
        if (type === 1) return 4;
        if (type === 4) return 8;
        if (type === 10) return 32;
        fail();
    }
    function checkInit(): void {
        checkSize = checkSizeFor(checkType);
        checkCrc32 = 0xffffffff;
        checkCrc64Hi = 0xffffffff;
        checkCrc64Lo = 0xffffffff;
        checkSha = checkType === 10 ? createSha256() : null;
    }
    function checkUpdate(bytes: Uint8Array, start: number, end: number): void {
        if (start >= end) return;
        var i: number;
        if (checkType === 1) {
            checkCrc32 = crc32Update(checkCrc32, bytes, start, end);
        } else if (checkType === 4) {
            getCrc64Tables();
            var low = crc64Low,
                high = crc64High;
            var lo = checkCrc64Lo,
                hi = checkCrc64Hi;
            for (i = start; i < end; i++) {
                var index = (lo ^ bytes[i]) & 255;
                var nl = (low[index] ^ ((lo >>> 8) | (hi << 24))) >>> 0;
                var nh = (high[index] ^ (hi >>> 8)) >>> 0;
                lo = nl;
                hi = nh;
            }
            checkCrc64Lo = lo;
            checkCrc64Hi = hi;
        } else if (checkType === 10) {
            checkSha.update(bytes, start, end);
        }
    }
    function updatePendingCheck(): void {
        if (checkDone < outLen) {
            checkUpdate(out, checkDone, outLen);
            checkDone = outLen;
        }
    }
    function verifyCheck(): void {
        ensure(pos, checkSize, input.length);
        if (checkType === 1) {
            if (readLE32(pos) !== ~checkCrc32 >>> 0) fail();
        } else if (checkType === 4) {
            var finalLo = ~checkCrc64Lo >>> 0;
            var finalHi = ~checkCrc64Hi >>> 0;
            if (readLE32(pos) !== finalLo || readLE32(pos + 4) !== finalHi)
                fail();
        } else if (checkType === 10) {
            var digest = checkSha.finish();
            for (var i = 0; i < 32; i++)
                if (input[pos + i] !== digest[i]) fail();
        }
        pos += checkSize;
    }
    function readVli(cursor: any, limit: number): number {
        var value = 0;
        var shift = 0;
        var count = 0;
        while (true) {
            if (cursor.p >= limit) fail();
            var byte = input[cursor.p++];
            count++;
            value += (byte & 0x7f) * Math.pow(2, shift);
            if (value > 9007199254740991) fail();
            if ((byte & 0x80) === 0) {
                if (byte === 0 && count > 1) fail();
                return value;
            }
            shift += 7;
            if (count >= 9) fail();
        }
    }

    var dictSize = 0;
    var dictCapLimit = 0;
    var hist: any = null;
    var histCap = 0;
    var histPos = 0;
    var histLen = 0;
    var dictTotal = 0;
    function resetHistory(): void {
        hist = null;
        histCap = 0;
        histPos = 0;
        histLen = 0;
        dictTotal = 0;
    }
    function growHistory(): void {
        var next = histCap * 2;
        if (next > dictCapLimit) next = dictCapLimit;
        var grown = new Uint8Array(next);
        for (var i = 0; i < histLen; i++)
            grown[i] = hist[(histPos + i) % histCap];
        hist = grown;
        histCap = next;
        histPos = histLen;
    }
    function ensureHistory(): void {
        if (histCap === 0) {
            histCap = dictCapLimit < 4096 ? dictCapLimit : 4096;
            hist = new Uint8Array(histCap);
            histPos = 0;
            histLen = 0;
        }
        if (histLen === histCap && histCap < dictCapLimit) growHistory();
    }
    function readHistory(distance: number): number {
        if (distance >= histLen || distance >= histCap) fail();
        var index = histPos - 1 - distance;
        if (index < 0) index += histCap;
        return hist[index];
    }
    function writeByte(byte: number): void {
        ensureHistory();
        hist[histPos++] = byte;
        if (histPos === histCap) histPos = 0;
        if (histLen < histCap) histLen++;
        dictTotal++;
        out[outLen++] = byte;
        blockOutTotal++;
    }
    var blockOutTotal = 0;

    var isMatch = new Uint16Array(12 * 16);
    var isRep = new Uint16Array(12);
    var isRep0 = new Uint16Array(12);
    var isRep1 = new Uint16Array(12);
    var isRep2 = new Uint16Array(12);
    var isRep0Long = new Uint16Array(12 * 16);
    var distSlot = new Uint16Array(4 * 64);
    var posSpecial = new Uint16Array(114);
    var posAlign = new Uint16Array(16);
    var literal = new Uint16Array(0x300 * 16);
    var matchChoice = new Uint16Array(1);
    var matchChoice2 = new Uint16Array(1);
    var matchLow = new Uint16Array(16 * 8);
    var matchMid = new Uint16Array(16 * 8);
    var matchHigh = new Uint16Array(256);
    var repChoice = new Uint16Array(1);
    var repChoice2 = new Uint16Array(1);
    var repLow = new Uint16Array(16 * 8);
    var repMid = new Uint16Array(16 * 8);
    var repHigh = new Uint16Array(256);
    var lc = 3,
        lp = 0,
        pb = 2;
    var posMask = 3,
        lpMask = 0;
    var propsReady = false;
    var range = 0xffffffff;
    var code = 0;
    var lzmaChunkEnd = 0;
    var lzmaOutRemaining = 0;
    var lzmaState = 0;
    var rep0 = 0,
        rep1 = 0,
        rep2 = 0,
        rep3 = 0;
    var copyRemaining = 0;
    var copyDistance = 0;
    var copyInputPos = 0;
    var copyingInput = false;
    var equalityState = [0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 4, 5];

    function resetBits(array: any, count: number): void {
        for (var i = 0; i < count; i++) array[i] = 1024;
    }
    function resetLzmaState(): void {
        if (!propsReady) fail();
        resetBits(isMatch, 12 * 16);
        resetBits(isRep, 12);
        resetBits(isRep0, 12);
        resetBits(isRep1, 12);
        resetBits(isRep2, 12);
        resetBits(isRep0Long, 12 * 16);
        resetBits(distSlot, 4 * 64);
        resetBits(posSpecial, 114);
        resetBits(posAlign, 16);
        resetBits(literal, 0x300 * (1 << (lc + lp)));
        resetBits(matchChoice, 1);
        resetBits(matchChoice2, 1);
        resetBits(matchLow, 16 * 8);
        resetBits(matchMid, 16 * 8);
        resetBits(matchHigh, 256);
        resetBits(repChoice, 1);
        resetBits(repChoice2, 1);
        resetBits(repLow, 16 * 8);
        resetBits(repMid, 16 * 8);
        resetBits(repHigh, 256);
        lzmaState = 0;
        rep0 = rep1 = rep2 = rep3 = 0;
        range = 0xffffffff;
        code = 0;
    }
    function parseProps(byte: number): void {
        if (byte > 224) fail();
        pb = Math.floor(byte / 45);
        var rest = byte - pb * 45;
        lp = Math.floor(rest / 9);
        lc = rest - lp * 9;
        if (lc + lp > 4) fail();
        posMask = (1 << pb) - 1;
        lpMask = (1 << lp) - 1;
        propsReady = true;
    }
    function rcNormalize(): void {
        if (range < 16777216) {
            if (pos >= lzmaChunkEnd) fail();
            range = range * 256;
            code = ((code << 8) | input[pos++]) >>> 0;
        }
    }
    function rcBit(probs: any, index: number): number {
        rcNormalize();
        var prob = probs[index];
        var bound = (range >>> 11) * prob;
        if (code < bound) {
            range = bound;
            probs[index] = prob + ((2048 - prob) >>> 5);
            return 0;
        }
        range = range - bound;
        code = code - bound;
        probs[index] = prob - (prob >>> 5);
        return 1;
    }
    function rcDirectBit(): number {
        rcNormalize();
        range = range >>> 1;
        if (code >= range) {
            code = code - range;
            return 1;
        }
        return 0;
    }
    function bitTree(probs: any, offset: number, bits: number): number {
        var symbol = 1;
        for (var i = 0; i < bits; i++)
            symbol = (symbol << 1) | rcBit(probs, offset + symbol);
        return symbol - (1 << bits);
    }
    function decodeLen(
        choice: any,
        choice2: any,
        low: any,
        mid: any,
        high: any,
        posState: number
    ): number {
        if (rcBit(choice, 0) === 0) return 2 + bitTree(low, posState * 8, 3);
        if (rcBit(choice2, 0) === 0) return 10 + bitTree(mid, posState * 8, 3);
        return 18 + bitTree(high, 0, 8);
    }
    function reverseBitTree(probs: any, offset: number, bits: number): number {
        var symbol = 1;
        var value = 0;
        for (var i = 0; i < bits; i++) {
            var bit = rcBit(probs, offset + symbol);
            symbol = (symbol << 1) | bit;
            if (bit) value += Math.pow(2, i);
        }
        return value;
    }
    function decodeDistance(slot: number): number {
        if (slot < 4) return slot;
        var limit = (slot >> 1) - 1;
        var base = 2 + (slot & 1);
        if (slot < 14) {
            var shifted = base * Math.pow(2, limit);
            return (
                shifted + reverseBitTree(posSpecial, shifted - slot - 1, limit)
            );
        }
        var direct = limit - 4;
        var distance = base;
        for (var i = 0; i < direct; i++)
            distance = distance * 2 + rcDirectBit();
        distance = distance * 16;
        return distance + reverseBitTree(posAlign, 0, 4);
    }
    function emitLiteral(): void {
        var prev = dictTotal > 0 ? readHistory(0) : 0;
        var base = (((dictTotal & lpMask) << lc) + (prev >>> (8 - lc))) * 0x300;
        var symbol = 1;
        if (lzmaState < 7) {
            while (symbol < 256)
                symbol = (symbol << 1) | rcBit(literal, base + symbol);
        } else {
            var matchByte = readHistory(rep0) << 1;
            var offset = 0x100;
            while (symbol < 256) {
                var matchBit = matchByte & offset;
                var index = base + offset + matchBit + symbol;
                var bit = rcBit(literal, index);
                offset = bit ? offset & matchBit : offset & ~matchBit;
                matchByte = matchByte << 1;
                symbol = (symbol << 1) | bit;
            }
        }
        var byte = symbol - 256;
        lzmaState = equalityState[lzmaState];
        writeByte(byte);
        lzmaOutRemaining--;
    }
    function finishLzmaChunk(): void {
        if (code !== 0 || pos !== lzmaChunkEnd) fail();
        lzmaOutRemaining = 0;
        state = "lzma2Control";
    }
    function decodeLzmaSymbol(): void {
        var posState = dictTotal & posMask;
        if (rcBit(isMatch, lzmaState * 16 + posState) === 0) {
            emitLiteral();
            return;
        }
        if (rcBit(isRep, lzmaState) === 0) {
            lzmaState = lzmaState < 7 ? 7 : 10;
            rep3 = rep2;
            rep2 = rep1;
            rep1 = rep0;
            var len = decodeLen(
                matchChoice,
                matchChoice2,
                matchLow,
                matchMid,
                matchHigh,
                posState
            );
            var lenState = len < 6 ? len - 2 : 3;
            var slot = bitTree(distSlot, lenState * 64, 6);
            rep0 = decodeDistance(slot);
            if (rep0 >= histLen || rep0 >= histCap) fail();
            if (len > lzmaOutRemaining) fail();
            lzmaOutRemaining -= len;
            copyRemaining = len;
            copyDistance = rep0;
            copyingInput = false;
            return;
        }
        if (histLen === 0) fail();
        if (rcBit(isRep0, lzmaState) === 0) {
            if (rcBit(isRep0Long, lzmaState * 16 + posState) === 0) {
                lzmaState = lzmaState < 7 ? 9 : 11;
                if (lzmaOutRemaining <= 0) fail();
                writeByte(readHistory(rep0));
                lzmaOutRemaining--;
                return;
            }
        } else if (rcBit(isRep1, lzmaState) === 0) {
            var swap1 = rep1;
            rep1 = rep0;
            rep0 = swap1;
        } else if (rcBit(isRep2, lzmaState) === 0) {
            var swap2 = rep2;
            rep2 = rep1;
            rep1 = rep0;
            rep0 = swap2;
        } else {
            var swap3 = rep3;
            rep3 = rep2;
            rep2 = rep1;
            rep1 = rep0;
            rep0 = swap3;
        }
        lzmaState = lzmaState < 7 ? 8 : 11;
        var repLen = decodeLen(
            repChoice,
            repChoice2,
            repLow,
            repMid,
            repHigh,
            posState
        );
        if (rep0 >= histLen || rep0 >= histCap) fail();
        if (repLen > lzmaOutRemaining) fail();
        lzmaOutRemaining -= repLen;
        copyRemaining = repLen;
        copyDistance = rep0;
        copyingInput = false;
    }
    function decodeLzmaChunk(): void {
        while (true) {
            if (copyRemaining > 0) {
                while (copyRemaining > 0 && outLen < out.length) {
                    writeByte(readHistory(copyDistance));
                    copyRemaining--;
                }
                if (copyRemaining > 0) return;
                rcNormalize();
                if (lzmaOutRemaining === 0) finishLzmaChunk();
                if (state !== "lzmaDecode") return;
                continue;
            }
            if (lzmaOutRemaining === 0) {
                rcNormalize();
                finishLzmaChunk();
                return;
            }
            if (outLen >= CHUNK_TARGET) return;
            decodeLzmaSymbol();
            if (copyRemaining > 0) continue;
            if (lzmaOutRemaining === 0) {
                rcNormalize();
                finishLzmaChunk();
                return;
            }
        }
    }
    function copyUncompressedStep(): void {
        var take = Math.min(copyRemaining, CHUNK_TARGET - outLen);
        for (var i = 0; i < take; i++) writeByte(input[copyInputPos++]);
        copyRemaining -= take;
        if (copyRemaining === 0) state = "lzma2Control";
    }

    var lzma2NeedProps = true;
    var lzma2NeedDictReset = true;
    var blockHeaderSize = 0;
    var blockCompressedKnown = false;
    var blockExpectedCompressed = 0;
    var blockDataStart = 0;
    var blockUncompKnown = false;
    var blockExpectedUncomp = 0;
    function blockLimit(): number {
        return blockCompressedKnown
            ? blockDataStart + blockExpectedCompressed
            : input.length;
    }
    function parseLzma2Control(): void {
        var limit = blockLimit();
        if (pos >= limit) fail();
        var control = input[pos++];
        if (control === 0) {
            if (
                blockCompressedKnown &&
                pos !== blockDataStart + blockExpectedCompressed
            )
                fail();
            state = "blockTrailer";
            return;
        }
        if (control >= 0xe0 || control === 1) {
            lzma2NeedProps = true;
            lzma2NeedDictReset = true;
        } else if (lzma2NeedDictReset) {
            fail();
        }
        if (control >= 0x80) {
            if (control < 0xc0 && lzma2NeedProps) fail();
            if (lzma2NeedDictReset) {
                lzma2NeedDictReset = false;
                resetHistory();
            }
            ensure(pos, 2, limit);
            var uncomp =
                (control & 0x1f) * 65536 +
                input[pos] * 256 +
                input[pos + 1] +
                1;
            pos += 2;
            ensure(pos, 2, limit);
            var compressed = input[pos] * 256 + input[pos + 1] + 1;
            pos += 2;
            if (control >= 0xc0) {
                if (pos >= limit) fail();
                parseProps(input[pos++]);
                lzma2NeedProps = false;
                resetLzmaState();
            } else if (control >= 0xa0) {
                resetLzmaState();
            }
            var chunkEnd = pos + compressed;
            if (chunkEnd > limit || compressed < 5) fail();
            lzmaChunkEnd = chunkEnd;
            if (input[pos++] !== 0) fail();
            code =
                input[pos] * 16777216 +
                input[pos + 1] * 65536 +
                input[pos + 2] * 256 +
                input[pos + 3];
            pos += 4;
            range = 0xffffffff;
            lzmaOutRemaining = uncomp;
            copyRemaining = 0;
            state = "lzmaDecode";
            return;
        }
        if (control !== 1 && control !== 2) fail();
        if (lzma2NeedDictReset) {
            lzma2NeedDictReset = false;
            resetHistory();
        }
        ensure(pos, 2, limit);
        var size = input[pos] * 256 + input[pos + 1] + 1;
        pos += 2;
        if (pos + size > limit) fail();
        copyInputPos = pos;
        pos += size;
        copyRemaining = size;
        copyingInput = true;
        state = "copyChunk";
    }
    function finishBlock(): void {
        var actualCompressed = pos - blockDataStart;
        if (
            blockCompressedKnown &&
            actualCompressed !== blockExpectedCompressed
        )
            fail();
        var padding = (4 - (actualCompressed % 4)) % 4;
        ensure(pos, padding, input.length);
        for (var i = 0; i < padding; i++) if (input[pos++] !== 0) fail();
        updatePendingCheck();
        verifyCheck();
        if (blockUncompKnown && blockOutTotal !== blockExpectedUncomp) fail();
        if (blockRecords.length >= MAX_BLOCKS) fail();
        blockRecords.push([
            blockHeaderSize + actualCompressed + checkSize,
            blockOutTotal,
        ]);
        state = "blockOrIndex";
    }
    function parseStreamHeader(): void {
        ensure(pos, 12, input.length);
        for (var i = 0; i < 6; i++) if (input[pos + i] !== XZ_MAGIC[i]) fail();
        streamFlags0 = input[pos + 6];
        streamFlags1 = input[pos + 7];
        if (streamFlags0 !== 0 || (streamFlags1 & 0xf0) !== 0) fail();
        checkType = streamFlags1 & 15;
        checkSizeFor(checkType);
        if (crc32Bytes(input, pos + 6, 2) !== readLE32(pos + 8)) fail();
        pos += 12;
        blockRecords = [];
        state = "blockOrIndex";
    }
    function parseBlockOrIndex(): void {
        if (pos >= input.length) fail();
        if (input[pos] === 0) {
            indexStart = pos;
            pos++;
            state = "index";
            return;
        }
        var headerStart = pos;
        var headerSize = (input[pos] + 1) * 4;
        if (headerSize < 8 || headerSize > MAX_BLOCK_HEADER) fail();
        ensure(headerStart, headerSize, input.length);
        if (
            crc32Bytes(input, headerStart, headerSize - 4) !==
            readLE32(headerStart + headerSize - 4)
        )
            fail();
        var flags = input[headerStart + 1];
        if ((flags & 0x3c) !== 0 || (flags & 3) !== 0) fail();
        var headerEnd = headerStart + headerSize - 4;
        var cursor = { p: headerStart + 2 };
        var compKnown = (flags & 0x40) !== 0;
        var expectedComp = 0;
        if (compKnown) {
            expectedComp = readVli(cursor, headerEnd);
            if (expectedComp === 0) fail();
        }
        var uncompKnown = (flags & 0x80) !== 0;
        var expectedUncomp = 0;
        if (uncompKnown) expectedUncomp = readVli(cursor, headerEnd);
        var filterId = readVli(cursor, headerEnd);
        if (filterId !== 0x21) fail();
        var propsLength = readVli(cursor, headerEnd);
        if (propsLength !== 1) fail();
        ensure(cursor.p, 1, headerEnd);
        var dictProp = input[cursor.p++];
        for (; cursor.p < headerEnd; cursor.p++)
            if (input[cursor.p] !== 0) fail();
        if (dictProp > 40) fail();
        var declaredDict =
            dictProp === 40
                ? 4294967295
                : (2 | (dictProp & 1)) *
                  Math.pow(2, Math.floor(dictProp / 2) + 11);
        var dataStart = headerStart + headerSize;
        if (compKnown && expectedComp > input.length - dataStart) fail();
        pos = dataStart;
        blockHeaderSize = headerSize;
        blockCompressedKnown = compKnown;
        blockExpectedCompressed = expectedComp;
        blockDataStart = dataStart;
        blockUncompKnown = uncompKnown;
        blockExpectedUncomp = expectedUncomp;
        dictSize = declaredDict;
        dictCapLimit = Math.min(dictSize, MAX_HISTORY);
        if (dictCapLimit < 1) fail();
        lzma2NeedProps = true;
        lzma2NeedDictReset = true;
        propsReady = false;
        resetHistory();
        blockOutTotal = 0;
        checkInit();
        checkDone = 0;
        state = "lzma2Control";
    }
    function parseIndex(): void {
        var cursor = { p: pos };
        var count = readVli(cursor, input.length);
        pos = cursor.p;
        if (count !== blockRecords.length) fail();
        for (var i = 0; i < count; i++) {
            cursor.p = pos;
            var unpadded = readVli(cursor, input.length);
            pos = cursor.p;
            cursor.p = pos;
            var uncompressed = readVli(cursor, input.length);
            pos = cursor.p;
            if (unpadded < 5) fail();
            if (
                unpadded !== blockRecords[i][0] ||
                uncompressed !== blockRecords[i][1]
            )
                fail();
        }
        while ((pos - indexStart) % 4 !== 0) {
            if (pos >= input.length || input[pos++] !== 0) fail();
        }
        ensure(pos, 4, input.length);
        if (crc32Bytes(input, indexStart, pos - indexStart) !== readLE32(pos))
            fail();
        pos += 4;
        indexSize = pos - indexStart;
        state = "footer";
    }
    function parseFooter(): void {
        ensure(pos, 12, input.length);
        if (crc32Bytes(input, pos + 4, 6) !== readLE32(pos)) fail();
        var backward = (readLE32(pos + 4) + 1) * 4;
        if (backward !== indexSize) fail();
        if (
            input[pos + 8] !== streamFlags0 ||
            input[pos + 9] !== streamFlags1 ||
            input[pos + 10] !== 0x59 ||
            input[pos + 11] !== 0x5a
        )
            fail();
        pos += 12;
        state = "padding";
    }
    function parsePadding(): void {
        var count = 0;
        while (pos < input.length && input[pos] === 0) {
            pos++;
            count++;
        }
        if (count % 4 !== 0) fail();
        if (pos === input.length) done = true;
        else state = "streamHeader";
    }
    function pump(): void {
        while (!done) {
            if (outLen >= CHUNK_TARGET) return;
            if (state === "streamHeader") parseStreamHeader();
            else if (state === "blockOrIndex") parseBlockOrIndex();
            else if (state === "lzma2Control") parseLzma2Control();
            else if (state === "copyChunk") copyUncompressedStep();
            else if (state === "lzmaDecode") decodeLzmaChunk();
            else if (state === "blockTrailer") {
                finishBlock();
                if (outLen > 0) return;
            } else if (state === "index") parseIndex();
            else if (state === "footer") parseFooter();
            else if (state === "padding") parsePadding();
            else fail();
        }
    }
    var api: any = { done: false };
    function read(): Uint8Array {
        if (done) return new Uint8Array(0);
        try {
            pump();
        } catch (exception) {
            done = true;
            api.done = true;
            throw exception;
        }
        if (done) api.done = true;
        if (outLen > 0) {
            updatePendingCheck();
            var result = out.subarray(0, outLen);
            outLen = 0;
            checkDone = 0;
            return result;
        }
        outLen = 0;
        checkDone = 0;
        return new Uint8Array(0);
    }
    api.read = read;
    api.position = function (): number {
        return pos;
    };
    return api;
}
