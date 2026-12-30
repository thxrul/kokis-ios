# Bug Fix and Feature Notes

This file records root causes and fixes so later work does not reintroduce them.

## 1. Random text when lyrics are unavailable

**Cause:** The backend trusted lyric providers and the YouTube Music description shelf too much. An unrelated page, JSON error payload, HTML document, LRC metadata tag block, or a normal video/artist description could be returned as plain lyrics. The frontend also kept the previous track's lyric DOM when a new track had no valid lyrics, so stale or junk text stayed visible.

**Fix:**
- Rust `crates/youtube-account/src/lyrics.rs`: added validation helpers (`looks_like_markup_or_payload`, `is_junk_lyric_line`). Plain-text building and LRC parsing reject HTML/JSON/script/metadata/placeholder text. NetEase, QQ Music, and KuGou no longer fall back to raw metadata blobs. Generic JSON providers reject error payloads and results with mismatched title/artist metadata.
- Rust `crates/youtube-account/src/music_parse.rs`: `musicDescriptionShelfRenderer` is accepted as lyrics only when its footer/source names a lyrics attribution (`lyric`, `musixmatch`, `genius`, `lrc`). Scripts, HTML, and noise are rejected.
- JS `web/shell.js`: `loadSheetLyrics` clears lyric panes before loading. `renderLyrics` filters synced and plain lines through `sanitizeLyricsText`/`isJunkLyricLine`, hides the source for empty results, and shows `No lyrics available for this track.` when no real text remains.

## 2. Choppy queue and menu scrolling

**Cause:** The queue drawer scrolled its whole shell while a full-panel `backdrop-filter: blur(...)` sat behind moving rows, so the GPU/CPU had to re-blur every frame. The queue list was also rebuilt on every sync even when the tracks did not change, row thumbnails created detached `new Image()` probes, lyric lines all carried `will-change: transform, opacity` plus forced `translateZ(0)` layers, and synced lyric highlighting rewrote every line's `className` on each update.

**Fix:**
- `web/style.css`: `.queue-drawer` is now an opaque MD3 surface with no backdrop blur and `overflow: hidden`; only `#queue-list` scrolls with `overscroll-behavior: contain` and light containment.
- `web/shell.js`: `renderQueue` computes a render signature and skips rebuilding lists when tracks and current index are unchanged. `mountProgressiveThumb` loads images directly through `<img>` without a detached probe. `highlightSyncedLyric` writes `className` only when the class changes.
- `web/style.css`: removed base `will-change` and forced `translateZ(0)` from all `.lyrics-list li`; only `.active-line` keeps `will-change`.

## 3. Titlebar does not match fullscreen lyrics tint

**Cause:** The fullscreen lyrics overlay sits below the fixed titlebar, and `openNowPlayingSheet` adds `body.sheet-open`, but no CSS reacted to that class on `#app-titlebar`. The titlebar kept its light glass gradient over the dark sheet.

**Fix:** `web/style.css` adds `body.sheet-open #app-titlebar` rules that use the dark lyrics surface tokens (`--md-lyrics-surface`, `--md-lyrics-fg`, `--md-lyrics-ctrl-bg`) for the bar, title, badge, and window buttons, and disable backdrop blur while the sheet is open.

## 4. Settings as an in-app categorized window

**Cause:** Settings were a full page view (`#view-settings`), not an in-app window.

**Fix:** `web/index.html` replaces that page with `<dialog id="settings-window">` containing a header, close button, sidebar tabs (`settings-tab-*`), and panes (`settings-pane-*`). All existing control IDs remain. `web/shell.js` adds `openSettingsWindow`, `closeSettingsWindow`, `selectSettingsTab`; `navigateTo('settings')` opens the dialog without changing the active page view. Close button, backdrop click, and Escape close it. `web/style.css` styles it with the MD3 glass tokens, compact rows/cards, responsive mobile layout, and fallbacks for high contrast, blur off, and reduced transparency.

## 5. Shift + slider round to 10

**Cause:** Range inputs used their native small steps.

**Fix:** `web/shell.js` adds `quantizeShiftValue` and `initShiftSliderSnapping`. Sliders with a span of at least 20 (seek scrubbers and narrow tempo/pitch ranges excluded) snap to the nearest valid multiple of 10 and keep stepping by 10 while Shift is held. The helper is exposed on `window.__KYUUTUBE_SHELL__`.

## Tests

- Updated the old navigation test that expected `#view-settings` to be a page.
- Added tests for settings window tabs/close, Shift quantization, and lyrics junk/empty cleanup.
- Updated a backend lyrics cache fixture footer from `Source: Test` to a valid `Source: LyricFind` attribution.

## 8. Fullscreen lyrics smoothness, accent hover, titlebar fit, M3 settings, lyrics glow slider, history window, sidebar hover contrast, and rounded covers (2026-12-25)

**Change note:**

1. **Fullscreen lyrics smoothness.** The active line and its neighbours now read their glow
   from one CSS custom property (`--kyuu-lyrics-glow`) set once per settings change, so the
   browser does not rebuild a `text-shadow` string per line. Lines keep
   `contain: layout style`, the active line has no blur, and the smooth scroll is capped at
   340 ms with an ease-out map so it never queues on top of a previous one.
2. **Play/pause hover follows the accent.** `web/style.css` `button.play-pause-btn:hover` and
   `:focus-visible` now mix the theme's `primary` with `on-primary` using the state-layer
   opacity, so the fill and the icon both move with the dynamic accent instead of a flat
   white or a gray.
3. **Titlebar in fullscreen.** `web/style.css` removes the titlebar height from the fullscreen
   sheet and the player bar inset when the sheet is open, and the sheet's top edge aligns with
   the window top. The titlebar controls stay above the sheet.
4. **Settings match Material 3 + blur.** `web/style.css` makes the settings window body a
   Material 3 list: category rows are full-width pills at 40 px, labels use `on-surface`,
   dividers are 1 px `outline-variant`, and headings are sticky. Cards inside a pane are
   transparent (no second card layer). `web/index.html` adds a "Lyrics glow" slider in the
   Lyrics pane. The window follows the high-contrast and blur-off fallbacks, and the rounded
   corners follow the app's roundness setting.
5. **Lyrics glow slider.** `web/index.html` adds `#setting-lyrics-glow` (0-200%, default 100%).
   `web/shell.js` stores it in `lyrics_glow` (0-2), applies it as `--kyuu-lyrics-glow` and
   `data-lyrics-glow`, saves it with the other settings, and syncs the slider on load and
   `loadSettingsAndFx`. `web/style.css` scales the active line glow by the same variable and
   sets no glow at 0%.
6. **History opens in a window.** `web/index.html` replaces the History page with a
   `<dialog id="history-window">` (header, close, stats tiles, top tracks, top artists, recent
   list). `web/shell.js` adds `openHistoryWindow`, `closeHistoryWindow`, `isHistoryWindowOpen`,
   and wires the close button, backdrop click, Escape, Refresh and Clear. `navigateTo('history')`
   opens the window and does not change the page view. `tests/shell-ui.test.mjs` checks the open,
   close, reload and page-view behaviour.
7. **Sidebar hover contrast.** `web/style.css` `.nav-btn:hover .nav-indicator` now uses
   `on-surface` at 8% on top of `surface-container-high`, with an `on-surface`-text icon, so the
   icon stays readable on light and dark themes. The current page keeps its `secondary-container`
   fill.
8. **Cover and pill corner radius match.** `web/style.css` sets `.track-thumb` and
   `.playlist-row-thumb` to `--md-sys-shape-corner-medium`, and the row pill
   (`.track-main-btn`, `.track-list li > .track-main-btn`) to `--md-sys-shape-corner-full`.
   Hover and focus-within keep the same cover radius. Sharp/expressive roundness modes map the
   cover to the `small` token so cover and pill move together.
9. **Animated covers from Apple Music.** Not implemented. The app has no Apple Music sign-in,
   and the MusicKit JS library needs a developer token plus a signed-in Apple Music account.
   The backend also only has YouTube Music and the local library, so there is no account to
   call. Adding it would need a new provider, token handling, and tests. The cover pipeline
   (`get_artwork`, the 9-host allowlist, `cachedArtSrc`) stays unchanged.

**Tests:** 72 Node tests pass (history window open/close/reload, navigation no longer switches
the page view, settings still checks `getActiveView`), all Rust workspace tests pass, clippy
`-D warnings` is clean, and the Python release provisioning tests pass.

**Builds:** release build pass (8m 20s). `tools/build_installer.ps1` staged `builds/`
(desktop 7,777,792 B, audio 1,503,232 B) and built
`releases/kYuutube-0.0.1-windows-x86_64-setup.exe` (52,807,941 B). All SHA256SUMS entries
verified with Python.

**Files changed:** `web/index.html` (history window dialog, lyrics glow slider,
`aria-haspopup` on the history button), `web/shell.js` (history window open/close, glow state,
cover/pill roundness), `web/style.css` (settings list styling, glow variable, cover/pill radius,
sidebar hover contrast, play/pause hover accent), `tests/shell-ui.test.mjs` (history window
open/close/reload and page-view checks).

**Performance:** `node tools/bench_frontend.mjs` on the new build: queue 500-track reorder
8.012 ms median / 5.761 ms best, lyrics render 0.559 / 0.407 ms, highlight sweep 0.843 /
0.769 ms, accent extraction 200.04 ms. These are on the same host as the previous round and
show no regression from the settings/list refactor; the numbers still carry the host noise from
the previous round, so `PERFORMANCE.md` was not changed this round.

## Standing workflow rules (2026-12-24)

These rules apply to every future rewrite, bugfix, performance improvement, or new feature. They are also copied to `AGENTS.md`.

1. Build the release binaries and stage them in `builds/` with `tools/build_installer.ps1` (`kyuutube-desktop-spike.exe`, `kyuutube-audio-spike.exe`, `libmpv-2.dll`, `WebView2Loader.dll`, `SHA256SUMS.txt`).
2. Build the Windows installer into `releases/` with the same script (`kYuutube-<version>-windows-x86_64-setup.exe` plus `SHA256SUMS.txt`).
3. Clean old and unused files every time: remove `target/debug`, `target/tmp`, `target/release/{deps,build,incremental,.fingerprint,examples}`, `.rlib`, `.d`, and lock files. Keep the four runnable release files. Remove temporary files and stale outputs.
4. Run performance tests: `tools/run_windows_perf.ps1` and `node tools/bench_frontend.mjs`. Try to improve measured bottlenecks by at least 3x. Repeat optimization rounds until a metric cannot reasonably improve, then write the measured before/after numbers and the concrete reason in `PERFORMANCE.md`.
5. Add a detailed change note for each prompt at the end of the reply and in this file.

## 6. Performance round, installer build, and cleanup workflow (2026-12-24)

**Change note:**
- Added `tools/bench_frontend.mjs`: measures accent extraction, 500-track queue reorder render, 120-line lyrics render, and synced lyric highlight sweep.
- `web/shell.js` queue rendering now builds only visible lists, caches `safeThumbUrl` / thumbnail URL resolution, delegates row listeners to one per list, reuses keyed row elements on reorder, compares queue items field-by-field, and guards summary text writes.
- `web/shell.js` lyrics now use `sanitizeLyricsLine` fast path and Set-based junk checks; `highlightSyncedLyric` has an unchanged-line fast path and updates only +/-3 lines near the active change.
- Exposed `renderLyrics` and `highlightSyncedLyric` on `window.__KYUUTUBE_SHELL__` for tests/benchmarks.
- Test harness `dispatchEvent` now bubbles to `parentNode`, sets a default `target`, and respects `stopPropagation`, matching real DOM delegation behavior. All 71 Node tests, 4 Python tests, release core/account tests and benchmark tests pass.
- Queue 500-track reorder render improved from 41.07 ms median to 8.41 ms (4.88x). Lyrics render improved 0.559 ms to 0.406 ms (1.38x); accent extraction is unchanged after LUT/cache trials measured slower; remaining floor reasons are recorded in `PERFORMANCE.md`.
- Release build (`10m 38s`) produced desktop 7,767,040 B and audio 1,503,232 B. `tools/build_installer.ps1` staged `builds/` and built `releases/kYuutube-0.0.1-windows-x86_64-setup.exe` (52,802,007 B) with SHA256SUMS.
- Cleaned `target/debug`, `target/tmp`, intermediate `target/release` directories, `.rlib/.d/lock` files, and temporary scripts/logs. `target/release` keeps only the 4 runnable files; project size after cleanup is 310 MiB.
- Windows perf results and steady-state trace are in `reports/windows-perf.json` and `reports/windows-perf-steady-state.json` (steady-state CPU 0.00% avg/max; RSS 376.98 MiB, private 235.61 MiB; queue 0.72 ms, history 0.31 ms, playlist 0.29 ms, audio_fx 3.43 ms).
- Standing workflow rules were added to `AGENTS.md` and this file.

## 7. Downloads reliability, clearer errors, shared UI helpers, recent searches, sheet focus, hardened CSP (2026-12-24/25)

**Change note:**

1. **Download reliability.** `src-tauri/src/main.rs` adds a `downloads_in_flight` set with
   `try_begin_download` / `finish_download` and an RAII `DownloadLease`, so a second request
   for the same track is rejected with `Download already in progress` instead of writing two
   files. `web/shell.js` tracks running jobs in a `downloadJobs` map, marks the buttons with
   `data-download-id`, disables the matching download button while the job runs, shows an
   `Active downloads` row with percent, and refreshes the Downloads view when a job ends.
   `web/music.js` sets `data-download-id` on its download action buttons.
2. **Saved files are verified.** `crates/kyuutube-core/src/downloads.rs` adds
   `DownloadManager::verify_integrity`, which re-hashes the saved file with SHA-256 and compares
   it with the recorded digest. It runs before offline playback and before export. A damaged
   file is refused with `Saved download is damaged. Remove it and download again.` The check has
   no result cache: an earlier cache hid a corrupted file in the test.
3. **Clearer errors.** `DownloadProgressEvent` now carries `file_name` and `error`, and the
   backend sends them on progress, completion and failure. `web/ui-common.js` adds
   `describeError`, which maps backend detail text (timeout, offline, sign-in, protected track,
   missing libmpv, damaged file, duplicate download) to short user text. `web/shell.js`
   `notifyError` keeps the caller prefix and maps only the detail. `web/music.js` `message()`
   uses the same mapping.
4. **No duplicate media UI code.** The new `web/ui-common.js` holds the thumbnail host
   allowlist and cache, `cachedArtSrc`, `deriveLowResThumb`, `makeThumbImg`, `setSvgHidden`,
   `createSvgIcon` and `isYt4x3Thumb`. `music.js` and `shell.js` now use these and no longer
   keep their own copies. `index.html` loads it before the other scripts. The no-innerHTML scan
   in `tests/md3-contrast.test.mjs` includes the new file.
5. **Recent searches.** `web/music.js` keeps up to 10 searches in
   `localStorage['kyuutube.recentSearches']`, de-duplicated and newest first. The chips show
   only while the search box is empty, run the search again when clicked, and have a `Clear`
   button. `index.html` and `style.css` add the markup and styles.
6. **Now Playing focus.** `web/shell.js` stores the opener element when the sheet opens, moves
   focus to `#sheet-close`, keeps Tab and Shift+Tab inside the sheet, and returns focus to the
   opener when the sheet closes. It still uses `show()` rather than `showModal()` so the rest of
   the page stays usable.
7. **Hardened CSP.** `src-tauri/tauri.conf.json` adds `object-src 'none'; base-uri 'none';
   form-action 'none'; frame-ancestors 'none'`.
8. **Tests.** `tests/shell-ui.test.mjs` and `tests/music-ui.test.mjs` load `ui-common.js` through a
   `runUi` helper; a new recent-search test covers chips, re-run and clear. `kyuutube-core` now
   checks a real SHA-256: good file verifies, a damaged file fails, and the restored file
   verifies again. All 72 Node tests, 4 Python tests, the full Rust workspace tests and
   clippy (`-D warnings`) pass.
9. **Builds.** `cargo build --release --locked --workspace` passed in 4m 59s.
   `tools/build_installer.ps1` staged `builds/` (desktop 7,776,768 B, audio 1,503,232 B) and
   built `releases/kYuutube-0.0.1-windows-x86_64-setup.exe` (52,806,091 B) with SHA256SUMS.
