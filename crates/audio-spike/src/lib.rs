//! Native audio engine. Network input is restricted to expiring Google media leases.
pub mod proxy;
pub use proxy::{LoopbackStreamProxy, ProxiedStream};

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
use libloading::Library;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    ptr::NonNull,
};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type Create = unsafe extern "C" fn() -> *mut c_void;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type Initialize = unsafe extern "C" fn(*mut c_void) -> c_int;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type OptionString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type Command = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type GetProperty = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type Destroy = unsafe extern "C" fn(*mut c_void);
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type ErrorString = unsafe extern "C" fn(c_int) -> *const c_char;

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
#[repr(C)]
struct MpvStreamCbInfo {
    cookie: *mut c_void,
    read_fn: Option<unsafe extern "C" fn(*mut c_void, *mut c_char, usize) -> i64>,
    seek_fn: Option<unsafe extern "C" fn(*mut c_void, i64) -> i64>,
    size_fn: Option<unsafe extern "C" fn(*mut c_void) -> i64>,
    close_fn: Option<unsafe extern "C" fn(*mut c_void)>,
    cancel_fn: Option<unsafe extern "C" fn(*mut c_void)>,
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type StreamCbOpenRoFn =
    unsafe extern "C" fn(*mut c_void, *mut c_char, *mut MpvStreamCbInfo) -> c_int;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
type StreamCbAddRo =
    unsafe extern "C" fn(*mut c_void, *const c_char, *mut c_void, StreamCbOpenRoFn) -> c_int;

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
const MPV_ERROR_UNSUPPORTED: i64 = -12;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
const MPV_ERROR_LOADING_FAILED: c_int = -13;
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
const MPV_ERROR_GENERIC: i64 = -14;

/// Backend-agnostic audio playback contract implemented by desktop `Player` (libmpv)
/// and mobile native audio bridges (Media3/ExoPlayer, AVPlayer).
pub trait AudioEngine: Send + Sync {
    fn load_file(&self, path: &Path) -> Result<(), String>;
    fn load_stream_with_options(
        &self,
        media: &RemoteMedia,
        refresh: Option<StreamRefreshFn>,
        cache_target: Option<StreamCacheTarget>,
    ) -> Result<(), String>;
    fn stop(&self) -> Result<(), String>;
    fn pause(&self, paused: bool) -> Result<(), String>;
    fn set_mute(&self, muted: bool) -> Result<(), String>;
    fn set_gapless(&self, enabled: bool) -> Result<(), String>;
    fn set_speed(&self, tempo: f64) -> Result<(), String>;
    fn apply_fx(&self, fx: &AudioFxConfig) -> Result<(), String>;
    fn seek(&self, seconds: f64) -> Result<(), String>;
    fn volume(&self, value: f64) -> Result<(), String>;
    fn snapshot(&self) -> Snapshot;
}
const STREAM_INITIAL_CHUNK_BYTES: u64 = 512 * 1024;
const STREAM_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const DOWNLOAD_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const MAX_CHUNK_ATTEMPTS: usize = 3;
const MAX_LEASE_REFRESHES: usize = 4;
const MAX_USER_AGENT_LEN: usize = 512;

/// Optional callback invoked when a googlevideo lease expires or returns HTTP 403
/// (at byte 0 or mid-stream), allowing seamless rotation across distinct InnerTube clients.
pub type StreamRefreshFn = Arc<dyn Fn() -> Result<RemoteMedia, String> + Send + Sync>;

/// Optional callback invoked once a sequentially streamed track reaches clean EOF and
/// has been atomically written to the local playback cache file.
pub type StreamCacheCompleteFn = Arc<dyn Fn(u64) + Send + Sync>;

/// Target configuration for teeing sequentially read stream chunks directly into the
/// playback cache with zero duplicate network requests.
#[derive(Clone)]
pub struct StreamCacheTarget {
    pub target_path: PathBuf,
    pub max_bytes: u64,
    pub on_complete: StreamCacheCompleteFn,
}

pub const EQ_FREQUENCIES_HZ: [u32; 10] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
pub const EQ_MIN_DB: f32 = -12.0;
pub const EQ_MAX_DB: f32 = 12.0;
pub const TEMPO_MIN: f64 = 0.5;
pub const TEMPO_MAX: f64 = 2.0;
pub const PITCH_MIN: f64 = 0.5;
pub const PITCH_MAX: f64 = 2.0;
pub const MAX_DOWNLOAD_BYTES_HARD_CAP: u64 = 256 * 1024 * 1024;

pub const VALID_EQ_PRESETS: [&str; 7] = [
    "flat",
    "bass_boost",
    "vocal",
    "treble",
    "acoustic",
    "electronic",
    "custom",
];
pub const VALID_QUALITIES: [&str; 3] = ["low", "normal", "high"];

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AudioFxConfig {
    pub eq_enabled: bool,
    pub eq_preset: String,
    pub eq_bands: [f32; 10],
    pub tempo: f64,
    pub pitch: f64,
    pub normalize: bool,
    pub skip_silence: bool,
    pub gapless: bool,
    pub quality: String,
}

impl Default for AudioFxConfig {
    fn default() -> Self {
        Self {
            eq_enabled: false,
            eq_preset: "flat".into(),
            eq_bands: [0.0; 10],
            tempo: 1.0,
            pitch: 1.0,
            normalize: false,
            skip_silence: false,
            gapless: true,
            quality: "high".into(),
        }
    }
}

impl AudioFxConfig {
    pub fn preset_bands(preset: &str) -> Option<[f32; 10]> {
        match preset {
            "flat" => Some([0.0; 10]),
            "bass_boost" => Some([6.0, 5.0, 4.0, 2.5, 1.0, 0.0, 0.0, 0.0, 0.5, 1.0]),
            "vocal" => Some([-2.0, -1.5, -1.0, 1.0, 3.0, 4.0, 3.5, 2.0, 0.0, -1.0]),
            "treble" => Some([0.0, 0.0, 0.0, 0.0, 0.5, 1.5, 3.0, 4.5, 5.5, 6.0]),
            "acoustic" => Some([2.5, 2.0, 1.5, 0.5, 1.5, 1.5, 2.0, 2.5, 2.0, 1.0]),
            "electronic" => Some([5.0, 4.0, 1.5, 0.0, -1.5, 1.0, 2.0, 3.5, 4.5, 5.0]),
            _ => None,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if !VALID_EQ_PRESETS.contains(&self.eq_preset.as_str()) {
            return Err("Unsupported EQ preset".into());
        }
        if !VALID_QUALITIES.contains(&self.quality.as_str()) {
            return Err("Unsupported audio quality".into());
        }
        for band in self.eq_bands {
            if !band.is_finite() || !(EQ_MIN_DB..=EQ_MAX_DB).contains(&band) {
                return Err("EQ band gain must be finite and between -12 and +12 dB".into());
            }
        }
        if !self.tempo.is_finite() || !(TEMPO_MIN..=TEMPO_MAX).contains(&self.tempo) {
            return Err("Tempo must be finite and between 0.5 and 2.0".into());
        }
        if !self.pitch.is_finite() || !(PITCH_MIN..=PITCH_MAX).contains(&self.pitch) {
            return Err("Pitch must be finite and between 0.5 and 2.0".into());
        }
        Ok(())
    }

    pub fn sanitized(&self) -> Self {
        let mut eq_bands = [0.0_f32; 10];
        for (dst, &src) in eq_bands.iter_mut().zip(self.eq_bands.iter()) {
            *dst = if src.is_finite() {
                src.clamp(EQ_MIN_DB, EQ_MAX_DB)
            } else {
                0.0
            };
        }
        let eq_preset = if VALID_EQ_PRESETS.contains(&self.eq_preset.as_str()) {
            self.eq_preset.clone()
        } else if eq_bands.iter().all(|g| g.abs() < 0.05) {
            "flat".into()
        } else {
            "custom".into()
        };
        let tempo = if self.tempo.is_finite() {
            self.tempo.clamp(TEMPO_MIN, TEMPO_MAX)
        } else {
            1.0
        };
        let pitch = if self.pitch.is_finite() {
            self.pitch.clamp(PITCH_MIN, PITCH_MAX)
        } else {
            1.0
        };
        let quality = if VALID_QUALITIES.contains(&self.quality.as_str()) {
            self.quality.clone()
        } else {
            "high".into()
        };
        Self {
            eq_enabled: self.eq_enabled,
            eq_preset,
            eq_bands,
            tempo,
            pitch,
            normalize: self.normalize,
            skip_silence: self.skip_silence,
            gapless: self.gapless,
            quality,
        }
    }
}

const EQ_BAND_PREFIXES: [&str; 10] = [
    "equalizer=f=31:width_type=q:w=1.41:g=",
    "equalizer=f=62:width_type=q:w=1.41:g=",
    "equalizer=f=125:width_type=q:w=1.41:g=",
    "equalizer=f=250:width_type=q:w=1.41:g=",
    "equalizer=f=500:width_type=q:w=1.41:g=",
    "equalizer=f=1000:width_type=q:w=1.41:g=",
    "equalizer=f=2000:width_type=q:w=1.41:g=",
    "equalizer=f=4000:width_type=q:w=1.41:g=",
    "equalizer=f=8000:width_type=q:w=1.41:g=",
    "equalizer=f=16000:width_type=q:w=1.41:g=",
];

#[inline]
fn push_u32(out: &mut String, mut val: u32) {
    let mut buf = [0u8; 10];
    let mut idx = buf.len();
    loop {
        idx -= 1;
        buf[idx] = b'0' + (val % 10) as u8;
        val /= 10;
        if val == 0 {
            break;
        }
    }
    // SAFETY: buf[idx..] contains only ASCII digits '0'..='9'.
    let s = unsafe { std::str::from_utf8_unchecked(&buf[idx..]) };
    out.push_str(s);
}

#[inline]
fn push_fixed2(out: &mut String, val: f64) {
    let scaled = (val * 100.0).round() as i32;
    let mag = scaled.unsigned_abs();
    let int_part = mag / 100;
    let frac = mag % 100;
    let mut buf = [0u8; 8];
    let mut idx = buf.len();
    idx -= 1;
    buf[idx] = b'0' + (frac % 10) as u8;
    idx -= 1;
    buf[idx] = b'0' + (frac / 10) as u8;
    idx -= 1;
    buf[idx] = b'.';
    let mut n = int_part;
    loop {
        idx -= 1;
        buf[idx] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    if scaled < 0 {
        idx -= 1;
        buf[idx] = b'-';
    }
    // SAFETY: buf[idx..] contains only ASCII digits, '.', and optional '-'.
    let s = unsafe { std::str::from_utf8_unchecked(&buf[idx..]) };
    out.push_str(s);
}

#[inline]
fn push_fixed4(out: &mut String, val: f64) {
    let scaled = (val * 10_000.0).round() as u32;
    let int_part = scaled / 10_000;
    let mut frac = scaled % 10_000;
    let mut buf = [0u8; 8];
    let mut idx = buf.len();
    for _ in 0..4 {
        idx -= 1;
        buf[idx] = b'0' + (frac % 10) as u8;
        frac /= 10;
    }
    idx -= 1;
    buf[idx] = b'.';
    let mut n = int_part;
    loop {
        idx -= 1;
        buf[idx] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    // SAFETY: buf[idx..] contains only ASCII digits and '.'.
    let s = unsafe { std::str::from_utf8_unchecked(&buf[idx..]) };
    out.push_str(s);
}

/// Builds a validated FFmpeg `lavfi` audio filter chain string for libmpv.
/// Never interpolates untrusted strings; only clamped finite numbers and fixed filter names.
pub fn build_mpv_af_chain(fx: &AudioFxConfig) -> String {
    let mut out = String::new();
    let push_sep = |buf: &mut String| {
        if buf.is_empty() {
            buf.reserve(480);
            buf.push_str("lavfi=[");
        } else {
            buf.push(',');
        }
    };

    if fx.eq_enabled {
        for (prefix, &raw_gain) in EQ_BAND_PREFIXES.iter().zip(fx.eq_bands.iter()) {
            let gain = if raw_gain.is_finite() {
                raw_gain.clamp(EQ_MIN_DB, EQ_MAX_DB)
            } else {
                0.0
            };
            if gain.abs() >= 0.05 {
                push_sep(&mut out);
                out.push_str(prefix);
                push_fixed2(&mut out, gain as f64);
            }
        }
    }

    if fx.normalize {
        push_sep(&mut out);
        out.push_str("dynaudnorm=f=150:g=15:p=0.95:m=10.0");
    }

    if fx.skip_silence {
        push_sep(&mut out);
        out.push_str("silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-45dB");
    }

    let pitch = if fx.pitch.is_finite() {
        fx.pitch.clamp(PITCH_MIN, PITCH_MAX)
    } else {
        1.0
    };
    if (pitch - 1.0).abs() >= 0.005 {
        let base_rate = 48_000.0_f64;
        let shifted_rate = (base_rate * pitch).round() as u32;
        let inv_pitch = (1.0 / pitch).clamp(TEMPO_MIN, TEMPO_MAX);
        push_sep(&mut out);
        out.push_str("aresample=48000,asetrate=");
        push_u32(&mut out, shifted_rate);
        out.push_str(",aresample=48000,atempo=");
        push_fixed4(&mut out, inv_pitch);
    }

    if !out.is_empty() {
        out.push(']');
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MpvRuntimeStatus {
    pub available: bool,
    pub resolved_path: Option<String>,
    pub searched_paths: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DownloadedMedia {
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub position_seconds: Option<f64>,
    pub duration_seconds: Option<f64>,
    pub paused: bool,
    pub audio_output: String,
    pub eof_reached: bool,
    pub muted: bool,
    pub volume: Option<f64>,
    #[serde(default)]
    pub stream_error: Option<String>,
}

fn is_valid_google_media_url(parsed: &url::Url) -> bool {
    let Some(host) = parsed.host_str() else {
        return false;
    };
    parsed.scheme() == "https"
        && host.ends_with(".googlevideo.com")
        && parsed.port_or_known_default() == Some(443)
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.fragment().is_none()
        && parsed.path() == "/videoplayback"
}

fn sanitize_user_agent(raw: Option<String>) -> Option<String> {
    let ua = raw?;
    let trimmed = ua.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_USER_AGENT_LEN
        || !trimmed.is_ascii()
        || trimmed.bytes().any(|b| b.is_ascii_control())
    {
        return None;
    }
    Some(trimmed.to_owned())
}

pub(crate) fn build_google_media_client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 {
            return attempt.stop();
        }
        if is_valid_google_media_url(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("Blocked redirect to untrusted host")
        }
    });
    reqwest::blocking::Client::builder()
        .redirect(redirect_policy)
        .connect_timeout(Duration::from_secs(15))
        .timeout(timeout)
        .pool_max_idle_per_host(2)
        .pool_idle_timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "Could not initialize secure media client".to_string())
}

fn parse_content_range_total(header_value: &str) -> Option<u64> {
    let (_, total_str) = header_value.rsplit_once('/')?;
    total_str
        .trim()
        .parse::<u64>()
        .ok()
        .filter(|&n| n > 0 && n <= MAX_DOWNLOAD_BYTES_HARD_CAP)
}

fn sanitize_audio_mime(raw: Option<String>) -> Option<String> {
    let raw = raw?;
    let base = raw.split(';').next()?.trim().to_ascii_lowercase();
    match base.as_str() {
        "audio/mp4" | "audio/aac" | "audio/mpeg" | "audio/webm" | "audio/ogg" => Some(base),
        _ => None,
    }
}

// This type is deliberately not serializable or Debug: signed media URLs must
// never be returned to JavaScript, saved to disk, or included in logs.
pub struct RemoteMedia {
    source: zeroize::Zeroizing<String>,
    expires_at: SystemTime,
    user_agent: Option<String>,
    content_length: Option<u64>,
    mime_type: Option<String>,
}
impl RemoteMedia {
    pub fn google_audio(source: String) -> Result<Self, String> {
        if source.len() > 16384 {
            return Err("Invalid media address".into());
        }
        let parsed = url::Url::parse(&source).map_err(|_| "Invalid media address")?;
        if !is_valid_google_media_url(&parsed) {
            return Err("Unsupported media address".into());
        }
        let expiry: Vec<_> = parsed
            .query_pairs()
            .filter(|(key, _)| key == "expire")
            .collect();
        if expiry.len() != 1 {
            return Err("Media expiry is unavailable".into());
        }
        let seconds: u64 = expiry[0].1.parse().map_err(|_| "Invalid media expiry")?;
        let expires_at = UNIX_EPOCH
            .checked_add(Duration::from_secs(seconds))
            .ok_or("Invalid media expiry")?;
        let remaining = expires_at
            .duration_since(SystemTime::now())
            .map_err(|_| "Media address expired")?;
        if remaining < Duration::from_secs(30) || remaining > Duration::from_secs(6 * 3600 + 60) {
            return Err("Media address expired or has an invalid lifetime".into());
        }
        let content_length = parsed
            .query_pairs()
            .find(|(key, _)| key == "clen")
            .and_then(|(_, val)| val.parse::<u64>().ok())
            .filter(|&len| len > 0 && len <= MAX_DOWNLOAD_BYTES_HARD_CAP);
        Ok(Self {
            source: zeroize::Zeroizing::new(source),
            expires_at,
            user_agent: None,
            content_length,
            mime_type: None,
        })
    }

    pub fn with_user_agent(mut self, user_agent: Option<String>) -> Self {
        self.user_agent = sanitize_user_agent(user_agent);
        self
    }

    pub fn with_content_length(mut self, content_length: Option<u64>) -> Self {
        if let Some(len) = content_length.filter(|&n| n > 0 && n <= MAX_DOWNLOAD_BYTES_HARD_CAP) {
            self.content_length = Some(len);
        }
        self
    }

    pub fn with_mime_type(mut self, mime_type: Option<String>) -> Self {
        self.mime_type = sanitize_audio_mime(mime_type);
        self
    }

    pub fn user_agent(&self) -> Option<&str> {
        self.user_agent.as_deref()
    }

    pub fn content_length(&self) -> Option<u64> {
        self.content_length
    }

    pub fn mime_type(&self) -> Option<&str> {
        self.mime_type.as_deref()
    }

    pub(crate) fn usable(&self) -> bool {
        self.expires_at
            .duration_since(SystemTime::now())
            .is_ok_and(|time| time > Duration::from_secs(5))
    }

    pub(crate) fn active_stream(
        &self,
        refresh: Option<StreamRefreshFn>,
        error_sink: Option<Arc<Mutex<Option<String>>>>,
        cache_target: Option<StreamCacheTarget>,
    ) -> ActiveStream {
        ActiveStream {
            source: self.source.clone(),
            user_agent: self.user_agent.clone(),
            content_length: self.content_length,
            mime_type: self.mime_type.clone(),
            expires_at: self.expires_at,
            refresh,
            error_sink,
            cache_target,
        }
    }

    #[cfg(test)]
    pub(crate) fn from_raw_parts(
        source: String,
        expires_at: SystemTime,
        user_agent: Option<String>,
        content_length: Option<u64>,
    ) -> Self {
        Self {
            source: zeroize::Zeroizing::new(source),
            expires_at,
            user_agent,
            content_length,
            mime_type: None,
        }
    }

    /// Streams the expiring Google media lease directly to `target_path` with a strict
    /// byte cap and SHA-256 verification. Never logs or returns the signed URL.
    pub fn download_to_file(
        &self,
        target_path: &Path,
        max_bytes: u64,
    ) -> Result<DownloadedMedia, String> {
        self.download_to_file_with_progress(target_path, max_bytes, |_, _| {})
    }

    /// Streams the expiring Google media lease directly to `target_path` using bounded
    /// HTTP Range requests first (falling back to plain `GET` if chunk 0 fails
    /// with a non-403 status), enforcing a strict byte cap, atomic temp+sync+rename,
    /// SHA-256 verification, and reporting `(downloaded_bytes, total_bytes)`.
    /// Never logs or returns the signed URL.
    pub fn download_to_file_with_progress<F: FnMut(u64, Option<u64>)>(
        &self,
        target_path: &Path,
        max_bytes: u64,
        on_progress: F,
    ) -> Result<DownloadedMedia, String> {
        self.download_to_file_with_progress_and_refresh(target_path, max_bytes, None, on_progress)
    }

    /// Streams the expiring Google media lease directly to `target_path`, rotating through
    /// `refresh` across distinct InnerTube clients on HTTP 403 or lease expiry.
    pub fn download_to_file_with_progress_and_refresh<F: FnMut(u64, Option<u64>)>(
        &self,
        target_path: &Path,
        max_bytes: u64,
        refresh: Option<StreamRefreshFn>,
        on_progress: F,
    ) -> Result<DownloadedMedia, String> {
        if !self.usable() {
            return Err("Media address expired; retry download".into());
        }
        if max_bytes == 0 || max_bytes > MAX_DOWNLOAD_BYTES_HARD_CAP {
            return Err("Invalid download size limit".into());
        }
        let client = build_google_media_client(Duration::from_secs(300))?;
        download_url_with_progress_and_refresh(
            &client,
            self.source.clone(),
            self.user_agent.clone(),
            self.content_length,
            self.expires_at,
            target_path,
            max_bytes,
            refresh,
            on_progress,
        )
    }
}

fn url_with_range_param(source: &str, start: u64, end: u64) -> zeroize::Zeroizing<String> {
    let (base, rest) = match source.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (source, None),
    };
    let mut out = zeroize::Zeroizing::new(String::with_capacity(source.len() + 32));
    out.push_str(base);
    out.push('?');
    let mut wrote_any = false;
    if let Some(query) = rest {
        for pair in query.split('&') {
            if pair.is_empty() || pair.starts_with("range=") {
                continue;
            }
            if wrote_any {
                out.push('&');
            }
            out.push_str(pair);
            wrote_any = true;
        }
    }
    if wrote_any {
        out.push('&');
    }
    use std::fmt::Write as _;
    let _ = write!(&mut *out, "range={start}-{end}");
    out
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
fn download_url_with_progress<F: FnMut(u64, Option<u64>)>(
    client: &reqwest::blocking::Client,
    source: zeroize::Zeroizing<String>,
    user_agent: Option<String>,
    content_length: Option<u64>,
    expires_at: SystemTime,
    target_path: &Path,
    max_bytes: u64,
    on_progress: F,
) -> Result<DownloadedMedia, String> {
    download_url_with_progress_and_refresh(
        client,
        source,
        user_agent,
        content_length,
        expires_at,
        target_path,
        max_bytes,
        None,
        on_progress,
    )
}

#[allow(clippy::too_many_arguments)]
fn download_url_with_progress_and_refresh<F: FnMut(u64, Option<u64>)>(
    client: &reqwest::blocking::Client,
    source: zeroize::Zeroizing<String>,
    user_agent: Option<String>,
    content_length: Option<u64>,
    expires_at: SystemTime,
    target_path: &Path,
    max_bytes: u64,
    refresh: Option<StreamRefreshFn>,
    mut on_progress: F,
) -> Result<DownloadedMedia, String> {
    if max_bytes == 0 || max_bytes > MAX_DOWNLOAD_BYTES_HARD_CAP {
        return Err("Invalid download size limit".into());
    }
    if expires_at
        .duration_since(SystemTime::now())
        .is_err_and(|_| true)
    {
        return Err("Media address expired; retry download".into());
    }

    let mut reader = ChunkedRangeReader::with_chunk_bytes(
        client.clone(),
        source.clone(),
        user_agent.clone(),
        content_length,
        expires_at,
        DOWNLOAD_CHUNK_BYTES,
    );
    reader.refresh = refresh;
    let range_result = reader.fetch_chunk(0);
    let truncated_non_range_200 = range_result.is_ok()
        && !reader.use_range_query
        && (reader.buf.len() as u64) > reader.chunk_bytes
        && reader
            .total_size
            .is_some_and(|total| total > reader.buf.len() as u64);

    if range_result.is_ok() && !truncated_non_range_200 {
        if let Some(total) = reader.total_size {
            if total > max_bytes {
                return Err("Media file exceeds download size limit".into());
            }
        }
        let expected_total = reader.total_size.or(content_length);
        return write_bounded_stream_with_progress(
            &mut reader,
            target_path,
            max_bytes,
            expected_total,
            &mut on_progress,
        );
    }

    if let Err(err) = range_result {
        if err.contains("HTTP 403") {
            return Err(err);
        }
    }
    if expires_at
        .duration_since(SystemTime::now())
        .is_err_and(|_| true)
    {
        return Err("Media address expired; retry download".into());
    }

    // Fall back to plain GET when chunk 0 fails with a non-403 status or when the server
    // ignored Range with a 200 OK body larger than the single-chunk in-memory cap.
    let mut req = client.get(source.as_str());
    if let Some(ua) = &user_agent {
        req = req.header("User-Agent", ua.as_str());
    }
    let mut response = req
        .send()
        .map_err(|_| "Could not download media stream".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "Media download failed with HTTP {}",
            response.status().as_u16()
        ));
    }
    let expected_total = response.content_length().or(content_length);
    if let Some(content_len) = expected_total {
        if content_len > max_bytes {
            return Err("Media file exceeds download size limit".into());
        }
    }
    write_bounded_stream_with_progress(
        &mut response,
        target_path,
        max_bytes,
        expected_total,
        &mut on_progress,
    )
}

pub(crate) struct ActiveStream {
    pub(crate) source: zeroize::Zeroizing<String>,
    pub(crate) user_agent: Option<String>,
    pub(crate) content_length: Option<u64>,
    pub(crate) mime_type: Option<String>,
    pub(crate) expires_at: SystemTime,
    pub(crate) refresh: Option<StreamRefreshFn>,
    pub(crate) error_sink: Option<Arc<Mutex<Option<String>>>>,
    pub(crate) cache_target: Option<StreamCacheTarget>,
}

/// Sequentially tees chunks read from byte 0 to clean EOF directly into a temp file
/// and atomically promotes it to the playback cache on EOF. Aborts cleanly without
/// leaving partial files if the reader seeks past written bytes, exceeds `max_bytes`,
/// or closes before reaching EOF.
pub(crate) struct TeeCacheWriter {
    target_path: PathBuf,
    tmp_path: PathBuf,
    file: Option<File>,
    written_up_to: u64,
    max_bytes: u64,
    on_complete: StreamCacheCompleteFn,
    committed: bool,
    aborted: bool,
    permanently_cancelled: bool,
}

impl TeeCacheWriter {
    pub(crate) fn new(target: StreamCacheTarget) -> Option<Self> {
        if target.max_bytes == 0 || target.max_bytes > MAX_DOWNLOAD_BYTES_HARD_CAP {
            return None;
        }
        let parent = target.target_path.parent()?;
        let file_name = target.target_path.file_name()?.to_str()?;
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let tmp_path = parent.join(format!(".{file_name}.part.{pid}.{seq}"));
        Some(Self {
            target_path: target.target_path,
            tmp_path,
            file: None,
            written_up_to: 0,
            max_bytes: target.max_bytes,
            on_complete: target.on_complete,
            committed: false,
            aborted: false,
            permanently_cancelled: false,
        })
    }

