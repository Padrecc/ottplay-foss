# Changelog

## [1.2.0] - Unreleased

### Changed

- chore(deps): update npm-lockfile (#1419)
- ci: render the toolkit pin at 6b70855d (#1420)
- chore(release): render direct stable toolkit (#1418)
- fix(release): render the toolkit setup-step early-start tolerance (#1417)
- fix(playback): hide stale video frame while a new stream loads (#1416)
- test(local): give Windows background filesystem waits more headroom (#1415)
- fix(m3u): give hosted playlists a 30s direct fetch timeout (#1414)

### Upgrade

TODO(release-owner)

### Security

TODO(release-owner)

## [1.1.82] - 2026-12-28

### Changed

- No commit has merged since `v1.1.81` was published.

### Upgrade

- No settings or storage migration is required. Live HLS playback now keeps the current hls.js engine and its buffer playing when a live playlist is momentarily unchanged, nudging only the playlist reload within a bounded grace before resetting; a reset after shown playback starts closer to the live edge, and the webOS pre-start buffer now applies to every live hls.js stream regardless of URL suffix. The test dependencies in `requirements-test.in` and `requirements-test.txt` are refreshed; existing playlists, provider settings and archives keep their format.

### Security

- No new external service or credential storage is introduced. The change is playback-only: hls.js live playlist handling and live HLS detection by the selected engine instead of the URL suffix.
- The classic bundle size budget is adjusted for the measured growth of the live playlist handling.

## [1.1.81] - 2026-12-27

### Changed

- ci: render the toolkit pin at ff76c053 (#1390)
- feat(core): consume canonical app contracts and shared-core domains (#1389)
- chore(deps): update npm-lockfile (#1380)
- tests: assert the macOS lane keeps its gate queue position (#1388)
- ci: render the toolkit pin at 20b6abe6 (#1387)
- ci: render the toolkit pin at 7bfbe9d9 (#1386)
- ci: render the toolkit pin at 909a3f8a (#1385)
- ci: run Swift CodeQL analysis on macos-15-intel (#1382)
- ci: run release macOS jobs on macos-15-intel (#1381)
- fix(playback): omit the notice for a zero seek offset (#1379)
- fix(core): keep the declared header cost inside the classic size budget (#1375)
- test(windows): retry a stalled CDP attach in the video geometry check (#1374)
- fix(core): carry declared playlist headers through the native relay (#1373)
- test(windows): accept the native relay and name the failing geometry (#1371)
- guard: declare the vendored agent instruction file this tree cannot remove (#1370)
- test(core): repair native relay fixtures and isolate Sonar coverage (#1368)
- style(tests): format PiP relay tests
- chore(size): budget PiP hls.js relay growth
- fix(pip): relay HTTP hls.js playlists through native transport
- chore(size): budget HTTP hls.js relay growth
- fix(core): cancel hls.js relay on detach and cover HTTP relay
- fix(core): relay hls.js HTTP playlists through native transport
- chore(deps): update npm-lockfile (#1366)
- ci: render the toolkit pin at 231c9f82 (#1367)
- fix(access): require the parental code for provider playlist editors (#1365)
- ci: render the toolkit pin at 15f3990e (#1363)
- ci: render the toolkit pin at d6d58413 (#1362)
- chore(deps): update npm-lockfile (#1359)
- ci: render the toolkit pin at e85d150a (#1358)
- chore(deps): update npm-lockfile (#1357)
- ci: render the toolkit pin at f10f62fe (#1355)
- chore(size): cover archive playlist and pause-order growth
- fix(tvteam): finalize archive playlist continuation checks
- fix(tvteam): keep archive rewinds playing past the end of a finite playlist
- fix(playback): pause the live decoder before retargeting to archive
- fix: support DRM playlists and XZ EPG, stabilize multiview (#1349)
- chore(deps): update github actions and reusable workflows (#1346)
- fix: resolve Sonar findings in Tizen device and core playback
- chore: prepare release 1.1.79
- fix(scorecard): use the bot token for check-suite queries
- fix(tizen): release registered long-press aliases when disabling
- ci: allow unsigned contributor commits
- ci: render the toolkit pin at e8b0536b (#1341)
- fix(settings): save the native text editor with Play/Pause
- chore(deps): update application dependencies (#1336)
- fix(tizen): resolve long-press key names from the TV's supported keys
- fix(tizen): register long-press keys only while no-number mode is on (#1330)
- chore(deps): update application dependencies (#1333)
- fix(release): verify single-source inputs in the macOS server producer (#1335)
- fix(android): keep API 22 CoordinatorLayout on 1.3.0 (#1334)
- fix(android): declare the Cordova plugins hook the Capacitor 9 template expects (#1331)
- fix(linux): re-pin the Noble playback compat build to 1.24.2-1ubuntu0.9 (#1332)
- chore: prepare release 1.1.78 (#1329)
- fix(playback): recreate the live HLS engine when the playlist resets (#1306)
- chore(deps): update application dependencies (#1310)
- fix(tizen): map Smart Remote long presses to TOOLS and audio (#1327)
- fix(ios): build with the deployment target Capacitor 9 requires (#1328)
- ci: render the toolkit pin at cb4d137b (#1326)
- ci: render the toolkit pin at f54b96a9 (#1323)
- ci: render the toolkit pin at 16fa162d (#1322)
- and 1933 further commit(s) between `v1.1.80` and the default branch.

### Upgrade

- No settings or storage migration is required. The vendored shared core is refreshed from ottplay-core v0.1.7, which carries the canonical app contracts and shared-core domains; existing playlists, provider settings and archives keep their format.

### Security

- Protect Settings now requires the parental code before opening the provider playlist and account editors (m3u, Stalker, Xtream, Plex, VPortal, Torrent, Edem and others), which previously opened from the main menu without it.
- No new external service or credential storage is introduced. Playlist request headers declared in a playlist are applied by the native loopback relay to that session's upstream requests only; the relay keeps its reviewed header set and its own cookie jar.

## [1.1.80] - 2026-12-20

### Changes

- Support ClearKey DRM in M3U playlists through the current
  `#KODIPROP:inputstream.adaptive.drm` JSON format and the
  `inputstream.adaptive.drm_legacy` format, including per-entry HTTP headers.
  ClearKey playback requires Shaka mode; native HTML5 playback cannot apply
  ClearKey or custom request headers. Browser engines also cannot override the
  forbidden `Origin` and `Referer` headers, and playback logs a warning when a
  playlist requests them.
- Support XZ-compressed XMLTV EPG sources in the Rust guide core and server and
  in the hosted browser EPG worker. The hosted server stores an accepted XZ
  feed in its gzip-compatible disk cache form so older servers can still restore
  the snapshot after a rollback.
- Fix clocked multiview decoder stalls with FFmpeg 9.1 muxers by draining
  blocked output pipes while keeping clock pacing and reporting a specific
  terminal failure.
- Pin the Android Kotlin Gradle plugin to 2.4.21 and bound Renovate updates
  below the CodeQL Kotlin extractor ceiling.

### Upgrade

- No settings or storage migration is required.

### Security

- No new external service or credential storage is introduced. ClearKey DRM
  metadata is parsed with bounded input and exposed only to playback.

## [1.1.79] - 2026-12-20

### Changes

- Fix saving the playlist URL and other text fields in the Samsung Tizen native
  editor. Play/Pause and the combined Play/Pause key now save from anywhere in
  the editor, Enter saves after system keyboard entry, the Set control shows its
  Play/Pause badge and focus ring, and named media keys map to the configured TV
  codes without treating a typed `p` as a save.
- Fix Tizen long-press key registration when firmware reports the "123" and
  Mute keys under different names, and release the registered aliases when
  "Remote (no number buttons)" is disabled.

### Upgrade

- No settings or storage migration is required.

### Security

- Allow unsigned contributor commits by removing the commit-signature gate and
  its required ruleset rule.
- Use the existing bot token for Scorecard check-suite queries so third-party
  apps with organization IP allow lists no longer fail the SAST and CI-Tests
  checks.

## [1.1.78] - 2026-12-17

### Changes

- Fix live channels stopping every few minutes when the provider restarts its
  stream. When hls.js rejects a live playlist update because the stream reset
  its media sequence, stopped advancing or became empty, the player now
  recreates the engine at the live edge within a bounded retry budget instead
  of leaving playback idle. Archive playback keeps its existing resume
  behaviour, and the retry budget renews after a healthy playback window.
- Refresh the bundled hls.js runtime to 1.7.5 to match the locked dependency.

### Upgrade

- No settings or storage migration is required. The live reset recovery works
  with the default settings and needs no live recovery configuration.

### Security

- No new transport, permission or credential surface. The change only adjusts
  local playback retry state and refreshes the bundled hls.js release.

## [1.1.77] - 2026-12-14

### Changes

- Fix repeated playback of the first live buffer on LG webOS. The first-frame
  start gate now has a six-second deadline, in-place live recovery resumes from
  the shown position instead of re-applying the live sync point, and a fresh
  hls.js load after a visible native start stays one target duration behind the
  live edge instead of two.

### Upgrade

- No settings or storage migration is required.

### Security

- No new transport, permission or credential surface. The change only adjusts
  local playback timing and recovery state.

## [1.1.76] - 2026-12-11

### Changes

- Add the Samsung Tizen setting "Use TV volume control", enabled by default on
  Tizen and off elsewhere. When enabled and the TV's volume control is
  available, the player reads and sets the TV's own volume and mute state,
  keeps the video element at 100%, leaves the volume keys and on-screen display
  to Samsung, and no longer changes the TV volume on channel switches. The
  previous player volume and overlay return when the setting is off or the TV
  volume control is unavailable or fails.

- Browse Modern media catalogues in separate category rows with keyboard,
  mouse-wheel and touch navigation. Preserve the selected occurrence and
  existing playback actions while rendering only a bounded window of cards.
- Render provider descriptions with the existing safe formatting rules instead
  of displaying literal markup in the Modern hero.
  Show the VPortal synopsis in the preview while preserving full details.
- Load HTTP-only posters through bounded native or local transports and explicit
  hosted image mappings without relaxing transport security.

- Keep the Modern playback panel translucent with default and custom colours,
  without dimming its text, icons or controls.

- Align Modern playback with the native LG bottom-sheet layout, current-item
  information and explicit control focus. Preserve PC playback shortcuts,
  shared Favorites and track selection across web, Tauri and Capacitor.

- Add client-wide interface colors with nine roles, a 32-color palette, five
  schemes and exact HEX/RGB/HSV input. Preview changes in the editor, apply them
  to the settings draft and save them across restarts; retain inherited theme
  colors, cancellation, reset and backup behavior in Classic and Modern views.

- Fix a use-after-free in the Linux desktop media-controls executor during
  shutdown by updating async-executor to 1.14.1. Preserve the existing Tauri
  and D-Bus integration and all other locked dependency versions.

- Add an on-demand native media companion for ordinary BitTorrent file playback
  and packaged QuickJS source resolvers. Desktop players start their own private
  service; other clients can use an explicitly configured OTT server endpoint.
  Keep viewer leases independent, bound cache and execution resources, support
  byte-range seeking, and cancel work on source changes, standby and page exit.
  Load the shared controls only when needed and preserve existing Local sources.
- Add an optional Modern interface with poster grids for media and spacious TV
  rows. Keep Classic as the default, share playback, categories and Favorites,
  and switch views from Interface settings or the remote `interfaceMode`
  setting. Load the renderer only when requested, retain keyboard and touch
  navigation, and fall back to Classic if the renderer is unavailable.

- Avoid repeated network metadata checks while scanning native Local folders.
  Reuse validated legacy records and no-follow enumeration types for known
  files, retain unavailable IDs, and reject changed or incomplete directories.
  Keep full original-file validation before serving and preferred playback;
  preserve cancellation and independent selected-folder completion.

- Let Local folder playback finish scanning its selected source independently
  of other connected folders. Keep source registration responsive during large
  library scans, preserve complete-folder shuffle on reload, and prevent stale
  or cancelled requests from replacing newer catalog state.

- Keep plain desktop Left/Right arrows on volume control while a remote Plex
  queue loads or recovers. Preserve modifier-arrow seeking, Up/Down queue
  navigation, and television remote mappings.
- Allow touchscreen browsers to drag and flick through channel and settings
  lists across page boundaries. Preserve browser click selection, native tap
  activation, mouse-wheel navigation and remote-control behavior.
- Add opt-in recovery for a main live stream that stops advancing without a
  fatal error: 0–5 attempts, 10/15/20/30-second deadlines and a countdown OSD.
  Keep it disabled by default, preserve engine/kiosk recovery ownership and
  exclude archive/VOD and intentional pause. The OSD yields playback-feedback
  presentation without changing its deadlines or terminal decisions.
- Add explicitly selected version 3 HLS diagnostics for initial/current buffer
  policy, observed cap changes, error-action metadata and fragment/part flags.
  Distinguish mutable statistics from network retries, keep unavailable causes
  unknown, and preserve existing capture versions and collection limits.
- Reduce repeated catalogue work while restoring large playback histories,
  publishing VPortal category updates, and listing local media on the Rust
  server and Android. Preserve ordering, source availability and profile data;
  remove an unused remote-dispatch policy helper. Add deterministic regressions
  for large catalogues and scan-local availability updates.


- Avoid rebuilding unchanged video resolution and bitrate text each second or
  while the footer is hidden. Refresh it immediately when the footer opens,
  while keeping bitrate sampling and playback status active.
- Send Plex H.264 files explicitly identified as High 10 or greater than 8-bit
  through compatible HLS negotiation in Automatic mode. Preserve ordinary and
  incomplete AVC metadata handling and the explicit Original file preference.
- Save VPortal and Plex video progress alongside the channel selection during
  playback, so reopening the player restores the selected film and its saved
  position across the shared TV, browser and native player builds.
- Add explicitly started, bounded performance captures with playback/HLS timing,
  buffer ranges, optional event-loop observations and content-free notification
  correlation. Keep the diagnostic scheduling timer off outside the capture.
  Add typed notification-policy revisions for safe A–B–A restoration, and retain
  older debug capability compatibility while exposing version 3 attempts.
- Let updated remote clients play or preview the first 500 items of a larger
  Plex library and report the limit explicitly. Shuffle applies to those
  selected items; legacy clients and invalid or incomplete responses retain
  their previous behavior.
- Expose native and in-band HLS caption tracks in the subtitle menu, retain
  explicit selections including Off, and keep preview track ownership isolated.
- Add subtitle font, size, text colour, outline and background controls using
  the standard settings interface. Load the editor on demand and preserve cue
  positioning, timing and profile backup compatibility.
- Animate notification banners from the right with a vertical reveal, then
  gradually fade after a half-second hold and exit to the right. Preserve
  configured background opacity, expiry deadlines and reduced-motion settings.
- Match native LG notification badges with a twelve-dot activity ring around
  the stationary severity glyph. Preserve badge colors, fading and seek refresh;
  keep the ring static in reduced-motion and low-memory/low-core modes.

- Treat unknown or unbounded media duration as unavailable diagnostic metadata,
  preserving valid playback-progress evidence for the main and PiP streams.
  Keep rejecting invalid clocks, positions, identities and malformed durations.
- Clear obsolete stream timeout feedback when video actually advances. Keep
  status in the existing metadata line and allow normal footer auto-hide.
- Install independent macOS instance apps so the default player can reopen
  while other instances remain running. Preserve existing ports and WebKit
  profiles, with reviewed migration and rollback before replacing the copies.

- Update Tokio to 1.53.3 in the application, fuzz and updater-regression lockfiles
  to address RUSTSEC-2026-0386 without changing unrelated dependency selections.

- Extend the footer timeline click/touch target upward by half its height without changing its appearance; nearby timeline clicks seek instead of expanding programme information.

- Keep cumulative Ctrl/Alt/Command-arrow seek feedback across 500 ms transport batches. A valid external seek cancels earlier pending keyboard work and supplies the next seek base; rejected requests leave pending work intact. Preserve finite-media seek feedback and pending offsets when background catalog publication replaces only list containers.

- Open Plex and VPortal directly as complete TV-style channel catalogs. Use
  Category selection to filter by library, folder, series and nested sections;
  All includes each video once. Preserve playback while remaining categories
  arrive in the background, and retain existing profile credentials and kiosks.
- Expose bounded, source-bound category browsing and video selection to remote
  control clients without changing legacy channel numbering or current playback
  when merely selecting a browsing category.

- Wake Standby from a local click, tap or key press. Consume the wake gesture
  without changing the channel or volume, while preserving native wake ordering
  and kiosk restrictions.

- Keep waiting for a large browser folder's initial directory batch instead of
  expiring after 60 seconds. Show the picker, enumeration and metadata phases
  with discovered-entry and playable-video counts; preserve immediate cancel
  and bounded metadata reads.

- Start browser Add folder/Add files playback from the first readable video
  instead of waiting for the whole source to scan. Report progress, bound stalled
  reads, and ignore cancelled or superseded picker results without copying media.
  Prioritize newly selected sources through the playback handoff so a stalled
  old folder cannot block the new video.

- Retain a Local video's stable group identity for the next-file footer,
  automatic completion and saved playback. Reordering groups cannot select a
  different group's video; deleting the playing group clears its successor
  while preserving the current file's information.

- Show the playing folder or collection in the finite-media footer, with current
  and next file titles below it. Display actual playback-start time and the next
  item's estimated start time instead of elapsed minutes, across Local videos,
  Plex and VPortal in all player builds.

- Advance Local videos to the next file after playback ends, honoring playlist order, repeat and kiosk pinning. Populate the standard local-media footer instead of leaving it blank or retaining television programme details.

- When a valid interface language is already loaded, resume the configured provider and channel after repeated standby/go without reopening language settings. Retain the resolved system language and original popup menu, including hidden provider settings, and ignore stale language callbacks from an earlier startup. Avoid duplicate playback listeners and polling timers, and bound Tauri update checks. Cancel local metadata scans and abandoned media requests between filesystem operations while keeping in-flight reads counted until they actually finish.

- Make remote standby/go suspend playback, provider requests, local scans and EPG work while keeping control connected. Persist the device-local state across reload, block late playback and kiosk watchdog recovery until go, and expose actual background drain status. Allow authenticated standby/go with kiosk/settings locks while retaining other lifecycle restrictions.

- Remove VPortal setup, catalog loading and remote settings from M3U profiles. Use the standalone VPortal provider for the full portal catalog, filtered through Category selection; stored legacy device values are preserved but inactive. M3U remote metadata and settings comparisons now cover only TV settings.

- Project all accessible Plex videos/music and the standalone VPortal catalog into the standard channel playlist, with library/folder/series filters in Category selection. Start from the first usable batch, append remaining videos without restarting playback, and ignore results from cancelled loads.
- Update an already open channel list as background batches arrive, preserving the focused item and any active dialog or search.
- Resolve channel-backed media with the existing loading dialog, authentication and watch history. Keep file navigation aligned with the current channel order, including after shuffle or background additions.
- Keep VPortal direct-file identities stable when signed URLs rotate, and refresh the playback URL before selection or repeat.
- Close the owned loading dialog after a VPortal resolution failure so the same item can be retried; ignore cancelled and superseded replies.
- Put media playlist repeat in channel-list Actions; reuse existing search, Shuffle and Reset order instead of a separate media browser during normal playback.
- Apply repeat changes to a pending next-file transition without leaving playback stopped, and open All rather than an empty Favorites category when the saved media file is missing.
- Include tracks from selected Plex music libraries in the standard playlist.
- Keep Local videos Up/Down mapped to previous/next file after finite-media detection, while respecting custom key mappings and open menus.
- Resume the exact selected Local videos file at its saved playback position after Q, page closure, or native app exit. Capture the decoder clock before exit/stop; keep completed files and explicit channel changes starting at zero.

- Name the web distribution checksum `ottplay-foss-dist.tar.gz.sha256` instead of
  the generic `checksums.txt`, so the file states the archive it verifies. The
  digest and its format are unchanged; a local rebuild removes the retired name.

### Upgrade

- No settings or storage migration is required. Existing Samsung Tizen
  installations get **Interface settings → Use TV volume control** enabled by
  default; turn it off to return to the player volume bar and mute overlay.
  The signing certificate of a locally built WGT must allow the
  `http://tizen.org/privilege/tv.audio` privilege.

### Security

- No new transport, credential or storage surface. The Tizen package declares
  the `tv.audio` privilege and loads Samsung's own `$WEBAPIS/webapis/webapis.js`
  next to the existing `internet` and `tv.inputdevice` privileges. Volume,
  mute and key registration fall back to the previous local behavior when the
  TV audio API is missing, disabled or fails.

## [1.1.75] - 2026-12-09

### Changes

- Replace the debug HUD with an on-screen Stats for nerds panel across the
  shared web, desktop and mobile players. Keep the existing debug toggle,
  redaction and diagnostics behavior while showing structured playback stats
  and small bandwidth/buffer graphs.
- Render the Home screen as a settings list sheet.

### Upgrade

- No settings or storage migration is required.

### Security

- No new transport, permission or credential surface. The on-screen stats
  panel uses the existing local debug diagnostics and redaction rules.

## [1.1.74] - 2026-12-05

### Changes

- Serve independent Home Assistant player instances from one embed host, with
  credentials kept out of the browser and stream URLs absent from the panel.
- Pin the player container to the FFmpeg 8 line. The Alpine 3.25 `ffmpeg`
  package is 9.1, whose muxer interleaving deadlocks the clocked multiview
  decoder, so the image installs `ffmpeg8` and keeps the documented
  `/usr/bin/ffmpeg` paths.
- Pin the macOS multiview qualification to `ffmpeg@8` instead of trusting the
  runner's preinstalled binary, so a Homebrew formula bump cannot silently
  change the tested tool version.
- Build the encoder helpers on Windows by gating the capture-selection helper
  and the encoder argument helper with the callers that actually reach them.

### Upgrade

- No settings or storage migration is required. The container keeps the same
  `/usr/bin/ffmpeg` and `/usr/bin/ffprobe` paths that operator configurations
  already reference.

### Security

- No new transport, permission or credential surface. The container change
  only selects a different FFmpeg package from the same signed Alpine
  repository.

## [1.1.73] - 2026-11-23

### Changes

- Keep the Classic and Modern footer on screen when its own bottom band is
  clicked, and show it again after switching to the next or previous channel.
  Both views now share one pointer band instead of deriving separate geometry.

### Upgrade

- No settings or storage migration is required. Classic remains the default
  interface and Modern reads the same stored preference as before.

### Security

- No new transport, permission or credential surface. The footer band only
  reads the channel and programme values the player already renders.

## [1.1.72] - 2026-11-17

### Changes

- Configure Shuffle and Repeat for dropped media independently of the Local
  library. Play dropped playlists of up to 20,000 entries.
- Resume an interrupted direct HTTP(S) file from its playback position when its
  media server comes back online. Keep the dropped queue and playback order.

### Upgrade

- Use a reachable HTTPS media origin with byte-range support when playing
  remote files through the hosted player.

### Security

- Recovery reopens the current media URL from the user's drop. The player
  limits local-file grants to 128 and checks playlist sizes before admission.

## [1.1.71] - 2026-11-12

### Changes

- Keep the Windows Tauri media element on a stable full-plane box with native
  Fit/Fill, instead of changing from percentage containment to pixel-sized fill
  when decoder metadata arrives. Preserve the explicit WKWebView sizing path,
  channel-list previews and zoom.
- Exercise real native channel changes without a preparatory layout reset,
  including the reported near-ratio sizes and HLS.js/MSE playback.
- Capture bounded Linux Firefox crash signatures without publishing process
  memory or relaxing the original browser acceptance scenarios.
- Recover browser evidence uploads within the same job and attempt only after
  verifying the complete downloaded artifact against the unchanged local files.
- Cross-build the Apple Silicon desktop and server packages on an Intel macOS
  runner while preserving ARM64 targets, signatures and release provenance.
- Qualify the Windows playback fix with Windows native and browser acceptance,
  while building every platform package and retaining shared, security and fuzz
  checks. Report omitted platforms explicitly instead of claiming full coverage.
- Pin current EPG comparisons to Unicode 17 case folding and update the release
  downloader and controller test compilers to Go 1.27.4.
- Reconcile video geometry after playback starts using two layout frames and a
  bounded fallback deadline. Keep the current Fit/Fill, zoom and channel-list
  preview while retiring work from replaced media or sources.
- Share guarded metadata and intrinsic-size updates. Resizing a viewport updates
  its video geometry without repeating a device fullscreen transition.
- Complete production-function fixture coverage and record the canonical
  compressed cost of the new layout lifecycle once per payload.

### Upgrade

Install the native package or deploy the web assets, then restart or reload the
player. Existing profiles, Favorites, Local sources and playback settings are
preserved.

### Known issues

The reporter confirmed that the native Windows first-picture defect (#1132)
persists in 1.1.71-beta.4. The stable-plane change is a new candidate requiring
acceptance on that affected Windows setup; successful automated tests do not
establish that the Windows compositor defect is resolved. Browser Local permission
queries (#1004) and the historical Firefox 153 Video.js teardown crash (#1005)
remain under investigation.

### Security

Retain the signed Noble playback source and exact host/plugin qualification
introduced in 1.1.70, together with the existing source-ownership, credential
storage and remote-control authorization checks.

## [1.1.70] - 2026-11-10

### Changes

- Keep new streams full-sized while frame dimensions arrive, and refresh
  Fit/Fill geometry and saved zoom when the decoder changes resolution.
  Preserve letterboxing, crop settings and the smaller channel-list preview.
- Refresh the shared media core, Shaka playback runtime and locked frontend
  tooling. Keep generated runtime metadata and third-party notices consistent
  with the shipped dependencies.
- Update the pinned shared CI and release workflows together with their policy.
  Document the initial picture sizing behavior in all supported manual languages.
- Run native UI CSP checks in a separate bounded CI job against the exact
  built assets, leaving enough of the build budget for packaging without
  reducing browser coverage or changing test deadlines.

### Upgrade

Install the native package or deploy the web assets, then restart or reload the
player. Existing profiles, Favorites, Local sources and playback settings are
preserved. No profile conversion or new configuration is required.

### Known issues

Native permission queries after a browser Local profile reopen (#1004) and the
historical Firefox 153 Video.js teardown crash (#1005) remain under investigation.
The initial sizing regression has automated coverage; reproduction of the
original first-frame symptom on a native Windows Tauri device is not claimed.

### Security

Refresh the app-private Noble playback recipe to Ubuntu security source
`1.24.2-1ubuntu0.6`, retaining all 16 distribution patches, including the
CVE-2026-111183 audio-channel fix. Verify both AMD64 and ARM64 host/plugin
identities against signed archive indexes; preserve exact-version rejection,
ABI/hardening, linkage and stream-synchronizer regression checks.

Existing source ownership, credential storage and remote-control authorization
checks remain in place. This release does not change their permission model.

## [1.1.69] - 2026-11-09

### Changes

- Avoid the bright white startup surface on Windows. Restore saved window
  geometry before revealing the player, follow external-page redirects and
  recover from interrupted or failed navigation with a bounded fallback.
- Simplify Edem/iLook access settings with the provider-owned stream endpoint.
  Keep access-key settings reachable when credentials are missing or playlist
  loading fails; retain error feedback and skip blank menu rows with arrow keys.
- Preserve merge identity and respect withdrawn automatic-merge requests.
  Refresh the pinned shared CI/release workflows and keep the fuzz workflow,
  runtime and release policy on the same revision.

### Upgrade

Install the new native package or deploy the web build, then restart or refresh
that player. Existing profiles, Favorites, Local sources and playback settings
are preserved. Edem/iLook no longer requires a Channel link: saved legacy host
values are ignored in favor of the built-in endpoint. Remote integrations should
stop writing `edemCdn`; `edemKey`, `edemList` and `edemPortal` remain supported.

### Security

No new remote-control permissions or authentication bypasses are introduced.
Existing credential storage, input validation and owner checks remain in place;
keep access keys and private profile exports confidential. No security
vulnerability fix is claimed for this release.

## [1.1.68] - Development line

### Changes

- Add an opt-in **Resume archive after restart** preference, disabled by
  default. Start live TV unless enabled; resume valid archive bookmarks without
  a confirmation popup while retaining parental checks and movie/file resume.
- Show one compact seek notification per gesture, update it in place, and add
  a **Seek notifications** preference in Interface settings and remote settings.
- Keep the first live-to-archive seek on that same notification without a
  second message when the stream opens. Display whole-second offsets and renew
  the existing banner's full lifetime after each repeated seek.
- Return to live playback when the current channel is selected again from an
  archive, while preserving ordinary live-channel and finite-media behavior.
- Retry an initial HLS manifest failure through the existing bounded source
  recovery path instead of trying to restart a manifest that never loaded.
- Keep desktop drag chrome transparent and behind playback diagnostics so
  capture controls remain visible and clickable.
- Retain transition evidence and add bounded, failure-only local-source scan
  diagnostics. These changes do not claim to fix the scan timeout itself.

### Upgrade

Update native players and deploy the web build, then restart or refresh the
affected player. Existing profiles, Favorites, Local sources and saved player
settings are preserved; no configuration migration is required.

### Security

No security vulnerability fix is claimed for this release. Existing source
validation and remote-control authorization remain unchanged. The new scan
timeout diagnostic excludes paths, source IDs, raw errors and catalog data.

## [1.1.67] - Development line

- Return to the live stream when selecting the same channel from the channel
  list during archive playback.
- Avoid prefetching directory entries when checking whether a native Local
  folder is available. Keep the existing source checks, cancellation and
  timeout behavior, and retain ownership until the directory has closed.
- Restore the destination marker and time on the playback timeline while
  choosing a seek offset, including archive and finite media. Keep cancellation
  and source changes from leaving a stale preview.
- Extend failure-only browser file-handle diagnostics with identity checks in
  both directions within the existing time limit. Permission decisions and
  failure results remain unchanged; the underlying timeout is still under
  investigation.
- Keep the full information-panel clock visible beside the audio-track
  indicator across font scales and screen sizes.
- Apply Show list separators to Menu, Settings, Recordings and shared lists
  in Classic and Modern, preserving focus and row geometry.
- Hide the archive keyboard hint when the EPG Archive label is disabled,
  without changing archive playback.

### Upgrade

Update and restart native players and OTT servers to use the new folder check.
Refresh an open browser player after deploying the web build. Existing profiles,
Favorites and Local folder bindings are preserved; no reimport is required.

### Security

This update does not change file permissions or grant new folder access.
Existing source validation and cancellation checks remain in place. Browser
identity diagnostics run only after a failure and do not grant permissions or
replace the original failure result.

## [1.1.66] - Development line

- Account for the final interface fixes in Classic bundle limits. The initial
  measurement omitted the color-picker Enter/focus and folder-cache changes,
  leaving too little of the existing headroom for the beta release identity.
  Preserve the previous measured headroom without adding extra reserve.

### Changes

- Enable native 16:9 window constraints on Linux X11 while retaining current
  size bounds and suspending the constraint in fixed window states. Enabling
  or restoring it may immediately adjust the window size; disabling it does
  not request a resize. Wayland continues to report the control as unavailable.
- Apply explicit window-aspect changes before loading a saved default, so a
  first disable request cannot briefly enable the constraint. Preserve a
  confirmed native change if saving its preference fails and report the error.
- Preserve the original macOS window size when Zoom is followed by fullscreen
  and restore. Keep fullscreen commands isolated to the main window so PiP
  cannot alter its saved geometry or aspect-lock state.
- Verify Windows startup geometry before applying saved aspect-lock settings,
  including independent launches with the setting enabled and disabled.
- Reused the live local-folder handle when saving the startup cache while preserving source generation checks.
- Fixed Enter confirmation and focus restoration in EPG and Classic color pickers.
- Show confirmed native window state in Interface settings. Keep the current
  indicator until a change is acknowledged, report unavailable controls, and
  ignore replies that belong to an older settings page or request.
- Enable the native 16:9 window lock by default when no preference is saved.
  Preserve an explicitly saved enabled or disabled preference.
- Restore all three Classic interface color pickers with color swatches,
  consistent HSV previews, and working Set, Save and Cancel actions. Localize
  the Sleep Off choice and the additional control labels.
- Use one notification renderer for local and remote notices. Slide banners in
  and out, fade the surface, text and icon together, and smoothly collapse the
  measured heading while retaining the message. Preserve notification lifetimes,
  reduced-motion behavior and cleanup when playback enters standby or the
  display is suspended.

### Upgrade

- Existing profiles, Favorites and saved interface preferences are retained.
  Only instances without a saved aspect-lock preference adopt the 16:9 default;
  an explicitly saved off setting stays off.
- Shared interface changes apply to the web player, OTTserver, Tauri and
  Capacitor. The native window default applies to Tauri; this release does not
  establish additional physical-device compatibility.

### Security

- No security vulnerability fix is claimed for this release. Local notification
  messages continue to render as plain text, and existing remote-control
  authorization requirements remain unchanged.


## [1.1.65] - Development line

- Integrate the experimental native webOS client with progressive Local and
  VPortal catalogues, folder categories and metadata, portable Favorites,
  managed Plex profiles, and individually pinned attached M3U media.
- Preserve source ownership across native playback, remote settings, track
  selection, seeking, cancellation and saved browsing state in Classic and
  Modern. Physical LG playback and device installation remain separately
  qualified; these native changes do not replace the shared web player.
- Verify native build-profile stamps and the corresponding source of linked
  runtime archives. Keep release notes and generated package audits consistent.
- Align dependency-check fixtures with their current build inputs and record
  original and measured baseline trees in native build comparisons.
- Start inspected native Local videos without an audio track through the
  video-only pipeline, retaining their video parameters and clearing audio
  state left by the previous file.
- Accept richer VPortal descriptions and posters from later catalogue pages
  while preserving the original source identity and rejecting conflicting
  playback links before publishing their folder entries.

### Upgrade

- Existing profiles, Favorites and playback settings are retained. This 1.1.65
  development line does not require migrating from the shared web player to the
  experimental native webOS client.
- Native installation and physical LG playback require separate qualification;
  software CI does not establish device compatibility.

### Security

- Native package checks validate the actual archive members against bundled
  library notices and bind linked dependencies to their corresponding source.
- Native build validation rejects unclassified archives and malformed or unknown
  build-configuration stamps rather than accepting incomplete provenance.

## [1.1.64] - 2026-11-04

### Changes

- Restore each desktop instance's saved Always on top preference at startup.
  Save only a native-confirmed change, including turning it off; instances keep
  separate preferences. A missing or invalid preference defaults to off.
- Add independent Channel list settings for hiding the virtual All and Favorites
  rows. Both remain visible by default. Preserve catalog identities, saved
  favorites, direct playback commands and visible-row navigation during reloads
  and category changes.
- Apply the selected forward-buffer target to the PiP HLS engine without
  overwriting the main player's buffer cap. The target is not a wait-before-play
  threshold; automatic/native engines retain their own buffering behavior.
- Show the weekday and calendar date in programme-guide rows, including a
  different ending date for programmes crossing midnight. Add an optional
  Archive label and date/time colour; retain the archive action and selection.
- Make full date/time labels use the same selected offset as the player's clock.
  The existing player timezone setting uses a fixed offset; this change does not
  add historical daylight-saving conversion. Stored playback times are unchanged.
- Keep failed TMDb searches and item-detail requests retryable, preserve successful
  empty results and ignore late responses from an earlier selection. Reopen a
  cached empty result when the search is requested again.
- Improve browser-check terminal diagnostics and portable failure reporting.
  Reduce hot polling in the background-work test helper while retaining its
  existing two-second deadline and concurrency checks.

### Upgrade

- Existing profiles, Favorites and playback settings are retained. The new
  category rows and Archive label default to visible; date/time colour inherits
  the current style until changed in Channel list settings.
- Always on top uses instance-local desktop storage. Invalid, linked or non-file
  preference entries are ignored. No automatic native-package installation or
  deployment is enabled by this release.
- Native aspect-ratio locking remains a separate requested feature. The original
  TMDb service failure, intermittent browser permission-query stall and occasional
  background-drain CI timeouts are not claimed resolved by these changes.
- Physical TV/STB firmware, decoders, live streams and device installation require
  separate acceptance; software CI does not establish hardware compatibility.

### Security

- Remove API-key-bearing upstream URLs from TMDb request and response-body error
  messages before they reach server logs or desktop command responses.
- Reject non-regular or symbolic-link desktop preference files before reading
  them, avoiding startup hangs on such entries. Preference directories remain a
  trusted local boundary; this is not a claim of race-proof filesystem isolation.

## [1.1.63] - 2026-11-03

### Changes

- Show fixed playback-volume arrows accurately in PC/PC2 Buttons settings while
  retaining saved TV mappings and editable list navigation.
- Keep Modern player actions reachable and clickable on narrow layouts with long
  translated labels, while preserving their full accessible names.
- Expand the optional Modern interface with Home and Library views, bounded
  media grids, selected-item actions, and shared provider, category and
  Favorites navigation. Classic remains the default.
- Keep fullscreen playback controls consistent across browser, desktop and
  mobile clients, including audio, subtitles, keyboard focus and narrow screens.
- Restore Windows fullscreen and always-on-top controls with native state
  confirmation and explicit window permissions.
- Fix previous-row navigation across list pages, zero-position progress, and
  unavailable playback durations. Preserve focused playback status during updates.
- Correct provider shortcut boundaries and retain measured size limits for
  the main player and optional interface modules.
- Make explicit Local play and shuffle commands use the requested temporary
  selection instead of an old saved-profile cursor or resume position. Preserve
  ordinary saved-profile startup, current-session restart and durable library
  preferences, including compressed storage and concurrent updates.
- Keep a saved Local folder visible as unavailable if it becomes a file or an
  invalid root link, without hiding healthy sources. Advertise progressive Local
  playback only when the existing Tauri backend capability check succeeds.
- Keep optional Local status diagnostics within the request's remaining deadline.
- Report unfinished checks of a selected Local source as `operation_in_progress`
  instead of treating the source as unavailable; preserve existing probe budgets.
- Remove the empty focusable row from first-run setup while retaining settings
  import, manual setup and language navigation.
- Restore the permissions of newly created webOS recovery directories after
  writing their contents, including failure cleanup. Preserve only allowlisted
  identity diagnostic causes while keeping the public error and sensitive-output
  suppression unchanged.
- Extend portable Stalker Favorites regression coverage through the real provider,
  staged transfer and playback-resolution code; live-provider acceptance is separate.
- Document LG Developer Mode setup, installation, recovery and optional wake support.
- Keep publication GET retries bounded, distinguish HTTP denial headers from payload
  text, and release failed response buffers before another attempt. Publication
  writes are not automatically replayed.

### Upgrade

- Install the matching desktop or mobile package, or reload the updated web
  player. Existing profiles, Favorites and playback settings are retained.
- Select Modern in Settings → Interface settings → Interface mode to use the
  new layout. Classic remains available through the same setting.
- Native LG packages and physical-device installation require their own explicit
  acceptance. Source and software tests do not establish device compatibility.

### Security

- Modern actions retain existing kiosk and screen-ownership checks, and
  source descriptions continue to be rendered as text.
- This update preserves provider credentials and does not change remote-control
  authorization or enable automatic native package installation.

## [1.1.62] - 2026-10-30

### Changes

- Add a bundled Samsung Tizen TV WGT with verified release metadata and an
  explicit local signing/install helper. Preserve the TV application context
  for packaged assets and remote input. Family Hub remains a separate browser
  target without a claimed TV WGT installation path.
- Add an installable LG webOS hosted player for Developer Mode and an existing
  Homebrew Channel. Release packages include a verified IPK, checksums and a
  version-pinned Homebrew repository and manifest. The app opens the canonical
  hosted player and requires a network connection.
- Add classic Stalker movies and nested episodes to the normal Channel list,
  categories and global Favorites. Publish live channels first, then discover
  media in the background with bounded requests and current-source validation.
- Add configured hosted Stalker routes and a dedicated relay mode to the Rust
  server. Hosted deployments require the matching server and web updates.
- Preserve Xtream movie, series and episode descriptions in the media details.
- Use optional Android memory classification for subsequent playback engines
  without delaying startup. Show playback failure details on request through
  the compact error indicator, with guarded live-stream retry.
- Require ten continuous seconds of local playback before replenishing retry
  attempts; pauses, seeks and scheduling gaps interrupt that recovery interval.
- Align the updater ZIP dependency and its regression lockfile on 9.1.3.

- Restore Category and Play/Pause navigation from empty and populated Global
  Favorites lists. Preserve Enter selection, Back, configured category shortcuts
  and the current playback while browsing categories.
- Restore the channel list caption, footer and details after adding a channel
  to a category or cancelling the category picker.

### Upgrade

- Install the matching desktop or Android package, or reload the updated hosted
  player. Existing profiles, global Favorites and playback settings are retained.
- Update the Rust server together with the web player when using Stalker media.
  Hosted Stalker playback requires explicitly configured fixed provider routes
  and server-held relay credentials; a web-only deployment does not create them.
- The Android memory hint is optional and requires the updated native package.
  Existing bridges and browser players retain their current fallback behavior.

### Security

- Update the updater ZIP dependency and regression lockfile to 9.1.3.
- The dedicated hosted relay accepts only configured provider endpoints and
  protocol actions, validates per-route credentials and bounds concurrent
  exchanges. Relay credentials remain on the server, outside browser assets.
- Provider changes and retries retain existing access, pause, standby and kiosk
  checks. The update does not enable automatic native package installation.

## [1.1.61] - 2026-10-26

- Publish release assets through their verified draft ID and wait within a
  bounded deadline for GitHub to expose successful release-gate metadata.

- Keep unmodified desktop Up/Down switching Local video files when the video
  element has focus; preserve volume, modified seeking and kiosk/input guards.

- Open Plex library entry points in the standard channel list and remove legacy
  sidebar Shuffle/Repeat controls and the trailing Filter row from Plex lists.
  Preserve category navigation, Actions, remote queue order and repeat policy.

- Allow interface font sizes from 20% to 200%, with 100% as the default.
  Apply changes immediately and preserve the saved size across player reloads
  and provider changes. Resize list pages to keep enlarged text and settings
  actions reachable; preserve independent subtitle appearance and video geometry.
- Fade notification icons together with the banner background while keeping
  message text fully legible until the banner exits.
- Use the primary Ubuntu package mirror for normalization test tools in CI.

### Upgrade

- Install the official package for your platform, or reload the updated hosted
  player. Existing profiles, playback settings and notification preferences are
  preserved; the icon animation follows the existing banner timing.

### Security

- The package download checks, signature verification and player access controls
  are unchanged. The CI mirror adjustment preserves Ubuntu package signatures.

## [1.1.60] - Development line

### Changes

- Start the interface before downloading playback engines; load HLS or DASH
  support only when the selected source needs it. Bound loading and playback
  feedback, preserve pause/standby during recovery, and apply device/source
  buffer profiles with existing manual preferences preserved.
- Index programme selection in the guide to avoid full-list scans on each
  navigation action.

- Add player-authoritative random playback with an 80/20 preference for
  catalog numbers 1–1000, uniform explicit ranges, and fenced large media
  catalogs. Select eligible channels, exclude the `[AceStream]` marker, recheck
  existing access and playback restrictions, and preserve manual selections.
- Fall back from a valid empty Tauri DNS discovery result to an explicitly
  configured deployment profile. Keep nonempty native results authoritative
  and reject malformed results without fallback.
- Document discovery, pairing and troubleshooting across Tauri, browser/LG and
  Capacitor players, including the separately hosted Home discovery catalog.

### Upgrade

- Update the controller and player together to use capability-checked remote
  random selection, including provider changes and large media catalogs.
- Install the official build for your platform to receive the native discovery
  fallback. The Home catalog and deployment profile are published separately;
  updating a generic installation does not add them automatically. Configure an
  explicit deployment profile or enter the controller manually when needed.
- Existing saved pairings and connection settings are preserved. Use **Find
  command server** deliberately when selecting a replacement controller.

### Security

- Discovery catalogs contain public server descriptors only. Credentials and
  pairing approval remain part of the controller connection, not the catalog.
  The fallback retains URL validation, trusted discovery inputs and operator
  approval; it does not bypass the existing trust or pairing checks.

## [1.1.59] - Development line

### Changes

- Show Home Assistant events as bounded notification banners when connected to
  a compatible remote controller. Preserve playback, keyboard focus and strict
  kiosk restrictions; banners do not offer actions or wake the player.
- Display notifications only while the player reports an active, visible,
  non-standby session. Clear banners on standby or background entry and discard
  expired messages and messages from an earlier activity session. Events received
  while inactive are not replayed on wake.
- Support the shared notification path in browser, Tauri and Capacitor builds.
  Honor Android screen state where available; visibility and standby checks on
  other platforms do not establish whether the physical display is powered on.

- Isolate optional notification errors from ordinary remote commands, so a
  banner failure cannot stop command acknowledgement or the next poll.

- Keep notification cards compact in quarter-screen desktop windows and mobile
  viewports, with independent typography, bounded text previews and a
  translucent background tied to footer opacity, plus uniform severity outlines.
- Add English severity labels: Home update, Attention and Alert. The controller
  supplies event titles and messages; configure their language at the source.
  Incoming event text and entity names are not translated by the player.

### Upgrade

- Update both the remote controller and every player that should show banners.
  Keep remote control enabled; older controllers or players continue ordinary
  remote control but do not provide this notification feature.
- Configure the integration on the controller using the
  [Home Assistant setup guide](https://github.com/open-ott-play/ottplay-control-server/blob/main/docs/home-assistant.md). Keep the long-lived token
  in a private file on the server, and select explicit event types, entity IDs
  and target devices before enabling delivery. No Home Assistant token belongs
  in player settings. Notification delivery is temporary and has no offline
  backlog or guarantee that a person saw the banner.

### Security

- Render titles and messages as bounded plain text, never HTML or executable
  actions. The Home Assistant token stays on the controller; players receive
  only the configured notification fields. Treat those fields as information
  visible to everyone watching the selected screen and filter private events
  and message templates accordingly.

## [1.1.58] - 2026-10-19

### Changes

- Add Shuffle and Reset order to channel-list Actions and the numeric popup. Keep the current video and cursor, preserve the pre-shuffle order across restart, and retain newly discovered files when resetting.
- Play local videos from browser folder handles, Android document sources, iOS bookmarks, and desktop file references without creating another media copy. Retain the original source and selected video across restart; sources that need permission offer explicit recovery.
- Stream large browser-folder catalogs in batches, resume the saved file directly, and append remaining entries without restarting playback. Avoid repeated metadata scans on Android; skip unreadable children without losing the source.
- Scan Tauri folders in the background and start playback from the first eligible result. Show processed entries and playable videos in the standard loading dialog; omit unknown totals and stop waiting on stalled scans.
- Use the standard player settings and loading dialog for local media. Open the player before scanning a saved folder, and offer recovery when a source fails or stops responding.
- Keep Local videos in the provider selector and remove its duplicate shortcuts from Menu and the main Settings list.
- On PC, plain Left/Right adjusts volume even with fullscreen video focus. Alt/Option, Ctrl, or Command with Left/Right seeks by ten seconds in local video, VOD, and supported channel archives.
- Treat Local videos as finite media from playback start, including when a slow source reports its duration late. Seeking keeps the same video and pause state instead of restarting it; the timeline updates when duration becomes available.
- Serve the offline worker and hosted runtime assets from the local server, and use content-hashed bootstrap URLs to refresh same-version hosted bundles.

- Add 15 Local videos (`offline`) profile slots with remote save/load/export/import,
  source-subset isolation and saved-file restoration. Portable profiles carry
  descriptions only; browser handles and native grants/bookmarks stay local.
  Foreign imports require an explicit local binding, and generic settings/cloud
  restores preserve rather than replace the installation's private bindings.
  Missing-file recovery clears startup overlays, and JSON settings backups restore
  the imported active slot with its channel and favorites documents.
- Synchronize the standalone fuzz lockfile with the existing Local videos core
  dependencies so baseline regression-corpus checks work with `--locked`.

### Upgrade

- Saved folder references are device-specific. Reconnect moved/removable sources and grant filesystem access when the operating system or browser asks. Access to a server library requires a network connection.
- Existing imported media copies remain readable. Connecting a new direct source does not automatically remove old copies.
- Servers using the distrusted emSign intermediate keys must install a trusted replacement certificate chain. Keep TLS certificate verification enabled.

### Security

- Enforce TLS certificate and hostname verification for updater metadata and downloads, including after optional client configuration.
- Update `rustls-webpki` to 0.103.16 and `webpki-roots` / `webpki-root-certs` to 1.0.10 to reject distrusted emSign certificate paths and remove the affected trust anchor.
- Resolve the optional updater ZIP dependency to 9.0.0 through a provenance-checked patch of the published updater. Preserve the Windows ZIP-disabled/raw MSI/NSIS policy. Regression tests exercise the production extraction method and verify that privileged mode bits are cleared and archive symlinks cannot escape the destination.
- Keep source media read-only when disconnecting a linked folder. Validate media/source IDs and restrict HTTP imports to generated identifiers and supported extensions; add adversarial path and deletion regression tests.

## [1.1.57] - 2026-10-18

### Changes

- Keep the blank video poster explicit in both main and picture-in-picture players.
- Remove the duplicate NAS settings entry while retaining NAS access from the source popup.
- Refresh the verified shared-core receipt and safe frontend/build dependencies.
- Update pinned CI tooling and check the updater dependency graph on each desktop target.
- Disable the unused ZIP updater archive feature on Windows to remove vulnerable ZIP code from shipped runtime dependency graphs. Raw MSI/EXE installers remain supported; legacy ZIP-wrapped Windows updater payloads are no longer supported. Linux/macOS archive support is unchanged.

### Upgrade

- Install the published package for your platform and architecture. Windows users can install the raw MSI/EXE installers directly; legacy ZIP-wrapped updater payloads are no longer supported. Linux and macOS retain their existing archive support.
- Keep settings backups private and close other player instances before upgrading. Do not reopen migrated parental-PIN settings in an older player; see [PIN migration and limitations](docs/parental-pin-storage.md).

### Security

- The Windows updater no longer selects the vulnerable ZIP extraction dependency. CI checks the actual Windows, Linux and macOS runtime dependency graphs; optional ZIP entries may still appear in the cross-platform lockfile.
- Six informational unmaintained-dependency advisories remain tracked, including the Linux MPRIS zbus dependency family. These are not claimed as fixed by this release; see [Rust dependency security](docs/rust-dependency-security.md) for the current assessment and migration constraints.
- Build the CI Scorecard scanner from the reviewed toolkit revision with Go 1.27.2 and checksum-pinned modules, replacing the older scanner dependency graph.

## [1.1.56] - Development line

### Changes

- Bound playback recovery and backup attempts across engine replacement, preserve
  configured quality limits, and provide an optional hosted picture-and-sound check.
- Add lazy Xtream movie and series browsing, explicit channel-to-guide bindings,
  accessible classic dialogs, and same-source live/archive handoff with a compatible
  controller. VOD handoff is not included.
- Recover interrupted local settings transactions before loading accounts. Recovery
  assumes a single writer; damaged journals require an explicit retry or reset.
- Add English/Russian feature guides, illustrated verification reports and localized
  quick starts for all 88 interface languages. The hosted diagnostic requires internet
  access and is fetched only when explicitly started.

- Avoid V8 array-species deoptimization during legacy-UA PIN startup without reducing PBKDF2 work; retain exact upstream provenance and differential cryptographic tests.
- Preserve playback startup, retry and fallback counters through natural EOF for
  explicit version 3 diagnostics. Existing version 1/2 diagnostics and controller
  capability responses keep their exact schemas.

### Upgrade

- Close other player tabs before upgrading and keep settings backups private.
  PIN records migrate when settings load; do not reopen migrated settings in an
  older player, which may replace an unsupported record with its old default PIN.
- Use a compatible updated controller for same-source live/archive handoff.
  Existing controller commands remain compatible; the new diagnostic counters
  require an explicit version 3 client and are not requested by older controllers.
- The hosted picture-and-sound diagnostic is optional and uses the network only
  when started. Playback checks on synthetic fixtures do not qualify every
  physical TV, decoder, live provider or DRM service.

### Security

- Store new/changed parental PINs using salted PBKDF2-HMAC-SHA256 (600,000 iterations).
  Protect readable legacy PINs and genuinely new default PINs at settings load,
  requiring verified storage before any unlock; convert old backup PINs before
  import/export, preserving existing hash records.
- Keep corrupted or unreadable PIN storage locked instead of restoring the historical
  default. Cancel obsolete derivations across source, policy and screen changes.
- Close all old player tabs before updating and do not downgrade against migrated
  settings: old versions do not understand the new record and may restore `1234`.
  See [PIN migration and limitations](docs/parental-pin-storage.md). Existing plaintext
  can remain after storage failure, but the current player stays locked until
  migration succeeds; no device performance claim is made.

- Backport the upstream inhabited opaque class type for `block` 0.1.6, fixing
  the macOS dependency's uninhabited foreign-static declaration without a
  breaking Blocks API migration. Native copy/call/drop regressions are required.

## [1.1.55] - Development line

### Changes

- Preserve byte-pinned media inputs, generated assets and license texts on
  Windows checkouts, avoiding an unnecessary runtime rebuild while retaining
  strict release source verification.
- Include the upstream GStreamer stream-startup flush fix in an app-private
  Linux playback plugin, preserving Ubuntu's security patches. DEB activation
  is restricted to reviewed Ubuntu 24.04 plugin bytes; AppImages bundle the
  rebuilt plugin and corresponding source without changing system libraries.
- Report the actual attached playback engine in runtime diagnostics, including
  HLS-to-native fallback; stopped or unavailable engines remain explicitly null.
  Explicit debug version 2 requests add this evidence while version 1 remains
  compatible with existing controllers and CLIs.

- Preserve the exact source revision in release frontend diagnostics. Verify
  committed media assets before CI builds and reject release builds whose
  source identity cannot be validated against the frozen version plan.
- Declare the Linux HLS, H.264 and AAC package dependencies, bundle the
  AppImage media framework, and require decoded audio/video buffers and clean
  end-of-stream in the Linux build's codec preflight.
- Keep native Linux builds on the fixed Ubuntu 24.04 baseline for x86_64 and
  ARM64. Run Linux WebKit browser checks on Ubuntu 26.04 x64 and historical
  macOS WebKit checks on Intel, retaining the complete RC browser scenarios.
- Keep loading Plex catalogs after a full page when the server omits the total
  item count, instead of stopping at the first 200 entries.
- Accept JSON and XML during Plex server connection checks while verifying the
  server identity before sending its token.
- Cancel saved Plex playback restoration when its loading screen is replaced,
  so delayed replies cannot start a video behind a newer dialog.
- Preserve the requested next or previous Plex file when the old video ends
  during a pending full-screen switch.
- Release Plex playback sessions with a keepalive request before page-exit
  teardown, avoiding duplicate stop requests and WebKit reload failures.
- Preserve Android kiosk resume after changing strictness remotely while the
  screen is off, including a channel selected while asleep.
- Strengthen release-candidate fuzz evidence with required seed corpora, bounded
  replay and validation of the pinned shared workflow.

### Upgrade

- Install DEB packages with `sudo apt install ./OttPlay.FOSS_*.deb` so media
  dependencies are resolved. On Fedora, use
  `sudo dnf --enablerepo=fedora-cisco-openh264 install ./OttPlay.FOSS-*.rpm`;
  the real `openh264` library is required, not the non-decoding `noopenh264`
  placeholder. Select only the intended architecture's package and see
  [Linux media packaging](docs/linux-media-packaging.md) for requirements and
  the separate browser/native playback checks.
- Update using the package for the same platform as your existing installation.
  This patch preserves saved profiles and settings and introduces no data or
  credential migration.
- Beta and release-candidate packages remain prereleases for validation before
  stable publication.

### Security

- Update rustls to 0.23.46 and quinn-proto to 0.11.18 in application and fuzz
  lockfiles for RUSTSEC-2026-0346, RUSTSEC-2026-0347, RUSTSEC-2026-0348,
  RUSTSEC-2026-0349, RUSTSEC-2026-0338, RUSTSEC-2026-0340 and
  RUSTSEC-2026-0343. Existing TLS verification and remote-control authorization
  remain enabled.

## [1.1.54] - Development line

### Changes

- Gate release candidates on bounded portal-request and XMLTV fuzz campaigns, retaining source-bound validation evidence.
- Show an explicit loading wait when full-screen Plex Up/Down needs to load the
  neighboring file or restore its folder queue. Back cancels the pending switch
  and keeps the current file selected; repeated arrows update the selection.
- Retry transient Plex catalog and file-resolution failures within bounded
  attempts, and reuse Tauri HTTP connections while preserving per-request
  timeouts and separate control-transport security policies.
- Avoid a WebKit stall when resuming HLS after a reload by applying the saved
  position through the stream engine after its initial media buffer is ready.
- Preserve pending HLS seeks through loading retries and decoder recovery,
  including seeks to the beginning of a stream.
- Stop both main and PiP streams on standby, reset native media resource
  selection, and cancel preview and pending Plex playback so background
  callbacks cannot restart those streams. Plex playback remains blocked until
  wake; the remote-control connection stays available.
- Save the currently playing channel or film as a remote favorite, with its
  provider/profile binding and durable item reference. Selecting a favorite
  loads the saved profile and resolves the item through its provider; temporary
  playback URLs are not used as saved launch targets.
- Prepare Plex library queues from the complete, validated catalog without a
  redundant bulk metadata request that could time out and incorrectly report
  playable videos as unavailable. The first video is still resolved before
  playback starts.
- Start or preview a complete Plex movie/TV library by name or section ID,
  optionally shuffled, using the player's saved connection and bounded complete
  pagination. Ambiguous or incomplete selections leave existing playback intact.

### Upgrade

Update the control server and CLI to versions with `plex_library` support, then
update or reload the player to use the new library commands. The player's saved
Plex connection is reused; no settings or data migration is required.

Remote favorites require `favorites` support in the player, control server and
CLI. Existing profile-local favorites retain their storage format and scope.

### Security

Existing remote-control authorization, parental restrictions, runtime binding
and request-cancellation checks remain in force. This release introduces no new
credential format.

## [1.1.53] - Development line

### Changes

- Discover Android XMLTV channels without retaining every channel's schedule.
  Load only the selected channel's programmes, preserving archive entries and
  descriptions, with bounded record, source-set and in-memory cache sizes.
- Stream Android XMLTV downloads, gzip expansion and parsing through bounded
  files/streams, avoiding full-document byte and UTF-16 copies on older tablets.
  Preserve source-specific cache fallback and reject oversized/truncated input.
- Bound Android provider and playlist HTTP responses to 8 MiB, including bodies
  without Content-Length. Oversized responses now fail the request and close the
  connection instead of exhausting the app heap during profile loading.
- Report an unavailable current stream as a rejected restart with a stable
  reason, rather than claiming that the player does not support stream restart.

- Pause Android kiosk playback when the screen turns off or the app leaves the
  foreground; suspend recovery while asleep and resume the same active episode.

- Select an ordered, looping VPortal queue by exact movie titles through OTT,
  rejecting missing or ambiguous titles instead of playing broader search results.

- Keep Android hardware volume buttons working in strict kiosk mode and while
  the WebView is loading or stalled by controlling media volume natively.

- Add bounded runtime debug snapshots with event history, JavaScript scheduling
  and frame counters, Capacitor Android/iOS and Tauri native process metadata,
  and authenticated Rust companion diagnostics; remote connection authorization
  applies without a second player permission switch.

- Allow tapping or dragging the video footer timeline to seek within the current
  episode in strict kiosk mode, while retaining the other input restrictions.

- Plex: up to 500 remote queue items and persistent looping media kiosk across web and native shells.
- Recover stalled kiosks with stream retries and a bounded player reload that
  preserves the locked selection, queue and position; wait while offline.
- Detect a stalled HTML video frame counter in kiosk even when its media clock
  continues advancing, with guarded recovery and remote counter diagnostics.
- Keep Plex connection failures from opening settings or modal errors beneath
  a kiosk lock; explicitly turning kiosk off restores settings access.
- Restore signed Full Capacitor Android APKs in beta, RC and stable releases,
  using the current shared frontend and preserving existing installations.
- Add staged APK updates through OTT with HTTPS, SHA-256, package, version and
  signing-certificate checks. Android may require on-device confirmation.
- Keep Fire tablet system bars hidden after keyboard dismissal and app resume,
  with dark transient bars and the shared proportional startup logo.

- Run a shorter validation suite for beta publication after pull-request checks:
  lint, types and core playback/provider/UI regressions. Pull requests, nightlies
  and release candidates retain full validation; every beta still builds and
  verifies the complete package inventory.
- Make full-screen Plex Left/Right seek backward/forward by 10 seconds on LG TVs
  and other players, including remote Plex queues, instead of triggering the
  configured volume, menu or information shortcuts.
- Translate remote-command notifications and touchscreen-lock messages in all
  88 interface languages. Use the same Unicode search rules for remote channel
  selection and media-library filtering, including filtered shuffle playback.
- Retry the dictionary download when a saved system language fails to load at
  startup. Keep generated phone-input captions translatable when the browser
  dictionary arrives after a legacy TV offer.
- Recognize standard French, Romanian and Latvian audio/subtitle language tags
  without confusing Latin with Latvian.

- Update SQLx and tauri-utils within their existing version requirements and use
  Rustls PKI types for PEM input, removing seven unmaintained packages from the
  application lockfile.

- The 1.1.53 development line adds ordered remote Plex queues, preserves an
  explicit native Play request while buffering, and improves contextual Unicode
  search and grapheme-safe editor input.
- Remote diagnostics now expose read-only UI/media snapshots, capability
  reasons, loaded-bundle identity and a bounded journal of operation receipts.
  Inspection does not create a playback backend, capture a screen or change
  saved settings.
- The webOS Simulator launcher now selects the newest matching installed LG
  Simulator using Node built-ins and passes the app path without a shell.
  Automatic installation of the external webOS CLI is removed.
- Python CI dependencies now use a complete SHA-256 archive lock.
- Security analysis now includes Python release tools, Actions workflows, Rust
  source and the compiled iOS Swift application.
- Release publication now reads this version's reviewed notes from the exact
  source commit and verifies them before writing publication evidence or
  advancing the durable publication counter.

- Version updates preserve quoted TOML keys containing `=` or `#`, including
  unrelated keys, without changing comments or surrounding file layout.

- Release notes accept optional closing hashes in Markdown headings while
  continuing to reject duplicate version sections.

- Plex file selection immediately shows a loading indicator with a cancel action;
  full-screen Up/Down controls select the next/previous file, including remote
  queues, while stale loading callbacks cannot replace a newer selection.
- macOS releases built without Apple signing credentials now receive a complete
  ad-hoc app signature before packaging. Publication verifies both the original
  app and its extracted ZIP copy, rejecting incomplete or damaged signatures.

### Upgrade

Rebuild with the committed Cargo lockfile. The Rust server now rejects supplied
certificate chains with RSA keys below 2048 bits, unsupported or undersized EC
curves, unknown key algorithms or malformed encodings before opening a listener.
Replace affected certificates before upgrading. Certificate PEM and PKCS#8 key
formats are unchanged; malformed later PEM sections still reject startup. No
database migration is required. See the
[supported certificate policy](docs/security-design.md#rust-server-certificate-configuration).

Retain provider profiles and exported settings before replacing a web, desktop or
container installation. Follow the platform-specific build/install instructions;
Full Capacitor Android APKs ship from this repository and support staged updates
through OTT. Android TV APK/AAB packages remain in ottplay-android. Unsigned iOS
packages require operator signing/sideloading.
Validate playback, remote input and saved settings on the intended TV/STB/native
platform; automated tests do not establish physical-device acceptance.

Use a controller and CLI revision supporting `inspect` v1 for the new workbench
commands. Older combinations report unsupported capabilities. The operation
journal retains at most 128 request IDs; retained entries expire after ten
minutes, while eviction or reload makes them unknown. Never replay a mutation
automatically because its receipt is missing.

Default Simulator SDK discovery and automatic installation of the official
Simulator ZIP remain available. Use `--sdk` or `WEBOS_SDK_PATH` for a custom
location. The explicit `--cli` or `WEBOS_CLI` override uses an operator-maintained
external CLI; setup `--cli-only` is now a compatibility no-op. Existing external
CLI installations are left in place.

### Security

The archived Python server handles unmatched parentheses in channel names in a
linear pass, avoiding excessive CPU use from malformed EPG names. Its HTTPS
listener and proxy explicitly require TLS 1.2 or newer while retaining normal
upstream certificate and hostname verification. Archived-server users must
ensure HTTPS peers support TLS 1.2.

The Rust server validates key strength in every supplied TLS certificate,
including intermediates and included roots. This prevents weak server
configuration from being accepted; it does not inspect omitted client trust
anchors or replace clients' normal certificate and hostname verification.

The application dependency update removes seven maintenance warnings while
retaining the existing Tauri/Wry/Tao/GLib patches. Three upstream maintenance
warnings, the already-backported GLib version warning and historical vendor
lockfile findings remain documented in the
[Rust dependency security review](docs/rust-dependency-security.md). No advisory
ignore list is added.

Release artifacts retain their immutable build provenance and checksums. The new
notes validation rejects incomplete publication metadata before modifying durable
publication state. It does not announce a new application CVE. Protect provider
credentials and remote-control consent codes, and keep local server access within
the documented trust boundary.

Diagnostic snapshots omit DOM text, media titles/URLs, settings and credentials.
Runtime and section checks validate inspection responses under the existing
authorized connection; they do not introduce a new authentication mechanism or
exclusive routing for mutation commands. An `accepted` receipt records a queued
effect and can remain after transport cancellation. `invoked` is not proof of
the effect, and the journal does not emit `observed`. Decoder progress does not
prove physical screen or audio output.

The default Simulator setup no longer installs the vulnerable external CLI
dependency tree. Paths are passed as separate process arguments. This does not
repair an external CLI chosen explicitly by the operator; see
[the CLI audit and override boundary](docs/webos-cli-security.md). Automated
launcher tests do not establish a physical TV or vendor Simulator display result.