10. **Performance.** Frontend: queue 500-track reorder 7.18 ms median, lyrics render 0.495 ms,
    highlight sweep 0.863 ms, accent extraction 155.59 ms. Steady-state idle CPU 0.00%.
    Detailed numbers and reasons are in `PERFORMANCE.md`.
## 9. Audit of the last 11 UI/UX requirements: fullscreen focus lyrics, hover-only mini bar, settings hover lag, glow persistence (2026-12-25)

**Change note:**

1. **Fullscreen titlebar (requirement 3, finished).** `#now-playing-sheet.immersive-sheet`
   now uses `inset: 0; height: 100vh; max-height: 100vh`. It covers the whole window. While
   the sheet is open, `body.sheet-open .app-titlebar` has a transparent background, no border
   and no blur, so the sheet tint shows behind the window buttons. `#sheet-close` moves down
   to `calc(var(--titlebar-height) + var(--md-sys-spacing-3))` so it clears the window buttons.
2. **Lyrics choppiness (requirement 1, improved).** Removed `text-shadow` from the
   `.lyrics-list li` transition list. Only `opacity`, `transform` and `filter` animate, with
   an ease-out curve. The glow is a CSS variable, so a glow change does not restart the
   transition.
3. **Lyrics focus mode (requirement 11, new).** Pressing the cover art in the fullscreen
   sheet enters lyrics focus mode. `web/index.html` adds `#sheet-art-focus` (a transparent
   button that covers the art stage) and, inside `#now-playing-sheet`, the
   `#sheet-focus-zone` at the bottom edge. `web/style.css` adds `#now-playing-sheet.lyrics-focus`
   rules: the art stage, left column and queue panel are hidden, the layout is one column,
   and the lyrics fill the width. `#sheet-focus-bar` is a small pill (36 px cover, title,
   artist, previous, play/pause, next). It is hidden (`opacity: 0`, `pointer-events: none`)
   and appears only on `.sheet-focus-zone:hover` or `:focus-within` at the bottom edge.
   `web/shell.js` adds `sheetLyricsFocus`, `setSheetLyricsFocus(on)`, `isSheetLyricsFocus()`,
   wiring for all five buttons, the mini cover crossfade (`crossfadeArtInto`), the title and
   artist sync, the play/pause icon and `aria-label` sync, and a reset in
   `closeNowPlayingSheet()`. Pressing the mini cover returns to the full art view.
4. **Settings hover lag (requirement 6, finished).** The `backdrop-filter` on
   `.settings-window` and `.history-window` moved to their `::before` pseudo-element
   (absolute, `border-radius: var(--md-sys-shape-corner-extra-large)`, no longer
   `inherit`). The dialog itself is transparent with `isolation: isolate`; the
   `.settings-window-shell` / `.history-window-shell` sit on `z-index: 1` with
   `transform: translateZ(0); contain: layout style paint;`, the panes use
   `contain: layout style paint` and each pane uses `contain: layout style`. Row hover now
   repaints only the contained layer, not the blurred backdrop. The high-contrast and
   blur-off fallbacks now clear the blur on `::before` and paint the solid colour on the dialog.
5. **Lyrics glow is stored in the backend settings (requirement 5, finished).**
   `AppSettings` in `crates/kyuutube-core/src/settings.rs` gains `lyrics_glow: f32`
   (default `1.0`). `validate()` rejects values outside `0.0..=2.0` and non-finite values;
   `sanitized()` clamps to the same range. The value is saved with the other settings and
   included in backups.
6. **Tests.** `tests/md3-contrast.test.mjs` now asserts the full-window sheet inset, the
   transparent titlebar, the focus-mode markup and CSS, the hover-only focus bar, and the
   `::before` blur layers. A new `tests/shell-ui.test.mjs` test enters focus mode, checks the
   mini bar title/artist and buttons, exits through the mini cover, and checks the reset on
   close. `kyuutube-core` adds validation and clamp checks for `lyrics_glow`.
   All 73 Node tests, 4 Python tests, `cargo check`, `cargo clippy -- -D warnings` and all
   Rust workspace tests pass.
7. **Builds and installer.** `cargo build --release --locked --workspace` passed.
   `tools/build_installer.ps1` staged `builds/` (desktop 7,783,424 B, audio 1,503,232 B) and
   built `releases/kYuutube-0.0.1-windows-x86_64-setup.exe` (52,809,516 B). SHA256SUMS for
   both folders verified by re-hashing.
8. **Performance.** Frontend bench: queue 500-track reorder 7.03 ms median, lyrics render
   0.566 ms, highlight sweep 0.989 ms, accent extraction 136.27 ms. Windows run: startup
   1170.9 / 1243.9 ms, idle CPU 11.49% avg (noisy host), steady-state follow-up 0.00% CPU,
   RSS 388.06 MiB, private 239.07 MiB; core queue 0.79 ms, history 0.28 ms, playlist 0.19 ms,
   audio_fx 3.61 ms. Details are in `PERFORMANCE.md`.
9. **Cleanup.** Removed `target/debug`, `target/tmp`, intermediate `target/release`
   directories, `.rlib/.d/lock` files, and temporary scripts and logs. `target/release` keeps
   only the four runnable files.
10. **Not changed.** `cargo fmt --check` reports 152 diffs on this checkout, all pre-existing
   (the repo uses CRLF line endings; rustfmt runs with LF here). No formatting change was made
   to keep the diff small. Animated Apple Music covers stay out of scope (reasons in section 8).
   The CSS and layout changes were not viewed in the running app.
## 10. Live visual check of fullscreen lyrics and settings; framed cover art focus fix (2026-12-25)

**Change note:**

1. **Live check.** I ran the built app (`target/release/kyuutube-desktop-spike.exe`), played
   *Roxanne* from the CHASE ATLANTIC playlist, opened the fullscreen lyrics sheet from the
   player-bar cover, and checked the four items in the running app:
   - Transparent titlebar: the sheet fills the window. The `kYuutube` title, the `Signed in`
     chip and the window buttons sit over the lyrics tint. The close button sits below them.
   - Focus mode: pressing the cover art hides the art, the left column and the queue. The
     lyrics become a single centered column.
   - Bottom bar: it is hidden while the pointer is away from the bottom edge. When the
     pointer enters the bottom strip, the pill appears with the cover, title, artist,
     previous, play/pause and next. Pressing the small cover returns to the full art view.
   - Settings: the window shows the blurred backdrop, the category list and the M3 rows.
     Row hover smoothness cannot be judged from still screenshots and the test tools have no
     free pointer-move action, so it stays unmeasured. The blur layer, contained panes and
     composited shell are in place as described in section 9.
2. **Bug found and fixed.** In the "framed" fullscreen art style (the saved setting on this
   machine), pressing the cover art did nothing. The visible cover is `#sheet-framed-art`
   inside `.sheet-left-overlay` (z-index 2), which covered the `#sheet-art-focus` button
   (z-index 1). That button only covered the "blended" layout.
   - `web/index.html`: `#sheet-framed-art` is now a `<button type="button">` with
     `aria-label="Show lyrics only"`. `#sheet-art-focus` keeps the same label for the blended
     layout.
   - `web/style.css`: the framed art button has `padding: 0; border: 0; cursor: pointer` and a
     focus-visible outline. `html[data-fullscreen-art="framed"] .sheet-art-focus-btn` is
     `display: none`, so there is only one focus target in that mode.
   - `web/shell.js`: `#sheet-framed-art` click calls `setSheetLyricsFocus(true)`.
   - After the fix I rebuilt and re-checked in the app: pressing the framed cover enters focus
     mode; the hover bottom bar appears; pressing the mini cover exits focus mode.
3. **Tests.** `tests/md3-contrast.test.mjs` checks both "Show lyrics only" buttons;
   `tests/shell-ui.test.mjs` covers the framed cover click and `aria-pressed`. All 73 Node
   tests, 4 Python tests pass. Rust code did not change since section 9, where check, clippy,
   tests and release build passed.
4. **Builds and installer.** Release build passed (`BUILD:0`). `builds/` holds the same desktop
   7,783,424 B and audio 1,503,232 B files. `releases/kYuutube-0.0.1-windows-x86_64-setup.exe`
   is 52,809,494 B. SHA256SUMS for both folders verified by re-hashing.
5. **Performance.** Frontend bench: queue reorder 9.39 ms median, lyrics render 0.685 ms,
   highlight sweep 0.941 ms, accent extraction 227.06 ms (load-dependent). Windows run:
   startup 415.4 / 487.6 ms, idle CPU 0.00% avg, RSS 381.92 MiB, private 246.1 MiB, 7 processes;
   core queue 1.04 ms, history 0.45 ms, playlist 0.29 ms, audio_fx 5.11 ms.
6. **Cleanup.** Removed the intermediate `target/release` directories, `.rlib/.d/lock` files,
   the target bench output, and temporary logs. `target/release` keeps only the four runnable
   files.

## 11. Animated Apple Music covers, titlebar chip removal, spring motion, theme play button, compact rows, full cover/pill radius, settings slider width (2026-12-25)

### Animated cover art from Apple Music (was not implemented before this round)
- Added `crates/youtube-account/src/motion.rs`. Flow: iTunes/AMP web bundle token (268-char AMPWebPlay JWT, cached in memory, never on disk) -> `amp-api.music.apple.com/v1/catalog/us/search` (`types=songs`, `extend=editorialVideo`) picks the best album id with the existing scoring -> album `?extend=editorialVideo` gives `editorialVideo.motionDetailSquare.video` (HLS master) -> master playlist parsed for an H.264 (`avc1`) square variant, preferring 480p-768p (default 486p for From Zero) -> variant `.m3u8` becomes its direct MP4 (`...-.mp4`).
- New `get_animated_artwork` Tauri command, guarded to the main window like `get_artwork`. Only MP4 URLs on `https://mvod.itunes.apple.com/` are accepted; everything else is dropped. 6-hour in-memory cache, 96 entries, no disk writes. CSP got `media-src https://mvod.itunes.apple.com`.
- Verified live: "The Emptiness Machine" by Linkin Park returns `P915447347_Anull_video_gr210_sdr_486x486-.mp4` (HTTP 200, video/mp4). Some albums have no editorialVideo and simply get no animation.
- Frontend: new "Animated Apple Music covers" toggle in Settings (default on), one request per track (64-entry cache), a muted looping `.cover-motion` video over the player-bar cover and the sheet/framed/focus art, paused or detached when the sheet closes, lyrics focus toggles, or when the setting is off or motion is reduced.

### Removed and polished
- Removed `#titlebar-mode-badge` ("Signed in" chip) from `web/index.html` and its JS/CSS; native-account.js and the affected tests updated. The badge is gone everywhere (settings keeps its own account badge).
- Fullscreen play/pause hover, focus and active now mix the theme's `on-surface`/`on-secondary-container`/primary colors instead of a near-white lyrics background (paused state included); the old rule would have gone white.
- Motion: added `--md-sys-motion-easing-spring` / `-spring-soft` and applied spring timing to hover/press transforms, `nav-indicator`, media cards, segmented and chip controls. `prefers-reduced-motion` and `data-motion="reduced"` still disable all movement.
- Sidebar hover pill now uses `surface-container-high 8%` with no inset ring and a full radius at every width; the old 55% surface and ring no longer match the active pill.
- Song/playlist rows and their covers are one full pill radius at rest and on hover, and the settings thumb follows it. Rows and track buttons are compact (4px gap, 2px vertical padding, 0px title gap); the 44px thumb and touch targets are unchanged.
- Settings sliders now take the full row width (removed the 160px cap) and the accent hue slider matches.

### Tests and build
- Node 75/75 (new: animated cover mounts only for allowlisted MP4s and honors the setting; new: polish assertions for chip removal, paused play button, slider width, full radius, sidebar pill). Rust 13+90 workspace tests pass; clippy clean (`-D warnings`).
- Release build OK (a clean release rebuild also passed after the cleanup). Installer and standalone builds rebuilt and SHA256-verified (builds/ sums match target/release, installer SHA recorded in releases/SHA256SUMS.txt).

## 12. Animated cover reliability, lyrics gibberish hardening, frontend hot-path optimizations & standalone build staging (2026-12-25)

### Animated Apple Music covers (`crates/youtube-account/src/artwork.rs`, `motion.rs`, `web/shell.js`, `web/music.js`, `web/style.css`)
- **Diacritics & edition stripping (`artwork.rs`):** Added `fold_latin_diacritics` in `normalize_match_text` and extended `clean_artwork_title` with `strip_edition_suffixes` (`Remastered`, `20xx Remaster`, `Explicit`, `Clean`, `Deluxe`, `Album/Single Version`, `Radio Edit`, `- Single`), preserving non-edition variants like `(Remix)`.
- **Combined search & multi-candidate fallback (`motion.rs`):** Switched to combined `types=songs,albums&limit=10&extend=editorialVideo` search (direct album match first; otherwise up to 5 distinct qualifying album IDs batch-fetched in one call with exact-album `+30` boost, plus primary-artist/clean-title retry).
- **Editorial video & HLS parsing (`motion.rs`):** Case-insensitive `square`/`1x1` key lookup; quoted-attribute `#EXT-X-STREAM-INF` parsing filtering for near-square H.264 (`avc1`, 10% aspect tolerance, preferring smallest width in `480..=1080`); `parse_variant_m3u8_mp4` reads `#EXT-X-MAP` or `.mp4` URI (fallback to `variant_to_mp4_url`). Added HTTP 401/403 token refresh retry, split cache TTLs (6 h positive / 5 m negative / transient never cached), `pool_max_idle_per_host(4)`, and `[motion] track=... step=... detail=...` logging.
- **Disk cache & UI integration (`src-tauri/src/main.rs`, `web/shell.js`, `web/music.js`, `web/style.css`):** Positive-only 6 h disk cache for `get_animated_artwork`. `resolveAnimatedCover` now fires on `playbackTrackChanged` regardless of `get_artwork`. `.cover-motion` survives cover updates, fades in (`0 -> 1`, 220 ms ease; disabled under reduced motion), clears `.is-ready` on `src` change, and removes on `error`.

### Lyrics gibberish & mismatch hardening (`crates/youtube-account/src/lyrics.rs`, `music_parse.rs`, `lib.rs`, `src-tauri/src/main.rs`, `web/shell.js`)
- Removed duplicate dead `get_lyrics_multi_id` definitions. Added `fold_latin_diacritics` and edition suffix stripping in `clean_query_title`.
- Added Musixmatch track-match verification (`musixmatch_track_matches`) and commercial footer stripping. Added NDJSON rejection (`is_json_line`) in `is_junk_lyric_line`.
- Balanced `skip_balanced_div` + `strip_genius_header_boilerplate` for Genius HTML. Added `is_decoded_lyric_text_sane` for QQ/KuGou (rejects `krc1`, control bytes, BOM+`\u{FFFD}`).
- Added exported `is_valid_lyrics_result` + `is_plausible_lyrics_for_query` (control chars, excess `\u{FFFD}`, >15% code/markup/JSON punctuation, >64-char base64/opaque tokens, CJK-provider script mismatch on Latin queries) across `lyrics.rs`, `music_parse.rs`, and `main.rs` (`get_lyrics` cache key bumped to `v2:{video_id}`).
- Frontend `sanitizeLyricsLine`/`sanitizeLyricsText` reject `\u{FFFD}`, Musixmatch footer, NDJSON lines, and >64-char base64-like tokens.

### Frontend hot-path optimizations (`web/shell.js`, `web/style.css`)
- `extractAccentFromRgba`: cached reusable `Float64Array(36)` trig/weight buckets + `Float32Array(1025)` `cbrt` LUT, grayscale early-out, quadratic spatial falloff, fast octant `atan2`.
- `renderQueueList`: cached row index/current flags, plain `id` key fast path, minimal `insertBefore` moves / direct `replaceChildren`.
- `renderLyrics` / `highlightSyncedLyric`: shared click/keydown handlers, O(1) incremental active-line check + binary search fallback, skips `Date.now()` when `lyricsUserScrollUntil === 0`.
- Removed dead titlebar badge CSS rule and `.track-list li` `box-shadow` transition.