    pub(crate) fn abort(&mut self) {
        self.aborted = true;
        self.file = None;
        let _ = fs::remove_file(&self.tmp_path);
    }

    pub(crate) fn cancel(&mut self) {
        self.permanently_cancelled = true;
        self.abort();
    }

    pub(crate) fn reset(&mut self) {
        if self.committed || self.permanently_cancelled {
            return;
        }
        self.file = None;
        let _ = fs::remove_file(&self.tmp_path);
        self.written_up_to = 0;
        self.aborted = false;
    }

    pub(crate) fn record_chunk(&mut self, chunk_start: u64, data: &[u8]) {
        if self.aborted || self.committed || data.is_empty() {
            return;
        }
        if chunk_start > self.written_up_to {
            // Forward seek skipped unread bytes; abort tee so we never cache a file with gaps.
            self.abort();
            return;
        }
        let chunk_end = chunk_start.saturating_add(data.len() as u64);
        if chunk_end <= self.written_up_to {
            // Backward seek or duplicate read already captured; stay healthy.
            return;
        }
        let overlap = (self.written_up_to - chunk_start) as usize;
        let slice = &data[overlap..];
        let next_written = self.written_up_to.saturating_add(slice.len() as u64);
        if next_written > self.max_bytes {
            self.abort();
            return;
        }
        if self.file.is_none() {
            if let Some(parent) = self.target_path.parent() {
                if fs::create_dir_all(parent).is_err() {
                    self.abort();
                    return;
                }
            }
            match File::create(&self.tmp_path) {
                Ok(f) => self.file = Some(f),
                Err(_) => {
                    self.abort();
                    return;
                }
            }
        }
        if let Some(file) = self.file.as_mut() {
            if file.write_all(slice).is_err() {
                self.abort();
                return;
            }
        }
        self.written_up_to = next_written;
    }

