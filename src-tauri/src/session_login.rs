//! Temporary account-login window only. Cookies remain in Rust and are committed
//! to the OS keystore only after Music account verification. No site script injection.
mod shared {
    use std::collections::HashSet;

    pub(super) const MUSIC: &str = "https://music.youtube.com/";
    pub(super) const MAX_COOKIE_HEADER_BYTES: usize = 16_384;

    pub(super) const AUTH_SIGNING_COOKIES: &[&str] = &[
        "SAPISID",
        "__Secure-3PAPISID",
        "__Secure-1PAPISID",
    ];
    pub(super) const SESSION_IDENTITY_COOKIES: &[&str] = &["SID", "__Secure-3PSID", "__Secure-1PSID"];
    #[cfg_attr(all(any(target_os = "android", target_os = "ios"), not(test)), allow(dead_code))]
    pub(super) const SETTLED_SESSION_COOKIES: &[&str] = &[
        "LOGIN_INFO",
        "SIDCC",
        "__Secure-1PSIDTS",
        "__Secure-3PSIDTS",
    ];
    pub(super) const PRIORITY_SESSION_COOKIES: &[&str] = &[
        "SAPISID",
        "__Secure-3PAPISID",
        "__Secure-1PAPISID",
        "SID",
        "__Secure-3PSID",
        "__Secure-1PSID",
        "HSID",
        "SSID",
        "APISID",
        "SIDCC",
        "__Secure-3PSIDCC",
        "__Secure-1PSIDCC",
        "__Secure-3PSIDTS",
        "__Secure-1PSIDTS",
        "__Secure-1PSIDRTS",
        "__Secure-3PSIDRTS",
        "__Secure-YNID",
        "OSID",
        "__Secure-OSID",
        "__Secure-ROLLOUT_TOKEN",
        "__Secure-YEC",
        "LOGIN_INFO",
        "YSC",
        "VISITOR_INFO1_LIVE",
        "VISITOR_PRIVACY_METADATA",
        "PREF",
        "SOCS",
        "CONSENT",
    ];

    pub(super) fn valid_cookie_part(part: &str) -> bool {
        part.is_ascii() && !part.bytes().any(|b| b.is_ascii_control())
    }

    pub(super) fn build_cookie_header<'a>(
        primary: impl IntoIterator<Item = (&'a str, &'a str)>,
        fallback: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> String {
        let mut seen = HashSet::new();
        let mut pairs: Vec<(&'a str, &'a str)> = Vec::new();
        for (name, value) in primary.into_iter().chain(fallback) {
            if name.is_empty()
                || !valid_cookie_part(name)
                || !valid_cookie_part(value)
                || !seen.insert(name)
            {
                continue;
            }
            pairs.push((name, value));
        }

        let full = pairs
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("; ");
        if full.len() <= MAX_COOKIE_HEADER_BYTES {
            return full;
        }

        let mut prioritized = Vec::new();
        let mut rest = Vec::new();
        for pair in pairs {
            if PRIORITY_SESSION_COOKIES.contains(&pair.0) {
                prioritized.push(pair);
            } else {
                rest.push(pair);
            }
        }

        let mut out = String::new();
        for (name, value) in prioritized.into_iter().chain(rest) {
            let entry_len = name.len() + 1 + value.len();
            let sep_len = if out.is_empty() { 0 } else { 2 };
            if out.len() + sep_len + entry_len > MAX_COOKIE_HEADER_BYTES {
                continue;
            }
            if !out.is_empty() {
                out.push_str("; ");
            }
            out.push_str(name);
            out.push('=');
            out.push_str(value);
        }
        out
    }

    #[cfg(test)]
    pub(super) fn has_auth_signing_cookie<'a>(
        cookies: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> bool {
        cookies
            .into_iter()
            .any(|(name, value)| AUTH_SIGNING_COOKIES.contains(&name) && !value.is_empty())
    }