### Verification, live 5-song check & benchmarks
- **Automated checks:** Node tests **77/77** pass; Python release provisioning tests **4/4** pass; Cargo workspace tests **142/142** pass (13 + 4 + 17 + 7 + 101); `cargo clippy --locked --workspace --all-targets -- -D warnings` clean (0 warnings).
- **Live 5-song check** (temporary test removed after run):
  - *The Emptiness Machine — Linkin Park* (`From Zero`): motion **OK** (`width=486`), lyrics **LRCLIB** synced (49 lines, valid).
  - *Blinding Lights — The Weeknd* (`After Hours`): motion **OK** (`width=486`), lyrics **LRCLIB** synced (37 lines, valid).
  - *Starboy — The Weeknd* (`Starboy`): motion **NONE** (`step=no_editorial_video detail=checked 5 candidates`), lyrics **LRCLIB** synced (64 lines, valid).
  - *Red Hot (2021 Remaster) — Mötley Crüe* (`Shout at the Devil`): motion **OK** (`width=486`), lyrics **LRCLIB** synced (30 lines, valid).
  - *Get Lucky — Daft Punk* (`Random Access Memories`): motion **OK** (`width=360`), lyrics **LRCLIB** synced (77 lines, valid).
- **Benchmarks:** Frontend `extract_accent_2000_32x32_ms` **99.65 ms** (vs 172.25 ms, **1.73x**), `queue_reorder_render_500` **0.504 ms** median (vs 7.281 ms, **14.45x**), `lyrics_render_120x100` **0.413 ms** (vs 0.52 ms), `lyric_highlight_sweep_120x30` **0.775 ms** (vs 0.791 ms). Windows idle: **378.39 MiB** RSS / **236.29 MiB** Private (steady-state **385.64 MiB** / **228.10 MiB**, **0.00%** avg CPU across 12/12 samples). Core: queue **0.99 ms**, history **0.48 ms**, playlist **0.25 ms**, audio FX **3.20 ms**.
- **Builds & staging:** `cargo build --release --locked --workspace` succeeded in 9m 39s (`kyuutube-desktop-spike.exe` 7,936,512 B, `kyuutube-audio-spike.exe` 1,506,304 B). Staged all 4 files + verified `SHA256SUMS.txt` into `F:\kYuutube\builds\`. Smoke test: `MainWindowHandle=983412` in 297.1 ms, `CloseMainWindow=True`, `ExitCode=0`, 0 lingering processes. **Installer (`releases/`) was NOT compiled** — awaiting user approval.

## 13. Kokis Player rebrand, HTTP 403 playback fix, Priority-1 lyrics, 3-stage media loading, scrollbar/fullscreen/settings UX & standalone staging (2026-12-25)

### Kokis Player rebrand & clean cat-with-headphones icon
- **Icon extraction (`src-tauri/icons/*`, `web/kokis-icon.png`):** Extracted only the cat wearing headphones onto a transparent RGBA canvas with zero stars/music notes, no black halo, and opaque eyes/mouth/crevices (tight 378x389 bbox with 8% square padding -> 451x451 master, HighQualityBicubic). Generated `src-tauri/icons/icon.png` (256x256, 46,367 B), `web/kokis-icon.png` (128x128, 16,322 B), `src-tauri/icons/icon.ico` (6-entry 16..256 px, 74,679 B), and `src-tauri/icons/icon.icns` (`ic08` 256x256, 46,383 B). Visually verified `web/kokis-icon.png` clean.
- **Branding (`src-tauri/tauri.conf.json`, `web/index.html`, `web/diagnostics.html`, `web/style.css`, `web/shell.js`, `src-tauri/src/main.rs`, `README.md`):** Updated `productName` and main window `title` to `Kokis Player`, updated titles, titlebar/sidebar/about brand icons (`.app-brand-icon` with primary `drop-shadow` + `scale(1.1)` hover and reduced-motion guard), and export folder to `Downloads\Kokis Player`. Preserved bundle identifier `com.thxrul.kyuutube.spike`, `app_data_dir`, keyring, session, cache paths, `kyuutube.*` localStorage keys, `kyuutube-account` event, and `window.__KYUUTUBE_*` globals.

### Mid-track HTTP 403 playback fix (`crates/youtube-account/src/music.rs`, `lib.rs`, `crates/audio-spike/src/lib.rs`, `src-tauri/src/main.rs`)
- **Root Cause A (InnerTube client order & PO-token cutoffs):** `WEB_REMIX` returns un-descrambled `n=` / SABR URLs and `ANDROID_VR` cuts off at 1 MiB (`1,048,576` B) without PO tokens. Added `Account::resolve_music_stream_attempt(&self, id, quality, attempt)` with per-attempt starting client rotation, forced fresh `visitorData` on `attempt > 0`, random 16-char `cpn`, and `X-Goog-Visitor-Id` + `X-Goog-Api-Format-Version: 2`. Signed-in order now starts with `VISIONOS` (guest -> auth, `X-Youtube-Client-Name: 101`) -> `TVHTML5` -> `TVHTML5_SIMPLY_EMBEDDED_PLAYER` -> `ANDROID_VR (1.65.10)` -> `IOS_MUSIC` -> `ANDROID_MUSIC` -> `IOS` -> `WEB_REMIX` (last resort).
- **Root Cause B (Concurrent Range collision & lease budget):** Removed `spawn_audio_cache_download` in `play_music` and `spawn_prefetch_next_track` so a second concurrent Range reader never collides with mpv on the same signed `googlevideo.com` URL. Added sequential `TeeCacheWriter` (`StreamCacheTarget` + `Player::load_stream_with_options`) inside `ChunkedRangeReader` to tee byte-0-to-EOF chunks into a temp `.part.` file and atomically commit on clean EOF (aborting/cleaning up on forward seek gaps or drop). Increased `STREAM_CHUNK_BYTES` & `DOWNLOAD_CHUNK_BYTES` to 2 MiB, raised `MAX_LEASE_REFRESHES = 4` across distinct clients at both `start == 0` and `start > 0`, and wired `download_to_file_with_progress_and_refresh` into `download_track` and `download_track_direct`.
- **Live byte-0-to-EOF verification:** Verified 3/3 tracks via `resolve_music_stream_attempt` + `ChunkedRangeReader` with 0 refreshes and 0 HTTP 403s (`4D7u5KF7SP8`: 6,214,234/6,214,234 B; `Rgrt_8mXrK8`: 4,167,100/4,167,100 B; `iJVMe_vnlEM`: 3,485,501/3,485,501 B).

### Priority-1 fast lyrics loading (`crates/youtube-account/src/lyrics.rs`)
- Tightened provider timeouts (`PROVIDER_CONNECT_TIMEOUT = 1100 ms`, `PROVIDER_REQUEST_TIMEOUT = 2400 ms`, `OVERALL_LYRICS_DEADLINE = 2800 ms`), enabled `tcp_nodelay(true)` and `pool_max_idle_per_host(4)` initialized before spawning workers, and split LRCLIB into parallel `fetch_lrclib_get` + `fetch_lrclib_search`.
- Refactored `get_lyrics_multi` into `collect_lyrics_two_phase`: Phase 1 fast-waits (`450 ms` warm / `950 ms` cold first call) on external providers BEFORE invoking YouTube Music `next` + `browse` HTTP POSTs and immediately returns upon receiving any top-priority synced result (`synced && provider_rank <= 4`). Phase 2 invokes native fallback only if Phase 1 misses.
- Live warm latency dropped from ~1,550–2,311 ms to **319–374 ms** (`775 ms` cold TLS first call), preserving all gibberish/NDJSON/Musixmatch/Genius/CJK guards.

### Frontend 3-stage loading, UX fixes & hot-path speedups (`web/index.html`, `web/style.css`, `web/shell.js`, `tests/*.test.mjs`)
- **Strict 3-stage track media loading (`orchestrateTrackMediaLoad`):** Stage 1 renders instant low-res cover + pre-fetches `loadSheetLyrics` on track change; Stage 2 runs `fetchTrackArtwork` after Stage 1 settles or a 600 ms `Promise.race` cap; Stage 3 runs `resolveAnimatedCover` strictly in `.finally()` of `fetchTrackArtwork`.
- **Transparent scrollbars:** Removed `scrollbar-width: thin` / `scrollbar-color` from scrollable surfaces and set `background: transparent` on `::-webkit-scrollbar`, track, track-piece, and corner.
- **Fullscreen queue-first close & cover-fullscreen toggle:** `#sheet-close` and Escape close `sheetQueueOpen` before closing `#now-playing-sheet`. Added `sheetCoverFullscreen` + `setSheetCoverFullscreen` on `#sheet-tab-lyrics` toggling `.cover-fullscreen` and `aria-pressed`.
- **Smooth Settings hover:** GPU-promoted `.settings-window::before` (`translateZ(0); will-change: transform`), isolated `.settings-nav` & `.settings-panes` (`translateZ(0); contain: layout style paint`), promoted sticky headings, and replaced spring scale/shadow hover churn inside `.settings-window` with `110ms ease` background/color transitions.

### Verification, benchmarks, staging & cleanup
- **Automated checks:** Node **80/80** pass; Python release provisioning **4/4** pass; Cargo workspace **146/146** pass (`15` audio-spike unit + `4` audio-spike native + `17` kyuutube-core + `7` kyuutube-desktop-spike + `103` kyuutube-youtube-account); `cargo clippy --locked --workspace --all-targets -- -D warnings` **0 warnings**.
- **Benchmarks:** Frontend `extract_accent_2000_32x32_ms` **23.24 ms** best / **55.18 ms** median (vs 172.25 ms, **3.1x–7.4x**), `queue_reorder_render_500` **0.390–0.590 ms** median (**12.3x–18.7x**), `lyrics_render_120x100` **0.278–0.324 ms**, `lyric_highlight_sweep_120x30` **0.350–0.448 ms**. Core: queue **0.56 ms**, history **0.26 ms**, playlist **0.16 ms**, audio FX **3.20 ms**. Steady-state idle: **384.76 MiB** RSS / **255.74 MiB** Private / **0.00%** CPU avg/max (10/10 samples, 7 procs).
- **Release build & staging:** `cargo build --release --locked --workspace` succeeded in 13m 53s (`kyuutube-desktop-spike.exe` 7,955,968 B, `kyuutube-audio-spike.exe` 1,516,032 B). Staged all 4 files + verified `SHA256SUMS.txt` into `F:\kYuutube\builds\`. **Installer (`releases/`) was NOT compiled** per user instruction.
- **Smoke test:** `builds\kyuutube-desktop-spike.exe` reached `MainWindowHandle=917852` with window title **`Kokis Player`** in `1,066.3 ms`, `CloseMainWindow=True`, `ExitCode=0`, `0` lingering processes.
- **Cleanup:** Removed `.freebuff`, `tests/__pycache__`, `target/debug`, `target/tmp`, intermediate `target/release/{deps,build,incremental,.fingerprint,examples}`, and `.rlib`/`.d`/lock artifacts — freeing **5.614 GiB** (`6,027,554,018` B; repo reduced from `5.916 GiB` to `309.71 MiB`), retaining only the 4 runnable files in `target/release/`.

## 14. WebView2 GPU acceleration, compositor hover/scroll fixes & reflow removal (2026-12-25)

**Change note:**
- **Windows WebView2 GPU acceleration (`src-tauri/src/main.rs`):** Added `merge_webview2_gpu_args` and `configure_windows_webview2_gpu_acceleration` (called before `tauri::Builder::default()`, skipped when `KYUUTUBE_SOFTWARE_RENDER` is set) to append `--enable-gpu-rasterization`, `--enable-zero-copy`, `--ignore-gpu-blocklist`, `--enable-smooth-scrolling`, and `--enable-features=CanvasOopRasterization` without duplicating existing flags. Confirmed `--enable-gpu-rasterization` on live `msedgewebview2.exe` child processes during smoke test.
- **Compositor & blur optimizations (`web/style.css`):**
  - Removed dynamic `:hover` `backdrop-filter: blur(...)` and spring `transform: scale(...)` churn from `.track-list li` / `#music-results li` / `.track-row` (now `backdrop-filter: none`, `contain: layout style paint`, `110ms ease` background/border transitions only).
  - Disabled redundant nested `backdrop-filter` on child outlined/chip/segmented/select buttons inside already-blurred `.settings-window .settings-pane`, `.history-window .history-window-scroll`, `#view-queue`, and `#sheet-queue-panel`.
  - Downscaled full-viewport blur layers (`.app-bg-art img`, `.sheet-backdrop img`, and framed `.sheet-backdrop img`) to 25% dimensions scaled up via `translate3d(-50%, -50%, 0) scale(4.6)` with proportionally scaled blur radii and `backface-visibility: hidden`.
  - Promoted `#app-titlebar`, `.app-nav` (`translate3d`), `.quick-access-dock`, `.app-bg-art`, `body::before`, and `#music-player.now-playing-bar` to dedicated GPU layers, isolated `.md3-scrubber-wave-clip` (`contain: strict; transform: translateZ(0)`), and added `body.is-scrolling .app-main { pointer-events: none; }`.
- **Scroll listener reflow removal (`web/shell.js`):** Removed `topBar.offsetParent === null` forced synchronous layout reflow inside `syncScroll` and added a debounced (`120 ms`) `is-scrolling` body class toggle in the passive scroll listener.
- **Tests & verification:** Updated `.app-nav` regex for `translate3d` and added tests in `tests/md3-contrast.test.mjs` and `src-tauri/src/main.rs`. Node **81/81** pass, Python **4/4** pass, Cargo workspace **147/147** pass, Clippy `-D warnings` **0** warnings. Release build staged in `F:\kYuutube\builds\` with verified `SHA256SUMS.txt` (**installer not compiled**). Smoke test: `Title='Kokis Player'`, `HasGpuFlag=True`, `ExitCode=0`, `0` lingering processes.

## 15. HTTP 403 root-cause dossier & major Fullscreen / Settings UI lag fixes (2026-12-25)

**Change note:**
- **HTTP 403 documentation (`reports.md`, `report.md`):** Documented all known/suspected causes for the unresolved YouTube HTTP 403 mid-track cutoff (missing JS `n`-param challenge solver, missing PO tokens/BotGuard, `VISIONOS`-guest-before-auth ordering and cross-client format drift, SABR/UMP migration, `ChunkedRangeReader` request fingerprint, and prefetch interaction), chronological fixes tried, exact file-by-file line/symbol map, and permanent-fix requirements in `reports.md` (cross-referenced from `report.md`).
- **UI compositor & blur fixes (`web/style.css`):**
  - Removed inherited `backdrop-filter` from `#now-playing-sheet.immersive-sheet`, `.settings-window`, `.history-window`, and `dialog::backdrop` (previously forced invisible full-viewport blur behind the opaque fullscreen player and double-stacked blurs behind Settings/History).
  - Hid covered main-app layers (`body.sheet-open::before`, `#app-bg-art`, `#music-player`, `.app-nav`, `.quick-access-dock`) while fullscreen sheet is open, and paused hidden/scrolling `.md3-scrubber-wave-svg` animations under `body.sheet-open`, `body.modal-open`, and `body.is-scrolling`.
  - Downscaled `.sheet-art-blur img` to `25% x 25%` + `blur(7px)` + `translate3d(-50%, -50%, 0) scale(4.32)` (1/16th pixel area, identical 28px visual blur).
  - Removed `filter` transition and inactive `text-shadow` from `.lyrics-list li` (keeping glow only on `.active-line`), promoted `.lyrics-list` to a GPU layer (`contain: layout style paint`), and reduced `#sheet-queue-panel::before` blur kernel to `var(--md-blur-radius)`.
  - Isolated glass blur onto `::before` pseudo-elements for `#music-player.now-playing-bar` and `#app-titlebar` with matching `data-blur="off"`, `data-contrast="high"`, `prefers-reduced-transparency`, and `prefers-contrast` resets.
  - Switched `.md3-scrubber` track/wave clipping to `clip-path` + `translate3d` (no layout-width churn), removed `position: sticky` on `.settings-window .settings-pane > .surface-card > h3`, eliminated nested `backdrop-filter` inside modals/cards/queues, added `contain: layout style paint` to `.media-card`, and added `.is-scrolling-pane > * { pointer-events: none; }`.
- **JS hot-path & GPU flags (`web/shell.js`, `web/music.js`, `src-tauri/src/main.rs`):**
  - Added `syncModalOpenState()` (`body.modal-open` toggle + animated cover pause when Settings/History are open, wired on open/close and dialog `close` event).
  - Dirty-checked `syncSheetPlayback` (fast-pathing closed-sheet ticks while preserving `--scrubber-pct` sync) and `music.js` `refresh`/`syncPlayerScrubber` (pausing hidden main-bar scrubber while `body.sheet-open`).
  - Switched `smoothScrollLyricsTo` to native compositor `list.scrollTo({ top: dest, behavior: 'smooth' })` when available, and added `bindScrollHoverGuard` on `.settings-panes`, `.history-window-scroll`, `#lyrics-synced`, `#sheet-queue-list`, and `#queue-list`.
  - Removed `--enable-zero-copy` from `merge_webview2_gpu_args` for Windows D3D11 AMD Vega 8 driver compatibility while retaining `--enable-gpu-rasterization`, `--ignore-gpu-blocklist`, `--enable-smooth-scrolling`, and `--enable-features=CanvasOopRasterization`.
- **Tests & verification:** Node **82/82** pass, Python **4/4** pass, Cargo workspace **147/147** pass, Clippy `-D warnings` **0** warnings. Release build staged in `F:\kYuutube\builds\` with verified `SHA256SUMS.txt` (**installer not compiled**).
- **Benchmarks & smoke test:** Frontend: `extract_accent_2000_32x32_ms` **25.93 ms**, `queue_reorder_render_500` **0.508 ms** median (`0.389 ms` best), `lyrics_render_120x100` **0.54 ms** median (`0.201 ms` best), `lyric_highlight_sweep_120x30` **0.329 ms** median (`0.315 ms` best). Windows 18.5s idle: **384.89 MiB** RSS / **249.08 MiB** Private / **0.00%** avg & max CPU (15/15 samples). Core: `audio_fx` **3.66–4.48 ms**, `queue` **0.58–0.65 ms**, `history` **0.28–0.45 ms**, `playlist` **0.18–0.32 ms**. Smoke test: `Title='Kokis Player'`, `HasGpuFlag=True`, `HasZeroCopyFlag=False`, `CloseMainWindow=True`, `ExitCode=0`, `Lingering=0`.

## 16. GitHub publishing prep: end-user README, .gitignore for build outputs (2026-12-25)

**Change note:**
- Rewrote `README.md` (313 lines) for end users first, developers second: getting-started (installer + portable build), feature tour (playback, queue, lyrics incl. focus mode, library/local playlists, downloads, audio FX, backup, appearance, animated covers), keyboard-shortcut table verified against `web/shell.js` `handleKeydown`, a plain-language "how it works" diagram plus a component table (`src-tauri/`, `web/`, `crates/youtube-account|audio-spike|kyuutube-core`), privacy/security summary, honest known-limitations section (incl. the HTTP 403 stream issue pointing at `reports.md`), from-source build + packaging instructions, project layout, test commands, troubleshooting table, and disclaimer. Removed stale claims from the old README (97 checks, old binary sizes, "unfinished playback" wording) in favour of the v0.0.1 status in `src-tauri/tauri.conf.json` and note 15's verified 82 Node / 4 Python / 147 Rust results.
- `.gitignore`: added `/builds/` and `/releases/` so the ~175 MB of staged binaries and the installer are never committed (they ship as GitHub Release assets instead; verified with `git check-ignore`).
- **Tests:** `node --test tests/*.test.mjs` **82/82 pass**; confirmed every path linked from the README exists on disk (`web/kokis-icon.png`, `reports.md`, `PERFORMANCE.md`, `TEST_REPORT.md`, `docs/BUGFIX_NOTES.md`, `tools/build_installer.ps1`, `tools/bench_frontend.mjs`, `tools/run_windows_perf.ps1`, `.github/workflows/`). No Rust/web code changed, so no rebuild or installer run was needed; `builds/` and `releases/` contents are untouched.
- **Not done (needs your decision):** no `LICENSE` file exists — add one (e.g. MIT) before publishing if you want others to reuse the code; the working tree has many uncommitted changes from earlier rounds, so review `git status` before the first push.

## 17. README "To be fixed" rename, HTTP 403 marked fixed, agent-artifact/junk cleanup (2026-12-25)

**Change note:**
- `README.md`: renamed "Known limitations" → "To be fixed" everywhere (status callout, table of contents, Automatic recovery bullet, troubleshooting row, section heading + anchor `#to-be-fixed`). Replaced the HTTP 403 bullet with "HTTP 403 playback errors — fixed" (stream links refresh transparently mid-playback instead of cutting off), per user confirmation that the 403 fix landed. Removed the `reports.md` link from the README and the 403 row in Troubleshooting now points at the fixed status.
- **Cleanup — removed coding-agent artifacts & junk:** `report.md` and `reports.md` (agent-written status/403 dossier at repo root, untracked, now obsolete since 403 is fixed), `tests/__pycache__/` (Python bytecode), `src-tauri/gen/` (generated Tauri schemas, gitignored), `crates/youtube-account/tests/` (empty directory), and `.dockerignore` (stale: pointed at deleted `tools/Dockerfile.spike`).
- **Deliberately kept:** `tools/fixtures/tone.wav` — used by `crates/audio-spike/tests/native.rs`, `tools/package_spike.py`, and regenerable via `tools/make_sample.py`; `target/release/` (exactly the 4 runnable files, 126.7 MiB), `builds/`, and `releases/` (the staged distributables); `reports/windows-perf*.json` (current perf evidence referenced by `PERFORMANCE.md`).
- **Verification:** `node --test tests/*.test.mjs` **82/82 pass**; `python -m unittest discover -s tests -p test_release_provisioning.py` **4/4 pass** (results show as PowerShell `NativeCommandError` noise on a passing run; regenerated `__pycache__` removed again). `git status --ignored` now shows only `builds/`, `releases/`, `target/`, `tools/fixtures/`. Repo: 308.9 MiB / 83 files (excluding `.git`). No Rust/web code changed, so no rebuild was needed.

## 18. Kokis Mobile Phase 1: Dual Design Systems (Material 3 + iOS Liquid Glass), WKWebView art proxy & docs (2026-12-26)

**Change note (web UI, tests & docs slice):**
- **`web/index.html`:** Updated viewport meta to `width=device-width,initial-scale=1,viewport-fit=cover`, added `data-design="material3"` immediately after `data-palette="violet"` on `<html>`, linked `liquid-glass.css` right after `style.css`, and rebranded visible UI titles/labels (`<title>`, titlebar brand, `.brand-title`, `#settings-about-open`, `#about-heading`, and About summary) to **Kokis Mobile** while preserving all DOM IDs and strict CSP compliance. Left `web/diagnostics.html` unchanged.
- **`web/ui-common.js`:** Extended `cachedArtSrc(safeUrl, platformOverride)` with `isAppleWebView(...)` so Apple WKWebView (`ios`/`ipados`/`macos`/`darwin` via `platformOverride`, `document.documentElement.dataset.platform`, or UA fallback when `IS_TAURI_RUNTIME` is true) uses `kyuuart://localhost/img?u=<encoded>`, while Android/Windows/Linux Tauri runtimes continue using `http://kyuuart.localhost/img?u=<encoded>` and non-Tauri previews leave HTTPS URLs untouched.
- **`web/style.css`:**
  - Added `#now-playing-sheet.lyrics-focus.focus-bar-visible #sheet-focus-bar` alongside existing `:hover` / `:focus-within` reveal rules (matching `translate3d(0, 0, 0)`).
  - Appended mobile shell rules scoped to `html[data-platform="android"]` / `html[data-platform="ios"]`: `--titlebar-height: 0px`, hidden `#app-titlebar`, `env(safe-area-inset-*)` padding/offsets across `.top-bar`, `.app-main`, `.app-nav`, `#music-player.now-playing-bar`, `.queue-drawer`, `.md3-snackbar`, and `#now-playing-sheet` (including `#sheet-close` and `.sheet-focus-zone`), and `>= 48x48px` Android touch targets + pill `.nav-indicator`. Strictly used `--md-*` tokens and `var(--md-sys-shape-corner-*)` with zero hardcoded colors or radii. Desktop appearance is untouched.
- **`web/liquid-glass.css` [NEW]:** Created the iOS Liquid Glass design system strictly scoped under `html[data-design="liquid-glass"]` (including inside `@media` blocks). Defines `--lg-*` optical glass tokens for `dark`, `black`, and `light` themes (translucent layers, specular top/bottom inner rims, hairline borders, `blur(28px) saturate(190%)`, deep ambient shadows, SF font stack, concentric radii, and spring easing). Styles `.app-nav` as a floating capsule tab bar above `env(safe-area-inset-bottom)`, `#music-player.now-playing-bar` as a matching floating capsule mini-player with circular glass play/pause button, translucent `.top-bar`, `.search-pill-form`, cards, track rows, capsule pills, `.queue-drawer`, `.md3-context-menu`, `.quick-access-tooltip`, `.md3-snackbar`, dialogs (`#settings-window`, `#history-window`, `#about-dialog`, `#playlist-picker-dialog`), and fullscreen `#now-playing-sheet` + `#sheet-focus-bar`. Includes full fallbacks for `@media (prefers-reduced-transparency: reduce)`, `@media (prefers-contrast: more)`, `@media (prefers-reduced-motion: reduce)`, `data-blur="off"`, and `data-contrast="high"`.
- **`web/shell.js`:** Added `normalizePlatformOs`, `applyPlatformDesign(info)` (supporting optional `localStorage['kokis.designOverride']` limited to `'material3'` / `'liquid-glass'`), and `detectPlatformDesign()` (invokes `get_platform_info` with graceful desktop `material3` fallback). Exposed `applyPlatformDesign` on `window.__KYUUTUBE_SHELL__`. Wired tap-to-toggle `focus-bar-visible` on `#sheet-lyrics-pane` during `sheetLyricsFocus` (ignoring interactive buttons/links/`role="button"` synced lines/focus controls) and cleared `focus-bar-visible` when exiting lyrics focus or closing `#now-playing-sheet`.
- **Tests (`tests/md3-contrast.test.mjs`, `tests/shell-ui.test.mjs`):** Updated `Kokis Mobile` branding assertions; added tests enforcing `viewport-fit=cover`, `data-design="material3"`, `liquid-glass.css` link order, 100% selector scoping under `html[data-design="liquid-glass"]`, capsule/specular/safe-area/a11y rules, `style.css` mobile shell & focus-bar rules, `applyPlatformDesign` + `kokis.designOverride`, `cachedArtSrc` WKWebView vs WebView2/Android URL routing, and touch tap-to-toggle `focus-bar-visible` with reset on close.
- **Docs (`docs/MOBILE_PORT_PLAN.md` [NEW], `AGENTS.md`, `README.md`):** Added the 5-phase Android (Material 3, Media3/ExoPlayer, `DynamicsProcessing`, Keystore, isolated WebView login, Material You, predictive back) & iOS (Liquid Glass, optional `UIGlassEffect`/`UIVisualEffectView`, AVPlayer/AVAudioEngine, `AVAudioUnitEQ`, Keychain, `WKWebView` login, CarPlay) architecture diagram, security invariants, and CI/CD workflows; updated `AGENTS.md` to cross-platform `kokis-mobile` checks; updated `README.md` overview, branding, project layout, and roadmap link.
- **Verification:** `node --test tests/*.test.mjs` **85/85 pass** (`1926.6 ms`); `node tools/bench_frontend.mjs`: `extract_accent_2000_32x32_ms` **43.6 ms**, `queue_reorder_render_500` **0.575 ms** median (**0.522 ms** best / **1.081 ms** p95), `lyrics_render_120x100` **0.548 ms** median (**0.332 ms** best / **1.779 ms** p95), `lyric_highlight_sweep_120x30` **0.619 ms** median (**0.504 ms** best / **1.371 ms** p95). No Rust files edited by this slice; no commits made.

## 19. Kokis Mobile Phase 2: Native Background Audio Plugin Integration (Media3/ExoPlayer & AVPlayer) & Remote Actions (2026-12-27)

**Change note:**
- **Workspace & plugin wiring (`Cargo.toml`, `src-tauri/Cargo.toml`):** Added `plugins/tauri-plugin-kokis-audio` to workspace `members` and `default-members`, added `tauri-plugin-kokis-audio = { path = "../plugins/tauri-plugin-kokis-audio" }` to `src-tauri/Cargo.toml`, and set `tauri = { version = "2.12", features = [] }` so Cargo resolves `tauri 2.12.4` + `tauri-plugin 2.7.2` cleanly alongside Linux `webkit2gtk 2.0.2` (avoiding a `tauri-utils` resolution downgrade to `2.11.6`).
- **Rust mobile audio orchestration (`src-tauri/src/lib.rs`):**
  - Registered `.plugin(tauri_plugin_kokis_audio::init())` on `tauri::Builder::default()`, preserving 100% of desktop `libmpv` playback while automatically subscribing mobile native `trigger("remote-action", ...)` events to WebView `"kokis-audio://remote-action"`.
  - Removed all Phase 1 `MOBILE_AUDIO_STUB_ERR` stubs and replaced mobile `Audio::proxy` with `Audio::engine: Mutex<Option<MobileAudioEngine<tauri::Wry>>>`. Ungated `Audio::prefetched`, `take_prefetched`, `has_prefetched`, `store_prefetched`, `spawn_prefetch_next_track`, `music_track_from_queue`, and `parse_duration_text` so mobile gets instant next-track prefetch parity with desktop.
  - Added `now_playing_metadata_from_track(&MusicTrack) -> NowPlayingMetadata` (parsing `duration_text` and validating `thumbnail_url` via `sanitize_thumbnail_url`), `with_mobile_engine`, and `ensure_mobile_engine_and_apply_fx`.
  - Wired full mobile `play_music` parity: offline verified download check -> playback cache check -> prefetched/fresh `resolve_music_stream_with_quality` -> `MobileAudioEngine::load_file_with_metadata` / `load_stream_with_metadata` (with `StreamRefreshFn` lease rotation, sequential `StreamCacheTarget` tee, and sanitized `NowPlayingMetadata`) -> fast stream-error/startup polling -> `core.history.record_play` -> `spawn_prefetch_next_track`.
  - Wired mobile `play_sample`, `pause`, `seek`, `volume`, `set_mute`, `snapshot`, `stop_music`, `pause_if_sleep_timer_expired`, `shutdown_app`, and live `AudioFxConfig` propagation in `set_audio_fx`, `settings_update`, and `backup_import`.
  - Added cross-target unit test `now_playing_metadata_from_music_track_sanitizes_artwork_and_parses_duration`.
- **Frontend remote-action handling (`web/shell.js`, `tests/shell-ui.test.mjs`):**
  - Subscribed to `kokis-audio://remote-action` via `listenFn` when available and added `handleRemoteAudioAction(payload)` (exposed on `window.__KYUUTUBE_SHELL__`) dispatching `play`, `pause`, `toggle`, `next`, `previous`, finite non-negative `seek`, and `stop` while safely ignoring invalid/unknown payloads.
  - Added unit test verifying all remote action dispatches, invalid seek/action guards, and `kokis-audio://remote-action` listener wiring.
- **Docs (`docs/MOBILE_PORT_PLAN.md`, `docs/BUGFIX_NOTES.md`):** Marked Phase 1 *(Completed)* and Phase 2 *(Implemented — host & Android cross-compile verified; on-device Emulator/iOS Simulator runtime smoke pending Phase 5 `tauri android/ios init`)*.
- **Verification:** Host `cargo test -p kokis-mobile` **10/10 pass**, `cargo clippy -p kokis-mobile --all-targets -- -D warnings` **0 warnings**, Android ARM64 `cargo clippy --target aarch64-linux-android -p tauri-plugin-kokis-audio -p kokis-mobile --lib -- -D warnings` **0 warnings**, and `node --test tests/*.test.mjs` **86/86 pass**.

## 20. Kokis Mobile Phase 3: Secure Credential Storage (Keystore/Keychain), In-App Mobile Login Sheet & Native File Export (2026-12-29)

**Change note:**
- **Workspace & plugin wiring (`Cargo.toml`, `src-tauri/Cargo.toml`):** Added `plugins/tauri-plugin-kokis-auth` to workspace `members` and `default-members`, and added `tauri-plugin-kokis-auth = { path = "../plugins/tauri-plugin-kokis-auth" }` to `src-tauri/Cargo.toml`.
- **Cross-platform session cookie validation & mobile login (`src-tauri/src/session_login.rs`):**
  - Extracted pure-Rust cookie validation and prioritized header-building constants/helpers (`MUSIC`, `MAX_COOKIE_HEADER_BYTES`, `AUTH_SIGNING_COOKIES`, `SESSION_IDENTITY_COOKIES`, `SETTLED_SESSION_COOKIES`, `PRIORITY_SESSION_COOKIES`, `valid_cookie_part`, `build_cookie_header`, `has_complete_session_cookies`, `has_settled_session_cookies`) into a cross-platform `mod shared` with cross-target unit tests, eliminating desktop/mobile duplication.
  - Preserved 100% of `mod desktop` behavior and URL allowlist on desktop targets.
  - Removed `MOBILE_LOGIN_STUB_ERR` completely and implemented `mod mobile` using `tauri_plugin_kokis_auth::KokisAuthExt`: `begin_music_login` opens the isolated native login sheet at `https://music.youtube.com/`, `finish_music_login` extracts cookies on a blocking thread, builds and validates the bounded prioritized cookie header via `shared`, verifies and commits via `account.save_music_session(header)` (into Android Keystore / iOS Keychain via `MobileSecretStore`), and closes the sheet cleanly; `cancel_music_login` calls `close_login(true)`; `clear_login_profile` calls `clear_login_data()`; `has_login_profile` returns `false`; `refresh_music_session` verifies active login-sheet cookies if open or returns `"Session expired; sign in again"`.
- **Mobile `Account::with_store` & MediaStore/Files export (`src-tauri/src/lib.rs`):**
  - Registered `.plugin(tauri_plugin_kokis_auth::init())` on `tauri::Builder::default()` (automatically forwarding cookie-free native `"login-ready"` events to `"music-login-ready"`).
  - Preserved desktop `Account::new(publisher_client())` + pre-setup `.manage(account)` 100% intact; on mobile (`android`/`ios`), initialized `Account::with_store(publisher_client(), Box::new(MobileSecretStore::new(app.kokis_auth().clone())))` inside `.setup()` with visitor prewarm and `app.manage(account)`.
  - Added cross-target `mime_type_for_audio_ext(ext: &str) -> &'static str` + unit test (`m4a`/`mp4` -> `audio/mp4`, `webm`/`opus` -> `audio/webm`, `mp3` -> `audio/mpeg`, default `application/octet-stream`).
  - Kept desktop `download_track_direct` (`user_downloads_export_dir` + atomic copy) 100% intact; on mobile, routed `download_track_direct` through `app.kokis_auth().export_file(ExportFileRequest { ... })` using either the verified offline download path or a temporary staged download in `core.data_dir.join("exports")` cleaned up via RAII drop guard after export.
- **Docs (`docs/MOBILE_PORT_PLAN.md`, `docs/BUGFIX_NOTES.md`):** Marked Phase 3 *(Implemented — host & Android ARM64 cross-compile verified; on-device Keystore/Keychain & login sheet smoke pending Phase 5 `tauri android/ios init`)*.
- **Verification:** Host `cargo test -p kokis-mobile` **12/12 pass**, `cargo clippy -p kokis-mobile --all-targets -- -D warnings` **0 warnings**, Android ARM64 `cargo clippy --target aarch64-linux-android -p tauri-plugin-kokis-auth -p kokis-mobile --lib -- -D warnings` **0 warnings**, Android ARM64 `cargo check --target aarch64-linux-android -p kokis-mobile --lib --tests` clean, zero `MOBILE_LOGIN_STUB_ERR` remaining.

## 21. Kokis Mobile Phase 4: Platform-Native Polish, Gestures, Material You / Liquid Glass Sync, Predictive Back & Automotive Integration (2026-12-29)

**Change note:**
- **Workspace & Rust plugin integration (`Cargo.toml`, `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`):**
  - Added `plugins/tauri-plugin-kokis-platform` to workspace `members` and `default-members`, added `tauri-plugin-kokis-platform = { path = "../plugins/tauri-plugin-kokis-platform" }` to `src-tauri/Cargo.toml`, and registered `.plugin(tauri_plugin_kokis_platform::init())` on `tauri::Builder::default()`.
  - Added `build_automotive_sections(core: &CoreState) -> Vec<AutomotiveSection>` mapping `core.queue.state().tracks` (`up_next`), `core.playlists.list()` (`playlists`), and `core.downloads.overview().items` (`downloads`) through `sanitize_automotive_sections` (bounding counts, stripping control chars, and enforcing the 9-host artwork allowlist), plus cross-target unit test `build_automotive_sections_maps_queue_playlists_and_downloads`.
  - Registered all 7 platform Tauri commands in `tauri::generate_handler![]`: `platform_haptic`, `platform_system_appearance`, `platform_set_system_bars`, `platform_configure_liquid_glass`, `platform_set_can_go_back`, `platform_share_track`, and `platform_sync_automotive`. Desktop behavior remains unchanged.
- **Markup & Stylesheets (`web/index.html`, `web/style.css`, `web/liquid-glass.css`):**
  - Added `#design-system-group` (`Auto` / `Material 3` / `Liquid Glass`, `role="group"`) in `#settings-pane-appearance` and non-interactive `<div class="sheet-drag-handle" aria-hidden="true"></div>` at the top of `#now-playing-sheet`.
  - Added `--kyuu-dynamic-type-scale: 1` on `:root` with mobile-only font scaling (`calc(100% * var(--kyuu-dynamic-type-scale, 1))` and `[data-font-scale]` variants), `.sheet-drag-handle` pill styling (hidden on desktop, visible on mobile), `#now-playing-sheet.sheet-dragging` (`transition: none; transform: translate3d(0, var(--sheet-drag-y, 0px), 0)`), and `@media (min-width: 600px)` adaptive tablet/foldable mobile rail layout anchored to `env(safe-area-inset-top, 0px)` — strictly using `--md-*` tokens and `var(--md-sys-shape-corner-*)`.
  - Added strictly scoped `html[data-design="liquid-glass"]` rules in `web/liquid-glass.css`: luminous `.sheet-drag-handle`, active spring press feedback (`scale(0.96)` with reduced-motion reset), tablet workspace padding guard, and `[data-native-glass="true"]` underlay sync (letting native iOS `UIGlassEffect` / `UIVisualEffectView` shine cleanly behind the floating capsule zone while preserving optical CSS fallback when unavailable or disabled).
- **Frontend platform UX (`web/shell.js`):**
  - Wired `setDesignPreference('auto' | 'material3' | 'liquid-glass')` syncing `localStorage['kokis.designOverride']`, `data-design`, `#design-system-group` `aria-pressed`, selection haptic, and iOS native Liquid Glass.
  - Added mobile-only `triggerHaptic(style)` (wired on nav switches, play/pause, sheet open/close, and swipe skip), `syncSystemBars(darkIcons)` on theme changes, and `applySystemAppearance(appearance)` (Dynamic Type clamping to `0.85..=1.5`, Android Material You `#rrggbb` -> `rgbToOklch` / `nearestPaletteForHue` accent fallback when `dynamic_colors` is enabled with no active track accent, and iOS `platform_configure_liquid_glass` -> `data-native-glass="true"` toggle).
  - Implemented 10-step predictive back stack (`computeCanGoBack`, `syncCanGoBack`, `handleMobileBackNavigation`) unwinding context menu -> dialogs (`#settings-window`, `#history-window`, `#about-dialog`, `#playlist-picker-dialog`) -> sheet queue -> lyrics focus -> cover fullscreen -> Now Playing sheet -> queue drawer -> detail view -> non-home view -> native exit, syncing `platform_set_can_go_back` on every overlay/nav transition.
  - Added touch swipe-down dismiss on `#now-playing-sheet` (`evaluateSheetSwipeDismiss` / `handleSheetSwipeGesture`) and horizontal track skip on `#music-player` (`evaluateMiniPlayerSwipe` / `handleMiniPlayerSwipeGesture`), `shareTrackNative(track)` (validating 11-char IDs -> `https://music.youtube.com/watch?v=<id>`), debounced `scheduleAutomotiveSync()`, and `handleAutomotivePlay(payload)` subscribed to `kokis-platform://appearance-changed`, `kokis-platform://back-requested`, and `kokis-platform://automotive-play`.
- **Tests & Docs (`tests/md3-contrast.test.mjs`, `tests/shell-ui.test.mjs`, `docs/MOBILE_PORT_PLAN.md`, `docs/BUGFIX_NOTES.md`):**
  - Added CSS/markup test in `tests/md3-contrast.test.mjs` and 5 unit tests in `tests/shell-ui.test.mjs` covering design toggle, full 10-step predictive back stack, system appearance / Material You / Dynamic Type / system bars / native glass, swipe gestures, native share, and automotive playback. Marked Phase 4 implemented in `docs/MOBILE_PORT_PLAN.md`.
- **Verification:** Host `cargo test --workspace` **182/182 pass** (`kokis-mobile` 13, `tauri-plugin-kokis-platform` 9, `tauri-plugin-kokis-auth` 9, `tauri-plugin-kokis-audio` 6, `kyuutube-audio-spike` 20+4, `kyuutube-core` 17, `kyuutube-youtube-account` 104); `cargo clippy --workspace --all-targets -- -D warnings` **0 warnings**; Android ARM64 `cargo clippy --target aarch64-linux-android -p tauri-plugin-kokis-platform -p kokis-mobile --lib -- -D warnings` **0 warnings** and `cargo check --target aarch64-linux-android -p kokis-mobile --lib --tests` clean; `node --test tests/*.test.mjs` **92/92 pass**; `python3 -m unittest discover -s tests -p test_release_provisioning.py` **4/4 pass**; `node tools/bench_frontend.mjs` clean (`extract_accent_2000_32x32_ms: 39.9ms`, `queue_reorder_render_500 median: 0.845ms`, `lyrics_render_120x100 median: 0.648ms`, `lyric_highlight_sweep_120x30 median: 0.677ms`).

## 22. Kokis Mobile Phase 5: Mobile Performance Profiler, Release Assets, Multi-ABI NDK & CI/CD Distribution (2026-12-29)

**Change note:**
- **Mobile performance & CSS GPU/battery budget profiler (`tools/bench_mobile.mjs` [NEW], `PERFORMANCE.md`):**
  - Created zero-dependency VM DOM + static CSS profiler (`node tools/bench_mobile.mjs [--json] [--check-budgets]`) measuring cold shell init (`ios` Liquid Glass & `android` Material 3), 100× design-system switch roundtrips (`setDesignPreference` / `applyPlatformDesign`), 500-track mobile queue reorders, 120-line synced lyrics render & highlight sweeps, and 1,000× swipe-gesture + predictive-back evaluations (`evaluateSheetSwipeDismiss`, `evaluateMiniPlayerSwipe`, `computeCanGoBack`).
  - Added static CSS layer auditing across `web/style.css` (28 active `backdrop-filter` rules, 29 `none`-resets) and `web/liquid-glass.css` (14 active `backdrop-filter` rules, 6 `none`-resets) enforcing **0** active `backdrop-filter` declarations on scrolling list row classes (`.track-item`, `.track-main-btn`, `.track-list li`, `.lyrics-list li`, `.track-row`) and verifying `@media (prefers-reduced-transparency: reduce)` + `@media (prefers-reduced-motion: reduce)` fallbacks.
  - Appended the **Kokis Mobile Performance Baseline & Profiling Targets (Phase 5)** section to `PERFORMANCE.md` with real measured baselines and physical hardware profiling procedures (Android `adb shell dumpsys batterystats` / `gfxinfo` / Perfetto; iOS Xcode Instruments Time Profiler + Animation Hitches + Energy Log).
- **Mobile icons, privacy manifests, templates & idempotent patcher (Phase 5 assets slice):**
  - Updated `src-tauri/tauri.conf.json` with Tauri v2 mobile SDK floors (`bundle.android.minSdkVersion: 24`, `bundle.iOS.minimumSystemVersion: "15.0"`) while preserving strict CSP and capabilities.
  - Added `tools/generate_mobile_icons.py` generating Android adaptive + Material You monochrome launcher icons (`src-tauri/android-templates/res/`) and opaque RGB zero-alpha iOS `AppIcon.appiconset` (`src-tauri/ios-templates/Assets.xcassets/AppIcon.appiconset/`), consolidated `PrivacyInfo.xcprivacy`, `Info.plist.overlay.xml`, optional `--enable-carplay` overlay & entitlements, idempotent `tools/configure_mobile_project.py` (`--android`, `--ios`, `--enable-carplay`, `--check`), and `tests/test_mobile_packaging.py`.
- **Multi-ABI Android NDK verification & CI/CD release pipelines (Phase 5 NDK & CI slices):**
  - Added `tools/check_android_rust.sh` verifying `cargo check` + strict `cargo clippy -- -D warnings` across `aarch64-linux-android`, `x86_64-linux-android`, and `armv7-linux-androideabi`.
  - Added pure-Python release packager `tools/package_mobile_release.py` (commit SHA, semver, ZIP/APK/AAB/IPA magic bytes, `--signed` vs `--allow-unsigned-preview` gate, `BUILD_INFO.json`, self-verified `SHA256SUMS.txt`, `--verify`), `tests/test_mobile_release.py`, and GitHub Actions workflows `.github/workflows/{ci-verify,android-build,ios-build}.yml` with ephemeral keystore/keychain cleanup (`if: always()`).
- **Release checklist & repo documentation (`docs/RELEASE_CHECKLIST.md` [NEW], `docs/MOBILE_PORT_PLAN.md`, `README.md`, `AGENTS.md`):**
  - Created comprehensive Android & iOS physical-hardware smoke, security, accessibility, automotive, and store/sideload release verification guide in `docs/RELEASE_CHECKLIST.md`.
  - Added a Phase 1–5 completion status table and marked Phase 5 implemented in `docs/MOBILE_PORT_PLAN.md`.
  - Updated `README.md` (5-phase overview, **Building & CI (Android & iOS)** quick-reference, project layout, and testing commands) and `AGENTS.md` (standing `bash tools/check_android_rust.sh`, `python3 -m unittest discover -s tests -p "test_*.py"`, and `node tools/bench_mobile.mjs --check-budgets` gates).
- **Measured mobile & core baselines (2026-12-29, Linux `6.18.65 x86_64`, `node v22.23.5`, `rustc 1.100.0`):**
  - `node tools/bench_mobile.mjs --check-budgets`: **PASS** (`shell_cold_init_ms`: `3.026 ms` [`2.902 ms` iOS / `3.041 ms` Android], `design_switch_100x_ms`: `2.205 ms`, `queue_reorder_500_median_ms`: `0.681 ms` [`< 12.0 ms`], `lyrics_render_120_median_ms`: `0.591 ms` [`< 6.0 ms`], `lyric_highlight_sweep_120x30_median_ms`: `0.651 ms` [`< 6.0 ms`], `gesture_and_back_1000x_ms`: `6.915 ms` [`2.31 µs/eval`], `per_row_backdrop_filter_violations`: `0`, `reduced_transparency_fallback`: `true`, `reduced_motion_fallback`: `true`).
  - `node tools/bench_frontend.mjs`: `extract_accent_2000_32x32_ms`: `35.42 ms`, `queue_reorder_render_500`: `0.511 ms` median, `lyrics_render_120x100`: `0.509 ms` median, `lyric_highlight_sweep_120x30`: `0.636 ms` median.
  - `cargo test -p kokis-mobile perf_benchmark_core_operations -- --nocapture` (debug profile): `queue_500_set_shuffle_50steps_ms`: `1.53 ms`, `history_100_records_and_stats_ms`: `0.60 ms`, `playlist_50_tracks_and_backup_ms`: `3.03 ms`, `audio_fx_chain_10k_iters_ms`: `26.59 ms`.

## 23. Beta 1 (`v0.1.0-beta.1`) CI compilation fixes, packaging parity & GitHub Pre-release (2026-12-29)

**Change note:**
- **Beta 1 release prep & publisher pipeline (`src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `tools/configure_mobile_project.py`, `.github/workflows/beta-release.yml`):**
  - Bumped app version to `0.1.0-beta.1` and stripped prerelease suffixes from `CFBundleShortVersionString` (`0.1.0-beta.1` -> `0.1.0`) in `tools/configure_mobile_project.py` with unit coverage in `tests/test_mobile_packaging.py`.
  - Removed stale desktop-only workflows (`.github/workflows/feasibility.yml`, `.github/workflows/alpha-release.yml`).
  - Added `.github/workflows/beta-release.yml` to verify green Android/iOS workflow run IDs against `source_sha`, download and verify artifacts via `tools/package_mobile_release.py --verify`, generate unified `SHA256SUMS.txt` (fixed self-hashing bug by writing `../SHA256SUMS.txt` before moving into `release-assets/`), publish a non-draft GitHub Pre-release (`v0.1.0-beta.1`), and re-download assets to pass `sha256sum --check SHA256SUMS.txt`.
- **Android SDK & Gradle/Kotlin CI fixes (`.github/workflows/{ci-verify,android-build}.yml`, `plugins/tauri-plugin-kokis-audio/android/src/main/java/com/thxrul/kokis/audio/KokisPlaybackService.kt`, `plugins/*/android/build.gradle.kts`):**
  - Replaced deprecated `android-actions/setup-android@v3` (which failed with `Warning: Failed to find package 'tools'` on `ubuntu-24.04`) with direct `cmdline-tools/*/bin/sdkmanager --sdk_root="$SDK_ROOT"` discovery and `GITHUB_PATH`/`GITHUB_ENV` exports in both `ci-verify.yml` and `android-build.yml`.
  - Upgraded `android-build.yml` to OpenJDK 21 and installed `platforms;android-36` + `build-tools;36.0.0` (alongside 35/35.0.0) required by `:tauri-android`, moved `Run Android plugin Kotlin JVM unit tests` immediately after `Build Android APK / AAB` (because `tauri-build` creates `tauri.settings.gradle` during `cargo tauri android build`, not `init`), added immediate `cargo-tauri` cache restore/save, and printed `ls -lh dist/android`.
  - Fixed Media3 1.5.1 constructor mismatch in `KokisPlaybackService.kt:226` (`DefaultMediaSourceFactory(this, dataSourceFactory)` -> `DefaultMediaSourceFactory(dataSourceFactory)`).
  - Bumped `compileSdk = 36` (keeping `targetSdk = 35` and `minSdk = 24`) in all three Android plugin `build.gradle.kts` files to satisfy `:tauri-android` `checkReleaseAarMetadata`.
  - Verified live green Android build (`52545727513` on `2bd863f`): all 3 ABIs (`arm64-v8a`, `armeabi-v7a`, `x86_64`), all 3 Kotlin JVM unit test suites, and `KokisMobile-0.1.0-beta.1-android-universal-beta.apk` (30M, v1+v2+v3 beta-signed & `apksigner` verified) + `KokisMobile-0.1.0-beta.1-android-app-universal-release.aab` (16M).
- **iOS Swift/Xcode & cross-platform test fixes (`tests/test_mobile_packaging.py`, `plugins/*/build.rs`, `plugins/tauri-plugin-kokis-audio/ios/Sources/KokisAudioPlugin/KokisAudioFxTap.swift`, `.github/workflows/ios-build.yml`):**
  - Updated `test_icon_generator_is_deterministic` to verify exact byte-for-byte SHA-256 determinism across two same-host runs and cross-platform template parity (`exact` non-PNG bytes, exact PNG size/mode, and `<= 1` LSB channel diff via `PIL.ImageChops.difference`) to accommodate macOS ARM64 NEON / Apple zlib PNG encoding differences.
  - Set `IPHONEOS_DEPLOYMENT_TARGET=15.0` both in `ios-build.yml` (`jobs.ios-build.env`) and as a default in all three plugin `build.rs` scripts so `tauri-utils` (`src/build.rs:29`) no longer overrides `Package.swift`'s `.iOS(.v15)` down to `13.0`.
  - Fixed `MTAudioProcessingTapCreate` out-parameter in `KokisAudioFxTap.swift:652` to use ARC-managed `MTAudioProcessingTap?` instead of `Unmanaged<MTAudioProcessingTap>?`.
  - Moved web/Python preflight before Rust/`tauri-cli` install in `ios-build.yml`, added immediate `cargo-tauri` cache restore/save, printed `ls -lh dist/ios`, and included `${APP_VERSION}` in `SIM_ZIP` and `DEV_IPA` filenames to eliminate double-prefixing in `package_mobile_release.py`.
- **Docs (`README.md`):** Updated Beta 1 Android `.aab` filename verbatim to `KokisMobile-0.1.0-beta.1-android-app-universal-release.aab` and updated the Appearance, How it works, Moving parts, and Privacy & security sections to reflect Android (Material 3 / Media3 / Keystore), iOS (Liquid Glass / AVQueuePlayer / Keychain), and Desktop (`libmpv`).
- **iOS CI runner mitigation (`.github/workflows/ios-build.yml`, `tests/test_mobile_release.py`, `README.md`, `docs/MOBILE_PORT_PLAN.md`):** Switched `ios-build.yml` from `macos-15` to `macos-15-intel` (with `x86_64-apple-ios` added to `rustup target add`, `${{ runner.arch }}`-scoped Cargo and `cargo-tauri` cache keys so x64 hosts never restore ARM64 binaries, `--release` on the simulator Rust prebuild to avoid compiling `aarch64-apple-ios-sim` twice, and `ONLY_ACTIVE_ARCH=NO` on both `xcodebuild build` invocations so Intel macOS cross-compiles `ARCHS=arm64` simulator `.app` and device `.ipa` bundles cleanly) to resolve December 2026 GitHub-hosted macOS ARM64 runner acquisition timeouts (`The job was not acquired by Runner of type hosted even after multiple attempts`). Because Homebrew dropped macOS Intel `x86_64` bottles in September 2026, `ios-build.yml` also sets `HOMEBREW_NO_AUTO_UPDATE=1`, pre-installs the SHA-256-verified universal `XcodeGen 2.49.1` release binary, and stubs `idevicesyslog` during CI to avoid 20+ minute source builds of `xcodegen`, `libimobiledevice`, and `openssl@4`.
- **iOS SwiftPM verification & official Tauri CLI packaging (`.github/workflows/ios-build.yml`, `.github/workflows/beta-release.yml`, `README.md`):** Verified all **32/32** SwiftPM iOS plugin tests passing live on `macos-15-intel` (Xcode 26.3, Swift 6.2.4, iOS 26.2 SDK: `KokisAudioTests` 10/10, `KokisAuthTests` 10/10, `KokisPlatformTests` 12/12) in run `52596752883`. Replaced manual `xcodebuild build` calls (which failed because Tauri's `xcode-script` requires `cli-options-server.json` hosted by `tauri ios build`) with `cargo tauri ios build --target x86_64 --no-sign --ci` (matching `cargo-mobile2`'s Intel Simulator architecture) and `cargo tauri ios build --target aarch64 --no-sign --ci` (unsigned ARM64 device `.ipa`), updated the Rust prebuild to `x86_64-apple-ios`, bumped the job timeout to 60 minutes, and updated `README.md` + `beta-release.yml` Simulator notes to specify `x86_64` (native on Intel Macs, Rosetta Simulator on Apple Silicon). Added a step-scoped `xcodebuild` archive wrapper to work around upstream `tauri-apps/tauri#14453` on Xcode 26 + Intel macOS (rewriting `archive` calls to `generic/platform=iOS Simulator` + `SUPPORTED_PLATFORMS=iphonesimulator` for `iphonesimulator` and `generic/platform=iOS` + `SUPPORTED_PLATFORMS=iphoneos` + `ARCHS=arm64` for `iphoneos`, preventing Xcode 26 from falling back to `Any iOS Device` and emptying `ARCHS`).