    pub(crate) fn finish_if_complete(&mut self, total_size: Option<u64>, eof: bool) {
        if self.aborted || self.committed || self.written_up_to == 0 {
            return;
        }
        let complete = match total_size {
            Some(total) => self.written_up_to == total,
            None => eof,
        };
        if !complete {
            return;
        }
        let Some(mut file) = self.file.take() else {
            return;
        };
        if file.flush().is_err() || file.sync_all().is_err() {
            drop(file);
            self.abort();
            return;
        }
        drop(file);
        if replace_file_atomically(&self.tmp_path, &self.target_path).is_err() {
            self.abort();
            return;
        }
        self.committed = true;
        (self.on_complete)(self.written_up_to);
    }
}

impl Drop for TeeCacheWriter {
    fn drop(&mut self) {
        if !self.committed {
            self.file = None;
            let _ = fs::remove_file(&self.tmp_path);
        }
    }
}

/// Bounded HTTP Range reader backed by `reqwest` (OS native TLS on desktop, rustls on mobile,
/// plus googlevideo redirect check). Fetches `Range: bytes=start-end` chunks (falling back to
/// googlevideo's `&range=start-end` query parameter when a lease rejects `Range` headers with
/// HTTP 403), retries transient network/5xx errors, rotates across up to 4 InnerTube client
/// leases on HTTP 403/expiry, and optionally tees sequentially streamed tracks into the local
/// playback cache.
pub(crate) struct ChunkedRangeReader {
    client: reqwest::blocking::Client,
    pub(crate) source: zeroize::Zeroizing<String>,
    pub(crate) user_agent: Option<String>,
    pub(crate) expires_at: SystemTime,
    pos: u64,
    pub(crate) total_size: Option<u64>,
    pub(crate) buf: Vec<u8>,
    buf_start: u64,
    chunk_bytes: u64,
    pub(crate) use_range_query: bool,
    cancelled: Arc<AtomicBool>,
    pub(crate) refresh: Option<StreamRefreshFn>,
    pub(crate) error_sink: Option<Arc<Mutex<Option<String>>>>,
    pub(crate) refresh_count: usize,
    pub(crate) cache_tee: Option<Arc<Mutex<TeeCacheWriter>>>,
}

impl ChunkedRangeReader {
    pub(crate) fn new(
        client: reqwest::blocking::Client,
        source: zeroize::Zeroizing<String>,
        user_agent: Option<String>,
        total_size: Option<u64>,
        expires_at: SystemTime,
    ) -> Self {
        Self::with_chunk_bytes(
            client,
            source,
            user_agent,
            total_size,
            expires_at,
            STREAM_CHUNK_BYTES,
        )
    }

    pub(crate) fn with_chunk_bytes(
        client: reqwest::blocking::Client,
        source: zeroize::Zeroizing<String>,
        user_agent: Option<String>,
        total_size: Option<u64>,
        expires_at: SystemTime,
        chunk_bytes: u64,
    ) -> Self {
        Self {
            client,
            source,
            user_agent,
            expires_at,
            pos: 0,
            total_size,
            buf: Vec::new(),
            buf_start: 0,
            chunk_bytes: chunk_bytes.max(1024),
            use_range_query: false,
            cancelled: Arc::new(AtomicBool::new(false)),
            refresh: None,
            error_sink: None,
            refresh_count: 0,
            cache_tee: None,
        }
    }

    pub(crate) fn set_cancel_flag(&mut self, cancelled: Arc<AtomicBool>) {
        self.cancelled = cancelled;
    }

    pub(crate) fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub(crate) fn finish_cache_on_eof(&mut self) {
        if self.is_cancelled() {
            return;
        }
        if let Some(tee) = &self.cache_tee {
            if let Ok(mut guard) = tee.lock() {
                guard.finish_if_complete(self.total_size, true);
            }
        }
    }

    fn record_error(&self, message: &str) {
        if self.cancelled.load(Ordering::SeqCst) {
            return;
        }
        if let Some(sink) = &self.error_sink {
            if let Ok(mut guard) = sink.lock() {
                if guard.is_none() {
                    *guard = Some(message.to_owned());
                }
            }
        }
    }

    fn try_refresh_lease(&mut self, start: u64) -> bool {
        if self.cancelled.load(Ordering::SeqCst) {
            return false;
        }
        let Some(refresh_fn) = self.refresh.clone() else {
            return false;
        };
        while self.refresh_count < MAX_LEASE_REFRESHES {
            if self.cancelled.load(Ordering::SeqCst) {
                return false;
            }
            self.refresh_count += 1;
            if let Ok(fresh) = refresh_fn() {
                if self.cancelled.load(Ordering::SeqCst) {
                    return false;
                }
                self.source = fresh.source;
                self.user_agent = fresh.user_agent;
                self.expires_at = fresh.expires_at;
                if start == 0 {
                    self.total_size = fresh.content_length;
                    if let Some(tee) = &self.cache_tee {
                        if let Ok(mut guard) = tee.lock() {
                            guard.reset();
                        }
                    }
                } else {
                    if let (Some(old_len), Some(new_len)) = (self.total_size, fresh.content_length)
                    {
                        if old_len != new_len {
                            if let Some(tee) = &self.cache_tee {
                                if let Ok(mut guard) = tee.lock() {
                                    guard.abort();
                                }
                            }
                        }
                    } else if self.total_size.is_none() {
                        self.total_size = fresh.content_length;
                    }
                }
                self.use_range_query = false;
                return true;
            }
        }
        false
    }

    #[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
    pub(crate) fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }

    fn send_chunk_request(
        &self,
        start: u64,
        end: u64,
        use_query_param: bool,
    ) -> Result<reqwest::blocking::Response, String> {
        let mut req = if use_query_param {
            let ranged_url = url_with_range_param(self.source.as_str(), start, end);
            self.client.get(ranged_url.as_str())
        } else {
            self.client
                .get(self.source.as_str())
                .header("Range", format!("bytes={start}-{end}"))
        };
        if let Some(ua) = &self.user_agent {
            req = req.header("User-Agent", ua.as_str());
        }
        req.send()
            .map_err(|_| "Could not fetch media chunk".to_string())
    }