    pub(super) fn has_complete_session_cookies<'a>(
        cookies: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> bool {
        let mut has_signing = false;
        let mut has_identity = false;
        for (name, value) in cookies {
            if value.is_empty() {
                continue;
            }
            if AUTH_SIGNING_COOKIES.contains(&name) {
                has_signing = true;
            }
            if SESSION_IDENTITY_COOKIES.contains(&name) {
                has_identity = true;
            }
            if has_signing && has_identity {
                return true;
            }
        }
        false
    }

    #[cfg_attr(all(any(target_os = "android", target_os = "ios"), not(test)), allow(dead_code))]
    pub(super) fn has_settled_session_cookies<'a>(
        cookies: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> bool {
        let mut has_signing = false;
        let mut has_identity = false;
        let mut has_settled = false;
        for (name, value) in cookies {
            if value.is_empty() {
                continue;
            }
            if AUTH_SIGNING_COOKIES.contains(&name) {
                has_signing = true;
            }
            if SESSION_IDENTITY_COOKIES.contains(&name) {
                has_identity = true;
            }
            if SETTLED_SESSION_COOKIES.contains(&name) {
                has_settled = true;
            }
            if has_signing && has_identity && has_settled {
                return true;
            }
        }
        false
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn cookie_header_deduplicates_and_prioritizes_session_cookies_within_limit() {
            let header = build_cookie_header(
                [("SAPISID", "primary_sig"), ("PREF", "tz=UTC")],
                [("SAPISID", "fallback_sig"), ("SID", "sid_val")],
            );
            assert_eq!(header, "SAPISID=primary_sig; PREF=tz=UTC; SID=sid_val");
            assert!(has_auth_signing_cookie([("SAPISID", "primary_sig")]));
            assert!(has_auth_signing_cookie([("__Secure-3PAPISID", "sig")]));
            assert!(has_auth_signing_cookie([("__Secure-1PAPISID", "sig")]));
            assert!(!has_auth_signing_cookie([("SAPISID", ""), ("PREF", "x")]));
            assert!(has_complete_session_cookies([
                ("SAPISID", "primary_sig"),
                ("__Secure-3PSID", "sid_val"),
            ]));
            assert!(!has_complete_session_cookies([("SAPISID", "primary_sig")]));
            assert!(!has_complete_session_cookies([("__Secure-3PSID", "sid_val")]));

            // Reject non-ASCII or ASCII control characters in cookie names/values.
            let filtered = build_cookie_header(
                [
                    ("BAD\r\nNAME", "val"),
                    ("GOOD", "bad\nval"),
                    ("NONASCII", "café"),
                    ("SAPISID", "clean_sig"),
                ],
                [("SID", "clean_sid")],
            );
            assert_eq!(filtered, "SAPISID=clean_sig; SID=clean_sid");

            let bloat = "x".repeat(6000);
            let oversized = build_cookie_header(
                [
                    ("BLOAT_A", bloat.as_str()),
                    ("BLOAT_B", bloat.as_str()),
                    ("BLOAT_C", bloat.as_str()),
                    ("SAPISID", "must_keep"),
                    ("__Secure-3PSID", "also_keep"),
                    ("__Secure-ROLLOUT_TOKEN", "rollout_keep"),
                ],
                [("LOGIN_INFO", "login_keep")],
            );
            assert!(oversized.len() <= MAX_COOKIE_HEADER_BYTES);
            assert!(oversized.contains("SAPISID=must_keep"));
            assert!(oversized.contains("__Secure-3PSID=also_keep"));
            assert!(oversized.contains("__Secure-ROLLOUT_TOKEN=rollout_keep"));
            assert!(oversized.contains("LOGIN_INFO=login_keep"));
        }

        #[test]
        fn settled_session_cookies_detection() {
            assert!(has_settled_session_cookies([
                ("SAPISID", "sig"),
                ("__Secure-3PSID", "sid"),
                ("LOGIN_INFO", "info"),
            ]));
            assert!(has_settled_session_cookies([
                ("__Secure-1PAPISID", "sig"),
                ("SID", "sid"),
                ("__Secure-1PSIDTS", "ts"),
            ]));
            assert!(has_settled_session_cookies([
                ("SAPISID", "sig"),
                ("SID", "sid"),
                ("SIDCC", "cc"),
            ]));
            assert!(!has_settled_session_cookies([
                ("SAPISID", "sig"),
                ("__Secure-3PSID", "sid"),
            ]));
            assert!(!has_settled_session_cookies([
                ("SAPISID", "sig"),
                ("SID", "sid"),
                ("LOGIN_INFO", ""),
            ]));
        }
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    use super::shared::{
        build_cookie_header, has_complete_session_cookies, has_settled_session_cookies, MUSIC,
    };
    use std::path::PathBuf;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use std::time::Duration;
    use tauri::{webview::PageLoadEvent, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const YOUTUBE: &str = "https://www.youtube.com/";

/// Persistent DPAPI-encrypted WebView2/WebKit auth profile directory, kept separate
/// from the main app webview so remote login pages stay isolated and Sign Out can
/// wipe it cleanly without touching app settings or downloads.
pub(super) fn login_profile_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|p| p.join("kYuutube").join("webview-auth"))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|p| {
                p.join("Library")
                    .join("Application Support")
                    .join("kYuutube")
                    .join("webview-auth")
            })
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| {
                std::env::var_os("HOME")
                    .map(PathBuf::from)
                    .filter(|p| p.is_absolute())
                    .map(|p| p.join(".local").join("share"))
            })
            .map(|p| p.join("kYuutube").join("webview-auth"))
    }
}

