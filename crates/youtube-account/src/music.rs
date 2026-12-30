//! Experimental Music integration. A successful live authenticated track is a
//! release gate. There are no alternate clients, cookie imports, token providers,
//! signature/cipher transformations, advertisement skipping, or entitlement overrides.
#[path = "music_parse.rs"]
mod parse;

use super::{Account, Value};
use kyuutube_audio_spike::RemoteMedia;
use parse::{
    collect_search_items, collect_tracks, extract_thumbnail, find_lyrics_browse_id,
    format_duration_seconds, parse_album_detail, parse_artist_detail, parse_home_feed,
    parse_library_section, parse_lyrics, runs, valid_browse_id, MAX_DEPTH, MAX_RELATED_TRACKS,
    MAX_SEARCH_ITEMS,
};
pub(crate) use parse::{
    strip_source_prefix, upgrade_thumbnail_url, valid_id, validate_thumbnail_url, MAX_LYRICS_CHARS,
    MAX_LYRIC_LINES, MAX_TEXT_CHARS,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    str::FromStr,
    time::{Duration, Instant},
};

pub(super) const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
pub(super) const VISIONOS_UA: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
pub(super) const TVHTML5_UA: &str =
    "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version";
pub(super) const ANDROID_MUSIC_UA: &str =
    "com.google.android.apps.youtube.music/8.10.52 (Linux; U; Android 14) gzip";
pub(super) const IOS_MUSIC_UA: &str =
    "com.google.ios.youtubemusic/8.05.2 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)";
pub(super) const IOS_UA: &str =
    "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)";
pub(super) const ANDROID_VR_UA: &str =
    "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";

const RESPONSE_CACHE_TTL: Duration = Duration::from_secs(120);
const RESPONSE_CACHE_MAX_ENTRIES: usize = 24;
const ARTWORK_CACHE_TTL: Duration = Duration::from_secs(600);
const ARTWORK_CACHE_MAX_ENTRIES: usize = 64;

#[derive(Clone)]
pub(crate) enum CachedResponse {
    HomeFeed(HomeFeed),
    AlbumDetail(AlbumDetail),
    ArtistDetail(ArtistDetail),
    LibrarySection(LibrarySection),
    LyricsResult(LyricsResult),
}

struct CacheEntry {
    value: CachedResponse,
    expires: Instant,
    last_used: Instant,
}

struct ArtworkCacheEntry {
    value: crate::artwork::ArtworkResult,
    expires: Instant,
    last_used: Instant,
}

#[derive(Default)]
pub(super) struct ResponseCache {
    entries: HashMap<String, CacheEntry>,
    artwork_entries: HashMap<String, ArtworkCacheEntry>,
}

impl ResponseCache {
    fn get(&mut self, key: &str) -> Option<CachedResponse> {
        let now = Instant::now();
        if let Some(entry) = self.entries.get_mut(key) {
            if entry.expires > now {
                entry.last_used = now;
                return Some(entry.value.clone());
            }
        }
        self.entries.remove(key);
        None
    }

    fn insert(&mut self, key: String, value: CachedResponse) {
        let now = Instant::now();
        self.entries.retain(|_, entry| entry.expires > now);
        if !self.entries.contains_key(&key) && self.entries.len() >= RESPONSE_CACHE_MAX_ENTRIES {
            if let Some(oldest_key) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(k, _)| k.clone())
            {
                self.entries.remove(&oldest_key);
            }
        }
        self.entries.insert(
            key,
            CacheEntry {
                value,
                expires: now + RESPONSE_CACHE_TTL,
                last_used: now,
            },
        );
    }

    pub(crate) fn get_artwork(&mut self, key: &str) -> Option<crate::artwork::ArtworkResult> {
        let now = Instant::now();
        if let Some(entry) = self.artwork_entries.get_mut(key) {
            if entry.expires > now {
                entry.last_used = now;
                return Some(entry.value.clone());
            }
        }
        self.artwork_entries.remove(key);
        None
    }

    pub(crate) fn insert_artwork(
        &mut self,
        key: String,
        value: crate::artwork::ArtworkResult,
    ) {
        self.insert_artwork_with_ttl(key, value, ARTWORK_CACHE_TTL);
    }

    pub(crate) fn insert_artwork_with_ttl(
        &mut self,
        key: String,
        value: crate::artwork::ArtworkResult,
        ttl: Duration,
    ) {
        let now = Instant::now();
        self.artwork_entries.retain(|_, entry| entry.expires > now);
        if !self.artwork_entries.contains_key(&key)
            && self.artwork_entries.len() >= ARTWORK_CACHE_MAX_ENTRIES
        {
            if let Some(oldest_key) = self
                .artwork_entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(k, _)| k.clone())
            {
                self.artwork_entries.remove(&oldest_key);
            }
        }
        self.artwork_entries.insert(
            key,
            ArtworkCacheEntry {
                value,
                expires: now + ttl,
                last_used: now,
            },
        );
    }

    pub(super) fn clear(&mut self) {
        self.entries.clear();
        self.artwork_entries.clear();
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.entries.len()
    }

    #[cfg(test)]
    pub(crate) fn artwork_len(&self) -> usize {
        self.artwork_entries.len()
    }
}

pub(crate) fn is_auth_rejection(error: &str) -> bool {
    error.starts_with("YouTube rejected authorization")
        || error.contains("revoked")
        || error.contains("did not verify this account")
        || error.contains("Sign in with Google first")
        || error.contains("Finish signing in")
}

pub(crate) fn cache_key(authenticated: bool, kind: &str, id: &str) -> String {
    let scope = if authenticated { "auth" } else { "guest" };
    if id.is_empty() {
        format!("{scope}:{kind}")
    } else {
        format!("{scope}:{kind}:{id}")
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchFilter {
    #[default]
    Songs,
    Albums,
    Artists,
    Playlists,
    Videos,
}

impl SearchFilter {
    fn params(self) -> &'static str {
        match self {
            Self::Songs => "EgWKAQIIAWoMEA4QChADEAQQCRAF",
            Self::Albums => "EgWKAQIYAWoMEA4QChADEAQQCRAF",
            Self::Artists => "EgWKAQIgAWoMEA4QChADEAQQCRAF",
            Self::Playlists => "EgWKAQIoAWoMEA4QChADEAQQCRAF",
            Self::Videos => "EgWKAQIQAWoMEA4QChADEAQQCRAF",
        }
    }
}

impl FromStr for SearchFilter {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.trim().to_ascii_lowercase().as_str() {
            "songs" | "song" => Ok(Self::Songs),
            "albums" | "album" => Ok(Self::Albums),
            "artists" | "artist" => Ok(Self::Artists),
            "playlists" | "playlist" => Ok(Self::Playlists),
            "videos" | "video" => Ok(Self::Videos),
            _ => Err("Unsupported search filter".into()),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioQuality {
    Low,
    Normal,
    #[default]
    High,
}

impl FromStr for AudioQuality {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.trim().to_ascii_lowercase().as_str() {
            "low" => Ok(Self::Low),
            "normal" | "medium" => Ok(Self::Normal),
            "high" => Ok(Self::High),
            _ => Err("Unsupported audio quality".into()),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MusicTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_text: Option<String>,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
}

pub struct MusicStream {
    pub track: MusicTrack,
    pub media: RemoteMedia,
    pub audio_ext: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowseItem {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub browse_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub subtitle: String,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FeedSection {
    pub title: String,
    pub items: Vec<BrowseItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HomeFeed {
    pub sections: Vec<FeedSection>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AlbumDetail {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub year: Option<String>,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    pub tracks: Vec<MusicTrack>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArtistDetail {
    pub id: String,
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub thumbnail_url: Option<String>,
    pub top_tracks: Vec<MusicTrack>,
    pub albums: Vec<BrowseItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LyricLine {
    #[serde(default)]
    pub start_ms: Option<u64>,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LyricsResult {
    pub lines: Vec<LyricLine>,
    pub plain: String,
    pub source: String,
    pub synced: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibrarySection {
    pub section: String,
    pub tracks: Vec<MusicTrack>,
    pub collections: Vec<BrowseItem>,
}

pub(super) fn web_remix_client_version() -> String {
    let now = time::OffsetDateTime::now_utc();
    format!(
        "1.{:04}{:02}{:02}.01.00",
        now.year(),
        u8::from(now.month()),
        now.day()
    )
}

pub(super) fn context() -> Value {
    json!({
        "client": {
            "clientName": "WEB_REMIX",
            "clientVersion": web_remix_client_version(),
            "hl": "en"
        },
        "user": {}
    })
}

fn generate_cpn() -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = ((nanos >> ((i % 16) * 4)) ^ (i as u128 * 31)) as u8;
        }
    }
    bytes
        .iter()
        .map(|&b| ALPHABET[(b & 0x3f) as usize] as char)
        .collect()
}

fn attach_visitor_data(client: &mut Value, visitor_data: Option<&str>) {
    if let Some(vd) = visitor_data.filter(|v| !v.is_empty()) {
        client["visitorData"] = Value::String(vd.to_owned());
    }
}

pub(super) fn player_context_visionos(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "VISIONOS",
        "clientVersion": "1.02",
        "userAgent": VISIONOS_UA,
        "deviceMake": "Apple",
        "deviceModel": "RealityDevice17,1",
        "osName": "visionOS",
        "osVersion": "26.5.23O471",
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "user": {}
    })
}

fn player_context_tvhtml5(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "TVHTML5",
        "clientVersion": "7.20250923.13.00",
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "user": {}
    })
}

fn player_context_tvhtml5_embedded(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
        "clientVersion": "2.0",
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "thirdParty": {
            "embedUrl": "https://www.youtube.com/"
        },
        "user": {}
    })
}

fn player_context_android_music(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "ANDROID_MUSIC",
        "clientVersion": "8.10.52",
        "osName": "Android",
        "osVersion": "14",
        "androidSdkVersion": 34,
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "user": {}
    })
}

fn player_context_ios_music(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "IOS_MUSIC",
        "clientVersion": "8.05.2",
        "deviceMake": "Apple",
        "deviceModel": "iPhone16,2",
        "osName": "iPhone",
        "osVersion": "18.3.2.22D82",
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "user": {}
    })
}

