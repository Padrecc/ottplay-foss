/** Lazy same-origin Home dashboard. Playback, settings and credentials stay with their owners. */
export function installHomeIntegrationRuntime(w: any): any {
    if (w.__ottHomeRuntime) return w.__ottHomeRuntime;
    var current: any = null;
    function blocked(): boolean {
        var kiosk = w.__ottKiosk;
        return !!(
            (kiosk &&
                ((typeof kiosk.enabled === "function" && kiosk.enabled()) ||
                    (typeof kiosk.locked === "function" && kiosk.locked()))) ||
            (w.__ottStandby &&
                typeof w.__ottStandby.blocked === "function" &&
                w.__ottStandby.blocked())
        );
    }
    function packageBase(): string | null {
        if (w.location.protocol !== "file:" || !w.__ottPkgBase) return "";
        try {
            var marker = w.__OTTPLAY_TIZEN_PACKAGE__,
                tizen = w.tizen;
            var href = String(w.location.href).split(/[?#]/)[0];
            var base = href.substring(0, href.lastIndexOf("/"));
            if (
                !marker ||
                marker.schema !== 1 ||
                !tizen ||
                !tizen.application ||
                typeof tizen.application.getCurrentApplication !== "function" ||
                href.indexOf("file:///") !== 0 ||
                base.length <= 7 ||
                base !== w.__ottPkgBase ||
                typeof w.packagedTizenAssetBase !== "function" ||
                base !== w.packagedTizenAssetBase()
            )
                return null;
            return base;
        } catch (_) {
            return null;
        }
    }
    function open(): boolean {
        if (blocked()) return false;
        var base = packageBase();
        if (base === null) return false;
        var homePath =
            (base ? base.substring(7) : "") + "/dist/home/index.html";
        if (current) {
            if (current.active()) {
                current.focus();
                return true;
            }
            current.close();
        }
        var d = w.document;
        var panel = d.getElementById("listAbout");
        if (
            !panel ||
            typeof w.saveListPanelState !== "function" ||
            typeof w.restoreListPanelState !== "function"
        )
            return false;
        var previousHandler = w.aboutKeyHandler;
        var previousFocus = d.activeElement;
        var list = d.getElementById("listIn");
        var previousListDisplay =
            list && typeof list.style.display === "string"
                ? list.style.display
                : "";
        var caption = d.getElementById("listCaption");
        var footer = d.getElementById("listPodval");
        var frame = d.createElement("iframe");
        var closed = false;
        var timer: any = null;
        var observer: any = null;
        var unregister: any = null;
        var api: any;
        var activityChild: any = null;
        function detachActivity(): void {
            if (activityChild) {
                try {
                    activityChild.removeEventListener(
                        "keydown",
                        activity,
                        true
                    );
                } catch (_) {}
                activityChild = null;
            }
        }
        function activity(event: any): void {
            if (
                !owns() ||
                !event ||
                event.currentTarget !== activityChild ||
                d.hidden ||
                blocked()
            )
                return;
            try {
                var activePort = w.__ottClassicScreenPort;
                if (
                    owner &&
                    (!activePort ||
                        !activePort.screens ||
                        typeof activePort.screens.current !== "function" ||
                        activePort.screens.current() !== owner ||
                        typeof owner.foreground !== "function" ||
                        !owner.foreground())
                )
                    return;
                if (
                    activityChild === frame.contentWindow &&
                    activityChild.location.protocol === w.location.protocol &&
                    activityChild.location.host === w.location.host &&
                    activityChild.location.pathname === homePath &&
                    typeof w.setSleepTimeout === "function"
                )
                    w.setSleepTimeout();
            } catch (_) {}
        }
        function owns(): boolean {
            return !closed && current === api && w.aboutKeyHandler === handler;
        }
        function teardown(restore: boolean): void {
            if (closed) return;
            var wasOwner = owns();
            closed = true;
            if (current === api) current = null;
            if (timer !== null) w.clearInterval(timer);
            if (observer) observer.disconnect();
            d.removeEventListener("visibilitychange", visibility);
            w.removeEventListener("pagehide", retire);
            frame.onload = null;
            detachActivity();
            // Notify the embedded controller before destroying its browsing context.
            // pagehide cancels dashboard XHR/probes; about:blank/removal aborts loads too.
            try {
                var child = frame.contentWindow;
                if (child) {
                    child.OTTHomeHost = null;
                    var event = child.document.createEvent("Event");
                    event.initEvent("pagehide", false, false);
                    child.dispatchEvent(event);
                }
            } catch (_) {
                /* A failed frame is still removed below. */
            }
            try {
                frame.src = "about:blank";
            } catch (_) {}
            var ownedFrame = frame.parentNode === panel;
            if (ownedFrame) panel.removeChild(frame);
            // A foreign About owner that already replaced the panel keeps its own
            // content and list visibility; only our own frame hands the list back.
            if (list && ownedFrame) list.style.display = previousListDisplay;
            if (restore && wasOwner) {
                panel.style.display = "none";
                w.aboutKeyHandler = previousHandler;
                w.restoreListPanelState();
                if (previousFocus && typeof previousFocus.focus === "function")
                    previousFocus.focus();
            }
            if (unregister) {
                var release = unregister;
                unregister = null;
                release();
            }
        }
        function retire(): void {
            teardown(false);
        }
        function visibility(): void {
            if (d.hidden) teardown(true);
        }
        function check(): void {
            if (
                !owns() ||
                frame.parentNode !== panel ||
                panel.style.display === "none"
            )
                teardown(false);
            else if (blocked()) teardown(true);
        }
        function handler(key: number): boolean {
            if (!owns()) return false;
            var keys = w.keys || {};
            if (
                key === keys.RETURN ||
                key === keys.EXIT ||
                key === 27 ||
                key === 461 ||
                key === 10009
            )
                teardown(true);
            else if (key === keys.DOWN || key === keys.RIGHT) frame.focus();
            return true;
        }
        frame.title = typeof w._ === "function" ? w._("Home") : "Home";
        // Fill the panel's padding box so the list padding never clips rows.
        frame.style.position = "absolute";
        frame.style.top = "0";
        frame.style.right = "0";
        frame.style.bottom = "0";
        frame.style.left = "0";
        frame.style.width = "100%";
        frame.style.height = "100%";
        frame.style.border = "0";
        frame.style.background = "transparent";
        frame.setAttribute("referrerpolicy", "no-referrer");
        frame.setAttribute("allowtransparency", "true");
        // Fixed packaged asset only: no URL, HA token or bridge key in the host adapter.
        frame.src = base + "/dist/home/index.html";
        frame.onload = function (): void {
            detachActivity();
            if (!owns()) return;
            try {
                var child = frame.contentWindow;
                if (
                    !child ||
                    child.location.protocol !== w.location.protocol ||
                    child.location.host !== w.location.host ||
                    child.location.pathname !== homePath
                ) {
                    teardown(true);
                    return;
                }
                if (typeof child.addEventListener === "function") {
                    activityChild = child;
                    child.addEventListener("keydown", activity, true);
                }
                // Clear the standalone canvas only inside the player's list panel.
                try {
                    var childDoc = child.document;
                    if (childDoc && childDoc.documentElement)
                        childDoc.documentElement.setAttribute(
                            "data-ott-embedded",
                            ""
                        );
                } catch (_) {}
                child.OTTHomeHost = {
                    close: function (done?: (ok: boolean) => void): void {
                        var active = owns();
                        if (active) teardown(true);
                        if (typeof done === "function") done(active);
                    },
                };
            } catch (_) {
                teardown(true);
            }
        };
        api = {
            active: owns,
            close: function (): void {
                teardown(true);
            },
            focus: function (): void {
                if (owns() && frame.focus) frame.focus();
            },
        };
        w.saveListPanelState();
        panel.textContent = "";
        panel.appendChild(frame);
        panel.style.display = "block";
        // The Home page owns the whole list surface; the Settings rows behind it
        // must not show through, exactly like the other list overlays.
        if (list) list.style.display = "none";
        if (caption)
            caption.textContent =
                typeof w._ === "function" ? w._("Home") : "Home";
        if (footer)
            footer.innerHTML =
                typeof w.renderButtonHint === "function"
                    ? w.renderButtonHint(
                          w.keys.RETURN,
                          w.strRETURN || "",
                          "Close"
                      )
                    : "";
        current = api;
        w.aboutKeyHandler = handler;
        var port = w.__ottClassicScreenPort;
        var owner = port && port.screens && port.screens.current();
        if (owner && owner.kind === "about" && typeof owner.own === "function")
            unregister = owner.own(retire);
        d.addEventListener("visibilitychange", visibility);
        w.addEventListener("pagehide", retire);
        if (w.MutationObserver) {
            observer = new w.MutationObserver(check);
            observer.observe(panel, {
                attributeFilter: ["style"],
                attributes: true,
                childList: true,
            });
        }
        // Retire even on legacy hosts without MutationObserver or a screen port.
        timer = w.setInterval(check, 250);
        frame.focus();
        return true;
    }
    return (w.__ottHomeRuntime = {
        close: function (): void {
            if (current) current.close();
        },
        open: open,
    });
}