pub(super) fn has_login_profile() -> bool {
    login_profile_dir().is_some_and(|dir| dir.is_dir())
}

pub(super) fn clear_login_profile(app: &tauri::AppHandle) {
    for label in ["music-login", "music-refresh"] {
        if let Some(window) = app.get_webview_window(label) {
            if window.destroy().is_err() {
                let _ = window.close();
            }
        }
    }
    std::thread::sleep(Duration::from_millis(150));
    if let Some(dir) = login_profile_dir() {
        if let Err(err) = std::fs::remove_dir_all(&dir) {
            if err.kind() != std::io::ErrorKind::NotFound {
                let _ = err;
            }
        }
    }
}

fn is_signin_prompt_url(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    if host != "accounts.google.com" && !is_regional_accounts_google(host) {
        return false;
    }
    let path = url.path();
    path.starts_with("/v3/signin")
        || path.starts_with("/ServiceLogin")
        || path.starts_with("/InteractiveLogin")
}

fn is_two_letter_cctld(label: &str) -> bool {
    label.len() == 2 && label.bytes().all(|b| b.is_ascii_lowercase())
}

fn is_regional_accounts_google(host: &str) -> bool {
    let Some(suffix) = host.strip_prefix("accounts.google.") else {
        return false;
    };
    if is_two_letter_cctld(suffix) {
        return true;
    }
    let Some((second_level, cctld)) = suffix.split_once('.') else {
        return false;
    };
    matches!(second_level, "co" | "com") && is_two_letter_cctld(cctld)
}

fn allowed(url: &Url) -> bool {
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    matches!(
        host,
        "music.youtube.com"
            | "www.youtube.com"
            | "youtube.com"
            | "m.youtube.com"
            | "accounts.youtube.com"
            | "consent.youtube.com"
            | "accounts.google.com"
            | "myaccount.google.com"
            | "consent.google.com"
            | "gds.google.com"
            | "ogs.google.com"
            | "www.google.com"
            | "google.com"
    ) || is_regional_accounts_google(host)
}

