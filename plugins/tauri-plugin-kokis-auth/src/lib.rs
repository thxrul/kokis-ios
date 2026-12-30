pub mod models;
pub mod store;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

#[cfg(desktop)]
pub use desktop::KokisAuth;
#[cfg(mobile)]
pub use mobile::KokisAuth;

pub use models::{
    validate_export_name, validate_login_start_url, validate_secret_key, validate_secret_value,
    AckResponse, BeginLoginRequest, CloseLoginRequest, CookiePair, EmptyRequest, ExportFileRequest,
    ExportFileResponse, ExtractedCookiesResponse, LoginReadyEvent, SecretKeyRequest,
    SecretReadResponse, SecretWriteRequest, MAX_EXPORT_NAME_BYTES, MAX_SECRET_KEY_LEN,
    MAX_SECRET_VALUE_BYTES,
};
pub use store::{MobileSecretStore, NativeAuthBridge};

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub const PLUGIN_NAME: &str = "kokis-auth";
pub const MUSIC_LOGIN_READY_EVENT: &str = "music-login-ready";

/// Extension trait providing access to the Kokis native mobile auth plugin handle.
pub trait KokisAuthExt<R: Runtime> {
    fn kokis_auth(&self) -> &KokisAuth<R>;
}

impl<R: Runtime, T: Manager<R>> KokisAuthExt<R> for T {
    fn kokis_auth(&self) -> &KokisAuth<R> {
        self.state::<KokisAuth<R>>().inner()
    }
}

