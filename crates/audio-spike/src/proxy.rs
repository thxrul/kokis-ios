//! Authenticated localhost HTTP/1.1 Range proxy backed by [`ChunkedRangeReader`].
//!
//! Mobile native audio players (Android Media3/ExoPlayer, iOS AVPlayer) stream from
//! `http://127.0.0.1:<port>/stream/<token>/<seq>` while this proxy keeps signed upstream
//! `googlevideo` leases, HTTP 403 lease rotation, and sequential cache teeing inside Rust.

use crate::{
    build_google_media_client, ChunkedRangeReader, RemoteMedia, StreamCacheTarget, StreamRefreshFn,
    TeeCacheWriter, STREAM_INITIAL_CHUNK_BYTES,
};
use std::{
    io::{Read, Write},
    net::{Shutdown, SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, SystemTime},
};

const MAX_REQUEST_HEADERS_BYTES: usize = 16 * 1024;
const MAX_CONCURRENT_CONNECTIONS: usize = 16;
const CLIENT_IO_TIMEOUT: Duration = Duration::from_secs(10);
const UPSTREAM_REQUEST_TIMEOUT: Duration = Duration::from_secs(45);
const COPY_BUF_BYTES: usize = 64 * 1024;
const TOKEN_BYTES: usize = 16;

type CachedInitialChunk = Option<(Vec<u8>, Option<u64>)>;

fn stream_content_type_and_ext(mime: Option<&str>) -> (&'static str, &'static str) {
    match mime.unwrap_or("audio/mp4") {
        "audio/mp4" => ("audio/mp4", "m4a"),
        "audio/aac" => ("audio/aac", "aac"),
        "audio/mpeg" => ("audio/mpeg", "mp3"),
        "audio/webm" => ("audio/webm", "webm"),
        "audio/ogg" => ("audio/ogg", "ogg"),
        _ => ("audio/mp4", "m4a"),
    }
}

fn parse_stream_seq(seq_str: &str) -> Option<u64> {
    let num_str = if let Some((stem, ext)) = seq_str.split_once('.') {
        if ext.contains('.') || !matches!(ext, "m4a" | "mp4" | "aac" | "mp3" | "webm" | "ogg") {
            return None;
        }
        stem
    } else {
        seq_str
    };
    if num_str.is_empty() || !num_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    num_str.parse::<u64>().ok()
}

#[derive(Debug, Clone)]
pub struct ProxiedStream {
    pub url: String,
    pub seq: u64,
    pub content_length: Option<u64>,
}

struct ActiveProxyEntry {
    seq: u64,
    source: zeroize::Zeroizing<String>,
    user_agent: Option<String>,
    content_length: Option<u64>,
    content_type: &'static str,
    initial_chunk: Arc<Mutex<CachedInitialChunk>>,
    expires_at: SystemTime,
    refresh: Option<StreamRefreshFn>,
    refresh_count: usize,
    use_range_query: bool,
    cancelled: Arc<AtomicBool>,
    error_sink: Option<Arc<Mutex<Option<String>>>>,
    cache_tee: Option<Arc<Mutex<TeeCacheWriter>>>,
}

impl ActiveProxyEntry {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(tee) = &self.cache_tee {
            if let Ok(mut guard) = tee.lock() {
                guard.cancel();
            }
        }
    }

    fn reader_snapshot(&self, include_tee: bool) -> ReaderSnapshot {
        ReaderSnapshot {
            seq: self.seq,
            source: self.source.clone(),
            user_agent: self.user_agent.clone(),
            content_length: self.content_length,
            content_type: self.content_type,
            initial_chunk: self.initial_chunk.clone(),
            expires_at: self.expires_at,
            refresh: self.refresh.clone(),
            refresh_count: self.refresh_count,
            use_range_query: self.use_range_query,
            cancelled: self.cancelled.clone(),
            error_sink: self.error_sink.clone(),
            cache_tee: if include_tee {
                self.cache_tee.clone()
            } else {
                None
            },
        }
    }
}

struct ReaderSnapshot {
    seq: u64,
    source: zeroize::Zeroizing<String>,
    user_agent: Option<String>,
    content_length: Option<u64>,
    content_type: &'static str,
    initial_chunk: Arc<Mutex<CachedInitialChunk>>,
    expires_at: SystemTime,
    refresh: Option<StreamRefreshFn>,
    refresh_count: usize,
    use_range_query: bool,
    cancelled: Arc<AtomicBool>,
    error_sink: Option<Arc<Mutex<Option<String>>>>,
    cache_tee: Option<Arc<Mutex<TeeCacheWriter>>>,
}

struct ProxyState {
    token: String,
    client: reqwest::blocking::Client,
    active: Mutex<Option<ActiveProxyEntry>>,
    stream_error: Arc<Mutex<Option<String>>>,
    next_seq: AtomicU64,
    shutdown: Arc<AtomicBool>,
    active_connections: AtomicUsize,
}

impl ProxyState {
    fn clear_stream_error(&self) {
        if let Ok(mut guard) = self.stream_error.lock() {
            *guard = None;
        }
    }

    fn snapshot_if_active(&self, seq: u64, include_tee: bool) -> Option<ReaderSnapshot> {
        let guard = self.active.lock().ok()?;
        let entry = guard.as_ref()?;
        if entry.seq != seq || entry.cancelled.load(Ordering::SeqCst) {
            return None;
        }
        Some(entry.reader_snapshot(include_tee))
    }