fn read_login_cookie_header(window: &tauri::WebviewWindow) -> Result<String, String> {
    let music_url = Url::parse(MUSIC).map_err(|_| "Invalid login address")?;
    let primary = window
        .cookies_for_url(music_url)
        .map_err(|_| "Could not read this app's login session")?;
    let fallback = Url::parse(YOUTUBE)
        .ok()
        .and_then(|url| window.cookies_for_url(url).ok())
        .unwrap_or_default();
    Ok(build_cookie_header(
        primary.iter().map(|c| (c.name(), c.value())),
        fallback.iter().map(|c| (c.name(), c.value())),
    ))
}

pub(super) async fn begin_music_login(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(refresh) = app.get_webview_window("music-refresh") {
        if refresh.destroy().is_err() {
            let _ = refresh.close();
        }
    }
    if let Some(window) = app.get_webview_window("music-login") {
        return window
            .set_focus()
            .map_err(|_| "Could not open login".into());
    }
    let login_url = Url::parse(
        "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmusic.youtube.com%2F",
    )
    .map_err(|_| "Invalid login address")?;
    let app_handle = app.clone();
    let probe_running = Arc::new(AtomicBool::new(false));
    let mut builder = WebviewWindowBuilder::new(&app, "music-login", WebviewUrl::External(login_url))
        .title("Sign in to YouTube Music")
        .inner_size(700.0, 800.0);
    if let Some(dir) = login_profile_dir() {
        if std::fs::create_dir_all(&dir).is_ok() {
            builder = builder.data_directory(dir);
        } else {
            builder = builder.incognito(true);
        }
    } else {
        builder = builder.incognito(true);
    }
    builder
        .on_navigation(allowed)
        .on_page_load(move |_window, payload| {
            if !matches!(
                payload.event(),
                PageLoadEvent::Started | PageLoadEvent::Finished
            ) || payload.url().host_str() != Some("music.youtube.com")
            {
                return;
            }
            // Never call cookies_for_url synchronously inside on_page_load:
            // on Windows WebView2 that blocks the UI thread that GetCookies needs.
            if probe_running.swap(true, Ordering::SeqCst) {
                return;
            }
            let is_started = matches!(payload.event(), PageLoadEvent::Started);
            let app_for_task = app_handle.clone();
            let flag = probe_running.clone();
            tauri::async_runtime::spawn_blocking(move || {
                struct ResetFlag(Arc<AtomicBool>);
                impl Drop for ResetFlag {
                    fn drop(&mut self) {
                        self.0.store(false, Ordering::SeqCst);
                    }
                }
                let _reset = ResetFlag(flag);
                // When music.youtube.com has only just started loading, give its
                // Set-Cookie headers a brief moment to commit before closing the window.
                if is_started {
                    std::thread::sleep(Duration::from_millis(400));
                }
                for attempt in 0..15 {
                    if attempt > 0 {
                        std::thread::sleep(Duration::from_millis(300));
                    }
                    let Some(login_win) = app_for_task.get_webview_window("music-login") else {
                        return;
                    };
                    let Ok(header) = read_login_cookie_header(&login_win) else {
                        continue;
                    };
                    let pairs = header
                        .split(';')
                        .filter_map(|part| part.trim().split_once('='));
                    let ready = if attempt < 8 {
                        has_settled_session_cookies(pairs)
                    } else {
                        has_complete_session_cookies(pairs)
                    };
                    if ready {
                        if let Some(main) = app_for_task.get_webview_window("main") {
                            let _ = main.emit("music-login-ready", ());
                        }
                        return;
                    }
                }
            });
        })
        .build()
        .map_err(|_| "Could not open login")?;
    Ok(())
}