fn guest_player_context_ios(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "IOS",
        "clientVersion": "20.10.4",
        "deviceMake": "Apple",
        "deviceModel": "iPhone16,2",
        "osName": "iPhone",
        "osVersion": "18.3.2.22D82",
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "user": {}
    })
}

fn guest_player_context_android_vr(visitor_data: Option<&str>) -> Value {
    let mut client = json!({
        "clientName": "ANDROID_VR",
        "clientVersion": "1.65.10",
        "deviceMake": "Oculus",
        "deviceModel": "Quest 3",
        "osName": "Android",
        "osVersion": "12L",
        "androidSdkVersion": 32,
        "hl": "en",
        "gl": "US"
    });
    attach_visitor_data(&mut client, visitor_data);
    json!({
        "client": client,
        "user": {}
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum StreamClient {
    VisionOsGuest,
    VisionOsAuth,
    TvHtml5Auth,
    TvHtml5EmbeddedAuth,
    AndroidVrGuest,
    IosMusicAuth,
    AndroidMusicAuth,
    TvHtml5Guest,
    TvHtml5EmbeddedGuest,
    IosGuest,
    WebRemixAuth,
    WebRemixGuest,
}

// Live-verified order: VISIONOS delivers uncapped full-track direct audio streams
// (0..EOF without PO-token 1 MiB cutoffs or WEB_REMIX n-param 403s). WEB_REMIX is
// strictly last resort, never ahead of direct-stream clients.
const SIGNED_IN_STREAM_CLIENTS: &[StreamClient] = &[
    StreamClient::VisionOsGuest,
    StreamClient::VisionOsAuth,
    StreamClient::TvHtml5Auth,
    StreamClient::TvHtml5EmbeddedAuth,
    StreamClient::AndroidVrGuest,
    StreamClient::IosMusicAuth,
    StreamClient::AndroidMusicAuth,
    StreamClient::IosGuest,
    StreamClient::WebRemixAuth,
];

const GUEST_STREAM_CLIENTS: &[StreamClient] = &[
    StreamClient::VisionOsGuest,
    StreamClient::AndroidVrGuest,
    StreamClient::TvHtml5Guest,
    StreamClient::TvHtml5EmbeddedGuest,
    StreamClient::IosGuest,
    StreamClient::WebRemixGuest,
];

fn normalize_collection_browse_id(browse_id: &str) -> Result<String, String> {
    if !valid_browse_id(browse_id) {
        return Err("Invalid album identifier".into());
    }
    let normalized = if browse_id == "LM"
        || browse_id.starts_with("PL")
        || browse_id.starts_with("OLAK5uy_")
        || browse_id.starts_with("RDCLAK5uy_")
    {
        format!("VL{browse_id}")
    } else {
        browse_id.to_owned()
    };
    if !valid_browse_id(&normalized) {
        return Err("Invalid album identifier".into());
    }
    Ok(normalized)
}

fn library_browse_id(section: &str) -> Result<&'static str, String> {
    match section {
        "likes" => Ok("FEmusic_liked_videos"),
        "playlists" => Ok("FEmusic_liked_playlists"),
        "uploads" => Ok("FEmusic_library_privately_owned_tracks"),
        "podcasts" => Ok("FEmusic_library_non_music_audio_list"),
        _ => Err("Unsupported library section".into()),
    }
}

impl Account {
    pub(crate) fn cache_get(&self, key: &str) -> Option<CachedResponse> {
        self.response_cache.lock().ok()?.get(key)
    }

    pub(crate) fn cache_put(&self, key: String, value: CachedResponse) {
        if let Ok(mut cache) = self.response_cache.lock() {
            cache.insert(key, value);
        }
    }

    pub(crate) fn artwork_cache_get(&self, key: &str) -> Option<crate::artwork::ArtworkResult> {
        self.response_cache.lock().ok()?.get_artwork(key)
    }

    pub(crate) fn artwork_cache_put(&self, key: String, value: crate::artwork::ArtworkResult) {
        if let Ok(mut cache) = self.response_cache.lock() {
            cache.insert_artwork(key, value);
        }
    }

    pub(crate) fn has_authenticated_session(&self) -> Result<bool, String> {
        if self.session_cookie()?.is_some() {
            return Ok(true);
        }
        let Some(config) = &self.app_client else {
            return Ok(false);
        };
        Ok(self.saved_client_matches(config)? && self.store.read("refresh")?.is_some())
    }

    fn music_request(&self, endpoint: &str, body: Value) -> Result<Value, String> {
        self.music_request_with_context(endpoint, context(), "https://music.youtube.com", body)
    }

    fn music_request_with_context(
        &self,
        endpoint: &str,
        client_context: Value,
        origin: &str,
        mut body: Value,
    ) -> Result<Value, String> {
        body["context"] = client_context;
        if let Some(cookie) = self.session_cookie()? {
            let authorization = super::session::authorization_for_origin(&cookie, origin)?;
            let response = match self
                .http
                .music_session(endpoint, &cookie, &authorization, &body)
            {
                Ok(response) => response,
                Err(error) => {
                    if is_auth_rejection(&error) {
                        self.invalidate_caches();
                    }
                    return Err(error);
                }
            };
            if endpoint != "account/account_menu" || has_account_header(&response.body, 0) {
                self.merge_and_persist_set_cookies(&response.set_cookies);
            }
            return Ok(response.body);
        }
        let result = self.http.music(endpoint, &self.token()?, &body);
        if result
            .as_ref()
            .is_err_and(|error| error.starts_with("YouTube rejected authorization"))
        {
            self.invalidate_verified_account();
            *self
                .access
                .lock()
                .map_err(|_| "Account state unavailable")? = None;
            let retry = self.http.music(endpoint, &self.token()?, &body);
            if retry.as_ref().is_err_and(|error| is_auth_rejection(error)) {
                self.invalidate_caches();
            }
            retry
        } else {
            if result.as_ref().is_err_and(|error| is_auth_rejection(error)) {
                self.invalidate_caches();
            }
            result
        }
    }

    fn music_request_public(&self, endpoint: &str, mut body: Value) -> Result<Value, String> {
        if self.has_authenticated_session()? {
            self.verify_music_account()?;
            return self.music_request(endpoint, body);
        }
        body["context"] = context();
        self.http.music_anonymous(endpoint, &body)
    }

    pub(super) fn verify_music_account_fresh(&self) -> Result<(), String> {
        let value = match self.music_request("account/account_menu", json!({})) {
            Ok(value) => value,
            Err(error) => {
                self.invalidate_verified_account();
                return Err(error);
            }
        };
        // An anonymous account-menu response is not proof of Music authorization.
        if !has_account_header(&value, 0) {
            self.invalidate_verified_account();
            return Err("YouTube Music did not verify this account".into());
        }
        self.mark_account_verified();
        Ok(())
    }

    pub(super) fn verify_music_account(&self) -> Result<(), String> {
        if self.is_account_verified() {
            return Ok(());
        }
        self.verify_music_account_fresh()
    }

    pub(super) fn verify_music_with_token(&self, token: &str) -> Result<(), String> {
        let value =
            self.http
                .music("account/account_menu", token, &json!({"context":context()}))?;
        if !has_account_header(&value, 0) {
            return Err("YouTube Music did not verify this account".into());
        }
        Ok(())
    }

    pub fn search_music(&self, query: String) -> Result<Vec<MusicTrack>, String> {
        let query = query.trim();
        if query.is_empty() || query.len() > 200 {
            return Err("Enter a shorter music search".into());
        }
        let value = self.music_request_public(
            "search",
            json!({"query": query, "params": SearchFilter::Songs.params()}),
        )?;
        let mut tracks = Vec::new();
        collect_tracks(
            &value,
            0,
            MAX_SEARCH_ITEMS,
            &mut HashSet::new(),
            &mut tracks,
        );
        Ok(tracks)
    }

    pub fn search_music_filtered(
        &self,
        query: String,
        filter: SearchFilter,
    ) -> Result<Vec<BrowseItem>, String> {
        let query = query.trim();
        if query.is_empty() || query.len() > 200 {
            return Err("Enter a shorter music search".into());
        }
        let value = self.music_request_public(
            "search",
            json!({"query": query, "params": filter.params()}),
        )?;
        Ok(collect_search_items(&value, filter))
    }

    pub fn resolve_music_stream(&self, id: String) -> Result<MusicStream, String> {
        self.resolve_music_stream_with_quality(id, AudioQuality::High)
    }

    fn resolve_direct_via_client(
        &self,
        id: &str,
        quality: AudioQuality,
        client_context: Value,
        user_agent: &'static str,
    ) -> Result<MusicStream, String> {
        let body = json!({
            "context": client_context,
            "videoId": id,
            "cpn": generate_cpn(),
            "contentCheckOk": true,
            "racyCheckOk": true,
        });
        let value = self.http.music_anonymous("player", &body)?;
        parse_stream_with_quality(value, id, quality, Some(user_agent))
    }

    fn resolve_auth_via_client(
        &self,
        id: &str,
        quality: AudioQuality,
        client_context: Value,
        origin: &str,
        user_agent: &'static str,
    ) -> Result<MusicStream, String> {
        let value = self.music_request_with_context(
            "player",
            client_context,
            origin,
            json!({
                "videoId": id,
                "cpn": generate_cpn(),
                "contentCheckOk": true,
                "racyCheckOk": true,
            }),
        )?;
        parse_stream_with_quality(value, id, quality, Some(user_agent))
    }

    fn resolve_via_visionos(
        &self,
        id: &str,
        quality: AudioQuality,
        force_refresh_vd: bool,
    ) -> Result<MusicStream, String> {
        let vd = self.fetch_visitor_data(force_refresh_vd);
        match self.resolve_direct_via_client(
            id,
            quality,
            player_context_visionos(vd.as_deref()),
            VISIONOS_UA,
        ) {
            Ok(stream) => Ok(stream),
            Err(err) if err.contains("protected player") => Err(err),
            Err(err) => {
                // Retry once with a fresh visitorData token (e.g. after LOGIN_REQUIRED).
                let fresh_vd = self.fetch_visitor_data(true);
                if fresh_vd.is_some() && fresh_vd != vd {
                    self.resolve_direct_via_client(
                        id,
                        quality,
                        player_context_visionos(fresh_vd.as_deref()),
                        VISIONOS_UA,
                    )
                } else {
                    Err(err)
                }
            }
        }
    }

    fn resolve_stream_via_candidate(
        &self,
        id: &str,
        quality: AudioQuality,
        candidate: StreamClient,
        force_refresh_vd: bool,
    ) -> Result<MusicStream, String> {
        match candidate {
            StreamClient::VisionOsGuest => self.resolve_via_visionos(id, quality, force_refresh_vd),
            StreamClient::VisionOsAuth => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_auth_via_client(
                    id,
                    quality,
                    player_context_visionos(vd.as_deref()),
                    "https://www.youtube.com",
                    VISIONOS_UA,
                )
            }
            StreamClient::TvHtml5Auth => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_auth_via_client(
                    id,
                    quality,
                    player_context_tvhtml5(vd.as_deref()),
                    "https://www.youtube.com",
                    TVHTML5_UA,
                )
            }
            StreamClient::TvHtml5EmbeddedAuth => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_auth_via_client(
                    id,
                    quality,
                    player_context_tvhtml5_embedded(vd.as_deref()),
                    "https://www.youtube.com",
                    TVHTML5_UA,
                )
            }
            StreamClient::AndroidVrGuest => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_direct_via_client(
                    id,
                    quality,
                    guest_player_context_android_vr(vd.as_deref()),
                    ANDROID_VR_UA,
                )
            }
            StreamClient::IosMusicAuth => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_auth_via_client(
                    id,
                    quality,
                    player_context_ios_music(vd.as_deref()),
                    "https://music.youtube.com",
                    IOS_MUSIC_UA,
                )
            }
            StreamClient::AndroidMusicAuth => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_auth_via_client(
                    id,
                    quality,
                    player_context_android_music(vd.as_deref()),
                    "https://music.youtube.com",
                    ANDROID_MUSIC_UA,
                )
            }
            StreamClient::TvHtml5Guest => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_direct_via_client(
                    id,
                    quality,
                    player_context_tvhtml5(vd.as_deref()),
                    TVHTML5_UA,
                )
            }
            StreamClient::TvHtml5EmbeddedGuest => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_direct_via_client(
                    id,
                    quality,
                    player_context_tvhtml5_embedded(vd.as_deref()),
                    TVHTML5_UA,
                )
            }
            StreamClient::IosGuest => {
                let vd = self.fetch_visitor_data(force_refresh_vd);
                self.resolve_direct_via_client(
                    id,
                    quality,
                    guest_player_context_ios(vd.as_deref()),
                    IOS_UA,
                )
            }
            StreamClient::WebRemixAuth => self.resolve_auth_via_client(
                id,
                quality,
                context(),
                "https://music.youtube.com",
                CHROME_UA,
            ),
            StreamClient::WebRemixGuest => {
                self.resolve_direct_via_client(id, quality, context(), CHROME_UA)
            }
        }
    }

    /// Resolves a direct audio stream using ordered InnerTube client rotation.
    /// `attempt == 0` starts at the primary direct-stream client (`VISIONOS`);
    /// each subsequent `attempt` rotates the starting client so HTTP 403 lease
    /// refreshes try distinct InnerTube clients instead of repeating the same one.
    pub fn resolve_music_stream_attempt(
        &self,
        id: String,
        quality: AudioQuality,
        attempt: usize,
    ) -> Result<MusicStream, String> {
        if !valid_id(&id) {
            return Err("Invalid track identifier".into());
        }
        let authenticated = self.has_authenticated_session()?;
        if authenticated {
            self.verify_music_account()?;
        }
        let clients = if authenticated {
            SIGNED_IN_STREAM_CLIENTS
        } else {
            GUEST_STREAM_CLIENTS
        };
        let start = attempt % clients.len();
        let mut last_err = None;
        for (idx, &candidate) in clients[start..]
            .iter()
            .chain(clients[..start].iter())
            .enumerate()
        {
            let force_refresh_vd = attempt > 0 && idx == 0;
            match self.resolve_stream_via_candidate(&id, quality, candidate, force_refresh_vd) {
                Ok(stream) => return Ok(stream),
                Err(err) if err.contains("protected player") => return Err(err),
                Err(err) => last_err = Some(err),
            }
        }
        Err(last_err
            .unwrap_or_else(|| "No supported native audio stream was returned".into()))
    }

    pub fn resolve_music_stream_with_quality(
        &self,
        id: String,
        quality: AudioQuality,
    ) -> Result<MusicStream, String> {
        self.resolve_music_stream_attempt(id, quality, 0)
    }

    pub fn browse_home(&self) -> Result<HomeFeed, String> {
        let authenticated = self.has_authenticated_session()?;
        let key = cache_key(authenticated, "home", "");
        if let Some(CachedResponse::HomeFeed(feed)) = self.cache_get(&key) {
            return Ok(feed);
        }
        let value = self.music_request_public("browse", json!({"browseId": "FEmusic_home"}))?;
        let feed = parse_home_feed(&value);
        self.cache_put(key, CachedResponse::HomeFeed(feed.clone()));
        Ok(feed)
    }

    pub fn browse_explore(&self) -> Result<HomeFeed, String> {
        let authenticated = self.has_authenticated_session()?;
        let key = cache_key(authenticated, "explore", "");
        if let Some(CachedResponse::HomeFeed(feed)) = self.cache_get(&key) {
            return Ok(feed);
        }
        let value = self.music_request_public("browse", json!({"browseId": "FEmusic_explore"}))?;
        let feed = parse_home_feed(&value);
        self.cache_put(key, CachedResponse::HomeFeed(feed.clone()));
        Ok(feed)
    }

    pub fn browse_album(&self, browse_id: String) -> Result<AlbumDetail, String> {
        let normalized_id = normalize_collection_browse_id(&browse_id)?;
        let authenticated = self.has_authenticated_session()?;
        let key = cache_key(authenticated, "album", &normalized_id);
        if let Some(CachedResponse::AlbumDetail(mut album)) = self.cache_get(&key) {
            album.id = browse_id;
            return Ok(album);
        }
        let value = self.music_request_public("browse", json!({"browseId": normalized_id}))?;
        let album = parse_album_detail(&value, &browse_id)?;
        self.cache_put(key, CachedResponse::AlbumDetail(album.clone()));
        Ok(album)
    }

    pub fn browse_artist(&self, browse_id: String) -> Result<ArtistDetail, String> {
        if !valid_browse_id(&browse_id) {
            return Err("Invalid artist identifier".into());
        }
        let authenticated = self.has_authenticated_session()?;
        let key = cache_key(authenticated, "artist", &browse_id);
        if let Some(CachedResponse::ArtistDetail(artist)) = self.cache_get(&key) {
            return Ok(artist);
        }
        let value = self.music_request_public("browse", json!({"browseId": browse_id}))?;
        let artist = parse_artist_detail(&value, &browse_id)?;
        self.cache_put(key, CachedResponse::ArtistDetail(artist.clone()));
        Ok(artist)
    }

    pub fn get_related(&self, video_id: String) -> Result<Vec<MusicTrack>, String> {
        if !valid_id(&video_id) {
            return Err("Invalid track identifier".into());
        }
        let value = self.music_request_public(
            "next",
            json!({
                "videoId": video_id,
                "enablePersistentPlaylistPanel": true,
                "isAudioOnly": true
            }),
        )?;
        let mut seen = HashSet::new();
        seen.insert(video_id);
        let mut tracks = Vec::new();
        collect_tracks(&value, 0, MAX_RELATED_TRACKS, &mut seen, &mut tracks);
        Ok(tracks)
    }

    pub fn get_lyrics(&self, video_id: String) -> Result<LyricsResult, String> {
        if !valid_id(&video_id) {
            return Err("Invalid track identifier".into());
        }
        let authenticated = self.has_authenticated_session()?;
        let key = cache_key(authenticated, "lyrics", &video_id);
        if let Some(CachedResponse::LyricsResult(lyrics)) = self.cache_get(&key) {
            return Ok(lyrics);
        }
        if authenticated {
            self.verify_music_account()?;
        }
        let next_body = json!({
            "videoId": video_id,
            "isAudioOnly": true
        });
        let next = if authenticated {
            self.music_request("next", next_body)?
        } else {
            let mut body = next_body;
            body["context"] = context();
            self.http.music_anonymous("next", &body)?
        };
        let lyrics_id = find_lyrics_browse_id(&next, 0)
            .ok_or("Lyrics are not available for this track")?;
        let browse_body = json!({"browseId": lyrics_id});
        let browse = if authenticated {
            self.music_request("browse", browse_body)?
        } else {
            let mut body = browse_body;
            body["context"] = context();
            self.http.music_anonymous("browse", &body)?
        };
        let lyrics = parse_lyrics(&browse)?;
        self.cache_put(key, CachedResponse::LyricsResult(lyrics.clone()));
        Ok(lyrics)
    }

    pub fn get_library(&self, section: &str) -> Result<LibrarySection, String> {
        let browse_id = library_browse_id(section)?;
        if !self.has_authenticated_session()? {
            return Err("Sign in to YouTube Music to view your library".into());
        }
        let key = cache_key(true, "library", section);
        if let Some(CachedResponse::LibrarySection(lib)) = self.cache_get(&key) {
            return Ok(lib);
        }
        self.verify_music_account()?;
        let value = self.music_request("browse", json!({"browseId": browse_id}))?;
        let lib = parse_library_section(&value, section);
        self.cache_put(key, CachedResponse::LibrarySection(lib.clone()));
        Ok(lib)
    }

    pub fn rate_music_track(&self, video_id: String, liked: bool) -> Result<bool, String> {
        if !valid_id(&video_id) {
            return Err("Invalid track identifier".into());
        }
        if !self.has_authenticated_session()? {
            return Err("Sign in to YouTube Music to like tracks".into());
        }
        self.verify_music_account()?;
        let endpoint = if liked {
            "like/like"
        } else {
            "like/removelike"
        };
        self.music_request(endpoint, json!({ "target": { "videoId": video_id } }))?;
        if let Ok(mut cache) = self.response_cache.lock() {
            cache.clear();
        }
        Ok(liked)
    }
}

