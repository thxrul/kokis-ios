mod session_login;

#[cfg(any(target_os = "android", target_os = "ios"))]
use kyuutube_audio_spike::AudioEngine;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use kyuutube_audio_spike::Player;
use kyuutube_audio_spike::{
    mpv_runtime_status as query_mpv_runtime_status, AudioFxConfig, MpvRuntimeStatus, Snapshot,
};
use kyuutube_core::{
    safe_track_id, AppSettings, BackupBundle, CacheStats, CoreState, DownloadedTrack,
    DownloadsOverview, ListeningStats, LocalPlaylist, QueueState, QueueTrack, RepeatMode,
    SleepTimerStatus,
};
use kyuutube_youtube_account::{
    Account, AccountStatus, AlbumDetail, ArtistDetail, ArtworkResult, AudioQuality, BrowseItem,
    Channel, HomeFeed, LibrarySection, LyricsResult, MotionArtwork, MusicStream, MusicTrack, Page,
    SearchFilter,
};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    str::FromStr,
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Arc, Condvar, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};
#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri_plugin_kokis_audio::{KokisAudioExt, MobileAudioEngine};
use tauri_plugin_kokis_audio::NowPlayingMetadata;
#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri_plugin_kokis_auth::{ExportFileRequest, KokisAuthExt, MobileSecretStore};
use tauri_plugin_kokis_platform::{
    sanitize_automotive_sections, AutomotiveItem, AutomotiveSection, KokisPlatformExt,
    LiquidGlassRequest, LiquidGlassResponse, ShareTrackRequest, ShareTrackResponse,
    SystemAppearanceResponse, MAX_AUTOMOTIVE_ITEMS_PER_SECTION,
};

const COLLECTION_FRESH_SECS: u64 = 1_800;
const LYRICS_FRESH_SECS: u64 = 604_800;
const PREFETCH_LEASE_TTL: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PlatformInfo {
    pub os: &'static str,
    pub is_mobile: bool,
    pub default_design: &'static str,
    pub audio_backend: &'static str,
}

#[tauri::command]
fn get_platform_info() -> PlatformInfo {
    #[cfg(target_os = "ios")]
    {
        PlatformInfo {
            os: "ios",
            is_mobile: true,
            default_design: "liquid-glass",
            audio_backend: "avplayer-proxy",
        }
    }
    #[cfg(target_os = "android")]
    {
        PlatformInfo {
            os: "android",
            is_mobile: true,
            default_design: "material3",
            audio_backend: "media3-proxy",
        }
    }
    #[cfg(target_os = "windows")]
    {
        PlatformInfo {
            os: "windows",
            is_mobile: false,
            default_design: "material3",
            audio_backend: "libmpv",
        }
    }
    #[cfg(target_os = "macos")]
    {
        PlatformInfo {
            os: "macos",
            is_mobile: false,
            default_design: "material3",
            audio_backend: "libmpv",
        }
    }
    #[cfg(target_os = "linux")]
    {
        PlatformInfo {
            os: "linux",
            is_mobile: false,
            default_design: "material3",
            audio_backend: "libmpv",
        }
    }
    #[cfg(not(any(
        target_os = "ios",
        target_os = "android",
        target_os = "windows",
        target_os = "macos",
        target_os = "linux"
    )))]
    {
        PlatformInfo {
            os: std::env::consts::OS,
            is_mobile: false,
            default_design: "material3",
            audio_backend: "libmpv",
        }
    }
}

fn build_automotive_sections(core: &CoreState) -> Vec<AutomotiveSection> {
    let queue_items: Vec<AutomotiveItem> = core
        .queue
        .state()
        .tracks
        .iter()
        .take(MAX_AUTOMOTIVE_ITEMS_PER_SECTION)
        .map(|track| AutomotiveItem {
            id: track.id.clone(),
            title: track.title.clone(),
            subtitle: track.artist.clone(),
            kind: "track".into(),
            artwork_url: track.thumbnail_url.clone(),
        })
        .collect();

    let playlist_items: Vec<AutomotiveItem> = core
        .playlists
        .list()
        .into_iter()
        .take(MAX_AUTOMOTIVE_ITEMS_PER_SECTION)
        .map(|pl| {
            let count = pl.tracks.len();
            let subtitle = if count == 1 {
                "1 track".to_string()
            } else {
                format!("{count} tracks")
            };
            let artwork_url = pl.tracks.iter().find_map(|t| t.thumbnail_url.clone());
            AutomotiveItem {
                id: pl.id,
                title: pl.name,
                subtitle,
                kind: "playlist".into(),
                artwork_url,
            }
        })
        .collect();

    let download_items: Vec<AutomotiveItem> = core
        .downloads
        .overview()
        .items
        .into_iter()
        .take(MAX_AUTOMOTIVE_ITEMS_PER_SECTION)
        .map(|entry| AutomotiveItem {
            id: entry.track.id,
            title: entry.track.title,
            subtitle: entry.track.artist,
            kind: "track".into(),
            artwork_url: entry.track.thumbnail_url,
        })
        .collect();

    sanitize_automotive_sections(vec![
        AutomotiveSection {
            id: "up_next".into(),
            title: "Up Next".into(),
            items: queue_items,
        },
        AutomotiveSection {
            id: "playlists".into(),
            title: "Playlists".into(),
            items: playlist_items,
        },
        AutomotiveSection {
            id: "downloads".into(),
            title: "Downloads".into(),
            items: download_items,
        },
    ])
}

// Blocking native mobile plugin calls (which wait on DispatchQueue.main / Handler) must never
// run synchronously on the WebView main thread.
#[tauri::command]
async fn platform_haptic(app: tauri::AppHandle, style: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.kokis_platform().trigger_haptic(&style))
        .await
        .map_err(|_| "Platform task failed".to_string())?
}

#[tauri::command]
async fn platform_system_appearance(
    app: tauri::AppHandle,
) -> Result<SystemAppearanceResponse, String> {
    tauri::async_runtime::spawn_blocking(move || app.kokis_platform().get_system_appearance())
        .await
        .map_err(|_| "Platform task failed".to_string())?
}

#[tauri::command]
async fn platform_set_system_bars(app: tauri::AppHandle, dark_icons: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.kokis_platform().set_system_bar_style(dark_icons)
    })
    .await
    .map_err(|_| "Platform task failed".to_string())?
}

#[tauri::command]
async fn platform_configure_liquid_glass(
    app: tauri::AppHandle,
    enabled: bool,
    style: String,
    bottom_inset_px: f64,
) -> Result<LiquidGlassResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.kokis_platform()
            .configure_liquid_glass(LiquidGlassRequest {
                enabled,
                style,
                bottom_inset_px,
            })
    })
    .await
    .map_err(|_| "Platform task failed".to_string())?
}

#[tauri::command]
async fn platform_set_can_go_back(app: tauri::AppHandle, can_go_back: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.kokis_platform().set_can_go_back(can_go_back))
        .await
        .map_err(|_| "Platform task failed".to_string())?
}

#[tauri::command]
async fn platform_share_track(
    app: tauri::AppHandle,
    title: String,
    artist: String,
    url: String,
) -> Result<ShareTrackResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.kokis_platform()
            .share_track(ShareTrackRequest { title, artist, url })
    })
    .await
    .map_err(|_| "Platform task failed".to_string())?
}

#[tauri::command]
async fn platform_sync_automotive(
    app: tauri::AppHandle,
    core: State<'_, Arc<CoreState>>,
) -> Result<(), String> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let sections = build_automotive_sections(&core);
        app.kokis_platform().sync_automotive_library(sections)
    })
    .await
    .map_err(|_| "Platform task failed".to_string())?
}

struct Audio {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    player: Mutex<Option<Player>>,
    #[cfg(any(target_os = "android", target_os = "ios"))]
    engine: Mutex<Option<MobileAudioEngine<tauri::Wry>>>,
    request: Mutex<()>,
    cancelled: AtomicBool,
    generation: AtomicU64,
    prefetched: Mutex<HashMap<String, (Arc<MusicStream>, Instant)>>,
    downloads_in_flight: Mutex<HashSet<String>>,
}

impl Audio {
    fn new() -> Self {
        Self {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            player: Mutex::new(None),
            #[cfg(any(target_os = "android", target_os = "ios"))]
            engine: Mutex::new(None),
            request: Mutex::new(()),
            cancelled: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            prefetched: Mutex::new(HashMap::new()),
            downloads_in_flight: Mutex::new(HashSet::new()),
        }
    }

    fn take_prefetched(&self, id: &str) -> Option<Arc<MusicStream>> {
        let mut guard = self.prefetched.lock().ok()?;
        let now = Instant::now();
        guard.retain(|_, (_, exp)| *exp > now);
        guard.remove(id).map(|(stream, _)| stream)
    }

    fn has_prefetched(&self, id: &str) -> bool {
        let Ok(guard) = self.prefetched.lock() else {
            return false;
        };
        let now = Instant::now();
        guard.get(id).is_some_and(|(_, exp)| *exp > now)
    }

    fn store_prefetched(&self, id: String, stream: Arc<MusicStream>) {
        if let Ok(mut guard) = self.prefetched.lock() {
            let now = Instant::now();
            guard.retain(|_, (_, exp)| *exp > now);
            if guard.len() >= 4 {
                if let Some(oldest) = guard
                    .iter()
                    .min_by_key(|(_, (_, exp))| *exp)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest);
                }
            }
            guard.insert(id, (stream, now + PREFETCH_LEASE_TTL));
        }
    }

    fn try_begin_download(&self, id: &str) -> bool {
        let Ok(mut guard) = self.downloads_in_flight.lock() else {
            return false;
        };
        guard.insert(id.to_owned())
    }

    fn finish_download(&self, id: &str) {
        if let Ok(mut guard) = self.downloads_in_flight.lock() {
            guard.remove(id);
        }
    }
}

struct DownloadLease {
    audio: Arc<Audio>,
    id: String,
}

impl Drop for DownloadLease {
    fn drop(&mut self) {
        self.audio.finish_download(&self.id);
    }
}

fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                if i + 2 >= bytes.len() {
                    return None;
                }
                let hi = (bytes[i + 1] as char).to_digit(16)?;
                let lo = (bytes[i + 2] as char).to_digit(16)?;
                out.push(((hi << 4) | lo) as u8);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn extract_query_param(query: &str, name: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == name {
                return percent_decode(v);
            }
        }
    }
    None
}

fn auth_scope(account: &Account) -> &'static str {
    if account
        .status()
        .is_ok_and(|s| s.has_session)
    {
        "auth"
    } else {
        "guest"
    }
}

fn spawn_prefetch_next_track(
    account: Arc<Account>,
    audio: Arc<Audio>,
    core: Arc<CoreState>,
) {
    let Some(next) = core.queue.peek_next_track() else {
        return;
    };
    let next_id = next.id;
    if core.downloads.local_path_for(&next_id).is_some()
        || core.cache.audio_path_for(&next_id).is_some()
        || audio.has_prefetched(&next_id)
    {
        return;
    }
    let quality = audio_quality_from_str(&core.settings.get_audio_fx().quality);
    let _ = std::thread::Builder::new()
        .name("next-track-prefetch".into())
        .spawn(move || {
            // Only pre-resolve the lease so track switches are instant; do NOT spawn a
            // competing background Range download against the same googlevideo.com URL
            // (active playback tees chunks sequentially to cache on EOF with zero extra traffic).
            if let Ok(stream) = account.resolve_music_stream_with_quality(next_id.clone(), quality) {
                audio.store_prefetched(next_id, Arc::new(stream));
            }
        });
}

fn artwork_cache_key_for(
    video_id: &str,
    title: &str,
    artist: &str,
    album: Option<&str>,
    fallback_url: Option<&str>,
) -> String {
    if !video_id.trim().is_empty() {
        format!("artwork:{}", video_id.trim())
    } else {
        format!(
            "artwork:meta:{}|{}|{}|{}",
            title.trim().to_ascii_lowercase(),
            artist.trim().to_ascii_lowercase(),
            album.unwrap_or("").trim().to_ascii_lowercase(),
            fallback_url.unwrap_or("").trim()
        )
    }
}

struct SleepTimerWakeup {
    state: Mutex<bool>,
    cvar: Condvar,
}

impl SleepTimerWakeup {
    fn new() -> Self {
        Self {
            state: Mutex::new(false),
            cvar: Condvar::new(),
        }
    }

    fn notify(&self) {
        if let Ok(mut guard) = self.state.lock() {
            *guard = true;
            self.cvar.notify_all();
        }
    }

