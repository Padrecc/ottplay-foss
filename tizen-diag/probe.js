// Local diagnostic probe for Samsung Tizen remote keys. Never ship this file.
// Goal: find out whether the Smart Remote "123" button and the volume rocker
// centre (MUTE) reach a web app, and how short/long presses look.
(function () {
    "use strict";

    var STORE_KEY = "diagLog";
    var MAX_LINES = 300;
    var VISIBLE_LINES = 36;

    var logEl = document.getElementById("log");
    var menuEl = document.getElementById("menu");
    var headEl = document.getElementById("head");

    var lines = [];
    var supported = [];
    var registered = {};
    var chooser = 0;
    var selected = 0;
    var downState = {};
    var backAt = 0;

    function now() {
        return Math.round(
            window.performance && performance.now
                ? performance.now()
                : new Date().getTime()
        );
    }

    function save() {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(lines.slice(-MAX_LINES)));
        } catch (e) {
            // Storage is best effort.
        }
    }

    function render() {
        var html = "";
        var start = Math.max(0, lines.length - VISIBLE_LINES);
        for (var i = lines.length - 1; i >= start; i--) {
            var line = lines[i];
            html +=
                '<div class="' +
                line.c +
                '">' +
                String(line.t)
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;") +
                "</div>";
        }
        logEl.innerHTML = html;
    }

    function log(text, cls) {
        lines.push({ t: now() + "  " + text, c: cls || "ev" });
        if (lines.length > MAX_LINES) lines.shift();
        save();
        render();
    }

    function tvInput() {
        try {
            return window.tizen && tizen.tvinputdevice;
        } catch (e) {
            return null;
        }
    }

    function audio() {
        try {
            if (window.tizen && tizen.tvaudiocontrol) return tizen.tvaudiocontrol;
        } catch (e) {
            // Fall through to webapis.
        }
        try {
            if (window.webapis && webapis.audiocontrol) return webapis.audiocontrol;
        } catch (e2) {
            // No audio API.
        }
        return null;
    }

    function chunkLog(items) {
        var row = [];
        for (var i = 0; i < items.length; i++) {
            row.push(items[i]);
            if (row.length === 5 || i === items.length - 1) {
                log(row.join("  "));
                row = [];
            }
        }
    }

    function listSupported() {
        var input = tvInput();
        if (!input) return log("tizen.tvinputdevice is unavailable", "err");
        try {
            var keys = input.getSupportedKeys();
            supported = [];
            for (var i = 0; i < keys.length; i++)
                supported.push({ name: keys[i].name, code: keys[i].code });
            if (chooser >= supported.length) chooser = 0;
            log("getSupportedKeys: " + supported.length + " keys");
            chunkLog(
                supported.map(function (k) {
                    return k.name + ":" + k.code;
                })
            );
        } catch (e) {
            log("getSupportedKeys failed: " + e, "err");
        }
        renderMenu();
    }

    function registerAll(on) {
        var input = tvInput();
        if (!input) return log("tizen.tvinputdevice is unavailable", "err");
        if (!supported.length) listSupported();
        var ok = 0;
        var failed = [];
        for (var i = 0; i < supported.length; i++) {
            try {
                if (on) input.registerKey(supported[i].name);
                else input.unregisterKey(supported[i].name);
                registered[supported[i].name] = !!on;
                ok++;
            } catch (e) {
                failed.push(supported[i].name);
            }
        }
        log((on ? "registered " : "unregistered ") + ok + " keys");
        if (failed.length) log("failed: " + failed.join(", "), "err");
        renderMenu();
    }

    function toggleChosen() {
        var input = tvInput();
        if (!input) return log("tizen.tvinputdevice is unavailable", "err");
        if (!supported.length) return log("List supported keys first", "err");
        var key = supported[chooser];
        var on = !registered[key.name];
        try {
            if (on) input.registerKey(key.name);
            else input.unregisterKey(key.name);
            registered[key.name] = on;
            log((on ? "registered " : "unregistered ") + key.name + ":" + key.code);
        } catch (e) {
            log("toggle " + key.name + " failed: " + e, "err");
        }
        renderMenu();
    }

    function probeNames() {
        var input = tvInput();
        if (!input) return log("tizen.tvinputdevice is unavailable", "err");
        var names = [
            "123", "Keypad", "NumberPad", "Number", "VirtualKeypad", "ColorKeys",
            "ColorF0Red", "ColorF1Green", "ColorF2Yellow", "ColorF3Blue",
            "Tools", "Menu", "Source", "Home", "Smart", "Settings", "Setup",
            "Guide", "Info", "Exit", "Bixby", "Voice", "Microphone", "Search",
            "VolumeMute", "VolumeUp", "VolumeDown", "MTS", "AD", "Caption",
            "Subtitle", "PictureSize", "ChannelList", "PreviousChannel",
            "Netflix", "PrimeVideo", "TvPlus", "Video",
        ];
        var found = [];
        var missing = [];
        for (var i = 0; i < names.length; i++) {
            try {
                var key = input.getKey(names[i]);
                if (key) found.push(names[i] + ":" + key.code);
                else missing.push(names[i]);
            } catch (e) {
                missing.push(names[i] + "(err)");
            }
        }
        log("getKey found: " + (found.join("  ") || "-"));
        log("getKey missing: " + missing.join(" "));
    }

    function toggleMute() {
        var api = audio();
        if (!api) return log("No tvaudiocontrol / audiocontrol API", "err");
        try {
            var read = function () {
                if (typeof api.isMute === "function") return api.isMute();
                if (typeof api.getMute === "function") return api.getMute();
                return "n/a";
            };
            var before = read();
            api.setMute(!before);
            log("mute " + before + " -> " + read() + " (does the TV show its volume OSD?)");
        } catch (e) {
            log("toggle mute failed: " + e, "err");
        }
    }

    function environment() {
        log("UA: " + navigator.userAgent);
        log(
            "tizen=" + !!window.tizen +
                " tvinputdevice=" + !!tvInput() +
                " tizen.tvaudiocontrol=" + !!(window.tizen && tizen.tvaudiocontrol) +
                " webapis=" + !!window.webapis +
                " audiocontrol=" + !!(window.webapis && webapis.audiocontrol)
        );
        try {
            if (window.webapis && webapis.productinfo)
                log(
                    "model=" + webapis.productinfo.getModel() +
                        " firmware=" + webapis.productinfo.getFirmware()
                );
        } catch (e) {
            log("productinfo failed: " + e, "err");
        }
    }

    function clearLog() {
        lines = [];
        save();
        render();
    }

    var items = [
        { label: "List supported keys", run: listSupported },
        { label: "Probe candidate names (getKey)", run: probeNames },
        { label: "Register ALL supported keys", run: function () { registerAll(true); } },
        { label: "Unregister ALL supported keys", run: function () { registerAll(false); } },
        { label: "Key chooser", chooser: true, run: toggleChosen },
        { label: "Toggle TV mute (audiocontrol)", run: toggleMute },
        { label: "Environment info", run: environment },
        { label: "Clear log", run: clearLog },
    ];

    function renderMenu() {
        var html = "";
        for (var i = 0; i < items.length; i++) {
            var label = items[i].label;
            if (items[i].chooser) {
                var key = supported[chooser];
                label = key
                    ? "< " + key.name + ":" + key.code + (registered[key.name] ? " [ON]" : " [off]") + " >  OK=toggle"
                    : "Key chooser (list keys first)";
            }
            html += '<div class="' + (i === selected ? "sel" : "") + '">' + label + "</div>";
        }
        menuEl.innerHTML = html;
    }

    function renderHead() {
        headEl.innerHTML =
            "UP/DOWN select, OK run, LEFT/RIGHT change key. Press 123 / mute / other buttons and watch the log. " +
            "Back x2 = exit.<br>Green=keydown  Yellow=keyup  Blue=window events";
    }

    function menuKey(code) {
        if (code === 38) selected = (selected + items.length - 1) % items.length;
        else if (code === 40) selected = (selected + 1) % items.length;
        else if (code === 37 && items[selected].chooser && supported.length)
            chooser = (chooser + supported.length - 1) % supported.length;
        else if (code === 39 && items[selected].chooser && supported.length)
            chooser = (chooser + 1) % supported.length;
        else if (code === 13) {
            try {
                items[selected].run();
            } catch (e) {
                log("action failed: " + e, "err");
            }
        } else return;
        renderMenu();
    }

    function describe(event) {
        return (
            "key=" + event.key +
            " code=" + event.code +
            " keyCode=" + event.keyCode +
            " rep=" + (event.repeat ? 1 : 0)
        );
    }

    window.addEventListener(
        "keydown",
        function (event) {
            var code = event.keyCode;
            var t = now();
            var state = downState[code];
            if (!state || !event.repeat) {
                downState[code] = { t: t, repeats: 0, firstRepeat: 0 };
                log("DN " + describe(event), "dn");
            } else {
                state.repeats++;
                if (!state.firstRepeat) {
                    state.firstRepeat = t - state.t;
                    log("   first repeat of " + code + " after " + state.firstRepeat + "ms", "dn");
                }
            }
            if (code === 10009) {
                if (t - backAt < 2000) {
                    try {
                        tizen.application.getCurrentApplication().exit();
                    } catch (e) {
                        log("exit failed: " + e, "err");
                    }
                } else log("Back pressed: press again within 2s to exit", "ev");
                backAt = t;
                return;
            }
            if (!event.repeat) menuKey(code);
        },
        true
    );

    window.addEventListener(
        "keyup",
        function (event) {
            var state = downState[event.keyCode];
            var held = state ? now() - state.t : -1;
            log(
                "UP " + describe(event) + " held=" + held + "ms repeats=" + (state ? state.repeats : 0),
                "up"
            );
            delete downState[event.keyCode];
        },
        true
    );

    ["blur", "focus", "pagehide", "pageshow", "tizenhwkey"].forEach(
        function (name) {
            window.addEventListener(name, function (event) {
                log(
                    "EVENT " + name +
                        (event && event.keyName ? " keyName=" + event.keyName : ""),
                    "ev"
                );
            });
        }
    );

    document.addEventListener("visibilitychange", function () {
        log("document visibilitychange hidden=" + document.hidden, "ev");
    });

    try {
        var previous = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
        if (previous.length) lines = previous;
    } catch (e) {
        lines = [];
    }
    log("---- probe started ----", "ev");
    renderHead();
    renderMenu();
    listSupported();
})();