pub(super) fn has_account_header(value: &Value, depth: u8) -> bool {
    if depth > MAX_DEPTH {
        return false;
    }
    if let Some(header) = value.get("activeAccountHeaderRenderer") {
        if !runs(&header["accountName"]).is_empty()
            || !runs(&header["channelHandle"]).is_empty()
            || !runs(&header["email"]).is_empty()
            || !runs(&header["manageAccountTitle"]).is_empty()
        {
            return true;
        }
    }
    if let Some(header) = value.get("googleAccountHeaderRenderer") {
        if !runs(&header["name"]).is_empty()
            || !runs(&header["email"]).is_empty()
            || !runs(&header["accountName"]).is_empty()
        {
            return true;
        }
    }
    if let Some(menu) = value.get("multiPageMenuRenderer") {
        if menu.get("header").is_some_and(|h| has_account_header(h, depth + 1)) {
            return true;
        }
        if let Some(sections) = menu.get("sections").and_then(|s| s.as_array()) {
            if sections
                .iter()
                .any(|sec| has_signed_in_account_section(sec, depth + 1))
            {
                return true;
            }
        }
    }
    if let Some(sec_list) = value.get("accountSectionListRenderer") {
        if has_signed_in_account_section(sec_list, depth + 1) {
            return true;
        }
    }
    match value {
        Value::Object(map) => map
            .values()
            .any(|value| has_account_header(value, depth + 1)),
        Value::Array(items) => items
            .iter()
            .any(|value| has_account_header(value, depth + 1)),
        _ => false,
    }
}