    fn sync_reader_state(&self, seq: u64, reader: &ChunkedRangeReader, initial_refresh_count: usize) {
        if reader.is_cancelled() {
            return;
        }
        let Ok(mut guard) = self.active.lock() else {
            return;
        };
        let Some(entry) = guard.as_mut() else {
            return;
        };
        if entry.seq != seq || entry.cancelled.load(Ordering::SeqCst) {
            return;
        }
        if entry.content_length.is_none() && reader.total_size.is_some() {
            entry.content_length = reader.total_size;
        }
        if reader.refresh_count > initial_refresh_count && reader.refresh_count > entry.refresh_count
        {
            entry.source = reader.source.clone();
            entry.user_agent = reader.user_agent.clone();
            entry.expires_at = reader.expires_at;
            entry.refresh_count = reader.refresh_count;
            entry.use_range_query = reader.use_range_query;
            if reader.total_size.is_some() {
                entry.content_length = reader.total_size;
            }
        } else if reader.use_range_query && reader.refresh_count == entry.refresh_count {
            entry.use_range_query = true;
        }
    }
}

struct ConnectionGuard(Arc<ProxyState>);

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        self.0.active_connections.fetch_sub(1, Ordering::SeqCst);
    }
}

pub struct LoopbackStreamProxy {
    port: u16,
    state: Arc<ProxyState>,
    listener_thread: Mutex<Option<JoinHandle<()>>>,
}

impl LoopbackStreamProxy {
    pub fn start() -> Result<Self, String> {
        let token = generate_token()?;
        let client = build_google_media_client(UPSTREAM_REQUEST_TIMEOUT)?;
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|_| "Could not bind local audio stream proxy".to_string())?;
        let port = listener
            .local_addr()
            .map_err(|_| "Could not inspect local audio stream proxy address".to_string())?
            .port();

        let state = Arc::new(ProxyState {
            token,
            client,
            active: Mutex::new(None),
            stream_error: Arc::new(Mutex::new(None)),
            next_seq: AtomicU64::new(1),
            shutdown: Arc::new(AtomicBool::new(false)),
            active_connections: AtomicUsize::new(0),
        });

        let accept_state = state.clone();
        let listener_thread = thread::Builder::new()
            .name("kyuutube-stream-proxy".into())
            .spawn(move || accept_loop(listener, accept_state))
            .map_err(|_| "Could not start local audio stream proxy thread".to_string())?;

        Ok(Self {
            port,
            state,
            listener_thread: Mutex::new(Some(listener_thread)),
        })
    }

    pub fn register_stream(
        &self,
        media: &RemoteMedia,
        refresh: Option<StreamRefreshFn>,
        cache_target: Option<StreamCacheTarget>,
    ) -> Result<ProxiedStream, String> {
        if !media.usable() {
            return Err("Media address expired; choose the track again".into());
        }
        let active = media.active_stream(refresh, Some(self.state.stream_error.clone()), cache_target);
        let (content_type, ext) = stream_content_type_and_ext(active.mime_type.as_deref());
        let cache_tee = active
            .cache_target
            .and_then(TeeCacheWriter::new)
            .map(|tee| Arc::new(Mutex::new(tee)));
        let seq = self.state.next_seq.fetch_add(1, Ordering::Relaxed);
        let new_entry = ActiveProxyEntry {
            seq,
            source: active.source,
            user_agent: active.user_agent,
            content_length: active.content_length,
            content_type,
            initial_chunk: Arc::new(Mutex::new(None)),
            expires_at: active.expires_at,
            refresh: active.refresh,
            refresh_count: 0,
            use_range_query: false,
            cancelled: Arc::new(AtomicBool::new(false)),
            error_sink: active.error_sink,
            cache_tee,
        };

        self.state.clear_stream_error();
        let previous = {
            let mut guard = self
                .state
                .active
                .lock()
                .map_err(|_| "Stream proxy state unavailable".to_string())?;
            guard.replace(new_entry)
        };
        if let Some(old) = previous {
            old.cancel();
        }

        let url = format!(
            "http://127.0.0.1:{}/stream/{}/{seq}.{ext}",
            self.port, self.state.token
        );
        Ok(ProxiedStream {
            url,
            seq,
            content_length: media.content_length(),
        })
    }

    pub fn stop(&self) {
        self.state.clear_stream_error();
        let previous = self
            .state
            .active
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        if let Some(old) = previous {
            old.cancel();
        }
    }

    pub fn stream_error(&self) -> Option<String> {
        self.state.stream_error.lock().ok().and_then(|g| g.clone())
    }
}