/// Initializes the `kokis-auth` Tauri v2 plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new(PLUGIN_NAME)
        .setup(|app, api| {
            #[cfg(mobile)]
            let auth = mobile::init(app, api)?;
            #[cfg(desktop)]
            let auth = desktop::init(app, api)?;
            app.manage(auth);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use kyuutube_youtube_account::{Account, SecretStore};
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };
    use zeroize::Zeroize;

    #[derive(Default)]
    struct MockAuthState {
        secrets: HashMap<String, String>,
        read_keys: Vec<String>,
        written_keys: Vec<String>,
        deleted_keys: Vec<String>,
        login_urls: Vec<String>,
        close_calls: Vec<bool>,
        clear_data_calls: usize,
        export_calls: Vec<ExportFileRequest>,
        cookies: ExtractedCookiesResponse,
        fail_secret_io: Option<String>,
    }

    #[derive(Default)]
    struct MockAuthBridge {
        state: Mutex<MockAuthState>,
    }

    impl NativeAuthBridge for MockAuthBridge {
        fn secret_read(&self, key: &str) -> Result<Option<String>, String> {
            let mut guard = self.state.lock().unwrap();
            if let Some(err) = guard.fail_secret_io.clone() {
                return Err(err);
            }
            guard.read_keys.push(key.to_owned());
            Ok(guard.secrets.get(key).cloned())
        }

        fn secret_write(&self, key: &str, value: &str) -> Result<(), String> {
            let mut guard = self.state.lock().unwrap();
            if let Some(err) = guard.fail_secret_io.clone() {
                return Err(err);
            }
            guard.written_keys.push(key.to_owned());
            guard.secrets.insert(key.to_owned(), value.to_owned());
            Ok(())
        }

        fn secret_delete(&self, key: &str) -> Result<(), String> {
            let mut guard = self.state.lock().unwrap();
            if let Some(err) = guard.fail_secret_io.clone() {
                return Err(err);
            }
            guard.deleted_keys.push(key.to_owned());
            guard.secrets.remove(key);
            Ok(())
        }

        fn begin_login(&self, url: &str) -> Result<(), String> {
            self.state.lock().unwrap().login_urls.push(url.to_owned());
            Ok(())
        }

        fn extract_login_cookies(&self) -> Result<ExtractedCookiesResponse, String> {
            Ok(self.state.lock().unwrap().cookies.clone())
        }

        fn close_login(&self, clear_cookies: bool) -> Result<(), String> {
            self.state.lock().unwrap().close_calls.push(clear_cookies);
            Ok(())
        }

        fn clear_login_data(&self) -> Result<(), String> {
            self.state.lock().unwrap().clear_data_calls += 1;
            Ok(())
        }

        fn export_file(&self, req: ExportFileRequest) -> Result<ExportFileResponse, String> {
            let name = req.suggested_name.clone();
            self.state.lock().unwrap().export_calls.push(req);
            Ok(ExportFileResponse {
                exported: true,
                display_path: Some(format!("Downloads/Kokis Mobile/{name}")),
            })
        }
    }

    #[test]
    fn json_models_use_exact_camel_case_schema() {
        let key_req = SecretKeyRequest {
            key: "music-session".into(),
        };
        let key_json = serde_json::to_value(&key_req).unwrap();
        assert_eq!(key_json["key"], "music-session");
        assert_eq!(
            serde_json::from_value::<SecretKeyRequest>(key_json).unwrap(),
            key_req
        );

        let write_req = SecretWriteRequest {
            key: "music-session".into(),
            value: "top-secret-payload".into(),
        };
        let write_json = serde_json::to_value(&write_req).unwrap();
        assert_eq!(write_json["key"], "music-session");
        assert_eq!(write_json["value"], "top-secret-payload");
        assert_eq!(
            serde_json::from_value::<SecretWriteRequest>(write_json).unwrap(),
            write_req
        );

        let read_resp = SecretReadResponse {
            value: Some("stored-secret".into()),
        };
        let read_json = serde_json::to_value(&read_resp).unwrap();
        assert_eq!(read_json["value"], "stored-secret");
        assert_eq!(
            serde_json::from_value::<SecretReadResponse>(read_json).unwrap(),
            read_resp
        );
        assert_eq!(
            serde_json::from_str::<SecretReadResponse>("{}").unwrap(),
            SecretReadResponse { value: None }
        );
        assert_eq!(
            serde_json::from_str::<SecretReadResponse>(r#"{"value":null}"#).unwrap(),
            SecretReadResponse { value: None }
        );

        let begin_req = BeginLoginRequest {
            url: "https://music.youtube.com/".into(),
        };
        let begin_json = serde_json::to_value(&begin_req).unwrap();
        assert_eq!(begin_json["url"], "https://music.youtube.com/");
        assert_eq!(
            serde_json::from_value::<BeginLoginRequest>(begin_json).unwrap(),
            begin_req
        );

        let cookies_resp = ExtractedCookiesResponse {
            music_cookies: vec![CookiePair {
                name: "SAPISID".into(),
                value: "sapisid-secret-value".into(),
            }],
            youtube_cookies: vec![CookiePair {
                name: "SID".into(),
                value: "sid-secret-value".into(),
            }],
        };
        let cookies_json = serde_json::to_value(&cookies_resp).unwrap();
        assert_eq!(cookies_json["musicCookies"][0]["name"], "SAPISID");
        assert_eq!(
            cookies_json["musicCookies"][0]["value"],
            "sapisid-secret-value"
        );
        assert_eq!(cookies_json["youtubeCookies"][0]["name"], "SID");
        assert_eq!(cookies_json["youtubeCookies"][0]["value"], "sid-secret-value");
        assert_eq!(
            serde_json::from_value::<ExtractedCookiesResponse>(cookies_json).unwrap(),
            cookies_resp
        );
        assert_eq!(
            serde_json::from_str::<ExtractedCookiesResponse>("{}").unwrap(),
            ExtractedCookiesResponse::default()
        );

        let close_req = CloseLoginRequest {
            clear_cookies: true,
        };
        let close_json = serde_json::to_value(&close_req).unwrap();
        assert_eq!(close_json["clearCookies"], true);
        assert_eq!(
            serde_json::from_value::<CloseLoginRequest>(close_json).unwrap(),
            close_req
        );

        let export_req = ExportFileRequest {
            source_path: "/data/user/0/com.thxrul.kokis/files/exports/track.m4a".into(),
            suggested_name: "Track Name.m4a".into(),
            mime_type: "audio/mp4".into(),
        };
        let export_json = serde_json::to_value(&export_req).unwrap();
        assert_eq!(
            export_json["sourcePath"],
            "/data/user/0/com.thxrul.kokis/files/exports/track.m4a"
        );
        assert_eq!(export_json["suggestedName"], "Track Name.m4a");
        assert_eq!(export_json["mimeType"], "audio/mp4");
        assert_eq!(
            serde_json::from_value::<ExportFileRequest>(export_json).unwrap(),
            export_req
        );

        let export_resp = ExportFileResponse {
            exported: true,
            display_path: Some("Downloads/Kokis Mobile/Track Name.m4a".into()),
        };
        let export_resp_json = serde_json::to_value(&export_resp).unwrap();
        assert_eq!(export_resp_json["exported"], true);
        assert_eq!(
            export_resp_json["displayPath"],
            "Downloads/Kokis Mobile/Track Name.m4a"
        );
        assert_eq!(
            serde_json::from_value::<ExportFileResponse>(export_resp_json).unwrap(),
            export_resp
        );

        let ready_event = LoginReadyEvent { ready: true };
        let ready_json = serde_json::to_value(&ready_event).unwrap();
        assert_eq!(ready_json["ready"], true);
        assert_eq!(
            serde_json::from_value::<LoginReadyEvent>(ready_json).unwrap(),
            ready_event
        );
        assert_eq!(
            serde_json::from_str::<LoginReadyEvent>("{}").unwrap(),
            LoginReadyEvent { ready: false }
        );

        // Empty `{}` and `null` resolve cleanly for AckResponse / Option<AckResponse>
        assert_eq!(
            serde_json::from_str::<AckResponse>("{}").unwrap(),
            AckResponse { ok: true }
        );
        assert_eq!(
            serde_json::from_str::<AckResponse>(r#"{"ok":false}"#).unwrap(),
            AckResponse { ok: false }
        );
        assert_eq!(
            serde_json::from_str::<Option<AckResponse>>("null").unwrap(),
            None
        );
        assert_eq!(serde_json::to_string(&EmptyRequest {}).unwrap(), "{}");
    }

    #[test]
    fn debug_formatting_never_exposes_secrets_or_cookie_values() {
        let secret = "SUPER_SECRET_TOKEN_987654321";
        let cookie_val_1 = "COOKIE_SECRET_SAPISID_ALPHA";
        let cookie_val_2 = "COOKIE_SECRET_SID_BETA";

        let mut write_req = SecretWriteRequest {
            key: "music-session".into(),
            value: secret.into(),
        };
        let write_dbg = format!("{write_req:?}");
        assert!(!write_dbg.contains(secret));
        assert!(write_dbg.contains("music-session"));
        assert!(write_dbg.contains("<redacted>"));
        write_req.zeroize();
        assert!(write_req.value.is_empty());

        let mut read_resp = SecretReadResponse {
            value: Some(secret.into()),
        };
        let read_dbg = format!("{read_resp:?}");
        assert!(!read_dbg.contains(secret));
        assert!(read_dbg.contains("<redacted>"));
        read_resp.zeroize();
        assert!(read_resp.value.is_none());

        let empty_read_dbg = format!("{:?}", SecretReadResponse { value: None });
        assert!(!empty_read_dbg.contains("<redacted>"));

        let mut pair = CookiePair {
            name: "SAPISID".into(),
            value: cookie_val_1.into(),
        };
        let pair_dbg = format!("{pair:?}");
        assert!(!pair_dbg.contains(cookie_val_1));
        assert!(pair_dbg.contains("SAPISID"));
        assert!(pair_dbg.contains("<redacted>"));
        pair.zeroize();
        assert!(pair.value.is_empty());

        let mut extracted = ExtractedCookiesResponse {
            music_cookies: vec![CookiePair {
                name: "SAPISID".into(),
                value: cookie_val_1.into(),
            }],
            youtube_cookies: vec![
                CookiePair {
                    name: "SID".into(),
                    value: cookie_val_2.into(),
                },
                CookiePair {
                    name: "LOGIN_INFO".into(),
                    value: "LOGIN_INFO_SECRET_GAMMA".into(),
                },
            ],
        };
        let extracted_dbg = format!("{extracted:?}");
        assert!(!extracted_dbg.contains(cookie_val_1));
        assert!(!extracted_dbg.contains(cookie_val_2));
        assert!(!extracted_dbg.contains("LOGIN_INFO_SECRET_GAMMA"));
        assert!(extracted_dbg.contains("music_cookies_count: 1"));
        assert!(extracted_dbg.contains("youtube_cookies_count: 2"));
        extracted.zeroize();
        assert!(extracted.music_cookies.is_empty());
        assert!(extracted.youtube_cookies.is_empty());
    }

    #[test]
    fn validate_secret_key_enforces_charset_and_bounds() {
        let valid = [
            "a",
            "refresh",
            "client",
            "music-session",
            "music-0123abcd-0",
            "com.thxrul_kokis.v1-key",
        ];
        for key in valid {
            assert!(
                validate_secret_key(key).is_ok(),
                "expected key `{key}` to be valid"
            );
        }
        assert!(validate_secret_key(&"k".repeat(MAX_SECRET_KEY_LEN)).is_ok());

        let max_plus_one = "k".repeat(MAX_SECRET_KEY_LEN + 1);
        let rejected = [
            "",
            max_plus_one.as_str(),
            "bad key",
            "bad/key",
            "bad\\key",
            "bad:key",
            "bad\0key",
            "bad\nkey",
            "key$",
            "clé",
        ];
        for key in rejected {
            assert!(
                validate_secret_key(key).is_err(),
                "expected key `{key:?}` to be rejected"
            );
        }
    }

    #[test]
    fn validate_secret_value_enforces_size_and_no_nul() {
        assert!(validate_secret_value("").is_ok());
        assert!(validate_secret_value("SAPISID=abc; SID=def").is_ok());
        assert!(validate_secret_value(&"x".repeat(MAX_SECRET_VALUE_BYTES)).is_ok());

        assert!(validate_secret_value(&"x".repeat(MAX_SECRET_VALUE_BYTES + 1)).is_err());
        assert!(validate_secret_value("abc\0def").is_err());
        assert!(validate_secret_value("\0").is_err());
    }

    #[test]
    fn validate_login_start_url_allows_music_youtube_and_google_service_login_https() {
        let valid = [
            "https://music.youtube.com/",
            "https://music.youtube.com",
            "https://music.youtube.com:443/",
            "https://MUSIC.YOUTUBE.COM/",
            "https://music.youtube.com/library",
            "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F",
            "https://ACCOUNTS.GOOGLE.COM:443/ServiceLogin",
        ];
        for url in valid {
            assert!(
                validate_login_start_url(url).is_ok(),
                "expected URL `{url}` to be valid"
            );
        }

        let rejected = [
            "",
            "http://music.youtube.com/",
            "http://accounts.google.com/ServiceLogin",
            "https://music.youtube.com:8443/",
            "https://accounts.google.com:8443/ServiceLogin",
            "https://user:pass@music.youtube.com/",
            "https://user@music.youtube.com/",
            "https://user:pass@accounts.google.com/ServiceLogin",
            "https://www.youtube.com/",
            "https://accounts.google.com/",
            "https://accounts.google.com/v3/signin",
            "https://accounts.google.com/ServiceLogin/extra",
            "https://music.youtube.com.evil.com/",
            "https://evilmusic.youtube.com/",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://music.youtube.com/\nX-Header: 1",
            " https://music.youtube.com/",
            "https://music.youtube.com/\0",
        ];
        for url in rejected {
            assert!(
                validate_login_start_url(url).is_err(),
                "expected URL `{url:?}` to be rejected"
            );
        }
    }

    #[test]
    fn validate_export_name_rejects_traversal_and_control_chars() {
        let valid = [
            "track.m4a",
            "Rick Astley - Never Gonna Give You Up.opus",
            "01_track (remaster).mp3",
            "日本語の曲.m4a",
        ];
        for name in valid {
            assert!(
                validate_export_name(name).is_ok(),
                "expected export name `{name}` to be valid"
            );
        }
        assert!(validate_export_name(&"a".repeat(MAX_EXPORT_NAME_BYTES)).is_ok());

        let too_long = "a".repeat(MAX_EXPORT_NAME_BYTES + 1);
        let rejected = [
            "",
            "   ",
            ".",
            "..",
            "../secret.m4a",
            "foo..bar.m4a",
            "dir/track.m4a",
            "dir\\track.m4a",
            "track\0.m4a",
            "track\n.m4a",
            "track\r.m4a",
            "track\x1f.m4a",
            too_long.as_str(),
        ];
        for name in rejected {
            assert!(
                validate_export_name(name).is_err(),
                "expected export name `{name:?}` to be rejected"
            );
        }
    }

    #[test]
    fn mobile_secret_store_round_trip_validation_and_error_propagation() {
        let bridge = Arc::new(MockAuthBridge::default());
        let store = MobileSecretStore::new(bridge.clone());

        // Absent key returns None
        assert!(store.read("music-session").unwrap().is_none());

        // Write -> Read returns Zeroizing<String>
        store.write("music-session", "v1:chunk-pointer").unwrap();
        let loaded = store.read("music-session").unwrap().unwrap();
        assert_eq!(loaded.as_str(), "v1:chunk-pointer");

        // Overwrite updates value
        store.write("music-session", "v2:chunk-pointer").unwrap();
        let updated = store.read("music-session").unwrap().unwrap();
        assert_eq!(updated.as_str(), "v2:chunk-pointer");

        // Delete removes entry
        store.delete("music-session").unwrap();
        assert!(store.read("music-session").unwrap().is_none());

        // Validation blocks bad keys/values BEFORE reaching the bridge
        let prev_writes = bridge.state.lock().unwrap().written_keys.len();
        let prev_reads = bridge.state.lock().unwrap().read_keys.len();
        let prev_deletes = bridge.state.lock().unwrap().deleted_keys.len();

        assert!(store.read("bad/key").is_err());
        assert!(store.write("bad key", "ok").is_err());
        assert!(store.write("valid-key", "has\0nul").is_err());
        assert!(store
            .write("valid-key", &"a".repeat(MAX_SECRET_VALUE_BYTES + 1))
            .is_err());
        assert!(store.delete("../escape").is_err());

        {
            let guard = bridge.state.lock().unwrap();
            assert_eq!(guard.written_keys.len(), prev_writes);
            assert_eq!(guard.read_keys.len(), prev_reads);
            assert_eq!(guard.deleted_keys.len(), prev_deletes);
        }

        // Propagates native keystore/keychain lock errors cleanly
        bridge.state.lock().unwrap().fail_secret_io = Some("Device keystore is locked".into());
        assert_eq!(
            store.read("music-session").unwrap_err(),
            "Device keystore is locked"
        );
        assert_eq!(
            store.write("music-session", "value").unwrap_err(),
            "Device keystore is locked"
        );
        assert_eq!(
            store.delete("music-session").unwrap_err(),
            "Device keystore is locked"
        );
    }

    #[test]
    fn mobile_secret_store_integrates_with_account_with_store() {
        let bridge = Arc::new(MockAuthBridge::default());
        let store = MobileSecretStore::new(bridge.clone());

        // Confirms MobileSecretStore satisfies Box<dyn SecretStore> (Send + Sync + 'static)
        let account = Account::with_store(None, Box::new(store))
            .expect("Account::with_store should accept MobileSecretStore");

        // Fresh store has no saved session and reads `music-session` via the bridge
        let initial = account.status().unwrap();
        assert!(!initial.available);
        assert!(!initial.has_session);
        assert!(bridge
            .state
            .lock()
            .unwrap()
            .read_keys
            .iter()
            .any(|k| k == "music-session"));

        // Seed a valid 43-char session generation pointer + chunk and verify
        // Account::status() sees the session and Account::disconnect() wipes it via the bridge.
        let gen_id = "0123456789abcdef0123456789abcdef0123456789a";
        assert_eq!(gen_id.len(), 43);
        let chunk_key = format!("music-{gen_id}-0");
        {
            let mut guard = bridge.state.lock().unwrap();
            guard.secrets.insert(
                "music-session".into(),
                format!(r#"{{"id":"{gen_id}","count":1}}"#),
            );
            guard
                .secrets
                .insert(chunk_key.clone(), "SAPISID=fixture; SID=fixture".into());
        }

        let active = account.status().unwrap();
        assert!(active.available);
        assert!(active.has_session);

        account.disconnect().unwrap();

        let after_disconnect = account.status().unwrap();
        assert!(!after_disconnect.has_session);
        {
            let guard = bridge.state.lock().unwrap();
            assert!(!guard.secrets.contains_key("music-session"));
            assert!(!guard.secrets.contains_key(&chunk_key));
        }
    }

    #[test]
    fn kokis_auth_handle_satisfies_box_dyn_secret_store_bounds() {
        fn into_boxed_store<R: Runtime>(auth: KokisAuth<R>) -> Box<dyn SecretStore> {
            Box::new(MobileSecretStore::new(auth))
        }
        // Compile-time check for tauri::Wry runtime handle
        let _ = into_boxed_store::<tauri::Wry>;
    }
}
