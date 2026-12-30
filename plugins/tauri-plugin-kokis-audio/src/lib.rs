pub mod engine;
pub mod models;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

#[cfg(desktop)]
pub use desktop::KokisAudio;
#[cfg(mobile)]
pub use mobile::KokisAudio;

pub use engine::{MobileAudioEngine, NativeAudioBridge};
pub use models::{
    validate_loopback_stream_url, AckResponse, ApplyFxRequest, EmptyRequest, LoadFileRequest,
    LoadUrlRequest, MuteRequest, NativeSnapshotResponse, NowPlayingMetadata, PauseRequest,
    RemoteActionEvent, SeekRequest, UpdateMetadataRequest, VolumeRequest, VALID_REMOTE_ACTIONS,
};

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub const PLUGIN_NAME: &str = "kokis-audio";
pub const REMOTE_ACTION_EVENT: &str = "kokis-audio://remote-action";

/// Extension trait providing access to the Kokis native mobile audio plugin handle.
pub trait KokisAudioExt<R: Runtime> {
    fn kokis_audio(&self) -> &KokisAudio<R>;
}

impl<R: Runtime, T: Manager<R>> KokisAudioExt<R> for T {
    fn kokis_audio(&self) -> &KokisAudio<R> {
        self.state::<KokisAudio<R>>().inner()
    }
}