fn has_signed_in_account_section(value: &Value, depth: u8) -> bool {
    if depth > MAX_DEPTH {
        return false;
    }
    if value.get("signOutEndpoint").is_some() {
        return true;
    }
    if let Some(item) = value.get("accountItemRenderer") {
        if !runs(&item["accountName"]).is_empty() || !runs(&item["accountByline"]).is_empty() {
            return true;
        }
    }
    match value {
        Value::Object(map) => map
            .values()
            .any(|child| has_signed_in_account_section(child, depth + 1)),
        Value::Array(items) => items
            .iter()
            .any(|child| has_signed_in_account_section(child, depth + 1)),
        _ => false,
    }
}

fn select_audio_format(formats: &[Value], quality: AudioQuality) -> Option<&Value> {
    select_audio_format_inner(formats, quality, cfg!(target_os = "ios"))
}

fn select_audio_format_inner<'a>(
    formats: &'a [Value],
    quality: AudioQuality,
    ios_avplayer_only: bool,
) -> Option<&'a Value> {
    let mut candidates: Vec<(u64, u8, &'a Value)> = formats
        .iter()
        .filter_map(|format| {
            let mime = format["mimeType"].as_str()?;
            let mime_lower = mime.to_ascii_lowercase();
            let base = mime_lower.split(';').next()?.trim();
            if !base.starts_with("audio/") {
                return None;
            }
            if format.get("signatureCipher").is_some() || format.get("cipher").is_some() {
                return None;
            }
            let bitrate = format["bitrate"].as_u64()?;
            if bitrate == 0 || bitrate > 512_000 {
                return None;
            }
            if !format["url"].is_string() {
                return None;
            }
            let preference = if ios_avplayer_only {
                match base {
                    "audio/mp4" if mime_lower.contains("mp4a") => 2,
                    "audio/mp4" => 1,
                    "audio/aac" | "audio/mpeg" => 0,
                    _ => return None,
                }
            } else if base == "audio/webm" {
                1
            } else {
                0
            };
            Some((bitrate, preference, format))
        })
        .collect();

    if candidates.is_empty() {
        return None;
    }
    candidates.sort_by_key(|(bitrate, pref, _)| (*bitrate, *pref));

    let mut levels: Vec<u64> = candidates.iter().map(|(bitrate, _, _)| *bitrate).collect();
    levels.dedup();

    let target_bitrate = match quality {
        AudioQuality::Low => levels[0],
        AudioQuality::Normal => levels[levels.len() / 2],
        AudioQuality::High => *levels.last()?,
    };

    candidates
        .into_iter()
        .filter(|(bitrate, _, _)| *bitrate == target_bitrate)
        .max_by_key(|(_, pref, _)| *pref)
        .map(|(_, _, format)| format)
}

fn audio_ext_from_mime(mime: Option<&str>) -> &'static str {
    let base = mime
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "audio/mp4" => "m4a",
        "audio/aac" => "aac",
        "audio/mpeg" => "mp3",
        "audio/webm" => "webm",
        "audio/ogg" => "ogg",
        _ => "m4a",
    }
}