    fn wait_timeout(&self, duration: Duration) {
        if let Ok(mut guard) = self.state.lock() {
            if !*guard {
                let (mut g, _) = match self.cvar.wait_timeout(guard, duration) {
                    Ok(res) => res,
                    Err(poisoned) => poisoned.into_inner(),
                };
                *g = false;
            } else {
                *guard = false;
            }
        } else {
            std::thread::sleep(duration);
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct SearchResultItem {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    browse_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    title: String,
    artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thumbnail_url: Option<String>,
}

impl From<MusicTrack> for SearchResultItem {
    fn from(track: MusicTrack) -> Self {
        Self {
            id: track.id,
            browse_id: None,
            kind: Some("song".into()),
            title: track.title,
            artist: track.artist,
            album: track.album,
            duration_text: track.duration_text,
            thumbnail_url: track.thumbnail_url,
        }
    }
}

impl From<BrowseItem> for SearchResultItem {
    fn from(item: BrowseItem) -> Self {
        let id = item
            .id
            .or_else(|| item.browse_id.clone())
            .unwrap_or_default();
        Self {
            id,
            browse_id: item.browse_id,
            kind: Some(item.kind),
            title: item.title,
            artist: item.subtitle,
            album: None,
            duration_text: None,
            thumbnail_url: item.thumbnail_url,
        }
    }
}

fn queue_track_from_music(track: &MusicTrack) -> QueueTrack {
    QueueTrack {
        id: track.id.clone(),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        duration_text: track.duration_text.clone(),
        thumbnail_url: track.thumbnail_url.clone(),
    }
}

fn music_track_from_queue(track: &QueueTrack) -> MusicTrack {
    MusicTrack {
        id: track.id.clone(),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        duration_text: track.duration_text.clone(),
        thumbnail_url: track.thumbnail_url.clone(),
    }
}

fn audio_quality_from_str(value: &str) -> AudioQuality {
    AudioQuality::from_str(value).unwrap_or(AudioQuality::High)
}

fn parse_duration_text(text: Option<&str>) -> u64 {
    let Some(raw) = text else {
        return 0;
    };
    let mut parts = raw.trim().split(':');
    let first = parts.next().and_then(|p| p.parse::<u64>().ok());
    let second = parts.next().and_then(|p| p.parse::<u64>().ok());
    let third = parts.next().and_then(|p| p.parse::<u64>().ok());
    if parts.next().is_some() {
        return 0;
    }
    match (first, second, third) {
        (Some(m), Some(s), None) => m.saturating_mul(60).saturating_add(s),
        (Some(h), Some(m), Some(s)) => h
            .saturating_mul(3600)
            .saturating_add(m.saturating_mul(60))
            .saturating_add(s),
        _ => 0,
    }
}

#[cfg_attr(
    not(any(target_os = "android", target_os = "ios", test)),
    allow(dead_code)
)]
fn now_playing_metadata_from_track(track: &MusicTrack) -> NowPlayingMetadata {
    let parsed_secs = parse_duration_text(track.duration_text.as_deref());
    let duration_seconds = if parsed_secs > 0 {
        Some(parsed_secs as f64)
    } else {
        None
    };
    let artwork_url =
        kyuutube_core::storage::sanitize_thumbnail_url(track.thumbnail_url.as_deref());
    NowPlayingMetadata {
        id: track.id.clone(),
        title: track.title.clone(),
        artist: track.artist.clone(),
        album: track.album.clone(),
        artwork_url,
        duration_seconds,
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn with_player<T>(
    audio: &State<Arc<Audio>>,
    f: impl FnOnce(&Player) -> Result<T, String>,
) -> Result<T, String> {
    let guard = audio
        .player
        .try_lock()
        .map_err(|_| "Audio state unavailable")?;
    f(guard.as_ref().ok_or("Start a track first")?)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn ensure_player_and_apply_fx<'a>(
    guard: &'a mut Option<Player>,
    null_output: bool,
    fx: &AudioFxConfig,
) -> Result<&'a Player, String> {
    if guard.is_none() {
        let player = Player::new(null_output)?;
        let _ = player.apply_fx(fx);
        *guard = Some(player);
    }
    guard
        .as_ref()
        .ok_or_else(|| "Audio engine unavailable".to_string())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn with_mobile_engine<T>(
    audio: &Arc<Audio>,
    f: impl FnOnce(&MobileAudioEngine<tauri::Wry>) -> Result<T, String>,
) -> Result<T, String> {
    let guard = audio
        .engine
        .try_lock()
        .map_err(|_| "Audio state unavailable")?;
    f(guard.as_ref().ok_or("Start a track first")?)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn ensure_mobile_engine_and_apply_fx<'a>(
    app: &tauri::AppHandle,
    guard: &'a mut Option<MobileAudioEngine<tauri::Wry>>,
    fx: &AudioFxConfig,
) -> Result<&'a MobileAudioEngine<tauri::Wry>, String> {
    if guard.is_none() {
        let engine = MobileAudioEngine::new(app.kokis_audio().clone())?;
        let _ = engine.apply_fx(fx);
        *guard = Some(engine);
    }
    guard
        .as_ref()
        .ok_or_else(|| "Audio engine unavailable".to_string())
}

fn pause_if_sleep_timer_expired(audio: &Arc<Audio>, core: &Arc<CoreState>) {
    if core.sleep_timer.poll_expired() {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let Ok(guard) = audio.player.lock() {
            if let Some(player) = guard.as_ref() {
                let _ = player.pause(true);
            }
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if let Ok(guard) = audio.engine.lock() {
            if let Some(engine) = guard.as_ref() {
                let _ = engine.pause(true);
            }
        }
    }
}

#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
fn shutdown_app(app: &tauri::AppHandle) {
    if let Some(audio) = app.try_state::<Arc<Audio>>() {
        audio.cancelled.store(true, Ordering::SeqCst);
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let Ok(mut guard) = audio.player.try_lock() {
            if let Some(player) = guard.take() {
                let _ = player.stop();
                drop(player);
            }
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if let Ok(mut guard) = audio.engine.try_lock() {
            if let Some(engine) = guard.take() {
                let _ = engine.stop();
                drop(engine);
            }
        }
    }
    if let Some(core) = app.try_state::<Arc<CoreState>>() {
        let _ = core.flush();
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if let Some(login) = app.get_webview_window("music-login") {
            let _ = login.destroy();
        }
        if let Some(refresh) = app.get_webview_window("music-refresh") {
            let _ = refresh.destroy();
        }
    }
    app.exit(0);
}

// Window control commands (guarded by main webview label check in invoke_handler)
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn window_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .minimize()
        .map_err(|_| "Could not minimize window".to_string())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn window_minimize() -> Result<(), String> {
    Err("Window controls are only available on desktop".into())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn window_toggle_maximize(window: tauri::WebviewWindow) -> Result<bool, String> {
    let maximized = window
        .is_maximized()
        .map_err(|_| "Could not read window state".to_string())?;
    if maximized {
        window
            .unmaximize()
            .map_err(|_| "Could not restore window".to_string())?;
        Ok(false)
    } else {
        window
            .maximize()
            .map_err(|_| "Could not maximize window".to_string())?;
        Ok(true)
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn window_toggle_maximize() -> Result<bool, String> {
    Err("Window controls are only available on desktop".into())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn window_is_maximized(window: tauri::WebviewWindow) -> Result<bool, String> {
    window
        .is_maximized()
        .map_err(|_| "Could not read window state".to_string())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn window_is_maximized() -> Result<bool, String> {
    Err("Window controls are only available on desktop".into())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn window_close(app: tauri::AppHandle) -> Result<(), String> {
    // Run shutdown asynchronously so WebView2's IPC handler returns cleanly
    // instead of deadlocking while destroying its own host window.
    tauri::async_runtime::spawn(async move {
        shutdown_app(&app);
    });
    Ok(())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn window_close() -> Result<(), String> {
    Err("Window controls are only available on desktop".into())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn play_sample(audio: State<Arc<Audio>>, core: State<Arc<CoreState>>) -> Result<(), String> {
    let _request = audio
        .request
        .try_lock()
        .map_err(|_| "A track is already loading")?;
    let sample = PathBuf::from(
        std::env::var_os("KYUUTUBE_SPIKE_SAMPLE").ok_or("No local sample configured")?,
    );
    let fx = core.settings.get_audio_fx();
    let mut guard = audio
        .player
        .try_lock()
        .map_err(|_| "Audio state unavailable")?;
    let player = ensure_player_and_apply_fx(
        &mut guard,
        std::env::var_os("KYUUTUBE_NULL_OUTPUT").is_some(),
        &fx,
    )?;
    player.load(&sample)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn play_sample(
    app: tauri::AppHandle,
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
) -> Result<(), String> {
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _request = audio
            .request
            .try_lock()
            .map_err(|_| "A track is already loading")?;
        let sample = PathBuf::from(
            std::env::var_os("KYUUTUBE_SPIKE_SAMPLE").ok_or("No local sample configured")?,
        );
        let fx = core.settings.get_audio_fx();
        let mut guard = audio
            .engine
            .try_lock()
            .map_err(|_| "Audio state unavailable")?;
        let engine = ensure_mobile_engine_and_apply_fx(&app, &mut guard, &fx)?;
        engine.load_file(&sample)
    })
    .await
    .map_err(|_| "Audio task failed".to_string())?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn pause(audio: State<Arc<Audio>>, paused: bool) -> Result<(), String> {
    with_player(&audio, |p| p.pause(paused))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn pause(audio: State<'_, Arc<Audio>>, paused: bool) -> Result<(), String> {
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || with_mobile_engine(&audio, |engine| engine.pause(paused)))
        .await
        .map_err(|_| "Audio task failed".to_string())?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn seek(audio: State<Arc<Audio>>, seconds: f64) -> Result<(), String> {
    with_player(&audio, |p| p.seek(seconds))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn seek(audio: State<'_, Arc<Audio>>, seconds: f64) -> Result<(), String> {
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || with_mobile_engine(&audio, |engine| engine.seek(seconds)))
        .await
        .map_err(|_| "Audio task failed".to_string())?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn volume(audio: State<Arc<Audio>>, value: f64) -> Result<(), String> {
    with_player(&audio, |p| p.volume(value))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn volume(audio: State<'_, Arc<Audio>>, value: f64) -> Result<(), String> {
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || with_mobile_engine(&audio, |engine| engine.volume(value)))
        .await
        .map_err(|_| "Audio task failed".to_string())?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn set_mute(audio: State<Arc<Audio>>, muted: bool) -> Result<(), String> {
    with_player(&audio, |p| p.set_mute(muted))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn set_mute(audio: State<'_, Arc<Audio>>, muted: bool) -> Result<(), String> {
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || with_mobile_engine(&audio, |engine| engine.set_mute(muted)))
        .await
        .map_err(|_| "Audio task failed".to_string())?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn snapshot(audio: State<Arc<Audio>>, core: State<Arc<CoreState>>) -> Result<Snapshot, String> {
    pause_if_sleep_timer_expired(audio.inner(), core.inner());
    with_player(&audio, |p| Ok(p.snapshot()))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn snapshot(
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
) -> Result<Snapshot, String> {
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        pause_if_sleep_timer_expired(&audio, &core);
        with_mobile_engine(&audio, |engine| Ok(engine.snapshot()))
    })
    .await
    .map_err(|_| "Audio task failed".to_string())?
}

#[tauri::command]
fn mpv_runtime_status() -> MpvRuntimeStatus {
    query_mpv_runtime_status()
}

#[tauri::command]
async fn browse_home(
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    force_refresh: Option<bool>,
) -> Result<HomeFeed, String> {
    let account = account.inner().clone();
    let core = core.inner().clone();
    let force = force_refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!("{}:home", auth_scope(&account));
        if !force {
            if let Some((cached, is_stale)) =
                core.cache.get_json::<HomeFeed>("home", &key, COLLECTION_FRESH_SECS)
            {
                if is_stale {
                    let bg_account = account.clone();
                    let bg_core = core.clone();
                    let bg_key = key.clone();
                    let _ = std::thread::Builder::new()
                        .name("cache-refresh-home".into())
                        .spawn(move || {
                            if let Ok(fresh) = bg_account.browse_home() {
                                let _ = bg_core.cache.put_json("home", &bg_key, &fresh);
                            }
                        });
                }
                return Ok(cached);
            }
        }
        match account.browse_home() {
            Ok(feed) => {
                let _ = core.cache.put_json("home", &key, &feed);
                Ok(feed)
            }
            Err(err) => {
                if let Some((stale, _)) =
                    core.cache.get_json::<HomeFeed>("home", &key, u64::MAX)
                {
                    Ok(stale)
                } else {
                    Err(err)
                }
            }
        }
    })
    .await
    .map_err(|_| "Browse home task failed")?
}

#[tauri::command]
async fn browse_explore(
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    force_refresh: Option<bool>,
) -> Result<HomeFeed, String> {
    let account = account.inner().clone();
    let core = core.inner().clone();
    let force = force_refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!("{}:explore", auth_scope(&account));
        if !force {
            if let Some((cached, is_stale)) =
                core.cache.get_json::<HomeFeed>("explore", &key, COLLECTION_FRESH_SECS)
            {
                if is_stale {
                    let bg_account = account.clone();
                    let bg_core = core.clone();
                    let bg_key = key.clone();
                    let _ = std::thread::Builder::new()
                        .name("cache-refresh-explore".into())
                        .spawn(move || {
                            if let Ok(fresh) = bg_account.browse_explore() {
                                let _ = bg_core.cache.put_json("explore", &bg_key, &fresh);
                            }
                        });
                }
                return Ok(cached);
            }
        }
        match account.browse_explore() {
            Ok(feed) => {
                let _ = core.cache.put_json("explore", &key, &feed);
                Ok(feed)
            }
            Err(err) => {
                if let Some((stale, _)) =
                    core.cache.get_json::<HomeFeed>("explore", &key, u64::MAX)
                {
                    Ok(stale)
                } else {
                    Err(err)
                }
            }
        }
    })
    .await
    .map_err(|_| "Browse explore task failed")?
}

#[tauri::command]
async fn browse_album(
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    browse_id: String,
    force_refresh: Option<bool>,
) -> Result<AlbumDetail, String> {
    let account = account.inner().clone();
    let core = core.inner().clone();
    let force = force_refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!("{}:{browse_id}", auth_scope(&account));
        if !force {
            if let Some((cached, is_stale)) =
                core.cache.get_json::<AlbumDetail>("album", &key, COLLECTION_FRESH_SECS)
            {
                if is_stale {
                    let bg_account = account.clone();
                    let bg_core = core.clone();
                    let bg_key = key.clone();
                    let bg_id = browse_id.clone();
                    let _ = std::thread::Builder::new()
                        .name("cache-refresh-album".into())
                        .spawn(move || {
                            if let Ok(fresh) = bg_account.browse_album(bg_id) {
                                let _ = bg_core.cache.put_json("album", &bg_key, &fresh);
                            }
                        });
                }
                return Ok(cached);
            }
        }
        match account.browse_album(browse_id) {
            Ok(album) => {
                let _ = core.cache.put_json("album", &key, &album);
                Ok(album)
            }
            Err(err) => {
                if let Some((stale, _)) =
                    core.cache.get_json::<AlbumDetail>("album", &key, u64::MAX)
                {
                    Ok(stale)
                } else {
                    Err(err)
                }
            }
        }
    })
    .await
    .map_err(|_| "Browse album task failed")?
}

#[tauri::command]
async fn browse_artist(
    account: State<'_, Arc<Account>>,
    browse_id: String,
) -> Result<ArtistDetail, String> {
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || account.browse_artist(browse_id))
        .await
        .map_err(|_| "Browse artist task failed")?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn get_artwork(
    webview: tauri::Webview,
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    video_id: String,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    fallback_url: Option<String>,
) -> Result<ArtworkResult, String> {
    if webview.label() != "main" {
        return Err("Remote windows cannot invoke application commands".into());
    }
    let account = account.inner().clone();
    let core = core.inner().clone();
    let title = title.unwrap_or_default();
    let artist = artist.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let key = artwork_cache_key_for(
            &video_id,
            &title,
            &artist,
            album.as_deref(),
            fallback_url.as_deref(),
        );
        if let Some(rec) = core.cache.get_artwork_resolution(&key) {
            return Ok(ArtworkResult {
                url: rec.url,
                source: rec.source,
                width: rec.width,
            });
        }
        let result =
            account.get_high_res_artwork(video_id, title, artist, album, fallback_url)?;
        core.cache.put_artwork_resolution(
            key,
            result.url.clone(),
            result.source.clone(),
            result.width,
        );
        let bg_core = core.clone();
        let bg_url = result.url.clone();
        let _ = std::thread::Builder::new()
            .name("artwork-blob-warm".into())
            .spawn(move || {
                if bg_core.cache.get_artwork_blob(&bg_url).is_none() {
                    if let Ok((bytes, ct)) =
                        kyuutube_youtube_account::fetch_artwork_image_bytes(&bg_url)
                    {
                        let _ = bg_core.cache.put_artwork_blob(&bg_url, &bytes, &ct);
                    }
                }
            });
        Ok(result)
    })
    .await
    .map_err(|_| "Artwork task failed")?
}

#[tauri::command]
async fn get_animated_artwork(
    webview: tauri::Webview,
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    video_id: String,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
) -> Result<Option<MotionArtwork>, String> {
    if webview.label() != "main" {
        return Err("Remote windows cannot invoke application commands".into());
    }
    let account = account.inner().clone();
    let core = core.inner().clone();
    let title = title.unwrap_or_default();
    let artist = artist.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some((cached, false)) =
            core.cache.get_json::<MotionArtwork>("motion", &video_id, 6 * 3600)
        {
            return Ok(Some(cached));
        }
        let result = account.get_animated_artwork(video_id.clone(), title, artist, album)?;
        if let Some(ref art) = result {
            let _ = core.cache.put_json("motion", &video_id, art);
        }
        Ok(result)
    })
    .await
    .map_err(|_| "Animated artwork task failed")?
}

#[tauri::command]
async fn fetch_artwork_bytes(
    webview: tauri::Webview,
    core: State<'_, Arc<CoreState>>,
    url: String,
) -> Result<Vec<u8>, String> {
    if webview.label() != "main" {
        return Err("Remote windows cannot invoke application commands".into());
    }
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some((bytes, _)) = core.cache.get_artwork_blob(&url) {
            return Ok(bytes);
        }
        let bytes = kyuutube_youtube_account::fetch_artwork_thumbnail_bytes(&url)?;
        let _ = core.cache.put_artwork_blob(&url, &bytes, "image/jpeg");
        Ok(bytes)
    })
    .await
    .map_err(|_| "Artwork bytes task failed")?
}

#[tauri::command]
async fn warm_artwork_urls(
    core: State<'_, Arc<CoreState>>,
    urls: Vec<String>,
) -> Result<(), String> {
    let core = core.inner().clone();
    let bounded: Vec<String> = urls
        .into_iter()
        .filter(|u| kyuutube_core::storage::sanitize_thumbnail_url(Some(u)).is_some())
        .take(24)
        .collect();
    if bounded.is_empty() {
        return Ok(());
    }
    let _ = std::thread::Builder::new()
        .name("artwork-warm-batch".into())
        .spawn(move || {
            for url in bounded {
                if core.cache.get_artwork_blob(&url).is_some() {
                    continue;
                }
                if let Ok((bytes, ct)) =
                    kyuutube_youtube_account::fetch_artwork_image_bytes(&url)
                {
                    let _ = core.cache.put_artwork_blob(&url, &bytes, &ct);
                }
            }
        });
    Ok(())
}

#[tauri::command]
fn cache_status(core: State<Arc<CoreState>>) -> CacheStats {
    core.cache.stats()
}

#[tauri::command]
fn cache_clear(core: State<Arc<CoreState>>) -> Result<CacheStats, String> {
    core.cache.clear_all()?;
    Ok(core.cache.stats())
}

#[tauri::command]
async fn get_lyrics(
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    video_id: String,
    title: Option<String>,
    artist: Option<String>,
    duration_seconds: Option<u64>,
) -> Result<LyricsResult, String> {
    let account = account.inner().clone();
    let core = core.inner().clone();
    let title = title.unwrap_or_default();
    let artist = artist.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let cache_id = format!("v2:{video_id}");
        if let Some((cached, false)) =
            core.cache.get_json::<LyricsResult>("lyrics", &cache_id, LYRICS_FRESH_SECS)
        {
            if kyuutube_youtube_account::is_valid_lyrics_result(&cached) {
                return Ok(cached);
            }
            core.cache.remove_json("lyrics", &cache_id);
        }
        let result = account.get_lyrics_multi(video_id.clone(), title, artist, duration_seconds)?;
        let _ = core.cache.put_json("lyrics", &cache_id, &result);
        Ok(result)
    })
    .await
    .map_err(|_| "Lyrics task failed")?
}

#[tauri::command]
async fn get_related(
    account: State<'_, Arc<Account>>,
    video_id: String,
) -> Result<Vec<MusicTrack>, String> {
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || account.get_related(video_id))
        .await
        .map_err(|_| "Related tracks task failed")?
}