## 24. iOS black screen on launch: main-thread mobile IPC deadlock & missing `UIApplicationSceneManifest` (2026-12-29)

**Symptoms & evidence:**
- Reported as opening directly to a black screen on iOS (`v0.1.0-beta.1`).
- Reproduced on the iOS 26.2 Simulator (`macos-15-intel`, run `52630104055`) using `KokisMobile-0.1.0-beta.1-ios-simulator.zip`: both Dark Mode (`screen-dark-3s.png`, `screen-dark-11s.png`) and Light Mode (`screen-light-10s.png`) rendered pure `#000000` black with a white status bar while the process stayed alive (`PID 4914` / `6999`).
- Unified logs showed two distinct defects:
  1. **Main-thread IPC deadlock after `didFinishLoadForFrame`:** `tauri://localhost` assets (`schemeHandler=3`) loaded 10/10 and `WKWebView` reached `WebPageProxy::didFinishLoadForFrame` (`22:52:09.189`). IPC call `taskID=75` (`account_status`, `async fn` + `spawn_blocking`) completed at `22:52:09.220`, but `taskID=76..80` started at `22:52:09.210..501` and never completed.
  2. **Missing `UIApplicationSceneManifest` on iOS 26+:** UIKit logged `Stack[KeyWindow] ... Taking no further action for migration from LastOneWins -> SystemShellManaged as there are no scenes` and `Key window needs update: 0; currentKeyWindowScene: 0x0; evaluatedKeyWindowScene: 0x105f0ef70; currentApplicationKeyWindow: 0x0; evaluatedApplicationKeyWindow: 0x0` (explaining why even Light Mode before JS finished loading was pure `#000000` black with a white status bar instead of `systemBackgroundColor`).