    fn sleep_backoff(&self, attempt: usize) {
        let delay = match attempt {
            0 => Duration::from_millis(150),
            _ => Duration::from_millis(400),
        };
        let step = Duration::from_millis(25);
        let mut waited = Duration::ZERO;
        while waited < delay {
            if self.cancelled.load(Ordering::SeqCst) {
                return;
            }
            let chunk = step.min(delay - waited);
            std::thread::sleep(chunk);
            waited += chunk;
        }
    }

    fn is_retryable_status(status: u16) -> bool {
        matches!(status, 429 | 500 | 502 | 503 | 504)
    }

    pub(crate) fn fetch_chunk(&mut self, start: u64) -> Result<usize, String> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Err("Stream cancelled".into());
        }
        if let Some(total) = self.total_size {
            if start >= total {
                self.buf.clear();
                self.buf_start = start;
                if let Some(tee) = &self.cache_tee {
                    if let Ok(mut guard) = tee.lock() {
                        guard.finish_if_complete(self.total_size, true);
                    }
                }
                return Ok(0);
            }
        }
        if self
            .expires_at
            .duration_since(SystemTime::now())
            .is_err_and(|_| true)
            && !self.try_refresh_lease(start)
        {
            let msg = "Media address expired".to_string();
            self.record_error(&msg);
            return Err(msg);
        }

        let req_chunk_bytes = if start == 0 {
            STREAM_INITIAL_CHUNK_BYTES.min(self.chunk_bytes)
        } else {
            self.chunk_bytes
        };
        let end = match self.total_size {
            Some(total) => start
                .saturating_add(req_chunk_bytes - 1)
                .min(total - 1),
            None => start.saturating_add(req_chunk_bytes - 1),
        };

        let mut last_err = "Could not fetch media chunk".to_string();
        let mut attempt = 0usize;
        while attempt < MAX_CHUNK_ATTEMPTS {
            if self.cancelled.load(Ordering::SeqCst) {
                return Err("Stream cancelled".into());
            }
            let mut used_query_param = self.use_range_query;
            let mut resp = match self.send_chunk_request(start, end, used_query_param) {
                Ok(resp) => resp,
                Err(err) => {
                    last_err = err;
                    if attempt + 1 < MAX_CHUNK_ATTEMPTS {
                        self.sleep_backoff(attempt);
                        attempt += 1;
                        continue;
                    }
                    self.record_error("Network connection interrupted during playback");
                    return Err(last_err);
                }
            };
            let mut status = resp.status().as_u16();
            if status == 403 && !used_query_param {
                // googlevideo adaptive leases (iOS/ANDROID_VR) often reject repeated small
                // Range headers with HTTP 403 while accepting `&range=start-end` query params.
                used_query_param = true;
                match self.send_chunk_request(start, end, true) {
                    Ok(fallback_resp) => {
                        resp = fallback_resp;
                        status = resp.status().as_u16();
                        if status == 200 || status == 206 {
                            self.use_range_query = true;
                        }
                    }
                    Err(err) => {
                        last_err = err;
                        if attempt + 1 < MAX_CHUNK_ATTEMPTS {
                            self.sleep_backoff(attempt);
                            attempt += 1;
                            continue;
                        }
                        self.record_error("Network connection interrupted during playback");
                        return Err(last_err);
                    }
                }
            }
            if status == 403 {
                if self.try_refresh_lease(start) {
                    // Fresh lease obtained; restart request against the new URL.
                    continue;
                }
                let msg = if start > 0 {
                    "Stream was cut off mid-track by YouTube (HTTP 403); sign in to YouTube Music or retry playback".to_string()
                } else {
                    format!("Media chunk failed with HTTP {status}")
                };
                self.record_error(&msg);
                return Err(msg);
            }
            if status == 416 {
                self.buf.clear();
                self.buf_start = start;
                if let Some(tee) = &self.cache_tee {
                    if let Ok(mut guard) = tee.lock() {
                        guard.finish_if_complete(self.total_size, true);
                    }
                }
                return Ok(0);
            }
            if Self::is_retryable_status(status) {
                last_err = format!("Media chunk failed with HTTP {status}");
                if attempt + 1 < MAX_CHUNK_ATTEMPTS {
                    self.sleep_backoff(attempt);
                    attempt += 1;
                    continue;
                }
                self.record_error(&format!(
                    "Playback interrupted by server error (HTTP {status}); try again"
                ));
                return Err(last_err);
            }
            if status != 206 && status != 200 {
                let msg = format!("Media chunk failed with HTTP {status}");
                self.record_error(&msg);
                return Err(msg);
            }
            if let Some(cr) = resp
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
            {
                if let Some(total) = parse_content_range_total(cr) {
                    self.total_size = Some(total);
                }
            } else if status == 200 && start == 0 && !used_query_param {
                if let Some(clen) = resp
                    .content_length()
                    .filter(|&n| n > 0 && n <= MAX_DOWNLOAD_BYTES_HARD_CAP)
                {
                    self.total_size = Some(clen);
                }
            }
            let max_chunk_read = if status == 206 || used_query_param {
                req_chunk_bytes + 4096
            } else {
                // If server ignored Range and returned 200 OK, cap single in-memory buffer safely.
                (16 * 1024 * 1024).min(MAX_DOWNLOAD_BYTES_HARD_CAP)
            };
            let mut data = Vec::with_capacity((end - start + 1).min(req_chunk_bytes) as usize);
            if resp
                .by_ref()
                .take(max_chunk_read)
                .read_to_end(&mut data)
                .is_err()
            {
                last_err = "Failed reading media chunk".to_string();
                if attempt + 1 < MAX_CHUNK_ATTEMPTS {
                    self.sleep_backoff(attempt);
                    attempt += 1;
                    continue;
                }
                self.record_error("Network connection dropped mid-track; retry playback");
                return Err(last_err);
            }
            if used_query_param && status == 200 && self.total_size.is_none() {
                let requested = end.saturating_sub(start).saturating_add(1);
                if (data.len() as u64) < requested {
                    self.total_size = Some(start.saturating_add(data.len() as u64));
                }
            }
            self.buf_start = if status == 200 && !used_query_param {
                0
            } else {
                start
            };
            self.buf = data;
            if let Some(tee) = &self.cache_tee {
                if !self.cancelled.load(Ordering::SeqCst) {
                    if let Ok(mut guard) = tee.lock() {
                        guard.record_chunk(self.buf_start, &self.buf);
                        guard.finish_if_complete(self.total_size, false);
                    }
                }
            }
            return Ok(self.buf.len());
        }
        self.record_error(&last_err);
        Err(last_err)
    }

    pub(crate) fn read_bytes(&mut self, dst: &mut [u8]) -> Result<usize, String> {
        if dst.is_empty() || self.cancelled.load(Ordering::SeqCst) {
            return Ok(0);
        }
        if let Some(total) = self.total_size {
            if self.pos >= total {
                return Ok(0);
            }
        }
        let buf_end = self.buf_start.saturating_add(self.buf.len() as u64);
        if self.pos < self.buf_start || self.pos >= buf_end {
            let fetched = self.fetch_chunk(self.pos)?;
            if fetched == 0 {
                return Ok(0);
            }
            let new_end = self.buf_start.saturating_add(self.buf.len() as u64);
            if self.pos < self.buf_start || self.pos >= new_end {
                return Ok(0);
            }
        }
        let offset = (self.pos - self.buf_start) as usize;
        let avail = self.buf.len().saturating_sub(offset);
        if avail == 0 {
            return Ok(0);
        }
        let n = avail.min(dst.len());
        dst[..n].copy_from_slice(&self.buf[offset..offset + n]);
        self.pos = self.pos.saturating_add(n as u64);
        Ok(n)
    }

    pub(crate) fn seek_to(&mut self, offset: u64) -> u64 {
        self.pos = match self.total_size {
            Some(total) => offset.min(total),
            None => offset,
        };
        self.pos
    }
}