#[tauri::command]
async fn get_library(
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    section: String,
    force_refresh: Option<bool>,
) -> Result<LibrarySection, String> {
    let account = account.inner().clone();
    let core = core.inner().clone();
    let force = force_refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!("{}:{section}", auth_scope(&account));
        if !force {
            if let Some((cached, is_stale)) =
                core.cache.get_json::<LibrarySection>("library", &key, COLLECTION_FRESH_SECS)
            {
                if is_stale {
                    let bg_account = account.clone();
                    let bg_core = core.clone();
                    let bg_key = key.clone();
                    let bg_sec = section.clone();
                    let _ = std::thread::Builder::new()
                        .name("cache-refresh-library".into())
                        .spawn(move || {
                            if let Ok(fresh) = bg_account.get_library(&bg_sec) {
                                let _ = bg_core.cache.put_json("library", &bg_key, &fresh);
                            }
                        });
                }
                return Ok(cached);
            }
        }
        match account.get_library(&section) {
            Ok(lib) => {
                let _ = core.cache.put_json("library", &key, &lib);
                Ok(lib)
            }
            Err(err) => {
                if let Some((stale, _)) =
                    core.cache.get_json::<LibrarySection>("library", &key, u64::MAX)
                {
                    Ok(stale)
                } else {
                    Err(err)
                }
            }
        }
    })
    .await
    .map_err(|_| "Library task failed")?
}

#[tauri::command]
async fn set_track_liked(
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    video_id: String,
    liked: bool,
) -> Result<bool, String> {
    let account = account.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = account.rate_music_track(video_id, liked)?;
        core.cache.remove_json("library", "auth:likes");
        Ok(result)
    })
    .await
    .map_err(|_| "Like track task failed")?
}