fn parse_stream_with_quality(
    value: Value,
    id: &str,
    quality: AudioQuality,
    user_agent: Option<&str>,
) -> Result<MusicStream, String> {
    if value["playabilityStatus"]["status"] != "OK" {
        return Err("YouTube Music does not allow playback of this track".into());
    }
    if value["streamingData"]
        .get("licenseInfos")
        .is_some_and(|value| !value.is_null())
    {
        return Err("This track requires an unsupported protected player".into());
    }
    if value["videoDetails"]["videoId"] != id {
        return Err("YouTube returned a different track".into());
    }
    let title = value["videoDetails"]["title"]
        .as_str()
        .filter(|title| !title.is_empty() && title.len() <= 8192)
        .ok_or("Track information is missing")?;
    let artist = value["videoDetails"]["author"]
        .as_str()
        .filter(|artist| artist.len() <= 8192)
        .unwrap_or_default();
    let duration_text = value["videoDetails"]["lengthSeconds"]
        .as_u64()
        .or_else(|| {
            value["videoDetails"]["lengthSeconds"]
                .as_str()
                .and_then(|s| s.parse::<u64>().ok())
        })
        .filter(|&secs| secs > 0 && secs < 86_400)
        .map(format_duration_seconds);
    let thumbnail_url = extract_thumbnail(&value["videoDetails"]);
    let formats = value["streamingData"]["adaptiveFormats"]
        .as_array()
        .ok_or("No native audio stream was returned")?;
    if formats.len() > 256 {
        return Err("Too many media formats returned".into());
    }
    let selected = select_audio_format(formats, quality)
        .ok_or("No supported native audio stream was returned")?;
    let mime_type = selected["mimeType"].as_str().map(str::to_owned);
    let audio_ext = audio_ext_from_mime(mime_type.as_deref()).to_string();
    let content_length = selected["contentLength"]
        .as_u64()
        .or_else(|| selected["contentLength"].as_str().and_then(|s| s.parse().ok()));
    let media = RemoteMedia::google_audio(
        selected["url"]
            .as_str()
            .ok_or("No media address returned")?
            .to_owned(),
    )?
    .with_user_agent(user_agent.map(str::to_owned))
    .with_content_length(content_length)
    .with_mime_type(mime_type);
    Ok(MusicStream {
        track: MusicTrack {
            id: id.into(),
            title: title.into(),
            artist: artist.into(),
            album: None,
            duration_text,
            thumbnail_url,
        },
        media,
        audio_ext,
    })
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::music::parse::validate_thumbnail_url;
    use std::time::{SystemTime, UNIX_EPOCH};

    pub(crate) fn account_response() -> Value {
        json!({"header":{"activeAccountHeaderRenderer":{"accountName":{"runs":[{"text":"Fixture account"}]}}}})
    }

    fn future_expiry() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 3600
    }

    fn player() -> Value {
        let expiry = future_expiry();
        json!({
            "playabilityStatus": {"status": "OK"},
            "videoDetails": {
                "videoId": "abcdefghijk",
                "title": "Fixture",
                "author": "Test",
                "lengthSeconds": "215",
                "thumbnail": {
                    "thumbnails": [
                        {"url": "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg", "width": 480}
                    ]
                }
            },
            "streamingData": {
                "adaptiveFormats": [
                    {"mimeType": "audio/webm; codecs=opus", "bitrate": 128000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=251&expire={expiry}")}
                ]
            }
        })
    }

    fn multi_quality_player() -> Value {
        let expiry = future_expiry();
        json!({
            "playabilityStatus": {"status": "OK"},
            "videoDetails": {"videoId": "abcdefghijk", "title": "Multi", "author": "Artist"},
            "streamingData": {
                "adaptiveFormats": [
                    {"mimeType": "video/mp4", "bitrate": 400000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=137&expire={expiry}")},
                    {"mimeType": "audio/webm; codecs=opus", "bitrate": 48000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=249&expire={expiry}")},
                    {"mimeType": "audio/mp4; codecs=mp4a", "bitrate": 128000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=140&expire={expiry}")},
                    {"mimeType": "audio/webm; codecs=opus", "bitrate": 128000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=250&expire={expiry}")},
                    {"mimeType": "audio/webm; codecs=opus", "bitrate": 256000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=251&expire={expiry}")},
                    {"mimeType": "audio/webm; codecs=opus", "bitrate": 900000, "url": format!("https://r1.googlevideo.com/videoplayback?itag=999&expire={expiry}")},
                    {"mimeType": "audio/webm; codecs=opus", "bitrate": 320000, "signatureCipher": "blocked", "url": format!("https://r1.googlevideo.com/videoplayback?itag=998&expire={expiry}")}
                ]
            }
        })
    }

    #[test]
    fn account_menu_must_contain_authenticated_account_details() {
        assert!(has_account_header(&account_response(), 0));
        assert!(has_account_header(
            &json!({"header":{"activeAccountHeaderRenderer":{"channelHandle":{"simpleText":"@listener"}}}}),
            0
        ));
        assert!(has_account_header(
            &json!({"header":{"activeAccountHeaderRenderer":{"email":{"runs":[{"text":"user@example.com"}]}}}}),
            0
        ));
        assert!(has_account_header(
            &json!({"header":{"googleAccountHeaderRenderer":{"name":{"simpleText":"Listener"}}}}),
            0
        ));
        assert!(has_account_header(
            &json!({"multiPageMenuRenderer":{"sections":[{"accountSectionListRenderer":{"contents":[{"accountItemRenderer":{"accountName":{"simpleText":"Listener"}}}]}}]}}),
            0
        ));
        assert!(has_account_header(
            &json!({"multiPageMenuRenderer":{"sections":[{"compactLinkRenderer":{"navigationEndpoint":{"signOutEndpoint":{}}}}]}}),
            0
        ));
        assert!(!has_account_header(
            &json!({"header":{"activeAccountHeaderRenderer":{}}}),
            0
        ));
        assert!(!has_account_header(&json!({"actions":[]}), 0));
    }

    #[test]
    fn stream_requires_playability_correct_video_and_a_direct_supported_audio_lease() {
        let stream =
            parse_stream_with_quality(player(), "abcdefghijk", AudioQuality::High, Some(IOS_UA))
                .unwrap();
        assert_eq!(stream.track.duration_text.as_deref(), Some("3:35"));
        assert_eq!(
            stream.track.thumbnail_url.as_deref(),
            Some("https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg")
        );
        assert_eq!(stream.media.user_agent(), Some(IOS_UA));
        let mut denied = player();
        denied["playabilityStatus"]["status"] = "LOGIN_REQUIRED".into();
        assert!(
            parse_stream_with_quality(denied, "abcdefghijk", AudioQuality::High, None).is_err()
        );
        assert!(
            parse_stream_with_quality(player(), "differentid", AudioQuality::High, None).is_err()
        );
        let mut cipher = player();
        cipher["streamingData"]["adaptiveFormats"][0]["signatureCipher"] = "unsupported".into();
        assert!(
            parse_stream_with_quality(cipher, "abcdefghijk", AudioQuality::High, None).is_err()
        );
    }

    #[test]
    fn quality_selection_picks_low_normal_and_high_direct_audio_bitrates() {
        let value = multi_quality_player();
        let formats = value["streamingData"]["adaptiveFormats"].as_array().unwrap();

        let low = select_audio_format(formats, AudioQuality::Low).unwrap();
        assert_eq!(low["bitrate"].as_u64(), Some(48_000));

        let normal = select_audio_format(formats, AudioQuality::Normal).unwrap();
        assert_eq!(normal["bitrate"].as_u64(), Some(128_000));
        assert!(normal["mimeType"].as_str().unwrap().starts_with("audio/webm"));

        let high = select_audio_format(formats, AudioQuality::High).unwrap();
        assert_eq!(high["bitrate"].as_u64(), Some(256_000));

        // Ensure all three parse cleanly into valid streams
        for q in [AudioQuality::Low, AudioQuality::Normal, AudioQuality::High] {
            let parsed = parse_stream_with_quality(value.clone(), "abcdefghijk", q, None).unwrap();
            assert_eq!(parsed.audio_ext, "webm");
        }
    }

    #[test]
    fn audio_ext_maps_webm_m4a_ogg_and_defaults_to_m4a() {
        assert_eq!(audio_ext_from_mime(Some("audio/webm; codecs=opus")), "webm");
        assert_eq!(audio_ext_from_mime(Some("audio/mp4; codecs=\"mp4a.40.2\"")), "m4a");
        assert_eq!(audio_ext_from_mime(Some("audio/ogg; codecs=opus")), "ogg");
        assert_eq!(audio_ext_from_mime(Some("AUDIO/WEBM")), "webm");
        assert_eq!(audio_ext_from_mime(Some("audio/unknown")), "m4a");
        assert_eq!(audio_ext_from_mime(None), "m4a");

        let expiry = future_expiry();
        for (mime, expected_ext) in [
            ("audio/mp4; codecs=\"mp4a.40.2\"", "m4a"),
            ("audio/webm; codecs=opus", "webm"),
            ("audio/ogg; codecs=opus", "ogg"),
        ] {
            let payload = json!({
                "playabilityStatus": {"status": "OK"},
                "videoDetails": {"videoId": "abcdefghijk", "title": "Ext", "author": "Artist"},
                "streamingData": {
                    "adaptiveFormats": [
                        {"mimeType": mime, "bitrate": 128000, "url": format!("https://r1.googlevideo.com/videoplayback?expire={expiry}")}
                    ]
                }
            });
            let stream =
                parse_stream_with_quality(payload, "abcdefghijk", AudioQuality::High, None)
                    .unwrap();
            assert_eq!(stream.audio_ext, expected_ext);
        }
    }

    #[test]
    fn ios_avplayer_selection_rejects_webm_and_prefers_mp4a_across_qualities() {
        let expiry = future_expiry();
        let make = |itag: u64, mime: &str, bitrate: u64| {
            json!({
                "itag": itag,
                "mimeType": mime,
                "bitrate": bitrate,
                "url": format!("https://r1.googlevideo.com/videoplayback?expire={expiry}&itag={itag}")
            })
        };
        let formats = vec![
            make(139, "audio/mp4; codecs=\"mp4a.40.5\"", 50_000),
            make(249, "audio/webm; codecs=\"opus\"", 50_000),
            make(250, "audio/webm; codecs=\"opus\"", 70_000),
            make(251, "audio/webm; codecs=\"opus\"", 130_000),
            make(140, "audio/mp4; codecs=\"mp4a.40.2\"", 131_000),
            make(999, "audio/mp4; codecs=\"ec-3\"", 131_000),
        ];

        let low = select_audio_format_inner(&formats, AudioQuality::Low, true).unwrap();
        assert_eq!(low["itag"].as_u64(), Some(139));
        let normal = select_audio_format_inner(&formats, AudioQuality::Normal, true).unwrap();
        assert_eq!(normal["itag"].as_u64(), Some(140));
        let high = select_audio_format_inner(&formats, AudioQuality::High, true).unwrap();
        assert_eq!(high["itag"].as_u64(), Some(140));

        // WebM-only list yields None for iOS AVPlayer, while non-iOS still picks WebM.
        let webm_only = vec![
            make(249, "audio/webm; codecs=\"opus\"", 50_000),
            make(251, "audio/webm; codecs=\"opus\"", 130_000),
        ];
        assert!(select_audio_format_inner(&webm_only, AudioQuality::High, true).is_none());
        assert_eq!(
            select_audio_format_inner(&webm_only, AudioQuality::High, false).unwrap()["itag"]
                .as_u64(),
            Some(251)
        );
    }

    #[test]
    fn ad_metadata_does_not_block_playable_direct_streams_but_drm_is_still_rejected() {
        for key in ["adPlacements", "playerAds", "adSlots"] {
            let mut with_ads = player();
            with_ads[key] = json!([{"adPlacementRenderer": {}}]);
            let parsed = parse_stream_with_quality(
                with_ads,
                "abcdefghijk",
                AudioQuality::High,
                Some(CHROME_UA),
            )
            .expect("Direct playable audio should succeed even when ad metadata arrays are present");
            assert_eq!(parsed.track.id, "abcdefghijk");
        }
        let mut drm = player();
        drm["streamingData"]["licenseInfos"] = json!([{}]);
        let err = parse_stream_with_quality(drm, "abcdefghijk", AudioQuality::High, None)
            .err()
            .expect("Expected DRM rejection");
        assert!(err.contains("protected player"));
    }

    #[test]
    fn bounded_search_only_collects_playable_track_identifiers_without_duplicates() {
        let item = json!({
            "musicTwoRowItemRenderer": {
                "title": {"runs": [{"text": "Track"}]},
                "subtitle": {"runs": [{"text": "Artist"}]},
                "navigationEndpoint": {"watchEndpoint": {"videoId": "abcdefghijk"}}
            }
        });
        let mut items = vec![item; 30];
        items.push(json!({
            "musicTwoRowItemRenderer": {
                "title": {"simpleText": "Album"},
                "navigationEndpoint": {"browseEndpoint": {"browseId": "MPREb_notatrack"}}
            }
        }));
        let mut tracks = Vec::new();
        collect_tracks(
            &json!({"items": items}),
            0,
            MAX_SEARCH_ITEMS,
            &mut HashSet::new(),
            &mut tracks,
        );
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].title, "Track");
        assert_eq!(tracks[0].artist, "Artist");
    }

    #[test]
    fn thumbnail_validator_only_allows_trusted_https_hosts() {
        assert_eq!(
            validate_thumbnail_url("https://lh3.googleusercontent.com/abc=w544-h544").as_deref(),
            Some("https://lh3.googleusercontent.com/abc=w544-h544")
        );
        assert_eq!(
            validate_thumbnail_url("https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg")
                .as_deref(),
            Some("https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg")
        );
        for bad in [
            "",
            "http://lh3.googleusercontent.com/insecure.jpg",
            "http://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
            "https://evil.lh3.googleusercontent.com/spoof.jpg",
            "https://lh3.googleusercontent.com.evil.example/spoof.jpg",
            "https://evil.example/pic.jpg",
            "https://user:pass@lh3.googleusercontent.com/pic.jpg",
            "https://lh3.googleusercontent.com:8443/pic.jpg",
            "https://lh3.googleusercontent.com/pic.jpg#frag",
            "javascript:alert(1)",
            "data:image/png;base64,AAAA",
            "https://127.0.0.1/pic.jpg",
        ] {
            assert!(
                validate_thumbnail_url(bad).is_none(),
                "Expected thumbnail URL to be rejected: {bad}"
            );
        }
    }

    #[test]
    fn id_and_browse_id_validators_reject_invalid_inputs() {
        assert!(valid_id("abcDEF_12-9"));
        assert!(!valid_id("short"));
        assert!(!valid_id("waytoolong123"));
        assert!(!valid_id("abc/def/ghi"));

        assert!(valid_browse_id("FEmusic_home"));
        assert!(valid_browse_id("MPREb_abc123-XYZ"));
        assert!(valid_browse_id("UC1234567890abcdef"));
        for bad in [
            "",
            "a",
            "../etc/passwd",
            "MPREb_123?foo=bar",
            "https://music.youtube.com",
            "id with space",
            &"x".repeat(129),
        ] {
            assert!(!valid_browse_id(bad), "Expected browse id rejection: {bad}");
        }
    }

    #[test]
    fn filtered_search_parses_songs_albums_artists_playlists_and_videos() {
        let songs_json = json!({
            "contents": [{
                "musicResponsiveListItemRenderer": {
                    "playlistItemData": {"videoId": "songid12345"},
                    "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                        {"url": "https://evil.example/bad.jpg", "width": 900},
                        {"url": "https://lh3.googleusercontent.com/small", "width": 60},
                        {"url": "https://lh3.googleusercontent.com/large", "width": 544}
                    ]}}},
                    "flexColumns": [
                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Midnight"}]}}},
                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [
                            {"text": "Synth Artist", "navigationEndpoint": {"browseEndpoint": {"browseId": "UCartist123", "browseEndpointContextSupportedConfigs": {"browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_ARTIST"}}}}},
                            {"text": " • "},
                            {"text": "Neon Album", "navigationEndpoint": {"browseEndpoint": {"browseId": "MPREb_album1", "browseEndpointContextSupportedConfigs": {"browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_ALBUM"}}}}},
                            {"text": " • "},
                            {"text": "4:12"}
                        ]}}}
                    ]
                }
            }]
        });
        let song_items = collect_search_items(&songs_json, SearchFilter::Songs);
        assert_eq!(song_items.len(), 1);
        assert_eq!(song_items[0].id.as_deref(), Some("songid12345"));
        assert_eq!(song_items[0].browse_id, None);
        assert_eq!(song_items[0].kind, "song");
        assert_eq!(
            song_items[0].thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/large")
        );

        let mut tracks = Vec::new();
        collect_tracks(&songs_json, 0, MAX_SEARCH_ITEMS, &mut HashSet::new(), &mut tracks);
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].artist, "Synth Artist");
        assert_eq!(tracks[0].album.as_deref(), Some("Neon Album"));
        assert_eq!(tracks[0].duration_text.as_deref(), Some("4:12"));
        assert_eq!(
            tracks[0].thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/large")
        );

        let album_json = json!({
            "contents": [{
                "musicResponsiveListItemRenderer": {
                    "navigationEndpoint": {
                        "browseEndpoint": {
                            "browseId": "MPREb_album01",
                            "browseEndpointContextSupportedConfigs": {
                                "browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_ALBUM"}
                            }
                        }
                    },
                    "flexColumns": [
                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Neon Album"}]}}},
                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Album • Synth Artist • 2024"}]}}}
                    ]
                }
            }]
        });
        let album_items = collect_search_items(&album_json, SearchFilter::Albums);
        assert_eq!(album_items.len(), 1);
        assert_eq!(album_items[0].id, None);
        assert_eq!(album_items[0].browse_id.as_deref(), Some("MPREb_album01"));
        assert_eq!(album_items[0].kind, "album");

        let video_items = collect_search_items(&songs_json, SearchFilter::Videos);
        assert_eq!(video_items.len(), 1);
        assert_eq!(video_items[0].kind, "video");
    }

    #[test]
    fn home_feed_parser_bounds_sections_items_and_depth() {
        let item_song = |i: usize| {
            json!({
                "musicTwoRowItemRenderer": {
                    "title": {"runs": [{"text": format!("Song {i}")}]},
                    "subtitle": {"runs": [{"text": "Artist"}]},
                    "navigationEndpoint": {"watchEndpoint": {"videoId": format!("vid000000{i:02}")}},
                    "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                        {"url": "https://i.ytimg.com/vi/abc/hqdefault.jpg", "width": 320}
                    ]}}}
                }
            })
        };
        let mut shelves = Vec::new();
        for s in 0..16 {
            let contents: Vec<Value> = (0..25).map(item_song).collect();
            shelves.push(json!({
                "musicCarouselShelfRenderer": {
                    "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": format!("Section {s}")}]}}},
                    "contents": contents
                }
            }));
        }
        let feed = parse_home_feed(&json!({"contents": shelves}));
        assert_eq!(feed.sections.len(), 12);
        assert_eq!(feed.sections[0].title, "Section 0");
        assert_eq!(feed.sections[0].items.len(), 20);
        assert_eq!(feed.sections[0].items[0].kind, "song");

        // Deeply nested JSON beyond MAX_DEPTH must safely yield empty without stack overflow
        let mut deep = json!({
            "musicCarouselShelfRenderer": {
                "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Too Deep"}]}}},
                "contents": [item_song(1)]
            }
        });
        for _ in 0..30 {
            deep = json!({"wrap": deep});
        }
        assert!(parse_home_feed(&deep).sections.is_empty());
    }

    #[test]
    fn album_and_artist_detail_parsers_extract_headers_tracks_and_albums() {
        let album_resp = json!({
            "header": {
                "musicResponsiveHeaderRenderer": {
                    "title": {"runs": [{"text": "Discovery"}]},
                    "straplineTextOne": {"runs": [{"text": "Daft Artist"}]},
                    "subtitle": {"runs": [{"text": "Album"}, {"text": " • "}, {"text": "2001"}]},
                    "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                        {"url": "https://lh3.googleusercontent.com/cover", "width": 544}
                    ]}}}
                }
            },
            "contents": [{
                "musicResponsiveListItemRenderer": {
                    "playlistItemData": {"videoId": "track000001"},
                    "flexColumns": [
                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "One More Time"}]}}}
                    ],
                    "fixedColumns": [
                        {"musicResponsiveListItemFixedColumnRenderer": {"text": {"runs": [{"text": "5:20"}]}}}
                    ]
                }
            }]
        });
        let album = parse_album_detail(&album_resp, "MPREb_discovery").unwrap();
        assert_eq!(album.id, "MPREb_discovery");
        assert_eq!(album.title, "Discovery");
        assert_eq!(album.artist, "Daft Artist");
        assert_eq!(album.year.as_deref(), Some("2001"));
        assert_eq!(album.tracks.len(), 1);
        assert_eq!(album.tracks[0].album.as_deref(), Some("Discovery"));
        assert_eq!(album.tracks[0].artist, "Daft Artist");
        assert_eq!(album.tracks[0].duration_text.as_deref(), Some("5:20"));
        assert_eq!(
            album.tracks[0].thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/cover")
        );

        let artist_resp = json!({
            "header": {
                "musicImmersiveHeaderRenderer": {
                    "title": {"runs": [{"text": "Daft Artist"}]},
                    "description": {"runs": [{"text": "Electronic duo."}]},
                    "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                        {"url": "https://lh3.googleusercontent.com/artist", "width": 800}
                    ]}}}
                }
            },
            "contents": {
                "songs": [{
                    "musicResponsiveListItemRenderer": {
                        "playlistItemData": {"videoId": "track000002"},
                        "flexColumns": [
                            {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Aerodynamic"}]}}}
                        ]
                    }
                }],
                "albums": [{
                    "musicTwoRowItemRenderer": {
                        "title": {"runs": [{"text": "Homework"}]},
                        "subtitle": {"runs": [{"text": "1997"}]},
                        "navigationEndpoint": {"browseEndpoint": {"browseId": "MPREb_homework"}}
                    }
                }]
            }
        });
        let artist = parse_artist_detail(&artist_resp, "UCdaftartist01").unwrap();
        assert_eq!(artist.name, "Daft Artist");
        assert_eq!(artist.description, "Electronic duo.");
        assert_eq!(artist.top_tracks.len(), 1);
        assert_eq!(artist.top_tracks[0].artist, "Daft Artist");
        assert_eq!(artist.albums.len(), 1);
        assert_eq!(artist.albums[0].browse_id.as_deref(), Some("MPREb_homework"));
        assert_eq!(artist.albums[0].kind, "album");
    }

    #[test]
    fn lyrics_parsers_support_synced_and_plain_youtube_music_responses() {
        let next_resp = json!({
            "tabs": [
                {"tabRenderer": {"title": "Up next", "selected": true}},
                {"tabRenderer": {
                    "title": "Lyrics",
                    "endpoint": {
                        "browseEndpoint": {
                            "browseId": "MPLYt_fixture_01",
                            "browseEndpointContextSupportedConfigs": {
                                "browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_TRACK_LYRICS"}
                            }
                        }
                    }
                }}
            ]
        });
        assert_eq!(
            find_lyrics_browse_id(&next_resp, 0).as_deref(),
            Some("MPLYt_fixture_01")
        );

        let synced_resp = json!({
            "contents": {
                "timedLyricsModel": {
                    "sourceMessage": "Source: Musixmatch",
                    "timedLyricsData": [
                        {"lyricLine": "First line", "cueRange": {"startTimeMilliseconds": "1200"}},
                        {"lyricLine": "Second line", "cueRange": {"startTimeMilliseconds": 4500}}
                    ]
                }
            }
        });
        let synced = parse_lyrics(&synced_resp).unwrap();
        assert!(synced.synced);
        assert_eq!(synced.source, "Musixmatch");
        assert_eq!(synced.lines.len(), 2);
        assert_eq!(synced.lines[0].start_ms, Some(1200));
        assert_eq!(synced.lines[1].start_ms, Some(4500));
        assert_eq!(synced.plain, "First line\nSecond line");

        let plain_resp = json!({
            "contents": {
                "musicDescriptionShelfRenderer": {
                    "description": {"runs": [{"text": "Line A\nLine B"}]},
                    "footer": {"runs": [{"text": "Source: LyricFind"}]}
                }
            }
        });
        let plain = parse_lyrics(&plain_resp).unwrap();
        assert!(!plain.synced);
        assert_eq!(plain.source, "LyricFind");
        assert_eq!(plain.lines.len(), 2);
        assert_eq!(plain.lines[0].start_ms, None);
        assert_eq!(plain.plain, "Line A\nLine B");

        assert!(parse_lyrics(&json!({"contents": {}})).is_err());

        // A generic description shelf (artist bio, video description or notice)
        // must not be shown as lyrics.
        let unrelated_shelf = json!({
            "contents": {
                "musicDescriptionShelfRenderer": {
                    "description": {"runs": [{"text": "Electronic duo from London."}]},
                    "footer": {"runs": [{"text": "Source: Wikipedia"}]}
                }
            }
        });
        assert!(parse_lyrics(&unrelated_shelf).is_err());
    }

    #[test]
    fn music_track_serde_remains_backward_compatible_with_minimal_json() {
        let old_json = r#"{"id":"abcdefghijk","title":"Classic","artist":"Singer"}"#;
        let parsed: MusicTrack = serde_json::from_str(old_json).unwrap();
        assert_eq!(parsed.id, "abcdefghijk");
        assert_eq!(parsed.album, None);
        assert_eq!(parsed.duration_text, None);
        assert_eq!(parsed.thumbnail_url, None);

        assert_eq!(
            serde_json::to_string(&SearchFilter::Albums).unwrap(),
            "\"albums\""
        );
        assert_eq!(
            serde_json::to_string(&AudioQuality::Normal).unwrap(),
            "\"normal\""
        );
        assert_eq!("songs".parse::<SearchFilter>().unwrap(), SearchFilter::Songs);
        assert_eq!("VIDEOS".parse::<SearchFilter>().unwrap(), SearchFilter::Videos);
        assert!("invalid".parse::<SearchFilter>().is_err());
        assert_eq!("low".parse::<AudioQuality>().unwrap(), AudioQuality::Low);
        assert_eq!("normal".parse::<AudioQuality>().unwrap(), AudioQuality::Normal);
        assert_eq!("HIGH".parse::<AudioQuality>().unwrap(), AudioQuality::High);
        assert!("lossless".parse::<AudioQuality>().is_err());
    }

    #[test]
    fn album_and_artist_parsers_fail_cleanly_when_header_missing() {
        assert!(parse_album_detail(&json!({"contents": []}), "MPREb_empty").is_err());
        assert!(parse_artist_detail(&json!({"contents": []}), "UCempty00001").is_err());
        let empty_title = json!({"header": {"musicDetailHeaderRenderer": {"title": {"runs": []}}}});
        assert!(parse_album_detail(&empty_title, "MPREb_empty").is_err());
        assert!(parse_artist_detail(&empty_title, "UCempty00001").is_err());
    }

    #[test]
    fn liked_playlists_and_liked_videos_parse_realistic_youtube_music_payloads() {
        let playlists_payload = json!({
            "contents": {
                "singleColumnBrowseResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "gridRenderer": {
                                            "items": [
                                                {
                                                    "musicTwoRowItemRenderer": {
                                                        "title": {"runs": [{"text": "New playlist"}]},
                                                        "navigationEndpoint": {"createPlaylistEndpoint": {}}
                                                    }
                                                },
                                                {
                                                    "musicTwoRowItemRenderer": {
                                                        "title": {"runs": [{"text": "Liked Music"}]},
                                                        "subtitle": {"runs": [{"text": "Auto playlist"}]},
                                                        "navigationEndpoint": {
                                                            "browseEndpoint": {
                                                                "browseId": "VLLM",
                                                                "browseEndpointContextSupportedConfigs": {
                                                                    "browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_PLAYLIST"}
                                                                }
                                                            }
                                                        },
                                                        "thumbnailRenderer": {
                                                            "musicThumbnailRenderer": {
                                                                "thumbnail": {"thumbnails": [
                                                                    {"url": "https://lh3.googleusercontent.com/liked_thumb", "width": 544}
                                                                ]}
                                                            }
                                                        },
                                                        "thumbnailOverlay": {
                                                            "musicItemThumbnailOverlayRenderer": {
                                                                "content": {
                                                                    "musicPlayButtonRenderer": {
                                                                        "playNavigationEndpoint": {
                                                                            "watchEndpoint": {"videoId": "overlay1234", "playlistId": "LM"}
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        }
                                                    }
                                                },
                                                {
                                                    "musicTwoRowItemRenderer": {
                                                        "title": {"runs": [{"text": "Late Night Coding"}]},
                                                        "subtitle": {"runs": [{"text": "Playlist"}, {"text": " • "}, {"text": "Listener"}, {"text": " • "}, {"text": "24 songs"}]},
                                                        "navigationEndpoint": {
                                                            "browseEndpoint": {
                                                                "browseId": "VLPLabc123456",
                                                                "browseEndpointContextSupportedConfigs": {
                                                                    "browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_PLAYLIST"}
                                                                }
                                                            }
                                                        },
                                                        "thumbnailRenderer": {
                                                            "musicThumbnailRenderer": {
                                                                "thumbnail": {"thumbnails": [
                                                                    {"url": "https://i.ytimg.com/vi/plthumb/hqdefault.jpg", "width": 480}
                                                                ]}
                                                            }
                                                        }
                                                    }
                                                }
                                            ]
                                        }
                                    }, {
                                        "musicShelfRenderer": {
                                            "contents": [{
                                                "musicResponsiveListItemRenderer": {
                                                    "navigationEndpoint": {
                                                        "browseEndpoint": {
                                                            "browseId": "MPREb_saved_album",
                                                            "browseEndpointContextSupportedConfigs": {
                                                                "browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_ALBUM"}
                                                            }
                                                        }
                                                    },
                                                    "thumbnail": {
                                                        "musicThumbnailRenderer": {
                                                            "thumbnail": {"thumbnails": [
                                                                {"url": "https://lh3.googleusercontent.com/album_list", "width": 226}
                                                            ]}
                                                        }
                                                    },
                                                    "flexColumns": [
                                                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Saved Album"}]}}},
                                                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Album • Artist"}]}}}
                                                    ]
                                                }
                                            }]
                                        }
                                    }]
                                }
                            }
                        }
                    }]
                }
            }
        });
        let playlists = parse_library_section(&playlists_payload, "playlists");
        assert!(playlists.tracks.is_empty());
        assert_eq!(playlists.collections.len(), 3);
        assert_eq!(playlists.collections[0].browse_id.as_deref(), Some("VLLM"));
        assert_eq!(playlists.collections[0].title, "Liked Music");
        assert_eq!(playlists.collections[0].subtitle, "Auto playlist");
        assert_eq!(
            playlists.collections[0].thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/liked_thumb")
        );
        assert_eq!(playlists.collections[1].browse_id.as_deref(), Some("VLPLabc123456"));
        assert_eq!(playlists.collections[1].title, "Late Night Coding");
        assert_eq!(
            playlists.collections[1].thumbnail_url.as_deref(),
            Some("https://i.ytimg.com/vi/plthumb/hqdefault.jpg")
        );
        assert_eq!(playlists.collections[2].browse_id.as_deref(), Some("MPREb_saved_album"));
        assert_eq!(playlists.collections[2].title, "Saved Album");

        // FEmusic_liked_videos with musicPlaylistShelfRenderer
        let likes_payload = json!({
            "contents": {
                "singleColumnBrowseResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "musicPlaylistShelfRenderer": {
                                            "playlistId": "LM",
                                            "contents": [{
                                                "musicResponsiveListItemRenderer": {
                                                    "playlistItemData": {"videoId": "liked000001"},
                                                    "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                                                        {"url": "https://lh3.googleusercontent.com/liked_song", "width": 544}
                                                    ]}}},
                                                    "flexColumns": [
                                                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Favorite Song"}]}}},
                                                        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Favorite Artist"}]}}}
                                                    ],
                                                    "fixedColumns": [
                                                        {"musicResponsiveListItemFixedColumnRenderer": {"text": {"runs": [{"text": "3:45"}]}}}
                                                    ]
                                                }
                                            }]
                                        }
                                    }]
                                }
                            }
                        }
                    }]
                }
            }
        });
        let likes = parse_library_section(&likes_payload, "likes");
        assert_eq!(likes.tracks.len(), 1);
        assert_eq!(likes.tracks[0].id, "liked000001");
        assert_eq!(likes.tracks[0].title, "Favorite Song");
        assert_eq!(likes.tracks[0].artist, "Favorite Artist");
        assert_eq!(likes.tracks[0].duration_text.as_deref(), Some("3:45"));

        // Browsing FEmusic_liked_videos via parse_album_detail works even without a detail header
        let likes_detail = parse_album_detail(&likes_payload, "FEmusic_liked_videos").unwrap();
        assert_eq!(likes_detail.title, "Liked Music");
        assert_eq!(likes_detail.tracks.len(), 1);
        assert_eq!(
            likes_detail.thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/liked_song")
        );
    }

    #[test]
    fn playlist_detail_and_home_quick_picks_parse_real_youtube_music_shapes() {
        // User-owned playlist with musicEditablePlaylistDetailHeaderRenderer + musicPlaylistShelfRenderer
        let playlist_resp = json!({
            "contents": {
                "twoColumnBrowseResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "musicEditablePlaylistDetailHeaderRenderer": {
                                            "header": {
                                                "musicResponsiveHeaderRenderer": {
                                                    "title": {"runs": [{"text": "Synthwave Focus"}]},
                                                    "straplineTextOne": {"runs": [{"text": "My Channel"}]},
                                                    "subtitle": {"runs": [{"text": "Playlist"}, {"text": " • "}, {"text": "2025"}]},
                                                    "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                                                        {"url": "https://lh3.googleusercontent.com/pl_cover", "width": 544}
                                                    ]}}}
                                                }
                                            }
                                        }
                                    }]
                                }
                            }
                        }
                    }],
                    "secondaryContents": {
                        "sectionListRenderer": {
                            "contents": [{
                                "musicPlaylistShelfRenderer": {
                                    "contents": [{
                                        "musicResponsiveListItemRenderer": {
                                            "playlistItemData": {"videoId": "pltrack0001"},
                                            "flexColumns": [
                                                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Turbo Killer"}]}}},
                                                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Carpenter Brut"}]}}},
                                                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Trilogy"}]}}}
                                            ],
                                            "fixedColumns": [
                                                {"musicResponsiveListItemFixedColumnRenderer": {"text": {"runs": [{"text": "3:28"}]}}}
                                            ]
                                        }
                                    }]
                                }
                            }]
                        }
                    }
                }
            }
        });
        let pl = parse_album_detail(&playlist_resp, "VLPLsynth01").unwrap();
        assert_eq!(pl.id, "VLPLsynth01");
        assert_eq!(pl.title, "Synthwave Focus");
        assert_eq!(pl.artist, "My Channel");
        assert_eq!(pl.year.as_deref(), Some("2025"));
        assert_eq!(pl.tracks.len(), 1);
        assert_eq!(pl.tracks[0].title, "Turbo Killer");
        assert_eq!(pl.tracks[0].artist, "Carpenter Brut");
        assert_eq!(pl.tracks[0].album.as_deref(), Some("Trilogy"));
        assert_eq!(pl.tracks[0].duration_text.as_deref(), Some("3:28"));

        // Realistic FEmusic_home with Quick Picks (musicResponsiveListItemRenderer) + Playlists (musicTwoRowItemRenderer)
        let home_resp = json!({
            "contents": {
                "singleColumnBrowseResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [
                                        {
                                            "musicCarouselShelfRenderer": {
                                                "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Quick picks"}]}}},
                                                "contents": [{
                                                    "musicResponsiveListItemRenderer": {
                                                        "playlistItemData": {"videoId": "qp000000001"},
                                                        "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                                                            {"url": "https://lh3.googleusercontent.com/qp_thumb", "width": 226}
                                                        ]}}},
                                                        "flexColumns": [
                                                            {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "Resonance"}]}}},
                                                            {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "HOME"}]}}}
                                                        ]
                                                    }
                                                }]
                                            }
                                        },
                                        {
                                            "musicCarouselShelfRenderer": {
                                                "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Mixed for you"}]}}},
                                                "contents": [{
                                                    "musicTwoRowItemRenderer": {
                                                        "title": {"runs": [{"text": "My Supermix"}]},
                                                        "subtitle": {"runs": [{"text": "Kavinsky, HOME, Daft Punk"}]},
                                                        "navigationEndpoint": {
                                                            "browseEndpoint": {
                                                                "browseId": "VLRDCLAK5uy_mix01",
                                                                "browseEndpointContextSupportedConfigs": {
                                                                    "browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_PLAYLIST"}
                                                                }
                                                            }
                                                        },
                                                        "thumbnailRenderer": {
                                                            "musicThumbnailRenderer": {
                                                                "thumbnail": {"thumbnails": [
                                                                    {"url": "https://lh3.googleusercontent.com/mix_thumb", "width": 544}
                                                                ]}
                                                            }
                                                        },
                                                        "thumbnailOverlay": {
                                                            "musicItemThumbnailOverlayRenderer": {
                                                                "content": {
                                                                    "musicPlayButtonRenderer": {
                                                                        "playNavigationEndpoint": {
                                                                            "watchEndpoint": {"videoId": "mixseed0001"}
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        }
                                                    }
                                                }]
                                            }
                                        }
                                    ]
                                }
                            }
                        }
                    }]
                }
            }
        });
        let home = parse_home_feed(&home_resp);
        assert_eq!(home.sections.len(), 2);
        assert_eq!(home.sections[0].title, "Quick picks");
        assert_eq!(home.sections[0].items.len(), 1);
        assert_eq!(home.sections[0].items[0].kind, "song");
        assert_eq!(home.sections[0].items[0].id.as_deref(), Some("qp000000001"));
        assert_eq!(
            home.sections[0].items[0].thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/qp_thumb")
        );

        assert_eq!(home.sections[1].title, "Mixed for you");
        assert_eq!(home.sections[1].items.len(), 1);
        assert_eq!(home.sections[1].items[0].kind, "playlist");
        assert_eq!(home.sections[1].items[0].id, None);
        assert_eq!(
            home.sections[1].items[0].browse_id.as_deref(),
            Some("VLRDCLAK5uy_mix01")
        );
        assert_eq!(
            home.sections[1].items[0].thumbnail_url.as_deref(),
            Some("https://lh3.googleusercontent.com/mix_thumb")
        );
    }

    #[test]
    fn extract_thumbnail_automatically_upscales_lh3_size_parameters() {
        let with_p_crop = json!({
            "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                {"url": "https://lh3.googleusercontent.com/art1=w60-h60-p-l90-rj", "width": 60},
                {"url": "https://lh3.googleusercontent.com/art1=w120-h120-p-l90-rj", "width": 120}
            ]}}}
        });
        assert_eq!(
            extract_thumbnail(&with_p_crop).as_deref(),
            Some("https://lh3.googleusercontent.com/art1=w544-h544-p-l90-rj")
        );

        let with_s_param = json!({
            "thumbnail": {"thumbnails": [
                {"url": "https://lh3.googleusercontent.com/art2=s120-c", "width": 120}
            ]}
        });
        assert_eq!(
            extract_thumbnail(&with_s_param).as_deref(),
            Some("https://lh3.googleusercontent.com/art2=w544-h544-c-l90-rj")
        );
    }
}
