# Kokis iOS

![Kokis iOS icon](web/kokis-icon.png "width=96")

A native **iOS** music player for **YouTube Music** built with Rust,
[Tauri](https://tauri.app) v2, and **Liquid Glass** — no browser tab, no embedded web player.
Looking for Android? See [`thxrul/kokis-android`](https://github.com/thxrul/kokis-android) (Material 3 / Media3).

- **iOS** — **Liquid Glass** (`data-design="liquid-glass"`, `web/liquid-glass.css`,
  plus runtime `UIGlassEffect` / `UIVisualEffectView` underlay) with optical
  translucent glass layers, specular highlights, concentric radii, floating
  capsule tab bar & mini-player capsule, swipe gestures, haptics, optional
  CarPlay, **AVQueuePlayer** + `MTAudioProcessingTap` 10-band EQ, **iOS Keychain**
  + non-persistent `WKWebView` login, and full accessibility fallbacks.
- **Desktop (Windows / Linux / macOS)** — keeps the existing **Material 3**
  desktop experience with `libmpv` playback unchanged for host development and testing.

> **Status:** **Beta 1 (`v0.1.0-beta.1`)** — download compiled iOS builds from
> [Releases (`v0.1.0-beta.1`)](https://github.com/thxrul/kokis-ios/releases/tag/v0.1.0-beta.1),
> review the architecture in [`docs/MOBILE_PORT_PLAN.md`](docs/MOBILE_PORT_PLAN.md),
> and follow [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) for physical-device smoke tests.

---

## Table of contents

- [Beta 1 Installation (Android & iOS)](#getting-started)
- [Mobile Port Roadmap](docs/MOBILE_PORT_PLAN.md)
- [Release Checklist (Android & iOS)](docs/RELEASE_CHECKLIST.md)
- [Features](#features)
- [How it works (the short version)](#how-it-works-the-short-version)
- [Privacy & security](#privacy--security)
- [Known Beta 1 Limitations](#to-be-fixed)
- [Building from source](#building-from-source)
- [Building & CI (Android & iOS)](#building--ci-android--ios)
- [Project layout](#project-layout)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [Disclaimer](#disclaimer)

---

## Getting started

Download the **Beta 1 (`v0.1.0-beta.1`)** release assets from the
[GitHub Releases page](https://github.com/thxrul/kokis-mobile/releases/tag/v0.1.0-beta.1)
and verify checksums against `SHA256SUMS.txt`:

```bash
sha256sum --check SHA256SUMS.txt
```

### Android (Material 3 — Android 7.0+ / API 24+)

1. Download **`KokisMobile-0.1.0-beta.1-android-universal-beta.apk`** (universal
   `arm64-v8a`, `armeabi-v7a`, and `x86_64`).
2. Open the APK on your device and allow **Install unknown apps** when prompted.
   *(Beta APKs are signed with an ephemeral beta key — uninstall any prior build
   signed with a different key before installing.)*
3. Launch **Kokis Mobile** and either **Sign in with Google** (stored securely in
   **Android Keystore**) or **Continue without signing in** as a guest.
4. An `.aab` bundle (`KokisMobile-0.1.0-beta.1-android-app-universal-release.aab`)
   is also attached for `bundletool` or Play Store internal testing.

### iOS (Liquid Glass — iOS 15+ ARM64)

1. Download **`KokisMobile-0.1.0-beta.1-ios-arm64-unsigned.ipa`** and sideload it
   onto your iPhone or iPad with **AltStore**, **SideStore**, or **Sideloadly**
   (which re-signs the `.ipa` with your Apple ID).
2. Or download **`KokisMobile-0.1.0-beta.1-ios-simulator.zip`**, unzip it, and
   drop the `.app` onto an Xcode **iOS Simulator** (`x86_64` — runs natively
   on Intel Macs and via Rosetta Simulator on Apple Silicon).
3. Sign in with Google inside the isolated `WKWebView` sheet (stored securely in
   **iOS Keychain**), or browse and play in guest mode.

### Desktop (Linux / macOS / Windows)

Build from source with Rust and `libmpv` — see [Building from source](#building-from-source).

> **A note on availability:** YouTube Music has no official public API, so this
> app talks to the same backend the official apps use. YouTube can change that
> backend at any time, which may temporarily break playback or search until the
> app is updated.

---

## Features

### Listening

- **Instant playback** of YouTube Music tracks, albums, and playlists, with
  gapless transitions between songs.
- **Guest mode** — browse Home/Explore feeds, search everything (songs,
  albums, artists, playlists, videos), and play without an account. Your
  library sections (Likes, Uploads, Podcasts, your playlists) appear once you
  sign in.
- **Three quality tiers** (low / normal / high) — pick up to the data you want
  to spend.
- **Automatic recovery** — if a stream link expires mid-song, the app quietly
  fetches a fresh one from a different route instead of stopping.
- **Play everything while it downloads** — songs you stream are cached locally
  along the way, so replays are instant and offline-friendly.
- **Offline downloads** — save tracks to listen without a connection. Downloads
  are verified with a checksum before they're used, duplicates are prevented
  while one is already running, and a storage quota (64 MB – 16 GB, 512 MB by
  default) keeps them in check. Damaged downloads are detected and refused
  rather than played.

### Queue & playback controls

- A full **queue drawer** you can open from anywhere: reorder tracks, remove
  items, clear the queue, and see what's up next.
- **Repeat** (off / all / one) and **shuffle** with a predictable, resumable
  order. Your queue is restored where you left it when you reopen the app.
- **Autoplay related tracks** when the queue runs out (toggleable).
- **Sleep timer** — fall asleep to music; playback pauses automatically when
  it runs out.
- **Keyboard shortcuts** — see the table below.
- **Hold Shift while dragging a slider** to snap it to round numbers (by 10).

### Lyrics

- **Synced lyrics** that highlight line-by-line with the music, with several
  providers tried in parallel so lyrics appear quickly (~0.3–0.4 s warm).
  A **No lyrics available** message appears cleanly when nothing valid is
  found — junk, error pages, and wrong-song lyrics are filtered out rather
  than shown.
- A **fullscreen lyrics view** with focus mode: click the cover art to hide
  everything except the words, and a small control pill appears when you move
  to the bottom edge. Click the little cover to go back.
- Lyrics settings: font size, alignment, glow strength (0–200%), blur for
  inactive lines, and backdrop style.

### Your library

- **Home** — Quick picks, Explore & charts, and your playlists when signed in.
- **Album and artist pages** with play-all, shuffle-play, and add-to-queue.
- **Local playlists** (up to 100) that live only on your device — create,
  rename, delete, reorder, and add/remove tracks. Works in guest mode too.
- **Liked songs, your YouTube playlists, uploads, and podcasts** when signed
  in.
- **Quick access pins** — pin up to 16 favourite albums/playlists/liked-songs
  to a dock for one-click access.
- **History & stats** — your last 500 plays, top tracks, and top artists,
  stored only on this device. Clear it any time.

### Audio effects

- **10-band equalizer** (31 Hz – 16 kHz) with 6 presets plus a custom curve.
- **Tempo and pitch** controls (0.5×–2×).
- **Loudness normalization** so quiet and loud tracks sit at a comfortable
  level, and **skip-silence** for long quiet intros/outros.
- **Gapless playback** toggle.

### Downloads, backup & data

- **Portable backup** — export your settings, local playlists, and history to
  a single JSON file and import it on another machine. Backups never contain
  passwords, cookies, or account credentials.
- **Cache management** — see what's cached and clear it when you need space.

### Appearance

- **Dual platform-native design systems:**
  - **Android & Desktop:** **Material 3** tonal surfaces, Material You dynamic
    palette support on Android, adaptive bottom bar / tablet navigation rail,
    and a custom frameless titlebar on desktop.
  - **iOS:** **Liquid Glass** (`web/liquid-glass.css` plus optional runtime
    `UIGlassEffect` / `UIVisualEffectView` underlay on iOS 26+ with clean
    `UIBlurEffect` fallback on iOS 15–18), floating capsule tab bar &
    mini-player capsule, haptics, and swipe gestures.
  - Override anytime in **Settings → Appearance** (`Auto` / `Material 3` /
    `Liquid Glass`).
- **3 themes** (dark, light, black) × **3 contrast levels** × **5 palettes**
  (violet, ocean, forest, amber, rose), plus a custom accent hue and an
  optional **dynamic accent colour** picked from the current artwork.
- Layout controls: sidebar side/position/style, density (compact /
  comfortable / spacious), corner roundness, player bar style (docked or
  floating), font scaling (plus iOS Dynamic Type clamping), startup page, and
  blur intensity — including a custom blur amount.
- **Animated cover art:** where the album has an official animated cover
  (sourced from Apple Music's catalogue), it plays muted and looping over the
  artwork. Toggle it off in Settings; it also pauses automatically when
  motion reduction is on, when lyrics focus is active, or when the app is
  hidden.
- Accessibility is built in: spring motion honours your system's
  reduced-motion setting, translucency falls back to solid surfaces for
  reduced-transparency/high-contrast preferences, and every palette/contrast
  combination is automatically checked for sufficient text contrast.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `→` / `←` | Seek forward / back 5 seconds |
| `↑` / `↓` | Volume up / down |
| `M` | Mute / unmute |
| `N` / `P` | Next / previous track |
| `/` | Jump to search |
| `Esc` | Close menus, Settings, or the fullscreen view (closes the queue panel inside fullscreen first) |
| `Shift` + drag a slider | Snap to multiples of 10 |

---

## How it works (the short version)

For readers who want the shape of it without the deep end:

```
┌─────────────────────────────── Kokis Mobile ───────────────────────────────┐
│                                                                            │
│   Shared Web UI (HTML/CSS/JS, zero framework)                              │
│     ├─ Android & Desktop: Material 3 (`style.css`)                         │
│     └─ iOS: Liquid Glass (`liquid-glass.css` + native glass underlay)      │
│        │  calls Rust commands & native Tauri v2 mobile plugins             │
│        ▼                                                                   │
│   Rust backend (the "brain")                                               │
│     ├─ YouTube Music client ──► music.youtube.com (search, browse,         │
│     │                            lyrics, stream links, your library)       │
│     ├─ Loopback Range proxy ──► authenticated 127.0.0.1 HTTP/1.1 proxy     │
│     ├─ Native audio engine  ──► Android Media3/ExoPlayer + 10-band EQ      │
│     │                           iOS AVQueuePlayer + MTAudioProcessingTap   │
│     │                           Desktop libmpv playback & FX               │
│     ├─ Local library ─────────► queue, playlists, history, downloads,      │
│     │                            settings — plain JSON files on disk       │
│     └─ Native UX & security ──► Keystore/Keychain, login sheets, haptics,  │
│                                  predictive back, Android Auto / CarPlay   │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Playback is native, not a web page.** The app never loads the YouTube
  Music website as its player. It asks YouTube Music's backend for a short-lived
  stream link, serves it through a token-authenticated `127.0.0.1` HTTP Range
  proxy with mid-track 403 lease refresh, and plays it natively via **Media3 /
  ExoPlayer** on Android, **AVQueuePlayer + `MTAudioProcessingTap`** on iOS, or
  **`libmpv`** on desktop.
- **Search & browsing** go through the same backend API the official
  YouTube Music apps use, so results (including your own playlists and likes
  when signed in) match what you'd see elsewhere.
- **Lyrics** are gathered from YouTube Music itself plus several public lyrics
  providers, raced in parallel, and validated before display — which is why
  you see a clean "no lyrics" message instead of garbage when a song has none.
- **Everything of yours stays on your device.** Queue, playlists, history,
  settings, and downloads are local files. There is no Kokis account, no
  server of ours in the middle, and no telemetry.

### The moving parts (for the curious)

| Piece | Path | What it does |
|---|---|---|
| Tauri v2 app shell | `src-tauri/` | Desktop & mobile entrypoints, CSP/capabilities, Android & iOS templates (`android-templates/`, `ios-templates/`). |
| Native audio plugin | `plugins/tauri-plugin-kokis-audio/` | Android Media3/ExoPlayer + `DynamicsProcessing` 10-band EQ; iOS `AVQueuePlayer` + `MTAudioProcessingTap` + `MPNowPlayingInfoCenter`. |
| Native auth & export plugin | `plugins/tauri-plugin-kokis-auth/` | Android Keystore AES-256-GCM & iOS Keychain `SecretStore`, isolated login sheets, `MediaStore.Downloads` & Files exporter. |
| Native platform UX plugin | `plugins/tauri-plugin-kokis-platform/` | Material You, edge-to-edge, API 33+ predictive back, runtime iOS `UIGlassEffect`, haptics, share sheet, Android Auto & CarPlay. |
| Web UI | `web/` | Zero-framework frontend (`index.html`, `shell.js`, `music.js`, `ui-common.js`, `style.css`, scoped `liquid-glass.css`). No build step. |
| YouTube Music client | `crates/youtube-account/` | Talks to the YouTube Music backend: home/explore, search, albums, artists, library, lyrics, streams, artwork (`rustls` on mobile). |
| Audio core & proxy | `crates/audio-spike/` | `AudioEngine` trait, authenticated loopback HTTP Range proxy, `libmpv` desktop backend, downloads. |
| Local core | `crates/kyuutube-core/` | Queue, local playlists, history/stats, downloads + quota, sleep timer, settings, backup/restore. |
| Mobile tooling | `tools/` | Icon generator, idempotent Android/iOS patcher, multi-ABI NDK checker, release bundler, desktop & mobile perf profilers. |

---

## Privacy & security

- **Sign-in stays on your device.** When you sign in, an isolated temporary
  login sheet opens YouTube Music with zero JS bridge (`WebView` on Android,
  non-persistent `WKWebView` on iOS, temporary window on desktop); the app
  reads only that sheet's session cookies, verifies your account, and stores the
  session in your OS credential store (**Android Keystore** AES-256-GCM, **iOS
  Keychain** `AfterFirstUnlockThisDeviceOnly`, Windows Credential Manager,
  macOS Keychain, or Linux Secret Service). Cookies and signed media links
  never reach the web UI, and remote windows cannot call app commands at all.
- **No telemetry, no ads, no tracking.** Listening history is a local file you
  can view or clear. There is no ad skipping and no way to bypass
  subscription restrictions — protected or restricted content is refused.
- **A locked-down web layer.** The interface runs under a strict
  Content-Security-Policy (only the app itself plus a short allowlist of
  image hosts; no plugins, no embedding), and all dynamic text is rendered
  safely (no HTML injection from track titles or lyrics).
- **Backups are credential-free.** Exported JSON contains settings,
  playlists, and history only — never passwords, cookies, or tokens.
- **Downloads are integrity-checked.** Files are SHA-256 verified before
  use; damaged files are rejected with an explanation instead of playing
  garbage.

---

## To be fixed

Known **Beta 1 (`v0.1.0-beta.1`)** caveats:

- **Beta signing (no store cert yet).** Android ships a universal beta-signed
  APK (installable directly) plus an unsigned release `.aab`. iOS ships an
  unsigned ARM64 `.ipa` (sideload via AltStore, SideStore, or Sideloadly) plus
  an Xcode Simulator `.zip`. Always verify downloads against `SHA256SUMS.txt`.
- **Real-device smoke ongoing.** All unit, Rust workspace, multi-ABI Android
  NDK, Gradle Kotlin, and Swift/Xcode build checks run in CI; physical hardware
  testing for Bluetooth, CarPlay, Android Auto, and battery/thermal audits is
  tracked in [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md).
- **Guest mode has no library.** Likes, uploads, podcasts, and your YouTube
  playlists need sign-in.
- **Animated covers aren't universal.** Only albums with an official animated
  cover get one, and the lookup needs an internet connection.
- **Lyrics availability varies.** Some tracks have no usable lyrics anywhere;
  the app shows "No lyrics available" rather than guessing.
- **No auto-update.** Check the
  [Releases page](https://github.com/thxrul/kokis-mobile/releases) for newer
  beta builds.

---

## Building from source

### Prerequisites

- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- Desktop playback requires `libmpv` (`libmpv2` on Linux, Homebrew `mpv` on
  macOS, or `libmpv-2.dll` next to the binary on Windows)
- Node.js 22+ and Python 3.12+ (with Pillow/PyYAML for mobile icon and
  workflow tests)

### Desktop build & run

```bash
# Build workspace (Rust core + Tauri v2 desktop shell + mobile plugin crates)
cargo build --release --workspace

# Run tests with libmpv
KYUUTUBE_MPV_LIBRARY=/usr/lib/x86_64-linux-gnu/libmpv.so.2 KYUUTUBE_NULL_OUTPUT=1 cargo test --workspace
```

---

## Building & CI (Android & iOS)

All 5 phases of Kokis Mobile are wired for local builds and GitHub Actions CI/CD.
See [`docs/MOBILE_PORT_PLAN.md`](docs/MOBILE_PORT_PLAN.md) for the full
architecture and [`docs/RELEASE_CHECKLIST.md`](docs/RELEASE_CHECKLIST.md) for
physical-device smoke checks and store/sideload signing steps.

### Android (Linux / macOS / Windows)

```bash
# 1. Verify multi-ABI Rust compilation + Clippy (arm64-v8a, x86_64, armeabi-v7a)
bash tools/check_android_rust.sh

# 2. Initialize the Tauri Android project and apply icons, loopback-only network
#    security config, and API 33+ predictive back manifest patches idempotently
cargo tauri android init
python3 tools/configure_mobile_project.py --android

# 3. Build APK / Play Store AAB (add --debug for debug local testing)
cargo tauri android build --apk --target aarch64 --target armv7 --target x86_64
cargo tauri android build --aab --target aarch64 --target armv7 --target x86_64
```

### iOS (macOS with Xcode 16+)

```bash
# 1. Initialize the Tauri iOS project and apply opaque AppIcon.appiconset,
#    PrivacyInfo.xcprivacy, background audio, and ATS local-networking overlay
cargo tauri ios init
python3 tools/configure_mobile_project.py --ios
# Optional (requires Apple CarPlay Audio entitlement approval):
# python3 tools/configure_mobile_project.py --ios --enable-carplay

# 2. Build for iOS Simulator or archive a signed .ipa
cargo tauri ios build --target aarch64-apple-ios-sim
```

### GitHub Actions CI/CD Workflows

| Workflow | Runner | Purpose |
|---|---|---|
| [`.github/workflows/ci-verify.yml`](.github/workflows/ci-verify.yml) | `ubuntu-24.04` | Host Rust + `libmpv` tests, mobile-decoupled audio tests, strict Clippy, `tools/check_android_rust.sh` (3 ABIs), JS/Python tests, and `bench_frontend.mjs` + `bench_mobile.mjs` |
| [`.github/workflows/android-build.yml`](.github/workflows/android-build.yml) | `ubuntu-24.04` | `tauri android init` + `tools/configure_mobile_project.py --android`, Kotlin JVM unit tests, debug APK on PRs, release beta-signed universal APK + AAB (or keystore-signed when secrets are set), `tools/package_mobile_release.py` + `SHA256SUMS.txt` |
| [`.github/workflows/ios-build.yml`](.github/workflows/ios-build.yml) | `macos-15-intel` | SwiftPM plugin tests, `tauri ios init` + `tools/configure_mobile_project.py --ios`, ARM64 sideload `.ipa` + Simulator `.zip` (or signed TestFlight/App Store `.ipa` when secrets are set), `tools/package_mobile_release.py` + `SHA256SUMS.txt` |
| [`.github/workflows/beta-release.yml`](.github/workflows/beta-release.yml) | `ubuntu-24.04` | Manual release publisher combining verified Android & iOS CI artifacts with unified `SHA256SUMS.txt` into a GitHub Pre-release |

---

## Project layout

```
.
├─ web/                    The interface (HTML/CSS/JS, no build step)
│  ├─ index.html           Pages: Home, Library, Downloads, Queue, fullscreen player
│  ├─ shell.js             App shell: navigation, queue UI, lyrics, gestures, predictive back
│  ├─ music.js             Search & browsing UI, player bar
│  ├─ ui-common.js         Shared helpers (thumbnails, WKWebView art proxy, icons, errors)
│  ├─ style.css            Material 3 theme system (Android & Desktop)
│  └─ liquid-glass.css     Strictly scoped iOS Liquid Glass design system
├─ src-tauri/              Tauri v2 app shell (desktop + mobile entrypoints, Android/iOS templates)
├─ plugins/
│  ├─ tauri-plugin-kokis-audio/    Android Media3/ExoPlayer + DynamicsProcessing; iOS AVQueuePlayer + MTAudioProcessingTap
│  ├─ tauri-plugin-kokis-auth/     Android Keystore & iOS Keychain SecretStore, isolated login sheets, MediaStore/Files export
│  └─ tauri-plugin-kokis-platform/ Material You, predictive back, native iOS Liquid Glass, haptics, share, Auto & CarPlay
├─ crates/
│  ├─ youtube-account/     YouTube Music client (search, browse, lyrics, streams, artwork, rustls on mobile)
│  ├─ audio-spike/         AudioEngine trait, loopback Range proxy, libmpv backend, downloads
│  └─ kyuutube-core/       Queue, playlists, history, downloads, sleep timer, settings
├─ tools/                  Mobile project patcher, icon generator, multi-ABI NDK check, release bundler, perf profilers
├─ tests/                  JS UI tests, Python provisioning/mobile-packaging/release tests
├─ .github/workflows/      ci-verify.yml, android-build.yml, ios-build.yml, beta-release.yml
├─ docs/                   MOBILE_PORT_PLAN.md, RELEASE_CHECKLIST.md, BUGFIX_NOTES.md
├─ PERFORMANCE.md          Measured desktop & mobile performance baselines and budgets
└─ TEST_REPORT.md          Test results and verification notes
```

---

## Testing

```bash
# JavaScript UI & design-system tests
node --test tests/*.test.mjs

# Python provisioning, mobile icon/template packaging & release bundler tests
python3 -m unittest discover -s tests -p "test_*.py"

# Rust mobile-decoupled audio crate (no libmpv)
cargo test -p kyuutube-audio-spike --no-default-features

# Full Rust workspace tests (point at system/bundled libmpv)
KYUUTUBE_MPV_LIBRARY=/usr/lib/x86_64-linux-gnu/libmpv.so.2 KYUUTUBE_NULL_OUTPUT=1 cargo test --workspace

# Strict Clippy lint
cargo clippy --workspace --all-targets -- -D warnings

# Multi-ABI Android NDK check + Clippy (arm64-v8a, x86_64, armeabi-v7a)
bash tools/check_android_rust.sh

# Frontend & mobile performance + CSS GPU/battery budget gate
node tools/bench_frontend.mjs
node tools/bench_mobile.mjs --check-budgets
```

Performance tooling lives in `tools/bench_frontend.mjs` (frontend hot paths)
and `tools/bench_mobile.mjs` (mobile hot paths + CSS `backdrop-filter` /
accessibility budget profiler); results are recorded in
[`PERFORMANCE.md`](PERFORMANCE.md).

---

## Troubleshooting

| Symptom | What to try |
|---|---|
| Android blocks APK install | Enable **Install unknown apps** for your browser/file manager. If upgrading from a build signed with a different key, uninstall the previous app first. |
| iOS says app is untrusted or unsigned | Sideload `KokisMobile-0.1.0-beta.1-ios-arm64-unsigned.ipa` using AltStore, SideStore, or Sideloadly so it is re-signed with your Apple ID, then trust your developer profile in **Settings → General → VPN & Device Management**. |
| A song keeps stopping or won't play | Try again, lower the quality in Settings → Audio FX, or skip to another track. (Mid-track HTTP 403 expiration is recovered automatically via lease refresh.) |
| Lyrics look wrong or are missing | Some tracks simply have no lyrics; the app says so instead of showing junk. Synced lyrics depend on external providers being reachable. |
| "Saved session paused" banner | Your sign-in is saved but YouTube Music couldn't be reached — check your connection, then hit **Retry connection**. |
| Downloaded song won't play | The file failed its integrity check. Remove it from Downloads and download it again. |

---

## Disclaimer

Kokis Mobile is an independent, unofficial project. It is not affiliated with,
endorsed by, or connected to Google, YouTube, YouTube Music, Apple, or mpv.
YouTube Music does not offer a public API; this app's unofficial integration
may break when YouTube changes its backend. Please respect YouTube Music's
Terms of Service and only listen to content you're entitled to hear. There is
no telemetry, no ad skipping, and no circumvention of paywalls or DRM.

---

*Want the deeper story? [`docs/BUGFIX_NOTES.md`](docs/BUGFIX_NOTES.md) records
what broke, why, and how it was fixed — a good read if you're contributing.*