#[tauri::command]
async fn search_music(
    account: State<'_, Arc<Account>>,
    query: String,
    filter: Option<String>,
) -> Result<Vec<SearchResultItem>, String> {
    let parsed_filter = match filter.as_deref() {
        None => SearchFilter::Songs,
        Some(raw) => SearchFilter::from_str(raw)?,
    };
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || match parsed_filter {
        SearchFilter::Songs => account
            .search_music(query)
            .map(|tracks| tracks.into_iter().map(SearchResultItem::from).collect()),
        other => account
            .search_music_filtered(query, other)
            .map(|items| items.into_iter().map(SearchResultItem::from).collect()),
    })
    .await
    .map_err(|_| "Music task failed")?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn play_music(
    account: State<'_, Arc<Account>>,
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
    id: String,
) -> Result<MusicTrack, String> {
    let account = account.inner().clone();
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    // Preempt any older in-flight track load immediately so rapid skipping feels instant.
    let my_gen = audio.generation.fetch_add(1, Ordering::SeqCst) + 1;
    audio.cancelled.store(true, Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || {
        let _request = audio
            .request
            .lock()
            .map_err(|_| "Audio state unavailable")?;
        if audio.generation.load(Ordering::SeqCst) != my_gen {
            return Err("Playback cancelled".into());
        }
        audio.cancelled.store(false, Ordering::SeqCst);
        {
            let player = audio.player.lock().map_err(|_| "Audio state unavailable")?;
            if let Some(player) = player.as_ref() {
                let _ = player.stop();
            }
        }

        let fx = core.settings.get_audio_fx();
        let null_output = std::env::var_os("KYUUTUBE_NULL_OUTPUT").is_some();

        // Priority 1: user-saved offline download.
        // Priority 2: persistent cross-session playback cache.
        // Priority 3: pre-resolved next-track lease or fresh stream resolution + background cache.
        let track = if let Some(local_path) = core.downloads.local_path_for(&id) {
            if !core.downloads.verify_integrity(&id)? {
                return Err("Saved download is damaged. Remove it and download again.".into());
            }
            let track = core
                .downloads
                .overview()
                .items
                .into_iter()
                .find(|entry| entry.track.id == id)
                .map(|entry| music_track_from_queue(&entry.track))
                .unwrap_or(MusicTrack {
                    id: id.clone(),
                    title: id.clone(),
                    artist: "Offline library".into(),
                    album: None,
                    duration_text: None,
                    thumbnail_url: None,
                });
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let mut guard = audio.player.lock().map_err(|_| "Audio state unavailable")?;
            let player = ensure_player_and_apply_fx(&mut guard, null_output, &fx)?;
            player.load(&local_path)?;
            track
        } else if let Some((cached_path, cached_meta)) = core.cache.audio_path_for(&id) {
            let track = cached_meta
                .map(|t| music_track_from_queue(&t))
                .unwrap_or(MusicTrack {
                    id: id.clone(),
                    title: id.clone(),
                    artist: "Cached track".into(),
                    album: None,
                    duration_text: None,
                    thumbnail_url: None,
                });
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let mut guard = audio.player.lock().map_err(|_| "Audio state unavailable")?;
            let player = ensure_player_and_apply_fx(&mut guard, null_output, &fx)?;
            player.load(&cached_path)?;
            track
        } else {
            let quality = audio_quality_from_str(&fx.quality);
            let stream = match audio.take_prefetched(&id) {
                Some(s) => s,
                None => Arc::new(account.resolve_music_stream_with_quality(id.clone(), quality)?),
            };
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let account_for_refresh = account.clone();
            let id_for_refresh = id.clone();
            let refresh_attempt = Arc::new(AtomicUsize::new(1));
            let refresh: kyuutube_audio_spike::StreamRefreshFn = Arc::new(move || {
                let attempt = refresh_attempt.fetch_add(1, Ordering::SeqCst);
                account_for_refresh
                    .resolve_music_stream_attempt(id_for_refresh.clone(), quality, attempt)
                    .map(|s| s.media)
            });
            // Tee sequentially streamed chunks directly into the local playback cache on
            // clean EOF instead of spawning a second concurrent download against the same
            // googlevideo.com URL (which triggers mid-track HTTP 403 cutoffs).
            let cache_target = core
                .cache
                .audio_target_path(&stream.track.id, &stream.audio_ext)
                .ok()
                .and_then(|target_path| {
                    let file_name = target_path.file_name()?.to_str()?.to_string();
                    let cache_core = core.clone();
                    let cache_track = queue_track_from_music(&stream.track);
                    Some(kyuutube_audio_spike::StreamCacheTarget {
                        target_path,
                        max_bytes: kyuutube_audio_spike::MAX_DOWNLOAD_BYTES_HARD_CAP
                            .min(48 * 1024 * 1024),
                        on_complete: Arc::new(move |bytes| {
                            let _ = cache_core.cache.register_cached_audio(
                                cache_track.clone(),
                                file_name.clone(),
                                bytes,
                            );
                        }),
                    })
                });
            let mut guard = audio.player.lock().map_err(|_| "Audio state unavailable")?;
            let player = ensure_player_and_apply_fx(&mut guard, null_output, &fx)?;
            player.load_stream_with_options(&stream.media, Some(refresh), cache_target)?;
            stream.track.clone()
        };

        // Fast 15ms polling until decoder actually advances past 0.01s.
        let deadline = std::time::Instant::now() + Duration::from_secs(20);
        while std::time::Instant::now() < deadline {
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let player = audio.player.lock().map_err(|_| "Audio state unavailable")?;
            if let Some(snap) = player.as_ref().map(Player::snapshot) {
                if snap.position_seconds.is_some_and(|position| position > 0.01) {
                    let duration_seconds = snap
                        .duration_seconds
                        .filter(|d| d.is_finite() && *d > 0.0)
                        .map(|d| d.round() as u64)
                        .unwrap_or_else(|| parse_duration_text(track.duration_text.as_deref()));
                    let _ = core
                        .history
                        .record_play(queue_track_from_music(&track), duration_seconds);
                    spawn_prefetch_next_track(account.clone(), audio.clone(), core.clone());
                    return Ok(track);
                }
            }
            drop(player);
            std::thread::sleep(Duration::from_millis(15));
        }
        if audio.generation.load(Ordering::SeqCst) == my_gen {
            if let Ok(player) = audio.player.lock() {
                if let Some(player) = player.as_ref() {
                    let _ = player.stop();
                }
            }
        }
        Err("The native player could not start this track".into())
    })
    .await
    .map_err(|_| "Playback task failed")?
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn play_music(
    app: tauri::AppHandle,
    account: State<'_, Arc<Account>>,
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
    id: String,
) -> Result<MusicTrack, String> {
    let account = account.inner().clone();
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    // Preempt any older in-flight track load immediately so rapid skipping feels instant.
    let my_gen = audio.generation.fetch_add(1, Ordering::SeqCst) + 1;
    audio.cancelled.store(true, Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || {
        let _request = audio
            .request
            .lock()
            .map_err(|_| "Audio state unavailable")?;
        if audio.generation.load(Ordering::SeqCst) != my_gen {
            return Err("Playback cancelled".into());
        }
        audio.cancelled.store(false, Ordering::SeqCst);
        {
            let engine = audio.engine.lock().map_err(|_| "Audio state unavailable")?;
            if let Some(engine) = engine.as_ref() {
                let _ = engine.stop();
            }
        }

        let fx = core.settings.get_audio_fx();

        // Priority 1: user-saved offline download.
        // Priority 2: persistent cross-session playback cache.
        // Priority 3: pre-resolved next-track lease or fresh stream resolution + sequential cache tee.
        let track = if let Some(local_path) = core.downloads.local_path_for(&id) {
            if !core.downloads.verify_integrity(&id)? {
                return Err("Saved download is damaged. Remove it and download again.".into());
            }
            let track = core
                .downloads
                .overview()
                .items
                .into_iter()
                .find(|entry| entry.track.id == id)
                .map(|entry| music_track_from_queue(&entry.track))
                .unwrap_or(MusicTrack {
                    id: id.clone(),
                    title: id.clone(),
                    artist: "Offline library".into(),
                    album: None,
                    duration_text: None,
                    thumbnail_url: None,
                });
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let metadata = now_playing_metadata_from_track(&track);
            let mut guard = audio.engine.lock().map_err(|_| "Audio state unavailable")?;
            let engine = ensure_mobile_engine_and_apply_fx(&app, &mut guard, &fx)?;
            engine.load_file_with_metadata(&local_path, Some(metadata))?;
            track
        } else if let Some((cached_path, cached_meta)) = core.cache.audio_path_for(&id) {
            let track = cached_meta
                .map(|t| music_track_from_queue(&t))
                .unwrap_or(MusicTrack {
                    id: id.clone(),
                    title: id.clone(),
                    artist: "Cached track".into(),
                    album: None,
                    duration_text: None,
                    thumbnail_url: None,
                });
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let metadata = now_playing_metadata_from_track(&track);
            let mut guard = audio.engine.lock().map_err(|_| "Audio state unavailable")?;
            let engine = ensure_mobile_engine_and_apply_fx(&app, &mut guard, &fx)?;
            engine.load_file_with_metadata(&cached_path, Some(metadata))?;
            track
        } else {
            let quality = audio_quality_from_str(&fx.quality);
            let stream = match audio.take_prefetched(&id) {
                Some(s) => s,
                None => Arc::new(account.resolve_music_stream_with_quality(id.clone(), quality)?),
            };
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let account_for_refresh = account.clone();
            let id_for_refresh = id.clone();
            let refresh_attempt = Arc::new(AtomicUsize::new(1));
            let refresh: kyuutube_audio_spike::StreamRefreshFn = Arc::new(move || {
                let attempt = refresh_attempt.fetch_add(1, Ordering::SeqCst);
                account_for_refresh
                    .resolve_music_stream_attempt(id_for_refresh.clone(), quality, attempt)
                    .map(|s| s.media)
            });
            let cache_target = core
                .cache
                .audio_target_path(&stream.track.id, &stream.audio_ext)
                .ok()
                .and_then(|target_path| {
                    let file_name = target_path.file_name()?.to_str()?.to_string();
                    let cache_core = core.clone();
                    let cache_track = queue_track_from_music(&stream.track);
                    Some(kyuutube_audio_spike::StreamCacheTarget {
                        target_path,
                        max_bytes: kyuutube_audio_spike::MAX_DOWNLOAD_BYTES_HARD_CAP
                            .min(48 * 1024 * 1024),
                        on_complete: Arc::new(move |bytes| {
                            let _ = cache_core.cache.register_cached_audio(
                                cache_track.clone(),
                                file_name.clone(),
                                bytes,
                            );
                        }),
                    })
                });
            let metadata = now_playing_metadata_from_track(&stream.track);
            let mut guard = audio.engine.lock().map_err(|_| "Audio state unavailable")?;
            let engine = ensure_mobile_engine_and_apply_fx(&app, &mut guard, &fx)?;
            engine.load_stream_with_metadata(
                &stream.media,
                Some(refresh),
                cache_target,
                Some(metadata),
            )?;
            stream.track.clone()
        };

        // Poll native mobile snapshot until decoder advances past 0.01s or reports a stream error.
        let deadline = Instant::now() + Duration::from_secs(20);
        while Instant::now() < deadline {
            if audio.generation.load(Ordering::SeqCst) != my_gen
                || audio.cancelled.load(Ordering::SeqCst)
            {
                return Err("Playback cancelled".into());
            }
            let engine = audio.engine.lock().map_err(|_| "Audio state unavailable")?;
            if let Some(snap) = engine.as_ref().map(AudioEngine::snapshot) {
                if let Some(err) = snap.stream_error {
                    if let Some(active_engine) = engine.as_ref() {
                        let _ = active_engine.stop();
                    }
                    return Err(err);
                }
                if snap.position_seconds.is_some_and(|position| position > 0.01) {
                    let duration_seconds = snap
                        .duration_seconds
                        .filter(|d| d.is_finite() && *d > 0.0)
                        .map(|d| d.round() as u64)
                        .unwrap_or_else(|| parse_duration_text(track.duration_text.as_deref()));
                    let _ = core
                        .history
                        .record_play(queue_track_from_music(&track), duration_seconds);
                    spawn_prefetch_next_track(account.clone(), audio.clone(), core.clone());
                    return Ok(track);
                }
            }
            drop(engine);
            std::thread::sleep(Duration::from_millis(50));
        }
        if audio.generation.load(Ordering::SeqCst) == my_gen {
            if let Ok(engine) = audio.engine.lock() {
                if let Some(engine) = engine.as_ref() {
                    let _ = engine.stop();
                }
            }
        }
        Err("The native player could not start this track".into())
    })
    .await
    .map_err(|_| "Playback task failed")?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn stop_music(audio: State<Arc<Audio>>) -> Result<(), String> {
    audio.generation.fetch_add(1, Ordering::SeqCst);
    audio.cancelled.store(true, Ordering::SeqCst);
    let player = audio
        .player
        .try_lock()
        .map_err(|_| "Audio is busy; try stopping again")?;
    if let Some(player) = player.as_ref() {
        player.stop()?;
    }
    Ok(())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn stop_music(audio: State<'_, Arc<Audio>>) -> Result<(), String> {
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        audio.generation.fetch_add(1, Ordering::SeqCst);
        audio.cancelled.store(true, Ordering::SeqCst);
        let engine = audio
            .engine
            .try_lock()
            .map_err(|_| "Audio is busy; try stopping again")?;
        if let Some(engine) = engine.as_ref() {
            engine.stop()?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "Audio task failed".to_string())?
}

// Queue commands
#[tauri::command]
fn queue_state(core: State<Arc<CoreState>>) -> QueueState {
    core.queue.state()
}

#[tauri::command]
fn queue_set(
    core: State<Arc<CoreState>>,
    tracks: Vec<QueueTrack>,
    start_index: Option<usize>,
) -> Result<QueueState, String> {
    core.queue.set_queue(tracks, start_index)
}

#[tauri::command]
fn queue_add(
    core: State<Arc<CoreState>>,
    track: QueueTrack,
    play_next: bool,
) -> Result<QueueState, String> {
    core.queue.add_track(track, play_next)
}

#[tauri::command]
fn queue_remove(core: State<Arc<CoreState>>, index: usize) -> Result<QueueState, String> {
    core.queue.remove(index)
}

#[tauri::command]
fn queue_move(core: State<Arc<CoreState>>, from: usize, to: usize) -> Result<QueueState, String> {
    core.queue.move_track(from, to)
}

#[tauri::command]
fn queue_clear(core: State<Arc<CoreState>>) -> Result<QueueState, String> {
    core.queue.clear()
}

#[tauri::command]
fn queue_set_modes(
    core: State<Arc<CoreState>>,
    shuffle: Option<bool>,
    repeat: Option<RepeatMode>,
) -> Result<QueueState, String> {
    core.queue.set_modes(shuffle, repeat)
}

#[tauri::command]
fn play_next(core: State<Arc<CoreState>>) -> Result<Option<QueueTrack>, String> {
    core.queue.next_track()
}

#[tauri::command]
fn play_previous(core: State<Arc<CoreState>>) -> Result<Option<QueueTrack>, String> {
    core.queue.prev_track()
}

// Audio FX & Sleep Timer commands
#[tauri::command]
fn get_audio_fx(core: State<Arc<CoreState>>) -> AudioFxConfig {
    core.settings.get_audio_fx()
}

#[tauri::command]
async fn set_audio_fx(
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
    fx: AudioFxConfig,
) -> Result<AudioFxConfig, String> {
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = core.settings.set_audio_fx(fx)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let Ok(guard) = audio.player.try_lock() {
            if let Some(player) = guard.as_ref() {
                player.apply_fx(&saved)?;
            }
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if let Ok(guard) = audio.engine.try_lock() {
            if let Some(engine) = guard.as_ref() {
                engine.apply_fx(&saved)?;
            }
        }
        Ok(saved)
    })
    .await
    .map_err(|_| "Audio FX task failed".to_string())?
}

#[tauri::command]
async fn sleep_timer_status(
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
) -> Result<SleepTimerStatus, String> {
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        pause_if_sleep_timer_expired(&audio, &core);
        core.sleep_timer.status()
    })
    .await
    .map_err(|_| "Sleep timer task failed".to_string())
}