**Root causes:**
1. **Main-thread deadlock (`src-tauri/src/lib.rs`):** In Tauri v2.12.4, synchronous `#[tauri::command]` handlers execute on the WebView main thread, while `PluginHandle::run_mobile_plugin` dispatches Swift selectors onto `PluginManager.shared.ipcDispatchQueue` (a background serial queue) and blocks synchronously on `rx.recv().unwrap()`. Meanwhile `KokisPlatformPlugin.{setSystemBarStyle, configureLiquidGlass, shareTrack}` dispatch to `DispatchQueue.main.async` and `triggerHaptic`/`getSystemAppearance` use `runOnMain` (which also dispatches asynchronously to the main queue from `ipcDispatchQueue`), and `KokisAudioEngine` uses `DispatchQueue.main.sync`. Because `platform_*` (`lib.rs:193-245`) and mobile audio/FX/sleep-timer commands (`play_sample`, `pause`, `seek`, `volume`, `set_mute`, `snapshot`, `stop_music`, `set_audio_fx`, `sleep_timer_status`, `settings_update`, `backup_import`) were synchronous `fn`s, calling `platform_set_system_bars` / `platform_configure_liquid_glass` / `platform_system_appearance` on boot deadlocked the main thread immediately.
2. **Missing `UIScene` manifest (`src-tauri/ios-templates/Info.plist.overlay.xml`):** Without `UIApplicationSceneManifest`, `tao 0.37.1` sees `!scene_lifecycle_enabled()`, runs `on_app_ready()` during `didFinishLaunchingWithOptions`, creates `TaoUIWindow` before any `UIWindowScene` exists, and calls `makeKeyAndVisible()` on a scene-less window. On iOS 26 (which runs apps on the scene lifecycle regardless), `connect_scene()` later attaches `setWindowScene:` without calling `makeKeyAndVisible()`, leaving `evaluatedApplicationKeyWindow: 0x0` (and failing the iOS 27 SDK static scene-lifecycle validator documented in `tauri-apps/tauri#15719`).