/// Silently loads music.youtube.com in a hidden window backed by the persistent
/// auth profile so Google can rotate short-lived session cookies without prompting.
pub(super) async fn refresh_music_session(
    app: &tauri::AppHandle,
    account: &Arc<kyuutube_youtube_account::Account>,
) -> Result<(), String> {
    let Some(dir) = login_profile_dir().filter(|d| d.is_dir()) else {
        return Err("No saved login profile".into());
    };
    if app.get_webview_window("music-login").is_some() {
        return Err("Interactive sign-in is already open".into());
    }
    if let Some(stale) = app.get_webview_window("music-refresh") {
        if stale.destroy().is_err() {
            let _ = stale.close();
        }
    }
    let music_url = Url::parse(MUSIC).map_err(|_| "Invalid login address")?;
    let redirected_to_signin = Arc::new(AtomicBool::new(false));
    let redirected_flag = redirected_to_signin.clone();
    WebviewWindowBuilder::new(app, "music-refresh", WebviewUrl::External(music_url))
        .visible(false)
        .skip_taskbar(true)
        .focused(false)
        .data_directory(dir)
        .on_navigation(move |url| {
            if is_signin_prompt_url(url) {
                redirected_flag.store(true, Ordering::SeqCst);
                return false;
            }
            allowed(url)
        })
        .build()
        .map_err(|_| "Could not start silent session refresh")?;

    let app_for_task = app.clone();
    let account = account.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        struct RefreshWindowGuard(tauri::AppHandle);
        impl Drop for RefreshWindowGuard {
            fn drop(&mut self) {
                if let Some(window) = self.0.get_webview_window("music-refresh") {
                    if window.destroy().is_err() {
                        let _ = window.close();
                    }
                }
            }
        }
        let _guard = RefreshWindowGuard(app_for_task.clone());

        std::thread::sleep(Duration::from_millis(700));
        let mut last_err = "Could not refresh YouTube Music session".to_string();
        for attempt in 0..27 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_millis(350));
            }
            if redirected_to_signin.load(Ordering::SeqCst) {
                return Err("Saved browser session expired; please sign in again".into());
            }
            let Some(window) = app_for_task.get_webview_window("music-refresh") else {
                return Err("Silent session refresh was cancelled".into());
            };
            let Ok(header) = read_login_cookie_header(&window) else {
                continue;
            };
            let pairs = header
                .split(';')
                .filter_map(|part| part.trim().split_once('='));
            let ready = if attempt < 12 {
                has_settled_session_cookies(pairs)
            } else {
                has_complete_session_cookies(pairs)
            };
            if !ready {
                continue;
            }
            match account.save_music_session(header) {
                Ok(()) => return Ok(()),
                Err(err) => {
                    last_err = err;
                }
            }
        }
        Err(last_err)
    })
    .await
    .map_err(|_| "Silent session refresh task failed")?
}

pub(super) async fn finish_music_login(
    app: tauri::AppHandle,
    account: tauri::State<'_, std::sync::Arc<kyuutube_youtube_account::Account>>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("music-login")
        .ok_or("Open the sign-in window first")?;
    let account = account.inner().clone();
    let app_for_focus = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let header = read_login_cookie_header(&window)?;
        account.save_music_session(header)?;
        if window.destroy().is_err() {
            let _ = window.close();
        }
        if let Some(main) = app_for_focus.get_webview_window("main") {
            let _ = main.show();
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
        Ok(())
    })
    .await
    .map_err(|_| "Login task failed")?
}