#[tauri::command]
fn sleep_timer_set(
    core: State<Arc<CoreState>>,
    wakeup: State<Arc<SleepTimerWakeup>>,
    minutes: u32,
) -> Result<SleepTimerStatus, String> {
    let status = core.sleep_timer.set_minutes(minutes)?;
    wakeup.notify();
    Ok(status)
}

// Local Playlists commands
#[tauri::command]
fn local_playlists_list(core: State<Arc<CoreState>>) -> Vec<LocalPlaylist> {
    core.playlists.list()
}

#[tauri::command]
fn local_playlist_create(
    core: State<Arc<CoreState>>,
    name: String,
) -> Result<LocalPlaylist, String> {
    core.playlists.create(&name)
}

#[tauri::command]
fn local_playlist_rename(
    core: State<Arc<CoreState>>,
    id: String,
    name: String,
) -> Result<LocalPlaylist, String> {
    core.playlists.rename(&id, &name)
}

#[tauri::command]
fn local_playlist_delete(core: State<Arc<CoreState>>, id: String) -> Result<(), String> {
    core.playlists.delete(&id)
}

#[tauri::command]
fn local_playlist_add_track(
    core: State<Arc<CoreState>>,
    id: String,
    track: QueueTrack,
) -> Result<LocalPlaylist, String> {
    core.playlists.add_track(&id, track)
}

#[tauri::command]
fn local_playlist_remove_track(
    core: State<Arc<CoreState>>,
    id: String,
    index: usize,
) -> Result<LocalPlaylist, String> {
    core.playlists.remove_track(&id, index)
}

#[tauri::command]
fn local_playlist_move_track(
    core: State<Arc<CoreState>>,
    id: String,
    from: usize,
    to: usize,
) -> Result<LocalPlaylist, String> {
    core.playlists.move_track(&id, from, to)
}

// History commands
#[tauri::command]
fn history_get(core: State<Arc<CoreState>>) -> ListeningStats {
    core.history.stats(Some(50))
}

#[tauri::command]
fn history_clear(core: State<Arc<CoreState>>) -> Result<(), String> {
    core.history.clear()
}

// Downloads commands
#[derive(Debug, Clone, Serialize)]
struct DownloadProgressEvent {
    id: String,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    percent: Option<u8>,
    status: &'static str,
    file_name: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct DirectDownloadResult {
    path: String,
    file_name: String,
    bytes: u64,
    sha256: String,
}

fn effective_download_limit(remaining_quota: u64) -> Result<u64, String> {
    if remaining_quota == 0 {
        return Err("Download storage quota exceeded".into());
    }
    Ok(remaining_quota.min(kyuutube_audio_spike::MAX_DOWNLOAD_BYTES_HARD_CAP))
}

fn compute_progress_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|&t| t > 0)?;
    let pct = ((downloaded as u128).saturating_mul(100) / (total as u128)).min(100);
    Some(pct as u8)
}

fn emit_download_progress(
    app: &tauri::AppHandle,
    id: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    status: &'static str,
) {
    emit_download_detail(app, id, downloaded_bytes, total_bytes, status, None, None);
}

fn emit_download_detail(
    app: &tauri::AppHandle,
    id: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    status: &'static str,
    file_name: Option<&str>,
    error: Option<&str>,
) {
    let _ = app.emit(
        "download-progress",
        DownloadProgressEvent {
            id: id.to_string(),
            downloaded_bytes,
            total_bytes,
            percent: compute_progress_percent(downloaded_bytes, total_bytes),
            status,
            file_name: file_name.map(str::to_owned),
            error: error.map(str::to_owned),
        },
    );
}

fn make_throttled_progress_emitter<'a>(
    app: &'a tauri::AppHandle,
    id: &'a str,
) -> impl FnMut(u64, Option<u64>) + 'a {
    let mut last_emit = std::time::Instant::now()
        .checked_sub(Duration::from_secs(1))
        .unwrap_or_else(std::time::Instant::now);
    let mut last_pct: Option<u8> = None;
    move |downloaded, total| {
        let pct = compute_progress_percent(downloaded, total);
        let completed = total.is_some_and(|t| t > 0 && downloaded >= t);
        let pct_changed = pct.is_some() && pct != last_pct;
        let elapsed_ok = last_emit.elapsed() >= Duration::from_millis(120);
        if completed || elapsed_ok || pct_changed {
            last_emit = std::time::Instant::now();
            last_pct = pct;
            emit_download_progress(app, id, downloaded, total, "downloading");
        }
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn user_downloads_export_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or("Could not locate user Downloads folder")?;
    let dir = home.join("Downloads").join("Kokis Player");
    std::fs::create_dir_all(&dir)
        .map_err(|_| "Could not create Downloads\\Kokis Player folder")?;
    Ok(dir)
}

#[cfg_attr(
    not(any(target_os = "android", target_os = "ios", test)),
    allow(dead_code)
)]
fn mime_type_for_audio_ext(ext: &str) -> &'static str {
    let normalized = ext.trim().trim_start_matches('.');
    if normalized.eq_ignore_ascii_case("m4a") || normalized.eq_ignore_ascii_case("mp4") {
        "audio/mp4"
    } else if normalized.eq_ignore_ascii_case("webm") || normalized.eq_ignore_ascii_case("opus") {
        "audio/webm"
    } else if normalized.eq_ignore_ascii_case("mp3") {
        "audio/mpeg"
    } else {
        "application/octet-stream"
    }
}