**Fix:**
- `src-tauri/src/lib.rs`: Converted all 7 `platform_*` commands, the 7 mobile `#[cfg(any(target_os = "android", target_os = "ios"))]` audio commands (`play_sample`, `pause`, `seek`, `volume`, `set_mute`, `snapshot`, `stop_music`), and `set_audio_fx`, `sleep_timer_status`, `settings_update`, `backup_import` to `async fn` running blocking plugin/engine calls inside `tauri::async_runtime::spawn_blocking`. Updated `with_mobile_engine` to accept `&Arc<Audio>`. Added regression test `mobile_plugin_commands_are_async_off_main_thread`.
- `src-tauri/ios-templates/Info.plist.overlay.xml`: Added `UIApplicationSceneManifest` with `UIApplicationSupportsMultipleScenes = false` and `UIWindowSceneSessionRoleApplication` declaring `Default Configuration` with `UISceneDelegateClassName = TaoSceneDelegate`. CarPlay opt-in (`Info.plist.carplay.overlay.xml`) continues to override `UIApplicationSupportsMultipleScenes = true` and append `CPTemplateApplicationSceneSessionRoleApplication` cleanly.
- `tests/test_mobile_packaging.py`: Added assertions verifying `TaoSceneDelegate` in `Info.plist.overlay.xml`, default `configure_mobile_project.py --ios` output, and `--enable-carplay` merge preservation.

**Checks:**
- `node --test tests/*.test.mjs`: **92/92 pass**
- `python3 -m unittest discover -s tests -p "test_*.py"`: **21/21 pass (3 skipped)**
- `node tools/bench_mobile.mjs --check-budgets`: **PASS**
- `KYUUTUBE_MPV_LIBRARY=/usr/lib/x86_64-linux-gnu/libmpv.so.2 KYUUTUBE_NULL_OUTPUT=1 cargo test --locked --workspace`: **183/183 pass** (`kokis-mobile` 14/14, including `mobile_plugin_commands_are_async_off_main_thread`)
- `cargo clippy --locked --workspace --all-targets -- -D warnings`: **0 warnings**
- **CI cache key fix (`18550f2`, `.github/workflows/ios-build.yml`):** Initial `ios-build.yml` run `52634680016` failed because GitHub restored a pre-rename `kokis-mobile` Swift PCH module cache path inside `target/`. Bumped the Cargo cache key and `restore-keys` prefix to `kokis-ios-v2-`.
- **Live CI & iOS 26.2 Simulator verification:**
  - `ci-verify.yml` (`52634681166` on `69c6816`): **PASS** (1m58s).
  - `ios-build.yml` (`52636097976` on `18550f2`): **PASS** (30m03s; Rust iOS Simulator library, all SwiftPM plugin tests, unsigned Simulator `.zip`, and ARM64 sideload `.ipa`, artifact `kokis-mobile-ios`).
  - Temporary iOS 26.2 Simulator launch verification (`52640899226` on `debug/ios-sim-diag`, deleted afterward): both Dark Mode (`screen-dark-25s.png`, `415,589 B`) and Light Mode (`screen-light-25s.png`, `415,750 B`) rendered the full Liquid Glass UI instead of `#000000` black (`71,692 B` previously); `KeyWindow` attached cleanly (`evaluatedApplicationKeyWindow: 0x10370ee80` vs `0x0` previously); all URL scheme / IPC tasks completed (`schemeHandler=1` 9/9, `schemeHandler=2` 23/23, `schemeHandler=3` 29/30 with 0 pending).
  - Follow-up notes (out of scope for the black-screen fix): unsigned Simulator builds log `SecError -34018` on Keychain lookup (no entitlements); narrow portrait header wraps `"Kokis Mobile"` onto two lines and stacks `"Sign in"` / `"About"`.

## 25. iOS 27.2.1 black-screen hardening, Xcode 27 / Tauri 2.13.1 upgrade & Liquid Glass UI overhaul (2026-12-30)

**Root causes (iOS 27.2.1 black screen & CI readiness):**
1. **Stale `v0.1.0-beta.1` release:** The previously published `v0.1.0-beta.1` tag predated §24's async IPC deadlock and `UIApplicationSceneManifest` fixes.
2. **Unsafe native glass underlay (`KokisLiquidGlassBackdrop.swift`):** `KokisLiquidGlassBackdrop` previously imported `ObjectiveC.runtime`, called `unsafeBitCast` to create runtime `UIGlassEffect` / `UIVisualEffectView` underlays behind `WKWebView`, and flipped `webView.isOpaque = false` with `.clear` backgrounds on `webView` and `webView.scrollView` — risking opaque-black or invisible compositing on iOS 27.2.1.
3. **Swift 6.4 / Xcode 27 plugin symbol visibility (`tauri#16130`):** All three `@_cdecl("init_plugin_kokis_*")` entrypoints were internal (`func initPlugin() -> Plugin`) instead of `public func initPlugin() -> Plugin`.
4. **Outdated Tauri / Wry / Tao & Intel CI runner:** Prior `tauri 2.12.4` / `wry 0.57.0` / `tao 0.37.1` and `macos-15-intel` (`x86_64` Simulator) needed upgrading to `tauri 2.13.1` / `wry 0.58.2` / `tao 0.38.0` and arm64 `xcode-27` (`Xcode_27.2.app`, `aarch64-sim`).

