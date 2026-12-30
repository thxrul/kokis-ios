// Material 3 adaptive desktop shell, views, queues, playlists, downloads, history, settings & FX.
(() => {
  const invoke = window.__TAURI__.core.invoke;
  const $ = (id) => document.getElementById(id);
  const {
    safeThumbUrl, cachedArtSrc, deriveLowResThumb, makeThumbImg, setSvgHidden,
    createSvgIcon, isYt4x3Thumb, describeError,
  } = window.__KYUUTUBE_UI__;

  const VIEWS = ['home', 'library', 'downloads', 'settings'];
  const VIEW_LABELS = {
    home: 'Home',
    library: 'Library',
    downloads: 'Offline downloads',
    history: 'History & stats',
    settings: 'Settings & Audio FX',
  };
  const VALID_THEMES = new Set(['dark', 'light', 'black']);
  const VALID_CONTRASTS = new Set(['standard', 'medium', 'high']);
  const VALID_PALETTES = new Set(['violet', 'ocean', 'forest', 'amber', 'rose']);
  const VALID_BLUR = new Set(['off', 'subtle', 'balanced', 'deep', 'custom']);
  const VALID_BG_STYLES = new Set(['ambient', 'album-art', 'minimal']);
  const VALID_GLASS = new Set(['subtle', 'balanced', 'solid']);
  const VALID_SIDEBAR = new Set(['auto-hide', 'pinned']);
  const VALID_SIDEBAR_POSITIONS = new Set(['left', 'right']);
  const VALID_SIDEBAR_STYLES = new Set(['unified', 'pills']);
  const VALID_PINNED_KINDS = new Set(['playlist', 'album', 'local_playlist', 'likes']);
  const MAX_PINNED_QUICK_ACCESS = 16;
  const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const PLAYLIST_BROWSE_RE = /^(VL|PL|OLAK5uy_|RDCLAK5uy_|LM|FEmusic_liked_videos)/;
  const ICON_PLAY_NEXT = ['M5 5l9 7-9 7V5zM19 5v14'];
  const ICON_QUEUE_ADD = ['M3 6h12M3 10h12M3 14h8M15 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 0v-6l4-1M19 4v6M16 7h6'];
  const ICON_PLAYLIST_ADD = ['M3 6h12M3 11h12M3 16h8M18 11v8M14 15h8'];
  const ICON_DOWNLOAD = ['M12 3v12m0 0l-4-4m4 4l4-4M4 19h16'];
  const ICON_PIN = ['M16 3l5 5-4 1-4 4 2 5-2 2-4-5-5 4 4-5-5-4 2-2 5 2 4-4 1-4z'];
  const ICON_MORE = ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'];
  const VALID_DENSITY = new Set(['compact', 'comfortable', 'spacious']);
  const VALID_ROUNDNESS = new Set(['sharp', 'balanced', 'expressive']);
  const VALID_PLAYER_STYLE = new Set(['docked', 'floating']);
  const VALID_FONT_SCALES = new Set([90, 100, 110, 115]);
  const VALID_STARTUP_VIEWS = new Set(['home', 'library', 'downloads']);
  const VALID_LYRICS_SIZES = new Set(['small', 'medium', 'large', 'xlarge']);
  const VALID_LYRICS_ALIGNS = new Set(['left', 'center']);
  const VALID_MOTION = new Set(['system', 'reduced']);
  const VALID_FULLSCREEN_ART_STYLES = new Set(['blended', 'framed']);
  const CUSTOM_DEFAULTS = {
    theme: 'dark',
    contrast: 'standard',
    palette: 'violet',
    accent_hue: null,
    dynamic_colors: false,
    animated_covers: true,
    fullscreen_art_style: 'blended',
    scrubber_style: 'straight',
    blur_intensity: 'balanced',
    blur_custom_px: 14,
    background_brightness: 100,
    background_style: 'ambient',
    glass_translucency: 'balanced',
    sidebar_mode: 'auto-hide',
    sidebar_position: 'left',
    sidebar_style: 'unified',
    quick_access_enabled: false,
    pinned_quick_access: [],
    ui_density: 'comfortable',
    corner_roundness: 'balanced',
    player_bar_style: 'docked',
    font_scale: 100,
    startup_view: 'home',
    lyrics_font_size: 'medium',
    lyrics_align: 'left',
    lyrics_blur_inactive: true,
    lyrics_show_backdrop: true,
    lyrics_glow: 1,
    motion_mode: 'system',
    default_volume: 70,
    autoplay_related: true,
  };
  const EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bass_boost: [6, 5, 4, 2, 0, 0, 0, 0, 1, 1],
    vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
    treble: [0, 0, 0, 0, 0, 1, 3, 5, 6, 6],
    acoustic: [3, 2, 1, 0, 1, 2, 2, 3, 2, 1],
    electronic: [5, 4, 2, 0, -2, 0, 2, 4, 5, 4],
  };

  let connected = document.documentElement.dataset.accountVerified === 'true';
  let guest = document.documentElement.dataset.guestMode === 'true';
  const canBrowse = () => connected || guest;
  let activeView = 'home';
  let userNavigated = false;
  let startupApplied = false;
  let activeHomeTab = 'home';
  let activeLibTab = connected ? 'likes' : 'local';
  let userPickedLibTab = false;
  let remoteLibTracks = [];
  let detailTracks = [];
  let currentDetailMeta = null;
  let localPlaylists = [];
  let lastRemoteHomePlaylists = [];
  let selectedPlaylistId = null;
  let pickerTrack = null;
  let queueData = { items: [], current_index: null, shuffle: false, repeat: 'off' };
  let queueDrawerOpen = false;
  let sheetQueueOpen = false;
  let sheetLyricsFocus = false;
  let sheetCoverFullscreen = false;
  let sheetCloseTimer = null;
  let sheetOpener = null;
  let lastSheetSyncedTrackId = null;
  let lastSheetMetaKey = '';
  let lastSheetPlayKey = '';
  let lastSheetMuteKey = '';
  let lastSheetTimeText = '';
  let lastSheetDurText = '';
  let lastSheetVolVal = '';
  let lastSheetScrubberPct = '';
  let lastSheetScrubberPlaying = null;
  let lastSheetMotionKey = '';
  const SETTINGS_TABS = ['account', 'appearance', 'layout', 'playback', 'lyrics', 'audiofx', 'data'];
  let activeSettingsTab = 'account';
  const renderedQueue = { drawer: null, sheet: null };
  const queueListRowMaps = new WeakMap();
  const queueRowTracks = new WeakMap();
  let syncedLyricsLines = [];
  let syncedLineEls = [];
  let syncedListEl = null;
  let lastActiveLyricIdx = -1;
  let lyricsTrackId = null;
  let lyricsLoadedTrackId = null;
  let lyricsInFlightTrackId = null;
  let lyricsInFlightPromise = null;
  let lyricsUserScrollUntil = 0;
  const savedTrackIds = new Set();
  const downloadJobs = new Map();
  let lastDownloadsOverview = null;
  const likedTrackIds = new Set();
  const LIKED_TRACKS_STORAGE_KEY = 'kyuutube.liked_tracks';
  const themedDropdownRegistry = new Map();
  let lyricsScrollRaf = null;

  function loadLikedTrackIds() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(LIKED_TRACKS_STORAGE_KEY);
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (const id of arr) {
          if (typeof id === 'string' && YT_ID_RE.test(id)) likedTrackIds.add(id);
        }
      }
    } catch (_) { /* Storage unavailable. */ }
  }

  function persistLikedTrackIds() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(LIKED_TRACKS_STORAGE_KEY, JSON.stringify([...likedTrackIds].slice(0, 1000)));
    } catch (_) { /* Storage unavailable. */ }
  }

  function mergeLikedTracks(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    let changed = false;
    for (const t of tracks) {
      if (t && typeof t.id === 'string' && YT_ID_RE.test(t.id) && !likedTrackIds.has(t.id)) {
        likedTrackIds.add(t.id);
        changed = true;
      }
    }
    if (changed) {
      persistLikedTrackIds();
      const current = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
      if (current && current.id) syncHeartButtons(current.id);
    }
  }
  let sleepPollTimer = null;
  let sleepState = { active: false, remaining_seconds: 0 };
  let snackbarTimer = null;
  let loadedHomeKey = null;
  let loadedLibKey = null;
  let lastBgArtUrl = '';
  let lastSheetArtUrl = '';
  let lastSheetBlurUrl = '';
  let lastSheetBackdropUrl = '';
  let lastSheetFramedUrl = '';
  let lastSheetFocusArtUrl = '';
  let lastThemeSig = '';
  let lyricsLoadGen = 0;
  const playlistPrefetchDone = new Set();
  const playlistPrefetchInFlight = new Set();
  const artworkCache = new Map();
  const artworkInFlight = new Map();
  const motionArtCache = new Map();
  const motionArtInFlight = new Set();
  let motionTrackId = '';
  let motionArtUrl = '';
  let motionVideoEl = null;
  const artworkQueue = [];
  let artworkActiveCount = 0;
  const ARTWORK_MAX_CONCURRENCY = 3;
  const rowArtworkTargets = new Map();
  let rowArtObserver = null;
  const containerArtGen = new WeakMap();
  const thumbGen = new WeakMap();
  const trackPlayCounts = new Map();
  const playlistMosaicCache = new Map();
  let lastCountedTrackId = null;
  let ctxState = null;
  let dynamicAccentState = null;
  const artworkColorCache = new Map();
  const GRAYSCALE_SENTINEL = Object.freeze({ grayscale: true });
  let dynamicColorGen = 0;
  let lastDynamicArtUrl = '';
  let dynamicColorInFlightUrl = '';
  let dynamicAccentResolvedUrl = '';
  let lastPlaybackTrackId = null;
  let colorExtractCanvas = null;
  let colorExtractCtx = null;
  let qaTooltipBound = false;
  let qaRendering = false;
  let contextMenuBound = false;
  let lastPlatformInfo = { os: 'desktop', is_mobile: false, default_design: 'material3', audio_backend: 'libmpv' };
  let lastSystemAppearance = null;
  let materialYouAccent = null;
  let systemReducedTransparency = false;
  let lastSystemBarsKey = '';
  let lastCanGoBack = null;
  let lastNativeGlassKey = '';
  let automotiveSyncTimer = null;
  const authCacheKey = () => `${connected ? '1' : '0'}:${guest ? '1' : '0'}`;

  let settingsState = {
    ...CUSTOM_DEFAULTS,
    download_quota_mb: 512,
    resume_queue: true,
    audio_fx: {
      eq_enabled: false,
      eq_preset: 'flat',
      eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      tempo: 1.0,
      pitch: 1.0,
      normalize: false,
      skip_silence: false,
      gapless: true,
      quality: 'high',
    },
  };

  function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${mins}m`;
    return `${mins}m`;
  }

  function formatCountdown(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    const val = Math.max(0, Number(bytes) || 0);
    if (val >= 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(1)} MB`;
    if (val >= 1024) return `${Math.round(val / 1024)} KB`;
    return `${val} B`;
  }

  function toQueueTrack(item) {
    return {
      id: item.id,
      title: item.title || 'Unknown title',
      artist: item.artist || item.subtitle || 'Unknown artist',
      album: item.album || null,
      duration_text: item.duration_text || null,
      thumbnail_url: safeThumbUrl(item.thumbnail_url) || null,
    };
  }

  function setStatus(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function showSnackbar(message, opts = {}) {
    const bar = $('app-snackbar');
    const label = $('snackbar-message');
    if (!bar || !label || !message) return;
    const variant = opts && opts.variant === 'error' ? 'error' : 'info';
    label.textContent = String(message);
    if (bar.dataset) bar.dataset.variant = variant;
    bar.setAttribute?.('data-variant', variant);
    setElementClass(bar, 'md3-snackbar--error', variant === 'error');
    bar.hidden = false;
    if (snackbarTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(snackbarTimer);
    }
    if (typeof setTimeout === 'function') {
      snackbarTimer = setTimeout(() => {
        bar.hidden = true;
        snackbarTimer = null;
      }, variant === 'error' ? 6000 : 4000);
    }
  }

  function notifyError(statusId, message) {
    const raw = String(message ?? '');
    const split = raw.indexOf(': ');
    const prefix = split > 0 ? raw.slice(0, split + 2) : '';
    const detail = split > 0 ? raw.slice(split + 2) : raw;
    const text = `${prefix}${describeError(detail, raw)}`;
    if (statusId) setStatus(statusId, text);
    showSnackbar(text, { variant: 'error' });
  }

  function mountProgressiveThumb(container, track, fallbackText = '♪') {
    if (!container) return;
    const gen = (thumbGen.get(container) || 0) + 1;
    thumbGen.set(container, gen);
    const trackId = track && track.id;
    const cached = trackId ? artworkCache.get(trackId) : '';
    const rawHigh = cached || (track && track.thumbnail_url);
    const highUrl = safeThumbUrl(rawHigh);
    const lowUrl = safeThumbUrl(deriveLowResThumb(highUrl || rawHigh, trackId));

    if (!highUrl) {
      if (lowUrl) container.replaceChildren(makeThumbImg(lowUrl, 'is-loaded'));
      else container.textContent = fallbackText;
      return;
    }

    if (typeof Image !== 'function') {
      container.replaceChildren(makeThumbImg(highUrl, 'is-loaded'));
      return;
    }

    if (lowUrl && lowUrl !== highUrl && typeof container.append === 'function') {
      const lowImg = makeThumbImg(lowUrl, 'is-lowres');
      const hi = makeThumbImg(highUrl, 'art-img-layer');
      hi.addEventListener?.('load', () => {
        if (thumbGen.get(container) !== gen) return;
        setElementClass(lowImg, 'is-lowres', false);
        setElementClass(lowImg, 'is-loaded', true);
        const reveal = () => {
          if (thumbGen.get(container) !== gen) return;
          setElementClass(hi, 'is-loaded', true);
          if (typeof setTimeout === 'function') {
            setTimeout(() => {
              if (thumbGen.get(container) === gen && hi.parentNode === container) hi.remove?.();
            }, 280);
          }
        };
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(reveal);
        else reveal();
      });
      hi.addEventListener?.('error', () => {
        if (thumbGen.get(container) !== gen) return;
        if (hi.parentNode === container) hi.remove?.();
      });
      for (const old of Array.from(container.children || [])) old?.remove?.();
      container.append(lowImg, hi);
      return;
    }

    const single = makeThumbImg(highUrl, 'is-loaded');
    single.addEventListener?.('error', () => {
      if (thumbGen.get(container) !== gen) return;
      if (lowUrl && lowUrl !== highUrl) container.replaceChildren(makeThumbImg(lowUrl, 'is-loaded'));
      else container.textContent = fallbackText;
    });
    container.replaceChildren(single);
  }

  function isGenericYtThumb(url) {
    if (!url || typeof url !== 'string') return true;
    return /^https:\/\/i\.ytimg\.com\//.test(url);
  }

  function registerRowArtworkTarget(trackId, thumbEl) {
    if (!trackId || !thumbEl) return;
    let set = rowArtworkTargets.get(trackId);
    if (!set) {
      set = new Set();
      rowArtworkTargets.set(trackId, set);
    }
    if (set.size >= 64) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
    set.add(thumbEl);
  }

  function updateRowArtworkTargets(trackId, safeUrl) {
    const set = rowArtworkTargets.get(trackId);
    if (!set) return;
    for (const el of Array.from(set)) {
      if (el && el.isConnected === false) {
        set.delete(el);
        continue;
      }
      mountProgressiveThumb(el, { id: trackId, thumbnail_url: safeUrl }, '♪');
    }
    if (set.size === 0) rowArtworkTargets.delete(trackId);
  }

  function enqueueRowArtwork(track, thumbEl) {
    if (!track || !track.id || !thumbEl) return;
    const cached = artworkCache.get(track.id);
    if (cached) {
      mountProgressiveThumb(thumbEl, { ...track, thumbnail_url: cached }, '♪');
      return;
    }
    if (!isGenericYtThumb(track.thumbnail_url)) return;
    registerRowArtworkTarget(track.id, thumbEl);
    if (artworkInFlight.has(track.id) || artworkQueue.some((t) => t.id === track.id)) return;
    if (artworkQueue.length >= 60) artworkQueue.shift();
    artworkQueue.push(track);
    drainArtworkQueue();
  }

  function drainArtworkQueue() {
    while (artworkActiveCount < ARTWORK_MAX_CONCURRENCY && artworkQueue.length > 0) {
      const next = artworkQueue.shift();
      if (!next || !next.id || artworkCache.has(next.id) || artworkInFlight.has(next.id)) continue;
      artworkActiveCount++;
      fetchTrackArtwork(next, { updatePlayer: false }).finally(() => {
        artworkActiveCount--;
        drainArtworkQueue();
      });
    }
  }

  function observeRowArtwork(track, thumbEl) {
    if (!track || !track.id || !thumbEl) return;
    if (!isGenericYtThumb(track.thumbnail_url) || artworkCache.has(track.id)) return;
    if (typeof IntersectionObserver !== 'function') return;
    if (!rowArtObserver) {
      rowArtObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          const tr = el && el.__kyuuTrack;
          rowArtObserver.unobserve?.(el);
          if (tr) enqueueRowArtwork(tr, el);
        }
      }, { rootMargin: '160px 0px' });
    }
    thumbEl.__kyuuTrack = track;
    rowArtObserver.observe?.(thumbEl);
  }

  function setElementClass(el, className, active) {
    if (!el) return;
    if (el.classList && typeof el.classList.toggle === 'function') {
      el.classList.toggle(className, Boolean(active));
      return;
    }
    const parts = String(el.className || '').split(/\s+/).filter(Boolean);
    const has = parts.includes(className);
    if (active && !has) parts.push(className);
    if (!active && has) parts.splice(parts.indexOf(className), 1);
    el.className = parts.join(' ');
  }

  function renderThumbInto(container, url, fallbackText) {
    const safe = safeThumbUrl(url);
    if (safe) {
      const img = document.createElement('img');
      img.src = safe;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      if (isYt4x3Thumb(safe)) img.className = 'yt-4x3-crop';
      container.replaceChildren(img);
    } else {
      container.textContent = fallbackText || '♪';
    }
  }

  function syncTrackPlayCounts(stats) {
    if (!stats || typeof stats !== 'object') return false;
    const prevSig = Array.from(trackPlayCounts.entries()).map(([k, v]) => `${k}:${v}`).join(',');
    const next = new Map();
    const rawMap = stats.track_play_counts;
    const hasRawMap = Boolean(rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap) && Object.keys(rawMap).length > 0);
    if (hasRawMap) {
      for (const [id, count] of Object.entries(rawMap)) {
        const n = Math.floor(Number(count) || 0);
        if (id && n > 0) next.set(id, n);
      }
    } else {
      const topTracks = Array.isArray(stats.top_tracks) ? stats.top_tracks : [];
      for (const item of topTracks) {
        const track = item && (item.track || item);
        const id = track && track.id;
        const plays = Math.floor(Number(item?.play_count ?? item?.plays ?? item?.count ?? 0) || 0);
        if (id && plays > 0) {
          next.set(id, Math.max(next.get(id) || 0, plays));
        }
      }
      const recent = Array.isArray(stats.recent) ? stats.recent : [];
      const recentCounts = new Map();
      for (const entry of recent) {
        const track = entry && (entry.track || entry);
        const id = track && track.id;
        if (id) recentCounts.set(id, (recentCounts.get(id) || 0) + 1);
      }
      for (const [id, cnt] of recentCounts.entries()) {
        next.set(id, Math.max(next.get(id) || 0, cnt));
      }
    }
    trackPlayCounts.clear();
    for (const [id, count] of next.entries()) {
      trackPlayCounts.set(id, count);
    }
    const nextSig = Array.from(trackPlayCounts.entries()).map(([k, v]) => `${k}:${v}`).join(',');
    return prevSig !== nextSig;
  }

  async function loadTrackPlayCounts() {
    try {
      const stats = await invoke('history_get');
      if (syncTrackPlayCounts(stats || {}) && trackPlayCounts.size > 0) {
        renderQuickAccessDock();
        if (localPlaylists.length > 0) {
          const grid = $('home-playlists-grid');
          if (grid && grid.children && grid.children.length > 0) {
            renderHomePlaylists(localPlaylists, lastRemoteHomePlaylists);
          }
          if (activeView === 'library' && activeLibTab === 'local') {
            renderLocalPlaylists();
          }
        }
      }
    } catch (_) { /* Best-effort play count sync on boot. */ }
  }

  function resolveTrackCoverUrl(track) {
    if (!track || typeof track !== 'object') return '';
    const cached = track.id ? safeThumbUrl(artworkCache.get(track.id)) : '';
    if (cached) return cached;
    const direct = safeThumbUrl(track.thumbnail_url);
    if (direct) return direct;
    if (typeof track.id === 'string' && YT_ID_RE.test(track.id)) {
      return `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg`;
    }
    return '';
  }

  function getPlaylistTopCovers(tracks, max = 4) {
    if (!Array.isArray(tracks) || tracks.length === 0 || max <= 0) return [];
    const seenIds = new Set();
    const ranked = [];
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (!t || typeof t !== 'object') continue;
      if (t.id) {
        if (seenIds.has(t.id)) continue;
        seenIds.add(t.id);
      }
      ranked.push({
        track: t,
        index: i,
        plays: t.id ? (trackPlayCounts.get(t.id) || 0) : 0,
      });
    }
    ranked.sort((a, b) => (b.plays - a.plays) || (a.index - b.index));
    const seenUrls = new Set();
    const seenAlbums = new Set();
    const urls = [];
    const deferred = [];
    for (const entry of ranked) {
      const url = safeThumbUrl(resolveTrackCoverUrl(entry.track));
      if (!url || seenUrls.has(url)) continue;
      const rawAlbum = typeof entry.track.album === 'string' ? entry.track.album.trim().toLowerCase() : '';
      const rawArtist = typeof entry.track.artist === 'string' ? entry.track.artist.trim().toLowerCase() : '';
      const albumKey = rawAlbum ? `${rawAlbum}|${rawArtist}` : '';
      if (albumKey && seenAlbums.has(albumKey)) {
        deferred.push(url);
        continue;
      }
      if (albumKey) seenAlbums.add(albumKey);
      seenUrls.add(url);
      urls.push(url);
      if (urls.length >= max) break;
    }
    if (urls.length < max) {
      for (const url of deferred) {
        if (seenUrls.has(url)) continue;
        seenUrls.add(url);
        urls.push(url);
        if (urls.length >= max) break;
      }
    }
    return urls;
  }

  function renderCoverMosaic(container, urls, fallbackText = '♪') {
    if (!container) return;
    const seen = new Set();
    const clean = [];
    for (const raw of (Array.isArray(urls) ? urls : [])) {
      const safe = safeThumbUrl(raw);
      if (!safe || seen.has(safe)) continue;
      seen.add(safe);
      clean.push(safe);
      if (clean.length >= 4) break;
    }
    if (clean.length >= 2) {
      const tiles = clean.length === 2
        ? [clean[0], clean[1], clean[1], clean[0]]
        : (clean.length === 3 ? [clean[0], clean[1], clean[2], clean[0]] : clean.slice(0, 4));
      const mosaic = document.createElement('div');
      mosaic.className = 'cover-mosaic';
      for (const src of tiles) {
        const cell = document.createElement('span');
        cell.className = 'cover-mosaic-cell';
        cell.append(makeThumbImg(src));
        mosaic.append(cell);
      }
      container.replaceChildren(mosaic);
    } else if (clean.length === 1) {
      container.replaceChildren(makeThumbImg(clean[0]));
    } else {
      container.textContent = fallbackText || '♪';
    }
  }

  function getCoverMotionChildren(container) {
    if (!container) return [];
    if (typeof container.querySelectorAll === 'function') {
      return Array.from(container.querySelectorAll('.cover-motion'));
    }
    if (Array.isArray(container.children)) {
      return container.children.filter((c) => c && (c.tagName === 'VIDEO' || String(c.className || '').split(/\s+/).includes('cover-motion')));
    }
    return [];
  }

  function crossfadeArtInto(container, url, fallbackText = '') {
    if (!container) return;
    const safe = safeThumbUrl(url);
    const nextGen = (containerArtGen.get(container) || 0) + 1;
    containerArtGen.set(container, nextGen);

    if (!safe) {
      const motionNodes = getCoverMotionChildren(container);
      if (fallbackText) container.textContent = fallbackText;
      else container.replaceChildren();
      for (const mv of motionNodes) container.append?.(mv);
      return;
    }

    const mount = () => {
      if (containerArtGen.get(container) !== nextGen) return;
      const motionNodes = getCoverMotionChildren(container);
      const img = document.createElement('img');
      img.src = cachedArtSrc(safe);
      img.alt = '';
      img.decoding = 'async';

      const canCrossfade =
        typeof window.requestAnimationFrame === 'function' &&
        typeof container.querySelectorAll === 'function' &&
        !isMotionReduced();

      if (canCrossfade) {
        const prevImgs = Array.from(container.querySelectorAll('img'));
        if (prevImgs.length === 0) {
          container.replaceChildren(img, ...motionNodes);
          if (container === coverMotionHost()) syncCoverMotion();
          return;
        }
        img.className = 'art-img-layer';
        container.append(img);
        for (const mv of motionNodes) container.append(mv);
        window.requestAnimationFrame(() => {
          if (containerArtGen.get(container) !== nextGen) return;
          setElementClass(img, 'is-loaded', true);
        });
        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          for (const old of prevImgs) {
            if (old !== img && old.parentNode === container) old.remove();
          }
        };
        img.addEventListener?.('transitionend', cleanup, { once: true });
        if (typeof setTimeout === 'function') setTimeout(cleanup, 320);
      } else {
        container.replaceChildren(img, ...motionNodes);
      }
      if (container === coverMotionHost()) syncCoverMotion();
    };

    if (typeof Image === 'function' && typeof container.querySelectorAll === 'function' && container.querySelectorAll('img').length > 0) {
      const probe = new Image();
      probe.decoding = 'async';
      probe.onload = mount;
      probe.onerror = () => {};
      probe.src = safe;
    } else {
      mount();
    }
  }

  function applyResolvedArtwork(trackId, url) {
    const safe = safeThumbUrl(url);
    if (!safe) return;
    const player = window.__KYUUTUBE_PLAYER__;
    const current = player?.getState?.().currentTrack;
    if (!current || current.id !== trackId) return;
    player?.updateArtwork?.(trackId, safe);
    syncAppBgArt(safe);
    syncSheetArtworkLayers(safe);
    if (settingsState.dynamic_colors) updateDynamicColorsForTrack(current, safe);
  }

  const PALETTE_HUE_ANCHORS = [
    { name: 'violet', hue: 304 },
    { name: 'ocean', hue: 255 },
    { name: 'forest', hue: 150 },
    { name: 'amber', hue: 78 },
    { name: 'rose', hue: 12 },
  ];

  function nearestPaletteForHue(hue) {
    const norm = ((Number(hue) % 360) + 360) % 360;
    let best = PALETTE_HUE_ANCHORS[0].name;
    let bestDist = 360;
    for (const anchor of PALETTE_HUE_ANCHORS) {
      const diff = Math.abs(norm - anchor.hue);
      const dist = Math.min(diff, 360 - diff);
      if (dist < bestDist) {
        bestDist = dist;
        best = anchor.name;
      }
    }
    return best;
  }

  const SRGB_TO_LINEAR = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function rgbToOklch(r8, g8, b8) {
    const r = SRGB_TO_LINEAR[r8 & 255];
    const g = SRGB_TO_LINEAR[g8 & 255];
    const b = SRGB_TO_LINEAR[b8 & 255];
    const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const l = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
    const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
    const bv = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
    const c = Math.sqrt(a * a + bv * bv);
    const h = ((Math.atan2(bv, a) * 180) / Math.PI + 360) % 360;
    return { l, c, h };
  }

  function extractAccentFromRgba(rgba, width, height) {
    if (!rgba || rgba.length < 4) return null;
    let cache = extractAccentFromRgba._cache;
    if (!cache) {
      const cbrtLut = new Float64Array(1025);
      for (let i = 0; i <= 1024; i++) {
        cbrtLut[i] = Math.cbrt(i * 0.0009765625);
      }
      const idxLut = new Int8Array(32768);
      idxLut.fill(-2);
      const valLut = new Float64Array(32768 * 3);
      const radToDeg = 180 / Math.PI;
      const fillKey = (key) => {
        const qr = ((key >> 10) << 3) | 4;
        const qg = (((key >> 5) & 31) << 3) | 4;
        const qb = ((key & 31) << 3) | 4;
        const maxC = qr > qg ? (qr > qb ? qr : qb) : (qg > qb ? qg : qb);
        const minC = qr < qg ? (qr < qb ? qr : qb) : (qg < qb ? qg : qb);
        if (maxC - minC < 14) {
          idxLut[key] = -1;
          return -1;
        }
        const r = SRGB_TO_LINEAR[qr];
        const g = SRGB_TO_LINEAR[qg];
        const b = SRGB_TO_LINEAR[qb];
        const l_ = cbrtLut[((0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) * 1024 + 0.5) | 0];
        const m_ = cbrtLut[((0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) * 1024 + 0.5) | 0];
        const s_ = cbrtLut[((0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) * 1024 + 0.5) | 0];
        const l = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
        if (l < 0.18 || l > 0.94) {
          idxLut[key] = -1;
          return -1;
        }
        const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
        const bv = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
        const cSq = a * a + bv * bv;
        if (cSq < 0.002025) {
          idxLut[key] = -1;
          return -1;
        }
        const diffL = l > 0.62 ? l - 0.62 : 0.62 - l;
        const lwTerm = 1 - diffL * 1.4;
        const lw = lwTerm > 0 ? 0.35 + 0.65 * lwTerm : 0.35;
        let deg = Math.atan2(bv, a) * radToDeg;
        if (deg < 0) deg += 360;
        let idx = (deg * 0.1) | 0;
        if (idx >= 36) idx = 0;
        idxLut[key] = idx;
        const base = key * 3;
        valLut[base] = cSq * lw;
        valLut[base + 1] = a * lw;
        valLut[base + 2] = bv * lw;
        return idx;
      };
      const isLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
      cache = {
        bucketWeights: new Float64Array(36),
        bucketSin: new Float64Array(36),
        bucketCos: new Float64Array(36),
        idxLut,
        valLut,
        fillKey,
        isLE,
        spatialW: 0,
        spatialH: 0,
        spatialLut: null,
      };
      extractAccentFromRgba._cache = cache;
    }
    const { bucketWeights, bucketSin, bucketCos, idxLut, valLut, fillKey, isLE } = cache;
    bucketWeights.fill(0);
    bucketSin.fill(0);
    bucketCos.fill(0);

    const pixelCount = rgba.length >> 2;
    let w = width > 0 ? (width | 0) : 0;
    let h = height > 0 ? (height | 0) : 0;
    if (!w || !h || w * h !== pixelCount) {
      const side = Math.round(Math.sqrt(pixelCount));
      if (side * side === pixelCount) {
        w = side;
        h = side;
      } else {
        w = pixelCount;
        h = 1;
      }
    }
    const useCrop = w >= 8 && h >= 8;
    const marginX = useCrop ? (w >> 3) : 0;
    const marginY = useCrop ? (h >> 3) : 0;
    const maxY = h - marginY;
    const maxX = w - marginX;
    let spatialLut = cache.spatialLut;
    if (useCrop && (cache.spatialW !== w || cache.spatialH !== h || !spatialLut)) {
      spatialLut = new Float64Array(w * h);
      const halfW = w * 0.5;
      const halfH = h * 0.5;
      const invHalfW = 1 / halfW;
      const invHalfH = 1 / halfH;
      for (let yy = marginY; yy < maxY; yy++) {
        const ny = (yy + 0.5 - halfH) * invHalfH;
        const nySq = ny * ny;
        const rowOff = yy * w;
        for (let xx = marginX; xx < maxX; xx++) {
          const nx = (xx + 0.5 - halfW) * invHalfW;
          const distSq = nx * nx + nySq;
          spatialLut[rowOff + xx] = distSq < 2 ? 1.25 - distSq * 0.25 : 0.75;
        }
      }
      cache.spatialW = w;
      cache.spatialH = h;
      cache.spatialLut = spatialLut;
    }

    let totalWeight = 0;

    if (useCrop && isLE && (rgba.byteOffset & 3) === 0) {
      const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, pixelCount);
      for (let y = marginY; y < maxY; y++) {
        let p = y * w + marginX;
        const endP = y * w + maxX;
        for (; p < endP; p++) {
          const px = u32[p];
          if ((px >>> 24) < 128) continue;
          const key = ((px & 248) << 7) | ((px & 63488) >>> 6) | ((px >>> 19) & 31);
          let idx = idxLut[key];
          if (idx === -2) idx = fillKey(key);
          if (idx < 0) continue;
          const base = key * 3;
          const sw = spatialLut[p];
          const weight = valLut[base] * sw;
          bucketWeights[idx] += weight;
          bucketCos[idx] += valLut[base + 1] * sw;
          bucketSin[idx] += valLut[base + 2] * sw;
          totalWeight += weight;
        }
      }
    } else {
      for (let y = marginY; y < maxY; y++) {
        let p = y * w + marginX;
        let i = p << 2;
        const endP = y * w + maxX;
        for (; p < endP; p++, i += 4) {
          if (rgba[i + 3] < 128) continue;
          const key = ((rgba[i] & 248) << 7) | ((rgba[i + 1] & 248) << 2) | (rgba[i + 2] >> 3);
          let idx = idxLut[key];
          if (idx === -2) idx = fillKey(key);
          if (idx < 0) continue;
          const base = key * 3;
          const sw = useCrop ? spatialLut[p] : 1;
          const weight = valLut[base] * sw;
          bucketWeights[idx] += weight;
          bucketCos[idx] += valLut[base + 1] * sw;
          bucketSin[idx] += valLut[base + 2] * sw;
          totalWeight += weight;
        }
      }
    }
    if (totalWeight <= 0) return null;

    let peak = 0;
    let bestSmoothed = -1;
    for (let k = 0; k < 36; k++) {
      const prev = bucketWeights[k === 0 ? 35 : k - 1];
      const next = bucketWeights[k === 35 ? 0 : k + 1];
      const smoothed = 0.25 * prev + 0.5 * bucketWeights[k] + 0.25 * next;
      if (smoothed > bestSmoothed) {
        bestSmoothed = smoothed;
        peak = k;
      }
    }
    let sinSum = 0;
    let cosSum = 0;
    let accWeight = 0;
    for (let o = -1; o <= 1; o++) {
      const idx = (peak + o + 36) % 36;
      const bw = bucketWeights[idx];
      if (bw <= 0) continue;
      sinSum += bucketSin[idx];
      cosSum += bucketCos[idx];
      accWeight += bw;
    }
    if (accWeight <= 0) return null;
    const meanHue = ((Math.round(Math.atan2(sinSum, cosSum) * (180 / Math.PI)) % 360) + 360) % 360;
    return { hue: meanHue, palette: nearestPaletteForHue(meanHue) };
  }

  async function extractColorFromArtworkUrl(url) {
    const safe = safeThumbUrl(url);
    if (!safe) return null;
    if (artworkColorCache.has(safe)) return artworkColorCache.get(safe);
    if (typeof createImageBitmap !== 'function' || typeof Blob !== 'function' || typeof document.createElement !== 'function') {
      return null;
    }
    let bitmap = null;
    try {
      const bytes = await invoke('fetch_artwork_bytes', { url: safe });
      if (!bytes || !bytes.length) return null;
      const blob = new Blob([new Uint8Array(bytes)]);
      bitmap = await createImageBitmap(blob);
      if (!colorExtractCanvas) {
        colorExtractCanvas = document.createElement('canvas');
        colorExtractCanvas.width = 32;
        colorExtractCanvas.height = 32;
        colorExtractCtx = colorExtractCanvas.getContext?.('2d', { willReadFrequently: true }) || null;
      }
      if (!colorExtractCtx) return null;
      colorExtractCtx.clearRect?.(0, 0, 32, 32);
      colorExtractCtx.drawImage(bitmap, 0, 0, 32, 32);
      const imgData = colorExtractCtx.getImageData(0, 0, 32, 32);
      const result = extractAccentFromRgba(imgData && imgData.data, 32, 32);
      const cached = result || GRAYSCALE_SENTINEL;
      if (artworkColorCache.size >= 64) {
        const oldest = artworkColorCache.keys().next().value;
        if (oldest !== undefined) artworkColorCache.delete(oldest);
      }
      artworkColorCache.set(safe, cached);
      return cached;
    } catch (_) {
      return null;
    } finally {
      bitmap?.close?.();
    }
  }

  function resetDynamicColorState() {
    dynamicColorGen++;
    lastDynamicArtUrl = '';
    dynamicColorInFlightUrl = '';
    dynamicAccentResolvedUrl = '';
    dynamicAccentState = null;
  }

  async function updateDynamicColorsForTrack(track, overrideUrl) {
    if (!settingsState.dynamic_colors) {
      const hadState = dynamicAccentState !== null || dynamicColorInFlightUrl !== '' || dynamicAccentResolvedUrl !== '';
      resetDynamicColorState();
      if (hadState) applyThemeTokens();
      return;
    }
    const candidates = [];
    const pushCandidate = (raw) => {
      const safe = safeThumbUrl(raw);
      if (safe && !candidates.includes(safe)) candidates.push(safe);
    };
    pushCandidate(overrideUrl);
    if (track && track.id) pushCandidate(artworkCache.get(track.id));
    if (track) pushCandidate(track.thumbnail_url);
    if (track && track.id && YT_ID_RE.test(track.id)) {
      pushCandidate(`https://i.ytimg.com/vi/${track.id}/mqdefault.jpg`);
    }
    if (!candidates.length) return;
    const primaryUrl = candidates[0];
    if (primaryUrl === dynamicColorInFlightUrl || primaryUrl === dynamicAccentResolvedUrl) return;
    lastDynamicArtUrl = primaryUrl;
    dynamicColorInFlightUrl = primaryUrl;
    const gen = ++dynamicColorGen;
    try {
      for (const cand of candidates) {
        const extracted = await extractColorFromArtworkUrl(cand);
        if (gen !== dynamicColorGen || !settingsState.dynamic_colors) return;
        if (extracted === GRAYSCALE_SENTINEL) {
          dynamicAccentState = null;
          dynamicAccentResolvedUrl = primaryUrl;
          applyThemeTokens();
          return;
        }
        if (extracted && Number.isFinite(Number(extracted.hue))) {
          dynamicAccentState = extracted;
          dynamicAccentResolvedUrl = primaryUrl;
          applyThemeTokens();
          return;
        }
      }
    } finally {
      if (gen === dynamicColorGen) {
        dynamicColorInFlightUrl = '';
      }
    }
  }

  async function fetchTrackArtwork(track, opts = {}) {
    if (!track || !track.id) return;
    const trackId = track.id;
    const updatePlayer = opts.updatePlayer !== false;
    const cached = artworkCache.get(trackId);
    if (cached) {
      if (updatePlayer) applyResolvedArtwork(trackId, cached);
      updateRowArtworkTargets(trackId, cached);
      return;
    }
    if (artworkInFlight.has(trackId)) return artworkInFlight.get(trackId);
    const promise = (async () => {
      try {
        const res = await invoke('get_artwork', {
          videoId: trackId,
          title: track.title || null,
          artist: track.artist || null,
          album: track.album || null,
          fallbackUrl: track.thumbnail_url || null,
        });
        const safe = safeThumbUrl(res && res.url);
        if (!safe) return;
        if (artworkCache.size >= 64) {
          const oldestKey = artworkCache.keys().next().value;
          if (oldestKey !== undefined) artworkCache.delete(oldestKey);
        }
        artworkCache.set(trackId, safe);
        if (updatePlayer) applyResolvedArtwork(trackId, safe);
        updateRowArtworkTargets(trackId, safe);
      } catch (_) {
        /* High-res artwork is an optional visual upgrade; never disrupt playback. */
      } finally {
        artworkInFlight.delete(trackId);
      }
    })();
    artworkInFlight.set(trackId, promise);
    return promise;
  }

  function isSafeMotionUrl(raw) {
    return typeof raw === 'string' && /^https:\/\/mvod\.itunes\.apple\.com\/[A-Za-z0-9._~\-/]+\.mp4(?:\?[A-Za-z0-9=&._~\-/]*)?$/i.test(raw);
  }

  function coverMotionHost() {
    const sheet = $('now-playing-sheet');
    const sheetOpen = Boolean(sheet && sheet.open);
    const framed = document.documentElement?.dataset?.fullscreenArt === 'framed';
    if (sheetOpen && sheetLyricsFocus) {
      return framed ? $('sheet-focus-art') : $('sheet-art');
    }
    if (sheetOpen) {
      return framed ? $('sheet-framed-art') : $('sheet-art');
    }
    return $('playing-art');
  }

  function syncCoverMotion() {
    const allowed = settingsState.animated_covers !== false && !isMotionReduced();
    const player = window.__KYUUTUBE_PLAYER__;
    const state = player?.getState?.() || null;
    const track = state?.currentTrack || null;
    const wantUrl = allowed && track && track.id === motionTrackId && motionArtUrl ? motionArtUrl : '';
    if (!wantUrl) {
      if (motionVideoEl) {
        try { motionVideoEl.pause?.(); } catch (_) { /* ignore */ }
        motionVideoEl.remove?.();
        motionVideoEl = null;
      }
      return;
    }
    const host = coverMotionHost();
    if (!host) return;
    if (!motionVideoEl) {
      if (typeof document.createElement !== 'function') return;
      const video = document.createElement('video');
      video.className = 'cover-motion';
      video.muted = true;
      video.defaultMuted = true;
      video.loop = true;
      video.playsInline = true;
      video.autoplay = true;
      video.preload = 'auto';
      video.setAttribute?.('muted', '');
      video.setAttribute?.('playsinline', '');
      video.setAttribute?.('aria-hidden', 'true');
      video.setAttribute?.('tabindex', '-1');
      try { video.muted = true; } catch (_) { /* ignore */ }
      const onReady = () => {
        if (motionVideoEl === video) setElementClass(video, 'is-ready', true);
      };
      const onError = () => {
        if (motionVideoEl !== video) return;
        try { video.pause?.(); } catch (_) { /* ignore */ }
        if (typeof video.remove === 'function') {
          video.remove();
        } else if (video.parentNode && Array.isArray(video.parentNode.children)) {
          const idx = video.parentNode.children.indexOf(video);
          if (idx >= 0) video.parentNode.children.splice(idx, 1);
          video.parentNode = null;
        }
        motionVideoEl = null;
      };
      video.addEventListener?.('loadeddata', onReady);
      video.addEventListener?.('canplay', onReady);
      video.addEventListener?.('playing', onReady);
      video.addEventListener?.('error', onError);
      motionVideoEl = video;
    }
    motionVideoEl.setAttribute?.('data-src', wantUrl);
    if (motionVideoEl.getAttribute?.('src') !== wantUrl) {
      setElementClass(motionVideoEl, 'is-ready', false);
      motionVideoEl.setAttribute?.('src', wantUrl);
    }
    if (motionVideoEl.parentNode !== host) host.append(motionVideoEl);
    const modalOpen = isSettingsWindowOpen() || isHistoryWindowOpen();
    const playing = Boolean(state && state.active && !state.paused && !document.hidden && !modalOpen);
    if (playing) {
      if (typeof motionVideoEl.play === 'function' && motionVideoEl.paused !== false) {
        const attempt = motionVideoEl.play();
        if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {});
      }
    } else {
      try { motionVideoEl.pause?.(); } catch (_) { /* ignore */ }
    }
  }

  function resolveAnimatedCover(track) {
    if (!track || !track.id) return;
    const trackId = track.id;
    if (motionTrackId !== trackId) {
      motionTrackId = trackId;
      motionArtUrl = '';
      syncCoverMotion();
    }
    if (settingsState.animated_covers === false || isMotionReduced()) return;
    if (motionArtCache.has(trackId)) {
      const cachedUrl = motionArtCache.get(trackId) || '';
      if (motionArtUrl !== cachedUrl) {
        motionArtUrl = cachedUrl;
        syncCoverMotion();
      }
      return;
    }
    if (motionArtInFlight.has(trackId)) return;
    motionArtInFlight.add(trackId);
    Promise.resolve()
      .then(() => invoke('get_animated_artwork', {
        videoId: trackId,
        title: track.title || null,
        artist: track.artist || null,
        album: track.album || null,
      }))
      .then((res) => {
        const url = isSafeMotionUrl(res && res.url) ? res.url : '';
        if (motionArtCache.size >= 64) {
          const oldestKey = motionArtCache.keys().next().value;
          if (oldestKey !== undefined) motionArtCache.delete(oldestKey);
        }
        motionArtCache.set(trackId, url);
        if (motionTrackId !== trackId) return;
        motionArtUrl = url;
        syncCoverMotion();
      })
      .catch(() => {
        if (motionArtCache.size < 64) motionArtCache.set(trackId, '');
      })
      .finally(() => {
        motionArtInFlight.delete(trackId);
      });
  }

  function syncSheetArtworkLayers(url) {
    const safe = safeThumbUrl(url);
    const sheetArt = $('sheet-art');
    if (sheetArt && safe !== lastSheetArtUrl) {
      lastSheetArtUrl = safe;
      crossfadeArtInto(sheetArt, safe, '♪');
    }
    const sheetArtBlur = $('sheet-art-blur');
    if (sheetArtBlur && safe !== lastSheetBlurUrl) {
      lastSheetBlurUrl = safe;
      crossfadeArtInto(sheetArtBlur, safe, '');
    }
    const backdrop = $('sheet-backdrop');
    if (backdrop && safe !== lastSheetBackdropUrl) {
      lastSheetBackdropUrl = safe;
      crossfadeArtInto(backdrop, safe, '');
    }
    const framedArt = $('sheet-framed-art');
    if (framedArt && safe !== lastSheetFramedUrl) {
      lastSheetFramedUrl = safe;
      crossfadeArtInto(framedArt, safe, '♪');
    }
    const focusArt = $('sheet-focus-art');
    if (focusArt && safe !== lastSheetFocusArtUrl) {
      lastSheetFocusArtUrl = safe;
      crossfadeArtInto(focusArt, safe, '♪');
    }
  }

  function syncAppBgArt(url) {
    const bgArt = $('app-bg-art');
    if (!bgArt) return;
    if (settingsState.background_style !== 'album-art') {
      if (lastBgArtUrl !== '') {
        lastBgArtUrl = '';
        bgArt.replaceChildren();
      }
      return;
    }
    const safe = safeThumbUrl(url);
    if (safe === lastBgArtUrl) return;
    lastBgArtUrl = safe;
    crossfadeArtInto(bgArt, safe, '');
  }

  function playTrack(track, options = {}) {
    const player = window.__KYUUTUBE_PLAYER__;
    if (player && typeof player.playTrack === 'function') {
      return player.playTrack(track, options);
    }
    return invoke('play_music', { id: track.id });
  }

  // ==========================================================================
  // Theme, Contrast & Palette Management
  // ==========================================================================

  function applyThemeTokens() {
    const theme = VALID_THEMES.has(settingsState.theme) ? settingsState.theme : 'dark';
    const contrast = VALID_CONTRASTS.has(settingsState.contrast) ? settingsState.contrast : 'standard';
    const palette = VALID_PALETTES.has(settingsState.palette) ? settingsState.palette : 'violet';
    const rawHue = settingsState.accent_hue;
    const hasAccentHue = rawHue !== null && rawHue !== undefined && Number.isFinite(Number(rawHue));
    const accentHue = hasAccentHue ? ((Math.round(Number(rawHue)) % 360) + 360) % 360 : null;
    const scrubber = 'straight';
    const blur = VALID_BLUR.has(settingsState.blur_intensity) ? settingsState.blur_intensity : 'balanced';
    const rawCustomBlur = Number(settingsState.blur_custom_px);
    const blurCustomPx = Number.isFinite(rawCustomBlur) ? Math.max(0, Math.min(80, Math.round(rawCustomBlur))) : 14;
    const rawBrightness = Number(settingsState.background_brightness);
    const bgBrightness = Number.isFinite(rawBrightness) ? Math.max(20, Math.min(150, Math.round(rawBrightness))) : 100;
    const bgStyle = VALID_BG_STYLES.has(settingsState.background_style) ? settingsState.background_style : 'ambient';
    const glass = VALID_GLASS.has(settingsState.glass_translucency) ? settingsState.glass_translucency : 'balanced';
    const sidebar = VALID_SIDEBAR.has(settingsState.sidebar_mode) ? settingsState.sidebar_mode : 'auto-hide';
    const sidebarPosition = VALID_SIDEBAR_POSITIONS.has(settingsState.sidebar_position) ? settingsState.sidebar_position : 'left';
    const sidebarStyle = VALID_SIDEBAR_STYLES.has(settingsState.sidebar_style) ? settingsState.sidebar_style : 'unified';
    const quickAccessEnabled = Boolean(settingsState.quick_access_enabled);
    const pinnedQuickAccess = getPinnedQuickAccess();
    const density = VALID_DENSITY.has(settingsState.ui_density) ? settingsState.ui_density : 'comfortable';
    const roundness = VALID_ROUNDNESS.has(settingsState.corner_roundness) ? settingsState.corner_roundness : 'balanced';
    const playerStyle = VALID_PLAYER_STYLE.has(settingsState.player_bar_style) ? settingsState.player_bar_style : 'docked';
    const fontScale = VALID_FONT_SCALES.has(Number(settingsState.font_scale)) ? Number(settingsState.font_scale) : 100;
    const startupView = VALID_STARTUP_VIEWS.has(settingsState.startup_view) ? settingsState.startup_view : 'home';
    const lyricsSize = VALID_LYRICS_SIZES.has(settingsState.lyrics_font_size) ? settingsState.lyrics_font_size : 'medium';
    const lyricsAlign = VALID_LYRICS_ALIGNS.has(settingsState.lyrics_align) ? settingsState.lyrics_align : 'left';
    const fullscreenArtStyle = VALID_FULLSCREEN_ART_STYLES.has(settingsState.fullscreen_art_style)
      ? settingsState.fullscreen_art_style
      : 'blended';
    const lyricsBlur = settingsState.lyrics_blur_inactive !== false;
    const lyricsBackdrop = settingsState.lyrics_show_backdrop !== false;
    const glowScale = Math.max(0, Math.min(2, Number(settingsState.lyrics_glow ?? 1) || 1));
    const motion = VALID_MOTION.has(settingsState.motion_mode) ? settingsState.motion_mode : 'system';
    const defaultVol = Math.max(0, Math.min(100, Math.round(Number(settingsState.default_volume ?? 70))));
    const autoplayRelated = settingsState.autoplay_related !== false;

    const ds = document.documentElement.dataset;
    const dynamicEnabled = Boolean(settingsState.dynamic_colors);
    const animatedCovers = settingsState.animated_covers !== false;
    const activeDynamic = dynamicEnabled
      ? (dynamicAccentState || (getCurrentPlatform() === 'android' ? materialYouAccent : null))
      : null;
    const effectivePalette = activeDynamic && VALID_PALETTES.has(activeDynamic.palette) ? activeDynamic.palette : palette;
    const effectiveHue = activeDynamic && Number.isFinite(Number(activeDynamic.hue))
      ? ((Math.round(Number(activeDynamic.hue)) % 360) + 360) % 360
      : accentHue;
    const themeSig = `${theme}|${contrast}|${effectivePalette}|${effectiveHue}`;
    const shouldSuppressTransitions = Boolean(lastThemeSig && lastThemeSig !== themeSig && typeof window.requestAnimationFrame === 'function');
    lastThemeSig = themeSig;
    if (shouldSuppressTransitions) {
      ds.themeSwitching = 'true';
    }
    ds.theme = theme;
    ds.contrast = contrast;
    ds.palette = effectivePalette;
    ds.customAccent = String(effectiveHue !== null);
    ds.dynamicColors = String(dynamicEnabled);
    ds.scrubber = scrubber;
    ds.blur = blur;
    ds.bgStyle = bgStyle;
    ds.glass = glass;
    ds.sidebarMode = sidebar;
    ds.sidebarPosition = sidebarPosition;
    ds.sidebarStyle = sidebarStyle;
    ds.quickAccess = String(quickAccessEnabled);
    ds.density = density;
    ds.roundness = roundness;
    document.documentElement.style?.removeProperty?.('--kyuu-roundness-factor');
    ds.playerStyle = playerStyle;
    ds.fontScale = String(fontScale);
    ds.lyricsSize = lyricsSize;
    ds.lyricsAlign = lyricsAlign;
    ds.fullscreenArt = fullscreenArtStyle;
    ds.lyricsBlur = String(lyricsBlur);
    ds.lyricsBackdrop = String(lyricsBackdrop);
    ds.lyricsGlow = String(Math.round(glowScale * 100));
    document.documentElement.style?.setProperty?.('--kyuu-lyrics-glow', String(glowScale));
    ds.motion = motion;

    if (effectiveHue !== null) {
      document.documentElement.style?.setProperty?.('--kyuu-accent-hue', String(effectiveHue));
    } else {
      document.documentElement.style?.removeProperty?.('--kyuu-accent-hue');
    }
    document.documentElement.style?.setProperty?.('--kyuu-custom-blur', `${blurCustomPx}px`);
    document.documentElement.style?.setProperty?.('--kyuu-bg-brightness', (bgBrightness / 100).toFixed(2));
    const blurCustomRow = $('blur-custom-row');
    if (blurCustomRow) blurCustomRow.hidden = blur !== 'custom';
    if (shouldSuppressTransitions) {
      void document.documentElement.offsetHeight;
      window.requestAnimationFrame(() => {
        delete document.documentElement.dataset.themeSwitching;
      });
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('kyuutube.theme', theme);
        localStorage.setItem('kyuutube.contrast', contrast);
        localStorage.setItem('kyuutube.palette', palette);
        localStorage.setItem('kyuutube.prefs', JSON.stringify({
          theme,
          contrast,
          palette,
          accent_hue: accentHue,
          dynamic_colors: dynamicEnabled,
          animated_covers: animatedCovers,
          scrubber_style: scrubber,
          blur_intensity: blur,
          blur_custom_px: blurCustomPx,
          background_brightness: bgBrightness,
          background_style: bgStyle,
          glass_translucency: glass,
          sidebar_mode: sidebar,
          sidebar_position: sidebarPosition,
          sidebar_style: sidebarStyle,
          quick_access_enabled: quickAccessEnabled,
          pinned_quick_access: pinnedQuickAccess,
          ui_density: density,
          corner_roundness: roundness,
          player_bar_style: playerStyle,
          font_scale: fontScale,
          startup_view: startupView,
          lyrics_font_size: lyricsSize,
          lyrics_align: lyricsAlign,
          fullscreen_art_style: fullscreenArtStyle,
          lyrics_blur_inactive: lyricsBlur,
          lyrics_show_backdrop: lyricsBackdrop,
          lyrics_glow: glowScale,
          motion_mode: motion,
          default_volume: defaultVol,
          autoplay_related: autoplayRelated,
        }));
      }
    } catch (_) { /* Storage unavailable in restricted environments. */ }

    updatePressedGroup('theme-mode-group', 'themeChoice', theme);
    updatePressedGroup('contrast-group', 'contrastChoice', contrast);
    updatePressedGroup('design-system-group', 'designChoice', getStoredDesignPreference());
    updatePressedGroup('palette-group', 'paletteChoice', accentHue === null ? palette : '__custom__');
    updatePressedGroup('bg-style-group', 'bgStyleChoice', bgStyle);
    updatePressedGroup('blur-intensity-group', 'blurChoice', blur);
    updatePressedGroup('glass-translucency-group', 'glassChoice', glass);
    updatePressedGroup('sidebar-mode-group', 'sidebarChoice', sidebar);
    updatePressedGroup('sidebar-position-group', 'sidebarPositionChoice', sidebarPosition);
    updatePressedGroup('sidebar-style-group', 'sidebarStyleChoice', sidebarStyle);
    const qaToggle = $('setting-quick-access');
    if (qaToggle) qaToggle.checked = quickAccessEnabled;
    updatePressedGroup('density-group', 'densityChoice', density);
    updatePressedGroup('roundness-group', 'roundnessChoice', roundness);
    updatePressedGroup('player-style-group', 'playerStyleChoice', playerStyle);
    updatePressedGroup('font-scale-group', 'fontScaleChoice', String(fontScale));
    updatePressedGroup('motion-mode-group', 'motionChoice', motion);
    updatePressedGroup('lyrics-size-group', 'lyricsSizeChoice', lyricsSize);
    updatePressedGroup('lyrics-align-group', 'lyricsAlignChoice', lyricsAlign);
    updatePressedGroup('fullscreen-art-style-group', 'fullscreenArtChoice', fullscreenArtStyle);
    renderQuickAccessDock();
    syncDetailPinButton();
    syncSystemBars(theme === 'light');
    if (getCurrentPlatform() === 'ios') {
      syncNativeLiquidGlass();
    }
    window.LiquidGlassRefraction?.refresh?.();
    const currentTrack = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
    syncAppBgArt(currentTrack && currentTrack.thumbnail_url);
    if (currentTrack && animatedCovers) resolveAnimatedCover(currentTrack);
    else syncCoverMotion();
  }

  function normalizePinnedItem(item) {
    if (!item || typeof item !== 'object') return null;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const kind = String(item.kind || '').toLowerCase();
    if (!id || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
    if (!title || title.length > 200) return null;
    if (!VALID_PINNED_KINDS.has(kind)) return null;
    const seenCovers = new Set();
    const coverUrls = [];
    for (const raw of (Array.isArray(item.cover_urls) ? item.cover_urls : [])) {
      const safe = safeThumbUrl(raw);
      if (!safe || seenCovers.has(safe)) continue;
      seenCovers.add(safe);
      coverUrls.push(safe);
      if (coverUrls.length >= 4) break;
    }
    return {
      id,
      title,
      kind,
      thumbnail_url: safeThumbUrl(item.thumbnail_url) || null,
      cover_urls: coverUrls,
    };
  }

  function syncPinnedItemCovers(id, kind, coverUrls, thumbnailUrl) {
    if (!id || !kind) return false;
    const existing = getPinnedQuickAccess();
    const idx = existing.findIndex((p) => p.id === id && p.kind === kind);
    if (idx < 0) return false;
    const clean = normalizePinnedItem({
      ...existing[idx],
      thumbnail_url: thumbnailUrl !== undefined ? thumbnailUrl : existing[idx].thumbnail_url,
      cover_urls: Array.isArray(coverUrls) ? coverUrls : existing[idx].cover_urls,
    });
    if (!clean) return false;
    const prevKey = `${existing[idx].thumbnail_url || ''}|${(existing[idx].cover_urls || []).join(',')}`;
    const nextKey = `${clean.thumbnail_url || ''}|${(clean.cover_urls || []).join(',')}`;
    if (prevKey === nextKey) return false;
    existing[idx] = clean;
    settingsState.pinned_quick_access = existing;
    renderQuickAccessDock();
    return true;
  }

  function getPinnedQuickAccess() {
    const raw = Array.isArray(settingsState.pinned_quick_access) ? settingsState.pinned_quick_access : [];
    const seen = new Set();
    const out = [];
    for (const entry of raw) {
      const clean = normalizePinnedItem(entry);
      if (!clean) continue;
      const key = `${clean.kind}:${clean.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= MAX_PINNED_QUICK_ACCESS) break;
    }
    return out;
  }

  function isPinnedQuickAccess(id, kind) {
    if (!id) return false;
    return getPinnedQuickAccess().some((p) => p.id === id && (!kind || p.kind === kind));
  }

  function syncDetailPinButton() {
    const btn = $('detail-pin-quick-access');
    if (!btn) return;
    const pinnable = Boolean(currentDetailMeta && VALID_PINNED_KINDS.has(currentDetailMeta.kind));
    btn.hidden = !pinnable;
    if (!pinnable) return;
    const pinned = isPinnedQuickAccess(currentDetailMeta.id, currentDetailMeta.kind);
    btn.setAttribute?.('aria-pressed', String(pinned));
    const label = pinned ? 'Unpin from quick access' : 'Pin to quick access';
    btn.setAttribute?.('aria-label', label);
    btn.setAttribute?.('title', label);
  }

  function syncAllCardPinButtons() {
    if (typeof document.querySelectorAll !== 'function') return;
    for (const btn of Array.from(document.querySelectorAll('.media-card-pin-btn'))) {
      const id = btn.dataset ? btn.dataset.pinId : btn.getAttribute?.('data-pin-id');
      const kind = btn.dataset ? btn.dataset.pinKind : btn.getAttribute?.('data-pin-kind');
      const pinned = isPinnedQuickAccess(id, kind);
      btn.setAttribute?.('aria-pressed', String(pinned));
      const title = (btn.dataset && btn.dataset.pinTitle) || 'collection';
      const label = pinned ? `Unpin ${title}` : `Pin ${title} to quick access`;
      btn.setAttribute?.('aria-label', label);
      btn.setAttribute?.('title', label);
    }
  }

  function createCardPinButton(meta) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'media-card-pin-btn';
    const pinned = isPinnedQuickAccess(meta.id, meta.kind);
    btn.setAttribute?.('aria-pressed', String(pinned));
    if (btn.dataset) {
      btn.dataset.pinId = meta.id;
      btn.dataset.pinKind = meta.kind;
      btn.dataset.pinTitle = meta.title;
    }
    const label = pinned ? `Unpin ${meta.title}` : `Pin ${meta.title} to quick access`;
    btn.setAttribute?.('aria-label', label);
    btn.setAttribute?.('title', label);
    btn.append(createSvgIcon(ICON_PIN, 'icon icon-sm'));
    btn.onclick = (event) => {
      event?.stopPropagation?.();
      event?.preventDefault?.();
      togglePinQuickAccess(meta);
    };
    return btn;
  }

  function togglePinQuickAccess(meta) {
    const clean = normalizePinnedItem(meta);
    if (!clean) return false;
    const existing = getPinnedQuickAccess();
    const idx = existing.findIndex((p) => p.id === clean.id && p.kind === clean.kind);
    let nowPinned = false;
    if (idx >= 0) {
      existing.splice(idx, 1);
    } else {
      existing.push(clean);
      if (existing.length > MAX_PINNED_QUICK_ACCESS) {
        existing.splice(0, existing.length - MAX_PINNED_QUICK_ACCESS);
      }
      nowPinned = true;
    }
    settingsState.pinned_quick_access = existing;
    renderQuickAccessDock();
    syncDetailPinButton();
    saveSettings();
    if (nowPinned) {
      showSnackbar(settingsState.quick_access_enabled
        ? `Pinned "${clean.title}" to quick access.`
        : `Pinned "${clean.title}". Enable Quick access dock in Settings to display it.`);
    } else {
      showSnackbar(`Removed "${clean.title}" from quick access.`);
    }
    return nowPinned;
  }

  function showQuickAccessTooltip(btn, label) {
    const tip = $('quick-access-tooltip');
    if (!tip || !btn || !label) return;
    const rect = btn.getBoundingClientRect?.();
    const side = settingsState.sidebar_position === 'right' ? 'right' : 'left';
    const gap = 12;
    const x = rect ? (side === 'left' ? rect.left - gap : rect.right + gap) : 0;
    const y = rect ? rect.top + (rect.height || 0) / 2 : 0;
    tip.textContent = String(label);
    if (tip.dataset) tip.dataset.side = side;
    tip.setAttribute?.('data-side', side);
    tip.style?.setProperty?.('--qa-tip-x', `${Math.round(x)}px`);
    tip.style?.setProperty?.('--qa-tip-y', `${Math.round(y)}px`);
    tip.hidden = false;
  }

  function hideQuickAccessTooltip() {
    const tip = $('quick-access-tooltip');
    if (tip) tip.hidden = true;
  }

  function renderQuickAccessDock() {
    if (qaRendering) return;
    qaRendering = true;
    try {
      const dock = $('quick-access-dock');
      const list = $('quick-access-list');
      if (!dock || !list) {
        syncAllCardPinButtons();
        return;
      }
      if (!qaTooltipBound) {
        qaTooltipBound = true;
        dock.addEventListener?.('scroll', hideQuickAccessTooltip, { passive: true });
        list.addEventListener?.('scroll', hideQuickAccessTooltip, { passive: true });
      }
      hideQuickAccessTooltip();
      const pins = getPinnedQuickAccess();
      const show = Boolean(settingsState.quick_access_enabled && pins.length > 0);
      dock.hidden = !show;
      document.documentElement.dataset.quickAccessVisible = String(show);
      if (!show) {
        list.replaceChildren();
        syncAllCardPinButtons();
        return;
      }
      const frag = document.createDocumentFragment();
      for (const pin of pins) {
        const item = document.createElement('div');
        item.className = 'quick-access-item';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = pin.kind === 'likes' ? 'quick-access-btn media-thumb--likes' : 'quick-access-btn';
        btn.setAttribute?.('aria-label', pin.title);
        const fallback = pin.kind === 'likes' ? '♥' : (pin.title || '♪').slice(0, 1).toUpperCase();
        let liveCovers = [];
        if (pin.kind === 'local_playlist') {
          const pl = localPlaylists.find((p) => p && p.id === pin.id);
          if (pl) liveCovers = getPlaylistTopCovers(pl.tracks, 4);
        }
        if (!liveCovers.length) {
          const cached = playlistMosaicCache.get(`${pin.kind}:${pin.id}`);
          if (Array.isArray(cached) && cached.length > 0) liveCovers = cached;
        }
        if (!liveCovers.length && Array.isArray(pin.cover_urls) && pin.cover_urls.length > 0) {
          liveCovers = pin.cover_urls;
        }
        if (liveCovers.length >= 2) {
          renderCoverMosaic(btn, liveCovers, fallback);
        } else if (liveCovers.length === 1) {
          if (pin.kind === 'likes') {
            renderCoverMosaic(btn, liveCovers, fallback);
          } else {
            mountProgressiveThumb(btn, { id: pin.id, thumbnail_url: liveCovers[0] }, fallback);
          }
        } else if (pin.kind === 'likes') {
          btn.textContent = '♥';
        } else {
          mountProgressiveThumb(btn, { id: pin.id, thumbnail_url: pin.thumbnail_url }, fallback);
        }
        btn.addEventListener?.('pointerenter', () => showQuickAccessTooltip(btn, pin.title));
        btn.addEventListener?.('focus', () => showQuickAccessTooltip(btn, pin.title));
        btn.addEventListener?.('pointerleave', hideQuickAccessTooltip);
        btn.addEventListener?.('blur', hideQuickAccessTooltip);
        btn.onclick = () => {
          hideQuickAccessTooltip();
          if (pin.kind === 'likes') {
            openLikedMusicDetail();
          } else if (pin.kind === 'local_playlist') {
            selectedPlaylistId = pin.id;
            activeLibTab = 'local';
            userPickedLibTab = true;
            updateSelectedGroup('library-tabs', 'libTab', 'local');
            navigateTo('library');
          } else {
            openAlbumDetail(pin.id, pin.title, pin.kind);
          }
        };

        const unpinBtn = document.createElement('button');
        unpinBtn.type = 'button';
        unpinBtn.className = 'quick-access-unpin';
        unpinBtn.setAttribute?.('aria-label', `Unpin ${pin.title}`);
        unpinBtn.setAttribute?.('title', `Unpin ${pin.title}`);
        unpinBtn.textContent = '×';
        unpinBtn.onclick = (event) => {
          event?.stopPropagation?.();
          hideQuickAccessTooltip();
          togglePinQuickAccess(pin);
        };

        item.append(btn, unpinBtn);
        frag.append(item);
      }
      list.replaceChildren(frag);
      syncAllCardPinButtons();
    } finally {
      qaRendering = false;
    }
  }

  function updateSelectedGroup(groupId, dataKey, activeVal) {
    const group = $(groupId);
    if (!group || !group.children) return;
    for (const btn of Array.from(group.children)) {
      const val = btn.dataset ? btn.dataset[dataKey] : undefined;
      if (val !== undefined) {
        btn.setAttribute?.('aria-selected', String(val === activeVal));
      }
    }
  }

  function bindTablistKeyboard(container) {
    if (!container || !container.children || typeof container.addEventListener !== 'function') return;
    container.addEventListener('keydown', (event) => {
      const key = event && event.key;
      if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return;
      const tabs = Array.from(container.children).filter((el) => el.getAttribute?.('role') === 'tab');
      if (tabs.length < 2) return;
      const currentIdx = tabs.indexOf(event.target);
      if (currentIdx < 0) return;
      event.preventDefault?.();
      let nextIdx = currentIdx;
      if (key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
      else if (key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
      else if (key === 'Home') nextIdx = 0;
      else if (key === 'End') nextIdx = tabs.length - 1;
      const nextTab = tabs[nextIdx];
      nextTab?.focus?.();
      nextTab?.onclick?.();
    });
  }

  function updatePressedGroup(groupId, dataKey, activeVal) {
    const group = $(groupId);
    if (!group || !group.children) return;
    for (const btn of Array.from(group.children)) {
      const val = btn.dataset ? btn.dataset[dataKey] : undefined;
      if (val !== undefined) {
        btn.setAttribute?.('aria-pressed', String(val === activeVal));
      }
    }
  }

  function restoreCachedTheme() {
    try {
      if (typeof localStorage === 'undefined') return;
      const prefsRaw = localStorage.getItem('kyuutube.prefs');
      if (prefsRaw) {
        const parsed = JSON.parse(prefsRaw);
        if (parsed && typeof parsed === 'object') {
          settingsState = { ...settingsState, ...parsed };
        }
      }
      const t = localStorage.getItem('kyuutube.theme');
      const c = localStorage.getItem('kyuutube.contrast');
      const p = localStorage.getItem('kyuutube.palette');
      if (VALID_THEMES.has(t)) settingsState.theme = t;
      if (VALID_CONTRASTS.has(c)) settingsState.contrast = c;
      if (VALID_PALETTES.has(p)) settingsState.palette = p;
    } catch (_) { /* Ignore storage errors. */ }
    applyThemeTokens();
  }

  // ==========================================================================
  // Navigation
  // ==========================================================================

  function selectSettingsTab(tab) {
    const next = SETTINGS_TABS.includes(tab) ? tab : 'account';
    activeSettingsTab = next;
    for (const name of SETTINGS_TABS) {
      const btn = $(`settings-tab-${name}`);
      if (btn) btn.setAttribute?.('aria-current', String(name === next));
      const pane = $(`settings-pane-${name}`);
      if (pane) pane.hidden = name !== next;
    }
  }

  function syncModalOpenState() {
    const open = isSettingsWindowOpen() || isHistoryWindowOpen();
    document.body?.classList?.toggle?.('modal-open', open);
    syncCoverMotion();
  }

  function isSettingsWindowOpen() {
    const dialog = $('settings-window');
    return Boolean(dialog && dialog.open === true);
  }

  function openSettingsWindow(tab) {
    const dialog = $('settings-window');
    if (!dialog) return;
    if (dialog.open !== true) {
      try {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.show?.();
      } catch (_) { /* Dialog API unavailable. */ }
    }
    syncModalOpenState();
    selectSettingsTab(tab || activeSettingsTab);
    loadSettingsAndFx();
    syncCanGoBack();
  }

  function closeSettingsWindow() {
    const dialog = $('settings-window');
    if (dialog && dialog.open === true) dialog.close?.();
    syncModalOpenState();
    syncCanGoBack();
  }

  function isHistoryWindowOpen() {
    const dialog = $('history-window');
    return Boolean(dialog && dialog.open === true);
  }

  function openHistoryWindow() {
    const dialog = $('history-window');
    if (!dialog) return;
    loadHistory();
    if (dialog.open !== true) {
      try {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.show?.();
      } catch (_) { /* Dialog API unavailable. */ }
      const closeBtn = $('history-close');
      if (closeBtn) closeBtn.focus?.();
    }
    syncModalOpenState();
    syncCanGoBack();
  }

  function closeHistoryWindow() {
    const dialog = $('history-window');
    if (dialog && dialog.open === true) dialog.close?.();
    syncModalOpenState();
    syncCanGoBack();
  }

  function navigateTo(view) {
    if (view === 'settings') {
      triggerHaptic('selection');
      openSettingsWindow();
      return;
    }
    if (view === 'history') {
      triggerHaptic('selection');
      openHistoryWindow();
      return;
    }
    if (!VIEWS.includes(view)) return;
    const changed = activeView !== view;
    activeView = view;
    if (changed) triggerHaptic('selection');
    for (const v of VIEWS) {
      if (v === 'settings') continue;
      const panel = $(`view-${v}`);
      if (panel) panel.hidden = v !== view;
      const navBtn = $(`nav-${v}`);
      if (navBtn) {
        if (v === view) navBtn.setAttribute?.('aria-current', 'page');
        else navBtn.removeAttribute?.('aria-current');
      }
    }
    setStatus('view-subtitle', VIEW_LABELS[view] || view);
    syncCanGoBack();

    if (view === 'home' && canBrowse()) loadHomeFeed();
    if (view === 'library') loadLibraryTab();
    if (view === 'downloads') loadDownloads();
  }

  function toggleQueueDrawer(forceState) {
    const drawer = $('view-queue');
    if (!drawer) return;
    queueDrawerOpen = typeof forceState === 'boolean' ? forceState : !queueDrawerOpen;
    drawer.hidden = !queueDrawerOpen;
    const playerBtn = $('player-queue-btn');
    if (playerBtn) playerBtn.setAttribute?.('aria-expanded', String(queueDrawerOpen));
    syncCanGoBack();
    if (queueDrawerOpen) {
      renderQueue();
      loadQueue();
    }
  }

  function toggleSheetQueue(forceState) {
    const sheet = $('now-playing-sheet');
    const panel = $('sheet-queue-panel');
    const btn = $('sheet-queue-btn');
    if (!sheet) return;
    sheetQueueOpen = typeof forceState === 'boolean' ? forceState : !sheetQueueOpen;
    // Render cached queue items before toggling class so frame 0 has content
    if (sheetQueueOpen) renderQueue();
    setElementClass(sheet, 'sheet-queue-open', sheetQueueOpen);
    if (btn) {
      btn.setAttribute?.('aria-expanded', String(sheetQueueOpen));
      btn.setAttribute?.('aria-pressed', String(sheetQueueOpen));
    }
    if (panel) {
      panel.inert = !sheetQueueOpen;
      panel.setAttribute?.('aria-hidden', String(!sheetQueueOpen));
    }
    syncCanGoBack();
    if (sheetQueueOpen) {
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => { loadQueue(); });
      } else {
        Promise.resolve().then(() => loadQueue());
      }
    }
  }

  // ==========================================================================
  // Reusable Track Row Builder
  // ==========================================================================

  function createTrackRow(track, opts = {}) {
    const li = document.createElement('li');
    if (opts.isCurrent) li.setAttribute?.('aria-current', 'true');

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'track-main-btn';

    const thumb = document.createElement('div');
    thumb.className = 'track-thumb';
    const cachedArt = track && track.id ? artworkCache.get(track.id) : '';
    mountProgressiveThumb(thumb, cachedArt ? { ...track, thumbnail_url: cachedArt } : track, '♪');
    if (opts.lazyUpgradeArtwork !== false) {
      observeRowArtwork(track, thumb);
    }

    const body = document.createElement('div');
    body.className = 'track-row-body';
    const strong = document.createElement('strong');
    strong.textContent = track.title || 'Unknown title';
    const meta = [track.artist || 'Unknown artist'];
    if (track.album) meta.push(track.album);
    if (track.duration_text) meta.push(track.duration_text);
    if (opts.extraMeta) meta.push(opts.extraMeta);
    const sub = document.createElement('span');
    sub.textContent = meta.filter(Boolean).join(' · ');
    body.append(strong, sub);
    mainBtn.append(thumb, body);
    mainBtn.onclick = opts.onPlay || (() => playTrack(track, { offline: opts.offline }));
    li.append(mainBtn);

    if (Array.isArray(opts.actions) && opts.actions.length > 0) {
      const actDiv = document.createElement('div');
      actDiv.className = 'track-actions';
      for (const act of opts.actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        if (Array.isArray(act.iconPaths) && act.iconPaths.length > 0) {
          btn.className = act.className || 'icon-btn track-action-icon';
          btn.append(createSvgIcon(act.iconPaths, act.iconClass || 'icon icon-sm'));
          if (act.title) btn.setAttribute?.('title', act.title);
        } else {
          btn.className = act.className || 'icon-btn';
          btn.textContent = act.label;
          if (act.title) btn.setAttribute?.('title', act.title);
        }
        if (act.ariaLabel) btn.setAttribute?.('aria-label', act.ariaLabel);
        if (act.downloadId && btn.dataset) btn.dataset.downloadId = act.downloadId;
        btn.onclick = act.onClick;
        actDiv.append(btn);
      }
      li.append(actDiv);
    }

    const ctxMeta = opts.contextMeta || { source: 'track' };
    li.addEventListener?.('contextmenu', (event) => {
      openTrackContextMenu(event, track, ctxMeta);
    });

    return li;
  }

  function standardTrackActions(track) {
    const qTrack = toQueueTrack(track);
    return [
      {
        iconPaths: ICON_PLAY_NEXT,
        className: 'icon-btn track-action-icon track-inline-action',
        title: 'Play next',
        ariaLabel: `Play next: ${qTrack.title}`,
        onClick: () => addToQueue(qTrack, true),
      },
      {
        iconPaths: ICON_QUEUE_ADD,
        className: 'icon-btn track-action-icon track-inline-action',
        title: 'Add to queue',
        ariaLabel: `Add to queue: ${qTrack.title}`,
        onClick: () => addToQueue(qTrack, false),
      },
      {
        iconPaths: ICON_PLAYLIST_ADD,
        className: 'icon-btn track-action-icon track-inline-action',
        title: 'Add to local playlist',
        ariaLabel: `Add to playlist: ${qTrack.title}`,
        onClick: () => openPlaylistPicker(qTrack),
      },
      {
        iconPaths: ICON_DOWNLOAD,
        className: 'icon-btn track-action-icon track-inline-action',
        title: 'Download offline',
        ariaLabel: `Download offline: ${qTrack.title}`,
        downloadId: qTrack.id,
        onClick: () => triggerDownload(qTrack.id, qTrack.title),
      },
      {
        iconPaths: ICON_MORE,
        className: 'icon-btn track-action-icon track-more-btn',
        title: 'More actions',
        ariaLabel: `More actions: ${qTrack.title}`,
        onClick: (event) => openTrackContextMenu(event, qTrack, { source: 'track', anchor: event?.currentTarget }),
      },
    ];
  }

  // ==========================================================================
  // Home, Explore & Album/Artist Detail Sub-View
  // ==========================================================================

  async function loadHomePlaylists() {
    const grid = $('home-playlists-grid');
    if (!grid) return;
    let local = [];
    let remote = [];
    const localPromise = invoke('local_playlists_list')
      .then((list) => {
        if (Array.isArray(list)) {
          local = list;
          localPlaylists = list;
        }
      })
      .catch(() => { /* Local playlists optional on Home. */ });
    const remotePromise = connected
      ? invoke('get_library', { section: 'playlists' })
        .then((lib) => {
          if (lib && Array.isArray(lib.collections)) {
            remote = lib.collections;
          }
        })
        .catch(() => { /* Remote playlists optional on Home. */ })
      : Promise.resolve();
    await Promise.all([localPromise, remotePromise]);
    lastRemoteHomePlaylists = remote;
    renderHomePlaylists(local, remote);
    prefetchAllPlaylistPreviews(local, remote);
  }

  function updateMosaicDomNodes(mosaicKey, covers, fallbackChar) {
    if (!mosaicKey || !Array.isArray(covers) || covers.length === 0) return;
    if (typeof document.querySelectorAll !== 'function') return;
    const nodes = document.querySelectorAll(`[data-playlist-mosaic-id="${mosaicKey}"]`);
    for (const el of nodes) {
      renderCoverMosaic(el, covers, fallbackChar || '♪');
    }
  }

  async function prefetchAllPlaylistPreviews(local, remote) {
    const warmUrls = new Set();
    for (const pl of (Array.isArray(local) ? local : [])) {
      const covers = getPlaylistTopCovers(pl.tracks, 4);
      if (covers.length > 0) {
        const key = `local_playlist:${pl.id}`;
        playlistMosaicCache.set(key, covers);
        updateMosaicDomNodes(key, covers, (pl.name || 'P').slice(0, 1).toUpperCase());
        syncPinnedItemCovers(pl.id, 'local_playlist', covers, covers[0]);
        for (const u of covers) warmUrls.add(u);
      }
    }

    if (!connected) {
      if (warmUrls.size > 0) {
        invoke('warm_artwork_urls', { urls: [...warmUrls].slice(0, 24) }).catch(() => {});
      }
      return;
    }

    const tasks = [];
    if (!playlistPrefetchDone.has('likes:likes') && !playlistPrefetchInFlight.has('likes:likes')) {
      tasks.push({ key: 'likes:likes', kind: 'likes', id: 'likes', title: 'Liked Music', fallbackChar: '♥' });
    }
    for (const item of (Array.isArray(remote) ? remote.slice(0, 20) : [])) {
      const id = item && item.browse_id;
      if (!id) continue;
      const key = `playlist:${id}`;
      if (playlistPrefetchDone.has(key) || playlistPrefetchInFlight.has(key)) continue;
      tasks.push({ key, kind: 'playlist', id, title: item.title || 'Playlist', fallbackChar: (item.title || 'P').slice(0, 1).toUpperCase() });
    }

    let cursor = 0;
    const worker = async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor++];
        playlistPrefetchInFlight.add(task.key);
        try {
          let tracks = [];
          if (task.kind === 'likes') {
            const lib = await invoke('get_library', { section: 'likes' });
            tracks = lib && Array.isArray(lib.tracks) ? lib.tracks : [];
            mergeLikedTracks(tracks);
          } else {
            const album = await invoke('browse_album', { browseId: task.id });
            tracks = album && Array.isArray(album.tracks) ? album.tracks : [];
          }
          const covers = getPlaylistTopCovers(tracks, 4);
          playlistPrefetchDone.add(task.key);
          if (covers.length > 0) {
            playlistMosaicCache.set(task.key, covers);
            updateMosaicDomNodes(task.key, covers, task.fallbackChar);
            syncPinnedItemCovers(task.id, task.kind, covers, covers[0]);
            for (const u of covers) warmUrls.add(u);
          }
        } catch (_) {
          /* Best-effort preview prefetch; never disrupt Home rendering. */
        } finally {
          playlistPrefetchInFlight.delete(task.key);
        }
      }
    };

    const workers = [];
    const concurrency = Math.min(2, tasks.length);
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    if (warmUrls.size > 0) {
      invoke('warm_artwork_urls', { urls: [...warmUrls].slice(0, 24) }).catch(() => {});
    }
  }

  function renderHomePlaylists(local, remote) {
    const grid = $('home-playlists-grid');
    if (!grid) return;
    const frag = document.createDocumentFragment();
    if (connected) {
      const likesCard = document.createElement('article');
      likesCard.className = 'media-card';
      likesCard.id = 'home-liked-music-card';
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'media-card-trigger';
      trigger.dataset.playlistKind = 'likes';
      const thumb = document.createElement('div');
      thumb.className = 'media-thumb media-thumb--likes';
      if (thumb.dataset) thumb.dataset.playlistMosaicId = 'likes:likes';
      thumb.setAttribute?.('data-playlist-mosaic-id', 'likes:likes');
      const likesCovers = playlistMosaicCache.get('likes:likes');
      if (Array.isArray(likesCovers) && likesCovers.length > 0) {
        renderCoverMosaic(thumb, likesCovers, '♥');
      } else {
        thumb.textContent = '♥';
      }
      const title = document.createElement('span');
      title.className = 'media-card-title';
      title.textContent = 'Liked Music';
      const sub = document.createElement('span');
      sub.className = 'media-card-sub';
      sub.textContent = 'YouTube Music · Liked songs';
      trigger.append(thumb, title, sub);
      trigger.onclick = () => openLikedMusicDetail();
      likesCard.append(trigger, createCardPinButton({
        id: 'likes',
        title: 'Liked Music',
        kind: 'likes',
        thumbnail_url: (Array.isArray(likesCovers) && likesCovers[0]) || null,
        cover_urls: Array.isArray(likesCovers) ? likesCovers : [],
      }));
      frag.append(likesCard);
    }
    for (const pl of local.slice(0, 12)) {
      const count = Array.isArray(pl.tracks) ? pl.tracks.length : 0;
      const card = document.createElement('article');
      card.className = 'media-card';
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'media-card-trigger';
      const thumb = document.createElement('div');
      thumb.className = 'media-thumb';
      if (thumb.dataset) thumb.dataset.playlistMosaicId = `local_playlist:${pl.id}`;
      thumb.setAttribute?.('data-playlist-mosaic-id', `local_playlist:${pl.id}`);
      const covers = getPlaylistTopCovers(pl.tracks, 4);
      playlistMosaicCache.set(`local_playlist:${pl.id}`, covers);
      renderCoverMosaic(thumb, covers, (pl.name || 'P').slice(0, 1).toUpperCase());
      const title = document.createElement('span');
      title.className = 'media-card-title';
      title.textContent = pl.name || 'Playlist';
      const sub = document.createElement('span');
      sub.className = 'media-card-sub';
      sub.textContent = `${count} ${count === 1 ? 'track' : 'tracks'} · Local`;
      trigger.append(thumb, title, sub);
      trigger.onclick = () => {
        selectedPlaylistId = pl.id;
        activeLibTab = 'local';
        userPickedLibTab = true;
        updateSelectedGroup('library-tabs', 'libTab', 'local');
        navigateTo('library');
      };
      card.append(trigger, createCardPinButton({
        id: pl.id,
        title: pl.name || 'Playlist',
        kind: 'local_playlist',
        thumbnail_url: covers[0] || (count > 0 ? safeThumbUrl(pl.tracks[0].thumbnail_url) : '') || null,
        cover_urls: covers,
      }));
      frag.append(card);
    }
    for (const item of remote.slice(0, 12)) {
      frag.append(createBrowseCard({ ...item, kind: item.kind || 'playlist' }));
    }
    if (!connected && !local.length && !remote.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No playlists yet. Create one in Library.';
      frag.append(empty);
    }
    grid.replaceChildren(frag);
    renderQuickAccessDock();
  }

  async function loadHomeFeed(force = false) {
    if (!canBrowse()) return;
    const detailEl = $('detail-view');
    if (detailEl && !detailEl.hidden) return;
    const cacheKey = `${authCacheKey()}:${activeHomeTab}`;
    if (!force && loadedHomeKey === cacheKey) return;
    loadHomePlaylists();
    setStatus('home-status', activeHomeTab === 'explore' ? 'Loading Explore & Charts…' : 'Loading Quick Picks…');
    try {
      const cmd = activeHomeTab === 'explore' ? 'browse_explore' : 'browse_home';
      const feed = await invoke(cmd, force ? { forceRefresh: true } : undefined);
      renderHomeSections(feed && Array.isArray(feed.sections) ? feed.sections : []);
      loadedHomeKey = cacheKey;
      setStatus('home-status', '');
    } catch (error) {
      loadedHomeKey = null;
      notifyError('home-status', `Could not load feed: ${String(error)}`);
      const container = $('home-sections');
      if (container) {
        const card = document.createElement('div');
        card.className = 'surface-card feed-error-card';
        const msg = document.createElement('p');
        msg.className = 'muted';
        msg.textContent = 'Could not load recommendations right now. Check your connection and try again.';
        const retryBtn = document.createElement('button');
        retryBtn.id = 'home-retry-btn';
        retryBtn.type = 'button';
        retryBtn.className = 'outlined';
        retryBtn.textContent = 'Retry';
        retryBtn.onclick = () => loadHomeFeed(true);
        card.append(msg, retryBtn);
        container.replaceChildren(card);
      }
    }
  }

  function renderHomeSections(sections) {
    const container = $('home-sections');
    if (!container) return;
    const frag = document.createDocumentFragment();
    if (!sections.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No recommendations available right now.';
      frag.append(empty);
      container.replaceChildren(frag);
      return;
    }

    for (const sec of sections.slice(0, 12)) {
      const sectionEl = document.createElement('section');
      sectionEl.className = 'feed-section';
      const heading = document.createElement('h3');
      heading.textContent = sec.title || 'Recommended';
      const grid = document.createElement('div');
      grid.className = 'media-grid';

      const items = Array.isArray(sec.items) ? sec.items.slice(0, 16) : [];
      for (const item of items) {
        grid.append(createBrowseCard(item));
      }

      sectionEl.append(heading, grid);
      frag.append(sectionEl);
    }
    container.replaceChildren(frag);
  }

  function createBrowseCard(item) {
    const card = document.createElement('article');
    card.className = 'media-card';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'media-card-trigger';

    const thumb = document.createElement('div');
    thumb.className = 'media-thumb';
    const kind = String(item.kind || '').toLowerCase();
    const mosaicKey = (kind === 'playlist' && item.browse_id) ? `playlist:${item.browse_id}` : '';
    if (mosaicKey) {
      if (thumb.dataset) thumb.dataset.playlistMosaicId = mosaicKey;
      thumb.setAttribute?.('data-playlist-mosaic-id', mosaicKey);
    }
    const cachedMosaic = mosaicKey ? playlistMosaicCache.get(mosaicKey) : null;
    const itemSafeThumb = safeThumbUrl(item.thumbnail_url);
    const fallbackChar = (item.title || '♪').slice(0, 1).toUpperCase();
    if (Array.isArray(cachedMosaic) && cachedMosaic.length > 0) {
      renderCoverMosaic(thumb, cachedMosaic, fallbackChar);
    } else {
      renderThumbInto(thumb, item.thumbnail_url, fallbackChar);
    }

    const title = document.createElement('span');
    title.className = 'media-card-title';
    title.textContent = item.title || 'Untitled';

    const sub = document.createElement('span');
    sub.className = 'media-card-sub';
    sub.textContent = item.subtitle || item.kind || '';

    trigger.append(thumb, title, sub);
    trigger.onclick = () => handleBrowseItemClick(item);
    card.append(trigger);
    if ((kind === 'playlist' || kind === 'album') && item.browse_id) {
      card.append(createCardPinButton({
        id: item.browse_id,
        title: item.title || 'Untitled',
        kind,
        thumbnail_url: itemSafeThumb || (Array.isArray(cachedMosaic) && cachedMosaic[0]) || null,
        cover_urls: Array.isArray(cachedMosaic) ? cachedMosaic : [],
      }));
    }
    return card;
  }

  function handleBrowseItemClick(item) {
    const kind = String(item.kind || '').toLowerCase();
    if ((kind === 'album' || kind === 'playlist') && item.browse_id) {
      openAlbumDetail(item.browse_id, item.title, kind);
      return;
    }
    if (kind === 'artist' && item.browse_id) {
      openArtistDetail(item.browse_id);
      return;
    }
    if (item.id) {
      playTrack(toQueueTrack(item));
    } else if (item.browse_id) {
      openAlbumDetail(item.browse_id, item.title, 'playlist');
    }
  }

  function showDetailPane(visible) {
    const homeSignedIn = $('home-signed-in');
    const detailView = $('detail-view');
    if (detailView) detailView.hidden = !visible;
    if (homeSignedIn) homeSignedIn.hidden = visible || !canBrowse();
    syncCanGoBack();
  }

  async function openAlbumDetail(browseId, fallbackTitle, hintKind) {
    const guessedKind = hintKind && (hintKind === 'album' || hintKind === 'playlist')
      ? hintKind
      : (PLAYLIST_BROWSE_RE.test(String(browseId || '')) ? 'playlist' : 'album');
    currentDetailMeta = browseId ? {
      id: browseId,
      title: fallbackTitle || (guessedKind === 'album' ? 'Album' : 'Playlist'),
      kind: guessedKind,
      thumbnail_url: null,
    } : null;
    syncDetailPinButton();
    navigateTo('home');
    showDetailPane(true);
    setStatus('detail-status', 'Loading tracks…');
    setStatus('detail-title', fallbackTitle || 'Loading…');
    setStatus('detail-subtitle', '');
    setStatus('detail-description', '');
    const albumsWrap = $('detail-albums-wrap');
    if (albumsWrap) albumsWrap.hidden = true;
    try {
      const album = await invoke('browse_album', { browseId });
      const resolvedTitle = album.title || fallbackTitle || 'Playlist';
      setStatus('detail-title', resolvedTitle);
      const subParts = [album.artist, album.year].filter(Boolean);
      setStatus('detail-subtitle', subParts.join(' · '));
      setStatus('detail-description', '');
      detailTracks = Array.isArray(album.tracks) ? album.tracks.slice(0, 100) : [];
      const albumThumbSafe = safeThumbUrl(album.thumbnail_url);
      let covers = [];
      if (guessedKind === 'playlist') {
        covers = getPlaylistTopCovers(detailTracks, 4);
        if (browseId && covers.length > 0) {
          playlistMosaicCache.set(`playlist:${browseId}`, covers);
        }
      }
      const art = $('detail-art');
      if (art) {
        if (guessedKind === 'playlist' && (covers.length >= 2 || (!albumThumbSafe && covers.length > 0))) {
          renderCoverMosaic(art, covers, resolvedTitle.slice(0, 1).toUpperCase());
        } else {
          renderThumbInto(art, album.thumbnail_url, resolvedTitle.slice(0, 1).toUpperCase());
        }
      }
      if (currentDetailMeta && currentDetailMeta.id === browseId) {
        currentDetailMeta = {
          ...currentDetailMeta,
          title: resolvedTitle,
          thumbnail_url: albumThumbSafe || covers[0] || null,
          cover_urls: covers,
        };
        syncDetailPinButton();
        if (guessedKind === 'playlist' && covers.length > 0) {
          if (!syncPinnedItemCovers(browseId, 'playlist', covers, currentDetailMeta.thumbnail_url)) {
            renderQuickAccessDock();
          }
        }
      } else if (guessedKind === 'playlist' && covers.length > 0) {
        renderQuickAccessDock();
      }
      renderDetailTracks(detailTracks);
      setStatus('detail-status', detailTracks.length ? '' : 'No tracks found.');
    } catch (error) {
      detailTracks = [];
      renderDetailTracks([]);
      notifyError('detail-status', `Could not load tracks: ${String(error)}`);
    }
  }

  async function openLikedMusicDetail() {
    currentDetailMeta = {
      id: 'likes',
      title: 'Liked Music',
      kind: 'likes',
      thumbnail_url: null,
    };
    syncDetailPinButton();
    navigateTo('home');
    showDetailPane(true);
    setStatus('detail-status', 'Loading Liked Music…');
    setStatus('detail-title', 'Liked Music');
    setStatus('detail-subtitle', 'YouTube Music');
    setStatus('detail-description', '');
    const albumsWrap = $('detail-albums-wrap');
    if (albumsWrap) albumsWrap.hidden = true;
    const art = $('detail-art');
    if (art) art.textContent = '♥';
    try {
      const data = await invoke('get_library', { section: 'likes' });
      detailTracks = data && Array.isArray(data.tracks) ? data.tracks.slice(0, 100) : [];
      mergeLikedTracks(detailTracks);
      const covers = getPlaylistTopCovers(detailTracks, 4);
      if (covers.length > 0) {
        playlistMosaicCache.set('likes:likes', covers);
        if (art) renderCoverMosaic(art, covers, '♥');
      }
      if (currentDetailMeta && currentDetailMeta.id === 'likes') {
        currentDetailMeta = {
          ...currentDetailMeta,
          thumbnail_url: covers[0] || null,
          cover_urls: covers,
        };
        syncDetailPinButton();
        if (covers.length > 0) {
          if (!syncPinnedItemCovers('likes', 'likes', covers, covers[0] || null)) {
            renderQuickAccessDock();
          }
        }
      } else if (covers.length > 0) {
        renderQuickAccessDock();
      }
      setStatus('detail-subtitle', `YouTube Music · ${detailTracks.length} ${detailTracks.length === 1 ? 'track' : 'tracks'}`);
      renderDetailTracks(detailTracks);
      setStatus('detail-status', detailTracks.length ? '' : 'No liked songs found yet.');
    } catch (error) {
      detailTracks = [];
      renderDetailTracks([]);
      notifyError('detail-status', `Could not load Liked Music: ${String(error)}`);
    }
  }

  async function openArtistDetail(browseId) {
    currentDetailMeta = null;
    syncDetailPinButton();
    navigateTo('home');
    showDetailPane(true);
    setStatus('detail-status', 'Loading artist…');
    setStatus('detail-title', 'Loading…');
    setStatus('detail-subtitle', '');
    setStatus('detail-description', '');
    try {
      const artist = await invoke('browse_artist', { browseId });
      setStatus('detail-title', artist.name || 'Artist');
      setStatus('detail-subtitle', 'Artist');
      setStatus('detail-description', artist.description || '');
      const art = $('detail-art');
      if (art) renderThumbInto(art, artist.thumbnail_url, (artist.name || 'A').slice(0, 1).toUpperCase());
      detailTracks = Array.isArray(artist.top_tracks) ? artist.top_tracks.slice(0, 50) : [];
      renderDetailTracks(detailTracks);
      const albums = Array.isArray(artist.albums) ? artist.albums.slice(0, 20) : [];
      const albumsWrap = $('detail-albums-wrap');
      const albumsGrid = $('detail-albums');
      if (albumsWrap && albumsGrid) {
        albumsWrap.hidden = albums.length === 0;
        const frag = document.createDocumentFragment();
        for (const alb of albums) frag.append(createBrowseCard(alb));
        albumsGrid.replaceChildren(frag);
      }
      setStatus('detail-status', '');
    } catch (error) {
      detailTracks = [];
      renderDetailTracks([]);
      notifyError('detail-status', `Could not load artist: ${String(error)}`);
    }
  }

  function renderDetailTracks(tracks) {
    const list = $('detail-tracks');
    if (!list) return;
    const frag = document.createDocumentFragment();
    for (const track of tracks) {
      frag.append(createTrackRow(track, { actions: standardTrackActions(track) }));
    }
    list.replaceChildren(frag);
  }

  // ==========================================================================
  // Library (Remote Tabs + Local Playlists CRUD)
  // ==========================================================================

  async function loadLibraryTab(force = false) {
    updateSelectedGroup('library-tabs', 'libTab', activeLibTab);
    const localPane = $('library-local-pane');
    const remotePane = $('library-remote-pane');
    const remoteActions = $('library-remote-actions');
    if (activeLibTab === 'local') {
      if (localPane) localPane.hidden = false;
      if (remotePane) remotePane.hidden = true;
      await loadLocalPlaylists();
      return;
    }

    if (localPane) localPane.hidden = true;
    if (remotePane) remotePane.hidden = false;
    const tracksEl = $('library-remote-tracks');
    const colsEl = $('library-remote-collections');
    const guestPrompt = $('library-remote-guest-prompt');
    if (!connected) {
      loadedLibKey = null;
      if (guestPrompt) guestPrompt.hidden = false;
      if (remoteActions) remoteActions.hidden = true;
      remoteLibTracks = [];
      if (tracksEl) tracksEl.replaceChildren();
      if (colsEl) colsEl.replaceChildren();
      setStatus('library-status', 'Sign in with Google to view your YouTube Music library.');
      return;
    }
    if (guestPrompt) guestPrompt.hidden = true;

    const cacheKey = `${authCacheKey()}:${activeLibTab}`;
    if (!force && loadedLibKey === cacheKey) return;

    setStatus('library-status', `Loading ${activeLibTab}…`);
    try {
      const data = await invoke('get_library', force ? { section: activeLibTab, forceRefresh: true } : { section: activeLibTab });
      const tracks = data && Array.isArray(data.tracks) ? data.tracks.slice(0, 100) : [];
      const collections = data && Array.isArray(data.collections) ? data.collections.slice(0, 50) : [];
      remoteLibTracks = tracks;
      if (remoteActions) remoteActions.hidden = tracks.length === 0;
      if (tracksEl) {
        const frag = document.createDocumentFragment();
        for (const t of tracks) frag.append(createTrackRow(t, { actions: standardTrackActions(t) }));
        tracksEl.replaceChildren(frag);
      }
      if (colsEl) {
        const frag = document.createDocumentFragment();
        for (const c of collections) frag.append(createBrowseCard(c));
        colsEl.replaceChildren(frag);
      }
      loadedLibKey = cacheKey;
      setStatus('library-status', tracks.length || collections.length ? '' : 'Nothing here yet.');
    } catch (error) {
      loadedLibKey = null;
      remoteLibTracks = [];
      if (remoteActions) remoteActions.hidden = true;
      notifyError('library-status', `Could not load library: ${String(error)}`);
      if (colsEl) {
        const card = document.createElement('div');
        card.className = 'surface-card feed-error-card';
        const msg = document.createElement('p');
        msg.className = 'muted';
        msg.textContent = 'Could not load this library section. Try again.';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'outlined';
        retryBtn.textContent = 'Retry';
        retryBtn.onclick = () => loadLibraryTab(true);
        card.append(msg, retryBtn);
        colsEl.replaceChildren(card);
      }
    }
  }

  async function loadLocalPlaylists() {
    try {
      const list = await invoke('local_playlists_list');
      localPlaylists = Array.isArray(list) ? list : [];
      renderLocalPlaylists();
      setStatus('library-status', '');
      scheduleAutomotiveSync();
    } catch (error) {
      notifyError('library-status', `Local playlists unavailable: ${String(error)}`);
    }
  }

  function renderLocalPlaylists() {
    const listEl = $('local-playlists-list');
    if (!listEl) return;
    const frag = document.createDocumentFragment();

    if (!localPlaylists.length) {
      const li = document.createElement('li');
      const p = document.createElement('span');
      p.className = 'muted';
      p.textContent = 'No local playlists yet. Create one above.';
      li.append(p);
      frag.append(li);
      listEl.replaceChildren(frag);
      renderSelectedPlaylist(null);
      return;
    }

    if (!selectedPlaylistId || !localPlaylists.some((p) => p.id === selectedPlaylistId)) {
      selectedPlaylistId = localPlaylists[0].id;
    }

    for (const pl of localPlaylists) {
      const count = Array.isArray(pl.tracks) ? pl.tracks.length : 0;
      const li = document.createElement('li');
      if (pl.id === selectedPlaylistId) li.setAttribute?.('aria-current', 'true');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'track-main-btn';
      const thumb = document.createElement('div');
      thumb.className = 'playlist-row-thumb';
      const covers = getPlaylistTopCovers(pl.tracks, 4);
      playlistMosaicCache.set(`local_playlist:${pl.id}`, covers);
      renderCoverMosaic(thumb, covers, (pl.name || 'P').slice(0, 1).toUpperCase());
      const body = document.createElement('div');
      body.className = 'track-row-body';
      const nameEl = document.createElement('strong');
      nameEl.textContent = pl.name;
      const countEl = document.createElement('span');
      countEl.textContent = `${count} ${count === 1 ? 'track' : 'tracks'}`;
      body.append(nameEl, countEl);
      btn.append(thumb, body);
      btn.onclick = () => {
        selectedPlaylistId = pl.id;
        renderLocalPlaylists();
      };

      const actDiv = document.createElement('div');
      actDiv.className = 'track-actions';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'danger';
      delBtn.textContent = 'Delete';
      delBtn.setAttribute?.('aria-label', `Delete playlist ${pl.name}`);
      delBtn.onclick = async () => {
        try {
          await invoke('local_playlist_delete', { id: pl.id });
          if (selectedPlaylistId === pl.id) selectedPlaylistId = null;
          await loadLocalPlaylists();
        } catch (error) {
          notifyError('library-status', `Could not delete playlist: ${String(error)}`);
        }
      };
      actDiv.append(delBtn);

      li.append(btn, actDiv);
      frag.append(li);
    }

    listEl.replaceChildren(frag);
    const activePl = localPlaylists.find((p) => p.id === selectedPlaylistId) || null;
    renderSelectedPlaylist(activePl);
    renderQuickAccessDock();
  }

  function renderSelectedPlaylist(playlist) {
    const nameEl = $('selected-playlist-name');
    const playBtn = $('selected-playlist-play');
    const renameForm = $('playlist-rename-form');
    const renameInput = $('playlist-rename-input');
    const tracksEl = $('selected-playlist-tracks');
    if (!tracksEl) return;

    if (!playlist) {
      if (nameEl) nameEl.textContent = 'Select a playlist';
      if (playBtn) playBtn.hidden = true;
      if (renameForm) renameForm.hidden = true;
      tracksEl.replaceChildren();
      return;
    }

    const tracks = Array.isArray(playlist.tracks) ? playlist.tracks : [];
    if (nameEl) nameEl.textContent = playlist.name;
    if (playBtn) {
      playBtn.hidden = tracks.length === 0;
      playBtn.onclick = () => playTrackList(tracks, 0);
    }
    if (renameForm) renameForm.hidden = false;
    if (renameInput) renameInput.value = playlist.name;

    const frag = document.createDocumentFragment();
    if (!tracks.length) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.className = 'muted';
      span.textContent = 'Add songs from Search or Home using "+ List".';
      li.append(span);
      frag.append(li);
    } else {
      tracks.forEach((track, idx) => {
        const actions = [];
        if (idx > 0) {
          actions.push({
            label: 'Up',
            ariaLabel: `Move up: ${track.title}`,
            onClick: () => movePlaylistTrack(playlist.id, idx, idx - 1),
          });
        }
        if (idx < tracks.length - 1) {
          actions.push({
            label: 'Down',
            ariaLabel: `Move down: ${track.title}`,
            onClick: () => movePlaylistTrack(playlist.id, idx, idx + 1),
          });
        }
        actions.push({
          label: 'Remove',
          className: 'danger',
          ariaLabel: `Remove ${track.title} from playlist`,
          onClick: () => removePlaylistTrack(playlist.id, idx),
        });
        frag.append(createTrackRow(track, {
          onPlay: () => playTrackList(tracks, idx),
          actions,
          contextMeta: { source: 'playlist', playlistId: playlist.id, playlistIndex: idx },
        }));
      });
    }
    tracksEl.replaceChildren(frag);
  }

  async function movePlaylistTrack(id, from, to) {
    try {
      await invoke('local_playlist_move_track', { id, from, to });
      await loadLocalPlaylists();
    } catch (error) {
      notifyError('library-status', `Could not reorder track: ${String(error)}`);
    }
  }

  async function removePlaylistTrack(id, index) {
    try {
      await invoke('local_playlist_remove_track', { id, index });
      await loadLocalPlaylists();
    } catch (error) {
      notifyError('library-status', `Could not remove track: ${String(error)}`);
    }
  }

  async function openPlaylistPicker(track) {
    pickerTrack = toQueueTrack(track);
    const dialog = $('playlist-picker-dialog');
    const label = $('picker-track-label');
    const list = $('picker-list');
    if (label) label.textContent = `${pickerTrack.title} — ${pickerTrack.artist}`;
    try {
      const pls = await invoke('local_playlists_list');
      localPlaylists = Array.isArray(pls) ? pls : [];
    } catch (_) { /* Use cached list if unavailable. */ }

    if (list) {
      const frag = document.createDocumentFragment();
      if (!localPlaylists.length) {
        const li = document.createElement('li');
        const span = document.createElement('span');
        span.className = 'muted';
        span.textContent = 'No local playlists yet. Create one in Library first.';
        li.append(span);
        frag.append(li);
      } else {
        for (const pl of localPlaylists) {
          const li = document.createElement('li');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'track-main-btn';
          const name = document.createElement('strong');
          name.textContent = pl.name;
          btn.append(name);
          btn.onclick = async () => {
            try {
              await invoke('local_playlist_add_track', { id: pl.id, track: pickerTrack });
              setStatus('music-status', `Added "${pickerTrack.title}" to ${pl.name}.`);
              dialog?.close?.();
              syncCanGoBack();
              scheduleAutomotiveSync();
            } catch (error) {
              notifyError('music-status', `Could not add to playlist: ${String(error)}`);
            }
          };
          li.append(btn);
          frag.append(li);
        }
      }
      list.replaceChildren(frag);
    }
    dialog?.showModal?.();
    syncCanGoBack();
  }

  // ==========================================================================
  // Queue Management & Transport
  // ==========================================================================

  function normalizeQueueState(raw) {
    if (!raw || typeof raw !== 'object') {
      return { items: [], current_index: null, shuffle: false, repeat: 'off' };
    }
    const items = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.tracks) ? raw.tracks : []);
    const repeatRaw = String(raw.repeat || raw.repeat_mode || 'off').toLowerCase();
    const repeat = ['off', 'one', 'all'].includes(repeatRaw) ? repeatRaw : 'off';
    return {
      items,
      current_index: typeof raw.current_index === 'number' ? raw.current_index : null,
      shuffle: Boolean(raw.shuffle),
      repeat,
    };
  }

  async function loadQueue() {
    try {
      const state = await invoke('queue_state');
      queueData = normalizeQueueState(state);
      renderQueue();
      setStatus('queue-status', '');
      setStatus('sheet-queue-status', '');
      scheduleAutomotiveSync();
    } catch (error) {
      notifyError('queue-status', `Queue unavailable: ${String(error)}`);
      setStatus('sheet-queue-status', `Queue unavailable: ${String(error)}`);
    }
  }

  async function reorderQueue(fromIdx, toIdx) {
    const count = queueData.items.length;
    if (!Number.isInteger(fromIdx) || !Number.isInteger(toIdx)) return;
    if (fromIdx < 0 || fromIdx >= count || toIdx < 0 || toIdx >= count || fromIdx === toIdx) return;
    try {
      queueData = normalizeQueueState(await invoke('queue_move', { from: fromIdx, to: toIdx }));
      renderQueue();
      scheduleAutomotiveSync();
    } catch (error) {
      notifyError('queue-status', `Could not reorder queue: ${String(error)}`);
      setStatus('sheet-queue-status', `Could not reorder queue: ${String(error)}`);
    }
  }

  function clearQueueDropIndicators(listEl) {
    if (!listEl || !listEl.children) return;
    for (const row of Array.from(listEl.children)) {
      setElementClass(row, 'is-drop-before', false);
      setElementClass(row, 'is-drop-after', false);
    }
  }

  const boundQueueLists = new WeakSet();

  function closestInQueue(node, className, container) {
    let cur = node;
    while (cur && cur !== container) {
      if (cur.classList?.contains?.(className)) return cur;
      cur = cur.parentNode || null;
    }
    return null;
  }

  function queueRowIndex(row) {
    const raw = row?.getAttribute?.('data-queue-index');
    const idx = Number(raw);
    return Number.isInteger(idx) && idx >= 0 ? idx : NaN;
  }

  // One delegated listener set per queue list replaces six listeners on every row.
  function bindQueueListEvents(container) {
    if (!container || boundQueueLists.has(container)) return;
    boundQueueLists.add(container);
    let drag = null;

    const computeTarget = (idx, clientY) => {
      const allRows = Array.from(container.children || []);
      let targetIdx = idx;
      let markerEl = null;
      let markerPos = '';
      let found = false;
      for (let i = 0; i < allRows.length; i++) {
        const row = allRows[i];
        const r = row && row.getBoundingClientRect?.();
        if (!r) continue;
        const mid = r.top + (r.height || 0) / 2;
        if (clientY < mid) {
          targetIdx = i > idx ? i - 1 : i;
          markerEl = row;
          markerPos = 'before';
          found = true;
          break;
        }
      }
      if (!found && allRows.length > 0) {
        targetIdx = allRows.length - 1;
        markerEl = allRows[allRows.length - 1];
        markerPos = 'after';
      }
      return { targetIdx, markerEl, markerPos };
    };

    const cleanupDrag = () => {
      if (!drag) return;
      const { pointerId, handle, row } = drag;
      drag = null;
      setElementClass(row, 'is-dragging', false);
      clearQueueDropIndicators(container);
      if (pointerId !== undefined) {
        try { handle.releasePointerCapture?.(pointerId); } catch (_) { /* Capture already released. */ }
      }
    };

    container.addEventListener?.('click', (event) => {
      const main = closestInQueue(event?.target, 'queue-entry-main', container);
      if (!main) return;
      const idx = queueRowIndex(closestInQueue(main, 'queue-entry-slim', container));
      if (Number.isInteger(idx)) playTrackList(queueData.items, idx);
    });

    container.addEventListener?.('contextmenu', (event) => {
      const row = closestInQueue(event?.target, 'queue-entry-slim', container);
      const idx = queueRowIndex(row);
      const track = Number.isInteger(idx) ? queueData.items[idx] : null;
      if (track) openTrackContextMenu(event, track, { source: 'queue', queueIndex: idx });
    });

    container.addEventListener?.('keydown', (event) => {
      const handle = closestInQueue(event?.target, 'queue-drag-handle', container);
      if (!handle) return;
      const idx = queueRowIndex(closestInQueue(handle, 'queue-entry-slim', container));
      if (!Number.isInteger(idx)) return;
      const total = queueData.items.length;
      const key = event && event.key;
      if (key === 'ArrowUp') {
        event.preventDefault?.();
        event.stopPropagation?.();
        if (idx > 0) reorderQueue(idx, idx - 1);
      } else if (key === 'ArrowDown') {
        event.preventDefault?.();
        event.stopPropagation?.();
        if (idx < total - 1) reorderQueue(idx, idx + 1);
      }
    });

    container.addEventListener?.('pointerdown', (event) => {
      if (event?.button) return;
      const handle = closestInQueue(event?.target, 'queue-drag-handle', container);
      if (!handle) return;
      const row = closestInQueue(handle, 'queue-entry-slim', container);
      const idx = queueRowIndex(row);
      if (!Number.isInteger(idx)) return;
      event?.preventDefault?.();
      event?.stopPropagation?.();
      const pointerId = event ? event.pointerId : undefined;
      drag = { pointerId, idx, handle, row, targetIdx: idx };
      setElementClass(row, 'is-dragging', true);
      if (pointerId !== undefined) {
        try { handle.setPointerCapture?.(pointerId); } catch (_) { /* Optional pointer capture. */ }
      }
    });

    const pointerMatches = (event) => drag.pointerId === undefined || event?.pointerId === undefined || event.pointerId === drag.pointerId;

    container.addEventListener?.('pointermove', (event) => {
      if (!drag || !pointerMatches(event)) return;
      const clientY = Number(event?.clientY);
      if (!Number.isFinite(clientY)) return;
      clearQueueDropIndicators(container);
      const { targetIdx, markerEl, markerPos } = computeTarget(drag.idx, clientY);
      drag.targetIdx = targetIdx;
      if (markerEl && markerEl !== drag.row) {
        setElementClass(markerEl, markerPos === 'before' ? 'is-drop-before' : 'is-drop-after', true);
      }
    });

    container.addEventListener?.('pointerup', (event) => {
      if (!drag || !pointerMatches(event)) return;
      const clientY = Number(event?.clientY);
      const fromIdx = drag.idx;
      let finalIdx = drag.targetIdx;
      if (Number.isFinite(clientY)) finalIdx = computeTarget(fromIdx, clientY).targetIdx;
      cleanupDrag();
      if (finalIdx !== fromIdx) reorderQueue(fromIdx, finalIdx);
    });

    container.addEventListener?.('pointercancel', (event) => {
      if (!drag || !pointerMatches(event)) return;
      cleanupDrag();
    });
  }

  function sameQueueTrack(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return (a.id || '') === (b.id || '')
      && (a.title || '') === (b.title || '')
      && (a.artist || '') === (b.artist || '')
      && (a.duration_text || '') === (b.duration_text || '')
      && (a.thumbnail_url || '') === (b.thumbnail_url || '');
  }

  function queueListMatches(items, currentIndex, snapshot) {
    if (!snapshot || snapshot.index !== currentIndex) return false;
    const prev = snapshot.items;
    if (prev === items) return true;
    if (!prev || !items || prev.length !== items.length) return false;
    for (let i = 0; i < items.length; i++) {
      if (!sameQueueTrack(prev[i], items[i])) return false;
    }
    return true;
  }

  function buildQueueRow(track, idx, isCurrent) {
    const item = track || {};
    const li = document.createElement('li');
    li.className = 'queue-entry-slim';
    li.setAttribute?.('data-queue-index', String(idx));
    if (isCurrent) li.setAttribute?.('aria-current', 'true');

    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'queue-drag-handle';
    handle.setAttribute?.('aria-label', `Drag to reorder ${item.title || 'Unknown title'}`);

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'queue-entry-main';

    const thumb = document.createElement('div');
    thumb.className = 'queue-thumb';
    mountProgressiveThumb(thumb, item, '♪');
    observeRowArtwork(item, thumb);

    const meta = document.createElement('div');
    meta.className = 'queue-entry-meta';

    const titleEl = document.createElement('strong');
    titleEl.className = 'queue-entry-title';
    titleEl.textContent = item.title || 'Unknown title';

    const subEl = document.createElement('div');
    subEl.className = 'queue-entry-sub';
    if (item.duration_text) {
      const durEl = document.createElement('span');
      durEl.className = 'queue-entry-duration';
      durEl.textContent = item.duration_text;
      const sepEl = document.createElement('span');
      sepEl.className = 'queue-entry-sep';
      sepEl.setAttribute?.('aria-hidden', 'true');
      sepEl.textContent = '·';
      const artistEl = document.createElement('span');
      artistEl.className = 'queue-entry-artist';
      artistEl.textContent = item.artist || 'Unknown artist';
      subEl.append(durEl, sepEl, artistEl);
    } else {
      const artistEl = document.createElement('span');
      artistEl.className = 'queue-entry-artist';
      artistEl.textContent = item.artist || 'Unknown artist';
      subEl.append(artistEl);
    }

    meta.append(titleEl, subEl);
    mainBtn.append(thumb, meta);
    li.append(handle, mainBtn);
    return li;
  }

  // Reuse existing row elements when the same track stays in the queue. Only
  // new rows build DOM and thumbnails; reorders just move rows and update indexes.
  function renderQueueList(list, items, currentIndex) {
    if (!list) return;
    const rowMap = queueListRowMaps.get(list) || new Map();
    const nextRowMap = new Map();
    const occurrences = new Map();
    const len = items.length;
    const nextRows = new Array(len);
    let reusedCount = 0;
    for (let idx = 0; idx < len; idx++) {
      const track = items[idx] || {};
      const id = track.id || '';
      const occ = occurrences.get(id) || 0;
      occurrences.set(id, occ + 1);
      const key = occ === 0 ? id : `${id}#${occ}`;
      const isCurrent = currentIndex === idx;
      let row = rowMap.get(key);
      if (row && sameQueueTrack(queueRowTracks.get(row), track)) {
        reusedCount++;
        if (row._qIdx !== idx) {
          row._qIdx = idx;
          row.setAttribute?.('data-queue-index', String(idx));
        }
        if (row._qCurrent !== isCurrent) {
          row._qCurrent = isCurrent;
          if (isCurrent) row.setAttribute?.('aria-current', 'true');
          else row.removeAttribute?.('aria-current');
        }
      } else {
        row = buildQueueRow(track, idx, isCurrent);
        row._qIdx = idx;
        row._qCurrent = isCurrent;
        queueRowTracks.set(row, track);
      }
      nextRowMap.set(key, row);
      nextRows[idx] = row;
    }
    queueListRowMaps.set(list, nextRowMap);
    if (typeof list.insertBefore === 'function' && reusedCount === len && list.children && list.children.length === len) {
      for (let i = 0; i < len; i++) {
        const want = nextRows[i];
        const cur = list.children[i];
        if (cur !== want) {
          list.insertBefore(want, cur || null);
        }
      }
      return;
    }
    list.replaceChildren(...nextRows);
  }

  // ==========================================================================
  // Custom Right-Click Context Menu
  // ==========================================================================

  function getContextMenuItems(menu) {
    if (!menu) return [];
    if (typeof menu.querySelectorAll === 'function') {
      return Array.from(menu.querySelectorAll('[data-ctx-action]'));
    }
    const found = [];
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      for (const child of node.children) {
        const action = (child.dataset && child.dataset.ctxAction) || child.getAttribute?.('data-ctx-action');
        if (action) found.push(child);
        walk(child);
      }
    };
    walk(menu);
    return found;
  }

  function isNodeInside(container, target) {
    if (!container || !target) return false;
    if (typeof container.contains === 'function') return container.contains(target);
    let cur = target;
    while (cur) {
      if (cur === container) return true;
      cur = cur.parentNode || null;
    }
    return false;
  }

  function closeTrackContextMenu() {
    const menu = $('track-context-menu');
    if (menu) menu.hidden = true;
    ctxState = null;
    syncCanGoBack();
  }

  async function runContextMenuAction(action) {
    const state = ctxState;
    closeTrackContextMenu();
    if (!state || !state.track || !action) return;
    const track = state.track;

    if (action === 'play-next') {
      await addToQueue(track, true);
      return;
    }
    if (action === 'add-queue') {
      await addToQueue(track, false);
      return;
    }
    if (action === 'add-playlist') {
      openPlaylistPicker(track);
      return;
    }
    if (action === 'download') {
      await triggerDownload(track.id, track.title);
      return;
    }
    if (action === 'remove-queue') {
      if (state.queueIndex < 0) return;
      try {
        queueData = normalizeQueueState(await invoke('queue_remove', { index: state.queueIndex }));
        renderQueue();
        scheduleAutomotiveSync();
        showSnackbar(`Removed "${track.title}" from queue.`);
      } catch (error) {
        notifyError('queue-status', `Could not remove from queue: ${String(error)}`);
      }
      return;
    }
    if (action === 'remove-playlist') {
      if (!state.playlistId || state.playlistIndex < 0) return;
      try {
        await invoke('local_playlist_remove_track', { id: state.playlistId, index: state.playlistIndex });
        await loadLocalPlaylists();
        showSnackbar(`Removed "${track.title}" from playlist.`);
      } catch (error) {
        notifyError('library-status', `Could not remove from playlist: ${String(error)}`);
      }
      return;
    }
    if (action === 'open-artist') {
      const artistName = (track.artist || '').trim();
      if (!artistName) return;
      closeNowPlayingSheet();
      if (queueDrawerOpen) toggleQueueDrawer(false);
      try {
        const results = await invoke('search_music', { query: artistName, filter: 'artists' });
        const list = Array.isArray(results) ? results : [];
        const match = list.find((r) => r && r.browse_id);
        if (match) {
          await openArtistDetail(match.browse_id);
        } else {
          showSnackbar(`Could not find artist "${artistName}".`, { variant: 'error' });
        }
      } catch (error) {
        showSnackbar(`Could not open artist: ${String(error)}`, { variant: 'error' });
      }
      return;
    }
    if (action === 'open-album') {
      const query = track.album
        ? `${track.album} ${track.artist || ''}`.trim()
        : `${track.title || ''} ${track.artist || ''}`.trim();
      if (!query) return;
      closeNowPlayingSheet();
      if (queueDrawerOpen) toggleQueueDrawer(false);
      try {
        const results = await invoke('search_music', { query, filter: 'albums' });
        const list = Array.isArray(results) ? results : [];
        const match = list.find((r) => r && r.browse_id);
        if (match) {
          await openAlbumDetail(match.browse_id, match.title || track.album, 'album');
        } else {
          showSnackbar(`Could not find album for "${track.album || track.title}".`, { variant: 'error' });
        }
      } catch (error) {
        showSnackbar(`Could not open album: ${String(error)}`, { variant: 'error' });
      }
    }
  }

  function ensureContextMenuBindings(menu) {
    if (contextMenuBound || !menu) return;
    contextMenuBound = true;
    const items = getContextMenuItems(menu);
    for (const btn of items) {
      btn.addEventListener?.('click', (event) => {
        event?.stopPropagation?.();
        if (btn.disabled) return;
        const action = (btn.dataset && btn.dataset.ctxAction) || btn.getAttribute?.('data-ctx-action');
        runContextMenuAction(action);
      });
    }
    menu.addEventListener?.('keydown', (event) => {
      const key = event && event.key;
      if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
      const enabled = getContextMenuItems(menu).filter((el) => !el.disabled);
      if (!enabled.length) return;
      event.preventDefault?.();
      const idx = enabled.indexOf(event.target);
      let nextIdx = 0;
      if (key === 'ArrowDown') nextIdx = idx < 0 ? 0 : (idx + 1) % enabled.length;
      else if (key === 'ArrowUp') nextIdx = idx < 0 ? enabled.length - 1 : (idx - 1 + enabled.length) % enabled.length;
      else if (key === 'Home') nextIdx = 0;
      else if (key === 'End') nextIdx = enabled.length - 1;
      enabled[nextIdx]?.focus?.();
    });
  }

  function openTrackContextMenu(event, track, meta = {}) {
    if (!track || typeof track !== 'object') return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    const menu = $('track-context-menu');
    if (!menu) return;
    ensureContextMenuBindings(menu);
    hideQuickAccessTooltip();

    const sheet = $('now-playing-sheet');
    if (sheet && sheet.open && typeof sheet.append === 'function') {
      if (menu.parentNode !== sheet) sheet.append(menu);
    } else if (document.body && typeof document.body.append === 'function') {
      if (menu.parentNode !== document.body) document.body.append(menu);
    }

    const qTrack = toQueueTrack(track);
    let queueIndex = -1;
    if (Number.isInteger(meta.queueIndex) && meta.queueIndex >= 0 && meta.queueIndex < queueData.items.length) {
      queueIndex = meta.queueIndex;
    } else if (qTrack.id) {
      queueIndex = queueData.items.findIndex((t) => t && t.id === qTrack.id);
    }

    let playlistId = null;
    let playlistIndex = -1;
    if (meta.playlistId && Number.isInteger(meta.playlistIndex) && meta.playlistIndex >= 0) {
      playlistId = meta.playlistId;
      playlistIndex = meta.playlistIndex;
    } else if (qTrack.id) {
      for (const pl of localPlaylists) {
        if (!pl || !Array.isArray(pl.tracks)) continue;
        const foundIdx = pl.tracks.findIndex((t) => t && t.id === qTrack.id);
        if (foundIdx >= 0) {
          playlistId = pl.id;
          playlistIndex = foundIdx;
          break;
        }
      }
    }

    const hasArtist = Boolean(qTrack.artist && String(qTrack.artist).trim() && String(qTrack.artist).trim() !== 'Unknown artist');
    const hasArtistLoose = Boolean(track.artist && String(track.artist).trim());
    const hasAlbum = Boolean((track.album && String(track.album).trim()) || (track.title && String(track.title).trim()));

    ctxState = { track: qTrack, meta, queueIndex, playlistId, playlistIndex };

    const items = getContextMenuItems(menu);
    for (const btn of items) {
      const action = (btn.dataset && btn.dataset.ctxAction) || btn.getAttribute?.('data-ctx-action');
      if (action === 'play-next' || action === 'add-queue' || action === 'add-playlist' || action === 'download') {
        btn.disabled = false;
      } else if (action === 'remove-queue') btn.disabled = queueIndex < 0;
      else if (action === 'remove-playlist') btn.disabled = !playlistId || playlistIndex < 0;
      else if (action === 'open-artist') btn.disabled = !(hasArtist || hasArtistLoose);
      else if (action === 'open-album') btn.disabled = !hasAlbum;
    }

    menu.hidden = false;
    const rect = menu.getBoundingClientRect?.();
    const menuW = (rect && rect.width) || 220;
    const menuH = (rect && rect.height) || 240;
    const vw = (typeof window.innerWidth === 'number' && window.innerWidth > 0) ? window.innerWidth : 1280;
    const vh = (typeof window.innerHeight === 'number' && window.innerHeight > 0) ? window.innerHeight : 720;
    const pad = 8;
    const rawEventX = Number(event?.clientX) || 0;
    const rawEventY = Number(event?.clientY) || 0;
    const anchorRect = meta.anchor?.getBoundingClientRect?.()
      || (rawEventX === 0 && rawEventY === 0 ? event?.currentTarget?.getBoundingClientRect?.() : null);
    const rawX = anchorRect ? (anchorRect.right - menuW) : rawEventX;
    const rawY = anchorRect ? (anchorRect.bottom + 6) : rawEventY;
    const x = Math.max(pad, Math.min(rawX, Math.max(pad, vw - menuW - pad)));
    const y = Math.max(pad, Math.min(rawY, Math.max(pad, vh - menuH - pad)));
    menu.style?.setProperty?.('--ctx-x', `${Math.round(x)}px`);
    menu.style?.setProperty?.('--ctx-y', `${Math.round(y)}px`);
    const firstEnabled = items.find((el) => !el.disabled);
    firstEnabled?.focus?.();
    syncCanGoBack();
  }

  function renderQueue() {
    const shufBtn = $('queue-shuffle');
    const repBtn = $('queue-repeat');
    const sheetQShuf = $('sheet-queue-shuffle');
    const sheetQRep = $('sheet-queue-repeat');
    const playerShuf = $('player-shuffle');
    const playerRep = $('player-repeat');
    const summary = $('queue-summary');
    const sheetSummary = $('sheet-queue-summary');
    const list = $('queue-list');
    const sheetList = $('sheet-queue-list');

    const repeatLabel = queueData.repeat === 'one' ? 'One' : (queueData.repeat === 'all' ? 'All' : 'Off');
    const shufTitle = `Shuffle: ${queueData.shuffle ? 'On' : 'Off'}`;
    const repTitle = `Repeat: ${repeatLabel}`;
    for (const btn of [shufBtn, sheetQShuf]) {
      if (!btn) continue;
      btn.setAttribute?.('aria-pressed', String(queueData.shuffle));
      btn.setAttribute?.('aria-label', shufTitle);
      btn.setAttribute?.('title', shufTitle);
    }
    for (const [btn, iconId, oneIconId] of [
      [repBtn, 'queue-repeat-icon', 'queue-repeat-one-icon'],
      [sheetQRep, 'sheet-queue-repeat-icon', 'sheet-queue-repeat-one-icon'],
    ]) {
      if (!btn) continue;
      btn.setAttribute?.('aria-pressed', String(queueData.repeat !== 'off'));
      btn.setAttribute?.('aria-label', repTitle);
      btn.setAttribute?.('title', repTitle);
      if (btn.dataset) btn.dataset.repeat = queueData.repeat;
      setSvgHidden($(iconId), queueData.repeat === 'one');
      setSvgHidden($(oneIconId), queueData.repeat !== 'one');
    }
    if (playerShuf) {
      playerShuf.setAttribute?.('aria-pressed', String(queueData.shuffle));
      playerShuf.setAttribute?.('title', `Shuffle: ${queueData.shuffle ? 'On' : 'Off'}`);
    }
    if (playerRep) {
      const repTitle = `Repeat: ${repeatLabel}`;
      playerRep.setAttribute?.('aria-pressed', String(queueData.repeat !== 'off'));
      playerRep.setAttribute?.('aria-label', repTitle);
      playerRep.setAttribute?.('title', repTitle);
      if (playerRep.dataset) playerRep.dataset.repeat = queueData.repeat;
      const repIcon = $('player-repeat-icon');
      const repOneIcon = $('player-repeat-one-icon');
      setSvgHidden(repIcon, queueData.repeat === 'one');
      setSvgHidden(repOneIcon, queueData.repeat !== 'one');
    }
    const sheetShuf = $('sheet-shuffle');
    const sheetRep = $('sheet-repeat');
    if (sheetShuf) {
      sheetShuf.setAttribute?.('aria-pressed', String(queueData.shuffle));
      sheetShuf.setAttribute?.('title', `Shuffle: ${queueData.shuffle ? 'On' : 'Off'}`);
    }
    if (sheetRep) {
      const repTitle = `Repeat: ${repeatLabel}`;
      sheetRep.setAttribute?.('aria-pressed', String(queueData.repeat !== 'off'));
      sheetRep.setAttribute?.('aria-label', repTitle);
      sheetRep.setAttribute?.('title', repTitle);
      if (sheetRep.dataset) sheetRep.dataset.repeat = queueData.repeat;
      const sRepIcon = $('sheet-repeat-icon');
      const sRepOneIcon = $('sheet-repeat-one-icon');
      setSvgHidden(sRepIcon, queueData.repeat === 'one');
      setSvgHidden(sRepOneIcon, queueData.repeat !== 'one');
    }

    const count = queueData.items.length;
    const summaryText = count ? `${count} ${count === 1 ? 'track' : 'tracks'} in queue` : 'Queue is empty.';
    if (summary && summary.textContent !== summaryText) summary.textContent = summaryText;
    if (sheetSummary && sheetSummary.textContent !== summaryText) sheetSummary.textContent = summaryText;

    const items = queueData.items;
    const currentIndex = queueData.current_index;
    // Only the visible list(s) are built. Hidden lists rebuild when they open.
    if (list && queueDrawerOpen && !queueListMatches(items, currentIndex, renderedQueue.drawer)) {
      renderQueueList(list, items, currentIndex);
      renderedQueue.drawer = { items, index: currentIndex };
    }
    if (sheetList && sheetQueueOpen && !queueListMatches(items, currentIndex, renderedQueue.sheet)) {
      renderQueueList(sheetList, items, currentIndex);
      renderedQueue.sheet = { items, index: currentIndex };
    }
  }

  async function clearQueue() {
    try {
      queueData = normalizeQueueState(await invoke('queue_clear'));
      renderQueue();
      scheduleAutomotiveSync();
    } catch (error) {
      notifyError('queue-status', `Could not clear queue: ${String(error)}`);
      setStatus('sheet-queue-status', `Could not clear queue: ${String(error)}`);
    }
  }

  async function playTrackList(tracks, startIndex = 0) {
    if (!Array.isArray(tracks) || !tracks.length) return;
    const qTracks = tracks.map(toQueueTrack);
    try {
      const state = await invoke('queue_set', { tracks: qTracks, startIndex });
      queueData = normalizeQueueState(state);
      renderQueue();
      scheduleAutomotiveSync();
    } catch (_) { /* Allow playback even if queue sync fails. */ }
    const target = qTracks[startIndex] || qTracks[0];
    if (target) await playTrack(target);
  }

  async function addToQueue(track, playNext) {
    try {
      const state = await invoke('queue_add', { track: toQueueTrack(track), playNext: Boolean(playNext) });
      queueData = normalizeQueueState(state);
      renderQueue();
      scheduleAutomotiveSync();
      setStatus('music-status', playNext ? `Playing "${track.title}" next.` : `Added "${track.title}" to queue.`);
    } catch (error) {
      notifyError('music-status', `Could not update queue: ${String(error)}`);
    }
  }

  async function toggleShuffle() {
    try {
      const state = await invoke('queue_set_modes', { shuffle: !queueData.shuffle, repeat: queueData.repeat });
      queueData = normalizeQueueState(state);
      renderQueue();
    } catch (error) {
      notifyError('queue-status', `Could not toggle shuffle: ${String(error)}`);
    }
  }

  async function cycleRepeat() {
    const order = ['off', 'all', 'one'];
    const next = order[(order.indexOf(queueData.repeat) + 1) % order.length];
    try {
      const state = await invoke('queue_set_modes', { shuffle: queueData.shuffle, repeat: next });
      queueData = normalizeQueueState(state);
      renderQueue();
    } catch (error) {
      notifyError('queue-status', `Could not update repeat mode: ${String(error)}`);
    }
  }

  async function stepQueue(direction) {
    try {
      const cmd = direction === 'prev' ? 'play_previous' : 'play_next';
      const nextTrack = await invoke(cmd);
      // Start playback immediately without waiting for the full queue list round-trip.
      const queuePromise = loadQueue();
      if (nextTrack && nextTrack.id) {
        await playTrack(nextTrack);
      }
      await queuePromise;
    } catch (error) {
      notifyError('music-status', `Could not switch track: ${String(error)}`);
    }
  }

  // ==========================================================================
  // Downloads & libmpv Runtime Status
  // ==========================================================================

  async function checkMpvRuntime() {
    const notice = $('mpv-runtime-notice');
    const detail = $('mpv-runtime-detail');
    if (!notice || !detail) return;
    try {
      const rt = await invoke('mpv_runtime_status');
      if (rt && rt.available === false) {
        notice.hidden = false;
        const paths = Array.isArray(rt.searched_paths) && rt.searched_paths.length
          ? ` Checked: ${rt.searched_paths.slice(0, 4).join(', ')}.`
          : '';
        detail.textContent = (rt.message || 'Install libmpv to enable native audio playback.') + paths;
      } else {
        notice.hidden = true;
      }
    } catch (_) {
      notice.hidden = true;
    }
  }

  async function loadDownloads() {
    await checkMpvRuntime();
    try {
      const overview = await invoke('downloads_status');
      renderDownloads(overview);
      setStatus('downloads-status-msg', '');
    } catch (error) {
      notifyError('downloads-status-msg', `Downloads unavailable: ${String(error)}`);
    }
  }

  function renderDownloads(overview) {
    if (!overview) return;
    lastDownloadsOverview = overview;
    scheduleAutomotiveSync();
    const usedBytes = Number(overview.used_bytes) || 0;
    const quotaBytes = Number(overview.quota_bytes) || (512 * 1024 * 1024);
    const usedMb = Math.round((usedBytes / (1024 * 1024)) * 10) / 10;
    const quotaMb = Math.max(1, Math.round(quotaBytes / (1024 * 1024)));

    setStatus('downloads-quota-text', `${usedMb} MB of ${quotaMb} MB used`);
    const prog = $('downloads-progress');
    if (prog) {
      prog.max = quotaMb;
      prog.value = Math.min(usedMb, quotaMb);
    }
    const quotaInput = $('downloads-quota-input');
    if (quotaInput) quotaInput.value = String(quotaMb);
    const quotaRange = $('downloads-quota-range');
    if (quotaRange) {
      quotaRange.value = String(Math.max(64, Math.min(8192, quotaMb)));
      syncRangeFill(quotaRange);
    }

    const list = $('downloads-list');
    if (!list) return;
    const items = Array.isArray(overview.items) ? overview.items : [];
    const frag = document.createDocumentFragment();
    if (!items.length) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.className = 'muted';
      span.textContent = 'No offline tracks saved yet. Use "Save" on any song to download it.';
      li.append(span);
      frag.append(li);
    } else {
      for (const entry of items) {
        const track = entry.track || entry;
        frag.append(createTrackRow(track, {
          offline: true,
          extraMeta: formatBytes(entry.bytes),
          actions: [
            {
              label: 'Save file',
              className: 'outlined download-direct-btn',
              title: 'Export audio file to Downloads\\Kokis Player',
              ariaLabel: `Save audio file: ${track.title}`,
              onClick: () => triggerDirectDownload(track.id, track.title),
            },
            {
              label: 'Remove',
              className: 'danger',
              ariaLabel: `Remove downloaded track ${track.title}`,
              onClick: async () => {
                try {
                  const updated = await invoke('download_remove', { id: track.id });
                  renderDownloads(updated);
                } catch (error) {
                  notifyError('downloads-status-msg', `Could not remove download: ${String(error)}`);
                }
              },
            },
          ],
        }));
      }
    }
    for (const [id, job] of downloadJobs) {
      if (items.some((entry) => ((entry && entry.track) || entry || {}).id === id)) continue;
      const li = document.createElement('li');
      li.className = 'download-active';
      const titleEl = document.createElement('strong');
      titleEl.textContent = job.title || id;
      const progressEl = document.createElement('span');
      progressEl.className = 'muted';
      const pct = typeof job.percent === 'number' ? `${job.percent}%` : formatBytes(job.downloaded || 0);
      progressEl.textContent = `Downloading… ${pct}`;
      li.append(titleEl, progressEl);
      frag.append(li);
    }
    list.replaceChildren(frag);
    syncDownloadButtons();
  }

  function syncDownloadButtons() {
    if (typeof document.querySelectorAll !== 'function') return;
    for (const btn of Array.from(document.querySelectorAll('[data-download-id]'))) {
      const id = btn.dataset ? btn.dataset.downloadId : btn.getAttribute?.('data-download-id');
      const busy = Boolean(id && downloadJobs.has(id));
      btn.disabled = busy;
      btn.setAttribute?.('aria-busy', String(busy));
    }
  }

  function syncHeartButtons(trackId) {
    const isLiked = Boolean(trackId && likedTrackIds.has(trackId));
    for (const id of ['download-current', 'sheet-save-btn']) {
      const btn = $(id);
      if (!btn) continue;
      btn.setAttribute?.('aria-pressed', String(isLiked));
      const label = isLiked ? 'Remove from Liked Songs' : 'Add to Liked Songs';
      btn.setAttribute?.('aria-label', label);
      btn.setAttribute?.('title', label);
    }
  }

  async function toggleTrackLike(track) {
    const trackId = track && track.id;
    if (!trackId) return;
    const title = track.title || trackId;
    const wasLiked = likedTrackIds.has(trackId);
    const nextLiked = !wasLiked;

    if (nextLiked) likedTrackIds.add(trackId);
    else likedTrackIds.delete(trackId);
    persistLikedTrackIds();
    syncHeartButtons(trackId);

    if (!connected) {
      showSnackbar(nextLiked ? `Added "${title}" to Liked Songs (local).` : `Removed "${title}" from Liked Songs.`);
      return;
    }
    try {
      await invoke('set_track_liked', { videoId: trackId, liked: nextLiked });
      loadedLibKey = null;
      showSnackbar(nextLiked ? `Added "${title}" to Liked Songs.` : `Removed "${title}" from Liked Songs.`);
    } catch (error) {
      if (wasLiked) likedTrackIds.add(trackId);
      else likedTrackIds.delete(trackId);
      persistLikedTrackIds();
      syncHeartButtons(trackId);
      notifyError('music-status', `Could not update liked status: ${String(error)}`);
    }
  }

  async function triggerDownload(trackId, title) {
    if (!trackId) return;
    if (downloadJobs.has(trackId)) {
      showSnackbar('This download is already running.');
      return;
    }
    downloadJobs.set(trackId, { title: title || trackId, percent: 0, downloaded: 0, total: null });
    syncDownloadButtons();
    setStatus('music-status', `Downloading "${title || trackId}"…`);
    try {
      await invoke('download_track', { id: trackId });
      savedTrackIds.add(trackId);
      const current = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
      if (current && current.id === trackId) syncHeartButtons(trackId);
      setStatus('music-status', `Saved "${title || trackId}" for offline playback.`);
      showSnackbar(`Saved "${title || trackId}" for offline playback.`);
      if (activeView === 'downloads') await loadDownloads();
    } catch (error) {
      notifyError('music-status', `Download failed: ${String(error)}`);
    } finally {
      downloadJobs.delete(trackId);
      syncDownloadButtons();
      if (activeView === 'downloads' && lastDownloadsOverview) renderDownloads(lastDownloadsOverview);
    }
  }

  async function triggerDirectDownload(trackId, title) {
    if (!trackId) return;
    const label = title || trackId;
    setStatus('downloads-status-msg', `Saving "${label}" to Downloads\\Kokis Player…`);
    setStatus('music-status', `Saving "${label}" to Downloads\\Kokis Player…`);
    try {
      const res = await invoke('download_track_direct', { id: trackId });
      const fileName = (res && res.file_name) || label;
      const msg = `Saved to Downloads\\Kokis Player\\${fileName}`;
      setStatus('downloads-status-msg', msg);
      setStatus('music-status', msg);
      showSnackbar(msg);
    } catch (error) {
      const msg = `Direct download failed: ${String(error)}`;
      notifyError('downloads-status-msg', msg);
      setStatus('music-status', msg);
    }
  }

  // ==========================================================================
  // History & Listening Stats
  // ==========================================================================

  async function loadHistory() {
    const windowEl = $('history-window');
    if (windowEl) windowEl.dataset.state = 'loading';
    try {
      const stats = await invoke('history_get');
      renderHistory(stats || {});
      if (!$('history-window') || !$('history-window').open) setStatus('history-status', '');
    } catch (error) {
      notifyError('history-status', `History unavailable: ${String(error)}`);
    }
  }

  function createStatsRow(track, extraMeta, actions) {
    return createTrackRow(track, { extraMeta, actions: actions || [], lazyUpgradeArtwork: false });
  }

  function renderHistory(stats) {
    const windowEl = $('history-window');
    if (windowEl) windowEl.dataset.state = 'ready';
    syncTrackPlayCounts(stats);
    const topTracks = Array.isArray(stats.top_tracks) ? stats.top_tracks : [];
    const topArtists = Array.isArray(stats.top_artists) ? stats.top_artists : [];
    const recent = Array.isArray(stats.recent) ? stats.recent : [];

    setStatus('stat-total-plays', String(stats.total_plays || 0));
    setStatus('stat-total-time', formatDuration(stats.total_seconds || 0));
    setStatus('stat-top-tracks-count', String(topTracks.length));
    setStatus('stat-top-artists-count', String(topArtists.length));

    const topTracksEl = $('history-top-tracks');
    if (topTracksEl) {
      const frag = document.createDocumentFragment();
      for (const item of topTracks.slice(0, 10)) {
        const track = item.track || item;
        const plays = item.play_count ?? item.plays ?? item.count ?? 1;
        frag.append(createStatsRow(track, `${plays} plays`));
      }
      topTracksEl.replaceChildren(frag);
    }

    const topArtistsEl = $('history-top-artists');
    if (topArtistsEl) {
      const frag = document.createDocumentFragment();
      for (const item of topArtists.slice(0, 10)) {
        const li = document.createElement('li');
        const box = document.createElement('div');
        box.className = 'track-main-btn';
        const strong = document.createElement('strong');
        strong.textContent = item.artist || item.name || 'Unknown artist';
        const sub = document.createElement('span');
        sub.textContent = `${item.play_count ?? item.plays ?? item.count ?? 1} plays`;
        box.append(strong, sub);
        li.append(box);
        frag.append(li);
      }
      topArtistsEl.replaceChildren(frag);
    }

    const recentEl = $('history-recent');
    if (recentEl) {
      const frag = document.createDocumentFragment();
      if (!recent.length) {
        const li = document.createElement('li');
        const span = document.createElement('span');
        span.className = 'muted';
        span.textContent = 'No listening history recorded yet.';
        li.append(span);
        frag.append(li);
      } else {
        for (const entry of recent.slice(0, 50)) {
          const track = entry.track || entry;
          let playedAt = '';
          if (typeof entry.played_at === 'number' && Number.isFinite(entry.played_at)) {
            playedAt = new Date(entry.played_at * 1000).toISOString().slice(0, 16).replace('T', ' ');
          } else if (entry.played_at) {
            playedAt = String(entry.played_at).slice(0, 16).replace('T', ' ');
          }
          frag.append(createTrackRow(track, {
            extraMeta: playedAt,
            actions: standardTrackActions(track),
          }));
        }
      }
      recentEl.replaceChildren(frag);
    }
  }

  // ==========================================================================
  // Settings, Audio FX (10-Band EQ / Tempo / Pitch), Sleep Timer & Backup
  // ==========================================================================

  function quantizeShiftValue(raw, min, max, step = 10) {
    const lo = Number.isFinite(min) ? min : 0;
    const hi = Number.isFinite(max) && max > lo ? max : 100;
    const v = Number.isFinite(raw) ? raw : lo;
    let q = Math.round(v / step) * step;
    const loQ = Math.ceil(lo / step) * step;
    const hiQ = Math.floor(hi / step) * step;
    if (loQ <= hiQ) q = Math.max(loQ, Math.min(hiQ, q));
    else q = Math.max(lo, Math.min(hi, q));
    return Math.round(q * 1000) / 1000;
  }

  function initShiftSliderSnapping() {
    if (typeof document.querySelectorAll !== 'function') return;
    let shiftHeld = false;
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', (event) => {
        if (event && event.key === 'Shift') shiftHeld = true;
      });
      window.addEventListener('keyup', (event) => {
        if (event && event.key === 'Shift') shiftHeld = false;
      });
      window.addEventListener('blur', () => { shiftHeld = false; });
    }
    const snapSlider = (el) => {
      const min = Number(el.min);
      const max = Number(el.max);
      const raw = Number(el.value);
      const q = quantizeShiftValue(Number.isFinite(raw) ? raw : min, min, max, 10);
      if (Number(el.value) !== q) el.value = String(q);
    };
    let sliders = [];
    try {
      sliders = Array.from(document.querySelectorAll('input[type="range"]'));
    } catch (_) {
      sliders = [];
    }
    for (const el of sliders) {
      if (!el || el.classList?.contains?.('md3-scrubber-input')) continue;
      const min = Number(el.min);
      const max = Number(el.max);
      const lo = Number.isFinite(min) ? min : 0;
      const hi = Number.isFinite(max) ? max : 100;
      if (hi - lo < 20) continue; // Keep narrow sliders (tempo/pitch) at their native step.
      let pointerShift = false;
      el.addEventListener?.('pointerdown', (event) => {
        pointerShift = Boolean(event && event.shiftKey);
        if (pointerShift) snapSlider(el);
      });
      el.addEventListener?.('pointermove', (event) => {
        if (event && event.buttons === 0) return;
        pointerShift = Boolean(event && event.shiftKey);
        if (pointerShift) snapSlider(el);
      });
      el.addEventListener?.('pointerup', () => { pointerShift = false; });
      el.addEventListener?.('pointercancel', () => { pointerShift = false; });
      el.addEventListener?.('input', (event) => {
        if (shiftHeld || pointerShift || (event && event.shiftKey)) snapSlider(el);
      }, true);
    }
  }

  function syncRangeFill(el) {
    if (!el) return;
    const rawMin = Number(el.min);
    const rawMax = Number(el.max);
    const min = Number.isFinite(rawMin) ? rawMin : 0;
    const max = Number.isFinite(rawMax) && rawMax > min ? rawMax : 100;
    const rawVal = Number(el.value);
    const val = Number.isFinite(rawVal) ? rawVal : min;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    el.style?.setProperty?.('--slider-pct', pctStr);
    el.style?.setProperty?.('--vol-pct', pctStr);
  }

  function syncSettingsControls() {
    applyThemeTokens();
    const hasHue = settingsState.accent_hue !== null && settingsState.accent_hue !== undefined;
    const hueVal = hasHue ? ((Math.round(Number(settingsState.accent_hue)) % 360) + 360) % 360 : 265;
    const hueToggle = $('accent-hue-toggle');
    if (hueToggle) hueToggle.checked = hasHue;
    const dynToggle = $('dynamic-colors-toggle');
    if (dynToggle) dynToggle.checked = Boolean(settingsState.dynamic_colors);
    const animToggle = $('setting-animated-covers');
    if (animToggle) animToggle.checked = settingsState.animated_covers !== false;
    const hueRange = $('accent-hue-range');
    if (hueRange) {
      hueRange.disabled = false;
      hueRange.value = String(hueVal);
      syncRangeFill(hueRange);
    }
    setStatus('accent-hue-out', `${hueVal}°`);
    const blurPx = Math.max(0, Math.min(80, Math.round(Number(settingsState.blur_custom_px ?? 14))));
    const blurSlider = $('setting-blur-custom');
    if (blurSlider) {
      blurSlider.value = String(blurPx);
      syncRangeFill(blurSlider);
    }
    setStatus('blur-custom-out', `${blurPx} px`);
    const brightnessVal = Math.max(20, Math.min(150, Math.round(Number(settingsState.background_brightness ?? 100))));
    const brightnessSlider = $('setting-bg-brightness');
    if (brightnessSlider) {
      brightnessSlider.value = String(brightnessVal);
      syncRangeFill(brightnessSlider);
    }
    setStatus('bg-brightness-out', `${brightnessVal}%`);
    const startupEl = $('setting-startup-view');
    if (startupEl) {
      startupEl.value = VALID_STARTUP_VIEWS.has(settingsState.startup_view) ? settingsState.startup_view : 'home';
      syncThemedDropdown(startupEl);
    }
    const lyricsBlurEl = $('setting-lyrics-blur');
    if (lyricsBlurEl) lyricsBlurEl.checked = settingsState.lyrics_blur_inactive !== false;
    const lyricsBackdropEl = $('setting-lyrics-backdrop');
    if (lyricsBackdropEl) lyricsBackdropEl.checked = settingsState.lyrics_show_backdrop !== false;
    const glowEl = $('setting-lyrics-glow');
    if (glowEl) {
      const glowVal = Math.max(0, Math.min(200, Math.round(Number(settingsState.lyrics_glow ?? 1) * 100)));
      glowEl.value = String(glowVal);
      syncRangeFill(glowEl);
      setStatus('lyrics-glow-out', `${glowVal}%`);
    }
    const defVol = Math.max(0, Math.min(100, Math.round(Number(settingsState.default_volume ?? 70))));
    const defVolEl = $('setting-default-volume');
    if (defVolEl) {
      defVolEl.value = String(defVol);
      syncRangeFill(defVolEl);
    }
    setStatus('default-volume-out', `${defVol}%`);
    const autoplayEl = $('setting-autoplay-related');
    if (autoplayEl) autoplayEl.checked = settingsState.autoplay_related !== false;

    const fx = settingsState.audio_fx || {};
    const qualityEl = $('audio-quality');
    if (qualityEl) {
      qualityEl.value = fx.quality || 'high';
      syncThemedDropdown(qualityEl);
    }
    const normEl = $('fx-normalize');
    if (normEl) normEl.checked = Boolean(fx.normalize);
    const skipEl = $('fx-skip-silence');
    if (skipEl) skipEl.checked = Boolean(fx.skip_silence);
    const gapEl = $('fx-gapless');
    if (gapEl) gapEl.checked = fx.gapless !== false;
    const resEl = $('setting-resume-queue');
    if (resEl) resEl.checked = settingsState.resume_queue !== false;
    const eqEnEl = $('fx-eq-enabled');
    if (eqEnEl) eqEnEl.checked = Boolean(fx.eq_enabled);
    const presetEl = $('fx-eq-preset');
    if (presetEl) {
      presetEl.value = fx.eq_preset || 'flat';
      syncThemedDropdown(presetEl);
    }

    const bands = Array.isArray(fx.eq_bands) && fx.eq_bands.length === 10
      ? fx.eq_bands
      : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 10; i++) {
      const slider = $(`eq-band-${i}`);
      const out = $(`eq-out-${i}`);
      const db = Math.max(-12, Math.min(12, Number(bands[i]) || 0));
      if (slider) {
        slider.value = String(db);
        syncRangeFill(slider);
      }
      if (out) out.textContent = `${db > 0 ? '+' : ''}${db} dB`;
    }

    const tempo = Math.max(0.5, Math.min(2.0, Number(fx.tempo) || 1.0));
    const pitch = Math.max(0.5, Math.min(2.0, Number(fx.pitch) || 1.0));
    const tempoEl = $('fx-tempo');
    const pitchEl = $('fx-pitch');
    if (tempoEl) {
      tempoEl.value = String(tempo);
      syncRangeFill(tempoEl);
    }
    if (pitchEl) {
      pitchEl.value = String(pitch);
      syncRangeFill(pitchEl);
    }
    setStatus('fx-tempo-out', `${tempo.toFixed(2)}×`);
    setStatus('fx-pitch-out', `${pitch.toFixed(2)}×`);
  }

  function readFxFromControls() {
    const bands = [];
    for (let i = 0; i < 10; i++) {
      const slider = $(`eq-band-${i}`);
      bands.push(Math.max(-12, Math.min(12, Number(slider ? slider.value : 0) || 0)));
    }
    return {
      eq_enabled: Boolean($('fx-eq-enabled')?.checked),
      eq_preset: $('fx-eq-preset')?.value || 'flat',
      eq_bands: bands,
      tempo: Math.max(0.5, Math.min(2.0, Number($('fx-tempo')?.value) || 1.0)),
      pitch: Math.max(0.5, Math.min(2.0, Number($('fx-pitch')?.value) || 1.0)),
      normalize: Boolean($('fx-normalize')?.checked),
      skip_silence: Boolean($('fx-skip-silence')?.checked),
      gapless: Boolean($('fx-gapless')?.checked),
      quality: $('audio-quality')?.value || 'high',
    };
  }

  async function loadSettingsAndFx(isBoot = false) {
    try {
      const loaded = await invoke('settings_get');
      if (loaded && typeof loaded === 'object') {
        const preservedTheme = getCurrentPlatform() === 'ios' && !isThemeExplicitlySet()
          ? resolveIosSystemTheme()
          : null;
        settingsState = { ...settingsState, ...loaded };
        if (preservedTheme && VALID_THEMES.has(preservedTheme)) {
          settingsState.theme = preservedTheme;
        }
      }
    } catch (_) { /* Keep current defaults if settings store is not ready. */ }
    try {
      const fx = await invoke('get_audio_fx');
      if (fx && typeof fx === 'object') {
        settingsState.audio_fx = { ...settingsState.audio_fx, ...fx };
      }
    } catch (_) { /* Fallback to settingsState.audio_fx. */ }
    syncSettingsControls();
    if (settingsState.dynamic_colors) {
      const activeTrack = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
      if (activeTrack) updateDynamicColorsForTrack(activeTrack);
    }
    if (isBoot && !startupApplied) {
      startupApplied = true;
      const playerState = window.__KYUUTUBE_PLAYER__?.getState?.();
      const defVol = Math.max(0, Math.min(100, Math.round(Number(settingsState.default_volume ?? 70))));
      if (!playerState || !playerState.active) {
        const volEl = $('track-volume');
        if (volEl) { volEl.value = String(defVol); syncRangeFill(volEl); }
        const sheetVol = $('sheet-volume');
        if (sheetVol) { sheetVol.value = String(defVol); syncRangeFill(sheetVol); }
      }
      const startView = settingsState.startup_view;
      if (!userNavigated && VALID_STARTUP_VIEWS.has(startView) && startView !== 'home') {
        navigateTo(startView);
      }
    }
    await pollSleepTimer();
  }

  async function saveSettings() {
    settingsState.resume_queue = Boolean($('setting-resume-queue')?.checked);
    const startupEl = $('setting-startup-view');
    if (startupEl && VALID_STARTUP_VIEWS.has(startupEl.value)) {
      settingsState.startup_view = startupEl.value;
    }
    const lyricsBlurEl = $('setting-lyrics-blur');
    if (lyricsBlurEl) settingsState.lyrics_blur_inactive = Boolean(lyricsBlurEl.checked);
    const lyricsBackdropEl = $('setting-lyrics-backdrop');
    if (lyricsBackdropEl) settingsState.lyrics_show_backdrop = Boolean(lyricsBackdropEl.checked);
    const glowEl = $('setting-lyrics-glow');
    if (glowEl) settingsState.lyrics_glow = Math.max(0, Math.min(2, Number(glowEl.value) / 100 || 1));
    const defVolEl = $('setting-default-volume');
    if (defVolEl) {
      settingsState.default_volume = Math.max(0, Math.min(100, Math.round(Number(defVolEl.value) || 0)));
    }
    const autoplayEl = $('setting-autoplay-related');
    if (autoplayEl) settingsState.autoplay_related = Boolean(autoplayEl.checked);
    const quickAccessEl = $('setting-quick-access');
    if (quickAccessEl) settingsState.quick_access_enabled = Boolean(quickAccessEl.checked);
    const dynColorsEl = $('dynamic-colors-toggle');
    if (dynColorsEl) {
      settingsState.dynamic_colors = Boolean(dynColorsEl.checked);
      if (!settingsState.dynamic_colors) dynamicAccentState = null;
    }
    const animCoversEl = $('setting-animated-covers');
    if (animCoversEl) settingsState.animated_covers = Boolean(animCoversEl.checked);
    settingsState.pinned_quick_access = getPinnedQuickAccess();
    settingsState.audio_fx = readFxFromControls();
    applyThemeTokens();
    try {
      const saved = await invoke('settings_update', { settings: settingsState });
      if (saved && typeof saved === 'object') settingsState = { ...settingsState, ...saved };
      setStatus('settings-status', 'Settings saved.');
    } catch (error) {
      notifyError('settings-status', `Could not save settings: ${String(error)}`);
    }
  }

  async function applyAudioFx() {
    const fx = readFxFromControls();
    settingsState.audio_fx = fx;
    try {
      await invoke('set_audio_fx', { fx });
      await invoke('settings_update', { settings: settingsState }).catch(() => {});
      setStatus('settings-status', 'Audio FX applied.');
    } catch (error) {
      notifyError('settings-status', `Could not apply audio FX: ${String(error)}`);
    }
  }

  function renderSleepTimer(status) {
    sleepState = {
      active: Boolean(status && status.active),
      remaining_seconds: Number(status && status.remaining_seconds) || 0,
    };
    const readout = $('sleep-timer-readout');
    const badge = $('player-sleep-badge');
    if (sleepState.active && sleepState.remaining_seconds > 0) {
      const formatted = formatCountdown(sleepState.remaining_seconds);
      if (readout) readout.textContent = `Sleep timer active — pausing in ${formatted}`;
      if (badge) {
        badge.textContent = `Sleep ${formatted}`;
        badge.hidden = false;
      }
    } else {
      if (readout) readout.textContent = 'Sleep timer is off.';
      if (badge) badge.hidden = true;
    }
  }

  async function pollSleepTimer() {
    if (document.hidden) return;
    try {
      const st = await invoke('sleep_timer_status');
      renderSleepTimer(st);
      manageSleepPolling();
    } catch (_) { /* Ignore if sleep timer command unavailable. */ }
  }

  function manageSleepPolling() {
    if (sleepPollTimer !== null) {
      clearInterval(sleepPollTimer);
      sleepPollTimer = null;
    }
    if (sleepState.active && sleepState.remaining_seconds > 0 && !document.hidden) {
      sleepPollTimer = setInterval(pollSleepTimer, 5000);
    }
  }

  async function setSleepTimer(minutes) {
    try {
      const st = await invoke('sleep_timer_set', { minutes });
      renderSleepTimer(st);
      manageSleepPolling();
      updatePressedGroup('sleep-timer-group', 'sleepMin', String(minutes));
      setStatus('settings-status', minutes > 0 ? `Sleep timer set for ${minutes} minutes.` : 'Sleep timer turned off.');
    } catch (error) {
      notifyError('settings-status', `Sleep timer error: ${String(error)}`);
    }
  }

  // ==========================================================================
  // Expandable Full-Screen Lyrics Sheet
  // ==========================================================================

  function parseDurationSeconds(track, snapshot) {
    const snapDur = Number(snapshot && snapshot.duration_seconds);
    if (Number.isFinite(snapDur) && snapDur > 0) return Math.round(snapDur);
    if (track && typeof track.duration_seconds === 'number' && track.duration_seconds > 0) {
      return Math.round(track.duration_seconds);
    }
    if (track && typeof track.duration_text === 'string' && track.duration_text.includes(':')) {
      const parts = track.duration_text.trim().split(':').map((n) => Number(n));
      if (parts.every((n) => Number.isFinite(n) && n >= 0)) {
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      }
    }
    return null;
  }

  function syncSheetScrubber(pos, dur, isPlaying) {
    const scrubber = $('sheet-scrubber');
    if (!scrubber) return;
    const pctStr = `${(dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0).toFixed(2)}%`;
    if (pctStr !== lastSheetScrubberPct) {
      lastSheetScrubberPct = pctStr;
      scrubber.style?.setProperty?.('--scrubber-pct', pctStr);
    }
    const playingFlag = Boolean(isPlaying && !document.hidden);
    if (playingFlag !== lastSheetScrubberPlaying) {
      lastSheetScrubberPlaying = playingFlag;
      if (scrubber.dataset) scrubber.dataset.playing = String(playingFlag);
      scrubber.setAttribute?.('data-playing', String(playingFlag));
    }
  }

  function setSheetLyricsFocus(force) {
    const dialog = $('now-playing-sheet');
    sheetLyricsFocus = typeof force === 'boolean' ? force : !sheetLyricsFocus;
    if (dialog) {
      setElementClass(dialog, 'lyrics-focus', sheetLyricsFocus);
      if (!sheetLyricsFocus) setElementClass(dialog, 'focus-bar-visible', false);
    }
    const artBtn = $('sheet-art-focus');
    if (artBtn) artBtn.setAttribute?.('aria-pressed', String(sheetLyricsFocus));
    if (sheetLyricsFocus) {
      const title = $('sheet-focus-title');
      if (title) title.focus?.();
    }
    syncCoverMotion();
    syncCanGoBack();
    return sheetLyricsFocus;
  }

  function setSheetCoverFullscreen(active) {
    const dialog = $('now-playing-sheet');
    const next = typeof active === 'boolean' ? active : !sheetCoverFullscreen;
    sheetCoverFullscreen = next;
    if (next && sheetLyricsFocus) {
      setSheetLyricsFocus(false);
    }
    if (dialog) setElementClass(dialog, 'cover-fullscreen', sheetCoverFullscreen);
    const lyricsBtn = $('sheet-tab-lyrics');
    if (lyricsBtn) {
      lyricsBtn.setAttribute?.('aria-pressed', String(!sheetCoverFullscreen));
      const label = sheetCoverFullscreen ? 'Show lyrics' : 'Hide lyrics';
      lyricsBtn.setAttribute?.('aria-label', label);
      lyricsBtn.setAttribute?.('title', label);
    }
    syncCoverMotion();
    syncCanGoBack();
    return sheetCoverFullscreen;
  }

  function syncSheetPlayback(detail) {
    const player = window.__KYUUTUBE_PLAYER__;
    const state = detail || (player ? player.getState() : null);
    if (!state) return;
    const sheetDialog = $('now-playing-sheet');
    const sheetOpen = Boolean(sheetDialog && sheetDialog.open);
    const track = state.track || state.currentTrack;
    if (track) {
      const trackId = track.id || '';
      const resolvedUrl = artworkCache.get(trackId) || track.thumbnail_url || '';
      if (!sheetOpen) {
        if (trackId !== lastSheetSyncedTrackId) {
          lastSheetSyncedTrackId = trackId;
          const metaKey = `${trackId}|${track.title || ''}|${track.artist || ''}`;
          if (metaKey !== lastSheetMetaKey) {
            lastSheetMetaKey = metaKey;
            setStatus('sheet-title', track.title || 'Now playing');
            setStatus('sheet-artist', track.artist || '');
            setStatus('sheet-focus-title', track.title || 'Now playing');
            setStatus('sheet-focus-artist', track.artist || '');
          }
          syncHeartButtons(trackId);
          syncSheetArtworkLayers(resolvedUrl);
        }
        const closedSnap = state.lastSnapshot || state;
        syncSheetScrubber(Number(closedSnap.position_seconds) || 0, Number(closedSnap.duration_seconds) || 0, false);
        return;
      }
      lastSheetSyncedTrackId = trackId;
      const metaKey = `${trackId}|${track.title || ''}|${track.artist || ''}`;
      if (metaKey !== lastSheetMetaKey) {
        lastSheetMetaKey = metaKey;
        setStatus('sheet-title', track.title || 'Now playing');
        setStatus('sheet-artist', track.artist || '');
        setStatus('sheet-focus-title', track.title || 'Now playing');
        setStatus('sheet-focus-artist', track.artist || '');
        syncHeartButtons(trackId);
      }
      syncSheetArtworkLayers(resolvedUrl);
    } else if (!sheetOpen) {
      return;
    }
    const isPaused = Boolean(state.paused);
    const isPlaying = Boolean(state.active && !isPaused);
    const playKey = `${isPlaying ? 1 : 0}|${isPaused ? 1 : 0}`;
    if (playKey !== lastSheetPlayKey) {
      lastSheetPlayKey = playKey;
      const sheetPlay = $('sheet-play-pause');
      const sheetPlayIcon = $('sheet-play-icon');
      const sheetPauseIcon = $('sheet-pause-icon');
      setSvgHidden(sheetPlayIcon, !isPaused);
      setSvgHidden(sheetPauseIcon, isPaused);
      const focusPlay = $('sheet-focus-play');
      setSvgHidden($('sheet-focus-play-icon'), !isPaused);
      setSvgHidden($('sheet-focus-pause-icon'), isPaused);
      const label = isPaused ? 'Play' : 'Pause';
      if (focusPlay) {
        focusPlay.setAttribute?.('aria-label', label);
        focusPlay.setAttribute?.('title', label);
        focusPlay.setAttribute?.('data-playing', String(isPlaying));
      }
      if (sheetPlay) {
        sheetPlay.setAttribute?.('aria-label', label);
        sheetPlay.setAttribute?.('title', label);
        sheetPlay.setAttribute?.('aria-pressed', String(isPlaying));
        sheetPlay.setAttribute?.('data-playing', String(isPlaying));
        if (sheetPlay.dataset) sheetPlay.dataset.playing = String(isPlaying);
      }
    }
    const snap = state.lastSnapshot || state;
    const pos = Number(snap.position_seconds) || 0;
    const dur = Number(snap.duration_seconds) || 0;
    const sheetSeek = $('sheet-seek');
    if (sheetSeek) {
      sheetSeek.max = dur || 1;
      sheetSeek.value = pos;
    }
    syncSheetScrubber(pos, dur, Boolean(sheetOpen && isPlaying));
    const timeText = formatCountdown(pos);
    if (timeText !== lastSheetTimeText) {
      lastSheetTimeText = timeText;
      setStatus('sheet-time', timeText);
    }
    const durText = formatCountdown(dur);
    if (durText !== lastSheetDurText) {
      lastSheetDurText = durText;
      setStatus('sheet-duration', durText);
    }
    const isMuted = Boolean(state.muted);
    const muteKey = isMuted ? '1' : '0';
    if (muteKey !== lastSheetMuteKey) {
      lastSheetMuteKey = muteKey;
      const sheetMute = $('sheet-mute');
      const sheetMuteOn = $('sheet-mute-icon-on');
      const sheetMuteOff = $('sheet-mute-icon-off');
      setSvgHidden(sheetMuteOn, isMuted);
      setSvgHidden(sheetMuteOff, !isMuted);
      if (sheetMute) {
        const label = isMuted ? 'Unmute' : 'Mute';
        sheetMute.setAttribute?.('aria-pressed', String(isMuted));
        sheetMute.setAttribute?.('aria-label', label);
        sheetMute.setAttribute?.('title', label);
      }
    }
    const mainVol = $('track-volume');
    const sheetVol = $('sheet-volume');
    if (sheetVol && mainVol) {
      const volVal = String(mainVol.value ?? '');
      if (volVal !== lastSheetVolVal) {
        lastSheetVolVal = volVal;
        sheetVol.value = mainVol.value;
        syncRangeFill(sheetVol);
      }
    }
    const motionKey = `${track ? track.id || '' : ''}|${isPlaying ? 1 : 0}`;
    if (motionKey !== lastSheetMotionKey) {
      lastSheetMotionKey = motionKey;
      syncCoverMotion();
    }
  }

  function closeNowPlayingSheet() {
    if (sheetLyricsFocus) setSheetLyricsFocus(false);
    if (sheetCoverFullscreen) setSheetCoverFullscreen(false);
    const dialog = $('now-playing-sheet');
    if (!dialog) return;
    const wasOpen = Boolean(dialog.open);
    setElementClass(dialog, 'focus-bar-visible', false);
    setElementClass(dialog, 'sheet-dragging', false);
    dialog.style?.removeProperty?.('--sheet-drag-y');
    const menu = $('track-context-menu');
    if (menu && menu.parentNode === dialog) {
      closeTrackContextMenu();
      if (document.body && typeof document.body.append === 'function') {
        document.body.append(menu);
      }
    }
    if (sheetQueueOpen) toggleSheetQueue(false);
    window.__KYUUTUBE_PLAYER__?.setHighPrecisionPolling?.(false);
    const scrubber = $('sheet-scrubber');
    if (scrubber) {
      if (scrubber.dataset) scrubber.dataset.playing = 'false';
      scrubber.setAttribute?.('data-playing', 'false');
    }
    if (sheetCloseTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(sheetCloseTimer);
      sheetCloseTimer = null;
    }
    if (wasOpen) triggerHaptic('light');
    const canAnimateClose =
      typeof window.getComputedStyle === 'function' &&
      typeof window.requestAnimationFrame === 'function' &&
      typeof setTimeout === 'function' &&
      !isMotionReduced();
    const restoreFocus = () => {
      syncCoverMotion();
      syncCanGoBack();
      const opener = sheetOpener;
      sheetOpener = null;
      if (opener && opener !== dialog && typeof opener.focus === 'function') opener.focus();
    };
    if (canAnimateClose && dialog.open) {
      setElementClass(dialog, 'is-closing', true);
      syncCanGoBack();
      sheetCloseTimer = setTimeout(() => {
        sheetCloseTimer = null;
        setElementClass(dialog, 'is-closing', false);
        dialog.close?.();
        document.body?.classList?.remove?.('sheet-open');
        window.__KYUUTUBE_PLAYER__?.setHighPrecisionPolling?.(false);
        restoreFocus();
      }, 180);
    } else {
      setElementClass(dialog, 'is-closing', false);
      dialog.close?.();
      document.body?.classList?.remove?.('sheet-open');
      window.__KYUUTUBE_PLAYER__?.setHighPrecisionPolling?.(false);
      restoreFocus();
    }
  }

  function orchestrateTrackMediaLoad(track, snapshot) {
    if (!track || !track.id) return Promise.resolve();
    const trackId = track.id;
    if (motionTrackId !== trackId) {
      motionTrackId = trackId;
      motionArtUrl = '';
      syncCoverMotion();
    }
    // Priority 1 (Immediate): ensure low-quality cover art renders immediately & pre-fetch lyrics
    const immediateUrl = artworkCache.get(trackId) || track.thumbnail_url;
    if (immediateUrl) {
      syncAppBgArt(immediateUrl);
      syncSheetArtworkLayers(immediateUrl);
    }
    const lyricsPromise = Promise.resolve(loadSheetLyrics(track, snapshot)).catch(() => {});

    // Priority 2 (After Stage 1 settles or 600ms cap): fetch high-res artwork
    let capTimer = null;
    const stage1Done = typeof setTimeout === 'function'
      ? Promise.race([
          lyricsPromise,
          new Promise((resolve) => { capTimer = setTimeout(resolve, 600); }),
        ]).finally(() => {
          if (capTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(capTimer);
            capTimer = null;
          }
        })
      : lyricsPromise;

    const triggerAnimated = () => {
      if (trackId !== lastPlaybackTrackId) return;
      if (settingsState.animated_covers === false || isMotionReduced()) return;
      resolveAnimatedCover(track);
    };

    stage1Done.then(() => {
      if (trackId !== lastPlaybackTrackId) return;
      // Priority 3 (Only AFTER Priority 2 finishes or immediately if cached): animated cover
      const artPromise = fetchTrackArtwork(track);
      if (artPromise && typeof artPromise.finally === 'function') {
        artPromise.finally(triggerAnimated);
      } else {
        triggerAnimated();
      }
    });

    return lyricsPromise;
  }

  async function openNowPlayingSheet() {
    const player = window.__KYUUTUBE_PLAYER__;
    const state = player ? player.getState() : null;
    const track = state && state.currentTrack;
    if (!track || !track.id) return;

    const dialog = $('now-playing-sheet');
    if (sheetCloseTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(sheetCloseTimer);
      sheetCloseTimer = null;
    }
    if (dialog) setElementClass(dialog, 'is-closing', false);
    setSheetCoverFullscreen(false);
    if (dialog && !dialog.open) {
      const active = typeof document.activeElement === 'object' ? document.activeElement : null;
      if (active && active !== document.body && active !== dialog) sheetOpener = active;
      if (typeof dialog.show === 'function') dialog.show();
      else dialog.showModal?.();
      document.body?.classList?.add?.('sheet-open');
      $('sheet-close')?.focus?.();
      triggerHaptic('light');
      syncCanGoBack();
    }
    if (!lastPlaybackTrackId) lastPlaybackTrackId = track.id;
    syncSheetPlayback(state);
    await orchestrateTrackMediaLoad(track, state.lastSnapshot);
    if (syncedLyricsLines.length > 0 && dialog && dialog.open) {
      window.__KYUUTUBE_PLAYER__?.setHighPrecisionPolling?.(true);
      highlightSyncedLyric(state.lastSnapshot && state.lastSnapshot.position_seconds);
    }
  }

  async function loadSheetLyrics(track, snapshot) {
    if (!track || !track.id) return;
    const trackId = track.id;
    if (lyricsInFlightTrackId === trackId && lyricsInFlightPromise) {
      return lyricsInFlightPromise;
    }
    if (lyricsTrackId === trackId && lyricsLoadedTrackId === trackId) return;
    const reqGen = ++lyricsLoadGen;
    lyricsTrackId = trackId;
    lyricsLoadedTrackId = null;
    syncedLyricsLines = [];
    syncedLineEls = [];
    lastActiveLyricIdx = -1;
    clearLyricsPanes();
    setStatus('sheet-status', 'Loading lyrics…');
    const promise = (async () => {
      try {
        const payload = {
          videoId: trackId,
          title: track.title || null,
          artist: track.artist || null,
          durationSeconds: parseDurationSeconds(track, snapshot),
        };
        const res = await invoke('get_lyrics', payload);
        if (reqGen !== lyricsLoadGen) return;
        lyricsLoadedTrackId = trackId;
        renderLyrics(res || {});
        setStatus('sheet-status', '');
      } catch (error) {
        if (reqGen !== lyricsLoadGen) return;
        lyricsTrackId = null;
        lyricsLoadedTrackId = null;
        renderLyrics({});
        const sheetDialog = $('now-playing-sheet');
        if (sheetDialog && sheetDialog.open) {
          notifyError('sheet-status', `Lyrics unavailable: ${String(error)}`);
        } else {
          setStatus('sheet-status', '');
        }
      } finally {
        if (lyricsInFlightPromise === promise) {
          lyricsInFlightTrackId = null;
          lyricsInFlightPromise = null;
        }
      }
    })();
    lyricsInFlightTrackId = trackId;
    lyricsInFlightPromise = promise;
    return promise;
  }

  const NO_LYRICS_MESSAGE = 'No lyrics available for this track.';

  const JUNK_LYRIC_METADATA_KEYS = new Set(['ti', 'ar', 'al', 'by', 'offset', 're', 've', 'length', 'au', 'lyricist', 'source', 'tool', 'hash']);
  const JUNK_LYRIC_PLACEHOLDERS = new Set(['instrumental', '[instrumental]', '[music]', 'no lyrics', 'no lyrics available', 'lyrics not available', 'lyrics are not available for this track', 'no lyrics available for this track.', 'you might also like', 'embed', 'read more', 'share']);

  const BASE64_TOKEN_RE = /[A-Za-z0-9+/=_-]{65,}/;

  function onLyricLineClick() {
    if (this && typeof this._startSec === 'number') {
      window.__KYUUTUBE_PLAYER__?.seekTo?.(this._startSec);
    }
  }

  function onLyricLineKeydown(event) {
    if (event && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault?.();
      if (this && typeof this._startSec === 'number') {
        window.__KYUUTUBE_PLAYER__?.seekTo?.(this._startSec);
      }
    }
  }

  function isJunkLyricLine(line) {
    const t = String(line || '').trim();
    if (!t) return false;
    if (t.includes('\uFFFD')) return true;
    if (t.startsWith('[') && t.endsWith(']') && t.length > 2) {
      const idx = t.indexOf(':', 1);
      if (idx > 1 && JUNK_LYRIC_METADATA_KEYS.has(t.slice(1, idx).trim().toLowerCase())) return true;
    }
    if (t.startsWith('<') && t.endsWith('>')) return true;
    const lower = t.toLowerCase();
    if (lower.startsWith('source:') || lower.startsWith('lyrics powered by')) return true;
    if (lower.startsWith('http://') || lower.startsWith('https://')) return true;
    if (lower.includes('this lyrics is not for commercial use')) return true;
    if (JUNK_LYRIC_PLACEHOLDERS.has(lower)) return true;
    if (lower.includes('纯音乐') && (lower.includes('欣赏') || lower.includes('没有填词'))) return true;
    if (t.length > 64 && BASE64_TOKEN_RE.test(t)) return true;
    return false;
  }

  function sanitizeLyricsLine(raw) {
    if (typeof raw !== 'string') return '';
    const t = raw.trim();
    if (!t) return '';
    const len = t.length;
    const c0 = t.charCodeAt(0);
    if (
      len <= 64 &&
      c0 !== 91 &&
      c0 !== 123 &&
      c0 !== 60 &&
      c0 !== 42 &&
      !t.includes('\n') &&
      !t.includes('\r') &&
      !t.includes('\u0000') &&
      !t.includes('\uFFFD') &&
      !t.includes('<') &&
      !t.includes('://')
    ) {
      const lower = t.toLowerCase();
      if (
        !lower.startsWith('source:') &&
        !lower.startsWith('lyrics powered by') &&
        !lower.includes('this lyrics is not for commercial use') &&
        !JUNK_LYRIC_PLACEHOLDERS.has(lower) &&
        !(lower.includes('纯音乐') && (lower.includes('欣赏') || lower.includes('没有填词')))
      ) {
        return t;
      }
      return '';
    }
    if (t.includes('\n') || t.includes('\r') || t.includes('\u0000')) {
      return sanitizeLyricsText(raw).split('\n').join(' ').trim();
    }
    if (t.includes('\uFFFD')) return '';
    if ((t.includes('<') || t.includes('>')) && /<!doctype|<html|<script|<\/script|<body|<div|<span/i.test(t)) return '';
    if (isJunkLyricLine(t)) return '';
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try {
        JSON.parse(t);
        return '';
      } catch (_) { /* Not JSON; treat as lyric text. */ }
    }
    return t;
  }

  function sanitizeLyricsText(raw) {
    if (typeof raw !== 'string') return '';
    const text = raw.replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
    if (/<!doctype|<html|<script|<\/script|<body|<div|<span/i.test(text)) return '';
    const trimmed = text.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        JSON.parse(trimmed);
        return '';
      } catch (_) { /* Not a JSON payload; treat as text. */ }
    }
    return text
      .split('\n')
      .map((line) => sanitizeLyricsLine(line))
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  const LYRIC_CLS_ACTIVE = 'active-line';
  const LYRIC_CLS_UPCOMING = 'upcoming-line';
  const LYRIC_CLS_PAST_NEAR = 'past-line near-line';
  const LYRIC_CLS_PAST_MID = 'past-line mid-line';
  const LYRIC_CLS_PAST_FAR = 'past-line far-line';
  const LYRIC_CLS_UPCOMING_NEAR = 'upcoming-line near-line';
  const LYRIC_CLS_UPCOMING_MID = 'upcoming-line mid-line';
  const LYRIC_CLS_UPCOMING_FAR = 'upcoming-line far-line';

  function clearLyricsPanes() {
    const syncedList = $('lyrics-synced');
    const plainEl = $('lyrics-plain');
    const sourceEl = $('lyrics-source');
    const syncedBadge = $('lyrics-synced-badge');
    syncedLineEls = [];
    if (syncedList) {
      syncedList.replaceChildren?.();
      syncedList.hidden = true;
    }
    if (plainEl) {
      plainEl.hidden = true;
      plainEl.textContent = '';
    }
    if (sourceEl) sourceEl.textContent = '';
    if (syncedBadge) syncedBadge.hidden = true;
  }

  function renderLyrics(result) {
    const syncedList = $('lyrics-synced');
    const plainEl = $('lyrics-plain');
    const sourceEl = $('lyrics-source');
    const syncedBadge = $('lyrics-synced-badge');
    syncedLyricsLines = [];
    syncedLineEls = [];
    syncedListEl = syncedList;
    lastActiveLyricIdx = -1;
    const res = result && typeof result === 'object' ? result : {};
    const rawLines = Array.isArray(res.lines) ? res.lines : [];
    const lines = [];
    let hasTimedLine = false;
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (!line || !line.text) continue;
      const clean = sanitizeLyricsLine(typeof line.text === 'string' ? line.text : String(line.text));
      if (!clean) continue;
      const startMs = typeof line.start_ms === 'number' && Number.isFinite(line.start_ms) ? line.start_ms : null;
      if (startMs !== null) hasTimedLine = true;
      lines.push({ start_ms: startMs, text: clean });
    }
    const cleanPlain = res.plain ? sanitizeLyricsText(res.plain) : '';
    const isSynced = Boolean(res.synced && hasTimedLine && syncedList);
    let hasContent = false;
    if (syncedBadge) syncedBadge.hidden = !isSynced;

    if (isSynced) {
      hasContent = true;
      syncedLyricsLines = lines;
      const count = lines.length;
      const nodes = new Array(count);
      for (let idx = 0; idx < count; idx++) {
        const line = lines[idx];
        const li = document.createElement('li');
        li.dataset.index = String(idx);
        li.className = LYRIC_CLS_UPCOMING;
        li._cls = LYRIC_CLS_UPCOMING;
        li.setAttribute?.('role', 'button');
        li.setAttribute?.('tabindex', '0');
        li.textContent = line.text;
        if (line.start_ms !== null) {
          li._startSec = line.start_ms / 1000;
          li.onclick = onLyricLineClick;
          li.onkeydown = onLyricLineKeydown;
        }
        nodes[idx] = li;
      }
      syncedList.replaceChildren(...nodes);
      syncedLineEls = nodes;
      syncedList.hidden = false;
      if (plainEl) plainEl.hidden = true;
    } else if (plainEl) {
      if (syncedList) syncedList.hidden = true;
      plainEl.hidden = false;
      const body = cleanPlain || lines.map((l) => l.text).join('\n');
      hasContent = Boolean(body);
      plainEl.textContent = body || NO_LYRICS_MESSAGE;
    }

    if (sourceEl) {
      const cleanSource = res.source && hasContent ? String(res.source).trim().replace(/^source:\s*/i, '') : '';
      sourceEl.textContent = cleanSource ? `Source: ${cleanSource}` : '';
    }
    const sheetDialog = $('now-playing-sheet');
    window.__KYUUTUBE_PLAYER__?.setHighPrecisionPolling?.(Boolean(isSynced && sheetDialog && sheetDialog.open));
  }

  function isMotionReduced() {
    if (settingsState.motion_mode === 'reduced') return true;
    try {
      return Boolean(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function smoothScrollLyricsTo(list, targetEl) {
    if (!list || !targetEl) return;
    const containerHeight = Number(list.clientHeight) || 0;
    const targetTop = (Number(targetEl.offsetTop) || 0) - (containerHeight / 2) + ((Number(targetEl.offsetHeight) || 0) / 2);
    const maxScroll = Math.max(0, (Number(list.scrollHeight) || 0) - containerHeight);
    const dest = Math.max(0, Math.min(maxScroll, targetTop));
    if (isMotionReduced()) {
      list.scrollTop = dest;
      return;
    }
    if (typeof list.scrollTo === 'function') {
      if (Math.abs((Number(list.scrollTop) || 0) - dest) < 1) return;
      try {
        list.scrollTo({ top: dest, behavior: 'smooth' });
        return;
      } catch (_) { /* Fallback to rAF scroll below. */ }
    }
    if (typeof window.requestAnimationFrame !== 'function') {
      list.scrollTop = dest;
      return;
    }
    if (lyricsScrollRaf !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(lyricsScrollRaf);
      lyricsScrollRaf = null;
    }
    const start = Number(list.scrollTop) || 0;
    const delta = dest - start;
    if (Math.abs(delta) < 1) return;
    const duration = 340;
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const tick = (now) => {
      const elapsed = Math.max(0, ((typeof now === 'number' ? now : Date.now()) - t0));
      const p = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      list.scrollTop = start + delta * ease;
      if (p < 1) {
        lyricsScrollRaf = window.requestAnimationFrame(tick);
      } else {
        lyricsScrollRaf = null;
      }
    };
    lyricsScrollRaf = window.requestAnimationFrame(tick);
  }

  function highlightSyncedLyric(positionSeconds) {
    const lineCount = syncedLyricsLines.length;
    if (!lineCount) return;
    const list = syncedListEl || $('lyrics-synced');
    if (!list || list.hidden) return;
    const posMs = (Number(positionSeconds) || 0) * 1000;
    const prevActive = lastActiveLyricIdx;
    let activeIdx = -1;
    if (prevActive >= 0 && prevActive < lineCount) {
      const curStart = syncedLyricsLines[prevActive].start_ms;
      const nextStart = prevActive + 1 < lineCount ? syncedLyricsLines[prevActive + 1].start_ms : Infinity;
      if (curStart !== null && posMs >= curStart && (nextStart === null || posMs < nextStart)) {
        return;
      }
      if (prevActive + 1 < lineCount && nextStart !== null && posMs >= nextStart) {
        const afterNext = prevActive + 2 < lineCount ? syncedLyricsLines[prevActive + 2].start_ms : Infinity;
        if (afterNext === null || posMs < afterNext) {
          activeIdx = prevActive + 1;
        }
      }
    }
    if (activeIdx < 0) {
      let lo = 0;
      let hi = lineCount - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const start = syncedLyricsLines[mid].start_ms;
        if (start !== null && start <= posMs) {
          activeIdx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
    }
    if (activeIdx === prevActive) return;
    lastActiveLyricIdx = activeIdx;
    const children = syncedLineEls.length === lineCount ? syncedLineEls : (list.children || []);
    const childCount = children.length;
    if (!childCount) return;
    if (activeIdx < 0) {
      for (let i = 0; i < childCount; i++) {
        const el = children[i];
        if (el && el._cls !== LYRIC_CLS_UPCOMING) {
          el._cls = LYRIC_CLS_UPCOMING;
          el.className = LYRIC_CLS_UPCOMING;
        }
      }
      return;
    }
    const startIdx = prevActive < 0 ? 0 : Math.max(0, Math.min(prevActive, activeIdx) - 3);
    const endIdx = prevActive < 0 ? childCount - 1 : Math.min(childCount - 1, Math.max(prevActive, activeIdx) + 3);
    for (let i = startIdx; i <= endIdx; i++) {
      const el = children[i];
      if (!el) continue;
      let nextClass;
      if (i === activeIdx) {
        nextClass = LYRIC_CLS_ACTIVE;
      } else if (i < activeIdx) {
        const dist = activeIdx - i;
        nextClass = dist === 1 ? LYRIC_CLS_PAST_NEAR : (dist <= 3 ? LYRIC_CLS_PAST_MID : LYRIC_CLS_PAST_FAR);
      } else {
        const dist = i - activeIdx;
        nextClass = dist === 1 ? LYRIC_CLS_UPCOMING_NEAR : (dist <= 3 ? LYRIC_CLS_UPCOMING_MID : LYRIC_CLS_UPCOMING_FAR);
      }
      if (el._cls !== nextClass) {
        el._cls = nextClass;
        el.className = nextClass;
      }
    }
    const activeEl = children[activeIdx];
    if (activeEl && (lyricsUserScrollUntil === 0 || Date.now() >= lyricsUserScrollUntil)) {
      smoothScrollLyricsTo(list, activeEl);
    }
  }

  function syncThemedDropdown(select) {
    const entry = select ? themedDropdownRegistry.get(select) : null;
    if (!entry) return;
    const { triggerLabel, menu } = entry;
    const options = Array.from(select.options || []);
    const selectedOpt = options[select.selectedIndex] || options.find((o) => o.value === select.value) || options[0];
    if (triggerLabel) triggerLabel.textContent = selectedOpt ? selectedOpt.textContent : '';
    if (menu) {
      const items = Array.from(menu.children || []);
      for (const item of items) {
        const isSel = Boolean(item.dataset && item.dataset.value === select.value);
        item.setAttribute?.('aria-selected', String(isSel));
      }
    }
  }

  function closeAllThemedDropdowns(exceptMenu = null) {
    for (const entry of themedDropdownRegistry.values()) {
      if (entry.menu && entry.menu !== exceptMenu && !entry.menu.hidden) {
        entry.menu.hidden = true;
        entry.trigger?.setAttribute?.('aria-expanded', 'false');
      }
    }
  }

  function initThemedDropdowns() {
    if (typeof document.querySelectorAll !== 'function') return;
    const wraps = Array.from(document.querySelectorAll('.md3-select-wrap'));
    for (const wrap of wraps) {
      const select = wrap.querySelector?.('select');
      if (!select || themedDropdownRegistry.has(select)) continue;
      const options = Array.from(select.options || []);
      if (!options.length) continue;

      select.classList?.add?.('md3-native-select-hidden');
      select.setAttribute?.('tabindex', '-1');
      select.setAttribute?.('aria-hidden', 'true');
      const existingChevron = wrap.querySelector?.('.md3-select-chevron');
      if (existingChevron) existingChevron.setAttribute?.('hidden', '');

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'md3-select-trigger';
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.setAttribute('aria-expanded', 'false');
      if (select.id) trigger.setAttribute('aria-controls', `${select.id}-menu`);

      const triggerLabel = document.createElement('span');
      triggerLabel.className = 'md3-select-trigger-label';
      const chevron = createSvgIcon(['M6 9l6 6 6-6'], 'md3-select-chevron');
      trigger.append(triggerLabel, chevron);

      const menu = document.createElement('ul');
      menu.className = 'md3-select-menu';
      menu.setAttribute('role', 'listbox');
      menu.hidden = true;
      if (select.id) menu.id = `${select.id}-menu`;

      const commitSelection = (val) => {
        if (select.value !== val) {
          select.value = val;
          select.dispatchEvent?.(new Event('change', { bubbles: true }));
        }
        syncThemedDropdown(select);
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
      };

      for (const opt of options) {
        const li = document.createElement('li');
        li.className = 'md3-select-option';
        li.setAttribute('role', 'option');
        li.dataset.value = opt.value;
        li.textContent = opt.textContent;
        li.setAttribute('aria-selected', String(opt.value === select.value));
        li.onclick = (event) => {
          event.stopPropagation?.();
          commitSelection(opt.value);
          trigger.focus?.();
        };
        menu.append(li);
      }

      trigger.onclick = (event) => {
        event.stopPropagation?.();
        const willOpen = Boolean(menu.hidden);
        closeAllThemedDropdowns(menu);
        menu.hidden = !willOpen;
        trigger.setAttribute('aria-expanded', String(willOpen));
      };

      trigger.addEventListener?.('keydown', (event) => {
        const opts = Array.from(select.options || []);
        if (!opts.length) return;
        const curIdx = Math.max(0, opts.findIndex((o) => o.value === select.value));
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault?.();
          const step = event.key === 'ArrowDown' ? 1 : -1;
          const nextIdx = (curIdx + step + opts.length) % opts.length;
          commitSelection(opts[nextIdx].value);
        } else if (event.key === 'Escape' && !menu.hidden) {
          event.preventDefault?.();
          menu.hidden = true;
          trigger.setAttribute('aria-expanded', 'false');
        }
      });

      wrap.append(trigger, menu);
      themedDropdownRegistry.set(select, { trigger, triggerLabel, menu });
      syncThemedDropdown(select);
    }

    if (wraps.length > 0 && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', (event) => {
        const target = event && event.target;
        for (const [sel, entry] of themedDropdownRegistry.entries()) {
          if (entry.menu && !entry.menu.hidden) {
            const parent = sel.parentElement;
            if (!parent || !isNodeInside(parent, target)) {
              entry.menu.hidden = true;
              entry.trigger?.setAttribute?.('aria-expanded', 'false');
            }
          }
        }
      });
    }
  }

  // ==========================================================================
  // Event Binding & Keyboard Shortcuts
  // ==========================================================================

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = String(target.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
  }

  function handleKeydown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;

    const player = window.__KYUUTUBE_PLAYER__;
    const state = player ? player.getState() : { active: false };
    const key = event.key;

    if (key === '/') {
      event.preventDefault?.();
      navigateTo('home');
      $('music-query')?.focus?.();
      return;
    }
    if (key === 'Escape') {
      hideQuickAccessTooltip();
      const ctxMenu = $('track-context-menu');
      if (ctxMenu && !ctxMenu.hidden) {
        closeTrackContextMenu();
        return;
      }
      if (isSettingsWindowOpen()) {
        closeSettingsWindow();
        return;
      }
      const sheetDialog = $('now-playing-sheet');
      if (sheetDialog && sheetDialog.open) {
        if (sheetQueueOpen) {
          toggleSheetQueue(false);
          return;
        }
        closeNowPlayingSheet();
        return;
      }
      $('playlist-picker-dialog')?.close?.();
      if (queueDrawerOpen) toggleQueueDrawer(false);
      return;
    }
    if (!state.active) return;

    if (key === ' ') {
      event.preventDefault?.();
      player.togglePlayPause();
    } else if (key === 'ArrowRight') {
      event.preventDefault?.();
      player.seekBy(5);
    } else if (key === 'ArrowLeft') {
      event.preventDefault?.();
      player.seekBy(-5);
    } else if (key === 'ArrowUp') {
      event.preventDefault?.();
      player.adjustVolume(5);
    } else if (key === 'ArrowDown') {
      event.preventDefault?.();
      player.adjustVolume(-5);
    } else if (key === 'm' || key === 'M') {
      player.toggleMute();
    } else if (key === 'n' || key === 'N') {
      stepQueue('next');
    } else if (key === 'p' || key === 'P') {
      stepQueue('prev');
    }
  }

  function bindEvents() {
    // Primary nav buttons (pages in VIEWS, windows for history/settings)
    for (const v of VIEWS) {
      const btn = $(`nav-${v}`);
      if (btn) btn.onclick = () => { userNavigated = true; navigateTo(v); };
    }
    const navHistoryBtn = $('nav-history');
    if (navHistoryBtn) navHistoryBtn.onclick = () => { userNavigated = true; navigateTo('history'); };
    const navSettingsBtn = $('nav-settings');
    if (navSettingsBtn) navSettingsBtn.onclick = () => { userNavigated = true; navigateTo('settings'); };
    const accountPill = $('account-pill');
    if (accountPill) {
      accountPill.onclick = () => {
        const acct = window.__KYUUTUBE_ACCOUNT__;
        const state = acct?.getState?.();
        if (state && state.guest && !state.verified && typeof acct.leaveGuestMode === 'function') {
          acct.leaveGuestMode();
        }
        navigateTo('home');
      };
    }
    const goSignIn = $('search-go-signin');
    if (goSignIn) goSignIn.onclick = () => navigateTo('home');
    const searchGuestBtn = $('search-continue-guest');
    if (searchGuestBtn) {
      searchGuestBtn.onclick = () => {
        if (window.__KYUUTUBE_ACCOUNT__?.enterGuestMode) {
          window.__KYUUTUBE_ACCOUNT__.enterGuestMode();
        } else {
          document.documentElement.dataset.guestMode = 'true';
          window.dispatchEvent(new CustomEvent('kyuutube-account', { detail: { connected: false, guest: true } }));
        }
      };
    }
    const triggerSignInFromSubView = () => {
      closeSettingsWindow();
      navigateTo('home');
      if (window.__KYUUTUBE_ACCOUNT__?.startSignIn) {
        window.__KYUUTUBE_ACCOUNT__.startSignIn();
      }
    };
    const libSignIn = $('library-remote-signin');
    if (libSignIn) libSignIn.onclick = triggerSignInFromSubView;
    const settingsSignIn = $('settings-sign-in');
    if (settingsSignIn) settingsSignIn.onclick = triggerSignInFromSubView;
    const settingsSignOut = $('settings-sign-out');
    if (settingsSignOut) {
      settingsSignOut.onclick = async () => {
        if (window.__KYUUTUBE_ACCOUNT__?.signOut) {
          await window.__KYUUTUBE_ACCOUNT__.signOut();
        } else if ($('disconnect-google')?.onclick) {
          await $('disconnect-google').onclick();
        } else {
          try { await invoke('disconnect_google'); } catch (_) { /* Best effort sign-out. */ }
          document.documentElement.dataset.accountVerified = 'false';
          document.documentElement.dataset.guestMode = 'false';
          window.dispatchEvent(new CustomEvent('kyuutube-account', { detail: { connected: false, guest: false } }));
        }
        closeSettingsWindow();
        navigateTo('home');
      };
    }
    const settingsAboutOpen = $('settings-about-open');
    if (settingsAboutOpen) {
      settingsAboutOpen.onclick = () => {
        $('about-dialog')?.showModal?.();
        syncCanGoBack();
      };
    }
    const aboutOpenBtn = $('about-open');
    if (aboutOpenBtn && typeof aboutOpenBtn.addEventListener === 'function') {
      aboutOpenBtn.addEventListener('click', () => syncCanGoBack());
    }
    const aboutCloseBtn = $('about-close');
    if (aboutCloseBtn && typeof aboutCloseBtn.addEventListener === 'function') {
      aboutCloseBtn.addEventListener('click', () => syncCanGoBack());
    }
    const aboutDialog = $('about-dialog');
    if (aboutDialog && typeof aboutDialog.addEventListener === 'function') {
      aboutDialog.addEventListener('close', syncCanGoBack);
    }

    // Settings window navigation, close button, backdrop click and Escape
    for (const name of SETTINGS_TABS) {
      const tabBtn = $(`settings-tab-${name}`);
      if (tabBtn) tabBtn.onclick = () => selectSettingsTab(name);
    }
    const settingsCloseBtn = $('settings-close');
    if (settingsCloseBtn) settingsCloseBtn.onclick = closeSettingsWindow;
    const settingsWindow = $('settings-window');
    if (settingsWindow && typeof settingsWindow.addEventListener === 'function') {
      settingsWindow.addEventListener('click', (event) => {
        if (event && event.target === settingsWindow) closeSettingsWindow();
      });
      settingsWindow.addEventListener('cancel', (event) => {
        event?.preventDefault?.();
        closeSettingsWindow();
      });
      settingsWindow.addEventListener('close', syncModalOpenState);
    }

    // Custom frameless titlebar controls
    const updateMaximizeIcon = (maximized) => {
      const isMax = Boolean(maximized);
      const maxIcon = $('win-icon-max');
      const restoreIcon = $('win-icon-restore');
      const maxBtn = $('win-maximize');
      setSvgHidden(maxIcon, isMax);
      setSvgHidden(restoreIcon, !isMax);
      if (maxBtn) {
        maxBtn.setAttribute?.('aria-pressed', String(isMax));
        maxBtn.setAttribute?.('aria-label', isMax ? 'Restore window' : 'Maximize window');
      }
    };
    const getTauriWindow = () => window.__TAURI__?.window?.getCurrentWindow?.() || null;
    const toggleMaximize = async () => {
      try {
        const next = await invoke('window_toggle_maximize');
        updateMaximizeIcon(next);
      } catch (_) {
        try {
          const w = getTauriWindow();
          if (w && typeof w.toggleMaximize === 'function') {
            await w.toggleMaximize();
            if (typeof w.isMaximized === 'function') {
              updateMaximizeIcon(await w.isMaximized());
            }
          }
        } catch (_fallbackErr) { /* Ignore when native window control is unavailable. */ }
      }
    };
    const titlebarControls = typeof document.querySelector === 'function'
      ? document.querySelector('.titlebar-controls')
      : null;
    if (titlebarControls && typeof titlebarControls.addEventListener === 'function') {
      titlebarControls.addEventListener('mousedown', (event) => {
        event?.stopPropagation?.();
      });
    }
    const winMin = $('win-minimize');
    if (winMin) {
      winMin.onclick = () => invoke('window_minimize').catch(() => {
        getTauriWindow()?.minimize?.().catch?.(() => {});
      });
    }
    const winMax = $('win-maximize');
    if (winMax) winMax.onclick = toggleMaximize;
    const winClose = $('win-close');
    if (winClose) {
      winClose.onclick = () => invoke('window_close').catch(() => {
        getTauriWindow()?.close?.().catch?.(() => {});
      });
    }
    const titlebar = $('app-titlebar');
    if (titlebar) {
      titlebar.ondblclick = (event) => {
        const target = event && event.target;
        if (target && (target.tagName === 'BUTTON' || (typeof target.closest === 'function' && target.closest('.titlebar-controls')))) {
          return;
        }
        toggleMaximize();
      };
    }
    const syncMaxState = () => Promise.resolve(invoke('window_is_maximized')).then(updateMaximizeIcon).catch(() => {});
    syncMaxState();
    let maxResizeTimer = null;
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', () => {
        if (typeof setTimeout !== 'function') {
          syncMaxState();
          return;
        }
        if (maxResizeTimer !== null && typeof clearTimeout === 'function') clearTimeout(maxResizeTimer);
        maxResizeTimer = setTimeout(() => {
          maxResizeTimer = null;
          syncMaxState();
        }, 120);
      });
    }

    // Home tabs & detail sub-view
    const tabPicks = $('home-tab-picks');
    const tabExplore = $('home-tab-explore');
    if (tabPicks) {
      tabPicks.onclick = () => {
        activeHomeTab = 'home';
        tabPicks.setAttribute?.('aria-selected', 'true');
        tabExplore?.setAttribute?.('aria-selected', 'false');
        loadHomeFeed();
      };
    }
    if (tabExplore) {
      tabExplore.onclick = () => {
        activeHomeTab = 'explore';
        tabExplore.setAttribute?.('aria-selected', 'true');
        tabPicks?.setAttribute?.('aria-selected', 'false');
        loadHomeFeed();
      };
    }
    const homeRefresh = $('home-refresh');
    if (homeRefresh) homeRefresh.onclick = () => loadHomeFeed(true);
    const detailBack = $('detail-back');
    if (detailBack) detailBack.onclick = () => showDetailPane(false);
    const detailPlayAll = $('detail-play-all');
    if (detailPlayAll) detailPlayAll.onclick = () => playTrackList(detailTracks, 0);
    const detailShufflePlay = $('detail-shuffle-play');
    if (detailShufflePlay) {
      detailShufflePlay.onclick = async () => {
        if (!detailTracks.length) return;
        const shuffled = [...detailTracks];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = shuffled[i];
          shuffled[i] = shuffled[j];
          shuffled[j] = tmp;
        }
        try {
          const state = await invoke('queue_set_modes', { shuffle: true, repeat: queueData.repeat });
          queueData = normalizeQueueState(state);
          renderQueue();
        } catch (_) { /* Allow shuffle playback even if mode sync fails. */ }
        await playTrackList(shuffled, 0);
      };
    }
    const detailQueueAll = $('detail-queue-all');
    if (detailQueueAll) {
      detailQueueAll.onclick = async () => {
        for (const t of detailTracks) await addToQueue(t, false);
      };
    }
    const detailPinBtn = $('detail-pin-quick-access');
    if (detailPinBtn) {
      detailPinBtn.onclick = () => {
        if (currentDetailMeta) togglePinQuickAccess(currentDetailMeta);
      };
    }

    // Search filter chips (removed in minimal search bar; kept guarded if present)
    const filterGroup = $('search-filters');
    if (filterGroup && filterGroup.children) {
      for (const btn of Array.from(filterGroup.children)) {
        const filter = btn.dataset ? btn.dataset.filter : null;
        if (!filter) continue;
        btn.onclick = () => {
          updatePressedGroup('search-filters', 'filter', filter);
          window.__KYUUTUBE_PLAYER__?.setFilter?.(filter);
        };
      }
    }

    // Hook search result action buttons into music.js
    window.__KYUUTUBE_PLAYER__?.setTrackActionHandler?.((action, track) => {
      if (action === 'play-next') addToQueue(track, true);
      else if (action === 'queue') addToQueue(track, false);
      else if (action === 'playlist') openPlaylistPicker(track);
      else if (action === 'download') triggerDownload(track.id, track.title);
    });

    // Library tabs & Local Playlist forms
    const libTabs = $('library-tabs');
    if (libTabs && libTabs.children) {
      for (const btn of Array.from(libTabs.children)) {
        const tab = btn.dataset ? btn.dataset.libTab : null;
        if (!tab) continue;
        btn.onclick = () => {
          activeLibTab = tab;
          userPickedLibTab = true;
          updateSelectedGroup('library-tabs', 'libTab', tab);
          loadLibraryTab();
        };
      }
    }
    const libRefresh = $('library-refresh');
    if (libRefresh) libRefresh.onclick = () => loadLibraryTab(true);
    const libRemotePlayAll = $('library-remote-play-all');
    if (libRemotePlayAll) libRemotePlayAll.onclick = () => playTrackList(remoteLibTracks, 0);
    const libRemoteQueueAll = $('library-remote-queue-all');
    if (libRemoteQueueAll) {
      libRemoteQueueAll.onclick = async () => {
        for (const t of remoteLibTracks) await addToQueue(t, false);
      };
    }

    const createForm = $('playlist-create-form');
    if (createForm) {
      createForm.onsubmit = async (event) => {
        event.preventDefault();
        const input = $('playlist-new-name');
        const name = input ? input.value.trim() : '';
        if (!name) return;
        try {
          const created = await invoke('local_playlist_create', { name });
          if (input) input.value = '';
          if (created && created.id) selectedPlaylistId = created.id;
          await loadLocalPlaylists();
        } catch (error) {
          notifyError('library-status', `Could not create playlist: ${String(error)}`);
        }
      };
    }

    const renameForm = $('playlist-rename-form');
    if (renameForm) {
      renameForm.onsubmit = async (event) => {
        event.preventDefault();
        const input = $('playlist-rename-input');
        const name = input ? input.value.trim() : '';
        if (!selectedPlaylistId || !name) return;
        try {
          await invoke('local_playlist_rename', { id: selectedPlaylistId, name });
          await loadLocalPlaylists();
        } catch (error) {
          notifyError('library-status', `Could not rename playlist: ${String(error)}`);
        }
      };
    }

    const pickerClose = $('picker-close');
    if (pickerClose) {
      pickerClose.onclick = () => {
        $('playlist-picker-dialog')?.close?.();
        syncCanGoBack();
      };
    }
    const pickerDialog = $('playlist-picker-dialog');
    if (pickerDialog && typeof pickerDialog.addEventListener === 'function') {
      pickerDialog.addEventListener('close', syncCanGoBack);
    }

    // Queue & Player bar controls
    const qShuf = $('queue-shuffle');
    const qRep = $('queue-repeat');
    const qClear = $('queue-clear');
    const pShuf = $('player-shuffle');
    const pRep = $('player-repeat');
    const prevBtn = $('prev-track');
    const nextBtn = $('next-track');
    const dlCurrent = $('download-current');
    const expandBtn = $('expand-player');
    const playingArtBtn = $('playing-art');
    const playingTitleBtn = $('playing-title');
    const playerQueueBtn = $('player-queue-btn');
    const queueCloseBtn = $('queue-close');
    const mainPlayPause = $('play-pause');
    if (mainPlayPause && typeof mainPlayPause.addEventListener === 'function') {
      mainPlayPause.addEventListener('click', () => triggerHaptic('light'));
    }
    bindQueueListEvents($('queue-list'));
    bindQueueListEvents($('sheet-queue-list'));

    if (qShuf) qShuf.onclick = toggleShuffle;
    if (qRep) qRep.onclick = cycleRepeat;
    if (pShuf) pShuf.onclick = toggleShuffle;
    if (pRep) pRep.onclick = cycleRepeat;
    if (prevBtn) prevBtn.onclick = () => stepQueue('prev');
    if (nextBtn) nextBtn.onclick = () => stepQueue('next');
    if (qClear) qClear.onclick = clearQueue;
    const sheetQShuf = $('sheet-queue-shuffle');
    const sheetQRep = $('sheet-queue-repeat');
    const sheetQClear = $('sheet-queue-clear');
    if (sheetQShuf) sheetQShuf.onclick = toggleShuffle;
    if (sheetQRep) sheetQRep.onclick = cycleRepeat;
    if (sheetQClear) sheetQClear.onclick = clearQueue;
    if (dlCurrent) {
      dlCurrent.onclick = () => {
        const track = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
        if (track) toggleTrackLike(track);
      };
    }
    if (expandBtn) expandBtn.onclick = openNowPlayingSheet;
    if (playingArtBtn) playingArtBtn.onclick = openNowPlayingSheet;
    if (playingTitleBtn) playingTitleBtn.onclick = openNowPlayingSheet;
    if (playerQueueBtn) playerQueueBtn.onclick = () => toggleQueueDrawer();
    if (queueCloseBtn) queueCloseBtn.onclick = () => toggleQueueDrawer(false);

    // Immersive Full-Screen Lyrics Sheet controls
    const sheetClose = $('sheet-close');
    if (sheetClose) {
      sheetClose.onclick = () => {
        if (sheetQueueOpen) {
          toggleSheetQueue(false);
          return;
        }
        closeNowPlayingSheet();
      };
    }
    const sheetShuf = $('sheet-shuffle');
    if (sheetShuf) sheetShuf.onclick = toggleShuffle;
    const sheetPrev = $('sheet-prev');
    if (sheetPrev) sheetPrev.onclick = () => stepQueue('prev');
    const sheetPlayPause = $('sheet-play-pause');
    if (sheetPlayPause) {
      sheetPlayPause.onclick = () => {
        triggerHaptic('light');
        window.__KYUUTUBE_PLAYER__?.togglePlayPause?.();
      };
    }
    const sheetArtFocus = $('sheet-art-focus');
    if (sheetArtFocus) sheetArtFocus.onclick = () => setSheetLyricsFocus(true);
    const sheetFramedArt = $('sheet-framed-art');
    if (sheetFramedArt) sheetFramedArt.onclick = () => setSheetLyricsFocus(true);
    const focusArt = $('sheet-focus-art');
    if (focusArt) focusArt.onclick = () => setSheetLyricsFocus(false);
    const focusPlay = $('sheet-focus-play');
    if (focusPlay) {
      focusPlay.onclick = () => {
        triggerHaptic('light');
        window.__KYUUTUBE_PLAYER__?.togglePlayPause?.();
      };
    }
    const focusPrev = $('sheet-focus-prev');
    if (focusPrev) focusPrev.onclick = () => stepQueue('prev');
    const focusNext = $('sheet-focus-next');
    if (focusNext) focusNext.onclick = () => stepQueue('next');
    const isInteractiveLyricsTarget = (target) => {
      let node = target;
      while (node) {
        const tag = String(node.tagName || '').toUpperCase();
        if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
          return true;
        }
        const role = typeof node.getAttribute === 'function' ? node.getAttribute('role') : '';
        if (role === 'button' || role === 'link') return true;
        if (node.id === 'sheet-focus-bar' || node.id === 'sheet-focus-art' || node.id === 'sheet-close') {
          return true;
        }
        node = node.parentNode || null;
      }
      return false;
    };
    const sheetLyricsPane = $('sheet-lyrics-pane');
    if (sheetLyricsPane && typeof sheetLyricsPane.addEventListener === 'function') {
      sheetLyricsPane.addEventListener('click', (event) => {
        if (!sheetLyricsFocus) return;
        const target = event && event.target;
        if (isInteractiveLyricsTarget(target)) return;
        const dialog = $('now-playing-sheet');
        if (!dialog) return;
        const nextVisible = !dialog.classList?.contains?.('focus-bar-visible');
        setElementClass(dialog, 'focus-bar-visible', nextVisible);
      });
    }
    const sheetNext = $('sheet-next');
    if (sheetNext) sheetNext.onclick = () => stepQueue('next');
    const sheetRep = $('sheet-repeat');
    if (sheetRep) sheetRep.onclick = cycleRepeat;
    const sheetSeek = $('sheet-seek');
    if (sheetSeek) {
      sheetSeek.oninput = () => {
        const val = Number(sheetSeek.value) || 0;
        const maxVal = Number(sheetSeek.max) || 1;
        const st = window.__KYUUTUBE_PLAYER__?.getState?.();
        const sheetDialog = $('now-playing-sheet');
        syncSheetScrubber(val, maxVal, Boolean(sheetDialog?.open && st && st.active && !st.paused));
        setStatus('sheet-time', formatCountdown(val));
      };
      sheetSeek.onchange = () => window.__KYUUTUBE_PLAYER__?.seekTo?.(Number(sheetSeek.value));
    }
    const sheetMute = $('sheet-mute');
    if (sheetMute) sheetMute.onclick = () => window.__KYUUTUBE_PLAYER__?.toggleMute?.();
    const sheetVol = $('sheet-volume');
    if (sheetVol) {
      syncRangeFill(sheetVol);
      sheetVol.oninput = () => {
        syncRangeFill(sheetVol);
        const mainVol = $('track-volume');
        if (mainVol) {
          mainVol.value = sheetVol.value;
          syncRangeFill(mainVol);
        }
      };
      sheetVol.onchange = () => window.__KYUUTUBE_PLAYER__?.setVolume?.(Number(sheetVol.value));
    }
    const sheetSaveBtn = $('sheet-save-btn');
    if (sheetSaveBtn) {
      sheetSaveBtn.onclick = () => {
        const track = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
        if (track) toggleTrackLike(track);
      };
    }
    const sheetQueueBtn = $('sheet-queue-btn');
    if (sheetQueueBtn) {
      sheetQueueBtn.onclick = () => {
        toggleSheetQueue();
      };
    }
    const sheetLyricsBtn = $('sheet-tab-lyrics');
    if (sheetLyricsBtn) {
      sheetLyricsBtn.onclick = () => {
        const enteringCoverFullscreen = !sheetCoverFullscreen;
        setSheetCoverFullscreen(enteringCoverFullscreen);
        if (!enteringCoverFullscreen) {
          const st = window.__KYUUTUBE_PLAYER__?.getState?.();
          if (st && st.currentTrack) loadSheetLyrics(st.currentTrack, st.lastSnapshot);
        }
      };
    }
    const syncedLyricsEl = $('lyrics-synced');
    if (syncedLyricsEl && typeof syncedLyricsEl.addEventListener === 'function') {
      const pauseAutoScroll = () => { lyricsUserScrollUntil = Date.now() + 4000; };
      syncedLyricsEl.addEventListener('wheel', pauseAutoScroll, { passive: true });
      syncedLyricsEl.addEventListener('pointerdown', pauseAutoScroll, { passive: true });
      syncedLyricsEl.addEventListener('touchstart', pauseAutoScroll, { passive: true });
    }
    const quotaRange = $('downloads-quota-range');
    const quotaInput = $('downloads-quota-input');
    if (quotaRange) {
      syncRangeFill(quotaRange);
      quotaRange.oninput = () => {
        syncRangeFill(quotaRange);
        if (quotaInput) quotaInput.value = quotaRange.value;
      };
      quotaRange.onchange = () => {
        syncRangeFill(quotaRange);
        if (quotaInput) quotaInput.value = quotaRange.value;
      };
    }
    if (quotaInput && quotaRange) {
      quotaInput.oninput = () => {
        const val = Math.max(64, Math.min(8192, Number(quotaInput.value) || 512));
        quotaRange.value = String(val);
        syncRangeFill(quotaRange);
      };
    }

    // Downloads view controls
    const dlRefresh = $('downloads-refresh');
    if (dlRefresh) dlRefresh.onclick = loadDownloads;
    const quotaForm = $('downloads-quota-form');
    if (quotaForm) {
      quotaForm.onsubmit = async (event) => {
        event.preventDefault();
        const quotaMb = Math.max(64, Math.min(8192, Number($('downloads-quota-input')?.value) || 512));
        try {
          const updated = await invoke('downloads_set_quota', { quotaMb });
          renderDownloads(updated);
          setStatus('downloads-status-msg', `Storage quota updated to ${quotaMb} MB.`);
        } catch (error) {
          notifyError('downloads-status-msg', `Could not update quota: ${String(error)}`);
        }
      };
    }
    const dlClearAll = $('downloads-clear-all');
    if (dlClearAll) {
      dlClearAll.onclick = async () => {
        try {
          const updated = await invoke('downloads_clear_all');
          renderDownloads(updated);
          setStatus('downloads-status-msg', 'All offline downloads removed.');
        } catch (error) {
          notifyError('downloads-status-msg', `Could not clear downloads: ${String(error)}`);
        }
      };
    }

    // History view controls
    const histRefresh = $('history-refresh');
    if (histRefresh) histRefresh.onclick = loadHistory;
    const histClose = $('history-close');
    if (histClose) histClose.onclick = closeHistoryWindow;
    const historyWindow = $('history-window');
    if (historyWindow && typeof historyWindow.addEventListener === 'function') {
      historyWindow.addEventListener('click', (event) => {
        if (event && event.target === historyWindow) closeHistoryWindow();
      });
      historyWindow.addEventListener('cancel', (event) => {
        event?.preventDefault?.();
        closeHistoryWindow();
      });
      historyWindow.addEventListener('close', syncModalOpenState);
    }
    const histClear = $('history-clear');
    if (histClear) {
      histClear.onclick = async () => {
        try {
          await invoke('history_clear');
          await loadHistory();
          setStatus('history-status', 'Listening history cleared.');
        } catch (error) {
          notifyError('history-status', `Could not clear history: ${String(error)}`);
        }
      };
    }

    // Settings: Theme / Contrast / Palette & All Customization Controls
    const bindChoiceGroup = (groupId, dataKey, fieldName, transform = (v) => v, onSelect = null) => {
      const group = $(groupId);
      if (!group || !group.children) return;
      for (const btn of Array.from(group.children)) {
        const val = btn.dataset ? btn.dataset[dataKey] : null;
        if (!val) continue;
        btn.onclick = () => {
          if (typeof onSelect === 'function') onSelect(val);
          settingsState[fieldName] = transform(val);
          saveSettings();
        };
      }
    };
    bindChoiceGroup('theme-mode-group', 'themeChoice', 'theme', (v) => v, () => {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_EXPLICIT_KEY, '1');
      } catch (_) { /* Storage unavailable. */ }
    });
    bindChoiceGroup('contrast-group', 'contrastChoice', 'contrast');
    const designSystemGroup = $('design-system-group');
    if (designSystemGroup && designSystemGroup.children) {
      for (const btn of Array.from(designSystemGroup.children)) {
        const choice = btn.dataset ? btn.dataset.designChoice : null;
        if (!choice) continue;
        btn.onclick = () => { setDesignPreference(choice); };
      }
    }
    const disableDynamicColorsForManualPick = () => {
      if (settingsState.dynamic_colors || dynamicAccentState !== null) {
        settingsState.dynamic_colors = false;
        const dt = $('dynamic-colors-toggle');
        if (dt) dt.checked = false;
        resetDynamicColorState();
      }
    };
    const paletteGroup = $('palette-group');
    if (paletteGroup && paletteGroup.children) {
      for (const btn of Array.from(paletteGroup.children)) {
        const val = btn.dataset ? btn.dataset.paletteChoice : null;
        if (!val) continue;
        btn.onclick = () => {
          disableDynamicColorsForManualPick();
          settingsState.palette = val;
          settingsState.accent_hue = null;
          const ht = $('accent-hue-toggle');
          if (ht) ht.checked = false;
          saveSettings();
        };
      }
    }
    bindChoiceGroup('bg-style-group', 'bgStyleChoice', 'background_style');
    bindChoiceGroup('blur-intensity-group', 'blurChoice', 'blur_intensity');
    const blurCustomEl = $('setting-blur-custom');
    if (blurCustomEl) {
      syncRangeFill(blurCustomEl);
      blurCustomEl.oninput = () => {
        const px = Math.max(0, Math.min(80, Math.round(Number(blurCustomEl.value) || 0)));
        syncRangeFill(blurCustomEl);
        setStatus('blur-custom-out', `${px} px`);
        settingsState.blur_intensity = 'custom';
        settingsState.blur_custom_px = px;
        applyThemeTokens();
      };
      blurCustomEl.onchange = () => {
        const px = Math.max(0, Math.min(80, Math.round(Number(blurCustomEl.value) || 0)));
        syncRangeFill(blurCustomEl);
        setStatus('blur-custom-out', `${px} px`);
        settingsState.blur_intensity = 'custom';
        settingsState.blur_custom_px = px;
        saveSettings();
      };
    }
    const bgBrightnessEl = $('setting-bg-brightness');
    if (bgBrightnessEl) {
      syncRangeFill(bgBrightnessEl);
      bgBrightnessEl.oninput = () => {
        const pct = Math.max(20, Math.min(150, Math.round(Number(bgBrightnessEl.value) || 100)));
        syncRangeFill(bgBrightnessEl);
        setStatus('bg-brightness-out', `${pct}%`);
        settingsState.background_brightness = pct;
        applyThemeTokens();
      };
      bgBrightnessEl.onchange = () => {
        const pct = Math.max(20, Math.min(150, Math.round(Number(bgBrightnessEl.value) || 100)));
        syncRangeFill(bgBrightnessEl);
        setStatus('bg-brightness-out', `${pct}%`);
        settingsState.background_brightness = pct;
        saveSettings();
      };
    }
    bindChoiceGroup('glass-translucency-group', 'glassChoice', 'glass_translucency');
    bindChoiceGroup('sidebar-mode-group', 'sidebarChoice', 'sidebar_mode');
    bindChoiceGroup('sidebar-position-group', 'sidebarPositionChoice', 'sidebar_position');
    bindChoiceGroup('sidebar-style-group', 'sidebarStyleChoice', 'sidebar_style');
    bindChoiceGroup('density-group', 'densityChoice', 'ui_density');
    bindChoiceGroup('roundness-group', 'roundnessChoice', 'corner_roundness');
    bindChoiceGroup('player-style-group', 'playerStyleChoice', 'player_bar_style');
    bindChoiceGroup('font-scale-group', 'fontScaleChoice', 'font_scale', Number);
    bindChoiceGroup('motion-mode-group', 'motionChoice', 'motion_mode');
    bindChoiceGroup('lyrics-size-group', 'lyricsSizeChoice', 'lyrics_font_size');
    bindChoiceGroup('lyrics-align-group', 'lyricsAlignChoice', 'lyrics_align');
    bindChoiceGroup('fullscreen-art-style-group', 'fullscreenArtChoice', 'fullscreen_art_style');
    const glowSlider = $('setting-lyrics-glow');
    if (glowSlider) {
      syncRangeFill(glowSlider);
      const applyGlow = () => {
        const pct = Math.max(0, Math.min(200, Math.round(Number(glowSlider.value) || 0)));
        syncRangeFill(glowSlider);
        setStatus('lyrics-glow-out', `${pct}%`);
        settingsState.lyrics_glow = Math.max(0, Math.min(2, pct / 100 || 1));
        applyThemeTokens();
      };
      glowSlider.oninput = applyGlow;
      glowSlider.onchange = () => {
        applyGlow();
        saveSettings();
      };
    }

    const hueToggle = $('accent-hue-toggle');
    const dynToggle = $('dynamic-colors-toggle');
    if (dynToggle) {
      dynToggle.onchange = () => {
        settingsState.dynamic_colors = Boolean(dynToggle.checked);
        if (!settingsState.dynamic_colors) {
          resetDynamicColorState();
          saveSettings();
        } else {
          saveSettings();
          const currentTrack = window.__KYUUTUBE_PLAYER__?.getState?.().currentTrack;
          if (currentTrack) updateDynamicColorsForTrack(currentTrack);
        }
      };
    }
    const hueRange = $('accent-hue-range');
    if (hueToggle) {
      hueToggle.onchange = () => {
        disableDynamicColorsForManualPick();
        if (hueToggle.checked) {
          const val = Math.max(0, Math.min(359, Math.round(Number(hueRange?.value ?? 265))));
          settingsState.accent_hue = val;
        } else {
          settingsState.accent_hue = null;
        }
        saveSettings();
      };
    }
    if (hueRange) {
      syncRangeFill(hueRange);
      hueRange.oninput = () => {
        disableDynamicColorsForManualPick();
        const val = Math.max(0, Math.min(359, Math.round(Number(hueRange.value) || 0)));
        syncRangeFill(hueRange);
        setStatus('accent-hue-out', `${val}°`);
        settingsState.accent_hue = val;
        if (hueToggle) hueToggle.checked = true;
        applyThemeTokens();
      };
      hueRange.onchange = () => {
        disableDynamicColorsForManualPick();
        const val = Math.max(0, Math.min(359, Math.round(Number(hueRange.value) || 0)));
        syncRangeFill(hueRange);
        settingsState.accent_hue = val;
        if (hueToggle) hueToggle.checked = true;
        setStatus('accent-hue-out', `${val}°`);
        saveSettings();
      };
    }
    const hueChips = $('accent-hue-chips');
    if (hueChips && hueChips.children) {
      for (const btn of Array.from(hueChips.children)) {
        const hue = btn.dataset ? Number(btn.dataset.huePreset) : NaN;
        if (!Number.isFinite(hue)) continue;
        btn.onclick = () => {
          disableDynamicColorsForManualPick();
          settingsState.accent_hue = hue;
          if (hueToggle) hueToggle.checked = true;
          if (hueRange) {
            hueRange.value = String(hue);
            syncRangeFill(hueRange);
          }
          setStatus('accent-hue-out', `${hue}°`);
          saveSettings();
        };
      }
    }

    for (const id of ['setting-startup-view', 'setting-lyrics-blur', 'setting-lyrics-backdrop', 'setting-autoplay-related', 'setting-quick-access', 'setting-animated-covers']) {
      const el = $(id);
      if (el) el.onchange = saveSettings;
    }
    const defVolEl = $('setting-default-volume');
    if (defVolEl) {
      syncRangeFill(defVolEl);
      defVolEl.oninput = () => {
        syncRangeFill(defVolEl);
        setStatus('default-volume-out', `${Math.round(Number(defVolEl.value) || 0)}%`);
      };
      defVolEl.onchange = () => {
        const val = Math.max(0, Math.min(100, Math.round(Number(defVolEl.value) || 0)));
        syncRangeFill(defVolEl);
        setStatus('default-volume-out', `${val}%`);
        settingsState.default_volume = val;
        saveSettings();
      };
    }

    const resetCustomBtn = $('settings-reset-custom');
    if (resetCustomBtn) {
      resetCustomBtn.onclick = async () => {
        settingsState = { ...settingsState, ...CUSTOM_DEFAULTS };
        syncSettingsControls();
        await saveSettings();
        setStatus('settings-status', 'Customizations reset to defaults.');
        showSnackbar('Customizations reset to defaults.');
      };
    }

    // Settings: Quality, Toggles, EQ, Tempo, Pitch
    for (const id of ['audio-quality', 'fx-normalize', 'fx-skip-silence', 'fx-gapless', 'fx-eq-enabled']) {
      const el = $(id);
      if (el) el.onchange = applyAudioFx;
    }
    const resumeEl = $('setting-resume-queue');
    if (resumeEl) resumeEl.onchange = saveSettings;

    const presetEl = $('fx-eq-preset');
    if (presetEl) {
      presetEl.onchange = () => {
        const preset = presetEl.value;
        settingsState.audio_fx = readFxFromControls();
        if (EQ_PRESETS[preset]) {
          settingsState.audio_fx.eq_preset = preset;
          settingsState.audio_fx.eq_bands = [...EQ_PRESETS[preset]];
          syncSettingsControls();
        }
        applyAudioFx();
      };
    }

    for (let i = 0; i < 10; i++) {
      const slider = $(`eq-band-${i}`);
      if (!slider) continue;
      syncRangeFill(slider);
      slider.oninput = () => {
        syncRangeFill(slider);
        const db = Number(slider.value) || 0;
        setStatus(`eq-out-${i}`, `${db > 0 ? '+' : ''}${db} dB`);
        const pEl = $('fx-eq-preset');
        if (pEl) pEl.value = 'custom';
      };
      slider.onchange = () => {
        syncRangeFill(slider);
        applyAudioFx();
      };
    }

    const tempoEl = $('fx-tempo');
    if (tempoEl) {
      syncRangeFill(tempoEl);
      tempoEl.oninput = () => {
        syncRangeFill(tempoEl);
        setStatus('fx-tempo-out', `${Number(tempoEl.value).toFixed(2)}×`);
      };
      tempoEl.onchange = () => {
        syncRangeFill(tempoEl);
        applyAudioFx();
      };
    }
    const pitchEl = $('fx-pitch');
    if (pitchEl) {
      syncRangeFill(pitchEl);
      pitchEl.oninput = () => {
        syncRangeFill(pitchEl);
        setStatus('fx-pitch-out', `${Number(pitchEl.value).toFixed(2)}×`);
      };
      pitchEl.onchange = () => {
        syncRangeFill(pitchEl);
        applyAudioFx();
      };
    }

    const fxApplyBtn = $('fx-apply');
    if (fxApplyBtn) fxApplyBtn.onclick = applyAudioFx;
    const fxResetBtn = $('fx-reset');
    if (fxResetBtn) {
      fxResetBtn.onclick = () => {
        settingsState.audio_fx = {
          eq_enabled: false,
          eq_preset: 'flat',
          eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
          tempo: 1.0,
          pitch: 1.0,
          normalize: false,
          skip_silence: false,
          gapless: true,
          quality: settingsState.audio_fx.quality || 'high',
        };
        syncSettingsControls();
        applyAudioFx();
      };
    }

    // Sleep timer presets
    const sleepGroup = $('sleep-timer-group');
    if (sleepGroup && sleepGroup.children) {
      for (const btn of Array.from(sleepGroup.children)) {
        const mins = btn.dataset ? Number(btn.dataset.sleepMin) : NaN;
        if (!Number.isFinite(mins)) continue;
        btn.onclick = () => setSleepTimer(mins);
      }
    }

    // Backup & restore
    const exportBtn = $('backup-export-btn');
    if (exportBtn) {
      exportBtn.onclick = async () => {
        try {
          const data = await invoke('backup_export');
          const area = $('backup-json-area');
          if (area) area.value = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
          setStatus('settings-status', 'Local backup exported.');
          showSnackbar('Local backup exported.');
        } catch (error) {
          notifyError('settings-status', `Backup export failed: ${String(error)}`);
        }
      };
    }
    const importBtn = $('backup-import-btn');
    if (importBtn) {
      importBtn.onclick = async () => {
        const area = $('backup-json-area');
        const json = area ? area.value.trim() : '';
        if (!json) {
          notifyError('settings-status', 'Paste backup JSON before importing.');
          return;
        }
        try {
          await invoke('backup_import', { json });
          await loadSettingsAndFx();
          setStatus('settings-status', 'Backup restored successfully.');
          showSnackbar('Backup restored successfully.');
        } catch (error) {
          notifyError('settings-status', `Backup import failed: ${String(error)}`);
        }
      };
    }

    // Snackbar dismiss & keyboard tablist navigation & scrolled top-bar elevation
    const snackbarDismiss = $('snackbar-dismiss');
    if (snackbarDismiss) {
      snackbarDismiss.onclick = () => {
        const bar = $('app-snackbar');
        if (bar) bar.hidden = true;
        if (snackbarTimer !== null && typeof clearTimeout === 'function') {
          clearTimeout(snackbarTimer);
          snackbarTimer = null;
        }
      };
    }

    bindTablistKeyboard($('library-tabs'));
    if (typeof document.querySelectorAll === 'function') {
      for (const tablist of Array.from(document.querySelectorAll('[role="tablist"]'))) {
        if (tablist !== $('library-tabs')) bindTablistKeyboard(tablist);
      }
    }

    const bindScrollHoverGuard = (el) => {
      if (!el || typeof el.addEventListener !== 'function') return;
      let timer = null;
      let scrolling = false;
      el.addEventListener('scroll', () => {
        if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') return;
        if (!scrolling) {
          scrolling = true;
          el.classList?.add?.('is-scrolling-pane');
        }
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          scrolling = false;
          el.classList?.remove?.('is-scrolling-pane');
        }, 120);
      }, { passive: true });
    };

    if (typeof document.querySelector === 'function') {
      bindScrollHoverGuard(document.querySelector('.settings-panes'));
      bindScrollHoverGuard(document.querySelector('.history-window-scroll'));
    }
    bindScrollHoverGuard($('lyrics-synced'));
    bindScrollHoverGuard($('sheet-queue-list'));
    bindScrollHoverGuard($('queue-list'));

    if (typeof document.querySelector === 'function' && typeof window.addEventListener === 'function') {
      const topBar = document.querySelector('.top-bar');
      let lastScrolled = null;
      let scrollingActive = false;
      let scrollIdleTimer = null;
      const syncScroll = () => {
        if (typeof setTimeout === 'function' && typeof clearTimeout === 'function') {
          if (!scrollingActive) {
            scrollingActive = true;
            document.body?.classList?.add?.('is-scrolling');
          }
          if (scrollIdleTimer !== null) clearTimeout(scrollIdleTimer);
          scrollIdleTimer = setTimeout(() => {
            scrollIdleTimer = null;
            scrollingActive = false;
            document.body?.classList?.remove?.('is-scrolling');
          }, 120);
        }
        if (topBar && topBar.classList) {
          const next = (window.scrollY || 0) > 0;
          if (next !== lastScrolled) {
            lastScrolled = next;
            topBar.classList.toggle('top-bar--scrolled', next);
          }
        }
      };
      window.addEventListener('scroll', syncScroll, { passive: true });
      if (topBar && topBar.classList) {
        const initScrolled = (window.scrollY || 0) > 0;
        lastScrolled = initScrolled;
        topBar.classList.toggle('top-bar--scrolled', initScrolled);
      }
    }

    const sheetDialog = $('now-playing-sheet');
    if (sheetDialog && typeof sheetDialog.addEventListener === 'function') {
      sheetDialog.addEventListener('keydown', (event) => {
        if (!event || event.key !== 'Tab' || !sheetDialog.open) return;
        let nodes = [];
        try {
          nodes = Array.from(sheetDialog.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
        } catch (_) { return; }
        if (!nodes.length) return;
        const active = document.activeElement;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (event.shiftKey && (active === first || !sheetDialog.contains?.(active))) {
          event.preventDefault?.();
          last.focus?.();
        } else if (!event.shiftKey && (active === last || !sheetDialog.contains?.(active))) {
          event.preventDefault?.();
          first.focus?.();
        }
      });

      let sheetSwipe = null;
      const isSheetDragBlockedTarget = (target) => {
        let node = target;
        while (node && node !== sheetDialog) {
          const tag = String(node.tagName || '').toUpperCase();
          if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
          node = node.parentNode || null;
        }
        return false;
      };
      const isScrollableListScrolled = (target) => {
        const lists = [$('lyrics-synced'), $('lyrics-plain'), $('sheet-queue-list')];
        for (const list of lists) {
          if (list && !list.hidden && isNodeInside(list, target) && (Number(list.scrollTop) || 0) > 0) {
            return true;
          }
        }
        return false;
      };
      sheetDialog.addEventListener('touchstart', (event) => {
        if (!sheetDialog.open) return;
        const touch = event?.touches?.[0];
        if (!touch) return;
        if (isSheetDragBlockedTarget(event.target) || isScrollableListScrolled(event.target)) {
          sheetSwipe = null;
          return;
        }
        sheetSwipe = {
          startX: touch.clientX,
          startY: touch.clientY,
          lastX: touch.clientX,
          lastY: touch.clientY,
          dragging: false,
        };
      }, { passive: true });
      sheetDialog.addEventListener('touchmove', (event) => {
        if (!sheetSwipe || !sheetDialog.open) return;
        const touch = event?.touches?.[0];
        if (!touch) return;
        sheetSwipe.lastX = touch.clientX;
        sheetSwipe.lastY = touch.clientY;
        const dx = touch.clientX - sheetSwipe.startX;
        const dy = touch.clientY - sheetSwipe.startY;
        if (!sheetSwipe.dragging && dy > 12 && dy > Math.abs(dx) * 1.2) {
          sheetSwipe.dragging = true;
          setElementClass(sheetDialog, 'sheet-dragging', true);
        }
        if (sheetSwipe.dragging) {
          const clampedY = Math.max(0, Math.min(260, Math.round(dy)));
          sheetDialog.style?.setProperty?.('--sheet-drag-y', `${clampedY}px`);
        }
      }, { passive: true });
      const endSheetSwipe = (commit) => {
        if (!sheetSwipe) return;
        const dx = sheetSwipe.lastX - sheetSwipe.startX;
        const dy = sheetSwipe.lastY - sheetSwipe.startY;
        sheetSwipe = null;
        setElementClass(sheetDialog, 'sheet-dragging', false);
        sheetDialog.style?.removeProperty?.('--sheet-drag-y');
        if (commit) handleSheetSwipeGesture(dx, dy);
      };
      sheetDialog.addEventListener('touchend', () => endSheetSwipe(true), { passive: true });
      sheetDialog.addEventListener('touchcancel', () => endSheetSwipe(false), { passive: true });
    }

    const musicPlayerEl = $('music-player');
    if (musicPlayerEl && typeof musicPlayerEl.addEventListener === 'function') {
      let miniSwipe = null;
      musicPlayerEl.addEventListener('touchstart', (event) => {
        const touch = event?.touches?.[0];
        if (!touch) return;
        if (isEditableTarget(event.target)) {
          miniSwipe = null;
          return;
        }
        miniSwipe = {
          startX: touch.clientX,
          startY: touch.clientY,
          lastX: touch.clientX,
          lastY: touch.clientY,
        };
      }, { passive: true });
      musicPlayerEl.addEventListener('touchmove', (event) => {
        if (!miniSwipe) return;
        const touch = event?.touches?.[0];
        if (!touch) return;
        miniSwipe.lastX = touch.clientX;
        miniSwipe.lastY = touch.clientY;
      }, { passive: true });
      musicPlayerEl.addEventListener('touchend', () => {
        if (!miniSwipe) return;
        const dx = miniSwipe.lastX - miniSwipe.startX;
        const dy = miniSwipe.lastY - miniSwipe.startY;
        miniSwipe = null;
        handleMiniPlayerSwipeGesture(dx, dy);
      }, { passive: true });
      musicPlayerEl.addEventListener('touchcancel', () => { miniSwipe = null; }, { passive: true });
    }

    // Global events
    document.addEventListener('keydown', handleKeydown);
    const handleOutsideCtx = (event) => {
      const target = event && event.target;
      const menu = $('track-context-menu');
      if (menu && !menu.hidden && !isNodeInside(menu, target)) {
        closeTrackContextMenu();
      }
    };
    const handleOutsideQueue = (event) => {
      if (!queueDrawerOpen) return;
      const target = event && event.target;
      const drawer = $('view-queue');
      const toggleBtn = $('player-queue-btn');
      const menu = $('track-context-menu');
      if (drawer && isNodeInside(drawer, target)) return;
      if (toggleBtn && isNodeInside(toggleBtn, target)) return;
      if (menu && !menu.hidden && isNodeInside(menu, target)) return;
      toggleQueueDrawer(false);
    };
    document.addEventListener('pointerdown', handleOutsideCtx);
    document.addEventListener('pointerdown', handleOutsideQueue);
    document.addEventListener('click', handleOutsideCtx);
    window.addEventListener('blur', closeTrackContextMenu);
    window.addEventListener('resize', closeTrackContextMenu);
    document.addEventListener('visibilitychange', manageSleepPolling);
    document.addEventListener('visibilitychange', syncCoverMotion);
    window.addEventListener('pagehide', () => {
      if (sleepPollTimer !== null) clearInterval(sleepPollTimer);
    });

    const syncAccountChrome = () => {
      const welcomeEl = $('welcome-section');
      if (welcomeEl) welcomeEl.hidden = canBrowse();
      const pill = $('account-pill');
      if (pill) pill.textContent = connected ? 'Signed in' : (guest ? 'Guest · Sign in' : 'Sign in');
      const settingsAccBadge = $('settings-account-badge');
      if (settingsAccBadge) {
        settingsAccBadge.textContent = connected ? 'Signed in' : (guest ? 'Guest' : 'Signed out');
      }
      const settingsAccStatus = $('settings-account-status');
      if (settingsAccStatus) {
        settingsAccStatus.textContent = connected
          ? 'Signed in with Google. Your YouTube Music playlists, liked songs, uploads, and podcasts are synced.'
          : (guest ? 'Browsing in Guest Mode. Sign in to sync your YouTube Music library.' : 'Not signed in.');
      }
      const settingsAccBtn = $('settings-sign-in');
      if (settingsAccBtn) settingsAccBtn.hidden = connected;
      const settingsSignOutBtn = $('settings-sign-out');
      if (settingsSignOutBtn) settingsSignOutBtn.hidden = !connected;
      const homeSignedIn = $('home-signed-in');
      if (homeSignedIn) homeSignedIn.hidden = !canBrowse();
    };

    window.addEventListener('kyuutube-account', (event) => {
      const detail = (event && event.detail) || {};
      const wasConnected = connected;
      connected = Boolean(detail.connected);
      guest = Boolean(detail.guest);
      loadedHomeKey = null;
      loadedLibKey = null;
      if (connected && !wasConnected && !userPickedLibTab) {
        activeLibTab = 'likes';
        updateSelectedGroup('library-tabs', 'libTab', 'likes');
      } else if (!connected && activeLibTab !== 'local' && !userPickedLibTab) {
        activeLibTab = 'local';
        updateSelectedGroup('library-tabs', 'libTab', 'local');
      }
      syncAccountChrome();
      if (!canBrowse()) {
        showDetailPane(false);
        const sections = $('home-sections');
        if (sections) sections.replaceChildren();
      } else if (activeView === 'home') {
        loadHomeFeed();
      }
      if (activeView === 'library') {
        loadLibraryTab();
      }
    });

    syncAccountChrome();

    window.addEventListener('kyuutube-playback', (event) => {
      const detail = event && event.detail;
      if (!detail) return;
      if (detail.active === false || !detail.track) {
        lastCountedTrackId = null;
      } else if (detail.track && detail.track.id && detail.track.id !== lastCountedTrackId) {
        lastCountedTrackId = detail.track.id;
        trackPlayCounts.set(detail.track.id, (trackPlayCounts.get(detail.track.id) || 0) + 1);
      }
      const playbackTrackChanged = Boolean(detail.track && detail.track.id !== lastPlaybackTrackId);
      lastPlaybackTrackId = (detail.active === false || !detail.track) ? null : detail.track.id;
      const lyricsTrackChanged = Boolean(playbackTrackChanged || (detail.track && detail.track.id !== lyricsTrackId));
      if (playbackTrackChanged && detail.track && detail.track.id !== lyricsTrackId) {
        lyricsTrackId = null;
        lyricsLoadedTrackId = null;
        lastActiveLyricIdx = -1;
        lyricsUserScrollUntil = 0;
      }
      const resolvedUrl = detail.track && (artworkCache.get(detail.track.id) || detail.track.thumbnail_url);
      syncAppBgArt(resolvedUrl);
      if (
        settingsState.dynamic_colors &&
        detail.track &&
        (playbackTrackChanged || (resolvedUrl && resolvedUrl !== dynamicAccentResolvedUrl && resolvedUrl !== dynamicColorInFlightUrl))
      ) {
        updateDynamicColorsForTrack(detail.track, resolvedUrl);
      }
      syncSheetPlayback(detail);
      highlightSyncedLyric(detail.position_seconds);
      if (playbackTrackChanged && detail.track) {
        orchestrateTrackMediaLoad(detail.track, detail);
      } else if (lyricsTrackChanged && detail.track) {
        const sheetDialog = $('now-playing-sheet');
        if (sheetDialog && sheetDialog.open) {
          loadSheetLyrics(detail.track, detail);
        }
      }
    });

    window.addEventListener('kyuutube-track-eof', async (event) => {
      const finishedTrack = event && event.detail && event.detail.track;
      try {
        const nextTrack = await invoke('play_next');
        await loadQueue();
        if (nextTrack && nextTrack.id) {
          await playTrack(nextTrack);
          return;
        }
      } catch (_) { /* Fall through to autoplay_related check. */ }
      if (settingsState.autoplay_related && queueData.repeat === 'off' && finishedTrack && finishedTrack.id) {
        try {
          const related = await invoke('get_related', { videoId: finishedTrack.id });
          if (Array.isArray(related) && related.length > 0) {
            await playTrackList(related, 0);
          }
        } catch (_) { /* Ignore if related tracks unavailable. */ }
      }
    });

    const listenFn = window.__TAURI__?.event?.listen;
    if (typeof listenFn === 'function') {
      Promise.resolve(listenFn('download-progress', (event) => {
        const p = (event && event.payload) || {};
        const id = p.id || '';
        const job = downloadJobs.get(id);
        const pctNum = typeof p.percent === 'number' && Number.isFinite(p.percent)
          ? Math.max(0, Math.min(100, Math.round(p.percent)))
          : null;
        const label = p.file_name || (job && job.title) || id || 'track';
        if (p.status === 'complete' || p.status === 'completed') {
          downloadJobs.delete(id);
          syncDownloadButtons();
          const msg = p.file_name
            ? `Saved to Downloads\\Kokis Player\\${p.file_name}`
            : `Saved "${label}" for offline playback.`;
          setStatus('downloads-status-msg', msg);
          setStatus('music-status', msg);
          showSnackbar(msg);
          if (activeView === 'downloads') loadDownloads();
          else if (lastDownloadsOverview) renderDownloads(lastDownloadsOverview);
        } else if (p.status === 'error' || p.status === 'failed') {
          downloadJobs.delete(id);
          syncDownloadButtons();
          if (activeView === 'downloads' && lastDownloadsOverview) renderDownloads(lastDownloadsOverview);
        } else {
          if (job) {
            job.percent = pctNum;
            job.downloaded = Number(p.downloaded_bytes) || 0;
            job.total = p.total_bytes;
          }
          const pct = pctNum !== null ? `${pctNum}%` : '';
          const msg = pct
            ? `Downloading ${label}… ${pct}`
            : `Downloading ${label}… ${formatBytes(p.downloaded_bytes || 0)}`;
          setStatus('downloads-status-msg', msg);
          if (activeView === 'downloads' && lastDownloadsOverview) renderDownloads(lastDownloadsOverview);
        }
      })).catch(() => { /* Event listener optional in environments without Tauri events. */ });

      Promise.resolve(listenFn('kokis-audio://remote-action', (event) => {
        handleRemoteAudioAction(event && event.payload);
      })).catch(() => { /* Remote audio events optional outside mobile plugin runtime. */ });

      Promise.resolve(listenFn('kokis-platform://appearance-changed', (event) => {
        applySystemAppearance(event && event.payload);
      })).catch(() => { /* Platform appearance events optional outside mobile plugin runtime. */ });

      Promise.resolve(listenFn('kokis-platform://back-requested', () => {
        handleMobileBackNavigation();
      })).catch(() => { /* Predictive back events optional outside mobile plugin runtime. */ });

      Promise.resolve(listenFn('kokis-platform://automotive-play', (event) => {
        handleAutomotivePlay(event && event.payload);
      })).catch(() => { /* Automotive events optional outside mobile plugin runtime. */ });
    }
  }

  async function handleRemoteAudioAction(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const action = typeof payload.action === 'string' ? payload.action.trim().toLowerCase() : '';
    if (!action) return false;
    const player = window.__KYUUTUBE_PLAYER__;
    const playerState = player && typeof player.getState === 'function' ? player.getState() : null;

    try {
      if (action === 'play' || action === 'pause') {
        const nextPaused = action === 'pause';
        if (
          playerState &&
          playerState.active &&
          !playerState.busy &&
          Boolean(playerState.paused) !== nextPaused &&
          typeof player.togglePlayPause === 'function'
        ) {
          await player.togglePlayPause();
        } else {
          await invoke('pause', { paused: nextPaused });
          const isPlaying = Boolean(playerState && playerState.active && !nextPaused);
          setSvgHidden($('play-icon'), !nextPaused);
          setSvgHidden($('pause-icon'), nextPaused);
          const playBtn = $('play-pause');
          if (playBtn) {
            const label = nextPaused ? 'Play' : 'Pause';
            playBtn.setAttribute?.('aria-label', label);
            playBtn.setAttribute?.('title', label);
            playBtn.setAttribute?.('aria-pressed', String(isPlaying));
            playBtn.setAttribute?.('data-playing', String(isPlaying));
            if (playBtn.dataset) playBtn.dataset.playing = String(isPlaying);
          }
          syncSheetPlayback({
            ...(playerState || {}),
            paused: nextPaused,
          });
        }
        return true;
      }
      if (action === 'toggle') {
        if (player && typeof player.togglePlayPause === 'function') {
          await player.togglePlayPause();
          return true;
        }
        return false;
      }
      if (action === 'next') {
        await stepQueue('next');
        return true;
      }
      if (action === 'previous') {
        await stepQueue('prev');
        return true;
      }
      if (action === 'seek') {
        const rawPos = payload.positionSeconds !== undefined ? payload.positionSeconds : payload.position_seconds;
        if (typeof rawPos !== 'number' || !Number.isFinite(rawPos) || rawPos < 0) {
          return false;
        }
        await invoke('seek', { seconds: rawPos });
        if (playerState) {
          syncSheetPlayback({
            ...playerState,
            lastSnapshot: { ...(playerState.lastSnapshot || {}), position_seconds: rawPos },
            position_seconds: rawPos,
          });
        }
        return true;
      }
      if (action === 'stop') {
        if (playerState && playerState.active && typeof player.stop === 'function') {
          await player.stop();
        } else {
          await invoke('stop_music');
        }
        return true;
      }
    } catch (_) {
      return false;
    }
    return false;
  }

  const VALID_DESIGNS = new Set(['material3', 'liquid-glass']);
  const VALID_HAPTIC_STYLES = new Set(['light', 'medium', 'heavy', 'selection', 'success', 'warning', 'error']);
  const DESIGN_OVERRIDE_KEY = 'kokis.designOverride';
  const THEME_EXPLICIT_KEY = 'kokis.themeExplicit';

  function isThemeExplicitlySet() {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem(THEME_EXPLICIT_KEY) === '1';
      }
    } catch (_) { /* Storage unavailable. */ }
    return false;
  }

  function getSystemColorSchemeTheme() {
    try {
      if (typeof window.matchMedia === 'function') {
        if (window.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
        if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
      }
    } catch (_) { /* matchMedia unavailable. */ }
    return null;
  }

  function resolveIosSystemTheme() {
    if (lastSystemAppearance && typeof lastSystemAppearance === 'object') {
      const dm = lastSystemAppearance.darkMode !== undefined
        ? lastSystemAppearance.darkMode
        : lastSystemAppearance.dark_mode;
      if (typeof dm === 'boolean') return dm ? 'dark' : 'light';
    }
    return getSystemColorSchemeTheme();
  }

  function normalizePlatformOs(rawOs) {
    const os = String(rawOs || '').trim().toLowerCase();
    if (os === 'ios' || os === 'ipados') return 'ios';
    if (os === 'android') return 'android';
    if (os === 'windows' || os === 'macos' || os === 'linux') return os;
    return 'desktop';
  }

  function getCurrentPlatform() {
    const dsPlatform = document.documentElement?.dataset?.platform;
    if (dsPlatform) return normalizePlatformOs(dsPlatform);
    return normalizePlatformOs(lastPlatformInfo && lastPlatformInfo.os);
  }

  function isMobilePlatform() {
    const p = getCurrentPlatform();
    return p === 'android' || p === 'ios';
  }

  function getStoredDesignPreference() {
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = String(localStorage.getItem(DESIGN_OVERRIDE_KEY) || '').trim().toLowerCase();
        if (VALID_DESIGNS.has(stored)) return stored;
      }
    } catch (_) { /* Storage unavailable. */ }
    return 'auto';
  }

  function triggerHaptic(style = 'selection') {
    if (!isMobilePlatform()) return;
    const normalized = typeof style === 'string' && VALID_HAPTIC_STYLES.has(style.trim().toLowerCase())
      ? style.trim().toLowerCase()
      : 'selection';
    try {
      Promise.resolve(invoke('platform_haptic', { style: normalized })).catch(() => {});
    } catch (_) { /* Haptics optional outside mobile plugin runtime. */ }
  }

  function syncSystemBars(darkIcons) {
    if (!isMobilePlatform()) return;
    const flag = Boolean(darkIcons);
    const key = `${getCurrentPlatform()}|${flag ? 1 : 0}`;
    if (key === lastSystemBarsKey) return;
    lastSystemBarsKey = key;
    try {
      Promise.resolve(invoke('platform_set_system_bars', { darkIcons: flag })).catch(() => {});
    } catch (_) { /* System bars control optional outside mobile runtime. */ }
  }

  function parseHexColor(hex) {
    if (typeof hex !== 'string') return null;
    const match = hex.trim().match(/^#?([0-9a-fA-F]{6})$/);
    if (!match) return null;
    const num = parseInt(match[1], 16);
    return {
      r: (num >> 16) & 255,
      g: (num >> 8) & 255,
      b: num & 255,
    };
  }

  function setNativeGlassAttr(enabled) {
    const docEl = document.documentElement;
    if (!docEl) return;
    if (enabled) {
      if (docEl.dataset) docEl.dataset.nativeGlass = 'true';
      docEl.setAttribute?.('data-native-glass', 'true');
    } else {
      if (docEl.dataset) delete docEl.dataset.nativeGlass;
      docEl.removeAttribute?.('data-native-glass');
    }
  }

  async function syncNativeLiquidGlass(force = false) {
    const platform = getCurrentPlatform();
    const design = document.documentElement?.dataset?.design || 'material3';
    if (platform !== 'ios') {
      lastNativeGlassKey = '';
      setNativeGlassAttr(false);
      return null;
    }
    const wantEnabled = Boolean(
      design === 'liquid-glass' &&
      !systemReducedTransparency &&
      settingsState.blur_intensity !== 'off' &&
      settingsState.contrast !== 'high',
    );
    const key = `${design}|${wantEnabled ? 1 : 0}`;
    if (!force && key === lastNativeGlassKey) return null;
    lastNativeGlassKey = key;
    try {
      const res = await invoke('platform_configure_liquid_glass', {
        enabled: wantEnabled,
        style: 'regular',
        bottomInsetPx: 144,
      });
      const applied = Boolean(wantEnabled && res && res.applied === true);
      setNativeGlassAttr(applied);
      return res || { applied };
    } catch (_) {
      setNativeGlassAttr(false);
      return null;
    }
  }

  async function applySystemAppearance(appearance) {
    if (!appearance || typeof appearance !== 'object') return null;
    lastSystemAppearance = { ...appearance };

    const rawScale = appearance.dynamicTypeScale !== undefined
      ? appearance.dynamicTypeScale
      : appearance.dynamic_type_scale;
    if (typeof rawScale === 'number' && Number.isFinite(rawScale) && rawScale > 0) {
      const clamped = Math.round(Math.max(0.85, Math.min(1.5, rawScale)) * 1000) / 1000;
      document.documentElement?.style?.setProperty?.('--kyuu-dynamic-type-scale', String(clamped));
    }

    const rawReduced = appearance.reducedTransparency !== undefined
      ? appearance.reducedTransparency
      : appearance.reduced_transparency;
    if (typeof rawReduced === 'boolean') {
      systemReducedTransparency = rawReduced;
    } else {
      try {
        systemReducedTransparency = Boolean(
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-transparency: reduce)').matches,
        );
      } catch (_) {
        systemReducedTransparency = false;
      }
    }

    const platform = getCurrentPlatform();
    const rawDarkMode = appearance.darkMode !== undefined
      ? appearance.darkMode
      : appearance.dark_mode;
    if (platform === 'ios' && typeof rawDarkMode === 'boolean' && !isThemeExplicitlySet()) {
      const nextTheme = rawDarkMode ? 'dark' : 'light';
      settingsState.theme = nextTheme;
      applyThemeTokens();
      syncSystemBars(settingsState.theme === 'light');
    }

    const rawSeed = appearance.materialYouSeedHex !== undefined
      ? appearance.materialYouSeedHex
      : appearance.material_you_seed_hex;
    if (platform === 'android' && typeof rawSeed === 'string') {
      const rgb = parseHexColor(rawSeed);
      if (rgb) {
        const oklch = rgbToOklch(rgb.r, rgb.g, rgb.b);
        const hue = ((Math.round(oklch.h) % 360) + 360) % 360;
        materialYouAccent = {
          hue,
          palette: nearestPaletteForHue(hue),
          seedHex: `#${rawSeed.trim().replace(/^#/, '').toLowerCase()}`,
        };
      } else {
        materialYouAccent = null;
      }
      if (settingsState.dynamic_colors && !dynamicAccentState) {
        applyThemeTokens();
      }
    } else if (rawSeed === null) {
      materialYouAccent = null;
      if (platform === 'android' && settingsState.dynamic_colors && !dynamicAccentState) {
        applyThemeTokens();
      }
    }

    if (platform === 'ios') {
      return await syncNativeLiquidGlass(true);
    }
    setNativeGlassAttr(false);
    return null;
  }

  function applyPlatformDesign(info) {
    const prevPlatform = document.documentElement?.dataset?.platform || '';
    if (info && typeof info === 'object') {
      lastPlatformInfo = { ...lastPlatformInfo, ...info };
    }
    const os = normalizePlatformOs(info && info.os);
    const docEl = document.documentElement;
    if (docEl && docEl.dataset) docEl.dataset.platform = os;
    docEl?.setAttribute?.('data-platform', os);

    const storedPref = getStoredDesignPreference();
    const override = storedPref === 'auto' ? '' : storedPref;

    const rawDefault = info && typeof info.default_design === 'string'
      ? info.default_design.trim().toLowerCase()
      : '';
    const fallbackDesign = os === 'ios' ? 'liquid-glass' : 'material3';
    const design = override || (VALID_DESIGNS.has(rawDefault) ? rawDefault : fallbackDesign);

    if (docEl && docEl.dataset) docEl.dataset.design = design;
    docEl?.setAttribute?.('data-design', design);
    updatePressedGroup('design-system-group', 'designChoice', override || 'auto');

    if (prevPlatform !== os) {
      lastSystemBarsKey = '';
      lastCanGoBack = null;
      lastNativeGlassKey = '';
    }
    if (os !== 'ios') {
      setNativeGlassAttr(false);
    } else if (design !== 'liquid-glass') {
      syncNativeLiquidGlass(false);
    }
    window.LiquidGlassRefraction?.refresh?.();
    return { platform: os, design };
  }

  function setDesignPreference(choice) {
    const raw = String(choice || '').trim().toLowerCase();
    const normalized = VALID_DESIGNS.has(raw) ? raw : 'auto';
    try {
      if (typeof localStorage !== 'undefined') {
        if (normalized === 'auto') {
          if (typeof localStorage.removeItem === 'function') {
            localStorage.removeItem(DESIGN_OVERRIDE_KEY);
          } else {
            localStorage.setItem(DESIGN_OVERRIDE_KEY, '');
          }
        } else {
          localStorage.setItem(DESIGN_OVERRIDE_KEY, normalized);
        }
      }
    } catch (_) { /* Storage unavailable. */ }

    const result = applyPlatformDesign(lastPlatformInfo);
    if (getCurrentPlatform() === 'ios') {
      syncNativeLiquidGlass(true);
    }
    triggerHaptic('selection');
    return { preference: normalized, ...result };
  }

  function computeCanGoBack() {
    const ctxMenu = $('track-context-menu');
    if (ctxMenu && !ctxMenu.hidden) return true;
    if (isSettingsWindowOpen()) return true;
    if (isHistoryWindowOpen()) return true;
    const aboutDialog = $('about-dialog');
    if (aboutDialog && aboutDialog.open === true) return true;
    const pickerDialog = $('playlist-picker-dialog');
    if (pickerDialog && pickerDialog.open === true) return true;
    if (sheetQueueOpen) return true;
    if (sheetLyricsFocus) return true;
    if (sheetCoverFullscreen) return true;
    const sheetDialog = $('now-playing-sheet');
    if (sheetDialog && sheetDialog.open && !sheetDialog.classList?.contains?.('is-closing')) return true;
    if (queueDrawerOpen) return true;
    const detailView = $('detail-view');
    if (activeView === 'home' && detailView && !detailView.hidden) return true;
    if (activeView !== 'home') return true;
    return false;
  }

  function syncCanGoBack() {
    const canGoBack = computeCanGoBack();
    if (!isMobilePlatform()) return canGoBack;
    if (lastCanGoBack === canGoBack) return canGoBack;
    lastCanGoBack = canGoBack;
    try {
      Promise.resolve(invoke('platform_set_can_go_back', { canGoBack })).catch(() => {});
    } catch (_) { /* Native back hook optional outside mobile runtime. */ }
    return canGoBack;
  }

  function handleMobileBackNavigation() {
    const ctxMenu = $('track-context-menu');
    if (ctxMenu && !ctxMenu.hidden) {
      closeTrackContextMenu();
      return true;
    }
    if (isSettingsWindowOpen()) {
      closeSettingsWindow();
      return true;
    }
    if (isHistoryWindowOpen()) {
      closeHistoryWindow();
      return true;
    }
    const aboutDialog = $('about-dialog');
    if (aboutDialog && aboutDialog.open === true) {
      aboutDialog.close?.();
      syncCanGoBack();
      return true;
    }
    const pickerDialog = $('playlist-picker-dialog');
    if (pickerDialog && pickerDialog.open === true) {
      pickerDialog.close?.();
      syncCanGoBack();
      return true;
    }
    if (sheetQueueOpen) {
      toggleSheetQueue(false);
      return true;
    }
    if (sheetLyricsFocus) {
      setSheetLyricsFocus(false);
      return true;
    }
    if (sheetCoverFullscreen) {
      setSheetCoverFullscreen(false);
      return true;
    }
    const sheetDialog = $('now-playing-sheet');
    if (sheetDialog && sheetDialog.open && !sheetDialog.classList?.contains?.('is-closing')) {
      closeNowPlayingSheet();
      return true;
    }
    if (queueDrawerOpen) {
      toggleQueueDrawer(false);
      return true;
    }
    const detailView = $('detail-view');
    if (activeView === 'home' && detailView && !detailView.hidden) {
      const detailBack = $('detail-back');
      if (detailBack && typeof detailBack.onclick === 'function') detailBack.onclick();
      else showDetailPane(false);
      syncCanGoBack();
      return true;
    }
    if (activeView !== 'home') {
      navigateTo('home');
      return true;
    }
    syncCanGoBack();
    return false;
  }

  function evaluateSheetSwipeDismiss(dx, dy) {
    const x = Number(dx);
    const y = Number(dy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    return y >= 88 && y > Math.abs(x) * 1.4;
  }

  function evaluateMiniPlayerSwipe(dx, dy) {
    const x = Number(dx);
    const y = Number(dy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.abs(x) >= 64 && Math.abs(x) > Math.abs(y) * 1.5) {
      return x < 0 ? 'next' : 'previous';
    }
    return null;
  }

  function handleSheetSwipeGesture(dx, dy) {
    if (!evaluateSheetSwipeDismiss(dx, dy)) return false;
    const sheetDialog = $('now-playing-sheet');
    if (!sheetDialog || !sheetDialog.open) return false;
    closeNowPlayingSheet();
    return true;
  }

  async function handleMiniPlayerSwipeGesture(dx, dy) {
    const dir = evaluateMiniPlayerSwipe(dx, dy);
    if (!dir) return null;
    triggerHaptic('selection');
    await stepQueue(dir === 'next' ? 'next' : 'prev');
    return dir;
  }

  async function shareTrackNative(track) {
    if (!track || typeof track !== 'object') return null;
    const id = typeof track.id === 'string' ? track.id.trim() : '';
    if (!YT_ID_RE.test(id)) return null;
    const title = typeof track.title === 'string' && track.title.trim() ? track.title.trim() : 'Unknown title';
    const artist = typeof track.artist === 'string' && track.artist.trim() ? track.artist.trim() : 'Unknown artist';
    const url = `https://music.youtube.com/watch?v=${id}`;
    try {
      return await invoke('platform_share_track', { title, artist, url });
    } catch (_) {
      return null;
    }
  }

  function scheduleAutomotiveSync() {
    if (!isMobilePlatform()) return;
    const fire = () => {
      automotiveSyncTimer = null;
      if (!isMobilePlatform()) return;
      try {
        Promise.resolve(invoke('platform_sync_automotive')).catch(() => {});
      } catch (_) { /* Automotive sync optional outside mobile runtime. */ }
    };
    if (typeof setTimeout === 'function') {
      if (automotiveSyncTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(automotiveSyncTimer);
      }
      automotiveSyncTimer = setTimeout(fire, 250);
    } else {
      fire();
    }
  }

  async function handleAutomotivePlay(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const rawId = typeof payload.mediaId === 'string'
      ? payload.mediaId
      : (typeof payload.media_id === 'string' ? payload.media_id : (typeof payload.id === 'string' ? payload.id : ''));
    const mediaId = rawId.trim();
    const kind = typeof payload.kind === 'string' ? payload.kind.trim().toLowerCase() : '';
    if (!mediaId) return false;

    if (kind === 'playlist') {
      let pl = localPlaylists.find((p) => p && p.id === mediaId);
      if (!pl) {
        try {
          const list = await invoke('local_playlists_list');
          if (Array.isArray(list)) {
            localPlaylists = list;
            pl = localPlaylists.find((p) => p && p.id === mediaId);
          }
        } catch (_) { /* Fall back to remote playlist lookup below. */ }
      }
      if (pl && Array.isArray(pl.tracks) && pl.tracks.length > 0) {
        await playTrackList(pl.tracks, 0);
        return true;
      }
      if (PLAYLIST_BROWSE_RE.test(mediaId)) {
        await openAlbumDetail(mediaId, payload.title || 'Playlist', 'playlist');
        if (detailTracks.length > 0) await playTrackList(detailTracks, 0);
        return true;
      }
      return false;
    }

    if (kind === 'album') {
      await openAlbumDetail(mediaId, payload.title || 'Album', 'album');
      if (detailTracks.length > 0) await playTrackList(detailTracks, 0);
      return true;
    }

    let track = queueData.items.find((t) => t && t.id === mediaId) || null;
    if (!track && lastDownloadsOverview && Array.isArray(lastDownloadsOverview.items)) {
      const dlMatch = lastDownloadsOverview.items.find((entry) => ((entry && entry.track) || entry || {}).id === mediaId);
      if (dlMatch) track = dlMatch.track || dlMatch;
    }
    if (!track) {
      for (const pl of localPlaylists) {
        const found = Array.isArray(pl?.tracks) ? pl.tracks.find((t) => t && t.id === mediaId) : null;
        if (found) { track = found; break; }
      }
    }
    if (!track) {
      if (!YT_ID_RE.test(mediaId)) return false;
      track = {
        id: mediaId,
        title: typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : 'Track',
        artist: typeof payload.artist === 'string' ? payload.artist.trim() : '',
      };
    }
    await playTrack(track);
    return true;
  }

  async function detectPlatformDesign() {
    let result;
    try {
      const info = await invoke('get_platform_info');
      result = applyPlatformDesign(info);
    } catch (_) {
      result = applyPlatformDesign({ os: 'desktop', default_design: 'material3' });
    }
    if (result && result.platform === 'ios' && !isThemeExplicitlySet()) {
      const sysTheme = getSystemColorSchemeTheme();
      if (sysTheme && VALID_THEMES.has(sysTheme) && settingsState.theme !== sysTheme) {
        settingsState.theme = sysTheme;
        applyThemeTokens();
      }
    }
    if (isMobilePlatform()) {
      syncSystemBars(settingsState.theme === 'light');
      syncCanGoBack();
      try {
        const appearance = await invoke('platform_system_appearance');
        if (appearance && typeof appearance === 'object') {
          await applySystemAppearance(appearance);
        }
      } catch (_) { /* System appearance optional outside mobile runtime. */ }
    }
    return result;
  }

  window.__KYUUTUBE_NOTIFY__ = showSnackbar;
  window.__KYUUTUBE_CONTEXT_MENU__ = { open: openTrackContextMenu, close: closeTrackContextMenu };

  // Expose testable surface for unit tests without polluting global namespace
  window.__KYUUTUBE_SHELL__ = {
    navigateTo,
    toggleQueueDrawer,
    toggleSheetQueue,
    openNowPlayingSheet,
    closeNowPlayingSheet,
    safeThumbUrl,
    showSnackbar,
    togglePinQuickAccess,
    isPinnedQuickAccess,
    renderQuickAccessDock,
    openTrackContextMenu,
    closeTrackContextMenu,
    reorderQueue,
    getPlaylistTopCovers,
    extractAccentFromRgba,
    renderLyrics,
    highlightSyncedLyric,
    rgbToOklch,
    nearestPaletteForHue,
    setDynamicAccent: (accent) => {
      dynamicAccentState = accent && typeof accent === 'object' ? accent : null;
      applyThemeTokens();
    },
    getActiveView: () => activeView,
    openSettingsWindow,
    closeSettingsWindow,
    selectSettingsTab,
    getActiveSettingsTab: () => activeSettingsTab,
    isSettingsWindowOpen,
    openHistoryWindow,
    closeHistoryWindow,
    isHistoryWindowOpen,
    quantizeShiftValue,
    isQueueDrawerOpen: () => queueDrawerOpen,
    isSheetQueueOpen: () => sheetQueueOpen,
    setSheetLyricsFocus,
    isSheetLyricsFocus: () => sheetLyricsFocus,
    setSheetCoverFullscreen,
    isSheetCoverFullscreen: () => sheetCoverFullscreen,
    applyPlatformDesign,
    setDesignPreference,
    triggerHaptic,
    applySystemAppearance,
    computeCanGoBack,
    syncCanGoBack,
    handleMobileBackNavigation,
    evaluateSheetSwipeDismiss,
    evaluateMiniPlayerSwipe,
    handleSheetSwipeGesture,
    handleMiniPlayerSwipeGesture,
    shareTrackNative,
    handleAutomotivePlay,
    handleRemoteAudioAction,
    getSettings: () => settingsState,
  };

  restoreCachedTheme();
  detectPlatformDesign();
  loadLikedTrackIds();
  bindEvents();
  initShiftSliderSnapping();
  initThemedDropdowns();
  ensureContextMenuBindings($('track-context-menu'));
  loadSettingsAndFx(true);
  loadTrackPlayCounts();
  loadQueue();
  checkMpvRuntime();
})();
