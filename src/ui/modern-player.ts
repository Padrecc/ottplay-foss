/**
 * Optional Modern playback overlay. It presents the shared playback state and
 * controls; transport, EPG, decoder and provider ownership stay in their
 * existing modules. Classic never loads this asset.
 */
function createModernPlayer(w: any) {
    var root: HTMLElement | null = null;
    var panel: HTMLElement | null = null;
    var titleElement: HTMLElement | null = null;
    var kickerElement: HTMLElement | null = null;
    var metaElement: HTMLElement | null = null;
    var summaryElement: HTMLElement | null = null;
    var nextElement: HTMLElement | null = null;
    var statusElement: HTMLElement | null = null;
    var elapsedElement: HTMLElement | null = null;
    var remainingElement: HTMLElement | null = null;
    var trackSlot: HTMLElement | null = null;
    var timelineElement: HTMLElement | null = null;
    var rail: HTMLElement | null = null;
    var infoButton: HTMLElement | null = null;
    var actions: any[] = [];
    var progress: HTMLElement | null = null;
    var progressMarker: Comment | null = null;
    var active = false;
    var opened = false;
    var interactive = w.__ottInfoInteractive !== false;
    var group = "timeline";
    var railFocus = 0;
    var observer: MutationObserver | null = null;
    var ticker: any = null;
    var scheduled: any = null;
    var iconCache: { [key: string]: string } = {};
    var actionsFocusClass = "modern-player-actions-focus";
    var desktopControls = false;
    var tabIntent = false;
    var playbackOwner = "";
    var playbackDriver: any = null;
    var playbackLoad: any = null;
    var renderedPlayback: any = null;
    var infoReturn: any = null;
    var favorite: boolean | null = null;
    var favoriteBusy = false;
    var favoriteReading = false;
    var favoriteRevision = 0;
    var favoriteChecked = 0;
    var favoriteSequence: any = null;

    var ICONS: { [key: string]: string } = {
        aspect: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15l3-4 2 2 3-4 2 6"/>',
        audio: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 8a6 6 0 0 1 0 8"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        details:
            '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/>',
        favorite:
            '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/>',
        favoriteOn:
            '<path fill="currentColor" d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/>',
        forward:
            '<path d="M4 12a8 8 0 1 0 2.34-5.66"/><path d="M4 4v5h5"/><text x="10" y="16">10</text>',
        list: '<rect x="4" y="5" width="16" height="4" rx="1"/><rect x="4" y="11" width="16" height="4" rx="1"/><rect x="4" y="17" width="16" height="3" rx="1"/>',
        menu: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
        mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>',
        next: '<path d="m5 5 10 7-10 7zM19 5v14"/>',
        pause: '<rect x="7" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
        play: '<path d="M8 5l11 7-11 7z"/>',
        previous: '<path d="m19 5-10 7 10 7zM5 5v14"/>',
        rewind: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/><text x="8" y="16">10</text>',
        subtitles:
            '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M6 14h4M13 14h5M6 10h5M14 10h4"/>',
        volume: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 0 1 0 6"/>',
    };

    function translate(value: string): string {
        return typeof w._ === "function" ? w._(value) : value;
    }
    function text(node: any): string {
        return String(node == null ? "" : node.textContent || "")
            .replace(/\s+/g, " ")
            .trim();
    }
    function field(id: string): string {
        var element = w.document.getElementById(id);
        return element ? text(element) : "";
    }
    function pageRoot(): any {
        return w.document.body || w.document.documentElement;
    }
    function videoRes(): any {
        return w.document.getElementById("video_res");
    }
    function stop(event: any): void {
        if (event.preventDefault) event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    }
    function kioskBlocked(): boolean {
        return !!(
            w.__ottKiosk &&
            ((typeof w.__ottKiosk.enabled === "function" &&
                w.__ottKiosk.enabled()) ||
                (typeof w.__ottKiosk.locked === "function" &&
                    w.__ottKiosk.locked()) ||
                (typeof w.__ottKiosk.strict === "function" &&
                    w.__ottKiosk.strict()))
        );
    }
    function enabled(): boolean {
        return !!(
            Number(w.settings ? w.settings.interfaceMode : w.sInterfaceMode) ===
                1 &&
            (!w.__ottInterfaceModeState ||
                w.__ottInterfaceModeState.effective === 1)
        );
    }
    function screenOpen(): boolean {
        var port = w.__ottClassicScreenPort;
        return !!(
            w.isListVisible ||
            (port &&
                port.screens &&
                typeof port.screens.current === "function" &&
                port.screens.current())
        );
    }
    /** Catch-up and media items also ride the live transport; playType decides. */
    function playbackKind(): string {
        var mode = Number(w.playType) || 0;
        if (mode > 0) return "archive";
        var playback = w.__ottClassicPlayback;
        var state =
            playback && typeof playback.snapshot === "function"
                ? playback.snapshot()
                : null;
        var kind = (state && state.target && state.target.kind) || "";
        if (kind === "archive") return "archive";
        if (mode < 0) return "vod";
        return kind === "vod" ? "vod" : "live";
    }
    function playing(forToggle?: boolean): boolean {
        return !!(w.stbIsPlaying && w.stbIsPlaying(forToggle));
    }
    function desktop(): boolean {
        return (
            /^pc(?:2)?$/.test(w.ott_device || "") && !w.__ottRemoteInputActive
        );
    }
    function identity(): string {
        var state = w.__ottClassicPlayback?.snapshot?.();
        var target = state && state.target;
        return JSON.stringify([
            w.__ottSourceIdentity?.current?.(w),
            state && state.generation,
            target && target.sourceId,
            target && target.channelId,
            target && target.kind,
        ]);
    }
    function syncOwner(): void {
        var current = identity();
        if (
            current === playbackOwner &&
            playbackDriver === w.__ottActiveProviderDriver &&
            playbackLoad === w.__ottCommandChannelLoad
        )
            return;
        playbackOwner = current;
        playbackDriver = w.__ottActiveProviderDriver;
        playbackLoad = w.__ottCommandChannelLoad;
        infoReturn = null;
        desktopControls = tabIntent = false;
        favorite = null;
        favoriteSequence = null;
        favoriteBusy = favoriteReading = false;
        favoriteChecked = 0;
        favoriteRevision++;
    }
    // The shared seek planner owns retention, finite bounds and live admission.
    // Preview samples the owned decoder without issuing a transport command.
    function seekCapabilities(): any {
        var result = { backward: false, forward: false };
        var playback = w.__ottClassicPlayback;
        if (typeof w.shiftArchive !== "function") return result;
        if (!playback || typeof playback.context !== "function") {
            result.backward = result.forward = playbackKind() !== "live";
            return result;
        }
        try {
            var context = playback.context();
            if (!context || typeof context.previewOffset !== "function")
                return result;
            function admitted(delta: number): boolean {
                if (context.isCurrent && !context.isCurrent()) return false;
                var preview = context.previewOffset(delta);
                return !!(
                    preview &&
                    preview.plan &&
                    /^(seek|open-archive|go-live)$/.test(preview.plan.action) &&
                    (!context.isCurrent || context.isCurrent())
                );
            }
            result.backward = admitted(-10);
            result.forward = admitted(10);
        } catch (_) {}
        return result;
    }
    function favoriteContextAllowed(): boolean {
        return !!(
            !kioskBlocked() &&
            !w.__ottStandby?.blocked?.() &&
            !w.__ottParental?.needs?.("providers") &&
            !w.__ottParental?.needs?.("settings") &&
            w.__ottClassicPlayback?.snapshot?.()?.target
        );
    }
    function favoriteAllowed(): boolean {
        return !!(
            favoriteContextAllowed() &&
            w.sFavorites !== -1 &&
            (w.__ottGlobalFavorites?.toggle || w.__ottEnsureGlobalFavorites)
        );
    }
    function refreshFavorite(): void {
        var host = w.__ottGlobalFavorites;
        if (
            !host?.currentItem ||
            !host.store?.snapshot ||
            !host.codec?.identity ||
            favoriteReading ||
            favoriteBusy ||
            Date.now() - favoriteChecked < 1000
        )
            return;
        favoriteReading = true;
        favoriteChecked = Date.now();
        var revision = favoriteRevision;
        var owner = playbackOwner;
        function current(): boolean {
            return (
                active &&
                revision === favoriteRevision &&
                owner === identity() &&
                host === w.__ottGlobalFavorites &&
                favoriteContextAllowed()
            );
        }
        Promise.resolve()
            .then(function (): any {
                return Promise.all([host.currentItem(), host.store.snapshot()]);
            })
            .then(function (values: any[]): void {
                if (!current()) return;
                var item = values[0],
                    snapshot = values[1];
                if (!item?.current?.() || !snapshot?.current?.()) return;
                favoriteSequence = {
                    current: function (): boolean {
                        return (
                            current() && item.current() && snapshot.current()
                        );
                    },
                    host: host,
                    snapshot: snapshot,
                };
                var selected = item.entry && host.codec.identity(item.entry);
                favorite = selected
                    ? snapshot.entries.some(function (entry: any): boolean {
                          return (
                              host.codec.identity({
                                  locator: entry.locator,
                                  origin: entry.origin,
                                  title: entry.title,
                              }) === selected
                          );
                      })
                    : null;
            })
            .catch(function (): void {
                if (current()) favorite = favoriteSequence = null;
            })
            .then(function (): void {
                if (revision !== favoriteRevision) return;
                favoriteReading = false;
                if (current()) updateActions();
            });
    }
    function toggleFavorite(): void {
        syncOwner();
        if (favoriteBusy || !favoriteAllowed()) return;
        favoriteBusy = true;
        favoriteReading = false;
        var revision = ++favoriteRevision;
        var owner = playbackOwner;
        var driver = w.__ottActiveProviderDriver;
        var channelLoad = w.__ottCommandChannelLoad;
        function owned(): boolean {
            return (
                active &&
                revision === favoriteRevision &&
                owner === identity() &&
                driver === w.__ottActiveProviderDriver &&
                channelLoad === w.__ottCommandChannelLoad
            );
        }
        function current(): boolean {
            return owned() && favoriteAllowed();
        }
        function finished(error?: any): void {
            if (!owned()) return;
            favoriteBusy = false;
            favoriteChecked = 0;
            if (current() && error && typeof w.showShift === "function")
                w.showShift(
                    translate("Favorites") + ": " + translate("Unavailable")
                );
            if (current()) refreshFavorite();
            updateActions();
        }
        function ready(error?: any): void {
            if (!current()) {
                finished();
                return;
            }
            var host = w.__ottGlobalFavorites;
            if (error || !host?.toggle) {
                finished(error || true);
                return;
            }
            Promise.resolve()
                .then(function (): any {
                    return current()
                        ? host.toggle(undefined, function (): boolean {
                              return (
                                  current() && host === w.__ottGlobalFavorites
                              );
                          })
                        : null;
                })
                .then(function (): void {
                    finished();
                }, finished);
        }
        updateActions();
        keepAlive();
        if (w.__ottGlobalFavorites?.toggle) ready();
        else w.__ottEnsureGlobalFavorites(ready);
    }
    function formatDuration(value: any): string {
        var numeric = Number(value);
        if (!isFinite(numeric)) return "";
        var total = Math.max(0, Math.floor(numeric));
        var hours = Math.floor(total / 3600);
        var minutes = Math.floor((total % 3600) / 60);
        var seconds = total % 60;
        function pad(number: number): string {
            return number < 10 ? "0" + number : String(number);
        }
        return (
            (hours ? hours + ":" + pad(minutes) : String(minutes)) +
            ":" +
            pad(seconds)
        );
    }
    function video(): HTMLVideoElement | null {
        return w.document.getElementById("video") as HTMLVideoElement | null;
    }
    function channelNavigationPosition(list: any, id: any): any {
        if (!list?.active?.() || typeof list.neighbours !== "function")
            return null;
        var category = list.category?.();
        var order = w.cats?.[w.catsArray?.[category]];
        // Publication binds curList to this live category array. Prove the
        // current slot before neighbours() so its full-list fallback is never
        // needed on the playback repaint timer.
        if (
            !(category >= 0) ||
            category !== w.catIndex ||
            !order ||
            order !== w.curList ||
            String(order[w.primaryIndex]) !== String(id)
        )
            return null;
        var position = list.neighbours(id);
        return position &&
            position.index === w.primaryIndex &&
            position.length === order.length &&
            String(position.id) === String(id)
            ? position
            : null;
    }
    // Read only the current owner's existing order. The shared adapters retain
    // dispatch, authorization, repeat policy and asynchronous transition guards.
    function navigationCapabilities(): any {
        var state = w.__ottClassicPlayback?.snapshot?.();
        var target = state && state.target;
        if (
            !target ||
            /^(idle|stopped)$/.test(state.phase) ||
            w.__ottStandby?.blocked?.() ||
            kioskBlocked()
        )
            return null;
        var navigation = w.__ottGlobalFavorites?.navigation;
        if (navigation?.active?.()) {
            var favorites = favoriteSequence;
            if (
                !favorites ||
                favorites.host !== w.__ottGlobalFavorites ||
                !favorites.current() ||
                typeof navigation.move !== "function"
            )
                return null;
            var rows = favorites.snapshot.entries;
            var selected = navigation.currentId?.(rows);
            if (!selected || !navigation.isPlaying?.(selected, rows))
                return null;
            return {
                next: rows.length > 1,
                previous: rows.length > 1,
                run: function (direction: number): void {
                    navigation.move(direction);
                },
            };
        }
        var media = w.__ottMedia;
        var current = media?.current?.();
        if (
            target.kind === "vod" &&
            current?.ref &&
            target.sourceId &&
            current.ref.sourceId === target.sourceId &&
            current.ref.itemId === target.channelId &&
            media.sourceId?.() === target.sourceId &&
            typeof media.skip === "function"
        ) {
            var sequence = current.sequence;
            if (!sequence || sequence.placeholder) return null;
            if (sequence.channel) {
                var channel = sequence.channel;
                var position = channelNavigationPosition(
                    channel.list,
                    channel.id
                );
                if (!position) return null;
                return {
                    next: position.length > 1,
                    previous: position.length > 1,
                    run: function (direction: number): void {
                        media.skip(direction);
                    },
                };
            }
            var items = sequence.items;
            var index = sequence.index;
            var item = items && items[index];
            if (
                !item?.ref ||
                item.ref.sourceId !== target.sourceId ||
                item.ref.itemId !== target.channelId
            )
                return null;
            return {
                next:
                    items.length > 1 &&
                    (sequence.repeat !== "off" || index < items.length - 1),
                previous:
                    items.length > 1 &&
                    (sequence.repeat !== "off" || index > 0),
                run: function (direction: number): void {
                    media.skip(direction);
                },
            };
        }
        var source = w.__ottSourceIdentity?.current?.(w);
        var channels = w.curList;
        var selectedId = channels && channels[w.primaryIndex];
        if (
            !source ||
            source !== target.sourceId ||
            selectedId == null ||
            !(w.catIndex >= 0) ||
            !w.channels?.[selectedId] ||
            (target.kind === "vod"
                ? target.channelId !== "channel:" + selectedId
                : !/^(live|archive)$/.test(target.kind) ||
                  String(selectedId) !== target.channelId) ||
            typeof w.plusProg !== "function" ||
            typeof w.minusProg !== "function"
        )
            return null;
        var captured = w.__ottChannels?.capture?.(w.catIndex);
        var position = channelNavigationPosition(captured, selectedId);
        if (!position) return null;
        return {
            next: position.length > 1,
            previous: position.length > 1,
            run: function (direction: number): void {
                if (direction < 0) w.minusProg();
                else w.plusProg();
            },
        };
    }
    function navigate(direction: number): void {
        var capability = navigationCapabilities();
        if (!capability || !capability[direction < 0 ? "previous" : "next"])
            return;
        capability.run(direction);
        keepAlive();
    }
    function createButton(id: string, label: string): any {
        var button = w.document.createElement("button");
        button.type = "button";
        button.tabIndex = 0;
        button.className = "modern-player-action";
        button.setAttribute("data-modern-player-action", id);
        button.setAttribute("aria-label", label);
        button.setAttribute("title", label);
        var glyph = w.document.createElement("span");
        glyph.className = "modern-player-action-icon";
        glyph.setAttribute("aria-hidden", "true");
        button.appendChild(glyph);
        var caption = w.document.createElement("span");
        caption.className = "modern-player-action-label";
        button.appendChild(caption);
        caption.textContent = label;
        button.onclick = function (event: Event): void {
            event.preventDefault();
            event.stopPropagation();
            if (!opened) return;
            invoke(id);
        };
        return { button: button, glyph: glyph, label: caption };
    }
    function paintIcon(entry: any, name: string): void {
        var id = entry.button.getAttribute("data-modern-player-action");
        if (iconCache[id] === name) return;
        iconCache[id] = name;
        entry.glyph.innerHTML =
            '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
            (ICONS[name] || "") +
            "</svg>";
    }
    function actionSpecs(): any[] {
        var isPlaying = playing();
        var seeking = seekCapabilities();
        var canSeek = seeking.backward || seeking.forward;
        var navigation = navigationCapabilities();
        var volume = video();
        // Samsung's native mute state, when it replaces the media element's.
        var tvMuted =
            typeof w.stbTvMuted === "function" ? w.stbTvMuted() : null;
        var muted =
            typeof tvMuted === "boolean"
                ? tvMuted
                : !!(volume && (volume.muted || !volume.volume));
        var tracks = !!(w.stbAudioTracksExists && w.stbAudioTracksExists());
        var subtitles =
            typeof w.stbSubtitleExists === "function"
                ? Number(w.stbSubtitleExists()) > 0
                : false;
        var details = videoRes();
        var canDetails = !!(
            details &&
            details.getAttribute("role") === "button" &&
            text(details)
        );
        return [
            {
                hidden: playbackKind() === "live" && !canSeek,
                icon: isPlaying ? "pause" : "play",
                id: "play",
                label: translate(isPlaying ? "Pause" : "Play"),
                primary: true,
                run: togglePlayback,
            },
            {
                disabled: !navigation?.previous,
                hidden: !navigation,
                icon: "previous",
                id: "previous",
                label: translate("Previous"),
                run: function (): void {
                    navigate(-1);
                },
            },
            {
                disabled: !navigation?.next,
                hidden: !navigation,
                icon: "next",
                id: "next",
                label: translate("Next TV program"),
                run: function (): void {
                    navigate(1);
                },
            },
            {
                disabled: !seeking.backward,
                hidden: !canSeek,
                icon: "rewind",
                id: "rewind",
                label: translate("Rewind"),
                run: function (): void {
                    seek(-10);
                },
            },
            {
                disabled: !seeking.forward,
                hidden: !canSeek,
                icon: "forward",
                id: "forward",
                label: translate("10 Seconds"),
                run: function (): void {
                    seek(10);
                },
            },
            {
                icon: muted ? "mute" : "volume",
                id: "mute",
                label: translate("volume"),
                run: function (): void {
                    if (typeof w.stbToggleMute === "function")
                        w.stbToggleMute();
                    keepAlive();
                },
            },
            {
                hidden: !tracks,
                icon: "audio",
                id: "audio",
                label: translate("Audio"),
                run: function (): void {
                    if (typeof w.stbToggleAudioTrack === "function")
                        w.stbToggleAudioTrack();
                    keepAlive();
                },
            },
            {
                hidden: !subtitles,
                icon: "subtitles",
                id: "subtitle",
                label: translate("Subtitle"),
                run: function (): void {
                    if (typeof w.stbToggleSubtitle === "function")
                        w.stbToggleSubtitle();
                    keepAlive();
                },
            },
            {
                icon: "aspect",
                id: "aspect",
                label: translate("Aspect"),
                run: function (): void {
                    if (typeof w.stbToggleAspectRatio === "function")
                        w.stbToggleAspectRatio();
                    keepAlive();
                },
            },
            {
                hidden: !canDetails,
                icon: "details",
                id: "details",
                label: translate("Playback") + " · " + translate("Information"),
                run: function (): void {
                    var details = videoRes();
                    close();
                    if (details) (details as HTMLElement).click();
                },
            },
            {
                disabled: favoriteBusy,
                hidden: !favoriteAllowed(),
                icon: favorite ? "favoriteOn" : "favorite",
                id: "favorite",
                label: translate("Favorites"),
                run: toggleFavorite,
            },
            {
                icon: "list",
                id: "list",
                label: translate("Channel list"),
                run: openChannels,
            },
            {
                icon: "menu",
                id: "menu",
                label: translate("Menu"),
                run: function (): void {
                    close();
                    if (typeof w.popupList === "function") w.popupList();
                },
            },
            {
                icon: "close",
                id: "close",
                label: translate("Back"),
                run: close,
            },
            {
                hidden:
                    typeof w.showPlaybackInfo !== "function" ||
                    !(
                        field("programm_name") ||
                        field("channel_name") ||
                        field("programm_descr")
                    ),
                icon: "details",
                id: "info",
                label: translate("Info"),
                run: openInfo,
            },
        ];
    }
    function buildPanel(): void {
        var node = w.document.createElement("div");
        root = node;
        node.id = "modernPlayer";
        node.className = "modern-player";
        node.setAttribute("hidden", "hidden");
        node.setAttribute("aria-hidden", "true");
        node.innerHTML =
            '<div class="modern-player-scrim"></div>' +
            '<section class="modern-player-panel" role="region">' +
            '  <div class="modern-player-head">' +
            '    <div class="modern-player-heading">' +
            '      <span class="modern-player-kicker"></span>' +
            '      <h1 class="modern-player-title" id="modernPlayerTitle"></h1>' +
            '      <span class="modern-player-meta"></span>' +
            '      <p class="modern-player-summary"></p>' +
            '      <div class="modern-player-next"></div>' +
            "    </div>" +
            '    <div class="modern-player-actions" role="toolbar"></div>' +
            "  </div>" +
            '  <div class="modern-player-timeline">' +
            '    <span class="modern-player-elapsed"></span>' +
            '    <div class="modern-player-track"></div>' +
            '    <span class="modern-player-remaining"></span>' +
            "  </div>" +
            '  <div class="modern-player-tabs"></div>' +
            '  <div class="modern-player-status" role="status"></div>' +
            "</section>";
        panel = node.querySelector(
            ".modern-player-panel"
        ) as HTMLElement | null;
        kickerElement = node.querySelector(
            ".modern-player-kicker"
        ) as HTMLElement;
        titleElement = node.querySelector(
            ".modern-player-title"
        ) as HTMLElement;
        metaElement = node.querySelector(".modern-player-meta") as HTMLElement;
        summaryElement = node.querySelector(
            ".modern-player-summary"
        ) as HTMLElement;
        nextElement = node.querySelector(".modern-player-next") as HTMLElement;
        statusElement = node.querySelector(
            ".modern-player-status"
        ) as HTMLElement;
        elapsedElement = node.querySelector(
            ".modern-player-elapsed"
        ) as HTMLElement;
        remainingElement = node.querySelector(
            ".modern-player-remaining"
        ) as HTMLElement;
        timelineElement = node.querySelector(
            ".modern-player-timeline"
        ) as HTMLElement;
        trackSlot = node.querySelector(".modern-player-track") as HTMLElement;
        rail = node.querySelector(".modern-player-actions") as HTMLElement;
        var scrim = node.querySelector(".modern-player-scrim") as HTMLElement;
        scrim.onclick = function (event: MouseEvent): void {
            event.stopPropagation();
            // Reuse the Classic bottom-info band: a footer click keeps the bar
            // and hands it the controls instead of dismissing it.
            if (w.__ottInBottomInfoBand?.(event.clientY)) return keepAlive();
            close();
        };
        if (statusElement) {
            statusElement.onclick = function (event: Event): void {
                if (!statusElement) return;
                stop(event);
                if (
                    statusElement.classList.contains(
                        "modern-player-status-action"
                    )
                ) {
                    var details = videoRes();
                    close();
                    if (details) (details as HTMLElement).click();
                }
            };
        }
        node.addEventListener(
            "touchstart",
            function (event: Event): void {
                event.stopPropagation();
                ownControl(event.target);
                keepAlive();
            },
            true
        );
        node.addEventListener(
            "mousedown",
            function (event: Event): void {
                ownControl(event.target);
                keepAlive();
            },
            true
        );
        node.addEventListener("focusin", function (event: FocusEvent): void {
            if (!opened) return;
            var fromTab = tabIntent;
            tabIntent = false;
            if (fromTab) desktopControls = true;
            var promote = !interactive;
            var target = event.target;
            var visible = visibleActions();
            for (var i = 0; i < visible.length; i++) {
                if (visible[i].entry.button === target) {
                    group = "actions";
                    railFocus = i;
                }
            }
            if (target === progress) group = "timeline";
            if (target === statusElement) group = "status";
            if (target === infoButton) group = "info";
            node.classList.toggle(actionsFocusClass, group === "actions");
            setInteractive(true);
            if (promote || fromTab) keepAlive();
        });
        node.addEventListener("touchmove", function (event: Event): void {
            event.stopPropagation();
        });
        actions = actionSpecs();
        actions.forEach(function (action: any): void {
            var entry = createButton(action.id, action.label);
            action.entry = entry;
            if (action.primary)
                entry.button.classList.add("modern-player-primary");
            entry.button.hidden = !!action.hidden;
            entry.button.disabled = !!action.disabled;
            paintIcon(entry, action.icon);
            if (action.id === "info") {
                infoButton = entry.button;
                node.querySelector(".modern-player-tabs")!.appendChild(
                    entry.button
                );
            } else rail!.appendChild(entry.button);
        });
        var target = w.document.getElementById("list");
        if (target && target.parentNode)
            target.parentNode.insertBefore(node, target);
        else pageRoot().appendChild(node);
        mountProgress();
    }
    function mountProgress(): void {
        var element = w.document.getElementById("progress_div");
        if (!element || !trackSlot) return;
        if (progress && progress.parentNode === trackSlot) {
            progress.classList.add("modern-player-progress");
            return;
        }
        if (!progressMarker && element.parentNode) {
            progressMarker = w.document.createComment(
                "modern-player-timeline-origin"
            );
            element.parentNode.insertBefore(progressMarker, element);
        }
        var target: HTMLElement = element;
        progress = target;
        target.classList.add("modern-player-progress");
        target.setAttribute("role", "slider");
        target.setAttribute("aria-labelledby", "modernPlayerTitle");
        target.setAttribute("aria-valuemin", "0");
        target.setAttribute("aria-valuemax", "100");
        target.tabIndex = 0;
        trackSlot.appendChild(target);
    }
    function restoreProgress(): void {
        if (progress && progressMarker && progressMarker.parentNode) {
            progressMarker.parentNode.insertBefore(progress, progressMarker);
            progress.classList.remove("modern-player-progress");
            progress.removeAttribute("role");
            progress.removeAttribute("aria-labelledby");
            progress.removeAttribute("aria-valuemin");
            progress.removeAttribute("aria-valuemax");
            progress.removeAttribute("aria-valuenow");
            progress.removeAttribute("aria-valuetext");
            progress.removeAttribute("tabindex");
        }
        if (progressMarker && progressMarker.parentNode)
            progressMarker.parentNode.removeChild(progressMarker);
        progress = null;
        progressMarker = null;
    }
    function close(): void {
        infoReturn = null;
        desktopControls = tabIntent = false;
        if (typeof w.infoBarHide === "function") w.infoBarHide();
    }
    function openInfo(): void {
        var returning = {
            controls: desktopControls,
            driver: playbackDriver,
            load: playbackLoad,
            owner: playbackOwner,
            root: root,
        };
        infoReturn = returning;
        var accepted = w.showPlaybackInfo(function (): void {
            if (infoReturn !== returning) return;
            infoReturn = null;
            if (
                !active ||
                !enabled() ||
                kioskBlocked() ||
                screenOpen() ||
                modalOpen() ||
                returning.root !== root ||
                returning.owner !== identity() ||
                returning.driver !== w.__ottActiveProviderDriver ||
                returning.load !== w.__ottCommandChannelLoad ||
                editingTarget(w.document.activeElement)
            )
                return;
            syncVisibility();
            if (!opened || !infoButton || infoButton.hidden) return;
            desktopControls = returning.controls;
            setGroup("info");
        });
        if (accepted === false && infoReturn === returning) infoReturn = null;
    }
    function ownControl(target: any): void {
        syncOwner();
        if (!opened || !target || !root) return;
        if (
            (progress && progress.contains(target)) ||
            (target.closest &&
                target.closest(
                    ".modern-player-action,.modern-player-status-action"
                ))
        )
            desktopControls = true;
    }
    function setInteractive(value: boolean | null): void {
        if (value === null) return;
        var changed = interactive !== value;
        interactive = w.__ottInfoInteractive = value;
        if (!root) return;
        var focused = w.document.activeElement;
        if (!value) {
            if (!modalOpen()) infoReturn = null;
            desktopControls = tabIntent = false;
            group = "timeline";
            root.classList.remove(actionsFocusClass);
            if (focused && root.contains(focused)) focused.blur();
        } else if (
            changed &&
            opened &&
            !editingTarget(focused) &&
            !screenOpen() &&
            !modalOpen()
        ) {
            setGroup(root.contains(focused) ? group : "timeline");
        }
    }
    function keepAlive(): void {
        // A closed footer still has to open: the band click and the channel
        // navigation are requests to show it, not only to extend its lifetime.
        if (typeof w.showChannelInfo !== "function") return;
        if (!opened) w.showChannelInfo();
        else w.showChannelInfo(1);
    }
    function togglePlayback(): void {
        var kind = playbackKind();
        if (kind === "live") {
            var capability = seekCapabilities();
            if (!capability.backward && !capability.forward) return;
            if (typeof w.pauseLivePlayback === "function")
                w.pauseLivePlayback();
            keepAlive();
            return;
        }
        if (playing(true)) {
            w.forcePlay = false;
            if (typeof w.showShift === "function")
                w.showShift(translate("Pause"));
            if (typeof w.showChannelInfo === "function") w.showChannelInfo(2);
            var paused = w.__ottClassicPlayback;
            if (paused && typeof paused.command === "function")
                paused.command({ type: "pause" });
            if (typeof w.stbPause === "function") w.stbPause();
            return;
        }
        w.forcePlay = true;
        if (typeof w.showShift === "function") w.showShift(translate("Play"));
        if (w.$i1 && typeof w.$i1.hide === "function") w.$i1.hide();
        else if (typeof w.infoBarHide === "function") w.infoBarHide();
        if (kind === "vod" || w.fileArchive) {
            var playback = w.__ottClassicPlayback;
            if (playback && typeof playback.command === "function")
                playback.command({ type: "resume" });
            if (typeof w.stbContinue === "function") w.stbContinue();
        } else if (typeof w.playArchive === "function") {
            var state =
                w.__ottClassicPlayback &&
                typeof w.__ottClassicPlayback.snapshot === "function"
                    ? w.__ottClassicPlayback.snapshot()
                    : null;
            var epoch =
                state && state.target ? state.target.archiveStart : w.playType;
            var position =
                state && state.target ? state.position : w.playTime || 0;
            w.playArchive(epoch + position - (w.s10resum ? 10 : 0));
        }
    }
    function seek(delta: number): void {
        var capability = seekCapabilities();
        if (!(delta < 0 ? capability.backward : capability.forward)) return;
        if (typeof w.shiftArchive === "function") w.shiftArchive(delta);
        keepAlive();
    }
    function openChannels(): void {
        close();
        if (
            w.__ottGlobalFavorites?.navigation?.active?.() &&
            typeof w.openGlobalFavorites === "function"
        ) {
            w.openGlobalFavorites();
            return;
        }
        if (w.__ottActiveProviderDriver?.catalogBrowser?.restore()) return;
        if (w.__ottChannels?.restoreBrowsing?.()) return;
        if (typeof w.channelsList === "function")
            w.channelsList(w.catIndex, w.primaryIndex);
    }
    function invoke(id: string): void {
        if (
            !active ||
            !enabled() ||
            !opened ||
            kioskBlocked() ||
            screenOpen() ||
            modalOpen()
        )
            return;
        var stale =
            !renderedPlayback ||
            renderedPlayback.owner !== identity() ||
            renderedPlayback.driver !== w.__ottActiveProviderDriver ||
            renderedPlayback.load !== w.__ottCommandChannelLoad;
        syncOwner();
        if (/^(previous|next|favorite)$/.test(id) && stale) {
            render();
            return;
        }
        var action = actions.filter(function (candidate: any): boolean {
            return candidate.id === id;
        })[0];
        var spec = actionSpecs().filter(function (candidate: any): boolean {
            return candidate.id === id;
        })[0];
        if (!action || !spec || spec.hidden || spec.disabled) return;
        group = id === "info" ? "info" : "actions";
        var visible = visibleActions();
        var index = visible.indexOf(action);
        if (index >= 0) railFocus = index;
        if (typeof spec.run === "function") spec.run();
    }
    function visibleActions(): any[] {
        return actions.filter(function (action: any): boolean {
            return (
                action.id !== "info" &&
                !action.entry.button.hidden &&
                !action.entry.button.disabled
            );
        });
    }
    function setGroup(next: string): void {
        if (next === "timeline" && timelineElement?.hidden) next = "actions";
        group = next;
        if (!root) return;
        root.classList.toggle(actionsFocusClass, next === "actions");
        if (next === "actions") {
            var visible = visibleActions();
            if (!visible.length) return;
            railFocus = Math.max(0, Math.min(visible.length - 1, railFocus));
            var button = visible[railFocus].entry.button;
            button.focus();
            if (rail) {
                var box = button.getBoundingClientRect();
                var bounds = rail.getBoundingClientRect();
                rail.scrollLeft = Math.max(
                    0,
                    rail.scrollLeft +
                        (Math.min(0, box.left - bounds.left - 8) ||
                            Math.max(0, box.right - bounds.right + 8))
                );
            }
        } else if (next === "info" && infoButton && !infoButton.hidden) {
            infoButton.focus();
        } else if (next === "status" && statusElement) {
            statusElement.focus();
        } else if (progress) {
            progress.focus();
        }
    }
    function moveRail(direction: number): void {
        var visible = visibleActions();
        if (!visible.length) return;
        railFocus = Math.max(
            0,
            Math.min(visible.length - 1, railFocus + direction)
        );
        setGroup("actions");
    }
    function activateRail(): void {
        var visible = visibleActions();
        var action = visible[railFocus];
        if (action && !action.entry.button.disabled)
            action.entry.button.click();
    }
    function keyId(event: any): string {
        var name = event.key || "";
        if (name === "ArrowLeft" || name === "Left") return "left";
        if (name === "ArrowRight" || name === "Right") return "right";
        if (name === "ArrowUp" || name === "Up") return "up";
        if (name === "ArrowDown" || name === "Down") return "down";
        if (name === "Enter" || name === "Select") return "accept";
        if (
            name === "Escape" ||
            name === "Backspace" ||
            name === "GoBack" ||
            name === "BrowserBack"
        )
            return "back";
        var code = Number(event.keyCode || event.which || 0);
        if (typeof w.__ottDevice?.eventToKeyCode === "function") {
            try {
                code = Number(w.__ottDevice.eventToKeyCode(event)) || code;
            } catch (_) {}
        }
        var keys = w.keys || {};
        if (code === keys.LEFT) return "left";
        if (code === keys.RIGHT) return "right";
        if (code === keys.UP) return "up";
        if (code === keys.DOWN) return "down";
        if (code === keys.ENTER) return "accept";
        if (code === keys.RETURN || code === keys.EXIT) return "back";
        return "";
    }
    function onKeydown(event: any): boolean {
        if (
            !event ||
            event.defaultPrevented ||
            !active ||
            kioskBlocked() ||
            screenOpen()
        )
            return false;
        if (editingTarget(event.target) || modalOpen()) {
            syncVisibility();
            return false;
        }
        syncOwner();
        if (opened && (event.key === "Tab" || Number(event.keyCode) === 9)) {
            tabIntent = true;
            w.setTimeout(function (): void {
                tabIntent = false;
            }, 0);
            // Keep the browser's native Tab / Shift+Tab traversal, but do not
            // let the shared playback handler cancel its default action.
            if (event.stopPropagation) event.stopPropagation();
            if (event.stopImmediatePropagation)
                event.stopImmediatePropagation();
            return true;
        }
        var focused = w.document.activeElement;
        var space =
            event.key === " " ||
            event.key === "Spacebar" ||
            Number(event.keyCode || event.which) === 32;
        var buttonSpace = !!(
            space &&
            root?.contains(focused) &&
            focused?.matches?.("button.modern-player-action") &&
            !focused.hidden &&
            !focused.disabled
        );
        var statusSpace =
            space && group === "status" && statusElement === focused;
        var id = buttonSpace || statusSpace ? "accept" : keyId(event);
        if (!id) return false;
        // Synthetic native keys have no DOM target. Keep an unowned input
        // focused instead of falling through to background channel navigation.
        if (editingTarget(w.document.activeElement)) return !event.target;
        if (!opened) return false;
        // Window capture runs before the shared document capture. Leaving
        // desktop arrows unhandled delegates exactly one successful action to
        // that helper (or keyHandler for native/CLI delivery).
        if (desktop() && /^(left|right|up|down)$/.test(id)) {
            if (
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                event.isComposing ||
                Number(event.keyCode) === 229
            )
                return false;
            if (!desktopControls || !root?.contains(w.document.activeElement))
                return false;
        }
        if (!interactive) {
            if (id !== "accept") return false;
            setInteractive(true);
            keepAlive();
            stop(event);
            return true;
        }
        stop(event);
        if ((buttonSpace || statusSpace) && event.repeat) return true;
        if (id === "back") close();
        else if (id === "up" || id === "down") {
            var next =
                group === "timeline"
                    ? id === "up"
                        ? "actions"
                        : infoButton && !infoButton.hidden
                          ? "info"
                          : ""
                    : group === "actions"
                      ? id === "down"
                          ? timelineElement?.hidden &&
                            infoButton &&
                            !infoButton.hidden
                              ? "info"
                              : "timeline"
                          : ""
                      : group === "info" && id === "down"
                        ? "info"
                        : id === "up"
                          ? "timeline"
                          : "";
            if (!next) close();
            else {
                setGroup(next);
                keepAlive();
            }
        } else if (id === "left" || id === "right") {
            var direction = id === "left" ? -1 : 1;
            if (group === "timeline") seek(direction * 10);
            else if (group === "info") keepAlive();
            else {
                moveRail(direction);
                keepAlive();
            }
        } else if (id === "accept") {
            if (buttonSpace) focused.click();
            else if (group === "timeline") togglePlayback();
            else if (group === "status" && statusElement) statusElement.click();
            else if (group === "info" && infoButton) infoButton.click();
            else activateRail();
        }
        return true;
    }

    function videoTarget(target: any): boolean {
        if (!target || target.nodeType !== 1) return false;
        if (root && root.contains(target)) return false;
        if (typeof target.closest !== "function") return false;
        if (target.closest("#list,#listIn,#listEdit,#listAbout,#dialogbox"))
            return false;
        return !!(
            target.tagName === "VIDEO" || target.closest("#video,#vdiv,#launch")
        );
    }
    function onClick(event: any): void {
        if (
            !active ||
            (opened && interactive) ||
            kioskBlocked() ||
            screenOpen()
        )
            return;
        if (modalOpen()) return;
        if (w.__ottTauriSuppressClick || w.__ottInfoBandFromMouseUp) return;
        if (!videoTarget(event.target)) return;
        stop(event);
        if (typeof w.showChannelInfo === "function") w.showChannelInfo();
    }
    function elementShown(id: string): boolean {
        var element = w.document.getElementById(id);
        if (!element) return false;
        var inline = String((element.style && element.style.display) || "");
        if (inline === "none") return false;
        if (inline) return true;
        try {
            var computed = w.getComputedStyle
                ? w.getComputedStyle(element)
                : null;
            return !!(computed && computed.display !== "none");
        } catch (_) {
            return false;
        }
    }
    // Dialogs, number entry and popups own input while they are open. The
    // overlay steps aside so their key handler still receives every press.
    function modalOpen(): boolean {
        return !!(
            w.dialogBoxKeyHandler ||
            elementShown("dialogbox") ||
            elementShown("numprog") ||
            elementShown("listPopUp")
        );
    }
    function editingTarget(target: any): boolean {
        if (!target || target.nodeType !== 1) return false;
        for (
            var ancestor = target;
            ancestor;
            ancestor = ancestor.parentElement
        ) {
            if (
                ancestor.hidden ||
                ancestor.style?.display === "none" ||
                ancestor.style?.visibility === "hidden"
            )
                return false;
        }
        var tag = String(target.tagName || "").toUpperCase();
        return (
            tag === "INPUT" ||
            tag === "TEXTAREA" ||
            tag === "SELECT" ||
            target.isContentEditable === true
        );
    }
    function infoVisible(): boolean {
        var element = w.document.getElementById("info1");
        if (!element) return false;
        var display = String(element.style.display || "");
        if (display === "none") return false;
        if (display) return true;
        try {
            // Display is owned by the classic show/hide calls. Never treat the
            // Modern-only visibility:hidden rule as a closed footer.
            var computed = w.getComputedStyle
                ? w.getComputedStyle(element)
                : null;
            return !(computed && computed.display === "none");
        } catch (_) {
            return false;
        }
    }
    function render(): void {
        if (!active || !root || !opened) return;
        syncOwner();
        var kind = playbackKind();
        var channel = field("channel_name");
        var number = field("channel_number");
        var programme = field("programm_name");
        var title = programme || channel;
        var meta: string[] = [];
        if (channel && channel !== title) meta.push(channel);
        if (number) meta.push("#" + number);
        var kicker =
            kind === "live"
                ? translate("Live")
                : kind === "archive"
                  ? translate("Archive")
                  : translate("Media Library");
        if (kickerElement) kickerElement.textContent = kicker;
        if (titleElement) titleElement.textContent = title;
        if (metaElement) {
            metaElement.textContent = meta.join(" · ");
            metaElement.hidden = !meta.length;
        }
        var summary = field("programm_descr");
        if (summaryElement) {
            summaryElement.textContent = summary;
            summaryElement.hidden = !summary || !!field("nprogramm_name");
        }
        var next = field("nprogramm_name");
        var nextTime = field("nbegin_time");
        if (nextElement) {
            nextElement.textContent = next
                ? (nextTime ? nextTime + " · " : "") + next
                : "";
            nextElement.hidden = !next;
        }
        updateTimeline(kind);
        updateActions();
        if (progress === w.document.activeElement && timelineElement?.hidden)
            setGroup("actions");
        updateStatus();
        renderedPlayback = {
            driver: playbackDriver,
            load: playbackLoad,
            owner: playbackOwner,
        };
        refreshFavorite();
    }
    function progressPercent(kind: string): number {
        var percent: number | null = null;
        if (kind === "live" && w._prog100 && w._prog100.time_to) {
            var span = Number(w._prog100.time_to) - Number(w._prog100.time);
            if (span > 0 && isFinite(span))
                percent =
                    ((Date.now() / 1000 - Number(w._prog100.time)) / span) *
                    100;
        } else if (kind !== "live") {
            var duration = 0;
            var position = 0;
            if (kind === "archive" && w._prog100) {
                position = Number(w.playType || 0) + Number(w.playTime || 0);
                duration = Number(w._prog100.time_to) - Number(w._prog100.time);
                position -= Number(w._prog100.time);
            } else {
                var media = video();
                position = media ? Number(media.currentTime) : NaN;
                duration = media ? Number(media.duration) || 0 : 0;
                if (!duration && typeof w.stbGetLen === "function")
                    duration = Number(w.stbGetLen()) || 0;
            }
            if (duration > 0 && isFinite(duration) && isFinite(position))
                percent = (position / duration) * 100;
        }
        if (percent !== null && !isFinite(percent)) percent = null;
        // Zero is a measured position, including the first frame after a seek.
        // Keep the shared footer fallback only until timing is available.
        if (percent === null && progress) {
            var fill = progress.querySelector("#progress") as HTMLElement;
            percent = parseFloat((fill && fill.style.width) || "0") || 0;
        }
        return Math.max(0, Math.min(100, percent === null ? 0 : percent));
    }
    function updateTimeline(kind: string): void {
        var percent = progressPercent(kind);
        var fill = progress
            ? (progress.querySelector("#progress") as HTMLElement)
            : null;
        if (fill) fill.style.width = percent + "%";
        var left = "";
        var right = "";
        if (kind === "live") {
            left = field("begin_time");
            right = field("end_time");
            if (/^\+\d+$/.test(right)) right += " " + translate("min");
        } else if (kind === "archive" && w._prog100) {
            var span = Number(w._prog100.time_to) - Number(w._prog100.time);
            var pos =
                Number(w.playType || 0) +
                Number(w.playTime || 0) -
                Number(w._prog100.time);
            left = formatDuration(pos);
            right = formatDuration(span - pos);
        } else {
            var media = video();
            var position = media ? Number(media.currentTime) || 0 : 0;
            var duration = media ? Number(media.duration) || 0 : 0;
            if (!duration && typeof w.stbGetLen === "function")
                duration = Number(w.stbGetLen()) || 0;
            if (!position && typeof w.stbGetPosTime === "function")
                position = Number(w.stbGetPosTime()) || 0;
            left = formatDuration(position);
            right = duration > 0 ? formatDuration(duration - position) : "";
        }
        if (kind !== "live" && right) right = "-" + right;
        if (elapsedElement) {
            elapsedElement.textContent = left;
            elapsedElement.hidden = !left;
        }
        if (remainingElement) {
            remainingElement.textContent = right;
            remainingElement.hidden = !right;
        }
        // Live streams without guide data have no meaningful position. Keep
        // the live badge and actions, but do not show an empty scrubber.
        if (timelineElement)
            timelineElement.hidden = !(
                kind !== "live" ||
                left ||
                right ||
                (w._prog100 && w._prog100.time_to)
            );
        if (progress) {
            progress.setAttribute("aria-valuenow", String(Math.round(percent)));
            progress.setAttribute(
                "aria-valuetext",
                (left || formatDuration(0)) +
                    (right ? " / " + right.replace(/^-/, "") : "")
            );
        }
        if (panel) {
            panel.classList.toggle("modern-player-live", kind === "live");
            panel.classList.toggle("modern-player-finite", kind !== "live");
        }
    }
    function updateActions(): void {
        var infoHadFocus = infoButton === w.document.activeElement;
        var specs = actionSpecs();
        var specById: { [id: string]: any } = {};
        specs.forEach(function (spec: any): void {
            specById[spec.id] = spec;
        });
        actions.forEach(function (action: any): void {
            var spec = specById[action.id] || action;
            action.entry.button.hidden = !!spec.hidden;
            action.entry.button.disabled = !!spec.disabled;
            if (action.id === "favorite") {
                action.entry.button.setAttribute(
                    "aria-busy",
                    String(favoriteBusy)
                );
                if (favorite === null)
                    action.entry.button.removeAttribute("aria-pressed");
                else
                    action.entry.button.setAttribute(
                        "aria-pressed",
                        String(favorite)
                    );
            }
            if (action.entry.button.hidden) return;
            paintIcon(action.entry, spec.icon || action.icon);
            if (action.entry.label.textContent !== (spec.label || action.label))
                action.entry.label.textContent = spec.label || action.label;
            action.entry.button.setAttribute(
                "aria-label",
                spec.label || action.label
            );
            action.entry.button.setAttribute(
                "title",
                spec.label || action.label
            );
            action.entry.button.classList.toggle(
                "modern-player-primary",
                !!spec.primary
            );
        });
        if (group === "info" && infoButton?.hidden) {
            group = timelineElement?.hidden ? "actions" : "timeline";
            if (infoHadFocus) setGroup(group);
            return;
        }
        if (group === "actions" && !editingTarget(w.document.activeElement)) {
            var visible = visibleActions();
            if (!visible.length) {
                setGroup("timeline");
            } else {
                for (var i = 0; i < visible.length; i++) {
                    if (visible[i].entry.button === w.document.activeElement) {
                        railFocus = i;
                        return;
                    }
                }
                railFocus = Math.min(railFocus, visible.length - 1);
                visible[railFocus].entry.button.focus();
            }
        }
    }
    function updateStatus(): void {
        if (!statusElement) return;
        var hadFocus = statusElement === w.document.activeElement;
        var source = videoRes();
        var message = source ? text(source) : "";
        statusElement.textContent = message;
        statusElement.hidden = !message;
        var interactive = !!(
            message &&
            source &&
            source.getAttribute("role") === "button"
        );
        statusElement.classList.toggle(
            "modern-player-status-action",
            interactive
        );
        if (interactive) {
            statusElement.setAttribute("role", "button");
            statusElement.tabIndex = 0;
        } else {
            statusElement.removeAttribute("role");
            statusElement.removeAttribute("tabindex");
        }
        if (group === "status" && !interactive) {
            group = "timeline";
            if (hadFocus) setGroup("actions");
        }
    }
    function syncVisibility(): void {
        if (!active) return;
        var visible = infoVisible() && !screenOpen() && !modalOpen();
        if (visible === opened) {
            if (opened) render();
            return;
        }
        opened = visible;
        if (!root) return;
        if (visible) {
            root.removeAttribute("hidden");
            root.setAttribute("aria-hidden", "false");
            pageRoot().classList.add("modern-player-open");
            mountProgress();
            render();
            if (interactive && !editingTarget(w.document.activeElement))
                setGroup("timeline");
            if (!ticker)
                ticker = w.setInterval(function (): void {
                    if (opened) render();
                }, 500);
        } else {
            if (!modalOpen()) infoReturn = null;
            desktopControls = tabIntent = false;
            root.setAttribute("hidden", "hidden");
            root.setAttribute("aria-hidden", "true");
            pageRoot().classList.remove("modern-player-open");
            if (ticker) w.clearInterval(ticker);
            ticker = null;
            if (
                w.document.activeElement &&
                root.contains(w.document.activeElement)
            )
                (w.document.activeElement as HTMLElement).blur();
        }
    }
    function schedule(): void {
        if (!active || scheduled) return;
        scheduled = w.setTimeout(function (): void {
            scheduled = null;
            syncVisibility();
        }, 0);
    }
    function observe(): void {
        if (observer || !w.MutationObserver) {
            if (!observer) {
                // Older engines cannot observe the shared footer; the ticker
                // still repaints while it is visible.
                schedule();
            }
            return;
        }
        var next = new w.MutationObserver(function (): void {
            schedule();
        });
        observer = next;
        ["info1", "dialogbox", "numprog", "listPopUp"].forEach(function (
            id: string
        ): void {
            var element = w.document.getElementById(id);
            if (element)
                next.observe(element, {
                    attributes: true,
                    characterData: true,
                    childList: true,
                    subtree: true,
                });
        });
    }
    function activate(): void {
        if (active) return;
        active = true;
        buildPanel();
        pageRoot().classList.add("modern-player-ready");
        observe();
        w.addEventListener("keydown", onKeydown, true);
        w.addEventListener("click", onClick, true);
        mountProgress();
        syncVisibility();
    }
    function deactivate(): void {
        if (!active) return;
        active = false;
        opened = false;
        renderedPlayback = null;
        infoReturn = null;
        desktopControls = tabIntent = false;
        favoriteRevision++;
        favoriteBusy = favoriteReading = false;
        favorite = null;
        favoriteSequence = null;
        favoriteChecked = 0;
        if (scheduled) w.clearTimeout(scheduled);
        scheduled = null;
        if (ticker) w.clearInterval(ticker);
        ticker = null;
        if (observer) observer.disconnect();
        observer = null;
        w.removeEventListener("keydown", onKeydown, true);
        w.removeEventListener("click", onClick, true);
        restoreProgress();
        if (root && root.parentNode) root.parentNode.removeChild(root);
        pageRoot().classList.remove(
            "modern-player-ready",
            "modern-player-open"
        );
        root = panel = null;
        titleElement =
            kickerElement =
            metaElement =
            summaryElement =
            nextElement =
            statusElement =
            elapsedElement =
            remainingElement =
            trackSlot =
            timelineElement =
            rail =
                null;
        infoButton = null;
        actions = [];
        iconCache = {};
    }
    function refresh(): void {
        var wanted = enabled() && !kioskBlocked();
        if (wanted && !active) activate();
        else if (!wanted && active) deactivate();
        else if (active) syncVisibility();
    }
    return {
        destroy: deactivate,
        handleKey: onKeydown,
        refresh: refresh,
        setInteractive: setInteractive,
        state: function (): any {
            return {
                active: active,
                desktopControls: desktopControls,
                group: group,
                interactive: interactive,
                open: opened,
                railFocus: railFocus,
            };
        },
        sync: function (): void {
            syncVisibility();
            if (opened) render();
        },
    };
}
(window as any).__ottModernPlayerFactory = createModernPlayer;