impl Read for ChunkedRangeReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.read_bytes(buf)
            .map_err(std::io::Error::other)
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe extern "C" fn mpv_stream_open(
    user_data: *mut c_void,
    _uri: *mut c_char,
    info: *mut MpvStreamCbInfo,
) -> c_int {
    if user_data.is_null() || info.is_null() {
        return MPV_ERROR_LOADING_FAILED;
    }
    let slot = &*(user_data as *const Mutex<Option<ActiveStream>>);
    let active = {
        let Ok(guard) = slot.lock() else {
            return MPV_ERROR_LOADING_FAILED;
        };
        let Some(entry) = guard.as_ref() else {
            return MPV_ERROR_LOADING_FAILED;
        };
        ActiveStream {
            source: entry.source.clone(),
            user_agent: entry.user_agent.clone(),
            content_length: entry.content_length,
            mime_type: entry.mime_type.clone(),
            expires_at: entry.expires_at,
            refresh: entry.refresh.clone(),
            error_sink: entry.error_sink.clone(),
            cache_target: entry.cache_target.clone(),
        }
    };
    let Ok(client) = build_google_media_client(Duration::from_secs(45)) else {
        return MPV_ERROR_LOADING_FAILED;
    };
    let mut reader = Box::new(ChunkedRangeReader::new(
        client,
        active.source,
        active.user_agent,
        active.content_length,
        active.expires_at,
    ));
    reader.refresh = active.refresh;
    reader.error_sink = active.error_sink;
    reader.cache_tee = active
        .cache_target
        .and_then(TeeCacheWriter::new)
        .map(|tee| Arc::new(Mutex::new(tee)));
    // Prefetch chunk 0 so libmpv immediately gets HTTP status & exact total_size.
    if reader.fetch_chunk(0).is_err() {
        return MPV_ERROR_LOADING_FAILED;
    }
    let info_ref = &mut *info;
    info_ref.cookie = Box::into_raw(reader).cast::<c_void>();
    info_ref.read_fn = Some(mpv_stream_read);
    info_ref.seek_fn = Some(mpv_stream_seek);
    info_ref.size_fn = Some(mpv_stream_size);
    info_ref.close_fn = Some(mpv_stream_close);
    info_ref.cancel_fn = Some(mpv_stream_cancel);
    0
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe extern "C" fn mpv_stream_read(cookie: *mut c_void, buf: *mut c_char, nbytes: usize) -> i64 {
    if cookie.is_null() || buf.is_null() {
        return -1;
    }
    let reader = &mut *(cookie as *mut ChunkedRangeReader);
    let slice = std::slice::from_raw_parts_mut(buf.cast::<u8>(), nbytes);
    match reader.read_bytes(slice) {
        Ok(n) => n as i64,
        Err(_) => -1,
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe extern "C" fn mpv_stream_seek(cookie: *mut c_void, offset: i64) -> i64 {
    if cookie.is_null() || offset < 0 {
        return MPV_ERROR_GENERIC;
    }
    let reader = &mut *(cookie as *mut ChunkedRangeReader);
    reader.seek_to(offset as u64) as i64
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe extern "C" fn mpv_stream_size(cookie: *mut c_void) -> i64 {
    if cookie.is_null() {
        return MPV_ERROR_UNSUPPORTED;
    }
    let reader = &*(cookie as *const ChunkedRangeReader);
    reader
        .total_size
        .and_then(|s| i64::try_from(s).ok())
        .unwrap_or(MPV_ERROR_UNSUPPORTED)
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe extern "C" fn mpv_stream_cancel(cookie: *mut c_void) {
    if !cookie.is_null() {
        let reader = &*(cookie as *const ChunkedRangeReader);
        reader.cancel();
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe extern "C" fn mpv_stream_close(cookie: *mut c_void) {
    if !cookie.is_null() {
        drop(Box::from_raw(cookie as *mut ChunkedRangeReader));
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn replace_file_atomically(tmp_path: &Path, target_path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        if target_path.exists() {
            let backup_name = format!(
                ".{}.bak.{}",
                target_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("media"),
                TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
            );
            let backup = target_path.with_file_name(backup_name);
            let _ = fs::remove_file(&backup);
            fs::rename(target_path, &backup)
                .map_err(|_| "Could not replace existing downloaded media file".to_string())?;
            if fs::rename(tmp_path, target_path).is_err() {
                let _ = fs::rename(&backup, target_path);
                let _ = fs::remove_file(tmp_path);
                return Err("Could not finalize downloaded media file".into());
            }
            let _ = fs::remove_file(&backup);
            Ok(())
        } else {
            fs::rename(tmp_path, target_path)
                .map_err(|_| "Could not finalize downloaded media file".to_string())
        }
    }
    #[cfg(not(windows))]
    {
        fs::rename(tmp_path, target_path)
            .map_err(|_| "Could not finalize downloaded media file".to_string())
    }
}

#[cfg(test)]
fn write_bounded_stream<R: Read>(
    reader: &mut R,
    target_path: &Path,
    max_bytes: u64,
) -> Result<DownloadedMedia, String> {
    write_bounded_stream_with_progress(reader, target_path, max_bytes, None, &mut |_, _| {})
}

fn write_bounded_stream_with_progress<R: Read, F: FnMut(u64, Option<u64>)>(
    reader: &mut R,
    target_path: &Path,
    max_bytes: u64,
    expected_total: Option<u64>,
    on_progress: &mut F,
) -> Result<DownloadedMedia, String> {
    if max_bytes == 0 || max_bytes > MAX_DOWNLOAD_BYTES_HARD_CAP {
        return Err("Invalid download size limit".into());
    }
    if expected_total.is_some_and(|total| total > max_bytes) {
        return Err("Media file exceeds download size limit".into());
    }
    let parent = target_path
        .parent()
        .ok_or("Download target path has no parent directory")?;
    fs::create_dir_all(parent).map_err(|_| "Could not create download directory")?;

    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let file_name = target_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Invalid download target file name")?;
    let tmp_path = parent.join(format!(".{file_name}.part.{pid}.{seq}"));

    let write_result = (|| -> Result<DownloadedMedia, String> {
        let mut file = File::create(&tmp_path)
            .map_err(|_| "Could not create temporary download file".to_string())?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 64 * 1024];
        let mut total: u64 = 0;
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Failed reading media stream: {e}"))?;
            if n == 0 {
                break;
            }
            total = total
                .checked_add(n as u64)
                .ok_or("Download size overflow")?;
            if total > max_bytes {
                return Err("Media file exceeds download size limit".into());
            }
            file.write_all(&buf[..n])
                .map_err(|_| "Failed writing downloaded media".to_string())?;
            hasher.update(&buf[..n]);
            on_progress(total, expected_total);
        }
        if total == 0 {
            return Err("Downloaded media stream was empty".into());
        }
        file.flush()
            .map_err(|_| "Failed flushing downloaded media".to_string())?;
        file.sync_all()
            .map_err(|_| "Failed syncing downloaded media".to_string())?;
        drop(file);
        replace_file_atomically(&tmp_path, target_path)?;
        on_progress(total, Some(total));
        let digest = hasher.finalize();
        Ok(DownloadedMedia {
            bytes: total,
            sha256: sha256_hex(&digest),
        })
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_result
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
pub struct Player {
    handle: NonNull<c_void>,
    option: OptionString,
    command: Command,
    get: GetProperty,
    destroy: Destroy,
    error_string: ErrorString,
    audio_output: String,
    stream_slot: Option<NonNull<Mutex<Option<ActiveStream>>>>,
    stream_error: Arc<Mutex<Option<String>>>,
    stream_seq: AtomicU64,
    // Function pointers and the handle are destroyed before the library unloads.
    _library: Library,
}

// libmpv's client API is thread-safe. The desktop also serializes every access
// through a Mutex. This wrapper exposes neither callbacks nor the render API.
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe impl Send for Player {}
// All libmpv calls are synchronized inside libmpv, stream_slot is guarded by a
// Mutex, stream_error by Arc<Mutex<_>>, and stream_seq is atomic.
#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
unsafe impl Sync for Player {}

pub fn local_media(path: &Path) -> Result<PathBuf, String> {
    let resolved = path
        .canonicalize()
        .map_err(|_| "Local sample file is unavailable")?;
    if !resolved.is_file() {
        return Err("Sample must be a regular local file".into());
    }
    let extension = resolved
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !["wav", "flac", "mp3", "ogg", "m4a", "opus", "webm"].contains(&extension.as_str()) {
        return Err("Unsupported local sample format".into());
    }
    Ok(resolved)
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
fn push_unique_absolute(paths: &mut Vec<PathBuf>, candidate: PathBuf) {
    if candidate.is_absolute() && !paths.contains(&candidate) {
        paths.push(candidate);
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
pub fn library_paths() -> Vec<PathBuf> {
    if let Some(path) = std::env::var_os("KYUUTUBE_MPV_LIBRARY") {
        let path = PathBuf::from(path);
        // Explicit override only; never search the current working directory.
        return if path.is_absolute() {
            vec![path]
        } else {
            vec![]
        };
    }
    let mut paths = vec![];
    if let Ok(executable) = std::env::current_exe() {
        if let Some(parent) = executable.parent() {
            #[cfg(target_os = "windows")]
            let names = ["libmpv-2.dll", "mpv-2.dll"];
            #[cfg(target_os = "macos")]
            let names = ["libmpv.2.dylib"];
            #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
            let names = ["libmpv.so.2"];
            for name in names {
                push_unique_absolute(&mut paths, parent.join(name));
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            if local_app_data.is_absolute() {
                push_unique_absolute(&mut paths, local_app_data.join("kYuutube").join("libmpv-2.dll"));
                push_unique_absolute(&mut paths, local_app_data.join("kYuutube").join("mpv-2.dll"));
                push_unique_absolute(
                    &mut paths,
                    local_app_data.join("Programs").join("mpv").join("libmpv-2.dll"),
                );
            }
        }
        if let Some(program_files) = std::env::var_os("ProgramFiles").map(PathBuf::from) {
            if program_files.is_absolute() {
                push_unique_absolute(&mut paths, program_files.join("kYuutube").join("libmpv-2.dll"));
                push_unique_absolute(&mut paths, program_files.join("mpv").join("libmpv-2.dll"));
                push_unique_absolute(&mut paths, program_files.join("mpv").join("mpv-2.dll"));
            }
        }
        if let Some(program_files_x86) = std::env::var_os("ProgramFiles(x86)").map(PathBuf::from) {
            if program_files_x86.is_absolute() {
                push_unique_absolute(
                    &mut paths,
                    program_files_x86.join("mpv").join("libmpv-2.dll"),
                );
            }
        }
        if let Some(user_profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
            if user_profile.is_absolute() {
                push_unique_absolute(
                    &mut paths,
                    user_profile
                        .join("scoop")
                        .join("apps")
                        .join("mpv")
                        .join("current")
                        .join("libmpv-2.dll"),
                );
            }
        }
    }
    #[cfg(target_os = "linux")]
    for path in [
        "/usr/lib/x86_64-linux-gnu/libmpv.so.2",
        "/usr/lib/aarch64-linux-gnu/libmpv.so.2",
        "/usr/lib/libmpv.so.2",
        "/usr/local/lib/libmpv.so.2",
    ] {
        push_unique_absolute(&mut paths, PathBuf::from(path));
    }
    #[cfg(target_os = "macos")]
    for path in [
        "/opt/homebrew/lib/libmpv.2.dylib",
        "/usr/local/lib/libmpv.2.dylib",
        "/Applications/mpv.app/Contents/MacOS/lib/libmpv.2.dylib",
    ] {
        push_unique_absolute(&mut paths, PathBuf::from(path));
    }
    paths
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
pub fn mpv_runtime_status() -> MpvRuntimeStatus {
    let candidates = library_paths();
    let searched_paths: Vec<String> = candidates
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    let resolved = candidates
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file());
    match resolved {
        Some(path) => {
            let resolved_str = path.to_string_lossy().into_owned();
            MpvRuntimeStatus {
                available: true,
                resolved_path: Some(resolved_str),
                searched_paths,
                message: "Native libmpv audio runtime is available.".into(),
            }
        }
        None => {
            #[cfg(target_os = "windows")]
            let hint = "libmpv-2.dll was not found. Place libmpv-2.dll next to the application or in %LOCALAPPDATA%\\kYuutube\\libmpv-2.dll (or set KYUUTUBE_MPV_LIBRARY to an absolute path).";
            #[cfg(target_os = "macos")]
            let hint = "libmpv.2.dylib was not found. Install mpv (e.g., Homebrew) or set KYUUTUBE_MPV_LIBRARY to an absolute path.";
            #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
            let hint = "libmpv.so.2 was not found. Install libmpv2 or set KYUUTUBE_MPV_LIBRARY to an absolute path.";
            MpvRuntimeStatus {
                available: false,
                resolved_path: None,
                searched_paths,
                message: hint.into(),
            }
        }
    }
}

#[cfg(not(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios")))))]
pub fn mpv_runtime_status() -> MpvRuntimeStatus {
    MpvRuntimeStatus {
        available: false,
        resolved_path: None,
        searched_paths: Vec::new(),
        message: "libmpv backend is disabled; native mobile playback proxy is used.".into(),
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
impl Player {
    pub fn new(null_output: bool) -> Result<Self, String> {
        let library = library_paths()
            .into_iter()
            .filter(|p| p.is_absolute() && p.is_file())
            .find_map(|p| {
                // Load only a bundled/system path or an explicit absolute override.
                unsafe { Library::new(p).ok() }
            })
            .ok_or("libmpv is unavailable; install the platform runtime for this spike")?;
        unsafe {
            let create = *library
                .get::<Create>(b"mpv_create\0")
                .map_err(|_| "Missing mpv_create")?;
            let initialize = *library
                .get::<Initialize>(b"mpv_initialize\0")
                .map_err(|_| "Missing mpv_initialize")?;
            let option = *library
                .get::<OptionString>(b"mpv_set_option_string\0")
                .map_err(|_| "Missing mpv_set_option_string")?;
            let command = *library
                .get::<Command>(b"mpv_command\0")
                .map_err(|_| "Missing mpv_command")?;
            let get = *library
                .get::<GetProperty>(b"mpv_get_property\0")
                .map_err(|_| "Missing mpv_get_property")?;
            let destroy = *library
                .get::<Destroy>(b"mpv_terminate_destroy\0")
                .map_err(|_| "Missing mpv_terminate_destroy")?;
            let error_string = *library
                .get::<ErrorString>(b"mpv_error_string\0")
                .map_err(|_| "Missing mpv_error_string")?;
            let stream_cb_add_ro = library
                .get::<StreamCbAddRo>(b"mpv_stream_cb_add_ro\0")
                .ok()
                .map(|sym| *sym);
            let handle = NonNull::new(create()).ok_or("mpv_create failed")?;
            let mut player = Self {
                handle,
                option,
                command,
                get,
                destroy,
                error_string,
                audio_output: if null_output {
                    "null (decoder only)"
                } else {
                    "system default"
                }
                .into(),
                stream_slot: None,
                stream_error: Arc::new(Mutex::new(None)),
                stream_seq: AtomicU64::new(0),
                _library: library,
            };
            for (key, value) in [
                ("config", "no"),
                ("terminal", "no"),
                ("video", "no"),
                ("audio-display", "no"),
                ("ytdl", "no"),
                ("load-scripts", "no"),
                ("tls-verify", "yes"),
                ("cache-secs", "45"),
                ("demuxer-max-bytes", "12MiB"),
                ("demuxer-max-back-bytes", "2MiB"),
                ("keep-open", "yes"),
                ("idle", "yes"),
                ("audio-pitch-correction", "yes"),
                ("gapless-audio", "yes"),
            ] {
                player.set_option(key, value)?;
            }
            if null_output {
                player.set_option("ao", "null")?;
            }
            player.check(initialize(handle.as_ptr()))?;
            if let Some(add_ro) = stream_cb_add_ro {
                let slot_ptr = Box::into_raw(Box::new(Mutex::new(None::<ActiveStream>)));
                let proto = CString::new("kyuustream").map_err(|_| "Invalid stream protocol")?;
                let status = add_ro(
                    handle.as_ptr(),
                    proto.as_ptr(),
                    slot_ptr.cast::<c_void>(),
                    mpv_stream_open,
                );
                if status >= 0 {
                    player.stream_slot = NonNull::new(slot_ptr);
                } else {
                    drop(Box::from_raw(slot_ptr));
                }
            }
            Ok(player)
        }
    }

    fn check(&self, status: c_int) -> Result<(), String> {
        if status >= 0 {
            return Ok(());
        }
        let message = unsafe { CStr::from_ptr((self.error_string)(status)) }.to_string_lossy();
        Err(format!("libmpv: {message}"))
    }

    fn set_option(&self, key: &str, value: &str) -> Result<(), String> {
        let key = CString::new(key).map_err(|_| "Invalid option")?;
        let value = CString::new(value).map_err(|_| "Invalid option value")?;
        self.check(unsafe { (self.option)(self.handle.as_ptr(), key.as_ptr(), value.as_ptr()) })
    }

    pub fn command(&self, arguments: &[&str]) -> Result<(), String> {
        let strings: Vec<CString> = arguments
            .iter()
            .map(|s| CString::new(*s))
            .collect::<Result<_, _>>()
            .map_err(|_| "Invalid command")?;
        let mut pointers: Vec<*const c_char> = strings.iter().map(|s| s.as_ptr()).collect();
        pointers.push(std::ptr::null());
        self.check(unsafe { (self.command)(self.handle.as_ptr(), pointers.as_ptr()) })
    }

    fn clear_stream_error(&self) {
        if let Ok(mut guard) = self.stream_error.lock() {
            *guard = None;
        }
    }

    pub fn load(&self, path: &Path) -> Result<(), String> {
        self.clear_stream_error();
        let path = local_media(path)?;
        self.command(&[
            "loadfile",
            path.to_str().ok_or("Sample path is not valid UTF-8")?,
            "replace",
        ])?;
        self.command(&["set", "pause", "no"])
    }

    pub fn load_stream(&self, media: &RemoteMedia) -> Result<(), String> {
        self.load_stream_with_refresh(media, None)
    }

    pub fn load_stream_with_refresh(
        &self,
        media: &RemoteMedia,
        refresh: Option<StreamRefreshFn>,
    ) -> Result<(), String> {
        self.load_stream_with_options(media, refresh, None)
    }

    pub fn load_stream_with_options(
        &self,
        media: &RemoteMedia,
        refresh: Option<StreamRefreshFn>,
        cache_target: Option<StreamCacheTarget>,
    ) -> Result<(), String> {
        if !media.usable() {
            return Err("Media address expired; choose the track again".into());
        }
        self.clear_stream_error();
        if let Some(ua) = &media.user_agent {
            let _ = self.set_option("user-agent", ua);
        } else {
            let _ = self.set_option("user-agent", "libmpv");
        }
        if let Some(slot_ptr) = self.stream_slot {
            let slot = unsafe { slot_ptr.as_ref() };
            {
                let mut guard = slot
                    .lock()
                    .map_err(|_| "Stream state unavailable".to_string())?;
                *guard = Some(ActiveStream {
                    source: media.source.clone(),
                    user_agent: media.user_agent.clone(),
                    content_length: media.content_length,
                    mime_type: media.mime_type.clone(),
                    expires_at: media.expires_at,
                    refresh,
                    error_sink: Some(self.stream_error.clone()),
                    cache_target,
                });
            }
            let seq = self.stream_seq.fetch_add(1, Ordering::Relaxed);
            let uri = format!("kyuustream://track-{seq}");
            self.command(&["loadfile", &uri, "replace"])?;
        } else {
            self.command(&["loadfile", &media.source, "replace"])?;
        }
        self.command(&["set", "pause", "no"])
    }

    pub fn stop(&self) -> Result<(), String> {
        self.clear_stream_error();
        self.command(&["stop"])
    }

    pub fn pause(&self, paused: bool) -> Result<(), String> {
        self.command(&["set", "pause", if paused { "yes" } else { "no" }])
    }

    pub fn set_mute(&self, muted: bool) -> Result<(), String> {
        self.command(&["set", "mute", if muted { "yes" } else { "no" }])
    }

    pub fn set_gapless(&self, enabled: bool) -> Result<(), String> {
        self.command(&["set", "gapless-audio", if enabled { "yes" } else { "no" }])
    }

    pub fn set_speed(&self, tempo: f64) -> Result<(), String> {
        if !tempo.is_finite() || !(TEMPO_MIN..=TEMPO_MAX).contains(&tempo) {
            return Err("Tempo must be finite and between 0.5 and 2.0".into());
        }
        self.command(&["set", "audio-pitch-correction", "yes"])?;
        self.command(&["set", "speed", &format!("{tempo:.4}")])
    }

    pub fn apply_fx(&self, fx: &AudioFxConfig) -> Result<(), String> {
        let fx = fx.sanitized();
        let af = build_mpv_af_chain(&fx);
        self.command(&["set", "af", &af])?;
        self.set_speed(fx.tempo)?;
        self.set_gapless(fx.gapless)?;
        Ok(())
    }

    pub fn seek(&self, seconds: f64) -> Result<(), String> {
        if !seconds.is_finite() || seconds < 0.0 {
            return Err("Seek position must be finite and nonnegative".into());
        }
        self.command(&["seek", &seconds.to_string(), "absolute"])
    }

    pub fn volume(&self, value: f64) -> Result<(), String> {
        if !value.is_finite() || !(0.0..=100.0).contains(&value) {
            return Err("Volume must be between 0 and 100".into());
        }
        self.command(&["set", "volume", &value.to_string()])
    }

    fn number(&self, name: &str) -> Option<f64> {
        let name = CString::new(name).ok()?;
        let mut value = 0.0_f64;
        let status = unsafe {
            (self.get)(
                self.handle.as_ptr(),
                name.as_ptr(),
                5,
                (&mut value as *mut f64).cast(),
            )
        };
        (status >= 0 && value.is_finite()).then_some(value)
    }

    fn flag(&self, name: &CStr) -> bool {
        let mut value = 0_i32;
        let status = unsafe {
            (self.get)(
                self.handle.as_ptr(),
                name.as_ptr(),
                3,
                (&mut value as *mut i32).cast(),
            )
        };
        status >= 0 && value != 0
    }

    pub fn snapshot(&self) -> Snapshot {
        let stream_error = self.stream_error.lock().ok().and_then(|g| g.clone());
        Snapshot {
            position_seconds: self.number("time-pos"),
            duration_seconds: self.number("duration"),
            paused: self.flag(c"pause"),
            audio_output: self.audio_output.clone(),
            eof_reached: self.flag(c"eof-reached"),
            muted: self.flag(c"mute"),
            volume: self.number("volume"),
            stream_error,
        }
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
impl AudioEngine for Player {
    fn load_file(&self, path: &Path) -> Result<(), String> {
        self.load(path)
    }

    fn load_stream_with_options(
        &self,
        media: &RemoteMedia,
        refresh: Option<StreamRefreshFn>,
        cache_target: Option<StreamCacheTarget>,
    ) -> Result<(), String> {
        Player::load_stream_with_options(self, media, refresh, cache_target)
    }

    fn stop(&self) -> Result<(), String> {
        Player::stop(self)
    }

    fn pause(&self, paused: bool) -> Result<(), String> {
        Player::pause(self, paused)
    }

    fn set_mute(&self, muted: bool) -> Result<(), String> {
        Player::set_mute(self, muted)
    }

    fn set_gapless(&self, enabled: bool) -> Result<(), String> {
        Player::set_gapless(self, enabled)
    }

    fn set_speed(&self, tempo: f64) -> Result<(), String> {
        Player::set_speed(self, tempo)
    }

    fn apply_fx(&self, fx: &AudioFxConfig) -> Result<(), String> {
        Player::apply_fx(self, fx)
    }

    fn seek(&self, seconds: f64) -> Result<(), String> {
        Player::seek(self, seconds)
    }

    fn volume(&self, value: f64) -> Result<(), String> {
        Player::volume(self, value)
    }

    fn snapshot(&self) -> Snapshot {
        Player::snapshot(self)
    }
}

#[cfg(all(feature = "mpv-backend", not(any(target_os = "android", target_os = "ios"))))]
impl Drop for Player {
    fn drop(&mut self) {
        unsafe {
            (self.destroy)(self.handle.as_ptr());
            if let Some(slot_ptr) = self.stream_slot.take() {
                drop(Box::from_raw(slot_ptr.as_ptr()));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn temp_test_dir(name: &str) -> PathBuf {
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "kyuutube-audio-spike-test-{}-{}-{seq}",
            name,
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn audio_fx_defaults_and_presets_are_valid() {
        let fx = AudioFxConfig::default();
        assert!(fx.validate().is_ok());
        assert_eq!(fx.eq_preset, "flat");
        assert_eq!(fx.quality, "high");
        assert!(fx.gapless);
        assert_eq!(build_mpv_af_chain(&fx), "");

        for preset in ["flat", "bass_boost", "vocal", "treble", "acoustic", "electronic"] {
            let bands = AudioFxConfig::preset_bands(preset).expect("known preset");
            let candidate = AudioFxConfig {
                eq_enabled: true,
                eq_preset: preset.into(),
                eq_bands: bands,
                ..AudioFxConfig::default()
            };
            assert!(candidate.validate().is_ok());
        }
        assert!(AudioFxConfig::preset_bands("unknown").is_none());
    }

    #[test]
    fn audio_fx_validation_rejects_out_of_range_and_sanitized_clamps() {
        let bad = AudioFxConfig {
            eq_enabled: true,
            eq_preset: "evil;rm -rf /".into(),
            eq_bands: [
                25.0,
                -25.0,
                f32::NAN,
                f32::INFINITY,
                f32::NEG_INFINITY,
                3.5,
                0.0,
                -4.25,
                12.0,
                -12.0,
            ],
            tempo: 9.0,
            pitch: 0.1,
            normalize: true,
            skip_silence: true,
            gapless: false,
            quality: "ultra;bad".into(),
        };
        assert!(bad.validate().is_err());

        let clean = bad.sanitized();
        assert!(clean.validate().is_ok());
        assert_eq!(clean.eq_preset, "custom");
        assert_eq!(clean.quality, "high");
        assert_eq!(clean.eq_bands[0], 12.0);
        assert_eq!(clean.eq_bands[1], -12.0);
        assert_eq!(clean.eq_bands[2], 0.0);
        assert_eq!(clean.eq_bands[3], 0.0);
        assert_eq!(clean.eq_bands[4], 0.0);
        assert_eq!(clean.eq_bands[5], 3.5);
        assert_eq!(clean.tempo, 2.0);
        assert_eq!(clean.pitch, 0.5);

        let chain = build_mpv_af_chain(&bad);
        assert!(chain.starts_with("lavfi=["));
        assert!(chain.ends_with(']'));
        assert!(!chain.contains(';'));
        assert!(!chain.contains('\''));
        assert!(!chain.contains('"'));
        assert!(!chain.contains("evil"));
        assert!(!chain.contains("ultra"));
    }

    #[test]
    fn build_mpv_af_chain_emits_expected_filters() {
        let mut fx = AudioFxConfig {
            eq_enabled: true,
            eq_preset: "custom".into(),
            eq_bands: [0.0; 10],
            tempo: 1.25,
            pitch: 1.25,
            normalize: true,
            skip_silence: true,
            gapless: true,
            quality: "normal".into(),
        };
        fx.eq_bands[0] = 6.0; // 31 Hz
        fx.eq_bands[5] = -3.5; // 1000 Hz

        let chain = build_mpv_af_chain(&fx);
        assert!(chain.contains("equalizer=f=31:width_type=q:w=1.41:g=6.00"));
        assert!(chain.contains("equalizer=f=1000:width_type=q:w=1.41:g=-3.50"));
        assert!(!chain.contains("equalizer=f=62:"));
        assert!(chain.contains("dynaudnorm=f=150:g=15:p=0.95:m=10.0"));
        assert!(chain.contains("silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-45dB"));
        assert!(chain.contains("aresample=48000,asetrate=60000,aresample=48000,atempo=0.8000"));
    }

    #[test]
    fn mpv_runtime_status_only_searches_absolute_paths() {
        let status = mpv_runtime_status();
        assert_eq!(status.available, status.resolved_path.is_some());
        assert!(!status.message.is_empty());
        for p in &status.searched_paths {
            assert!(
                Path::new(p).is_absolute(),
                "Search path must be absolute (never CWD): {p}"
            );
        }
        let serialized = serde_json::to_string(&status).expect("serialize runtime status");
        assert!(serialized.contains("\"available\""));
        assert!(serialized.contains("\"searched_paths\""));
    }

    #[test]
    fn bounded_stream_download_writes_verifies_sha256_and_enforces_cap() {
        let dir = temp_test_dir("download");
        let target = dir.join("track_abc.m4a");
        let payload = b"hello kyuutube offline audio bytes";
        let mut cursor = Cursor::new(payload.as_slice());

        let result = write_bounded_stream(&mut cursor, &target, 1024).expect("download succeeds");
        assert_eq!(result.bytes, payload.len() as u64);
        assert_eq!(result.sha256.len(), 64);
        let expected_sha = sha256_hex(&Sha256::digest(payload));
        assert_eq!(result.sha256, expected_sha);
        assert_eq!(fs::read(&target).unwrap(), payload);

        // Overwrite existing target cleanly
        let payload2 = b"updated bytes";
        let mut cursor2 = Cursor::new(payload2.as_slice());
        let result2 = write_bounded_stream(&mut cursor2, &target, 1024).expect("overwrite succeeds");
        assert_eq!(result2.bytes, payload2.len() as u64);
        assert_eq!(fs::read(&target).unwrap(), payload2);

        // Reject oversized stream and ensure no target/part files are left behind
        let oversized_target = dir.join("oversized.m4a");
        let big = vec![0xAB_u8; 4096];
        let mut big_cursor = Cursor::new(big);
        let err = write_bounded_stream(&mut big_cursor, &oversized_target, 1024)
            .expect_err("must reject over-cap download");
        assert!(err.contains("size limit"));
        assert!(!oversized_target.exists());
        let stray_parts: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".part."))
            .collect();
        assert!(stray_parts.is_empty());

        // Reject empty stream
        let empty_target = dir.join("empty.m4a");
        let mut empty_cursor = Cursor::new(&[][..]);
        assert!(write_bounded_stream(&mut empty_cursor, &empty_target, 1024).is_err());
        assert!(!empty_target.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remote_media_download_rejects_invalid_limits_without_leaking_url() {
        let dir = temp_test_dir("remote-limits");
        let target = dir.join("track.m4a");
        let expiry = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 3600;
        let secret_sig = "SECRET_SIGNATURE_TOKEN_12345";
        let media = RemoteMedia::google_audio(format!(
            "https://r1.googlevideo.com/videoplayback?expire={expiry}&sig={secret_sig}"
        ))
        .unwrap();

        let err_zero = media.download_to_file(&target, 0).unwrap_err();
        assert!(!err_zero.contains(secret_sig));

        let err_huge = media
            .download_to_file(&target, MAX_DOWNLOAD_BYTES_HARD_CAP + 1)
            .unwrap_err();
        assert!(!err_huge.contains(secret_sig));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remote_media_sanitizes_user_agent_and_parses_content_length() {
        let expiry = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 3600;
        let media = RemoteMedia::google_audio(format!(
            "https://r1.googlevideo.com/videoplayback?expire={expiry}&clen=4096"
        ))
        .unwrap()
        .with_user_agent(Some("com.google.ios.youtube/20.10.4".into()));
        assert_eq!(media.user_agent(), Some("com.google.ios.youtube/20.10.4"));
        assert_eq!(media.content_length(), Some(4096));

        let injected = media.with_user_agent(Some("bad\r\nX-Injected: 1".into()));
        assert_eq!(injected.user_agent(), None);

        let oversized = injected.with_user_agent(Some("a".repeat(MAX_USER_AGENT_LEN + 1)));
        assert_eq!(oversized.user_agent(), None);

        let with_len = oversized.with_content_length(Some(9999));
        assert_eq!(with_len.content_length(), Some(9999));
    }

    #[test]
    fn chunked_range_reader_streams_seeks_and_sends_user_agent() {
        use std::net::TcpListener;
        use std::sync::Arc;

        let payload: Arc<Vec<u8>> = Arc::new((0..2048).map(|i| (i % 251) as u8).collect());
        let expected_ua = "TestAgent/1.0";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();

        let server = std::thread::spawn(move || {
            for _ in 0..4 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                assert!(
                    req_str
                        .lines()
                        .any(|l| l.eq_ignore_ascii_case(&format!("user-agent: {expected_ua}"))),
                    "Expected User-Agent header in request: {req_str}"
                );
                let range_line = req_str
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("range: bytes="))
                    .expect("Range header");
                let spec = range_line.split_once("bytes=").unwrap().1.trim();
                let (s_str, e_str) = spec.split_once('-').unwrap();
                let start: usize = s_str.parse().unwrap();
                let req_end: usize = e_str.parse().unwrap();
                let total = server_payload.len();
                let end = req_end.min(total - 1);
                let slice = &server_payload[start..=end];
                let header = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    slice.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(slice);
            }
        });

        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut reader = ChunkedRangeReader::new(
            client,
            zeroize::Zeroizing::new(format!("http://{addr}/videoplayback")),
            Some(expected_ua.into()),
            None,
            SystemTime::now() + Duration::from_secs(3600),
        );

        let mut first = vec![0u8; 512];
        let n1 = reader.read_bytes(&mut first).unwrap();
        assert_eq!(n1, 512);
        assert_eq!(first, payload[..512]);
        assert_eq!(reader.total_size, Some(2048));

        // Seek into second half and read to verify exact byte alignment
        assert_eq!(reader.seek_to(1500), 1500);
        let mut tail = vec![0u8; 548];
        let n2 = reader.read_bytes(&mut tail).unwrap();
        assert_eq!(n2, 548);
        assert_eq!(tail, payload[1500..2048]);

        // At EOF read returns 0
        let mut eof_buf = [0u8; 16];
        assert_eq!(reader.read_bytes(&mut eof_buf).unwrap(), 0);
        drop(reader);
        drop(server);
    }

    #[test]
    fn download_to_file_with_progress_reports_bytes_enforces_cap_and_falls_back() {
        use std::net::TcpListener;
        use std::sync::Arc;

        // 1. Direct progress callback & cap enforcement on stream writer
        let dir = temp_test_dir("progress-writer");
        let target = dir.join("song.webm");
        let payload: Vec<u8> = (0..(150 * 1024)).map(|i| (i % 251) as u8).collect();
        let mut cursor = Cursor::new(payload.as_slice());
        let mut events = Vec::new();
        let result = write_bounded_stream_with_progress(
            &mut cursor,
            &target,
            256 * 1024,
            Some(payload.len() as u64),
            &mut |done, total| events.push((done, total)),
        )
        .expect("progress stream write succeeds");
        assert_eq!(result.bytes, payload.len() as u64);
        assert_eq!(result.sha256, sha256_hex(&Sha256::digest(&payload)));
        assert!(events.len() >= 3);
        assert_eq!(
            events.last().copied(),
            Some((payload.len() as u64, Some(payload.len() as u64)))
        );
        for w in events.windows(2) {
            assert!(w[1].0 >= w[0].0);
        }

        // Over-cap via expected_total fails immediately without creating target
        let over_target = dir.join("over.webm");
        let mut over_cursor = Cursor::new(payload.as_slice());
        let mut over_events = Vec::new();
        let err = write_bounded_stream_with_progress(
            &mut over_cursor,
            &over_target,
            1024,
            Some(payload.len() as u64),
            &mut |done, total| over_events.push((done, total)),
        )
        .expect_err("must reject expected_total > max_bytes");
        assert!(err.contains("size limit"));
        assert!(!over_target.exists());
        assert!(over_events.is_empty());

        // 2. Non-403 Range failure falls back to plain GET and reports progress
        let body: Arc<Vec<u8>> = Arc::new((0..4096).map(|i| (i % 239) as u8).collect());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_body = body.clone();
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                let has_range = req_str
                    .lines()
                    .any(|l| l.to_ascii_lowercase().starts_with("range:"));
                if has_range {
                    let resp = "HTTP/1.1 501 Not Implemented\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                } else {
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        server_body.len()
                    );
                    let _ = stream.write_all(header.as_bytes());
                    let _ = stream.write_all(&server_body);
                }
            }
        });

        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let fallback_target = dir.join("fallback.m4a");
        let mut fallback_events = Vec::new();
        let fallback_res = download_url_with_progress(
            &client,
            zeroize::Zeroizing::new(format!("http://{addr}/videoplayback?sig=SECRET")),
            Some("TestAgent/1.0".into()),
            None,
            SystemTime::now() + Duration::from_secs(3600),
            &fallback_target,
            64 * 1024,
            |done, total| fallback_events.push((done, total)),
        )
        .expect("fallback plain GET succeeds");
        assert_eq!(fallback_res.bytes, body.len() as u64);
        assert_eq!(fallback_res.sha256, sha256_hex(&Sha256::digest(&*body)));
        assert_eq!(fs::read(&fallback_target).unwrap(), *body);
        assert_eq!(
            fallback_events.last().copied(),
            Some((body.len() as u64, Some(body.len() as u64)))
        );
        let _ = server.join();

        // 3. HTTP 403 on both Range header and &range= query param fails without URL leak
        let listener403 = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr403 = listener403.local_addr().unwrap();
        let server403 = std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut stream, _)) = listener403.accept() {
                    let mut req_buf = [0u8; 2048];
                    let _ = stream.read(&mut req_buf);
                    let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });
        let secret = "SECRET_403_TOKEN";
        let err403 = download_url_with_progress(
            &client,
            zeroize::Zeroizing::new(format!("http://{addr403}/videoplayback?sig={secret}")),
            None,
            None,
            SystemTime::now() + Duration::from_secs(3600),
            &dir.join("denied.m4a"),
            64 * 1024,
            |_, _| {},
        )
        .expect_err("403 must fail");
        assert!(err403.contains("HTTP 403"));
        assert!(!err403.contains(secret));
        let _ = server403.join();

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn chunked_range_reader_falls_back_to_range_query_param_on_403() {
        use std::net::TcpListener;
        use std::sync::Arc;

        let payload: Arc<Vec<u8>> = Arc::new((0..4096).map(|i| (i % 199) as u8).collect());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();

        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                if let Some(range_idx) = first_line.find("range=") {
                    let after = &first_line[range_idx + 6..];
                    let spec = after.split(['&', ' ']).next().unwrap_or("");
                    let (s_str, e_str) = spec.split_once('-').unwrap();
                    let start: usize = s_str.parse().unwrap();
                    let req_end: usize = e_str.parse().unwrap();
                    let end = req_end.min(server_payload.len() - 1);
                    let slice = &server_payload[start..=end];
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        slice.len()
                    );
                    let _ = stream.write_all(header.as_bytes());
                    let _ = stream.write_all(slice);
                } else {
                    let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });

        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut reader = ChunkedRangeReader::new(
            client,
            zeroize::Zeroizing::new(format!("http://{addr}/videoplayback?expire=9999999999&sig=A%2BB")),
            Some("TestAgent/1.0".into()),
            Some(payload.len() as u64),
            SystemTime::now() + Duration::from_secs(3600),
        );

        let mut got = Vec::new();
        reader.read_to_end(&mut got).unwrap();
        assert_eq!(got, *payload);
        assert!(reader.use_range_query);
        let _ = server.join();
    }

    #[test]
    fn chunked_range_reader_retries_transient_503_mid_stream() {
        use std::net::TcpListener;
        use std::sync::atomic::AtomicUsize;

        let payload: Arc<Vec<u8>> = Arc::new((0..3072).map(|i| (i % 251) as u8).collect());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();
        let chunk1_hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = chunk1_hits.clone();

        let server = std::thread::spawn(move || {
            for _ in 0..4 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                let range_line = req_str
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("range:"))
                    .unwrap_or("");
                let spec = range_line
                    .split_once("bytes=")
                    .map(|(_, v)| v.trim())
                    .unwrap_or("0-1023");
                let (s_str, e_str) = spec.split_once('-').unwrap();
                let start: usize = s_str.parse().unwrap();
                let req_end: usize = e_str.parse().unwrap();
                if start == 1024 && hits_clone.fetch_add(1, Ordering::SeqCst) == 0 {
                    let resp = "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                    continue;
                }
                let end = req_end.min(server_payload.len() - 1);
                let slice = &server_payload[start..=end];
                let header = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    server_payload.len(),
                    slice.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(slice);
            }
        });

        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let err_sink = Arc::new(Mutex::new(None));
        let mut reader = ChunkedRangeReader::with_chunk_bytes(
            client,
            zeroize::Zeroizing::new(format!("http://{addr}/videoplayback?expire=9999999999")),
            None,
            Some(payload.len() as u64),
            SystemTime::now() + Duration::from_secs(3600),
            1024,
        );
        reader.error_sink = Some(err_sink.clone());

        let mut got = Vec::new();
        reader.read_to_end(&mut got).unwrap();
        assert_eq!(got, *payload);
        assert_eq!(chunk1_hits.load(Ordering::SeqCst), 2);
        assert!(err_sink.lock().unwrap().is_none());
        let _ = server.join();
    }

    #[test]
    fn chunked_range_reader_refreshes_lease_once_on_mid_stream_403_and_records_permanent_error() {
        use std::net::TcpListener;
        use std::sync::atomic::AtomicUsize;

        let payload: Arc<Vec<u8>> = Arc::new((0..2048).map(|i| (i % 173) as u8).collect());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();

        let server = std::thread::spawn(move || {
            for _ in 0..4 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                if first_line.contains("/expired") && !first_line.contains("range=0-") {
                    let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                    continue;
                }
                let start = if req_str.contains("bytes=1024-") || first_line.contains("range=1024-") {
                    1024usize
                } else {
                    0usize
                };
                let end = (start + 1023).min(server_payload.len() - 1);
                let slice = &server_payload[start..=end];
                let header = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    server_payload.len(),
                    slice.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(slice);
            }
        });

        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let refresh_count = Arc::new(AtomicUsize::new(0));
        let rc_clone = refresh_count.clone();
        let refreshed_url = format!("http://{addr}/fresh?expire=9999999999");
        let err_sink = Arc::new(Mutex::new(None));
        let mut reader = ChunkedRangeReader::with_chunk_bytes(
            client.clone(),
            zeroize::Zeroizing::new(format!("http://{addr}/expired?expire=9999999999")),
            None,
            Some(payload.len() as u64),
            SystemTime::now() + Duration::from_secs(3600),
            1024,
        );
        reader.error_sink = Some(err_sink.clone());
        reader.refresh = Some(Arc::new(move || {
            rc_clone.fetch_add(1, Ordering::SeqCst);
            Ok(RemoteMedia {
                source: zeroize::Zeroizing::new(refreshed_url.clone()),
                expires_at: SystemTime::now() + Duration::from_secs(3600),
                user_agent: None,
                content_length: Some(2048),
                mime_type: None,
            })
        }));

        // Chunk 0 succeeds; chunk 1 hits 403 -> refresh() fires once -> switches to /fresh
        let first_len = reader.fetch_chunk(0).unwrap();
        assert_eq!(first_len, 1024);
        let second_len = reader.fetch_chunk(1024).unwrap();
        assert_eq!(second_len, 1024);
        assert_eq!(reader.buf, &payload[1024..2048]);
        assert_eq!(refresh_count.load(Ordering::SeqCst), 1);
        assert!(err_sink.lock().unwrap().is_none());
        let _ = server.join();

        // Permanent 403 without refresh records clear error into error_sink
        let listener403 = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr403 = listener403.local_addr().unwrap();
        let srv403 = std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut stream, _)) = listener403.accept() {
                    let mut req_buf = [0u8; 2048];
                    let _ = stream.read(&mut req_buf);
                    let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });
        let sink403 = Arc::new(Mutex::new(None));
        let mut reader403 = ChunkedRangeReader::with_chunk_bytes(
            client,
            zeroize::Zeroizing::new(format!("http://{addr403}/videoplayback?expire=9999999999")),
            None,
            Some(2048),
            SystemTime::now() + Duration::from_secs(3600),
            1024,
        );
        reader403.error_sink = Some(sink403.clone());
        let err = reader403.fetch_chunk(1024).unwrap_err();
        assert!(err.contains("HTTP 403"));
        let recorded = sink403.lock().unwrap().clone().expect("error recorded");
        assert!(recorded.contains("mid-track"));
        let _ = srv403.join();
    }

    #[test]
    fn build_mpv_af_chain_formats_exact_strings() {
        assert_eq!(build_mpv_af_chain(&AudioFxConfig::default()), "");

        let fx = AudioFxConfig {
            eq_enabled: true,
            eq_preset: "custom".into(),
            eq_bands: [-12.0, -0.05, 0.0, 0.04, 1.25, 6.25, 0.0, 0.0, 0.5, 12.0],
            tempo: 1.0,
            pitch: 0.95,
            normalize: true,
            skip_silence: true,
            gapless: true,
            quality: "high".into(),
        };
        assert_eq!(
            build_mpv_af_chain(&fx),
            "lavfi=[equalizer=f=31:width_type=q:w=1.41:g=-12.00,equalizer=f=62:width_type=q:w=1.41:g=-0.05,equalizer=f=500:width_type=q:w=1.41:g=1.25,equalizer=f=1000:width_type=q:w=1.41:g=6.25,equalizer=f=8000:width_type=q:w=1.41:g=0.50,equalizer=f=16000:width_type=q:w=1.41:g=12.00,dynaudnorm=f=150:g=15:p=0.95:m=10.0,silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-45dB,aresample=48000,asetrate=45600,aresample=48000,atempo=1.0526]"
        );

        let fx_up = AudioFxConfig {
            pitch: 1.25,
            ..AudioFxConfig::default()
        };
        assert_eq!(
            build_mpv_af_chain(&fx_up),
            "lavfi=[aresample=48000,asetrate=60000,aresample=48000,atempo=0.8000]"
        );
    }

    #[test]
    fn chunked_range_reader_rotates_up_to_4_leases_including_at_byte_zero() {
        use std::net::TcpListener;
        use std::sync::atomic::AtomicUsize;

        let payload: Arc<Vec<u8>> = Arc::new((0..2048).map(|i| (i % 211) as u8).collect());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();

        let server = std::thread::spawn(move || {
            for _ in 0..8 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                if !first_line.contains("/client3") {
                    let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                    continue;
                }
                let start = if req_str.contains("bytes=1024-") || first_line.contains("range=1024-") {
                    1024usize
                } else {
                    0usize
                };
                let end = (start + 1023).min(server_payload.len() - 1);
                let slice = &server_payload[start..=end];
                let header = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    server_payload.len(),
                    slice.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(slice);
            }
        });

        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let attempt = Arc::new(AtomicUsize::new(1));
        let attempt_clone = attempt.clone();
        let mut reader = ChunkedRangeReader::with_chunk_bytes(
            client,
            zeroize::Zeroizing::new(format!("http://{addr}/client0?expire=9999999999")),
            None,
            None,
            SystemTime::now() + Duration::from_secs(3600),
            1024,
        );
        reader.refresh = Some(Arc::new(move || {
            let idx = attempt_clone.fetch_add(1, Ordering::SeqCst);
            Ok(RemoteMedia {
                source: zeroize::Zeroizing::new(format!("http://{addr}/client{idx}?expire=9999999999")),
                expires_at: SystemTime::now() + Duration::from_secs(3600),
                user_agent: None,
                content_length: Some(2048),
                mime_type: None,
            })
        }));

        let mut got = Vec::new();
        reader.read_to_end(&mut got).unwrap();
        assert_eq!(got, *payload);
        assert_eq!(reader.refresh_count, 3);
        let _ = server.join();
    }

    #[test]
    fn tee_cache_writer_commits_on_clean_eof_and_aborts_on_gap_or_drop() {
        let dir = temp_test_dir("tee-cache");

        // 1. Sequential write with backward re-read commits cleanly on EOF
        let target_ok = dir.join("track_ok.webm");
        let completed_bytes = Arc::new(AtomicU64::new(0));
        let cb_bytes = completed_bytes.clone();
        let mut tee = TeeCacheWriter::new(StreamCacheTarget {
            target_path: target_ok.clone(),
            max_bytes: 16 * 1024,
            on_complete: Arc::new(move |n| {
                cb_bytes.store(n, Ordering::SeqCst);
            }),
        })
        .unwrap();
        tee.record_chunk(0, b"hello ");
        tee.record_chunk(0, b"hello "); // backward re-read ignored
        tee.record_chunk(4, b"o world!"); // overlapping chunk appends only "world!"
        tee.finish_if_complete(Some(12), false);
        assert!(tee.committed);
        assert_eq!(completed_bytes.load(Ordering::SeqCst), 12);
        assert_eq!(fs::read(&target_ok).unwrap(), b"hello world!");

        // 2. Forward gap aborts and removes temp file
        let target_gap = dir.join("track_gap.webm");
        let gap_cb = Arc::new(AtomicU64::new(0));
        let gap_cb_clone = gap_cb.clone();
        let mut tee_gap = TeeCacheWriter::new(StreamCacheTarget {
            target_path: target_gap.clone(),
            max_bytes: 16 * 1024,
            on_complete: Arc::new(move |n| {
                gap_cb_clone.store(n, Ordering::SeqCst);
            }),
        })
        .unwrap();
        tee_gap.record_chunk(0, b"abc");
        tee_gap.record_chunk(100, b"xyz");
        tee_gap.finish_if_complete(Some(103), true);
        assert!(tee_gap.aborted);
        assert!(!target_gap.exists());
        assert_eq!(gap_cb.load(Ordering::SeqCst), 0);

        // 3. Dropping before EOF cleans up temp .part file
        let target_drop = dir.join("track_drop.webm");
        {
            let mut tee_drop = TeeCacheWriter::new(StreamCacheTarget {
                target_path: target_drop.clone(),
                max_bytes: 16 * 1024,
                on_complete: Arc::new(|_| {}),
            })
            .unwrap();
            tee_drop.record_chunk(0, b"partial");
        }
        assert!(!target_drop.exists());
        let stray_parts: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".part."))
            .collect();
        assert!(stray_parts.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