fn unique_export_path(dir: &std::path::Path, file_name: &str) -> Result<PathBuf, String> {
    let candidate = dir.join(file_name);
    if candidate.parent() != Some(dir) {
        return Err("Invalid export path".into());
    }
    if !candidate.exists() {
        return Ok(candidate);
    }
    let (stem, ext) = file_name
        .rsplit_once('.')
        .ok_or("Invalid export file name")?;
    for idx in 1..=9999_u32 {
        let next = dir.join(format!("{stem} ({idx}).{ext}"));
        if next.parent() != Some(dir) {
            return Err("Invalid export path".into());
        }
        if !next.exists() {
            return Ok(next);
        }
    }
    Err("Too many duplicate files in Downloads folder".into())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn copy_file_atomically(src: &std::path::Path, dest: &std::path::Path) -> Result<u64, String> {
    let parent = dest
        .parent()
        .ok_or("Export target path has no parent directory")?;
    let file_name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid export file name")?;
    let tmp = parent.join(format!(".{file_name}.part.{}", std::process::id()));
    let copy_result = (|| -> Result<u64, String> {
        let mut reader =
            std::fs::File::open(src).map_err(|_| "Cached audio file is unavailable")?;
        let mut writer =
            std::fs::File::create(&tmp).map_err(|_| "Could not create export file")?;
        let copied =
            std::io::copy(&mut reader, &mut writer).map_err(|_| "Failed copying audio file")?;
        std::io::Write::flush(&mut writer).map_err(|_| "Failed flushing export file")?;
        writer.sync_all().map_err(|_| "Failed syncing export file")?;
        drop(writer);
        std::fs::rename(&tmp, dest).map_err(|_| "Could not finalize exported audio file")?;
        Ok(copied)
    })();
    if copy_result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    copy_result
}

#[tauri::command]
fn downloads_status(core: State<Arc<CoreState>>) -> DownloadsOverview {
    core.downloads.overview()
}

#[tauri::command]
async fn download_track(
    app: tauri::AppHandle,
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    audio: State<'_, Arc<Audio>>,
    id: String,
) -> Result<DownloadedTrack, String> {
    safe_track_id(&id)?;
    let account = account.inner().clone();
    let core = core.inner().clone();
    let audio = audio.inner().clone();
    let track_id = id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if !audio.try_begin_download(&id) {
            return Err("Download already in progress".into());
        }
        let _lease = DownloadLease { audio: audio.clone(), id: id.clone() };
        let remaining_quota = core.downloads.remaining_quota_bytes(Some(&id));
        let max_bytes = effective_download_limit(remaining_quota)?;
        emit_download_progress(&app, &id, 0, None, "starting");
        let quality = audio_quality_from_str(&core.settings.get_audio_fx().quality);
        let mut last_err = None;
        let mut completed: Option<(MusicTrack, String, kyuutube_audio_spike::DownloadedMedia)> =
            None;
        for attempt in 0..4usize {
            let stream = match account.resolve_music_stream_attempt(id.clone(), quality, attempt) {
                Ok(s) => s,
                Err(err) => {
                    last_err = Some(err);
                    break;
                }
            };
            let target = core
                .downloads
                .target_path_for(&stream.track.id, &stream.audio_ext)?;
            let file_name = target
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("Invalid download file name")?
                .to_string();
            let account_ref = account.clone();
            let id_ref = id.clone();
            let refresh_attempt = Arc::new(AtomicUsize::new(attempt + 1));
            let refresh: kyuutube_audio_spike::StreamRefreshFn = Arc::new(move || {
                let next = refresh_attempt.fetch_add(1, Ordering::SeqCst);
                account_ref
                    .resolve_music_stream_attempt(id_ref.clone(), quality, next)
                    .map(|s| s.media)
            });
            let progress_id = stream.track.id.clone();
            let mut on_progress = make_throttled_progress_emitter(&app, &progress_id);
            match stream.media.download_to_file_with_progress_and_refresh(
                &target,
                max_bytes,
                Some(refresh),
                &mut on_progress,
            ) {
                Ok(d) => {
                    drop(on_progress);
                    completed = Some((stream.track, file_name, d));
                    break;
                }
                Err(err) if err.contains("HTTP 403") && attempt + 1 < 4 => {
                    last_err = Some(err);
                    continue;
                }
                Err(err) => {
                    emit_download_detail(
                        &app,
                        &stream.track.id,
                        0,
                        None,
                        "error",
                        Some(&file_name),
                        Some(&err),
                    );
                    return Err(err);
                }
            }
        }
        let (track, file_name, downloaded) = match completed {
            Some(done) => done,
            None => {
                let err = last_err.unwrap_or_else(|| "Download failed".into());
                emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                return Err(err);
            }
        };
        let record = core.downloads.register_download(
            queue_track_from_music(&track),
            file_name,
            downloaded.bytes,
            downloaded.sha256,
        )?;
        emit_download_detail(
            &app,
            &track_id,
            record.bytes,
            Some(record.bytes),
            "completed",
            Some(&record.file_name),
            None,
        );
        Ok(record)
    })
    .await
    .map_err(|_| "Download task failed")?;
    result
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn download_track_direct(
    app: tauri::AppHandle,
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    audio: State<'_, Arc<Audio>>,
    id: String,
) -> Result<DirectDownloadResult, String> {
    safe_track_id(&id)?;
    let account = account.inner().clone();
    let core = core.inner().clone();
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !audio.try_begin_download(&id) {
            return Err("Download already in progress".into());
        }
        let _lease = DownloadLease { audio: audio.clone(), id: id.clone() };
        let export_dir = user_downloads_export_dir()?;
        emit_download_progress(&app, &id, 0, None, "starting");

        if let Some(local_path) = core.downloads.local_path_for(&id) {
            if !core.downloads.verify_integrity(&id)? {
                let err = "Saved download is damaged. Remove it and download again.".to_string();
                emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                return Err(err);
            }
            if let Some(cached) = core
                .downloads
                .overview()
                .items
                .into_iter()
                .find(|item| item.track.id == id)
            {
                let ext = local_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("m4a");
                let base_name = kyuutube_core::downloads::sanitize_export_filename(
                    &cached.track.artist,
                    &cached.track.title,
                    ext,
                );
                let dest = unique_export_path(&export_dir, &base_name)?;
                let final_name = dest
                    .file_name()
                    .and_then(|n| n.to_str())
                    .ok_or("Invalid export file name")?
                    .to_string();
                let bytes = match copy_file_atomically(&local_path, &dest) {
                    Ok(n) => n,
                    Err(err) => {
                        emit_download_progress(&app, &id, 0, None, "error");
                        return Err(err);
                    }
                };
                emit_download_detail(&app, &id, bytes, Some(bytes), "completed", Some(&final_name), None);
                return Ok(DirectDownloadResult {
                    path: dest.to_string_lossy().into_owned(),
                    file_name: final_name,
                    bytes,
                    sha256: cached.sha256,
                });
            }
        }

        let quality = audio_quality_from_str(&core.settings.get_audio_fx().quality);
        let mut last_err = None;
        let mut completed: Option<(PathBuf, String, kyuutube_audio_spike::DownloadedMedia)> = None;
        for attempt in 0..4usize {
            let stream = match account.resolve_music_stream_attempt(id.clone(), quality, attempt) {
                Ok(s) => s,
                Err(err) => {
                    last_err = Some(err);
                    break;
                }
            };
            let base_name = kyuutube_core::downloads::sanitize_export_filename(
                &stream.track.artist,
                &stream.track.title,
                &stream.audio_ext,
            );
            let dest = unique_export_path(&export_dir, &base_name)?;
            let final_name = dest
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("Invalid export file name")?
                .to_string();
            let account_ref = account.clone();
            let id_ref = id.clone();
            let refresh_attempt = Arc::new(AtomicUsize::new(attempt + 1));
            let refresh: kyuutube_audio_spike::StreamRefreshFn = Arc::new(move || {
                let next = refresh_attempt.fetch_add(1, Ordering::SeqCst);
                account_ref
                    .resolve_music_stream_attempt(id_ref.clone(), quality, next)
                    .map(|s| s.media)
            });
            let mut on_progress = make_throttled_progress_emitter(&app, &id);
            match stream.media.download_to_file_with_progress_and_refresh(
                &dest,
                kyuutube_audio_spike::MAX_DOWNLOAD_BYTES_HARD_CAP,
                Some(refresh),
                &mut on_progress,
            ) {
                Ok(d) => {
                    completed = Some((dest, final_name, d));
                    break;
                }
                Err(err) if err.contains("HTTP 403") && attempt + 1 < 4 => {
                    last_err = Some(err);
                    continue;
                }
                Err(err) => {
                    emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                    return Err(err);
                }
            }
        }
        let (dest, final_name, downloaded) = match completed {
            Some(done) => done,
            None => {
                let err = last_err.unwrap_or_else(|| "Download failed".into());
                emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                return Err(err);
            }
        };
        emit_download_detail(&app, &id, downloaded.bytes, Some(downloaded.bytes), "completed", Some(&final_name), None);
        Ok(DirectDownloadResult {
            path: dest.to_string_lossy().into_owned(),
            file_name: final_name,
            bytes: downloaded.bytes,
            sha256: downloaded.sha256,
        })
    })
    .await
    .map_err(|_| "Direct download task failed")?
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn download_track_direct(
    app: tauri::AppHandle,
    account: State<'_, Arc<Account>>,
    core: State<'_, Arc<CoreState>>,
    audio: State<'_, Arc<Audio>>,
    id: String,
) -> Result<DirectDownloadResult, String> {
    safe_track_id(&id)?;
    let account = account.inner().clone();
    let core = core.inner().clone();
    let audio = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        struct StagedFileGuard(PathBuf);
        impl Drop for StagedFileGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }

        if !audio.try_begin_download(&id) {
            return Err("Download already in progress".into());
        }
        let _lease = DownloadLease { audio: audio.clone(), id: id.clone() };
        emit_download_progress(&app, &id, 0, None, "starting");

        if let Some(local_path) = core.downloads.local_path_for(&id) {
            if !core.downloads.verify_integrity(&id)? {
                let err = "Saved download is damaged. Remove it and download again.".to_string();
                emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                return Err(err);
            }
            if let Some(cached) = core
                .downloads
                .overview()
                .items
                .into_iter()
                .find(|item| item.track.id == id)
            {
                let ext = local_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("m4a");
                let suggested_name = kyuutube_core::downloads::sanitize_export_filename(
                    &cached.track.artist,
                    &cached.track.title,
                    ext,
                );
                let bytes = std::fs::metadata(&local_path)
                    .map(|m| m.len())
                    .unwrap_or(cached.bytes);
                let export = match app.kokis_auth().export_file(ExportFileRequest {
                    source_path: local_path.to_string_lossy().into_owned(),
                    suggested_name: suggested_name.clone(),
                    mime_type: mime_type_for_audio_ext(ext).to_string(),
                }) {
                    Ok(resp) => resp,
                    Err(err) => {
                        emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                        return Err(err);
                    }
                };
                if !export.exported {
                    let err = "Export was cancelled".to_string();
                    emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                    return Err(err);
                }
                let display_path = export
                    .display_path
                    .unwrap_or_else(|| suggested_name.clone());
                emit_download_detail(
                    &app,
                    &id,
                    bytes,
                    Some(bytes),
                    "completed",
                    Some(&suggested_name),
                    None,
                );
                return Ok(DirectDownloadResult {
                    path: display_path,
                    file_name: suggested_name,
                    bytes,
                    sha256: cached.sha256,
                });
            }
        }

        let staging_dir = core.data_dir.join("exports");
        std::fs::create_dir_all(&staging_dir)
            .map_err(|_| "Could not create export staging folder")?;

        let quality = audio_quality_from_str(&core.settings.get_audio_fx().quality);
        let mut last_err = None;
        let mut completed: Option<(
            PathBuf,
            String,
            String,
            kyuutube_audio_spike::DownloadedMedia,
        )> = None;
        for attempt in 0..4usize {
            let stream = match account.resolve_music_stream_attempt(id.clone(), quality, attempt) {
                Ok(s) => s,
                Err(err) => {
                    last_err = Some(err);
                    break;
                }
            };
            let audio_ext = stream.audio_ext.clone();
            let base_name = kyuutube_core::downloads::sanitize_export_filename(
                &stream.track.artist,
                &stream.track.title,
                &audio_ext,
            );
            let staged_path = unique_export_path(&staging_dir, &base_name)?;
            let final_name = staged_path
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("Invalid export file name")?
                .to_string();
            let account_ref = account.clone();
            let id_ref = id.clone();
            let refresh_attempt = Arc::new(AtomicUsize::new(attempt + 1));
            let refresh: kyuutube_audio_spike::StreamRefreshFn = Arc::new(move || {
                let next = refresh_attempt.fetch_add(1, Ordering::SeqCst);
                account_ref
                    .resolve_music_stream_attempt(id_ref.clone(), quality, next)
                    .map(|s| s.media)
            });
            let mut on_progress = make_throttled_progress_emitter(&app, &id);
            match stream.media.download_to_file_with_progress_and_refresh(
                &staged_path,
                kyuutube_audio_spike::MAX_DOWNLOAD_BYTES_HARD_CAP,
                Some(refresh),
                &mut on_progress,
            ) {
                Ok(d) => {
                    completed = Some((staged_path, final_name, audio_ext, d));
                    break;
                }
                Err(err) if err.contains("HTTP 403") && attempt + 1 < 4 => {
                    let _ = std::fs::remove_file(&staged_path);
                    last_err = Some(err);
                    continue;
                }
                Err(err) => {
                    let _ = std::fs::remove_file(&staged_path);
                    emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                    return Err(err);
                }
            }
        }
        let (staged_path, final_name, audio_ext, downloaded) = match completed {
            Some(done) => done,
            None => {
                let err = last_err.unwrap_or_else(|| "Download failed".into());
                emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                return Err(err);
            }
        };
        let _staged_cleanup = StagedFileGuard(staged_path.clone());
        let export = match app.kokis_auth().export_file(ExportFileRequest {
            source_path: staged_path.to_string_lossy().into_owned(),
            suggested_name: final_name.clone(),
            mime_type: mime_type_for_audio_ext(&audio_ext).to_string(),
        }) {
            Ok(resp) => resp,
            Err(err) => {
                emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
                return Err(err);
            }
        };
        if !export.exported {
            let err = "Export was cancelled".to_string();
            emit_download_detail(&app, &id, 0, None, "error", None, Some(&err));
            return Err(err);
        }
        let display_path = export
            .display_path
            .unwrap_or_else(|| final_name.clone());
        emit_download_detail(
            &app,
            &id,
            downloaded.bytes,
            Some(downloaded.bytes),
            "completed",
            Some(&final_name),
            None,
        );
        Ok(DirectDownloadResult {
            path: display_path,
            file_name: final_name,
            bytes: downloaded.bytes,
            sha256: downloaded.sha256,
        })
    })
    .await
    .map_err(|_| "Direct download task failed")?
}

#[tauri::command]
fn download_remove(core: State<Arc<CoreState>>, id: String) -> Result<DownloadsOverview, String> {
    core.downloads.remove(&id)
}

#[tauri::command]
fn downloads_set_quota(
    core: State<Arc<CoreState>>,
    quota_mb: u64,
) -> Result<DownloadsOverview, String> {
    let overview = core.downloads.set_quota_mb(quota_mb)?;
    let _ = core.settings.set_download_quota_mb(quota_mb);
    Ok(overview)
}

#[tauri::command]
fn downloads_clear_all(core: State<Arc<CoreState>>) -> Result<DownloadsOverview, String> {
    core.downloads.clear_all()
}

// Settings & Backup commands
#[tauri::command]
fn settings_get(core: State<Arc<CoreState>>) -> AppSettings {
    core.settings.get()
}

#[tauri::command]
async fn settings_update(
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let saved = core.settings.update(settings)?;
        let _ = core.downloads.set_quota_mb(saved.download_quota_mb);
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let Ok(guard) = audio.player.try_lock() {
            if let Some(player) = guard.as_ref() {
                let _ = player.apply_fx(&saved.audio_fx);
            }
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if let Ok(guard) = audio.engine.try_lock() {
            if let Some(engine) = guard.as_ref() {
                let _ = engine.apply_fx(&saved.audio_fx);
            }
        }
        Ok(saved)
    })
    .await
    .map_err(|_| "Settings task failed".to_string())?
}

#[tauri::command]
fn backup_export(core: State<Arc<CoreState>>) -> Result<String, String> {
    core.export_backup()
}

#[tauri::command]
async fn backup_import(
    audio: State<'_, Arc<Audio>>,
    core: State<'_, Arc<CoreState>>,
    json: String,
) -> Result<BackupBundle, String> {
    let audio = audio.inner().clone();
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bundle = core.import_backup(&json)?;
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let Ok(guard) = audio.player.try_lock() {
            if let Some(player) = guard.as_ref() {
                let _ = player.apply_fx(&bundle.settings.audio_fx);
            }
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if let Ok(guard) = audio.engine.try_lock() {
            if let Some(engine) = guard.as_ref() {
                let _ = engine.apply_fx(&bundle.settings.audio_fx);
            }
        }
        Ok(bundle)
    })
    .await
    .map_err(|_| "Backup import task failed".to_string())?
}

// Blocking network, native keyring, and browser callback work never runs on the UI thread.
#[tauri::command]
async fn account_status(account: State<'_, Arc<Account>>) -> Result<AccountStatus, String> {
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || account.status())
        .await
        .map_err(|_| "Account task failed")?
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn google_sign_in(
    window: tauri::WebviewWindow,
    account: State<'_, Arc<Account>>,
) -> Result<(), String> {
    let account = account.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || account.sign_in())
        .await
        .map_err(|_| "Account task failed")?;
    if result.is_ok() {
        // Bring the app back after consent. Focus requests are best-effort on
        // desktops that prevent applications from taking focus.
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    result
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn google_sign_in(account: State<'_, Arc<Account>>) -> Result<(), String> {
    let _ = account;
    Err("System browser OAuth is not available on mobile; use in-app login".into())
}

#[tauri::command]
async fn restore_google_session(
    app: tauri::AppHandle,
    account: State<'_, Arc<Account>>,
) -> Result<(), String> {
    let account = account.inner().clone();
    let restore_err = match tauri::async_runtime::spawn_blocking({
        let account = account.clone();
        move || account.restore_session()
    })
    .await
    .map_err(|_| "Account task failed")?
    {
        Ok(()) => return Ok(()),
        Err(err) => err,
    };
    if session_login::has_login_profile() {
        session_login::refresh_music_session(&app, &account).await
    } else {
        Err(restore_err)
    }
}

#[tauri::command]
fn cancel_google_sign_in(account: State<Arc<Account>>) {
    account.cancel();
}

#[tauri::command]
async fn youtube_channel(account: State<'_, Arc<Account>>) -> Result<Channel, String> {
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || account.channel())
        .await
        .map_err(|_| "Account task failed")?
}