impl Drop for LoopbackStreamProxy {
    fn drop(&mut self) {
        self.state.shutdown.store(true, Ordering::SeqCst);
        self.stop();

        let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
        if let Ok(stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) {
            let _ = stream.shutdown(Shutdown::Both);
        }

        if let Ok(mut guard) = self.listener_thread.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

fn generate_token() -> Result<String, String> {
    let mut bytes = [0u8; TOKEN_BYTES];
    getrandom::fill(&mut bytes).map_err(|_| "Could not generate stream proxy token".to_string())?;
    let mut hex = String::with_capacity(TOKEN_BYTES * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn accept_loop(listener: TcpListener, state: Arc<ProxyState>) {
    loop {
        if state.shutdown.load(Ordering::SeqCst) {
            break;
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                if state.shutdown.load(Ordering::SeqCst) {
                    let _ = stream.shutdown(Shutdown::Both);
                    break;
                }
                let prev = state.active_connections.fetch_add(1, Ordering::SeqCst);
                if prev >= MAX_CONCURRENT_CONNECTIONS {
                    state.active_connections.fetch_sub(1, Ordering::SeqCst);
                    let _ = send_simple_response(
                        &mut stream,
                        "503 Service Unavailable",
                        b"Too many concurrent stream requests",
                        &[],
                        false,
                    );
                    continue;
                }
                let guard = ConnectionGuard(state.clone());
                let conn_state = state.clone();
                if thread::Builder::new()
                    .name("kyuutube-stream-conn".into())
                    .spawn(move || {
                        let _guard = guard;
                        handle_connection(stream, conn_state);
                    })
                    .is_err()
                {
                    // Guard drops automatically and decrements active_connections.
                }
            }
            Err(_) => {
                if state.shutdown.load(Ordering::SeqCst) {
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

struct ParsedRequest {
    method: String,
    path: String,
    range_header: Option<String>,
}

fn read_http_request(stream: &mut TcpStream) -> Option<ParsedRequest> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    let header_end = loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > MAX_REQUEST_HEADERS_BYTES {
            return None;
        }
    };

    let head = std::str::from_utf8(&buf[..header_end]).ok()?;
    let mut lines = head.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_owned();
    let raw_target = parts.next()?;
    let version = parts.next()?;
    if parts.next().is_some() || !version.starts_with("HTTP/1.") {
        return None;
    }

    let path = raw_target
        .split_once('?')
        .map_or(raw_target, |(p, _)| p)
        .to_owned();

    let mut range_header = None;
    for line in lines {
        if let Some((name, val)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range_header = Some(val.trim().to_owned());
            }
        }
    }

    Some(ParsedRequest {
        method,
        path,
        range_header,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ByteRangeSpec {
    Bounded { start: u64, end: u64 },
    FromStart { start: u64 },
    Suffix { len: u64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ParsedRange {
    None,
    Spec(ByteRangeSpec),
    Invalid,
}

fn parse_range_header(raw: Option<&str>) -> ParsedRange {
    let Some(header) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return ParsedRange::None;
    };
    let Some((unit, spec)) = header.split_once('=') else {
        return ParsedRange::Invalid;
    };
    if !unit.trim().eq_ignore_ascii_case("bytes") {
        return ParsedRange::None;
    }
    let spec = spec.trim();
    if spec.contains(',') {
        return ParsedRange::Invalid;
    }
    let Some((start_str, end_str)) = spec.split_once('-') else {
        return ParsedRange::Invalid;
    };
    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        let Ok(len) = end_str.parse::<u64>() else {
            return ParsedRange::Invalid;
        };
        if len == 0 {
            return ParsedRange::Invalid;
        }
        return ParsedRange::Spec(ByteRangeSpec::Suffix { len });
    }

    let Ok(start) = start_str.parse::<u64>() else {
        return ParsedRange::Invalid;
    };
    if end_str.is_empty() {
        return ParsedRange::Spec(ByteRangeSpec::FromStart { start });
    }
    let Ok(end) = end_str.parse::<u64>() else {
        return ParsedRange::Invalid;
    };
    if start > end {
        return ParsedRange::Invalid;
    }
    ParsedRange::Spec(ByteRangeSpec::Bounded { start, end })
}

fn resolve_range(spec: ByteRangeSpec, total: Option<u64>) -> Result<(u64, Option<u64>), ()> {
    match spec {
        ByteRangeSpec::Bounded { start, end } => match total {
            Some(total_len) => {
                if total_len == 0 || start >= total_len {
                    Err(())
                } else {
                    Ok((start, Some(end.min(total_len - 1))))
                }
            }
            None => Ok((start, Some(end))),
        },
        ByteRangeSpec::FromStart { start } => match total {
            Some(total_len) => {
                if total_len == 0 || start >= total_len {
                    Err(())
                } else {
                    Ok((start, Some(total_len - 1)))
                }
            }
            None => Ok((start, None)),
        },
        ByteRangeSpec::Suffix { len } => match total {
            Some(total_len) if total_len > 0 => {
                let start = total_len.saturating_sub(len);
                Ok((start, Some(total_len - 1)))
            }
            _ => Err(()),
        },
    }
}

fn handle_connection(mut stream: TcpStream, state: Arc<ProxyState>) {
    let _ = stream.set_read_timeout(Some(CLIENT_IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(CLIENT_IO_TIMEOUT));
    let _ = stream.set_nodelay(true);

    let Some(req) = read_http_request(&mut stream) else {
        let _ = send_simple_response(&mut stream, "400 Bad Request", b"Bad request", &[], false);
        return;
    };

    let Some(rest) = req.path.strip_prefix("/stream/") else {
        let _ = send_simple_response(&mut stream, "404 Not Found", b"Not found", &[], false);
        return;
    };
    let Some((token, seq_str)) = rest.split_once('/') else {
        let _ = send_simple_response(&mut stream, "404 Not Found", b"Not found", &[], false);
        return;
    };
    if seq_str.contains('/') {
        let _ = send_simple_response(&mut stream, "404 Not Found", b"Not found", &[], false);
        return;
    }

    if !constant_time_eq(token.as_bytes(), state.token.as_bytes()) {
        let _ = send_simple_response(&mut stream, "403 Forbidden", b"Forbidden", &[], false);
        return;
    }

    let is_head = match req.method.as_str() {
        "GET" => false,
        "HEAD" => true,
        _ => {
            let _ = send_simple_response(
                &mut stream,
                "405 Method Not Allowed",
                b"Method not allowed",
                &[("Allow", "GET, HEAD")],
                false,
            );
            return;
        }
    };

    let Some(seq) = parse_stream_seq(seq_str) else {
        let _ = send_simple_response(&mut stream, "404 Not Found", b"Not found", &[], is_head);
        return;
    };

    let Some(snap) = state.snapshot_if_active(seq, !is_head) else {
        let _ = send_simple_response(&mut stream, "404 Not Found", b"Not found", &[], is_head);
        return;
    };

    let parsed_range = parse_range_header(req.range_header.as_deref());
    if parsed_range == ParsedRange::Invalid {
        send_416(&mut stream, snap.content_length, is_head);
        return;
    }

    if is_head {
        handle_head(&mut stream, &state, snap, parsed_range);
    } else {
        handle_get(&mut stream, &state, snap, parsed_range);
    }
}

fn cache_initial_chunk(slot: &Arc<Mutex<CachedInitialChunk>>, reader: &ChunkedRangeReader) {
    if reader.is_cancelled()
        || reader.buf_start != 0
        || reader.buf.is_empty()
        || reader.buf.len() > STREAM_INITIAL_CHUNK_BYTES as usize
    {
        return;
    }
    if let Ok(mut guard) = slot.lock() {
        *guard = Some((reader.buf.clone(), reader.total_size));
    }
}

fn load_cached_initial_chunk(
    slot: &Arc<Mutex<CachedInitialChunk>>,
) -> Option<(Vec<u8>, Option<u64>)> {
    slot.lock().ok().and_then(|guard| guard.clone())
}

fn make_reader(state: &ProxyState, snap: &ReaderSnapshot) -> ChunkedRangeReader {
    let mut reader = ChunkedRangeReader::new(
        state.client.clone(),
        snap.source.clone(),
        snap.user_agent.clone(),
        snap.content_length,
        snap.expires_at,
    );
    reader.refresh = snap.refresh.clone();
    reader.error_sink = snap.error_sink.clone();
    reader.refresh_count = snap.refresh_count;
    reader.use_range_query = snap.use_range_query;
    reader.set_cancel_flag(snap.cancelled.clone());
    reader.cache_tee = snap.cache_tee.clone();
    reader
}

fn handle_head(
    stream: &mut TcpStream,
    state: &ProxyState,
    snap: ReaderSnapshot,
    parsed_range: ParsedRange,
) {
    let mut total_size = snap.content_length;
    if total_size.is_none() {
        if let Some((_, cached_total)) = load_cached_initial_chunk(&snap.initial_chunk) {
            total_size = cached_total;
        }
    }
    if total_size.is_none() {
        let initial_rc = snap.refresh_count;
        let mut reader = make_reader(state, &snap);
        if reader.fetch_chunk(0).is_err() {
            if !reader.is_cancelled() {
                let _ = send_simple_response(
                    stream,
                    "502 Bad Gateway",
                    b"Upstream media stream unavailable",
                    &[],
                    true,
                );
            }
            return;
        }
        cache_initial_chunk(&snap.initial_chunk, &reader);
        state.sync_reader_state(snap.seq, &reader, initial_rc);
        total_size = reader.total_size;
    }

    match parsed_range {
        ParsedRange::None => {
            let _ = send_stream_headers(stream, "200 OK", None, total_size, snap.content_type);
        }
        ParsedRange::Spec(spec) => {
            let Ok((start, end_opt)) = resolve_range(spec, total_size) else {
                send_416(stream, total_size, true);
                return;
            };
            let content_range = format_content_range(start, end_opt, total_size);
            let content_length = end_opt.map(|end| end - start + 1);
            let _ = send_stream_headers(
                stream,
                "206 Partial Content",
                Some(&content_range),
                content_length,
                snap.content_type,
            );
        }
        ParsedRange::Invalid => send_416(stream, total_size, true),
    }
}

fn handle_get(
    stream: &mut TcpStream,
    state: &ProxyState,
    snap: ReaderSnapshot,
    parsed_range: ParsedRange,
) {
    let initial_rc = snap.refresh_count;
    let mut reader = make_reader(state, &snap);

    let (requested_start, mut resolved_end, is_range) = match parsed_range {
        ParsedRange::None => (0, None, false),
        ParsedRange::Invalid => {
            send_416(stream, snap.content_length, false);
            return;
        }
        ParsedRange::Spec(spec) => {
            if let Some(known_total) = snap.content_length {
                let Ok((start, end_opt)) = resolve_range(spec, Some(known_total)) else {
                    send_416(stream, Some(known_total), false);
                    return;
                };
                (start, end_opt, true)
            } else {
                match spec {
                    ByteRangeSpec::Suffix { .. } => {
                        if let Some((_, cached_total)) =
                            load_cached_initial_chunk(&snap.initial_chunk)
                        {
                            reader.total_size = reader.total_size.or(cached_total);
                        }
                        if reader.total_size.is_none() {
                            if reader.fetch_chunk(0).is_err() {
                                if !reader.is_cancelled() {
                                    let _ = send_simple_response(
                                        stream,
                                        "502 Bad Gateway",
                                        b"Upstream media stream unavailable",
                                        &[],
                                        false,
                                    );
                                }
                                return;
                            }
                            cache_initial_chunk(&snap.initial_chunk, &reader);
                            state.sync_reader_state(snap.seq, &reader, initial_rc);
                        }
                        let Ok((start, end_opt)) = resolve_range(spec, reader.total_size) else {
                            send_416(stream, reader.total_size, false);
                            return;
                        };
                        (start, end_opt, true)
                    }
                    ByteRangeSpec::Bounded { start, end } => (start, Some(end), true),
                    ByteRangeSpec::FromStart { start } => (start, None, true),
                }
            }
        }
    };

    reader.seek_to(requested_start);
    let fetched = if requested_start == 0 {
        if let Some((cached_buf, cached_total)) = load_cached_initial_chunk(&snap.initial_chunk) {
            reader.buf_start = 0;
            reader.buf = cached_buf;
            if reader.total_size.is_none() {
                reader.total_size = cached_total;
            }
            if let Some(tee) = &reader.cache_tee {
                if !reader.is_cancelled() {
                    if let Ok(mut guard) = tee.lock() {
                        guard.record_chunk(0, &reader.buf);
                        guard.finish_if_complete(reader.total_size, false);
                    }
                }
            }
            reader.buf.len()
        } else {
            match reader.fetch_chunk(0) {
                Ok(n) => {
                    cache_initial_chunk(&snap.initial_chunk, &reader);
                    n
                }
                Err(_) => {
                    if !reader.is_cancelled() {
                        let _ = send_simple_response(
                            stream,
                            "502 Bad Gateway",
                            b"Upstream media stream unavailable",
                            &[],
                            false,
                        );
                    }
                    return;
                }
            }
        }
    } else {
        match reader.fetch_chunk(requested_start) {
            Ok(n) => n,
            Err(_) => {
                if !reader.is_cancelled() {
                    let _ = send_simple_response(
                        stream,
                        "502 Bad Gateway",
                        b"Upstream media stream unavailable",
                        &[],
                        false,
                    );
                }
                return;
            }
        }
    };
    state.sync_reader_state(snap.seq, &reader, initial_rc);

    if reader.is_cancelled() {
        return;
    }

    let total_size = reader.total_size;
    if is_range {
        if fetched == 0 || total_size.is_some_and(|t| requested_start >= t) {
            send_416(stream, total_size, false);
            return;
        }
        if let Some(total) = total_size {
            let max_end = total - 1;
            resolved_end = Some(resolved_end.map_or(max_end, |e| e.min(max_end)));
        }
        let content_length = resolved_end.map(|end| end - requested_start + 1);
        let content_range = format_content_range(requested_start, resolved_end, total_size);
        let status = if total_size.is_none() && requested_start == 0 && resolved_end.is_none() {
            "200 OK"
        } else {
            "206 Partial Content"
        };
        let cr_opt = (status == "206 Partial Content").then_some(content_range.as_str());
        if send_stream_headers(stream, status, cr_opt, content_length, snap.content_type).is_err()
        {
            return;
        }
    } else if send_stream_headers(stream, "200 OK", None, total_size, snap.content_type).is_err() {
        return;
    }

    let mut remaining = resolved_end.map(|end| end - requested_start + 1);
    let mut buf = [0u8; COPY_BUF_BYTES];
    loop {
        if reader.is_cancelled() {
            break;
        }
        let to_read = match remaining {
            Some(0) => break,
            Some(rem) => (rem as usize).min(buf.len()),
            None => buf.len(),
        };
        let n = match reader.read_bytes(&mut buf[..to_read]) {
            Ok(n) => n,
            Err(_) => break,
        };
        if n == 0 {
            if remaining.is_none() {
                reader.finish_cache_on_eof();
            }
            break;
        }
        if stream.write_all(&buf[..n]).is_err() {
            // Client closed the loopback socket early (normal during seek/pause/stop).
            break;
        }
        if let Some(rem) = remaining.as_mut() {
            *rem -= n as u64;
        }
    }
    state.sync_reader_state(snap.seq, &reader, initial_rc);
    let _ = stream.flush();
}

fn format_content_range(start: u64, end_opt: Option<u64>, total: Option<u64>) -> String {
    let total_str = total.map_or_else(|| "*".to_string(), |t| t.to_string());
    match end_opt {
        Some(end) => format!("bytes {start}-{end}/{total_str}"),
        None => format!("bytes {start}-/{total_str}"),
    }
}

fn send_416(stream: &mut TcpStream, total: Option<u64>, is_head: bool) {
    let content_range = match total {
        Some(total_len) => format!("bytes */{total_len}"),
        None => "bytes */*".to_string(),
    };
    let _ = send_simple_response(
        stream,
        "416 Range Not Satisfiable",
        b"Range not satisfiable",
        &[
            ("Accept-Ranges", "bytes"),
            ("Content-Range", &content_range),
        ],
        is_head,
    );
}

fn send_stream_headers(
    stream: &mut TcpStream,
    status: &str,
    content_range: Option<&str>,
    content_length: Option<u64>,
    content_type: &str,
) -> std::io::Result<()> {
    let mut header = format!(
        "HTTP/1.1 {status}\r\nAccept-Ranges: bytes\r\nContent-Type: {content_type}\r\nCache-Control: no-store\r\nConnection: close\r\n"
    );
    if let Some(cr) = content_range {
        header.push_str("Content-Range: ");
        header.push_str(cr);
        header.push_str("\r\n");
    }
    if let Some(len) = content_length {
        header.push_str("Content-Length: ");
        header.push_str(&len.to_string());
        header.push_str("\r\n");
    }
    header.push_str("\r\n");
    stream.write_all(header.as_bytes())?;
    stream.flush()
}

fn send_simple_response(
    stream: &mut TcpStream,
    status: &str,
    body: &[u8],
    extra_headers: &[(&str, &str)],
    is_head: bool,
) -> std::io::Result<()> {
    let mut header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n",
        body.len()
    );
    for (name, val) in extra_headers {
        header.push_str(name);
        header.push_str(": ");
        header.push_str(val);
        header.push_str("\r\n");
    }
    header.push_str("\r\n");
    stream.write_all(header.as_bytes())?;
    if !is_head && !body.is_empty() {
        stream.write_all(body)?;
    }
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::TEMP_COUNTER;
    use std::{fs, path::PathBuf};

    struct RawResponse {
        status: u16,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
    }

    impl RawResponse {
        fn header(&self, name: &str) -> Option<&str> {
            self.headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.as_str())
        }
    }

    fn send_raw_http(url: &str, method: &str, extra_headers: &[(&str, &str)]) -> RawResponse {
        let stripped = url.strip_prefix("http://").expect("http url");
        let (addr, path) = stripped.split_once('/').expect("addr and path");
        let mut stream = TcpStream::connect(addr).expect("connect proxy");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut req = format!("{method} /{path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n");
        for (k, v) in extra_headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes()).unwrap();
        stream.flush().unwrap();

        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).unwrap();
        let split = raw
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .expect("response header separator");
        let head = std::str::from_utf8(&raw[..split]).expect("utf8 headers");
        let body = raw[split + 4..].to_vec();
        let mut lines = head.split("\r\n");
        let status_line = lines.next().expect("status line");
        let status: u16 = status_line
            .split_whitespace()
            .nth(1)
            .expect("status code")
            .parse()
            .unwrap();
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
            .collect();
        RawResponse {
            status,
            headers,
            body,
        }
    }

    fn spawn_range_upstream_with_counter(
        payload: Arc<Vec<u8>>,
        require_path: Option<&'static str>,
    ) -> (SocketAddr, Arc<AtomicBool>, Arc<AtomicUsize>, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_clone = stop.clone();
        let requests = Arc::new(AtomicUsize::new(0));
        let requests_clone = requests.clone();
        let handle = thread::spawn(move || {
            while !stop_clone.load(Ordering::SeqCst) {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                if stop_clone.load(Ordering::SeqCst) {
                    break;
                }
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut req_buf = [0u8; 4096];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                if n == 0 {
                    continue;
                }
                requests_clone.fetch_add(1, Ordering::SeqCst);
                let req_str = String::from_utf8_lossy(&req_buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                if let Some(required) = require_path {
                    if !first_line.contains(required) {
                        let resp =
                            "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        let _ = stream.write_all(resp.as_bytes());
                        continue;
                    }
                }
                let range_line = req_str
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("range: bytes="));
                if let Some(line) = range_line {
                    let spec = line.split_once("bytes=").unwrap().1.trim();
                    let (s_str, e_str) = spec.split_once('-').unwrap();
                    let start: usize = s_str.parse().unwrap();
                    let total = payload.len();
                    if start >= total {
                        let resp = format!(
                            "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{total}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        continue;
                    }
                    let req_end: usize = if e_str.is_empty() {
                        total - 1
                    } else {
                        e_str.parse().unwrap()
                    };
                    let end = req_end.min(total - 1);
                    let slice = &payload[start..=end];
                    let header = format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        slice.len()
                    );
                    let _ = stream.write_all(header.as_bytes());
                    let _ = stream.write_all(slice);
                } else {
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload.len()
                    );
                    let _ = stream.write_all(header.as_bytes());
                    let _ = stream.write_all(&payload);
                }
            }
        });
        (addr, stop, requests, handle)
    }

    fn spawn_range_upstream(
        payload: Arc<Vec<u8>>,
        require_path: Option<&'static str>,
    ) -> (SocketAddr, Arc<AtomicBool>, JoinHandle<()>) {
        let (addr, stop, _requests, handle) =
            spawn_range_upstream_with_counter(payload, require_path);
        (addr, stop, handle)
    }

    fn stop_upstream(addr: SocketAddr, stop: &AtomicBool, handle: JoinHandle<()>) {
        stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(200));
        let _ = handle.join();
    }

    fn temp_test_dir(name: &str) -> PathBuf {
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "kyuutube-proxy-test-{name}-{}-{seq}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn test_media(url: String, content_length: Option<u64>) -> RemoteMedia {
        RemoteMedia::from_raw_parts(url, SystemTime::now() + Duration::from_secs(3600), None, content_length)
    }

    #[test]
    fn proxy_serves_full_get_range_slices_and_head() {
        let payload: Arc<Vec<u8>> = Arc::new((0..4096).map(|i| (i % 251) as u8).collect());
        let (addr, stop, srv) = spawn_range_upstream(payload.clone(), None);

        let proxy = LoopbackStreamProxy::start().unwrap();
        let media = test_media(
            format!("http://{addr}/videoplayback?expire=9999999999"),
            Some(payload.len() as u64),
        );
        let stream = proxy.register_stream(&media, None, None).unwrap();
        assert!(stream.url.starts_with("http://127.0.0.1:"));
        assert!(stream.url.ends_with(".m4a"), "expected .m4a suffix: {}", stream.url);
        assert_eq!(stream.content_length, Some(4096));

        // 1. Full GET
        let full = send_raw_http(&stream.url, "GET", &[]);
        assert_eq!(full.status, 200);
        assert_eq!(full.header("accept-ranges"), Some("bytes"));
        assert_eq!(full.header("content-type"), Some("audio/mp4"));
        assert_eq!(full.header("cache-control"), Some("no-store"));
        assert_eq!(full.header("connection"), Some("close"));
        assert_eq!(full.header("content-length"), Some("4096"));
        assert_eq!(full.body, *payload);

        // 2. AVPlayer-style bytes=0-1 probe followed by bytes=2- slice
        let probe = send_raw_http(&stream.url, "GET", &[("Range", "bytes=0-1")]);
        assert_eq!(probe.status, 206);
        assert_eq!(probe.header("content-range"), Some("bytes 0-1/4096"));
        assert_eq!(probe.header("content-length"), Some("2"));
        assert_eq!(probe.header("content-type"), Some("audio/mp4"));
        assert_eq!(probe.header("accept-ranges"), Some("bytes"));
        assert_eq!(probe.header("cache-control"), Some("no-store"));
        assert_eq!(probe.header("connection"), Some("close"));
        assert_eq!(probe.body, payload[..2]);

        let rest = send_raw_http(&stream.url, "GET", &[("Range", "bytes=2-")]);
        assert_eq!(rest.status, 206);
        assert_eq!(rest.header("content-range"), Some("bytes 2-4095/4096"));
        assert_eq!(rest.header("content-length"), Some("4094"));
        assert_eq!(rest.body, payload[2..]);

        // 3. Bounded mid-file slice
        let mid = send_raw_http(&stream.url, "GET", &[("Range", "bytes=100-199")]);
        assert_eq!(mid.status, 206);
        assert_eq!(mid.header("content-range"), Some("bytes 100-199/4096"));
        assert_eq!(mid.header("content-length"), Some("100"));
        assert_eq!(mid.body, payload[100..200]);

        // 4. HEAD (full & ranged, headers only)
        let head = send_raw_http(&stream.url, "HEAD", &[]);
        assert_eq!(head.status, 200);
        assert_eq!(head.header("content-length"), Some("4096"));
        assert_eq!(head.header("accept-ranges"), Some("bytes"));
        assert_eq!(head.header("content-type"), Some("audio/mp4"));
        assert!(head.body.is_empty());

        let head_range = send_raw_http(&stream.url, "HEAD", &[("Range", "bytes=0-1")]);
        assert_eq!(head_range.status, 206);
        assert_eq!(head_range.header("content-range"), Some("bytes 0-1/4096"));
        assert_eq!(head_range.header("content-length"), Some("2"));
        assert!(head_range.body.is_empty());

        let head_416 = send_raw_http(&stream.url, "HEAD", &[("Range", "bytes=9999-")]);
        assert_eq!(head_416.status, 416);
        assert_eq!(head_416.header("content-range"), Some("bytes */4096"));
        assert!(head_416.body.is_empty());

        drop(proxy);
        stop_upstream(addr, &stop, srv);
    }

    #[test]
    fn proxy_emits_mime_content_type_rejects_bad_ext_and_caches_initial_chunk() {
        let payload: Arc<Vec<u8>> = Arc::new((0..4096).map(|i| (i % 233) as u8).collect());
        let (addr, stop, requests, srv) = spawn_range_upstream_with_counter(payload.clone(), None);

        let proxy = LoopbackStreamProxy::start().unwrap();
        let webm_media = test_media(
            format!("http://{addr}/videoplayback?expire=9999999999"),
            Some(payload.len() as u64),
        )
        .with_mime_type(Some("audio/webm; codecs=\"opus\"".into()));
        let stream = proxy.register_stream(&webm_media, None, None).unwrap();
        assert!(stream.url.ends_with(".webm"), "expected .webm suffix: {}", stream.url);

        // Two requests starting at byte 0 only hit upstream once.
        let probe = send_raw_http(&stream.url, "GET", &[("Range", "bytes=0-1")]);
        assert_eq!(probe.status, 206);
        assert_eq!(probe.header("content-type"), Some("audio/webm"));
        assert_eq!(probe.body, payload[..2]);

        let replay = send_raw_http(&stream.url, "GET", &[("Range", "bytes=0-100")]);
        assert_eq!(replay.status, 206);
        assert_eq!(replay.header("content-type"), Some("audio/webm"));
        assert_eq!(replay.body, payload[..101]);
        assert_eq!(requests.load(Ordering::SeqCst), 1);

        // Extensionless legacy path still resolves, while bad suffixes return 404.
        let base_url = stream.url.strip_suffix(".webm").unwrap();
        assert_eq!(send_raw_http(base_url, "HEAD", &[]).status, 200);
        for bad_ext in [".html", "..m4a", ".m4a.txt"] {
            assert_eq!(
                send_raw_http(&format!("{base_url}{bad_ext}"), "GET", &[]).status,
                404,
                "expected 404 for {bad_ext}"
            );
        }

        drop(proxy);
        stop_upstream(addr, &stop, srv);
    }

    #[test]
    fn proxy_enforces_token_seq_method_and_range_validation() {
        let payload: Arc<Vec<u8>> = Arc::new((0..1024).map(|i| (i % 199) as u8).collect());
        let (addr, stop, srv) = spawn_range_upstream(payload.clone(), None);

        let proxy = LoopbackStreamProxy::start().unwrap();
        let media = test_media(
            format!("http://{addr}/videoplayback?expire=9999999999"),
            Some(payload.len() as u64),
        );
        let first = proxy.register_stream(&media, None, None).unwrap();

        // 403 on invalid token
        let bad_token_url = first.url.replace(&proxy.state.token, &"0".repeat(TOKEN_BYTES * 2));
        let resp_403 = send_raw_http(&bad_token_url, "GET", &[]);
        assert_eq!(resp_403.status, 403);

        // 405 on POST
        let resp_405 = send_raw_http(&first.url, "POST", &[]);
        assert_eq!(resp_405.status, 405);
        assert_eq!(resp_405.header("allow"), Some("GET, HEAD"));

        // 416 on invalid / unsatisfiable ranges
        for bad_range in ["bytes=1024-", "bytes=2000-2001", "bytes=50-10", "bytes=abc-def"] {
            let resp_416 = send_raw_http(&first.url, "GET", &[("Range", bad_range)]);
            assert_eq!(resp_416.status, 416, "expected 416 for {bad_range}");
            assert_eq!(resp_416.header("content-range"), Some("bytes */1024"));
        }

        // 404 on stale seq after register_stream rotation
        let second = proxy.register_stream(&media, None, None).unwrap();
        assert_ne!(first.seq, second.seq);
        assert_eq!(send_raw_http(&first.url, "GET", &[]).status, 404);
        assert_eq!(send_raw_http(&second.url, "GET", &[]).status, 200);

        // 404 after stop()
        proxy.stop();
        assert_eq!(send_raw_http(&second.url, "GET", &[]).status, 404);

        drop(proxy);
        stop_upstream(addr, &stop, srv);
    }

    #[test]
    fn proxy_rotates_lease_on_upstream_403_and_never_leaks_url() {
        let payload: Arc<Vec<u8>> = Arc::new((0..2048).map(|i| (i % 173) as u8).collect());
        let (addr, stop, srv) = spawn_range_upstream(payload.clone(), Some("/fresh"));

        let proxy = LoopbackStreamProxy::start().unwrap();
        let secret = "TOP_SECRET_GOOGLEVIDEO_SIG_9876";
        let initial = test_media(
            format!("http://{addr}/expired?expire=9999999999&sig={secret}"),
            Some(payload.len() as u64),
        );
        let refresh_hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = refresh_hits.clone();
        let fresh_url = format!("http://{addr}/fresh?expire=9999999999&sig={secret}");
        let refresh: StreamRefreshFn = Arc::new(move || {
            hits_clone.fetch_add(1, Ordering::SeqCst);
            Ok(test_media(fresh_url.clone(), Some(2048)))
        });

        let stream = proxy.register_stream(&initial, Some(refresh), None).unwrap();
        let resp = send_raw_http(&stream.url, "GET", &[("Range", "bytes=0-1")]);
        assert_eq!(resp.status, 206);
        assert_eq!(resp.body, payload[..2]);
        assert_eq!(refresh_hits.load(Ordering::SeqCst), 1);
        assert!(proxy.stream_error().is_none());

        // Subsequent slice reuses the rotated lease without triggering another refresh
        let rest = send_raw_http(&stream.url, "GET", &[("Range", "bytes=2-")]);
        assert_eq!(rest.status, 206);
        assert_eq!(rest.body, payload[2..]);
        assert_eq!(refresh_hits.load(Ordering::SeqCst), 1);

        // Permanent 403 without refresh records error and does not leak secret URL
        let failing = test_media(
            format!("http://{addr}/still-denied?expire=9999999999&sig={secret}"),
            Some(payload.len() as u64),
        );
        let fail_stream = proxy.register_stream(&failing, None, None).unwrap();
        let fail_resp = send_raw_http(&fail_stream.url, "GET", &[]);
        assert_eq!(fail_resp.status, 502);
        let body_text = String::from_utf8_lossy(&fail_resp.body);
        assert!(!body_text.contains(secret));
        let recorded = proxy.stream_error().expect("stream_error recorded");
        assert!(recorded.contains("403"));
        assert!(!recorded.contains(secret));

        drop(proxy);
        stop_upstream(addr, &stop, srv);
    }

    #[test]
    fn proxy_tees_sequential_ranges_to_cache_across_probe_and_tail() {
        let dir = temp_test_dir("cache-tee");
        let target_path = dir.join("streamed.m4a");
        // Larger than STREAM_INITIAL_CHUNK_BYTES (512 KiB) so probe + tail span multiple chunks.
        let payload: Arc<Vec<u8>> = Arc::new((0..(600 * 1024)).map(|i| (i % 241) as u8).collect());
        let (addr, stop, srv) = spawn_range_upstream(payload.clone(), None);

        let completed = Arc::new(AtomicU64::new(0));
        let completed_cb = completed.clone();
        let cache_target = StreamCacheTarget {
            target_path: target_path.clone(),
            max_bytes: 2 * 1024 * 1024,
            on_complete: Arc::new(move |n| completed_cb.store(n, Ordering::SeqCst)),
        };

        let proxy = LoopbackStreamProxy::start().unwrap();
        let media = test_media(
            format!("http://{addr}/videoplayback?expire=9999999999"),
            Some(payload.len() as u64),
        );
        let stream = proxy.register_stream(&media, None, Some(cache_target)).unwrap();

        let probe = send_raw_http(&stream.url, "GET", &[("Range", "bytes=0-1")]);
        assert_eq!(probe.status, 206);
        assert_eq!(probe.body, payload[..2]);
        assert!(!target_path.exists());

        let tail = send_raw_http(&stream.url, "GET", &[("Range", "bytes=2-")]);
        assert_eq!(tail.status, 206);
        assert_eq!(tail.body.len(), payload.len() - 2);
        assert_eq!(tail.body, payload[2..]);

        assert_eq!(completed.load(Ordering::SeqCst), payload.len() as u64);
        assert_eq!(fs::read(&target_path).unwrap(), *payload);

        let stray_parts: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".part."))
            .collect();
        assert!(stray_parts.is_empty());

        drop(proxy);
        stop_upstream(addr, &stop, srv);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn proxy_shuts_down_listener_on_drop() {
        let proxy = LoopbackStreamProxy::start().unwrap();
        let addr = SocketAddr::from(([127, 0, 0, 1], proxy.port));
        assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok());
        drop(proxy);
        assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_err());
    }
}