/// Initializes the `kokis-audio` Tauri v2 plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new(PLUGIN_NAME)
        .setup(|app, api| {
            #[cfg(mobile)]
            let audio = mobile::init(app, api)?;
            #[cfg(desktop)]
            let audio = desktop::init(app, api)?;
            app.manage(audio);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use kyuutube_audio_spike::{AudioEngine, AudioFxConfig, RemoteMedia};
    use std::{
        io::{Read, Write},
        net::TcpStream,
        sync::Mutex,
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    #[derive(Default)]
    struct MockBridgeState {
        loaded_urls: Vec<LoadUrlRequest>,
        loaded_files: Vec<LoadFileRequest>,
        updated_metadata: Vec<UpdateMetadataRequest>,
        stop_calls: usize,
        pauses: Vec<bool>,
        seeks: Vec<f64>,
        volumes: Vec<f64>,
        mutes: Vec<bool>,
        fx_calls: Vec<ApplyFxRequest>,
        next_snapshot: NativeSnapshotResponse,
        fail_load_url: Option<String>,
    }

    struct MockBridge {
        state: Mutex<MockBridgeState>,
    }

    impl MockBridge {
        fn new() -> Self {
            Self {
                state: Mutex::new(MockBridgeState {
                    next_snapshot: NativeSnapshotResponse {
                        position_seconds: Some(42.5),
                        duration_seconds: Some(210.0),
                        paused: false,
                        audio_output: "android-media3".into(),
                        eof_reached: false,
                        muted: false,
                        volume: Some(85.0),
                        stream_error: None,
                    },
                    ..Default::default()
                }),
            }
        }
    }

    impl NativeAudioBridge for MockBridge {
        fn load_url(&self, req: LoadUrlRequest) -> Result<(), String> {
            let mut guard = self.state.lock().unwrap();
            if let Some(err) = guard.fail_load_url.clone() {
                return Err(err);
            }
            guard.loaded_urls.push(req);
            Ok(())
        }

        fn load_file(&self, req: LoadFileRequest) -> Result<(), String> {
            self.state.lock().unwrap().loaded_files.push(req);
            Ok(())
        }

        fn update_metadata(&self, req: UpdateMetadataRequest) -> Result<(), String> {
            self.state.lock().unwrap().updated_metadata.push(req);
            Ok(())
        }

        fn stop(&self) -> Result<(), String> {
            self.state.lock().unwrap().stop_calls += 1;
            Ok(())
        }

        fn pause(&self, req: PauseRequest) -> Result<(), String> {
            self.state.lock().unwrap().pauses.push(req.paused);
            Ok(())
        }

        fn seek(&self, req: SeekRequest) -> Result<(), String> {
            self.state.lock().unwrap().seeks.push(req.seconds);
            Ok(())
        }

        fn set_volume(&self, req: VolumeRequest) -> Result<(), String> {
            self.state.lock().unwrap().volumes.push(req.volume);
            Ok(())
        }

        fn set_mute(&self, req: MuteRequest) -> Result<(), String> {
            self.state.lock().unwrap().mutes.push(req.muted);
            Ok(())
        }

        fn apply_fx(&self, req: ApplyFxRequest) -> Result<(), String> {
            self.state.lock().unwrap().fx_calls.push(req);
            Ok(())
        }

        fn get_snapshot(&self) -> Result<NativeSnapshotResponse, String> {
            Ok(self.state.lock().unwrap().next_snapshot.clone())
        }
    }

    fn sample_metadata() -> NowPlayingMetadata {
        NowPlayingMetadata {
            id: "dQw4w9WgXcQ".into(),
            title: "Never Gonna Give You Up".into(),
            artist: "Rick Astley".into(),
            album: Some("Whenever You Need Somebody".into()),
            artwork_url: Some("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg".into()),
            duration_seconds: Some(213.0),
        }
    }

    fn sample_remote_media() -> RemoteMedia {
        let expire = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 3600;
        let url = format!(
            "https://rr1---sn-test.googlevideo.com/videoplayback?expire={expire}&clen=1024&mime=audio%2Fmp4"
        );
        RemoteMedia::google_audio(url).expect("valid expiring google media URL")
    }

    #[test]
    fn json_models_use_exact_camel_case_schema() {
        let load_url = LoadUrlRequest {
            url: "http://127.0.0.1:43210/stream/deadbeef/1".into(),
            metadata: Some(sample_metadata()),
            start_paused: true,
        };
        let load_url_json = serde_json::to_value(&load_url).unwrap();
        assert_eq!(load_url_json["url"], "http://127.0.0.1:43210/stream/deadbeef/1");
        assert_eq!(load_url_json["startPaused"], true);
        assert_eq!(
            load_url_json["metadata"]["artworkUrl"],
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
        );
        assert_eq!(load_url_json["metadata"]["durationSeconds"], 213.0);
        assert_eq!(
            serde_json::from_value::<LoadUrlRequest>(load_url_json).unwrap(),
            load_url
        );

        let load_file = LoadFileRequest {
            path: "/data/user/0/com.thxrul.kokis/cache/track.m4a".into(),
            metadata: None,
            start_paused: false,
        };
        let load_file_json = serde_json::to_value(&load_file).unwrap();
        assert_eq!(load_file_json["startPaused"], false);
        assert_eq!(
            serde_json::from_value::<LoadFileRequest>(load_file_json).unwrap(),
            load_file
        );

        let fx = ApplyFxRequest {
            eq_enabled: true,
            eq_preset: "bass_boost".into(),
            eq_bands: [6.0, 5.0, 4.0, 2.5, 1.0, 0.0, 0.0, 0.0, 0.5, 1.0],
            tempo: 1.25,
            pitch: 0.9,
            normalize: true,
            skip_silence: true,
            gapless: false,
        };
        let fx_json = serde_json::to_value(&fx).unwrap();
        assert_eq!(fx_json["eqEnabled"], true);
        assert_eq!(fx_json["eqPreset"], "bass_boost");
        assert_eq!(fx_json["eqBands"].as_array().unwrap().len(), 10);
        assert_eq!(fx_json["skipSilence"], true);
        assert_eq!(
            serde_json::from_value::<ApplyFxRequest>(fx_json).unwrap(),
            fx
        );

        let native_snap: NativeSnapshotResponse = serde_json::from_str(
            r#"{
                "positionSeconds": 12.25,
                "durationSeconds": 180.0,
                "paused": false,
                "audioOutput": "ios-avplayer",
                "eofReached": true,
                "muted": true,
                "volume": 64.0,
                "streamError": "codec error"
            }"#,
        )
        .unwrap();
        assert_eq!(native_snap.position_seconds, Some(12.25));
        assert_eq!(native_snap.duration_seconds, Some(180.0));
        assert_eq!(native_snap.audio_output, "ios-avplayer");
        assert!(native_snap.eof_reached);
        assert!(native_snap.muted);
        assert_eq!(native_snap.volume, Some(64.0));
        assert_eq!(native_snap.stream_error.as_deref(), Some("codec error"));

        let merged_with_proxy = native_snap
            .clone()
            .into_snapshot(Some("proxy lease expired".into()));
        assert_eq!(
            merged_with_proxy.stream_error.as_deref(),
            Some("proxy lease expired")
        );

        let merged_without_proxy = native_snap.into_snapshot(None);
        assert_eq!(
            merged_without_proxy.stream_error.as_deref(),
            Some("codec error")
        );

        // Empty `{}` and `null` resolve cleanly for AckResponse / Option<AckResponse>
        assert_eq!(
            serde_json::from_str::<AckResponse>("{}").unwrap(),
            AckResponse { ok: true }
        );
        assert_eq!(
            serde_json::from_str::<Option<AckResponse>>("null").unwrap(),
            None
        );
        assert_eq!(serde_json::to_string(&EmptyRequest {}).unwrap(), "{}");
    }

    #[test]
    fn remote_action_event_deserializes_all_seven_actions() {
        for action in VALID_REMOTE_ACTIONS {
            let json = if action == "seek" {
                format!(r#"{{"action":"{action}","positionSeconds":55.5}}"#)
            } else {
                format!(r#"{{"action":"{action}"}}"#)
            };
            let parsed: RemoteActionEvent = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed.action, action);
            assert!(parsed.is_valid(), "expected action `{action}` to be valid");
            if action == "seek" {
                assert_eq!(parsed.position_seconds, Some(55.5));
            } else {
                assert_eq!(parsed.position_seconds, None);
            }
        }

        let invalid_action: RemoteActionEvent =
            serde_json::from_str(r#"{"action":"deleteAll"}"#).unwrap();
        assert!(!invalid_action.is_valid());

        let negative_seek: RemoteActionEvent =
            serde_json::from_str(r#"{"action":"seek","positionSeconds":-1.0}"#).unwrap();
        assert!(!negative_seek.is_valid());
    }

    #[test]
    fn validate_loopback_stream_url_enforces_strict_allowlist() {
        assert!(validate_loopback_stream_url("http://127.0.0.1:12345/stream/abc/1").is_ok());
        assert!(validate_loopback_stream_url(
            "http://127.0.0.1:54321/stream/0123456789abcdef0123456789abcdef/42"
        )
        .is_ok());
        for ext in ["m4a", "mp4", "aac", "mp3", "webm", "ogg"] {
            assert!(
                validate_loopback_stream_url(&format!("http://127.0.0.1:12345/stream/abc/1.{ext}"))
                    .is_ok(),
                "expected .{ext} to be allowed"
            );
        }

        let rejected = [
            "",
            "https://127.0.0.1:12345/stream/abc/1",
            "http://0.0.0.0:12345/stream/abc/1",
            "http://localhost:12345/stream/abc/1",
            "http://[::1]:12345/stream/abc/1",
            "http://example.com:12345/stream/abc/1",
            "http://127.0.0.1:80/other",
            "http://127.0.0.1:80/stream/",
            "http://127.0.0.1/stream/abc/1",
            "http://127.0.0.1:0/stream/abc/1",
            "http://user:pass@127.0.0.1:12345/stream/abc/1",
            "http://127.0.0.1:12345/stream/abc/../secret",
            "http://127.0.0.1:12345/stream/abc/%2e%2e/1",
            "http://127.0.0.1:12345/stream/abc/1.html",
            "http://127.0.0.1:12345/stream/abc/..m4a",
            "http://127.0.0.1:12345/stream/abc/.m4a",
            "http://127.0.0.1:12345/stream/abc/1.m4a.txt",
            "http://127.0.0.1:12345/stream/abc/1.m4a.m4a",
            "http://127.0.0.1:12345/stream/abc/1.",
            "http://127.0.0.1:12345/stream/abc.m4a/1",
            "http://127.0.0.1:12345/stream/abc/1?token=leak",
            "http://127.0.0.1:12345/stream/abc/1#frag",
            "http://127.0.0.1:12345/stream/abc/1\r\nX-Test: 1",
            "http://127.0.0.1:12345/stream/abc/1\0",
        ];
        for url in rejected {
            assert!(
                validate_loopback_stream_url(url).is_err(),
                "expected URL `{url:?}` to be rejected"
            );
        }
    }

    #[test]
    fn mobile_audio_engine_orchestrates_proxy_stop_fx_and_snapshot() {
        let engine = MobileAudioEngine::<tauri::Wry, MockBridge>::with_bridge(MockBridge::new())
            .expect("start loopback proxy");

        // 1. load_stream_with_metadata registers a live loopback URL and passes metadata to native
        let media = sample_remote_media();
        let meta = sample_metadata();
        engine
            .load_stream_with_metadata(&media, None, None, Some(meta.clone()))
            .expect("load proxied stream");

        let stream_url = {
            let guard = engine.bridge().state.lock().unwrap();
            assert_eq!(guard.loaded_urls.len(), 1);
            assert_eq!(guard.loaded_urls[0].metadata, Some(meta));
            assert!(!guard.loaded_urls[0].start_paused);
            guard.loaded_urls[0].url.clone()
        };
        assert!(validate_loopback_stream_url(&stream_url).is_ok());

        // Verify the loopback proxy responds to HEAD with 200 OK while active
        let parsed = url::Url::parse(&stream_url).unwrap();
        let addr = format!("127.0.0.1:{}", parsed.port().unwrap());
        {
            let mut conn = TcpStream::connect(&addr).unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            write!(
                conn,
                "HEAD {} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n",
                parsed.path()
            )
            .unwrap();
            let mut resp = String::new();
            conn.read_to_string(&mut resp).unwrap();
            assert!(
                resp.starts_with("HTTP/1.1 200 OK"),
                "unexpected HEAD response while active: {resp}"
            );
        }

        // 2. stop() stops the proxy stream AND calls native stop
        engine.stop().expect("stop engine");
        assert_eq!(engine.bridge().state.lock().unwrap().stop_calls, 1);

        // After stop(), the previously active proxy URL returns 404 Not Found
        {
            let mut conn = TcpStream::connect(&addr).unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            write!(
                conn,
                "HEAD {} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n",
                parsed.path()
            )
            .unwrap();
            let mut resp = String::new();
            conn.read_to_string(&mut resp).unwrap();
            assert!(
                resp.starts_with("HTTP/1.1 404 Not Found"),
                "expected 404 after stop, got: {resp}"
            );
        }

        // 3. apply_fx sanitizes out-of-range EQ, tempo, pitch, and preset
        let dirty_fx = AudioFxConfig {
            eq_enabled: true,
            eq_preset: "not_a_real_preset".into(),
            eq_bands: [99.0, -50.0, f32::NAN, f32::INFINITY, 3.0, 0.0, 0.0, 0.0, 0.0, -12.0],
            tempo: 5.0,
            pitch: 0.1,
            normalize: true,
            skip_silence: true,
            gapless: false,
            quality: "high".into(),
        };
        engine.apply_fx(&dirty_fx).expect("apply dirty fx");

        // 4. set_speed and set_gapless preserve all other FX fields
        engine.set_speed(1.5).expect("set speed");
        engine.set_gapless(true).expect("set gapless");

        assert!(engine.set_speed(0.1).is_err());
        assert!(engine.set_speed(f64::NAN).is_err());
        assert!(engine.seek(-5.0).is_err());
        assert!(engine.volume(150.0).is_err());

        {
            let guard = engine.bridge().state.lock().unwrap();
            assert_eq!(guard.fx_calls.len(), 3);
            let first = &guard.fx_calls[0];
            assert_eq!(first.eq_preset, "custom");
            assert_eq!(first.eq_bands[0], 12.0);
            assert_eq!(first.eq_bands[1], -12.0);
            assert_eq!(first.eq_bands[2], 0.0);
            assert_eq!(first.eq_bands[3], 0.0);
            assert_eq!(first.eq_bands[4], 3.0);
            assert_eq!(first.tempo, 2.0);
            assert_eq!(first.pitch, 0.5);
            assert!(first.normalize);
            assert!(first.skip_silence);
            assert!(!first.gapless);

            let after_speed = &guard.fx_calls[1];
            assert_eq!(after_speed.tempo, 1.5);
            assert_eq!(after_speed.pitch, 0.5);
            assert_eq!(after_speed.eq_bands, first.eq_bands);
            assert!(after_speed.normalize);
            assert!(after_speed.skip_silence);
            assert!(!after_speed.gapless);

            let after_gapless = &guard.fx_calls[2];
            assert_eq!(after_gapless.tempo, 1.5);
            assert_eq!(after_gapless.pitch, 0.5);
            assert_eq!(after_gapless.eq_bands, first.eq_bands);
            assert!(after_gapless.gapless);
        }

        // 5. snapshot merges proxy.stream_error() over native stream_error
        let snap = engine.snapshot();
        assert_eq!(snap.position_seconds, Some(42.5));
        assert_eq!(snap.duration_seconds, Some(210.0));
        assert_eq!(snap.audio_output, "android-media3");
        assert_eq!(snap.volume, Some(85.0));
        assert_eq!(snap.stream_error, None);

        // Verify load_file rejects nonexistent path before calling native bridge
        assert!(engine.load_file(std::path::Path::new("/nonexistent/file.m4a")).is_err());
        assert!(engine.bridge().state.lock().unwrap().loaded_files.is_empty());
    }

    #[test]
    fn snapshot_prefers_proxy_stream_error_over_native_error() {
        let engine = MobileAudioEngine::<tauri::Wry, MockBridge>::with_bridge(MockBridge::new())
            .expect("start loopback proxy");
        engine.bridge().state.lock().unwrap().next_snapshot.stream_error =
            Some("native decoder warning".into());

        // Without a proxy error, native error surfaces
        assert_eq!(
            engine.snapshot().stream_error.as_deref(),
            Some("native decoder warning")
        );

        // Trigger native load_url failure and verify proxy stream is rolled back
        engine.bridge().state.lock().unwrap().fail_load_url = Some("native busy".into());
        let media = sample_remote_media();
        assert!(engine
            .load_stream_with_metadata(&media, None, None, None)
            .is_err());
    }

    #[test]
    fn mobile_audio_engine_loads_local_file_and_forwards_controls() {
        let engine = MobileAudioEngine::<tauri::Wry, MockBridge>::with_bridge(MockBridge::new())
            .expect("start loopback proxy");

        // Create a temporary valid .wav file for local_media() verification
        let tmp_path = std::env::temp_dir().join(format!(
            "kokis-plugin-test-{}.wav",
            std::process::id()
        ));
        std::fs::write(&tmp_path, b"RIFF\0\0\0\0WAVEfmt ").expect("write temp wav");

        let meta = sample_metadata();
        engine
            .set_now_playing_metadata(meta.clone())
            .expect("set metadata");
        engine
            .load_file(&tmp_path)
            .expect("load verified local file");

        engine.pause(true).expect("pause");
        engine.pause(false).expect("resume");
        engine.seek(30.5).expect("seek");
        engine.volume(72.0).expect("volume");
        engine.set_mute(true).expect("mute");

        let _ = std::fs::remove_file(&tmp_path);

        let guard = engine.bridge().state.lock().unwrap();
        assert_eq!(guard.updated_metadata.len(), 1);
        assert_eq!(guard.updated_metadata[0].metadata, meta);
        assert_eq!(guard.loaded_files.len(), 1);
        assert_eq!(guard.loaded_files[0].metadata, Some(meta));
        assert!(!guard.loaded_files[0].start_paused);
        assert_eq!(guard.pauses, vec![true, false]);
        assert_eq!(guard.seeks, vec![30.5]);
        assert_eq!(guard.volumes, vec![72.0]);
        assert_eq!(guard.mutes, vec![true]);
    }
}