#[tauri::command]
async fn youtube_playlists(
    account: State<'_, Arc<Account>>,
    next_page: Option<String>,
) -> Result<Page, String> {
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || account.playlists(next_page))
        .await
        .map_err(|_| "Account task failed")?
}

#[tauri::command]
async fn disconnect_google(
    app: tauri::AppHandle,
    account: State<'_, Arc<Account>>,
) -> Result<(), String> {
    let account = account.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = account.disconnect();
        session_login::clear_login_profile(&app);
        result
    })
    .await
    .map_err(|_| "Account task failed")?
}

include!(concat!(env!("OUT_DIR"), "/publisher_oauth.rs"));

#[cfg(any(target_os = "windows", all(test, not(any(target_os = "android", target_os = "ios")))))]
fn merge_webview2_gpu_args(existing: Option<&str>) -> String {
    const GPU_FLAGS: [&str; 4] = [
        "--enable-gpu-rasterization",
        "--ignore-gpu-blocklist",
        "--enable-smooth-scrolling",
        "--enable-features=CanvasOopRasterization",
    ];
    let mut parts: Vec<String> = existing
        .unwrap_or_default()
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    for flag in GPU_FLAGS {
        if !parts.iter().any(|existing_flag| existing_flag == flag) {
            parts.push(flag.to_owned());
        }
    }
    parts.join(" ")
}

#[cfg(target_os = "windows")]
fn configure_windows_webview2_gpu_acceleration() {
    if std::env::var_os("KYUUTUBE_SOFTWARE_RENDER").is_some() {
        return;
    }
    let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok();
    let merged = merge_webview2_gpu_args(existing.as_deref());
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
}

fn spawn_sleep_timer_watcher(
    audio: Arc<Audio>,
    core: Arc<CoreState>,
    wakeup: Arc<SleepTimerWakeup>,
) {
    let _ = std::thread::Builder::new()
        .name("sleep-timer-watcher".into())
        .spawn(move || loop {
            let interval = if core.sleep_timer.is_active() {
                Duration::from_secs(1)
            } else {
                Duration::from_secs(5)
            };
            wakeup.wait_timeout(interval);
            pause_if_sleep_timer_expired(&audio, &core);
        });
}

fn kyuuart_error_resp(status: u16, msg: &'static str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", "text/plain")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

fn serve_kyuuart_request(
    core_clone: Arc<CoreState>,
    query: String,
    responder: tauri::UriSchemeResponder,
) {
    let Some(raw_url) = extract_query_param(&query, "u") else {
        responder.respond(kyuuart_error_resp(400, "Missing artwork URL"));
        return;
    };
    let Some(valid_url) = kyuutube_core::storage::sanitize_thumbnail_url(Some(&raw_url)) else {
        responder.respond(kyuuart_error_resp(403, "Artwork host not allowed"));
        return;
    };
    if let Some((bytes, ct)) = core_clone.cache.get_artwork_blob(&valid_url) {
        responder.respond(
            tauri::http::Response::builder()
                .status(200)
                .header("Content-Type", ct)
                .header("Cache-Control", "public, max-age=31536000, immutable")
                .body(bytes)
                .unwrap(),
        );
        return;
    }
    match kyuutube_youtube_account::fetch_artwork_image_bytes(&valid_url) {
        Ok((bytes, ct)) => {
            let _ = core_clone.cache.put_artwork_blob(&valid_url, &bytes, &ct);
            responder.respond(
                tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", ct)
                    .header("Cache-Control", "public, max-age=31536000, immutable")
                    .body(bytes)
                    .unwrap(),
            );
        }
        Err(_) => responder.respond(kyuuart_error_resp(404, "Artwork unavailable")),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    configure_windows_webview2_gpu_acceleration();
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let account = {
        let account = Arc::new(
            Account::new(publisher_client()).expect("Secure Google client could not initialize"),
        );
        let prewarm_account = account.clone();
        let _ = std::thread::Builder::new()
            .name("visitor-prewarm".into())
            .spawn(move || {
                prewarm_account.prewarm_visitor_data();
            });
        account
    };
    let audio = Arc::new(Audio::new());
    let sleep_wakeup = Arc::new(SleepTimerWakeup::new());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let (core, art_core) = {
        let core = Arc::new(CoreState::open_default());
        let art_core = core.clone();
        spawn_sleep_timer_watcher(audio.clone(), core.clone(), sleep_wakeup.clone());
        (core, art_core)
    };

    #[cfg(any(target_os = "android", target_os = "ios"))]
    let (art_core_slot, setup_core_slot, setup_audio, setup_wakeup) = {
        let slot: Arc<std::sync::OnceLock<Arc<CoreState>>> = Arc::new(std::sync::OnceLock::new());
        (slot.clone(), slot, audio.clone(), sleep_wakeup.clone())
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_kokis_audio::init())
        .plugin(tauri_plugin_kokis_auth::init())
        .plugin(tauri_plugin_kokis_platform::init())
        .register_asynchronous_uri_scheme_protocol(
        "kyuuart",
        move |_ctx, request, responder| {
            let query = request.uri().query().unwrap_or("").to_owned();
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let core_opt = Some(art_core.clone());
            #[cfg(any(target_os = "android", target_os = "ios"))]
            let core_opt = art_core_slot.get().cloned();
            let Some(core_clone) = core_opt else {
                responder.respond(kyuuart_error_resp(503, "Core state initializing"));
                return;
            };
            let _ = std::thread::Builder::new()
                .name("kyuuart-serve".into())
                .spawn(move || serve_kyuuart_request(core_clone, query, responder));
        },
    );
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if window.label() == "main" {
                    shutdown_app(window.app_handle());
                }
            }
        })
        .manage(core)
        .manage(account);

    builder
        .setup(move |app| {
            #[cfg(any(target_os = "android", target_os = "ios"))]
            {
                let secret_store = MobileSecretStore::new(app.kokis_auth().clone());
                let account = Arc::new(
                    Account::with_store(publisher_client(), Box::new(secret_store))
                        .map_err(|e| format!("Secure Google client could not initialize: {e}"))?,
                );
                let prewarm_account = account.clone();
                let _ = std::thread::Builder::new()
                    .name("visitor-prewarm".into())
                    .spawn(move || prewarm_account.prewarm_visitor_data());
                app.manage(account);

                let data_dir = app
                    .path()
                    .app_local_data_dir()
                    .map_err(|e| format!("Could not resolve app local data dir: {e}"))?;
                let core = Arc::new(CoreState::open(data_dir));
                let _ = setup_core_slot.set(core.clone());
                app.manage(core.clone());
                spawn_sleep_timer_watcher(setup_audio, core, setup_wakeup);
            }
            #[cfg(target_os = "linux")]
            if std::env::var_os("KYUUTUBE_SPIKE_SOFTWARE_RENDER").is_some() {
                use webkit2gtk::{SettingsExt, WebViewExt};
                let window = app
                    .get_webview_window("main")
                    .ok_or_else(|| std::io::Error::other("Spike window unavailable"))?;
                window.with_webview(|view| {
                    if let Some(settings) = view.inner().settings() {
                        settings.set_hardware_acceleration_policy(
                            webkit2gtk::HardwareAccelerationPolicy::Never,
                        );
                        eprintln!(
                            "WebKit graphics policy: {:?}",
                            settings.hardware_acceleration_policy()
                        );
                    }
                })?;
            }
            #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "ios")))]
            let _ = app;
            Ok(())
        })
        .manage(audio)
        .manage(sleep_wakeup)
        .invoke_handler(|invoke| {
            if invoke.message.webview().label() != "main" {
                invoke
                    .resolver
                    .reject("Remote windows cannot invoke application commands");
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                get_platform_info,
                platform_haptic,
                platform_system_appearance,
                platform_set_system_bars,
                platform_configure_liquid_glass,
                platform_set_can_go_back,
                platform_share_track,
                platform_sync_automotive,
                window_minimize,
                window_toggle_maximize,
                window_is_maximized,
                window_close,
                session_login::begin_music_login,
                session_login::finish_music_login,
                session_login::cancel_music_login,
                play_sample,
                pause,
                seek,
                volume,
                set_mute,
                snapshot,
                mpv_runtime_status,
                browse_home,
                browse_explore,
                browse_album,
                browse_artist,
                get_artwork,
                get_animated_artwork,
                fetch_artwork_bytes,
                warm_artwork_urls,
                cache_status,
                cache_clear,
                get_lyrics,
                get_related,
                get_library,
                set_track_liked,
                search_music,
                play_music,
                stop_music,
                queue_state,
                queue_set,
                queue_add,
                queue_remove,
                queue_move,
                queue_clear,
                queue_set_modes,
                play_next,
                play_previous,
                get_audio_fx,
                set_audio_fx,
                sleep_timer_status,
                sleep_timer_set,
                local_playlists_list,
                local_playlist_create,
                local_playlist_rename,
                local_playlist_delete,
                local_playlist_add_track,
                local_playlist_remove_track,
                local_playlist_move_track,
                history_get,
                history_clear,
                downloads_status,
                download_track,
                download_track_direct,
                download_remove,
                downloads_set_quota,
                downloads_clear_all,
                settings_get,
                settings_update,
                backup_export,
                backup_import,
                account_status,
                google_sign_in,
                restore_google_session,
                cancel_google_sign_in,
                youtube_channel,
                youtube_playlists,
                disconnect_google
            ];
            handler(invoke)
        })
        .run(tauri::generate_context!())
        .expect("Kokis Mobile could not start");
}

#[cfg(test)]
mod tests {
    use super::*;
    use kyuutube_audio_spike::build_mpv_af_chain;
    use std::time::Instant;

    #[test]
    fn platform_info_matches_current_target() {
        let info = get_platform_info();
        #[cfg(target_os = "ios")]
        {
            assert_eq!(info.os, "ios");
            assert!(info.is_mobile);
            assert_eq!(info.default_design, "liquid-glass");
            assert_eq!(info.audio_backend, "avplayer-proxy");
        }
        #[cfg(target_os = "android")]
        {
            assert_eq!(info.os, "android");
            assert!(info.is_mobile);
            assert_eq!(info.default_design, "material3");
            assert_eq!(info.audio_backend, "media3-proxy");
        }
        #[cfg(target_os = "windows")]
        {
            assert_eq!(info.os, "windows");
            assert!(!info.is_mobile);
            assert_eq!(info.default_design, "material3");
            assert_eq!(info.audio_backend, "libmpv");
        }
        #[cfg(target_os = "macos")]
        {
            assert_eq!(info.os, "macos");
            assert!(!info.is_mobile);
            assert_eq!(info.default_design, "material3");
            assert_eq!(info.audio_backend, "libmpv");
        }
        #[cfg(target_os = "linux")]
        {
            assert_eq!(info.os, "linux");
            assert!(!info.is_mobile);
            assert_eq!(info.default_design, "material3");
            assert_eq!(info.audio_backend, "libmpv");
        }
    }

    #[test]
    fn helpers_parse_durations_and_map_search_results() {
        assert_eq!(parse_duration_text(Some("3:45")), 225);
        assert_eq!(parse_duration_text(Some("1:02:03")), 3723);
        assert_eq!(parse_duration_text(Some("invalid")), 0);
        assert_eq!(parse_duration_text(None), 0);

        assert_eq!(audio_quality_from_str("low"), AudioQuality::Low);
        assert_eq!(audio_quality_from_str("normal"), AudioQuality::Normal);
        assert_eq!(audio_quality_from_str("high"), AudioQuality::High);
        assert_eq!(audio_quality_from_str("unknown"), AudioQuality::High);

        let browse = BrowseItem {
            id: None,
            browse_id: Some("MPREb_123".into()),
            kind: "album".into(),
            title: "Test Album".into(),
            subtitle: "Test Artist".into(),
            thumbnail_url: Some("https://lh3.googleusercontent.com/a".into()),
        };
        let mapped = SearchResultItem::from(browse);
        assert_eq!(mapped.id, "MPREb_123");
        assert_eq!(mapped.browse_id.as_deref(), Some("MPREb_123"));
        assert_eq!(mapped.artist, "Test Artist");
    }

