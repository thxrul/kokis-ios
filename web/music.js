// Native Music commands accept IDs, never media URLs or browser credentials.
(() => {
  const invoke = window.__TAURI__.core.invoke;
  const $ = (id) => document.getElementById(id);
  const {
    safeThumbUrl, cachedArtSrc, deriveLowResThumb, makeThumbImg, setSvgHidden,
    createSvgIcon, isYt4x3Thumb, describeError,
  } = window.__KYUUTUBE_UI__;
  const VALID_FILTERS = new Set(['songs', 'albums', 'artists', 'playlists', 'videos']);
  const ICON_PLAY_NEXT = ['M5 5l9 7-9 7V5zM19 5v14'];
  const ICON_QUEUE_ADD = ['M3 6h12M3 10h12M3 14h8M15 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 0v-6l4-1M19 4v6M16 7h6'];
  const ICON_PLAYLIST_ADD = ['M3 6h12M3 11h12M3 16h8M18 11v8M14 15h8'];
  const ICON_DOWNLOAD = ['M12 3v12m0 0l-4-4m4 4l4-4M4 19h16'];
  const ICON_MORE = ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'];
  const thumbGen = new WeakMap();

  let connected = false, guest = false, busy = false, active = false, paused = false, muted = false;
  const canBrowse = () => connected || guest;
  let timer = null, refreshInFlight = 0, refreshGen = 0, epoch = 0, eofHandledForEpoch = -1, streamErrorHandledForEpoch = -1;
  let highPrecisionPoll = false;
  let activeFilter = 'songs';
  let currentTrack = null;
  let lastRenderedPlayKey = '';
  let lastRenderedMute = null;
  let lastRenderedTimeText = '';
  let lastRenderedDurText = '';
  let lastPlayerScrubberPct = '';
  let lastPlayerScrubberPlaying = null;
  let lastSnapshot = { paused: false, position_seconds: 0, duration_seconds: 0, muted: false, eof_reached: false, stream_error: null };
  let trackActionHandler = null;
  const RECENT_SEARCHES_KEY = 'kyuutube.recentSearches';
  const MAX_RECENT_SEARCHES = 10;
  let recentSearches = readRecentSearches();

  const formatTime = (seconds) => {
    const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    return `${Math.floor(safe / 60)}:${String(Math.floor(safe % 60)).padStart(2, '0')}`;
  };

  function mountProgressiveThumb(container, track, fallbackText = '♪') {
    if (!container) return;
    const gen = (thumbGen.get(container) || 0) + 1;
    thumbGen.set(container, gen);
    const rawHigh = track && track.thumbnail_url;
    const highUrl = safeThumbUrl(rawHigh);
    const lowUrl = safeThumbUrl(deriveLowResThumb(highUrl || rawHigh, track && track.id));

    if (!highUrl) {
      if (lowUrl) container.replaceChildren(makeThumbImg(lowUrl, 'is-loaded'));
      else container.textContent = fallbackText;
      return;
    }

    if (typeof Image !== 'function') {
      container.replaceChildren(makeThumbImg(highUrl, 'is-loaded'));
      return;
    }

    let settled = false;
    let lowMounted = false;
    let fallbackTimer = null;

    const clearTimer = () => {
      if (fallbackTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const mountHigh = () => {
      if (settled || thumbGen.get(container) !== gen) return;
      settled = true;
      clearTimer();
      const hi = makeThumbImg(highUrl, lowMounted ? 'art-img-layer' : 'is-loaded');
      if (lowMounted && typeof container.append === 'function') {
        container.append(hi);
        const reveal = () => {
          if (thumbGen.get(container) !== gen) return;
          hi.classList?.add?.('is-loaded');
          const cleanup = () => {
            if (thumbGen.get(container) !== gen) return;
            const imgs = typeof container.querySelectorAll === 'function'
              ? Array.from(container.querySelectorAll('img'))
              : [];
            for (const old of imgs) {
              if (old !== hi && old.parentNode === container) old.remove();
            }
          };
          hi.addEventListener?.('transitionend', cleanup, { once: true });
          if (typeof setTimeout === 'function') setTimeout(cleanup, 320);
        };
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(reveal);
        else reveal();
      } else {
        container.replaceChildren(hi);
      }
    };

    if (lowUrl && lowUrl !== highUrl && typeof setTimeout === 'function') {
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (settled || thumbGen.get(container) !== gen) return;
        lowMounted = true;
        container.replaceChildren(makeThumbImg(lowUrl, 'is-lowres'));
      }, 500);
    }

    const probe = new Image();
    probe.decoding = 'async';
    probe.onload = mountHigh;
    probe.onerror = () => {
      if (settled || thumbGen.get(container) !== gen) return;
      settled = true;
      clearTimer();
      if (lowUrl) container.replaceChildren(makeThumbImg(lowUrl, 'is-loaded'));
      else container.textContent = fallbackText;
    };
    probe.src = highUrl;
  }

  function emitPlayback() {
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('kyuutube-playback', {
        detail: {
          track: currentTrack,
          active,
          paused,
          muted,
          position_seconds: lastSnapshot.position_seconds || 0,
          duration_seconds: lastSnapshot.duration_seconds || 0,
          eof_reached: Boolean(lastSnapshot.eof_reached),
        },
      }));
    }
  }

  function message(error) {
    return describeError(error, 'Couldn’t play music. Please try again.');
  }

  const status = (value, opts = {}) => {
    const el = $('music-status');
    if (el) el.textContent = value;
    if (opts && opts.error && value) {
      window.__KYUUTUBE_NOTIFY__?.(value, { variant: 'error' });
    }
  };

  let artSwapGen = 0;
  let lastArtUrl = '';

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

  function renderArtwork(track) {
    const art = $('playing-art');
    if (!art) return;
    const rawUrl = track && track.thumbnail_url;
    const url = safeThumbUrl(rawUrl) || safeThumbUrl(deriveLowResThumb(rawUrl, track && track.id));
    if (url && url === lastArtUrl && art.children && art.children.length > 0) return;
    lastArtUrl = url;
    const gen = ++artSwapGen;
    if (url && typeof document.createElement === 'function') {
      const mountImg = () => {
        if (gen !== artSwapGen) return;
        const motionNodes = getCoverMotionChildren(art);
        const img = document.createElement('img');
        img.src = cachedArtSrc(url);
        img.alt = '';
        img.decoding = 'async';
        if (typeof window.requestAnimationFrame === 'function' && typeof art.querySelectorAll === 'function' && art.children && art.children.length > 0) {
          img.className = isYt4x3Thumb(url) ? 'art-img-layer yt-4x3-crop' : 'art-img-layer';
          const prevImgs = Array.from(art.querySelectorAll('img'));
          art.append(img);
          for (const mv of motionNodes) art.append(mv);
          window.requestAnimationFrame(() => {
            if (gen !== artSwapGen) return;
            img.classList?.add?.('is-loaded');
          });
          let cleaned = false;
          const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            for (const old of prevImgs) {
              if (old !== img && old.parentNode === art) old.remove();
            }
          };
          img.addEventListener?.('transitionend', cleanup, { once: true });
          if (typeof setTimeout === 'function') setTimeout(cleanup, 320);
        } else {
          if (isYt4x3Thumb(url)) img.className = 'yt-4x3-crop';
          art.replaceChildren(img, ...motionNodes);
        }
      };
      if (typeof Image === 'function' && art.children && art.children.length > 0) {
        const probe = new Image();
        probe.decoding = 'async';
        probe.onload = mountImg;
        probe.onerror = () => {};
        probe.src = url;
      } else {
        mountImg();
      }
    } else {
      const motionNodes = getCoverMotionChildren(art);
      art.textContent = '♪';
      for (const mv of motionNodes) art.append?.(mv);
    }
  }

  function renderPlayPause() {
    const isPlaying = Boolean(active && !paused);
    const key = `${isPlaying ? 1 : 0}|${paused ? 1 : 0}`;
    if (key === lastRenderedPlayKey) return;
    lastRenderedPlayKey = key;
    const btn = $('play-pause');
    const playIcon = $('play-icon');
    const pauseIcon = $('pause-icon');
    setSvgHidden(playIcon, !paused);
    setSvgHidden(pauseIcon, paused);
    if (btn) {
      const label = paused ? 'Play' : 'Pause';
      btn.setAttribute?.('aria-label', label);
      btn.setAttribute?.('title', label);
      btn.setAttribute?.('aria-pressed', String(isPlaying));
      btn.setAttribute?.('data-playing', String(isPlaying));
      if (btn.dataset) btn.dataset.playing = String(isPlaying);
    }
  }

  function renderMute() {
    if (muted === lastRenderedMute) return;
    lastRenderedMute = muted;
    const btn = $('mute-music');
    const onIcon = $('mute-icon-on');
    const offIcon = $('mute-icon-off');
    setSvgHidden(onIcon, muted);
    setSvgHidden(offIcon, !muted);
    if (btn) {
      const label = muted ? 'Unmute' : 'Mute';
      btn.setAttribute?.('aria-pressed', String(muted));
      btn.setAttribute?.('aria-label', label);
      btn.setAttribute?.('title', label);
    }
  }

  function syncPlayerScrubber(pos, dur) {
    const scrubber = $('player-scrubber');
    if (!scrubber) return;
    const sheetOpen = Boolean(document.body?.classList?.contains?.('sheet-open'));
    const isPlaying = Boolean(active && !paused && !document.hidden && !sheetOpen);
    if (isPlaying !== lastPlayerScrubberPlaying) {
      lastPlayerScrubberPlaying = isPlaying;
      if (scrubber.dataset) scrubber.dataset.playing = String(isPlaying);
      scrubber.setAttribute?.('data-playing', String(isPlaying));
    }
    if (sheetOpen) return;
    const pctStr = `${(dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0).toFixed(2)}%`;
    if (pctStr !== lastPlayerScrubberPct) {
      lastPlayerScrubberPct = pctStr;
      scrubber.style?.setProperty?.('--scrubber-pct', pctStr);
    }
  }

  function syncVolumeFill(el) {
    if (!el) return;
    const clamped = Math.max(0, Math.min(100, Number(el.value) || 0));
    const pct = `${clamped}%`;
    el.style?.setProperty?.('--slider-pct', pct);
    el.style?.setProperty?.('--vol-pct', pct);
  }

  function controls() {
    const searchBtn = $('search-music');
    const queryInput = $('music-query');
    const playPauseBtn = $('play-pause');
    const seekInput = $('track-seek');
    const volumeInput = $('track-volume');
    const muteBtn = $('mute-music');
    const prevBtn = $('prev-track');
    const nextBtn = $('next-track');
    const dlBtn = $('download-current');
    const expandBtn = $('expand-player');
    const playingArtBtn = $('playing-art');
    const playingTitleBtn = $('playing-title');

    if (searchBtn) searchBtn.disabled = busy || !canBrowse();
    if (queryInput) queryInput.disabled = busy || !canBrowse();
    if (playPauseBtn) playPauseBtn.disabled = busy || !active;
    if (seekInput) seekInput.disabled = busy || !active;
    if (volumeInput) volumeInput.disabled = busy || !active;
    if (muteBtn) muteBtn.disabled = busy || !active;
    if (prevBtn) prevBtn.disabled = !active && !currentTrack;
    if (nextBtn) nextBtn.disabled = !active && !currentTrack;
    if (dlBtn) dlBtn.disabled = busy || !active || !currentTrack;
    if (expandBtn) expandBtn.disabled = !active || !currentTrack;
    if (playingArtBtn) playingArtBtn.disabled = !currentTrack;
    if (playingTitleBtn) playingTitleBtn.disabled = !currentTrack;
  }

  async function refresh(force = false) {
    if (!active || document.hidden) return;
    if (refreshInFlight > 0 && !force) return;
    refreshInFlight++;
    const current = epoch;
    const myGen = ++refreshGen;
    try {
      const value = await invoke('snapshot');
      if (current !== epoch || myGen !== refreshGen) return;
      lastSnapshot = value || lastSnapshot;
      const wasPaused = paused;
      paused = Boolean(value.paused);
      if (wasPaused !== paused) polling();
      if (typeof value.muted === 'boolean') {
        muted = value.muted;
        renderMute();
      }
      renderPlayPause();
      const pos = Number(value.position_seconds) || 0;
      const dur = Number(value.duration_seconds) || 0;
      const seekInput = $('track-seek');
      if (seekInput) {
        seekInput.max = dur || 1;
        seekInput.value = pos;
      }
      syncPlayerScrubber(pos, dur);
      const timeText = formatTime(pos);
      if (timeText !== lastRenderedTimeText) {
        lastRenderedTimeText = timeText;
        const timeEl = $('track-time');
        if (timeEl) timeEl.textContent = timeText;
      }
      const durText = formatTime(dur);
      if (durText !== lastRenderedDurText) {
        lastRenderedDurText = durText;
        const durEl = $('track-duration');
        if (durEl) durEl.textContent = durText;
      }
      emitPlayback();
      const streamErr = typeof value.stream_error === 'string' ? value.stream_error.trim() : '';
      if (streamErr && streamErrorHandledForEpoch !== current) {
        streamErrorHandledForEpoch = current;
        eofHandledForEpoch = current;
        paused = true;
        renderPlayPause();
        polling();
        status(streamErr, { error: true });
      } else if (value.eof_reached && !streamErr && eofHandledForEpoch !== current) {
        eofHandledForEpoch = current;
        if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('kyuutube-track-eof', { detail: { track: currentTrack } }));
        }
      }
    } catch (_) { /* Startup/stop can briefly make the engine unavailable. */ }
    finally { refreshInFlight = Math.max(0, refreshInFlight - 1); }
  }

  function polling() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    syncPlayerScrubber(lastSnapshot.position_seconds || 0, lastSnapshot.duration_seconds || 0);
    if (active && !paused && !document.hidden) {
      refresh();
      const intervalMs = highPrecisionPoll ? 250 : 1000;
      timer = setInterval(refresh, intervalMs);
    }
  }

  async function play(track, options = {}) {
    if ((!canBrowse() && !options.offline) || !track || !track.id) return false;
    // Allow new track selection/skip to preempt an in-flight load immediately.
    const current = ++epoch;
    busy = true;
    active = false;
    currentTrack = {
      id: track.id,
      title: track.title || 'Unknown title',
      artist: track.artist || 'Unknown artist',
      album: track.album || null,
      duration_text: track.duration_text || null,
      thumbnail_url: safeThumbUrl(track.thumbnail_url) || null,
    };
    controls();
    polling();
    const playerEl = $('music-player');
    if (playerEl) playerEl.hidden = false;
    const titleEl = $('playing-title');
    if (titleEl) titleEl.textContent = currentTrack.title;
    const artistEl = $('playing-artist');
    if (artistEl) artistEl.textContent = currentTrack.artist;
    renderArtwork(currentTrack);
    status('Starting playback…');
    try {
      const playing = await invoke('play_music', { id: track.id });
      if (current !== epoch || (!canBrowse() && !options.offline)) return false;
      currentTrack = {
        ...currentTrack,
        id: playing.id || currentTrack.id,
        title: playing.title || currentTrack.title,
        artist: playing.artist || currentTrack.artist,
        album: playing.album ?? currentTrack.album,
        duration_text: playing.duration_text ?? currentTrack.duration_text,
        thumbnail_url: safeThumbUrl(playing.thumbnail_url) || currentTrack.thumbnail_url,
      };
      if (titleEl) titleEl.textContent = currentTrack.title;
      if (artistEl) artistEl.textContent = currentTrack.artist;
      renderArtwork(currentTrack);
      active = true;
      paused = false;
      renderPlayPause();
      try {
        const volEl = $('track-volume');
        syncVolumeFill(volEl);
        await invoke('volume', { value: Number(volEl ? volEl.value : 70) });
      } catch (_) { /* Keep playback usable if the device temporarily rejects volume. */ }
      if (current !== epoch) return false;
      status('');
      polling();
      emitPlayback();
      return true;
    } catch (error) {
      if (current === epoch) {
        paused = true;
        renderPlayPause();
        emitPlayback();
        status(message(error), { error: true });
      }
      return false;
    } finally {
      if (current === epoch) {
        busy = false;
        controls();
      }
    }
  }

  async function stop() {
    ++epoch;
    ++refreshGen;
    active = false;
    paused = false;
    currentTrack = null;
    polling();
    controls();
    try {
      await invoke('stop_music');
      status('');
    } catch (error) {
      status(message(error), { error: true });
    }
    const playerEl = $('music-player');
    if (playerEl) playerEl.hidden = true;
    emitPlayback();
  }

  async function togglePlayPause() {
    if (!active || busy) return;
    const nextPaused = !paused;
    try {
      await invoke('pause', { paused: nextPaused });
      paused = nextPaused;
      ++refreshGen;
      renderPlayPause();
      emitPlayback();
      polling();
      await refresh(true);
    } catch (error) {
      status(message(error), { error: true });
    }
  }

  async function seekTo(seconds) {
    if (!active || busy) return;
    const seekInput = $('track-seek');
    const maxVal = Number(seekInput ? seekInput.max : 0) || lastSnapshot.duration_seconds || 0;
    const clamped = Math.max(0, maxVal > 0 ? Math.min(seconds, maxVal) : seconds);
    try {
      await invoke('seek', { seconds: clamped });
      await refresh(true);
    } catch (error) {
      status(message(error), { error: true });
    }
  }

  async function setVolume(value) {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    const volEl = $('track-volume');
    if (volEl) {
      volEl.value = String(clamped);
      syncVolumeFill(volEl);
    }
    if (!active) return;
    try {
      await invoke('volume', { value: clamped });
    } catch (error) {
      status(message(error), { error: true });
    }
  }

  async function toggleMute() {
    if (!active || busy) return;
    try {
      const nextMuted = !muted;
      await invoke('set_mute', { muted: nextMuted });
      muted = nextMuted;
      renderMute();
      emitPlayback();
    } catch (error) {
      status(message(error), { error: true });
    }
  }

  function account(detail) {
    if (detail && typeof detail === 'object') {
      connected = Boolean(detail.connected);
      guest = Boolean(detail.guest);
    } else {
      connected = Boolean(detail);
      guest = document.documentElement.dataset.guestMode === 'true';
    }
    const browseable = canBrowse();
    const browserEl = $('music-browser');
    if (browserEl) browserEl.hidden = !browseable;
    const signedOutPrompt = $('search-signed-out');
    if (signedOutPrompt) signedOutPrompt.hidden = browseable;
    if (!browseable) {
      const wasPlaying = active || busy;
      ++epoch;
      active = false;
      currentTrack = null;
      polling();
      const resultsEl = $('music-results');
      if (resultsEl) resultsEl.replaceChildren();
      const queryEl = $('music-query');
      if (queryEl) queryEl.value = '';
      const clearBtn = $('search-clear');
      if (clearBtn) clearBtn.hidden = true;
      const playerEl = $('music-player');
      if (playerEl) playerEl.hidden = true;
      if (wasPlaying) invoke('stop_music').catch(() => {});
      emitPlayback();
    }
    controls();
    renderRecentSearches();
  }

  function readRecentSearches() {
    try {
      const raw = window.localStorage?.getItem(RECENT_SEARCHES_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list)
        ? list.filter((item) => typeof item === 'string' && item.trim()).slice(0, MAX_RECENT_SEARCHES)
        : [];
    } catch (_) {
      return [];
    }
  }

  function persistRecentSearches() {
    try {
      window.localStorage?.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recentSearches));
    } catch (_) { /* Recent searches are optional. */ }
  }

  function renderRecentSearches() {
    const wrap = $('recent-searches');
    const list = $('recent-search-list');
    const queryEl = $('music-query');
    if (!wrap || !list) return;
    const show = canBrowse() && recentSearches.length > 0 && !(queryEl && queryEl.value.trim());
    wrap.hidden = !show;
    if (!show) {
      list.replaceChildren();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const query of recentSearches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip recent-search-chip';
      btn.textContent = query;
      btn.setAttribute?.('aria-label', `Search again: ${query}`);
      btn.onclick = () => {
        if (queryEl) queryEl.value = query;
        renderRecentSearches();
        runSearch();
      };
      frag.append(btn);
    }
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'recent-search-clear';
    clearBtn.textContent = 'Clear';
    clearBtn.onclick = () => {
      recentSearches = [];
      persistRecentSearches();
      renderRecentSearches();
    };
    frag.append(clearBtn);
    list.replaceChildren(frag);
  }

  function rememberSearch(query) {
    const clean = String(query || '').trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    recentSearches = [clean, ...recentSearches.filter((item) => item.toLowerCase() !== low)].slice(0, MAX_RECENT_SEARCHES);
    persistRecentSearches();
  }

  function clearSearch() {
    const queryEl = $('music-query');
    if (queryEl) queryEl.value = '';
    const resultsEl = $('music-results');
    if (resultsEl) resultsEl.replaceChildren();
    const clearBtn = $('search-clear');
    if (clearBtn) clearBtn.hidden = true;
    renderRecentSearches();
    status('');
  }

  async function runSearch() {
    if (!canBrowse() || busy) return;
    const queryEl = $('music-query');
    const query = queryEl ? queryEl.value.trim() : '';
    if (!query) return;
    const current = epoch;
    busy = true;
    controls();
    status('Searching…');
    try {
      const args = activeFilter === 'songs' ? { query } : { query, filter: activeFilter };
      const tracks = await invoke('search_music', args);
      if (current !== epoch || !canBrowse()) return;
      rememberSearch(query);
      const list = Array.isArray(tracks) ? tracks.slice(0, 25) : [];
      const fragment = document.createDocumentFragment();
      for (const track of list) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'track-main-btn';
        const thumb = document.createElement('div');
        thumb.className = 'track-thumb';
        mountProgressiveThumb(thumb, track, '♪');
        const body = document.createElement('div');
        body.className = 'track-row-body';
        const title = document.createElement('strong');
        title.textContent = track.title || '';
        const metaParts = [track.artist || ''];
        if (track.album) metaParts.push(track.album);
        if (track.duration_text) metaParts.push(track.duration_text);
        const artist = document.createElement('span');
        artist.textContent = metaParts.filter(Boolean).join(' · ');
        body.append(title, artist);
        button.append(thumb, body);
        button.onclick = () => play(track);
        li.append(button);
        li.addEventListener?.('contextmenu', (event) => {
          window.__KYUUTUBE_CONTEXT_MENU__?.open?.(event, track, { source: 'search' });
        });

        if (typeof trackActionHandler === 'function') {
          const actions = document.createElement('div');
          actions.className = 'track-actions';
          const specs = [
            { iconPaths: ICON_PLAY_NEXT, action: 'play-next', title: 'Play next' },
            { iconPaths: ICON_QUEUE_ADD, action: 'queue', title: 'Add to queue' },
            { iconPaths: ICON_PLAYLIST_ADD, action: 'playlist', title: 'Add to local playlist' },
            { iconPaths: ICON_DOWNLOAD, action: 'download', title: 'Download offline' },
          ];
          for (const spec of specs) {
            const actBtn = document.createElement('button');
            actBtn.type = 'button';
            actBtn.className = 'icon-btn track-action-icon track-inline-action';
            actBtn.append(createSvgIcon(spec.iconPaths, 'icon icon-sm'));
            actBtn.setAttribute?.('title', spec.title);
            actBtn.setAttribute?.('aria-label', `${spec.title}: ${track.title || ''}`);
            actBtn.onclick = () => trackActionHandler(spec.action, track);
            if (spec.action === 'download' && actBtn.dataset) actBtn.dataset.downloadId = track.id;
            actions.append(actBtn);
          }
          const moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'icon-btn track-action-icon track-more-btn';
          moreBtn.append(createSvgIcon(ICON_MORE, 'icon icon-sm'));
          moreBtn.setAttribute?.('title', 'More actions');
          moreBtn.setAttribute?.('aria-label', `More actions: ${track.title || ''}`);
          moreBtn.setAttribute?.('aria-haspopup', 'menu');
          moreBtn.onclick = (event) => {
            window.__KYUUTUBE_CONTEXT_MENU__?.open?.(event, track, { source: 'search', anchor: event?.currentTarget || moreBtn });
          };
          actions.append(moreBtn);
          li.append(actions);
        }

        fragment.append(li);
      }
      const resultsEl = $('music-results');
      if (resultsEl) resultsEl.replaceChildren(fragment);
      const clearBtn = $('search-clear');
      if (clearBtn) clearBtn.hidden = false;
      status(list.length ? '' : 'No songs found. Try another search.');
    } catch (error) {
      if (current === epoch) status(message(error), { error: true });
    } finally {
      busy = false;
      controls();
    }
  }

  const queryInputEl = $('music-query');
  if (queryInputEl) {
    queryInputEl.oninput = () => {
      const clearBtn = $('search-clear');
      if (clearBtn) clearBtn.hidden = !queryInputEl.value.trim();
      renderRecentSearches();
    };
  }

  const searchForm = $('music-search');
  if (searchForm) {
    searchForm.onsubmit = async (event) => {
      event.preventDefault();
      await runSearch();
    };
  }

  const clearSearchBtn = $('search-clear');
  if (clearSearchBtn) clearSearchBtn.onclick = clearSearch;

  const playPauseBtn = $('play-pause');
  if (playPauseBtn) playPauseBtn.onclick = togglePlayPause;

  const muteBtn = $('mute-music');
  if (muteBtn) muteBtn.onclick = toggleMute;

  const seekInput = $('track-seek');
  if (seekInput) {
    seekInput.oninput = () => {
      const val = Number(seekInput.value) || 0;
      const maxVal = Number(seekInput.max) || lastSnapshot.duration_seconds || 1;
      syncPlayerScrubber(val, maxVal);
      const timeEl = $('track-time');
      if (timeEl) timeEl.textContent = formatTime(val);
    };
    seekInput.onchange = async () => {
      await seekTo(Number(seekInput.value));
    };
  }

  const volumeInput = $('track-volume');
  if (volumeInput) {
    syncVolumeFill(volumeInput);
    volumeInput.oninput = () => syncVolumeFill(volumeInput);
    volumeInput.onchange = async () => {
      await setVolume(Number(volumeInput.value));
    };
  }

  window.__KYUUTUBE_PLAYER__ = {
    playTrack: play,
    stop,
    togglePlayPause,
    seekTo,
    seekBy: (delta) => seekTo((lastSnapshot.position_seconds || 0) + delta),
    setVolume,
    adjustVolume: (delta) => setVolume(Number(($('track-volume') && $('track-volume').value) || 70) + delta),
    toggleMute,
    setFilter: (filter) => {
      if (!VALID_FILTERS.has(filter)) return;
      activeFilter = filter;
      const queryEl = $('music-query');
      if (canBrowse() && queryEl && queryEl.value.trim()) {
        runSearch();
      }
    },
    clearSearch,
    getFilter: () => activeFilter,
    getState: () => ({ connected, guest, busy, active, paused, muted, currentTrack, lastSnapshot }),
    setHighPrecisionPolling: (enabled) => {
      const next = Boolean(enabled);
      if (highPrecisionPoll === next) return;
      highPrecisionPoll = next;
      polling();
    },
    updateArtwork: (trackId, url) => {
      if (!currentTrack || currentTrack.id !== trackId) return false;
      const safe = safeThumbUrl(url);
      if (!safe) return false;
      currentTrack = { ...currentTrack, thumbnail_url: safe };
      renderArtwork(currentTrack);
      return true;
    },
    setTrackActionHandler: (fn) => { trackActionHandler = fn; },
  };

  document.addEventListener('visibilitychange', polling);
  window.addEventListener('pagehide', () => { if (timer !== null) clearInterval(timer); });
  window.addEventListener('kyuutube-account', (event) => account(event.detail));
  account({
    connected: document.documentElement.dataset.accountVerified === 'true',
    guest: document.documentElement.dataset.guestMode === 'true',
  });
})();
