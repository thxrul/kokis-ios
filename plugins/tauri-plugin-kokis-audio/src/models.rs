use kyuutube_audio_spike::{AudioFxConfig, Snapshot};
use serde::{Deserialize, Serialize};
use std::net::Ipv4Addr;

pub const VALID_REMOTE_ACTIONS: [&str; 7] = [
    "play", "pause", "toggle", "next", "previous", "seek", "stop",
];

const MAX_LOOPBACK_URL_LEN: usize = 2048;
const LOOPBACK_PREFIX: &str = "http://127.0.0.1:";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingMetadata {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub artwork_url: Option<String>,
    #[serde(default)]
    pub duration_seconds: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadUrlRequest {
    pub url: String,
    #[serde(default)]
    pub metadata: Option<NowPlayingMetadata>,
    #[serde(default)]
    pub start_paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadFileRequest {
    pub path: String,
    #[serde(default)]
    pub metadata: Option<NowPlayingMetadata>,
    #[serde(default)]
    pub start_paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetadataRequest {
    pub metadata: NowPlayingMetadata,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PauseRequest {
    pub paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SeekRequest {
    pub seconds: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRequest {
    pub volume: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MuteRequest {
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApplyFxRequest {
    pub eq_enabled: bool,
    pub eq_preset: String,
    pub eq_bands: [f32; 10],
    pub tempo: f64,
    pub pitch: f64,
    pub normalize: bool,
    pub skip_silence: bool,
    pub gapless: bool,
}

impl From<&AudioFxConfig> for ApplyFxRequest {
    fn from(fx: &AudioFxConfig) -> Self {
        let clean = fx.sanitized();
        Self {
            eq_enabled: clean.eq_enabled,
            eq_preset: clean.eq_preset,
            eq_bands: clean.eq_bands,
            tempo: clean.tempo,
            pitch: clean.pitch,
            normalize: clean.normalize,
            skip_silence: clean.skip_silence,
            gapless: clean.gapless,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NativeSnapshotResponse {
    #[serde(default)]
    pub position_seconds: Option<f64>,
    #[serde(default)]
    pub duration_seconds: Option<f64>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub audio_output: String,
    #[serde(default)]
    pub eof_reached: bool,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub volume: Option<f64>,
    #[serde(default)]
    pub stream_error: Option<String>,
}

impl NativeSnapshotResponse {
    pub fn into_snapshot(self, proxy_error: Option<String>) -> Snapshot {
        Snapshot {
            position_seconds: self
                .position_seconds
                .filter(|value| value.is_finite() && *value >= 0.0),
            duration_seconds: self
                .duration_seconds
                .filter(|value| value.is_finite() && *value >= 0.0),
            paused: self.paused,
            audio_output: self.audio_output,
            eof_reached: self.eof_reached,
            muted: self.muted,
            volume: self
                .volume
                .filter(|value| value.is_finite())
                .map(|value| value.clamp(0.0, 100.0)),
            stream_error: proxy_error.or(self.stream_error),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteActionEvent {
    pub action: String,
    #[serde(default)]
    pub position_seconds: Option<f64>,
}

impl RemoteActionEvent {
    pub fn is_valid(&self) -> bool {
        if !VALID_REMOTE_ACTIONS.contains(&self.action.as_str()) {
            return false;
        }
        if let Some(pos) = self.position_seconds {
            if !pos.is_finite() || pos < 0.0 {
                return false;
            }
        }
        true
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EmptyRequest {}

fn default_ack_ok() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AckResponse {
    #[serde(default = "default_ack_ok")]
    pub ok: bool,
}

impl Default for AckResponse {
    fn default() -> Self {
        Self { ok: true }
    }
}

/// Validates that `url` is strictly an authenticated loopback proxy URL of the form
/// `http://127.0.0.1:<port>/stream/<segment>[/<segment>...]`.
pub fn validate_loopback_stream_url(url: &str) -> Result<(), String> {
    if url.is_empty() || url.len() > MAX_LOOPBACK_URL_LEN {
        return Err("Invalid loopback stream URL length".into());
    }
    if url
        .bytes()
        .any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
    {
        return Err("Loopback stream URL contains control or whitespace characters".into());
    }
    let Some(after_prefix) = url.strip_prefix(LOOPBACK_PREFIX) else {
        return Err("Loopback stream URL must use http://127.0.0.1:<port>/stream/...".into());
    };
    let Some((port_str, path_suffix)) = after_prefix.split_once('/') else {
        return Err("Loopback stream URL must include a /stream/ path".into());
    };
    if port_str.is_empty() || !port_str.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Loopback stream URL has an invalid port".into());
    }
    let raw_port: u16 = port_str
        .parse()
        .map_err(|_| "Loopback stream URL port is out of range".to_string())?;
    if raw_port == 0 {
        return Err("Loopback stream URL port must be non-zero".into());
    }

    let parsed = url::Url::parse(url).map_err(|_| "Invalid loopback stream URL".to_string())?;
    if parsed.scheme() != "http" {
        return Err("Loopback stream URL must use http scheme".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Loopback stream URL must not contain credentials".into());
    }
    if parsed.host() != Some(url::Host::Ipv4(Ipv4Addr::LOCALHOST)) {
        return Err("Loopback stream URL host must be 127.0.0.1".into());
    }
    if parsed.port() != Some(raw_port) {
        return Err("Loopback stream URL port mismatch".into());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("Loopback stream URL must not contain a query or fragment".into());
    }

    let raw_path = format!("/{path_suffix}");
    if parsed.path() != raw_path {
        return Err("Loopback stream URL path must not require normalization".into());
    }
    let Some(rest) = raw_path.strip_prefix("/stream/") else {
        return Err("Loopback stream URL path must begin with /stream/".into());
    };
    if rest.is_empty() {
        return Err("Loopback stream URL must include a stream token".into());
    }
    let segments: Vec<&str> = rest.split('/').collect();
    let last_idx = segments.len() - 1;
    for (idx, segment) in segments.into_iter().enumerate() {
        let stem = if idx == last_idx {
            if let Some((before_dot, after_dot)) = segment.split_once('.') {
                if after_dot.contains('.')
                    || !matches!(after_dot, "m4a" | "mp4" | "aac" | "mp3" | "webm" | "ogg")
                {
                    return Err("Loopback stream URL contains an invalid file extension".into());
                }
                before_dot
            } else {
                segment
            }
        } else {
            segment
        };
        if stem.is_empty()
            || !stem
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err("Loopback stream URL contains an invalid path segment".into());
        }
    }
    Ok(())
}