pub(super) async fn cancel_music_login(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("music-login") {
        if window.destroy().is_err() {
            window.close().map_err(|_| "Could not close login")?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_navigation_keeps_login_and_music_origins_only() {
        for address in [
            MUSIC,
            "https://www.youtube.com/",
            "https://youtube.com/",
            "https://m.youtube.com/",
            "https://accounts.youtube.com/accounts/SetSID?ssdc=1",
            "https://accounts.youtube.com/accounts/CheckConnection",
            "https://consent.youtube.com/",
            "https://accounts.google.com/ServiceLogin",
            "https://myaccount.google.com/",
            "https://consent.google.com/",
            "https://gds.google.com/web/chip",
            "https://ogs.google.com/",
            "https://www.google.com/",
            "https://google.com/",
            "https://accounts.google.co.uk/accounts/SetOSID",
            "https://accounts.google.de/accounts/SetOSID",
            "https://accounts.google.com.au/accounts/SetOSID",
            "https://accounts.google.co.jp/",
        ] {
            assert!(
                allowed(&Url::parse(address).unwrap()),
                "Expected allowed URL: {address}"
            );
        }
        for address in [
            "http://music.youtube.com",
            "http://accounts.youtube.com/accounts/SetSID",
            "https://music.youtube.com.evil.invalid",
            "https://accounts.google.com.evil.invalid/",
            "https://accounts.google.evil.invalid/",
            "https://accounts.google.invalid/",
            "https://accounts.google.com.a1/",
            "https://accounts.google.net.uk/",
            "https://accounts.google.com@evil.invalid",
            "https://user:pass@accounts.google.com/",
            "https://accounts.google.com:444/",
            "file:///etc/passwd",
            "tauri://localhost",
            "https://example.com",
        ] {
            assert!(
                !allowed(&Url::parse(address).unwrap()),
                "Expected blocked URL: {address}"
            );
        }
    }

    #[test]
    fn login_profile_dir_is_absolute_and_isolated() {
        if let Some(dir) = login_profile_dir() {
            assert!(dir.is_absolute(), "Expected absolute dir: {dir:?}");
            assert_eq!(
                dir.file_name().and_then(|n| n.to_str()),
                Some("webview-auth")
            );
            assert_eq!(
                dir.parent()
                    .and_then(|p| p.file_name())
                    .and_then(|n| n.to_str()),
                Some("kYuutube")
            );
        }
    }

    #[test]
    fn signin_prompt_url_detection() {
        for url in [
            "https://accounts.google.com/v3/signin/identifier",
            "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmusic.youtube.com%2F",
            "https://accounts.google.com/InteractiveLogin",
            "https://accounts.google.co.uk/ServiceLogin",
        ] {
            assert!(
                is_signin_prompt_url(&Url::parse(url).unwrap()),
                "Expected sign-in prompt URL: {url}"
            );
        }
        for url in [
            "https://music.youtube.com/",
            "https://accounts.google.com/o/oauth2/iframe",
            "https://accounts.youtube.com/accounts/SetSID",
            "https://accounts.google.com/CheckCookie",
        ] {
            assert!(
                !is_signin_prompt_url(&Url::parse(url).unwrap()),
                "Expected non-prompt URL: {url}"
            );
        }
    }
}
}

#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile {
    use super::shared::{build_cookie_header, has_complete_session_cookies};
    use std::sync::Arc;
    use tauri_plugin_kokis_auth::KokisAuthExt;

    pub(super) fn has_login_profile() -> bool {
        // Mobile uses ephemeral isolated login sheets and relies on Keystore/Keychain
        // SecretStore + Set-Cookie merge rather than a persistent desktop profile folder.
        false
    }

    pub(super) fn clear_login_profile(app: &tauri::AppHandle) {
        let _ = app.kokis_auth().clear_login_data();
    }

    const MOBILE_LOGIN_START: &str = "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";

    pub(super) async fn begin_music_login(app: tauri::AppHandle) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || {
            app.kokis_auth().begin_login(MOBILE_LOGIN_START)
        })
        .await
        .map_err(|_| "Login task failed".to_string())?
    }

    pub(super) async fn finish_music_login(
        app: tauri::AppHandle,
        account: tauri::State<'_, Arc<kyuutube_youtube_account::Account>>,
    ) -> Result<(), String> {
        let account = account.inner().clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let extracted = app.kokis_auth().extract_login_cookies()?;
            let header = build_cookie_header(
                extracted
                    .music_cookies
                    .iter()
                    .map(|c| (c.name.as_str(), c.value.as_str())),
                extracted
                    .youtube_cookies
                    .iter()
                    .map(|c| (c.name.as_str(), c.value.as_str())),
            );
            let complete = has_complete_session_cookies(
                header
                    .split(';')
                    .filter_map(|part| part.trim().split_once('=')),
            );
            if !complete {
                return Err("Complete sign-in on YouTube Music before finishing".into());
            }
            account.save_music_session(header)?;
            let _ = app.kokis_auth().close_login(false);
            Ok(())
        })
        .await
        .map_err(|_| "Login task failed".to_string())?
    }

    pub(super) async fn cancel_music_login(app: tauri::AppHandle) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || app.kokis_auth().close_login(true))
            .await
            .map_err(|_| "Login cancel task failed".to_string())?
    }

    pub(super) async fn refresh_music_session(
        app: &tauri::AppHandle,
        account: &Arc<kyuutube_youtube_account::Account>,
    ) -> Result<(), String> {
        let app = app.clone();
        let account = account.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let Ok(extracted) = app.kokis_auth().extract_login_cookies() else {
                return Err("Session expired; sign in again".into());
            };
            let header = build_cookie_header(
                extracted
                    .music_cookies
                    .iter()
                    .map(|c| (c.name.as_str(), c.value.as_str())),
                extracted
                    .youtube_cookies
                    .iter()
                    .map(|c| (c.name.as_str(), c.value.as_str())),
            );
            let complete = has_complete_session_cookies(
                header
                    .split(';')
                    .filter_map(|part| part.trim().split_once('=')),
            );
            if !complete {
                return Err("Session expired; sign in again".into());
            }
            account
                .save_music_session(header)
                .map_err(|_| "Session expired; sign in again".to_string())?;
            let _ = app.kokis_auth().close_login(false);
            Ok(())
        })
        .await
        .map_err(|_| "Session refresh task failed".to_string())?
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[allow(dead_code)]
pub fn login_profile_dir() -> Option<std::path::PathBuf> {
    desktop::login_profile_dir()
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[allow(dead_code)]
pub fn login_profile_dir() -> Option<std::path::PathBuf> {
    None
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn has_login_profile() -> bool {
    desktop::has_login_profile()
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn has_login_profile() -> bool {
    mobile::has_login_profile()
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn clear_login_profile(app: &tauri::AppHandle) {
    desktop::clear_login_profile(app)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn clear_login_profile(app: &tauri::AppHandle) {
    mobile::clear_login_profile(app)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn begin_music_login(app: tauri::AppHandle) -> Result<(), String> {
    desktop::begin_music_login(app).await
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn begin_music_login(app: tauri::AppHandle) -> Result<(), String> {
    mobile::begin_music_login(app).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub async fn refresh_music_session(
    app: &tauri::AppHandle,
    account: &std::sync::Arc<kyuutube_youtube_account::Account>,
) -> Result<(), String> {
    desktop::refresh_music_session(app, account).await
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub async fn refresh_music_session(
    app: &tauri::AppHandle,
    account: &std::sync::Arc<kyuutube_youtube_account::Account>,
) -> Result<(), String> {
    mobile::refresh_music_session(app, account).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn finish_music_login(
    app: tauri::AppHandle,
    account: tauri::State<'_, std::sync::Arc<kyuutube_youtube_account::Account>>,
) -> Result<(), String> {
    desktop::finish_music_login(app, account).await
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn finish_music_login(
    app: tauri::AppHandle,
    account: tauri::State<'_, std::sync::Arc<kyuutube_youtube_account::Account>>,
) -> Result<(), String> {
    mobile::finish_music_login(app, account).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn cancel_music_login(app: tauri::AppHandle) -> Result<(), String> {
    desktop::cancel_music_login(app).await
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn cancel_music_login(app: tauri::AppHandle) -> Result<(), String> {
    mobile::cancel_music_login(app).await
}