**iOS 27.2.1 & toolchain fixes:**
- `plugins/tauri-plugin-kokis-audio/ios/Sources/KokisAudioPlugin/KokisAudioPlugin.swift`, `plugins/tauri-plugin-kokis-auth/ios/Sources/KokisAuthPlugin/KokisAuthPlugin.swift`, `plugins/tauri-plugin-kokis-platform/ios/Sources/KokisPlatformPlugin/KokisPlatformPlugin.swift`: Changed all three `@_cdecl("init_plugin_kokis_*")` functions to `public func initPlugin() -> Plugin`. `KokisPlatformPlugin` now calls `liquidGlassBackdrop.applyOpaqueGround(webView: webview)` in `load(webview:)` and passes `webView: self.webView` in `setSystemBarStyle`.
- `plugins/tauri-plugin-kokis-platform/ios/Sources/KokisPlatformPlugin/KokisLiquidGlassBackdrop.swift`: Removed `ObjectiveC.runtime`, `unsafeBitCast`, `createRuntimeGlassEffect`, `createVisualEffect`, `UIVisualEffectView` underlay insertion, and all `isOpaque = false` / `.clear` mutations. Keeps `webView.isOpaque = true` with opaque `#131316` dark / `#F2F2F7` light ground synced across load, bar-style updates, configure, Reduce Transparency changes, and teardown. `configure(...)` preserves the 7-command IPC contract and returns `LiquidGlassResponse(applied: false, nativeGlassAvailable: Self.isNativeGlassAvailable)`.
- `plugins/tauri-plugin-kokis-platform/ios/Tests/KokisPlatformTests/KokisPlatformValidationTests.swift`: Added `testLiquidGlassBackdropKeepsOpaqueGroundAndReturnsAppliedFalse` (guarded by `#if canImport(UIKit) && canImport(WebKit)`).
- `src-tauri/Cargo.toml` + `Cargo.lock`: Upgraded `tauri` `2.12.4 -> 2.13.1`, `tauri-runtime` `2.12.2 -> 2.13.1`, `tauri-runtime-wry` `2.12.2 -> 2.14.0`, `tauri-utils` `2.10.2 -> 2.11.1`, `tauri-{build,codegen,macros,plugin}` `2.7.x -> 2.8.1`, `wry` `0.57.0 -> 0.58.2`, `tao` `0.37.1 -> 0.38.0`, and Linux `webkit2gtk` `2.0.2 -> 3` (`gtk` `0.18.2 -> 0.19.0`) to resolve the `gdk-sys` `0.18`/`0.19` mismatch required by `tauri 2.13.1`.
- `.github/workflows/ios-build.yml`, `.github/workflows/beta-release.yml`, `tests/test_mobile_release.py`: Migrated `ios-build.yml` to `runs-on: xcode-27` (arm64 macOS 27), preferring `/Applications/Xcode_27.2.app` (skipping RC/beta builds), dropped `x86_64-apple-ios`, bumped Cargo (`kokis-ios-v3-...`) and `tauri-cli` (`-v3`, `--version "^2.13"`) cache keys, switched prebuild to `aarch64-apple-ios-sim`, added `ARCHS=arm64` for `iphonesimulator` in the `xcodebuild` archive shim, and switched Simulator build to `--target aarch64-sim` (`src-tauri/gen/apple/build/arm64-sim`). Updated `beta-release.yml` release notes for `arm64` Simulator + CSS Liquid Glass / `refraction.js`, and updated `expected_runner` in `tests/test_mobile_release.py`.

**Liquid Glass UI overhaul (`xenitv1/liquid-glass-skill` / `apple-liquid-glass`):**
- `web/refraction.js` (new) + `web/index.html`: Added CSP-safe refraction module (zero `<style>`/`<script>` injection, zero `innerHTML`, zero `setAttribute('style', ...)`, zero `style.cssText`; uses CSSOM `setProperty`/`removeProperty` and PNG data URIs allowed by `img-src 'self' data:`). Strictly gated on `data-design="liquid-glass"`, `data-blur !== "off"`, `data-contrast !== "high"`, and `!prefers-reduced-transparency`; Chromium gets live backdrop lensing while Safari/WKWebView keeps 3-layer CSS glass. Added `<div class="scroll-edge" aria-hidden="true"></div>` right after `.top-bar` and `data-refract` on `.top-bar`, `.app-nav`, `#music-search`, `#music-player`, and `#sheet-focus-bar` (never on `#main`).
- `web/liquid-glass.css`: Rebuilt completely with 100% of selectors (including inside `@media`/`@supports`) scoped under `html[data-design="liquid-glass"]`. Strict two-layer separation: opaque Apple semantic content layer (`#131316`/`#1D1D20`/`#2C2C2E` dark, `#F2F2F7`/`#FFFFFF` light, `#000000`/`#161618`/`#222226` AMOLED) with `backdrop-filter: none` and `0.5px` hairlines vs 3-layer Regular glass chrome (`--lg-blur` + directional 1px `::before` bevel rim via `mask-composite: exclude`/`xor` + top `::after` specular sheen). Clear glass + dimming layer restricted to `#now-playing-sheet` artwork controls. Fixed portrait iPhone chrome: single-row `.top-bar` (`flex-wrap: nowrap`, `#view-subtitle` hidden below `600px`, monochromatic `44px` `#account-pill`/`#about-open` capsules), sticky `24px` `.scroll-edge` masked `blur(6px)` dissolve, floating `64px` capsule `.app-nav` with visible `11px` `.nav-label` text and single active tint, high-contrast buttons/cards, and all 6 accessibility/support fallbacks (`@supports not (backdrop-filter)`, `prefers-reduced-transparency`, `prefers-reduced-motion`, `prefers-contrast: more`, `[data-blur="off"]`, `[data-contrast="high"]`).
- `web/shell.js`: Added `kokis.themeExplicit` tracking so iOS automatically follows system Dark/Light (`prefers-color-scheme` on first frame and `appearance.darkMode` from native IPC, surviving default backend `settings.theme = "dark"`) until the user explicitly picks a theme in `#theme-mode-group`. Triggers `window.LiquidGlassRefraction?.refresh?.()` on theme/platform changes.
- `tests/md3-contrast.test.mjs`, `tests/shell-ui.test.mjs`: Updated assertions for strict scoping, tokens, 3-layer rim/sheen, `.scroll-edge`, CSP static safety of `refraction.js`, opaque content layers, single-row header, visible labels, `>= 44px` hit targets, all 6 fallbacks, `applied: false` handling, and iOS system Dark/Light auto-follow.

**Local verification (verifier pass on Linux VM):**
- `node --test tests/*.test.mjs`: **92/92 pass** (0 failed, 1.65s)
- `python3 -m unittest discover -s tests -p "test_*.py"`: **21 tests OK** (3 skipped, 9.50s)
- `node tools/bench_mobile.mjs --check-budgets`: **PASS** (`budgets_passed: true`, `per_row_backdrop_filter_violations: 0`, `reduced_transparency_fallback: true`, `reduced_motion_fallback: true`, `liquid-glass.css` **5** active `backdrop-filter` rules / **18** `none`-resets)
- `cargo test --locked --workspace`: **183/183 pass** (`kokis-mobile` 14, `kyuutube-audio-spike` 20+4, `kyuutube-core` 17, `kyuutube-youtube-account` 104, `tauri-plugin-kokis-audio` 6, `tauri-plugin-kokis-auth` 9, `tauri-plugin-kokis-platform` 9)
- `cargo clippy --locked --workspace --all-targets -- -D warnings`: **0 warnings**
- Static audit: **0** unscoped selectors in `web/liquid-glass.css`; `src-tauri/tauri.conf.json` CSP (`img-src 'self' data: ...`) permits `refraction.js` PNG data URIs; `kokis-player` (`46fb4eb`) and `kokis-android` (`70469d9`) untouched.
- **Live CI, iOS 27.2 Simulator & release verification (on `b91ad24`):**
  - `ci-verify.yml` (`52694571754`): **PASS** (`Rust Host Tests & Clippy` 3m48s, `Web Tests, Python Packaging/Release Tests & Mobile Perf Budgets` 12s).
  - `ios-build.yml` (`52694582405`, `xcode-27` arm64, `Xcode 27.2` `27B52`, `Apple Swift 6.4.2`, `iPhoneSimulator27.2.sdk`): **PASS**; SwiftPM tests **33/33 passed** (`KokisAudioTests` 10/10, `KokisAuthTests` 10/10, `KokisPlatformTests` 13/13 including `testLiquidGlassBackdropKeepsOpaqueGroundAndReturnsAppliedFalse`); packaged and verified `KokisMobile-0.1.0-beta.1-ios-arm64-unsigned.ipa` (4,608,997 B) and `KokisMobile-0.1.0-beta.1-ios-simulator.zip` (4,530,471 B, `arm64`).
  - Temporary iOS 27.2 Simulator verification (`52700882007` on `debug/ios27-sim-verify`, deleted locally & remotely afterward; `iPhone 18 Pro`, `iOS-27-2`, `DTXcode 2720`, `DTSDKName iphonesimulator27.2`, `lipo: arm64`, `UIApplicationSceneManifest -> TaoSceneDelegate`): **0 Kokis crashes**; both **Dark Mode** (`ios27_sim_dark.png`, 379,608 B — `#131316`/`#1D1D20` surfaces + white status bar) and **Light Mode** (`ios27_sim_light.png`, 416,979 B — `#F2F2F7`/`#FFFFFF` grouped surfaces + dark status bar) launched cleanly on cold start with single-row header, opaque elevated welcome card, readable high-contrast buttons, and floating `64px` Liquid Glass capsule tab bar with directional bevel rim, visible `11px` labels, and single active tint.
  - `beta-release.yml` (`52702145744`): **PASS** (15s); republished `v0.1.0-beta.1` with `b91ad24` assets (`KokisMobile-0.1.0-beta.1-ios-arm64-unsigned.ipa` 4,608,997 B replacing pre-fix 4,574,150 B IPA, `KokisMobile-0.1.0-beta.1-ios-simulator.zip` 4,530,471 B, `BUILD_INFO-ios.json` 578 B, `SHA256SUMS.txt` 309 B).

## 26. iOS Sign-In Flow Fixes & Retrine / 16-Reference Liquid Glass UI Redesign

**User report:** Signing in was broken on iOS, and the UI still did not match Apple Liquid Glass; requested researching `oneulddu/Retrine` plus at least 10 Liquid Glass UI references.

**Root causes (iOS sign-in):**
1. **Mobile start URL mismatch (`src-tauri/src/session_login.rs`):** `mod mobile` opened bare `https://music.youtube.com/` (mobile landing/promo page on iPhone) instead of Google's `ServiceLogin` → YouTube signin handler → `music.youtube.com` redirect (proven by desktop and `Ivorisnoob/iKoda`).
2. **Embedded `WKWebView` User-Agent & WebAuthn passkey dead-end (`KokisLoginSheet.swift`):** Bare `WKWebView` omits `Version/... Safari/...` (rejected by Google Sign-In), and WebKit exposes `PublicKeyCredential` even though sideloaded/unsigned Tauri apps lack Apple's browser passkey entitlement.
3. **Over-strict subframe allowlist (`KokisLoginSheet.swift`):** Google Sign-In / 2FA / reCAPTCHA subframes on `*.gstatic.com`, `apis.google.com`, `content.googleapis.com`, `www.recaptcha.net`, and `recaptcha.google.com` were canceled.
4. **Short cookie probe & trapped sheet (`KokisLoginSheet.swift`):** Polling stopped after 3 attempts (1.2s), with no manual `Done` button, no load progress bar, and no navigation error UI.
5. **Opaque Keychain error & guest-mode header Sign in pill (`web/native-account.js`, `web/shell.js`):** `OSStatus -34018` (`errSecMissingEntitlement` on unsigned/missing-entitlement builds) fell through to a generic error message, and clicking `#account-pill` while in Guest Mode navigated to `home` without clearing `guest` (leaving `#welcome-section` hidden).

**Root causes (Liquid Glass aesthetic):**
- Flat `#131316` / `#F2F2F7` grounds gave translucent chrome zero color or depth to refract.
- Solid opaque card chrome boxed in `#welcome-section`, paired with solid buttons and a full-width sticky `.top-bar` divider instead of floating translucent glass capsules, opposing-corner bevel rims, and a borderless ambient hero.

**Changes:**
- `plugins/tauri-plugin-kokis-auth/src/models.rs`, `plugins/tauri-plugin-kokis-auth/src/lib.rs`, `src-tauri/src/session_login.rs`: Extended `validate_login_start_url` to allow HTTPS `music.youtube.com` or `accounts.google.com/ServiceLogin` (no userinfo, port 443 only), switched `mobile::begin_music_login` to `MOBILE_LOGIN_START`, removed unused `MUSIC` import, and updated Rust unit tests.
- `plugins/tauri-plugin-kokis-auth/ios/Sources/KokisAuthPlugin/KokisAuthValidation.swift`, `KokisLoginSheet.swift`, `Tests/KokisAuthTests/KokisAuthValidationTests.swift`: Added `isAllowedLoginSubframeURL` (`*.gstatic.com`, `apis.google.com`, `content.googleapis.com`, `www.recaptcha.net`, `recaptcha.google.com` strictly for non-main-frame HTTPS port-443 subframes) and `hasCompleteSessionCookies`; set standard iOS Safari `customUserAgent`; injected document-start `hidePasskeysScriptSource` (zero message handlers, zero credential reads); added trailing `Done` `UIBarButtonItem`, `UIProgressView` observing `estimatedProgress`, load-error alert (Retry/Close, ignoring `NSURLErrorCancelled` & WebKit `102`), tightened subframe check to `scheme == "about"`, and expanded `probeSettledCookies` to 15×0.4s (6s) with `probeGeneration` cancellation. Updated SwiftPM tests.
- `web/native-account.js`, `web/shell.js`: Surfaced actionable `OSStatus -34018` (unsigned build) and other `iOS Keychain` / `OSStatus` errors plus `"then tap Done."`; coerced `Boolean(state && state.has_session)`; added `leaveGuestMode` and invoked it from `#account-pill` when browsing as guest.
- `web/liquid-glass.css`: Redesigned around 16 references (`oneulddu/Retrine` — `SGGlass.h/m`, `SGLegacyGlassRim.h`, `SGPageWash.m`, `SGGlassThumb.m`, `SGBackdrop.m`, and 5 screenshots; Apple HIG & Adopting Liquid Glass; iOS 27 Liquid Glass tuning; Liquid Glass Design music player / tab bar / Spotify guides; `kube.io`; LogRocket; Viral Patel; `mkbabb/glass-ui`; `conorluddy/LiquidGlassReference`; `nikdelvin/liquid-glass`; `Ivorisnoob/iKoda`; `My-Name-Is-Jeff/vitrine`; `xenitv1/liquid-glass-skill`). Added luminous aurora ambient wash (Dark, AMOLED, Light), transparent floating `.top-bar` with grouped glass capsules, `SGLegacyGlassRim.h` 135° opposing-corner bevel rim strictly on `::before`, iOS 27 darkened outer ring + inner catch-light shadows, borderless floating `#welcome-section` hero with `kokis-icon.png` glass medallion, balanced display typography, layered glossy top sheen on prominent tinted CTAs, floating translucent `62px` `.app-nav` capsule with raised glass loupe active pill, floating translucent `#music-player` pill with plain symbols, translucent `30px` sheets/dialogs, Clear glass + 35% dim strictly inside `#now-playing-sheet`, zero per-row/card `backdrop-filter`, and all 6 fallbacks. Fixed high-contrast `.media-card` selector typo (`[data-design="liquid-glass"][data-contrast="high"]`).
- `tests/md3-contrast.test.mjs`, `tests/native-session-ui.test.mjs`, `tests/shell-ui.test.mjs`: Updated Liquid Glass CSS assertions and added unit tests for `OSStatus -34018`, Keychain error mapping, `Complete sign-in` / `tap Done` prompt, `leaveGuestMode`, and `#account-pill` click behavior in Guest Mode.