    #[test]
    fn now_playing_metadata_from_music_track_sanitizes_artwork_and_parses_duration() {
        let track = MusicTrack {
            id: "dQw4w9WgXcQ".into(),
            title: "Never Gonna Give You Up".into(),
            artist: "Rick Astley".into(),
            album: Some("Whenever You Need Somebody".into()),
            duration_text: Some("3:33".into()),
            thumbnail_url: Some("https://lh3.googleusercontent.com/cover.jpg".into()),
        };
        let meta = now_playing_metadata_from_track(&track);
        assert_eq!(meta.id, "dQw4w9WgXcQ");
        assert_eq!(meta.title, "Never Gonna Give You Up");
        assert_eq!(meta.artist, "Rick Astley");
        assert_eq!(meta.album.as_deref(), Some("Whenever You Need Somebody"));
        assert_eq!(
            meta.artwork_url.as_deref(),
            Some("https://lh3.googleusercontent.com/cover.jpg")
        );
        assert_eq!(meta.duration_seconds, Some(213.0));

        let untrusted = MusicTrack {
            id: "abc12345678".into(),
            title: "Untrusted".into(),
            artist: "Artist".into(),
            album: None,
            duration_text: Some("invalid".into()),
            thumbnail_url: Some("https://evil.example/track.jpg".into()),
        };
        let sanitized = now_playing_metadata_from_track(&untrusted);
        assert_eq!(sanitized.artwork_url, None);
        assert_eq!(sanitized.duration_seconds, None);
    }

    #[test]
    fn effective_download_limit_clamps_quota_above_hard_cap() {
        let cap = kyuutube_audio_spike::MAX_DOWNLOAD_BYTES_HARD_CAP;
        assert!(effective_download_limit(0).is_err());
        assert_eq!(effective_download_limit(1024).unwrap(), 1024);
        assert_eq!(effective_download_limit(cap).unwrap(), cap);
        assert_eq!(effective_download_limit(512 * 1024 * 1024).unwrap(), cap);
        assert_eq!(
            effective_download_limit(16 * 1024 * 1024 * 1024).unwrap(),
            cap
        );
        assert_eq!(compute_progress_percent(50, Some(200)), Some(25));
        assert_eq!(compute_progress_percent(300, Some(200)), Some(100));
        assert_eq!(compute_progress_percent(50, None), None);
        assert_eq!(compute_progress_percent(50, Some(0)), None);
    }

    #[test]
    fn mime_type_for_audio_ext_maps_known_and_unknown_extensions() {
        assert_eq!(mime_type_for_audio_ext("m4a"), "audio/mp4");
        assert_eq!(mime_type_for_audio_ext(".M4A"), "audio/mp4");
        assert_eq!(mime_type_for_audio_ext("mp4"), "audio/mp4");
        assert_eq!(mime_type_for_audio_ext("webm"), "audio/webm");
        assert_eq!(mime_type_for_audio_ext(".opus"), "audio/webm");
        assert_eq!(mime_type_for_audio_ext("MP3"), "audio/mpeg");
        assert_eq!(mime_type_for_audio_ext("flac"), "application/octet-stream");
        assert_eq!(mime_type_for_audio_ext(""), "application/octet-stream");
    }

    #[test]
    fn build_automotive_sections_maps_queue_playlists_and_downloads() {
        let dir = std::env::temp_dir().join(format!(
            "kyuutube-automotive-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let core = CoreState::open(dir.clone());

        let q1 = QueueTrack {
            id: "dQw4w9WgXcQ".into(),
            title: "Never Gonna Give You Up".into(),
            artist: "Rick Astley".into(),
            album: Some("Whenever You Need Somebody".into()),
            duration_text: Some("3:33".into()),
            thumbnail_url: Some("https://lh3.googleusercontent.com/cover.jpg".into()),
        };
        let q2 = QueueTrack {
            id: "trk00000002".into(),
            title: "Untrusted Cover".into(),
            artist: "Artist B".into(),
            album: None,
            duration_text: None,
            thumbnail_url: Some("https://evil.example/bad.jpg".into()),
        };
        core.queue
            .set_queue(vec![q1.clone(), q2], Some(0))
            .unwrap();

        let pl = core.playlists.create("Roadtrip Mix").unwrap();
        core.playlists.add_track(&pl.id, q1.clone()).unwrap();

        let dl_track = QueueTrack {
            id: "off12345678".into(),
            title: "Offline Anthem".into(),
            artist: "Local Band".into(),
            album: None,
            duration_text: Some("4:02".into()),
            thumbnail_url: Some("https://i.ytimg.com/vi/off12345678/hqdefault.jpg".into()),
        };
        let target = core
            .downloads
            .target_path_for(&dl_track.id, "m4a")
            .unwrap();
        std::fs::write(&target, b"audio-bytes").unwrap();
        core.downloads
            .register_download(
                dl_track.clone(),
                format!("{}.m4a", dl_track.id),
                11,
                "0".repeat(64),
            )
            .unwrap();

        let sections = build_automotive_sections(&core);
        assert_eq!(sections.len(), 3);

        assert_eq!(sections[0].id, "up_next");
        assert_eq!(sections[0].title, "Up Next");
        assert_eq!(sections[0].items.len(), 2);
        assert_eq!(sections[0].items[0].id, "dQw4w9WgXcQ");
        assert_eq!(sections[0].items[0].kind, "track");
        assert_eq!(
            sections[0].items[0].artwork_url.as_deref(),
            Some("https://lh3.googleusercontent.com/cover.jpg")
        );
        assert_eq!(sections[0].items[1].artwork_url, None);

        assert_eq!(sections[1].id, "playlists");
        assert_eq!(sections[1].title, "Playlists");
        assert_eq!(sections[1].items.len(), 1);
        assert_eq!(sections[1].items[0].id, pl.id);
        assert_eq!(sections[1].items[0].title, "Roadtrip Mix");
        assert_eq!(sections[1].items[0].subtitle, "1 track");
        assert_eq!(sections[1].items[0].kind, "playlist");
        assert_eq!(
            sections[1].items[0].artwork_url.as_deref(),
            Some("https://lh3.googleusercontent.com/cover.jpg")
        );

        assert_eq!(sections[2].id, "downloads");
        assert_eq!(sections[2].title, "Downloads");
        assert_eq!(sections[2].items.len(), 1);
        assert_eq!(sections[2].items[0].id, "off12345678");
        assert_eq!(sections[2].items[0].kind, "track");
        assert_eq!(
            sections[2].items[0].artwork_url.as_deref(),
            Some("https://i.ytimg.com/vi/off12345678/hqdefault.jpg")
        );

        drop(core);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn merge_webview2_gpu_args_appends_flags_without_duplicates() {
        let defaults = merge_webview2_gpu_args(None);
        for flag in [
            "--enable-gpu-rasterization",
            "--ignore-gpu-blocklist",
            "--enable-smooth-scrolling",
            "--enable-features=CanvasOopRasterization",
        ] {
            assert!(
                defaults.split_whitespace().any(|p| p == flag),
                "missing flag {flag}"
            );
        }
        assert!(
            !defaults.split_whitespace().any(|p| p == "--enable-zero-copy"),
            "must omit --enable-zero-copy on Windows D3D11 drivers"
        );
        let merged = merge_webview2_gpu_args(Some("--enable-gpu-rasterization --foo"));
        let tokens: Vec<&str> = merged.split_whitespace().collect();
        assert!(tokens.contains(&"--foo"));
        assert_eq!(
            tokens
                .iter()
                .filter(|&&p| p == "--enable-gpu-rasterization")
                .count(),
            1
        );
    }

    #[test]
    fn perf_benchmark_core_operations() {
        let dir = std::env::temp_dir().join(format!("kyuutube-perf-bench-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let core = CoreState::open(dir.clone());

        let tracks: Vec<QueueTrack> = (0..500)
            .map(|i| QueueTrack {
                id: format!("bench_{i:04}"),
                title: format!("Benchmark Track {i}"),
                artist: format!("Artist {}", i % 25),
                album: Some(format!("Album {}", i % 10)),
                duration_text: Some("3:30".into()),
                thumbnail_url: Some("https://lh3.googleusercontent.com/thumb".into()),
            })
            .collect();

        // 1. Queue 500-track set + shuffle + 50 steps + move + persistence
        let t0 = Instant::now();
        core.queue.set_queue(tracks.clone(), Some(0)).unwrap();
        core.queue.set_modes(Some(true), Some(RepeatMode::All)).unwrap();
        for _ in 0..50 {
            let _ = core.queue.next_track().unwrap();
        }
        core.queue.move_track(10, 250).unwrap();
        let queue_ops_ms = t0.elapsed().as_secs_f64() * 1000.0;

        // 2. History 500-entry record + stats aggregation
        let t1 = Instant::now();
        for track in tracks.iter().take(100) {
            core.history.record_play(track.clone(), 210).unwrap();
        }
        let stats = core.history.stats(Some(50));
        assert_eq!(stats.total_plays, 100);
        let history_100_plays_and_stats_ms = t1.elapsed().as_secs_f64() * 1000.0;

        // 3. Playlist create + 50 tracks + reorder + backup roundtrip
        let t2 = Instant::now();
        let pl = core.playlists.create("Perf Mix").unwrap();
        for track in tracks.iter().take(50) {
            core.playlists.add_track(&pl.id, track.clone()).unwrap();
        }
        core.playlists.move_track(&pl.id, 0, 49).unwrap();
        let backup_json = core.export_backup().unwrap();
        let backup_bytes = backup_json.len();
        let playlist_and_backup_ms = t2.elapsed().as_secs_f64() * 1000.0;

        // 4. Audio FX lavfi filter-chain build (10,000 iterations)
        let fx = AudioFxConfig {
            eq_enabled: true,
            eq_preset: "bass_boost".into(),
            eq_bands: AudioFxConfig::preset_bands("bass_boost").unwrap(),
            tempo: 1.1,
            pitch: 0.95,
            normalize: true,
            skip_silence: true,
            gapless: true,
            quality: "high".into(),
        };
        let t3 = Instant::now();
        let mut last_len = 0usize;
        for _ in 0..10_000 {
            last_len = build_mpv_af_chain(&fx).len();
        }
        assert!(last_len > 0);
        let af_chain_10k_ms = t3.elapsed().as_secs_f64() * 1000.0;

        core.flush().unwrap();
        let queue_file_bytes = std::fs::metadata(dir.join("queue.json"))
            .map(|m| m.len())
            .unwrap_or(0);
        let history_file_bytes = std::fs::metadata(dir.join("history.json"))
            .map(|m| m.len())
            .unwrap_or(0);

        let report = serde_json::json!({
            "queue_500_set_shuffle_50steps_ms": (queue_ops_ms * 100.0).round() / 100.0,
            "history_100_records_and_stats_ms": (history_100_plays_and_stats_ms * 100.0).round() / 100.0,
            "playlist_50_tracks_and_backup_ms": (playlist_and_backup_ms * 100.0).round() / 100.0,
            "audio_fx_chain_10k_iters_ms": (af_chain_10k_ms * 100.0).round() / 100.0,
            "queue_500_json_bytes": queue_file_bytes,
            "history_100_json_bytes": history_file_bytes,
            "backup_json_bytes": backup_bytes
        });
        println!("PERF_BENCH_JSON:{report}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn mobile_plugin_commands_are_async_off_main_thread() {
        let src = include_str!("lib.rs");
        let commands = [
            "platform_haptic",
            "platform_system_appearance",
            "platform_set_system_bars",
            "platform_configure_liquid_glass",
            "platform_set_can_go_back",
            "platform_share_track",
            "platform_sync_automotive",
            "set_audio_fx",
            "sleep_timer_status",
            "settings_update",
            "backup_import",
        ];
        for name in commands {
            let needle = format!("async fn {name}(");
            assert!(
                src.contains(&needle),
                "command `{name}` must be `async fn` using spawn_blocking so iOS plugin dispatch cannot deadlock the main thread"
            );
        }
        // Mobile cfg-gated audio commands must also be async fn.
        for name in ["play_sample", "pause", "seek", "volume", "set_mute", "snapshot", "stop_music"] {
            let marker = format!("async fn {name}(");
            assert!(
                src.contains(&marker),
                "mobile command `{name}` must be `async fn` using spawn_blocking"
            );
        }
    }
}
