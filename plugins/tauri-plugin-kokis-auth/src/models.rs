use serde::{Deserialize, Serialize};
use std::fmt;
use tauri::Url;
use zeroize::Zeroize;

pub const MAX_SECRET_KEY_LEN: usize = 128;
pub const MAX_SECRET_VALUE_BYTES: usize = 16_384;
pub const MAX_EXPORT_NAME_BYTES: usize = 255;

const MAX_LOGIN_START_URL_LEN: usize = 2048;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretKeyRequest {
    pub key: String,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretWriteRequest {
    pub key: String,
    pub value: String,
}

impl fmt::Debug for SecretWriteRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretWriteRequest")
            .field("key", &self.key)
            .field("value", &"<redacted>")
            .finish()
    }
}

impl Zeroize for SecretWriteRequest {
    fn zeroize(&mut self) {
        self.key.zeroize();
        self.value.zeroize();
    }
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SecretReadResponse {
    #[serde(default)]
    pub value: Option<String>,
}

impl fmt::Debug for SecretReadResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretReadResponse")
            .field("value", &self.value.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

impl Zeroize for SecretReadResponse {
    fn zeroize(&mut self) {
        if let Some(value) = &mut self.value {
            value.zeroize();
        }
        self.value = None;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BeginLoginRequest {
    pub url: String,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CookiePair {
    pub name: String,
    pub value: String,
}

impl fmt::Debug for CookiePair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CookiePair")
            .field("name", &self.name)
            .field("value", &"<redacted>")
            .finish()
    }
}

impl Zeroize for CookiePair {
    fn zeroize(&mut self) {
        self.name.zeroize();
        self.value.zeroize();
    }
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedCookiesResponse {
    #[serde(default)]
    pub music_cookies: Vec<CookiePair>,
    #[serde(default)]
    pub youtube_cookies: Vec<CookiePair>,
}

impl fmt::Debug for ExtractedCookiesResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ExtractedCookiesResponse")
            .field("music_cookies_count", &self.music_cookies.len())
            .field("youtube_cookies_count", &self.youtube_cookies.len())
            .finish()
    }
}

impl Zeroize for ExtractedCookiesResponse {
    fn zeroize(&mut self) {
        for cookie in &mut self.music_cookies {
            cookie.zeroize();
        }
        self.music_cookies.clear();
        for cookie in &mut self.youtube_cookies {
            cookie.zeroize();
        }
        self.youtube_cookies.clear();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloseLoginRequest {
    #[serde(default)]
    pub clear_cookies: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportFileRequest {
    pub source_path: String,
    pub suggested_name: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportFileResponse {
    #[serde(default)]
    pub exported: bool,
    #[serde(default)]
    pub display_path: Option<String>,
}

/// Signal emitted when the isolated native login sheet detects settled YouTube Music
/// session cookies. Never carries cookies or tokens.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LoginReadyEvent {
    #[serde(default)]
    pub ready: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EmptyRequest {}

fn default_ack_ok() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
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

/// Validates a secure storage key: non-empty ASCII `[A-Za-z0-9._-]`, at most 128 bytes.
pub fn validate_secret_key(key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > MAX_SECRET_KEY_LEN {
        return Err(format!(
            "Secret key length must be between 1 and {MAX_SECRET_KEY_LEN} bytes"
        ));
    }
    if !key
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err("Secret key may only contain ASCII [A-Za-z0-9._-]".into());
    }
    Ok(())
}

/// Validates a secret value: at most 16 KiB UTF-8 and containing no NUL bytes.
pub fn validate_secret_value(value: &str) -> Result<(), String> {
    if value.len() > MAX_SECRET_VALUE_BYTES {
        return Err(format!(
            "Secret value exceeds maximum size of {MAX_SECRET_VALUE_BYTES} bytes"
        ));
    }
    if value.as_bytes().contains(&0) {
        return Err("Secret value must not contain NUL bytes".into());
    }
    Ok(())
}

/// Validates the initial URL passed to the isolated native login sheet:
/// strictly HTTPS on `music.youtube.com`, or `accounts.google.com/ServiceLogin`,
/// with no userinfo and no non-default port.
pub fn validate_login_start_url(url: &str) -> Result<(), String> {
    if url.is_empty() || url.len() > MAX_LOGIN_START_URL_LEN {
        return Err("Invalid login start URL length".into());
    }
    if url
        .bytes()
        .any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
    {
        return Err("Login start URL must not contain control or whitespace characters".into());
    }
    let parsed = Url::parse(url).map_err(|_| "Invalid login start URL".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Login start URL must use https".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Login start URL must not contain credentials".into());
    }
    if parsed.port().is_some() {
        return Err("Login start URL must use the default HTTPS port".into());
    }
    let Some(host) = parsed.host_str() else {
        return Err("Login start URL is missing a host".into());
    };
    let is_music = host.eq_ignore_ascii_case("music.youtube.com");
    let is_google_service_login =
        host.eq_ignore_ascii_case("accounts.google.com") && parsed.path() == "/ServiceLogin";
    if !is_music && !is_google_service_login {
        return Err(
            "Login start URL must be music.youtube.com or accounts.google.com/ServiceLogin".into(),
        );
    }
    Ok(())
}

/// Validates a suggested filename for native file export:
/// non-empty, `<= 255` UTF-8 bytes, no `/`, `\`, `..`, standalone `.`, or control chars.
pub fn validate_export_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.trim().is_empty() || name.len() > MAX_EXPORT_NAME_BYTES {
        return Err(format!(
            "Export filename must be non-empty and at most {MAX_EXPORT_NAME_BYTES} bytes"
        ));
    }
    if name == "." || name.contains("..") {
        return Err("Export filename must not contain path traversal sequences".into());
    }
    if name.contains('/') || name.contains('\\') {
        return Err("Export filename must not contain path separators".into());
    }
    if name.chars().any(char::is_control) {
        return Err("Export filename must not contain control characters".into());
    }
    Ok(())
}