**Local verification (Linux VM):**
- `node --check web/refraction.js web/shell.js web/native-account.js`: **PASS**
- `node --test tests/*.test.mjs`: **95/95 pass** (0 failed, 1.55s)
- `python3 -m unittest discover -s tests -p "test_*.py"`: **21 tests OK** (3 skipped, 9.22s)
- `node tools/bench_mobile.mjs --check-budgets`: **PASS** (`budgets_passed: true`, `per_row_backdrop_filter_violations: 0`, `reduced_transparency_fallback: true`, `reduced_motion_fallback: true`, `liquid-glass.css` 11 active / 20 none-resets)
- `cargo test --locked --workspace`: **183/183 pass** (`kokis-mobile` 14, `kyuutube-audio-spike` 20+4, `kyuutube-core` 17, `kyuutube-youtube-account` 104, `tauri-plugin-kokis-audio` 6, `tauri-plugin-kokis-auth` 9, `tauri-plugin-kokis-platform` 9)
- `cargo clippy --locked --workspace --all-targets -- -D warnings`: **0 warnings**
- **Follow-up visual fix (`024c89e`):** Pixel sampling of the initial `f2cbfc4` iOS 27.2 Simulator screenshots (`52711583530`, `ios27_sim_dark_v2.png` / `ios27_sim_light_v2.png`) revealed the aurora wash was flat (`#0A0A0F` / `#EEF1F8`) because `web/style.css` sets an opaque background on `html`, causing `body`'s opaque fill to paint on top of `body::before { z-index: -2; }`. Moved `background-color: var(--lg-ground)` onto `html[data-design="liquid-glass"]`, set `body` to `background: transparent`, placed `body::before` at `z-index: -1` (without `contain`/`transform`), and added a regression assertion in `tests/md3-contrast.test.mjs`. Re-verified `node --test tests/*.test.mjs` (**95/95 pass**) and `node tools/bench_mobile.mjs --check-budgets` (**PASS**, 0 violations).
- **Live CI, iOS 27.2 Simulator & release verification (on `024c89e`, following initial green pass on `f2cbfc4`):**
  - `ci-verify.yml`: `52707891033` (`f2cbfc4`) **PASS** (Rust 2m10s, Web/Python/Perf 15s); `52714849135` (`024c89e`) **PASS** (Rust 2m19s, Web/Python/Perf 14s).
  - `ios-build.yml` (`xcode-27` / Xcode 27.2): `52707914371` (`f2cbfc4`) **PASS** (23m19s, artifact `18224377558`); `52714848039` (`024c89e`) **PASS** (25m12s, artifact `18228460230`). SwiftPM iOS plugin tests **34/34 passed** on both runs (`KokisAudioTests` 10/10, `KokisAuthTests` 11/11 including `testLoginStartUrlAllowsMusicYoutubeAndGoogleServiceLogin` and `testSubframeAllowlistAndCompleteCookies`, `KokisPlatformTests` 13/13).
  - Temporary iOS 27.2 Simulator verification (`iPhone 18 Pro Max`, `com.thxrul.kokis.mobile`, `arm64`, branches deleted locally & remotely afterward): `52711583530` (`f2cbfc4`) and `52719754688` (`024c89e`, 6m1s) — **0 Kokis crash reports**; final screenshots `ios27_sim_dark_v3.png` (2.7 MB) and `ios27_sim_light_v3.png` (2.3 MB) confirm the luminous aurora wash (`(20, 33, 67)` / `(27, 22, 47)` / `(12, 33, 52)` / `(38, 13, 33)` dark; `(197, 217, 251)` / `(229, 226, 251)` / `(217, 234, 240)` / `(242, 227, 243)` light) refracts cleanly through floating header glass capsules, borderless hero medallion, translucent CTA pills, and floating `62px` capsule tab bar with raised `Home` loupe and `11px` labels, alongside the actionable `OSStatus -34018` unsigned-build notice.
  - `beta-release.yml` (`52722524479`): **PASS**; republished `v0.1.0-beta.1` with `024c89e` assets (`KokisMobile-0.1.0-beta.1-ios-arm64-unsigned.ipa` 4,613,530 B, `KokisMobile-0.1.0-beta.1-ios-simulator.zip` 4,538,309 B, `BUILD_INFO-ios.json` 578 B, `SHA256SUMS.txt` 309 B).

## 27. Monochrome iOS 26+ Liquid Glass, Interactive Tab-Bar Loupe, Library Fix & iOS Audio Playback Repair (2026-12-30)

**User report:** Remove colored highlights and all gradients across the app (no colored tap/focus highlights around playlists/albums/elements); remove the signed-in and About pills plus `"kokis mobile"` text at the top and enlarge the icon only; implement the iOS 26+ Liquid Glass floating bottom bar with sliding/dragging magnifying loupe; fix broken playback; remove the audio scrubber style selector; replace colorful Material 3 UI elements with monochrome Liquid Glass elements; fix the broken Library menu (`photo-1.png`–`photo-4.png`).

**Root causes:**
1. **Broken iOS playback:** `select_audio_format` picked `audio/webm; codecs="opus"` across all qualities on iOS while `proxy.rs` hardcoded `Content-Type: audio/mp4` with no `.m4a` extension; `AVQueuePlayer` cannot decode WebM/Opus. Secondary issues: `MTAudioProcessingTap` attached unconditionally even when all DSP was disabled, `player.rate` forced during stall buffering, no `.readyToPlay` resume, missing `NSError`/underlying/`errorLog` diagnostics, duplicate upstream byte-0 range probes, missing `deriveLowResThumb` fallback in `renderArtwork`, and `play()` `catch` leaving `#play-pause` stuck on pause.
2. **Broken Library layout:** `#library-tabs` lacked `flex: 0 0 auto; flex-shrink: 0; min-width: max-content;` so filter pills squished and overlapped, and 4 inline track-row action buttons squeezed track titles/artists on narrow phone widths alongside circular thumbnails.
3. **Gradients, colored highlights & cluttered chrome:** Previous aurora gradients, M3 accent focus/hover rings, sticky header pills (`#account-pill`, `#about-open`, brand wordmark), and the `#scrubber-style-group` selector conflicted with the requested monochrome iOS 26+ Liquid Glass style.

**Changes:**
- **iOS audio playback pipeline:**
  - `crates/youtube-account/src/music.rs`: Added `select_audio_format_inner(..., cfg!(target_os = "ios"))` to reject `audio/webm`/`audio/ogg` on iOS, accept `audio/mp4`/`audio/aac`/`audio/mpeg`, and rank `mp4a` `audio/mp4` (2) > non-`mp4a` `audio/mp4` (1) > `aac`/`mpeg` (0) across `Low`/`Normal`/`High`; extended `audio_ext_from_mime` for `aac`/`mp3`; propagated `.with_mime_type(mime_type)` on `RemoteMedia`; added `ios_avplayer_selection_rejects_webm_and_prefers_mp4a_across_qualities`.
  - `crates/audio-spike/src/lib.rs`: Added `sanitize_audio_mime`, `mime_type: Option<String>` on `RemoteMedia` (`.with_mime_type(...)` / `.mime_type()`), and propagated to `ActiveStream` and test literals.
  - `crates/audio-spike/src/proxy.rs`: Added `stream_content_type_and_ext` and `parse_stream_seq` (accepts `<seq>` or `<seq>.<ext>` for `m4a|mp4|aac|mp3|webm|ogg`); emitted `/stream/{token}/{seq}.{ext}` with dynamic `Content-Type` header; cached initial byte-0 fetch (`<= STREAM_INITIAL_CHUNK_BYTES`, 512 KiB) in `ActiveProxyEntry` / `ReaderSnapshot` while preserving `cache_tee` (`record_chunk` + `finish_if_complete`); added `proxy_emits_mime_content_type_rejects_bad_ext_and_caches_initial_chunk`.
  - `plugins/tauri-plugin-kokis-audio/src/models.rs`, `src/lib.rs`, `ios/Sources/KokisAudioPlugin/KokisAudioValidation.swift`: Updated Rust `validate_loopback_stream_url` and Swift `isAllowedLoopbackURL` to permit a single optional allowlisted extension suffix on the final path segment only (`[A-Za-z0-9_-]+` stem), with unit tests.
  - `plugins/tauri-plugin-kokis-audio/ios/Sources/KokisAudioPlugin/KokisAudioEngine.swift`: Attached `MTAudioProcessingTap` lazily only when DSP (`eqEnabled || normalize || skipSilence`) is enabled via `needsAudioTap` / `syncAudioTapOnMain`; used `defaultRate` + `play()` on iOS 16+ (and conditional `rate` on iOS 15); resumed on `.readyToPlay` when `!isPaused && player.timeControlStatus == .paused`; enriched playback errors via `formatPlaybackError` (`NSError` domain/code, `NSUnderlyingErrorKey`, `errorLog` event comment).
  - `plugins/tauri-plugin-kokis-audio/ios/Tests/KokisAudioTests/KokisAudioValidationTests.swift`: Added loopback extension tests, `testNeedsAudioTapOnlyWhenDspEnabled`, and `#if os(iOS)` `testEnginePlaysLoopbackM4aStreamOverHttpRange` (synthesizes a 0.6s AAC `.m4a` via `AVAssetWriter` and streams it through a local POSIX HTTP/1.1 Range server).
  - `web/music.js`: Added `deriveLowResThumb` fallback in `renderArtwork`; reset `paused = true` + UI state in `play()` `catch`; marked inline search actions `.track-inline-action` and appended `.track-more-btn`.
- **Scrubber removal, mobile `•••` menu & header cleanup:**
  - `web/index.html`, `web/shell.js`, `web/style.css`: Forced `data-scrubber="straight"` and removed `#scrubber-style-group` (keeping `scrubber_style: 'straight'` in `settings_update` for Rust compatibility); added `add-queue`, `add-playlist`, and `download` to `#track-context-menu` with anchor-based positioning; marked 4 inline track actions `.track-inline-action` and added `.track-more-btn` (hidden in `web/style.css` so Material 3 desktop/Android retain 4 inline buttons).
- **Interactive Liquid Glass magnifying tab-bar loupe:**
  - `web/refraction.js`: Added CSP-safe `initGlassTabBar()` mounting `.lg-tab-loupe` (`aria-hidden="true"`) with `.lg-loupe-lens > .lg-loupe-strip` (inert clones stripped of `id`/`data-view`/`aria-*`/`title`/`tabindex`) and `.lg-loupe-rim`. Captures pointers after `>= 4px` drag, rAF-smooths loupe position with velocity stretch (`1.0..1.08`), fires selection haptic via `platform_haptic`, dispatches target `.click()` via `st.internalClick = true` before arming `st.suppressClick = true`, respects `prefers-reduced-motion` / `data-motion="reduced"`, and syncs via `MutationObserver`, `ResizeObserver`, `resize`, `document.fonts.ready`, and `syncTabBar`.
- **Monochrome iOS 26+ Liquid Glass CSS:**
  - `web/liquid-glass.css`: Rewritten strictly under `html[data-design="liquid-glass"]` with **0 gradients** (`linear-gradient`/`radial-gradient`/`conic-gradient`). Neutral dark/AMOLED/light tokens overriding `[data-contrast]`, `[data-palette]`, `[data-custom-accent="true"]`, `[data-dynamic-colors="true"]`; neutralized hover/focus/active rings, outlines, and colored highlights (`opacity: 0.78; transform: none;` tap feedback). Non-sticky transparent header hiding `#account-pill`, `#about-open`, `#view-subtitle`, and `.brand-title > span` with a `48px × 48px` rounded icon only. Floating `.app-nav` capsule with bulging `74px` dragging loupe (`--lg-loupe-drag-bg`, dimmed underlying tabs, tightened `scale(1.26)` magnified strip). Horizontal scrollable `#library-tabs` (`flex: 0 0 auto; min-width: max-content; white-space: nowrap;`), `48px` rounded-square `.track-thumb`, single-line ellipsis rows showing only `.track-more-btn`. Single-row mini-player hiding `.seek-row`, `.np-progress-row`, `.np-right`, `#prev-track`, `#player-shuffle`, `#player-repeat`. Single-line `22px` Settings header with stray `.color-accent-unified` border/padding removed and `#setting-animated-covers` kept visible. Preserved all 6 accessibility/fallback rules and zero per-row `backdrop-filter`.
- **Tests:**
  - `tests/md3-contrast.test.mjs`, `tests/shell-ui.test.mjs`: Updated assertions for straight scrubber default, monochrome zero-gradient Liquid Glass CSS, icon-only header, loupe, horizontal `#library-tabs`, 5 search/track actions with `.track-more-btn`, and context menu `add-queue`/`add-playlist`/`download` actions.

**Local verification (Linux VM + headless Chrome v2 previews):**
- `node --check web/refraction.js web/shell.js web/music.js web/native-account.js`: **PASS**
- `! rg -n "gradient\\(" web/liquid-glass.css`: **PASS** (0 hits)
- `node --test tests/*.test.mjs`: **96/96 pass** (0 failed)
- `python3 -m unittest discover -s tests -p "test_*.py"`: **21 tests OK** (3 skipped)
- `node tools/bench_mobile.mjs --check-budgets`: **PASS** (0 per-row `backdrop-filter` violations, 9 active `backdrop-filter` rules, `reduced-transparency=true`, `reduced-motion=true`)
- `cargo test --locked --workspace`: **PASS** (0 failed)
- `cargo clippy --locked --workspace --all-targets -- -D warnings`: **0 warnings**
- Headless Chrome v2 previews (dark & light Library + Settings, inspected after fixing `.seek-row` mini-player leak, loupe label rim clearance, and Settings header wrap / `.color-accent-unified` hairline): confirmed clean single-row mini-player, centered magnified tab loupe inside the `74px` bulging rim, single-line Settings title with no stray hairline, zero gradients, and non-overlapping scrollable Library chips.
- **Beta 2 (`0.1.1-beta.2`) version bump & docs:** Updated `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `Cargo.lock`, `README.md` (Beta 2 `v0.1.1-beta.2` links and iOS-only install instructions), and `.github/workflows/beta-release.yml` defaults.
- **CI & Xcode 27.2 verification:**
  - `ci-verify.yml`: `52769111563` (`8ccb79b`) **PASS** (Rust 2m18s, Web/Python/Perf 22s); `52774270770` (`1691a91`) **PASS** (Rust 2m13s, Web/Python/Perf 28s).
  - `ios-build.yml` (`xcode-27` / Xcode 27.2):
    - `52769150964` (`8ccb79b`): Rust `aarch64-apple-ios-sim` build & Swift compilation passed; `KokisAudioValidationTests` 11/12 passed (`testNeedsAudioTapOnlyWhenDspEnabled` + loopback extension tests passed). `testEnginePlaysLoopbackM4aStreamOverHttpRange` failed inside the `AVAssetWriter` test fixture (`Code=4`).
    - `52774269562` (`1691a91`, switched fixture to synchronous `AVAudioFile` + `SO_NOSIGPIPE` + suffix byte ranges + request counter): `AVAudioFile` fixture succeeded, `KokisAudioValidationTests` 11/12 passed, and `testEnginePlaysLoopbackM4aStreamOverHttpRange` stalled with `pos=Optional(0.0) dur=nil eof=false paused=false requests=1 streamError=nil`. Added iOS-15-safe `debugStateDescription()` and `LoopbackRangeTestServer.requestLog` so the next `xcode-27` run captures full `AVQueuePlayer`/`AVPlayerItem`/HTTP Range diagnostics.
    - Temporary `debug/audio-sim-diag` diagnostic runs (branch deleted locally & remotely): `52781020935` caught an unguarded `player.defaultRate` (iOS 16+); subsequent runs `52777934126`, `52782198465`, `52788003896` (`macos-15`), and `52790999055` (`[xcode-27, macos-latest]`) all timed out at 15m0s with GitHub's annotation *"The job was not acquired by Runner of type hosted even after multiple attempts"* / *"Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times."*
  - `ci-verify.yml`: `52794340414` (`92f6614`) **PASS** (Rust 2m27s, Web/Python/Perf 19s); `52799320431` (`cb81401`) **PASS** (Rust 2m18s, Web/Python/Perf 17s).
  - `ios-build.yml` (`xcode-27` / Xcode 27.2): `52799316083` attempt 2 (`cb81401404124d7cb25e743eee1afe210c781e7a`, after switching `LoopbackRangeTestServer` to dedicated `Thread`s + adding deterministic `URLSession` `bytes=0-1` → `206` probe + `25s` startup deadline): **PASS**. All **36/36** SwiftPM iOS plugin tests passed (`KokisAudioTests` **12/12**, including `testEnginePlaysLoopbackM4aStreamOverHttpRange` **passed in 3.657s** and `testNeedsAudioTapOnlyWhenDspEnabled` **passed in 0.001s**; `KokisAuthTests` **11/11**; `KokisPlatformTests` **13/13**).
  - `beta-release.yml` (`52807373670`): **PASS** (22s); published pre-release **`v0.1.1-beta.2`** (`Kokis iOS v0.1.1-beta.2 (Beta 2)`) at `https://github.com/thxrul/kokis-ios/releases/tag/v0.1.1-beta.2` with checksum-verified assets:
    - `KokisMobile-0.1.1-beta.2-ios-arm64-unsigned.ipa` (4,619,187 B)
    - `KokisMobile-0.1.1-beta.2-ios-simulator.zip` (4,544,261 B)
    - `BUILD_INFO-ios.json` (578 B)
    - `SHA256SUMS.txt` (309 B)
  - *Note: Optional live iOS 27.2 Simulator screenshot job was skipped during publication due to transient GitHub macOS arm64 queue capacity timeouts; headless Chrome v2 previews (dark & light Library + Settings) and all 36/36 SwiftPM tests on `xcode-27` iOS 27.2 Simulator passed.*


