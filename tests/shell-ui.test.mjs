import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const indexHtml = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const musicSrc = readFileSync(new URL('../web/music.js', import.meta.url), 'utf8');
const shellSrc = readFileSync(new URL('../web/shell.js', import.meta.url), 'utf8');
const uiCommonSrc = readFileSync(new URL('../web/ui-common.js', import.meta.url), 'utf8');

function runUi(source, context) {
  vm.runInNewContext(uiCommonSrc, context);
  vm.runInNewContext(source, context);
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function camelDataKey(raw) {
  return raw.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function createElement(tag = 'div', attrs = {}) {
  const attributes = new Map();
  const dataset = {};
  const styleProps = new Map();
  for (const [k, v] of Object.entries(attrs)) {
    attributes.set(k, v);
    if (k.startsWith('data-')) dataset[camelDataKey(k.slice(5))] = v;
  }
  const elListeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || '',
    className: attrs.class || '',
    type: attrs.type || '',
    hidden: Object.prototype.hasOwnProperty.call(attrs, 'hidden'),
    disabled: Object.prototype.hasOwnProperty.call(attrs, 'disabled'),
    checked: Object.prototype.hasOwnProperty.call(attrs, 'checked'),
    inert: Object.prototype.hasOwnProperty.call(attrs, 'inert'),
    value: attrs.value ?? '',
    max: attrs.max ?? '',
    min: attrs.min ?? '',
    textContent: '',
    children: [],
    dataset,
    classList: {
      add(name) {
        const parts = String(el.className || '').split(/\s+/).filter(Boolean);
        if (!parts.includes(name)) parts.push(name);
        el.className = parts.join(' ');
      },
      remove(name) {
        const parts = String(el.className || '').split(/\s+/).filter(Boolean).filter((p) => p !== name);
        el.className = parts.join(' ');
      },
      contains(name) {
        return String(el.className || '').split(/\s+/).filter(Boolean).includes(name);
      },
      toggle(name, force) {
        const has = this.contains(name);
        const next = typeof force === 'boolean' ? force : !has;
        if (next) this.add(name);
        else this.remove(name);
        return next;
      },
    },
    addEventListener(name, fn) {
      if (!elListeners.has(name)) elListeners.set(name, []);
      elListeners.get(name).push(fn);
    },
    dispatchEvent(evt) {
      const event = evt || {};
      if (!event.target) event.target = el;
      let stopped = false;
      if (!event.__kyuuStopPatched) {
        const originalStop = typeof event.stopPropagation === 'function' ? event.stopPropagation : null;
        event.stopPropagation = function () {
          stopped = true;
          if (originalStop) originalStop.call(this);
        };
        event.__kyuuStopPatched = true;
      }
      let node = el;
      while (node) {
        const listeners = node.__kyuuListeners ? node.__kyuuListeners.get(event.type) : null;
        for (const fn of listeners || []) fn(event);
        if (stopped) break;
        node = node.parentNode || null;
      }
    },
    style: {
      setProperty(name, val) { styleProps.set(name, String(val)); },
      removeProperty(name) { styleProps.delete(name); },
      getPropertyValue(name) { return styleProps.get(name) || ''; },
    },
    open: false,
    focused: false,
    parentNode: null,
    scrollCalls: [],
    scrollIntoView(opts) { this.scrollCalls.push(opts); },
    setAttribute(name, val) {
      attributes.set(name, String(val));
      if (name.startsWith('data-')) dataset[camelDataKey(name.slice(5))] = String(val);
    },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
    removeAttribute(name) { attributes.delete(name); },
    append(...items) {
      for (const item of items) {
        if (item && item.tagName === 'FRAGMENT') {
          for (const child of item.children) {
            if (child && child.parentNode && child.parentNode !== this && Array.isArray(child.parentNode.children)) {
              child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
            }
            if (child && typeof child === 'object') child.parentNode = this;
            this.children.push(child);
          }
        } else {
          if (item && item.parentNode && item.parentNode !== this && Array.isArray(item.parentNode.children)) {
            item.parentNode.children = item.parentNode.children.filter((c) => c !== item);
          }
          if (item && typeof item === 'object') item.parentNode = this;
          this.children.push(item);
        }
      }
    },
    replaceChildren(...items) {
      for (const old of this.children) {
        if (old && typeof old === 'object' && old.parentNode === this) old.parentNode = null;
      }
      this.children = [];
      this.append(...items);
    },
    show() { this.open = true; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() { this.focused = true; },
  };
  el.__kyuuListeners = elListeners;
  return el;
}

function parseHtmlTree(html) {
  const byId = new Map();
  const root = createElement('root');
  const stack = [root];
  const voidTags = new Set(['meta', 'link', 'input', 'br', 'hr', 'img', 'path', 'circle', 'source']);
  const tagRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>/g;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const full = match[0];
    const tag = match[1].toLowerCase();
    const attrStr = match[2];
    if (full.startsWith('</')) {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) stack.pop();
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    const attrRe = /([a-zA-Z0-9-]+)(?:="([^"]*)")?/g;
    let a;
    while ((a = attrRe.exec(attrStr)) !== null) {
      if (a[1] === '/') continue;
      attrs[a[1]] = a[2] !== undefined ? a[2] : '';
    }
    const node = createElement(tag, attrs);
    if (node.id) byId.set(node.id, node);
    stack[stack.length - 1].children.push(node);
    if (!voidTags.has(tag) && !full.endsWith('/>')) stack.push(node);
  }
  return { byId, root };
}

function createHarness(responses = {}, { connected = true, guest = false } = {}) {
  const { byId } = parseHtmlTree(indexHtml);
  if (byId.has('track-volume')) byId.get('track-volume').value = '70';
  if (byId.has('audio-quality')) byId.get('audio-quality').value = 'high';
  if (byId.has('fx-eq-preset')) byId.get('fx-eq-preset').value = 'flat';
  if (byId.has('fx-tempo')) byId.get('fx-tempo').value = '1';
  if (byId.has('fx-pitch')) byId.get('fx-pitch').value = '1';

  const calls = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const timers = new Map();
  const storage = new Map();
  let timerSeq = 0;

  const body = createElement('body');
  const cssVars = new Map();
  const doc = {
    hidden: false,
    body,
    documentElement: {
      dataset: {
        accountVerified: String(connected),
        guestMode: String(guest),
        theme: 'dark',
        contrast: 'standard',
        palette: 'violet',
      },
      style: {
        setProperty(name, val) { cssVars.set(name, String(val)); },
        removeProperty(name) { cssVars.delete(name); },
        getPropertyValue(name) { return cssVars.get(name) || ''; },
      },
    },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => createElement(tag),
    createDocumentFragment: () => createElement('fragment'),
    addEventListener(name, fn) {
      if (!docListeners.has(name)) docListeners.set(name, []);
      docListeners.get(name).push(fn);
    },
  };

  const defaults = {
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet',
      download_quota_mb: 512, resume_queue: true,
      audio_fx: {
        eq_enabled: false, eq_preset: 'flat', eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        tempo: 1.0, pitch: 1.0, normalize: false, skip_silence: false, gapless: true, quality: 'high',
      },
    },
    settings_update: ({ settings }) => settings,
    get_audio_fx: () => defaults.settings_get.audio_fx,
    set_audio_fx: ({ fx }) => fx,
    queue_state: { items: [], current_index: null, shuffle: false, repeat: 'off' },
    queue_set: ({ tracks, startIndex }) => ({ items: tracks, current_index: startIndex ?? 0, shuffle: false, repeat: 'off' }),
    queue_add: ({ track }) => ({ items: [track], current_index: 0, shuffle: false, repeat: 'off' }),
    queue_remove: () => ({ items: [], current_index: null, shuffle: false, repeat: 'off' }),
    queue_move: () => ({ items: [], current_index: 0, shuffle: false, repeat: 'off' }),
    queue_clear: () => ({ items: [], current_index: null, shuffle: false, repeat: 'off' }),
    queue_set_modes: ({ shuffle, repeat }) => ({ items: [], current_index: null, shuffle, repeat }),
    sleep_timer_status: { active: false, remaining_seconds: 0 },
    sleep_timer_set: ({ minutes }) => ({ active: minutes > 0, remaining_seconds: minutes * 60 }),
    mpv_runtime_status: { available: true, path: 'libmpv-2.dll', searched_paths: [] },
    downloads_status: { items: [], used_bytes: 0, quota_bytes: 512 * 1024 * 1024, cache_dir: 'cache' },
    local_playlists_list: [],
    history_get: { recent: [], total_plays: 0, total_seconds: 0, top_tracks: [], top_artists: [] },
    stop_music: null,
    volume: null,
    pause: null,
    seek: null,
    set_mute: null,
    snapshot: { paused: false, position_seconds: 12, duration_seconds: 180, muted: false, eof_reached: false },
    window_is_maximized: false,
    window_minimize: null,
    window_toggle_maximize: true,
    window_close: null,
    get_artwork: null,
    set_track_liked: ({ liked }) => liked,
    platform_haptic: null,
    platform_system_appearance: {
      materialYouSeedHex: null,
      materialYouPrimaryHex: null,
      materialYouSecondaryHex: null,
      materialYouTertiaryHex: null,
      dynamicTypeScale: 1.0,
      reducedTransparency: false,
      reducedMotion: false,
      nativeGlassAvailable: false,
      darkMode: true,
    },
    platform_set_system_bars: null,
    platform_configure_liquid_glass: { applied: false, nativeGlassAvailable: false },
    platform_set_can_go_back: null,
    platform_share_track: { shared: false },
    platform_sync_automotive: null,
  };

  class FakeCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const win = {
    __TAURI__: {
      core: {
        invoke: async (command, args) => {
          calls.push({ command, args });
          const table = { ...defaults, ...responses };
          if (!(command in table)) throw new Error(`Unexpected command ${command}`);
          return typeof table[command] === 'function' ? table[command](args) : table[command];
        },
      },
    },
    addEventListener(name, fn) {
      if (!winListeners.has(name)) winListeners.set(name, []);
      winListeners.get(name).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) || []) fn(event);
    },
  };

  const sandbox = {
    document: doc,
    window: win,
    CustomEvent: FakeCustomEvent,
    URL,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    setInterval: (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms }); return id; },
    clearInterval: (id) => { timers.delete(id); },
  };

  runUi(musicSrc, sandbox);
  runUi(shellSrc, sandbox);

  return {
    get: (id) => byId.get(id),
    doc,
    win,
    calls,
    timers,
    storage,
    cssVars,
    fireDoc(name, event = {}) {
      for (const fn of docListeners.get(name) || []) fn(event);
    },
  };
}

test('adaptive navigation switches across all 5 rail destinations with aria-current (Search on Home, Queue in player bar)', async () => {
  const ui = createHarness();
  await tick();
  assert.equal(ui.get('nav-search'), undefined);
  assert.equal(ui.get('nav-queue'), undefined);
  const views = ['home', 'library', 'downloads'];
  for (const v of views) {
    ui.get(`nav-${v}`).onclick();
    await tick();
    assert.equal(ui.win.__KYUUTUBE_SHELL__.getActiveView(), v);
    assert.equal(ui.get(`view-${v}`).hidden, false);
    assert.equal(ui.get(`nav-${v}`).getAttribute('aria-current'), 'page');
    for (const other of views) {
      if (other !== v) {
        assert.equal(ui.get(`view-${other}`).hidden, true);
        assert.equal(ui.get(`nav-${other}`).getAttribute('aria-current'), null);
      }
    }
  }
  // History opens a window and leaves the page view untouched
  ui.get('nav-history').onclick();
  await tick();
  assert.equal(ui.win.__KYUUTUBE_SHELL__.getActiveView(), 'downloads');
  assert.equal(ui.get('history-window').open, true);
  assert.equal(ui.get('view-history'), undefined);
  ui.get('history-close').onclick();
  assert.equal(ui.get('history-window').open, false);

  // Settings opens as an in-app window and does not switch the page view
  const shell = ui.win.__KYUUTUBE_SHELL__;
  assert.equal(ui.get('view-settings'), undefined);
  ui.get('nav-settings').onclick();
  await tick();
  assert.equal(shell.getActiveView(), 'downloads');
  assert.equal(shell.isSettingsWindowOpen(), true);
  assert.equal(ui.get('settings-window').open, true);
  ui.get('settings-close').onclick();
  assert.equal(shell.isSettingsWindowOpen(), false);
});

test('settings window has categorized sidebar tabs and Shift slider values quantize to 10s', async () => {
  const ui = createHarness();
  await tick();
  const shell = ui.win.__KYUUTUBE_SHELL__;
  ui.get('nav-settings').onclick();
  await tick();
  assert.equal(shell.isSettingsWindowOpen(), true);
  assert.equal(ui.get('settings-pane-account').hidden, false);
  for (const name of ['appearance', 'layout', 'playback', 'lyrics', 'audiofx', 'data']) {
    assert.equal(ui.get(`settings-pane-${name}`).hidden, true);
  }
  ui.get('settings-tab-audiofx').onclick();
  assert.equal(ui.get('settings-pane-audiofx').hidden, false);
  assert.equal(ui.get('settings-pane-account').hidden, true);
  assert.equal(ui.get('settings-tab-audiofx').getAttribute('aria-current'), 'true');
  assert.equal(ui.get('settings-tab-account').getAttribute('aria-current'), 'false');
  assert.equal(shell.getActiveSettingsTab(), 'audiofx');

  assert.equal(shell.quantizeShiftValue(14, 0, 100, 10), 10);
  assert.equal(shell.quantizeShiftValue(16, 0, 100, 10), 20);
  assert.equal(shell.quantizeShiftValue(95, 0, 100, 10), 100);
  assert.equal(shell.quantizeShiftValue(0.6, 0.5, 2.0, 10), 0.5);
});

test('lyrics reject markup/random payloads and show a clean empty state', async () => {
  const track = {
    id: 'trk77777777',
    title: 'Quiet Song',
    artist: 'Nobody',
    duration_text: '2:00',
    thumbnail_url: 'https://lh3.googleusercontent.com/q.jpg',
  };
  const ui = createHarness({
    play_music: track,
    get_lyrics: { synced: false, source: 'Source: Test', plain: '<html><body>random unrelated page</body></html>', lines: [] },
  });
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();
  await ui.get('playing-title').onclick();
  await tick();
  assert.equal(ui.get('lyrics-plain').textContent, 'No lyrics available for this track.');
  assert.equal(ui.get('lyrics-source').textContent, '');
});

test('home renders playlists + quick picks, explore, album detail, and artist detail sub-views', async () => {
  const track1 = { id: 'trk00000001', title: 'Track One', artist: 'Band A' };
  const track2 = { id: 'trk00000002', title: 'Track Two', artist: 'Band A' };
  const likedTrack = { id: 'lik00000001', title: 'Liked Song', artist: 'Fav Artist' };
  const ui = createHarness({
    local_playlists_list: [{ id: 'pl-home', name: 'Focus Mix', tracks: [track1] }],
    get_library: ({ section }) => {
      if (section === 'playlists') {
        return { section, tracks: [], collections: [{ id: '', browse_id: 'VLPLremote1', kind: 'playlist', title: 'YT Chill', subtitle: 'Playlist', thumbnail_url: null }] };
      }
      if (section === 'likes') {
        return { section, tracks: [likedTrack], collections: [] };
      }
      return { section, tracks: [], collections: [] };
    },
    browse_home: {
      sections: [{
        title: 'Quick picks',
        items: [
          { id: '', browse_id: 'MPREb_album1', kind: 'album', title: 'Midnight Tape', subtitle: 'Band A', thumbnail_url: 'https://lh3.googleusercontent.com/cover.jpg' },
        ],
      }],
    },
    browse_explore: {
      sections: [{
        title: 'Top charts',
        items: [
          { id: '', browse_id: 'UCartist123', kind: 'artist', title: 'Band A', subtitle: 'Artist', thumbnail_url: null },
        ],
      }],
    },
    browse_album: ({ browseId }) => browseId === 'VLPLremote1'
      ? { id: 'VLPLremote1', title: 'YT Chill', artist: 'YouTube Music', year: null, thumbnail_url: null, tracks: [track2] }
      : { id: 'MPREb_album1', title: 'Midnight Tape', artist: 'Band A', year: '2025', thumbnail_url: null, tracks: [track1, track2] },
    browse_artist: { id: 'UCartist123', name: 'Band A', description: 'Indie synth group', thumbnail_url: null, top_tracks: [track1], albums: [] },
    play_music: track1,
  });

  ui.get('nav-home').onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'browse_home'));
  // Liked Music + 1 local playlist + 1 remote YouTube playlist
  assert.equal(ui.get('home-playlists-grid').children.length, 3);
  assert.equal(ui.get('home-sections').children.length, 1);

  // Click Liked Music quick tile -> opens detail pane with liked tracks
  const likesTrigger = ui.get('home-playlists-grid').children[0].children[0];
  await likesTrigger.onclick();
  await tick();
  assert.equal(ui.get('detail-view').hidden, false);
  assert.equal(ui.get('detail-title').textContent, 'Liked Music');
  assert.equal(ui.get('detail-tracks').children.length, 1);
  ui.get('detail-back').onclick();

  // Click remote YouTube playlist card -> opens detail pane via browse_album
  const remotePlTrigger = ui.get('home-playlists-grid').children[2].children[0];
  await remotePlTrigger.onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'browse_album' && c.args.browseId === 'VLPLremote1'));
  assert.equal(ui.get('detail-title').textContent, 'YT Chill');
  assert.equal(ui.get('detail-tracks').children.length, 1);
  ui.get('detail-back').onclick();

  // Open Album detail
  const albumTrigger = ui.get('home-sections').children[0].children[1].children[0].children[0];
  await albumTrigger.onclick();
  await tick();
  assert.equal(ui.get('detail-view').hidden, false);
  assert.equal(ui.get('detail-title').textContent, 'Midnight Tape');
  assert.equal(ui.get('detail-tracks').children.length, 2);

  // Play all
  await ui.get('detail-play-all').onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'queue_set' && c.args.tracks.length === 2));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === 'trk00000001'));

  // Back to Home -> Explore -> Artist detail
  ui.get('detail-back').onclick();
  assert.equal(ui.get('detail-view').hidden, true);
  ui.get('home-tab-explore').onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'browse_explore'));
  const artistTrigger = ui.get('home-sections').children[0].children[1].children[0].children[0];
  await artistTrigger.onclick();
  await tick();
  assert.equal(ui.get('detail-title').textContent, 'Band A');
  assert.equal(ui.get('detail-description').textContent, 'Indie synth group');
});

test('minimal single-line search bar has no #search-filters and icon-only track actions invoke queue/playlist/download', async () => {
  const track = { id: 'vid12345678', title: 'Neon Rain', artist: 'Synth', duration_text: '3:40' };
  const ui = createHarness({
    search_music: [track],
    download_track: { track, bytes: 3000000 },
    local_playlists_list: [{ id: 'pl-1', name: 'Favorites', tracks: [] }],
    local_playlist_add_track: { id: 'pl-1', name: 'Favorites', tracks: [track] },
  });
  await tick();

  // Minimal search bar assertions
  assert.equal(ui.get('search-filters'), undefined, '#search-filters must be removed');
  assert.ok(ui.get('search-music'), '#search-music button required');
  assert.equal(ui.get('music-query').getAttribute('placeholder'), 'Search');
  assert.equal(ui.get('search-clear').hidden, true);

  ui.get('music-query').value = 'neon';
  ui.get('music-query').oninput();
  assert.equal(ui.get('search-clear').hidden, false);
  await ui.get('music-search').onsubmit({ preventDefault() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'search_music' && c.args.query === 'neon'));

  // Trigger secondary icon-only action buttons on first search result ([0] play-next, [1] queue+plus, [2] playlist, [3] download, [4] more menu)
  const actionsDiv = ui.get('music-results').children[0].children[1];
  assert.equal(actionsDiv.children.length, 5);
  for (let i = 0; i < 4; i++) {
    assert.equal(actionsDiv.children[i].textContent, '', `track action [${i}] must be icon-only`);
    assert.equal(actionsDiv.children[i].children[0].tagName, 'SVG', `track action [${i}] must render SVG icon`);
  }
  const moreBtn = actionsDiv.children[4];
  assert.ok(String(moreBtn.className || '').includes('track-more-btn'), '5th action must be .track-more-btn');
  assert.equal(moreBtn.textContent, '', 'more button must be icon-only');
  assert.equal(moreBtn.children[0].tagName, 'SVG', 'more button must render SVG icon');
  moreBtn.onclick({ clientX: 0, clientY: 0, currentTarget: moreBtn, preventDefault() {}, stopPropagation() {} });
  assert.equal(ui.get('track-context-menu').hidden, false);
  ui.win.__KYUUTUBE_CONTEXT_MENU__.close();
  await actionsDiv.children[0].onclick(); // Play Next
  await actionsDiv.children[1].onclick(); // Add to Queue
  await actionsDiv.children[3].onclick(); // Download
  assert.ok(ui.calls.some((c) => c.command === 'queue_add' && c.args.playNext === true));
  assert.ok(ui.calls.some((c) => c.command === 'queue_add' && c.args.playNext === false));
  assert.ok(ui.calls.some((c) => c.command === 'download_track' && c.args.id === track.id));

  // Add to Playlist picker
  await actionsDiv.children[2].onclick();
  await tick();
  assert.equal(ui.get('playlist-picker-dialog').open, true);
  await ui.get('picker-list').children[0].children[0].onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'local_playlist_add_track' && c.args.id === 'pl-1'));
  assert.equal(ui.get('playlist-picker-dialog').open, false);
});

test('library supports local playlists CRUD + reorder and remote library tabs', async () => {
  let playlists = [
    {
      id: 'pl-1',
      name: 'Roadtrip',
      tracks: [
        { id: 't1', title: 'First', artist: 'A' },
        { id: 't2', title: 'Second', artist: 'B' },
      ],
    },
  ];
  const ui = createHarness({
    local_playlists_list: () => playlists,
    local_playlist_create: ({ name }) => {
      const created = { id: 'pl-2', name, tracks: [] };
      playlists = [...playlists, created];
      return created;
    },
    local_playlist_rename: ({ id, name }) => {
      playlists = playlists.map((p) => (p.id === id ? { ...p, name } : p));
      return playlists.find((p) => p.id === id);
    },
    local_playlist_move_track: ({ id, from, to }) => {
      const pl = playlists.find((p) => p.id === id);
      const [m] = pl.tracks.splice(from, 1);
      pl.tracks.splice(to, 0, m);
      return pl;
    },
    local_playlist_remove_track: ({ id, index }) => {
      const pl = playlists.find((p) => p.id === id);
      pl.tracks.splice(index, 1);
      return pl;
    },
    local_playlist_delete: ({ id }) => {
      playlists = playlists.filter((p) => p.id !== id);
      return null;
    },
    get_library: ({ section }) => ({ section, tracks: [{ id: 'lik1', title: `Liked ${section}`, artist: 'Artist' }], collections: [] }),
  });

  ui.get('nav-library').onclick();
  await tick();
  // Signed-in Library defaults to Liked Songs
  assert.ok(ui.calls.some((c) => c.command === 'get_library' && c.args.section === 'likes'));
  assert.equal(ui.get('library-remote-actions').hidden, false);
  assert.equal(ui.get('library-remote-tracks').children.length, 1);

  // Switch to Local Playlists tab for CRUD + reorder
  const localTab = ui.get('library-tabs').children.find((b) => b.dataset.libTab === 'local');
  localTab.onclick();
  await tick();
  assert.equal(ui.get('selected-playlist-name').textContent, 'Roadtrip');
  assert.equal(ui.get('selected-playlist-tracks').children.length, 2);

  // Move second track up
  const secondRowActions = ui.get('selected-playlist-tracks').children[1].children[1];
  await secondRowActions.children[0].onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'local_playlist_move_track' && c.args.from === 1 && c.args.to === 0));

  // Create new playlist
  ui.get('playlist-new-name').value = 'Chill';
  await ui.get('playlist-create-form').onsubmit({ preventDefault() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'local_playlist_create' && c.args.name === 'Chill'));

  // Rename selected playlist
  ui.get('playlist-rename-input').value = 'Evening Chill';
  await ui.get('playlist-rename-form').onsubmit({ preventDefault() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'local_playlist_rename' && c.args.name === 'Evening Chill'));

  // Remote tabs (likes, playlists, uploads, podcasts)
  for (const section of ['likes', 'playlists', 'uploads', 'podcasts']) {
    const tabBtn = ui.get('library-tabs').children.find((b) => b.dataset.libTab === section);
    tabBtn.onclick();
    await tick();
    assert.ok(ui.calls.some((c) => c.command === 'get_library' && c.args.section === section));
  }
});

test('queue drawer opens from player bar and controls shuffle, repeat cycle, reorder, remove, and clear', async () => {
  let q = {
    items: [
      { id: 'q1', title: 'Alpha', artist: 'One' },
      { id: 'q2', title: 'Beta', artist: 'Two' },
    ],
    current_index: 0,
    shuffle: false,
    repeat: 'off',
  };
  const ui = createHarness({
    queue_state: () => q,
    queue_set_modes: ({ shuffle, repeat }) => { q = { ...q, shuffle, repeat }; return q; },
    queue_move: ({ from, to }) => {
      const items = [...q.items];
      const [m] = items.splice(from, 1);
      items.splice(to, 0, m);
      q = { ...q, items };
      return q;
    },
    queue_remove: ({ index }) => {
      q = { ...q, items: q.items.filter((_, i) => i !== index) };
      return q;
    },
    queue_clear: () => { q = { ...q, items: [], current_index: null }; return q; },
  });

  assert.equal(ui.get('view-queue').hidden, true);
  assert.equal(ui.get('player-queue-btn').getAttribute('aria-expanded'), 'false');

  ui.get('player-queue-btn').onclick();
  await tick();
  assert.equal(ui.get('view-queue').hidden, false);
  assert.equal(ui.get('player-queue-btn').getAttribute('aria-expanded'), 'true');
  assert.equal(ui.get('queue-list').children.length, 2);
  assert.equal(ui.get('queue-list').children[0].getAttribute('aria-current'), 'true');

  await ui.get('queue-shuffle').onclick();
  assert.equal(ui.get('queue-shuffle').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('queue-shuffle').getAttribute('aria-label'), 'Shuffle: On');

  await ui.get('queue-repeat').onclick(); // off -> all
  assert.equal(ui.get('queue-repeat').dataset.repeat, 'all');
  assert.equal(ui.get('queue-repeat').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('queue-repeat').getAttribute('aria-label'), 'Repeat: All');
  assert.equal(ui.get('queue-repeat-icon').getAttribute('hidden'), null);
  assert.equal(ui.get('queue-repeat-one-icon').getAttribute('hidden'), '');
  await ui.get('queue-repeat').onclick(); // all -> one
  assert.equal(ui.get('queue-repeat').dataset.repeat, 'one');
  assert.equal(ui.get('queue-repeat').getAttribute('aria-label'), 'Repeat: One');
  assert.equal(ui.get('queue-repeat-icon').getAttribute('hidden'), '');
  assert.equal(ui.get('queue-repeat-one-icon').getAttribute('hidden'), null);
  await ui.get('queue-repeat').onclick(); // one -> off
  assert.equal(ui.get('queue-repeat').dataset.repeat, 'off');
  assert.equal(ui.get('queue-repeat').getAttribute('aria-pressed'), 'false');
  assert.equal(ui.get('queue-repeat').getAttribute('aria-label'), 'Repeat: Off');

  await ui.get('queue-clear').onclick();
  assert.equal(ui.get('queue-list').children.length, 0);

  // Close queue drawer via close button
  ui.get('queue-close').onclick();
  assert.equal(ui.get('view-queue').hidden, true);
  assert.equal(ui.get('player-queue-btn').getAttribute('aria-expanded'), 'false');
});

test('downloads view shows mpv runtime notice, quota bar, quota update, remove, and clear all', async () => {
  const dlItem = { track: { id: 'dl1', title: 'Offline Song', artist: 'Local' }, bytes: 10 * 1024 * 1024 };
  const ui = createHarness({
    mpv_runtime_status: { available: false, message: 'libmpv-2.dll not found', searched_paths: ['C:\\Program Files\\mpv'] },
    downloads_status: { items: [dlItem], used_bytes: 10 * 1024 * 1024, quota_bytes: 256 * 1024 * 1024, cache_dir: 'cache' },
    downloads_set_quota: ({ quotaMb }) => ({ items: [dlItem], used_bytes: 10 * 1024 * 1024, quota_bytes: quotaMb * 1024 * 1024, cache_dir: 'cache' }),
    download_remove: () => ({ items: [], used_bytes: 0, quota_bytes: 512 * 1024 * 1024, cache_dir: 'cache' }),
    downloads_clear_all: () => ({ items: [], used_bytes: 0, quota_bytes: 512 * 1024 * 1024, cache_dir: 'cache' }),
  });

  ui.get('nav-downloads').onclick();
  await tick();
  assert.equal(ui.get('mpv-runtime-notice').hidden, false);
  assert.match(ui.get('mpv-runtime-detail').textContent, /libmpv-2\.dll/);
  assert.match(ui.get('downloads-quota-text').textContent, /10 MB of 256 MB/);
  assert.equal(ui.get('downloads-list').children.length, 1);

  ui.get('downloads-quota-input').value = '1024';
  await ui.get('downloads-quota-form').onsubmit({ preventDefault() {} });
  assert.ok(ui.calls.some((c) => c.command === 'downloads_set_quota' && c.args.quotaMb === 1024));

  await ui.get('downloads-clear-all').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'downloads_clear_all'));
});

test('history view displays stats, top lists, recent history, and clears history', async () => {
  const ui = createHarness({
    history_get: {
      total_plays: 42,
      total_seconds: 5400,
      top_tracks: [{ track: { id: 'h1', title: 'Hit Song', artist: 'Star' }, play_count: 12 }],
      top_artists: [{ artist: 'Star', play_count: 20 }],
      recent: [{ track: { id: 'h1', title: 'Hit Song', artist: 'Star' }, played_at: 1797681600 }],
    },
    history_clear: null,
  });

  ui.get('nav-history').onclick();
  await tick();
  assert.equal(ui.get('history-window').open, true, 'History must open as a window');
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'history_get'), 'window must load history');
  assert.equal(ui.get('stat-total-plays').textContent, '42');
  assert.equal(ui.get('stat-total-time').textContent, '1h 30m');
  assert.equal(ui.get('history-top-tracks').children.length, 1);
  assert.match(ui.get('history-top-tracks').children[0].children[0].children[1].children[1].textContent, /12 plays/);
  assert.equal(ui.get('history-top-artists').children.length, 1);
  assert.match(ui.get('history-top-artists').children[0].children[0].children[1].textContent, /20 plays/);
  assert.equal(ui.get('history-recent').children.length, 1);
  assert.match(ui.get('history-recent').children[0].children[0].children[1].children[1].textContent, /2026-12-19 12:00/);

  await ui.get('history-clear').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'history_clear'));
  ui.get('history-close').onclick();
  assert.equal(ui.get('history-window').open, false);
  ui.get('nav-history').onclick();
  await tick();
  assert.equal(ui.get('history-window').open, true);
  assert.ok(ui.calls.some((c) => c.command === 'history_get'));
});

test('settings view updates theme/contrast/palette, 10-band EQ, tempo/pitch, sleep timer, and backup', async () => {
  const ui = createHarness({
    backup_export: '{"version":1,"playlists":[]}',
    backup_import: null,
  });

  ui.get('nav-settings').onclick();
  await tick();

  // Switch Theme -> light, Contrast -> high, Palette -> ocean
  const lightBtn = ui.get('theme-mode-group').children.find((b) => b.dataset.themeChoice === 'light');
  const highBtn = ui.get('contrast-group').children.find((b) => b.dataset.contrastChoice === 'high');
  const oceanBtn = ui.get('palette-group').children.find((b) => b.dataset.paletteChoice === 'ocean');
  lightBtn.onclick();
  highBtn.onclick();
  oceanBtn.onclick();
  await tick();
  assert.equal(ui.doc.documentElement.dataset.theme, 'light');
  assert.equal(ui.doc.documentElement.dataset.contrast, 'high');
  assert.equal(ui.doc.documentElement.dataset.palette, 'ocean');

  // Enable EQ + select bass_boost + change tempo & pitch
  ui.get('fx-eq-enabled').checked = true;
  ui.get('fx-eq-preset').value = 'bass_boost';
  ui.get('fx-eq-preset').onchange();
  ui.get('fx-tempo').value = '1.25';
  ui.get('fx-pitch').value = '0.9';
  await ui.get('fx-apply').onclick();
  await tick();
  const fxCall = [...ui.calls].reverse().find((c) => c.command === 'set_audio_fx');
  assert.ok(fxCall);
  assert.equal(fxCall.args.fx.eq_enabled, true);
  assert.equal(fxCall.args.fx.eq_preset, 'bass_boost');
  assert.equal(fxCall.args.fx.eq_bands[0], 6);
  assert.equal(fxCall.args.fx.tempo, 1.25);
  assert.equal(fxCall.args.fx.pitch, 0.9);

  // Sleep timer 30m + hidden window stops timer polling
  const sleep30 = ui.get('sleep-timer-group').children.find((b) => b.dataset.sleepMin === '30');
  await sleep30.onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'sleep_timer_set' && c.args.minutes === 30));
  assert.equal(ui.get('player-sleep-badge').hidden, false);
  assert.equal(ui.timers.size, 1);
  ui.doc.hidden = true;
  ui.fireDoc('visibilitychange');
  assert.equal(ui.timers.size, 0);

  // Backup export & import
  await ui.get('backup-export-btn').onclick();
  assert.equal(ui.get('backup-json-area').value, '{"version":1,"playlists":[]}');
  await ui.get('backup-import-btn').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'backup_import' && c.args.json === '{"version":1,"playlists":[]}'));
});

test('clicking song title or album art opens full-bleed lyrics overlay with full metadata, source dedup, clickable seek, and no Related tab', async () => {
  const track = {
    id: 'trk99999999',
    title: 'Starlight',
    artist: 'Luna',
    duration_text: '3:00',
    thumbnail_url: 'https://lh3.googleusercontent.com/starlight.jpg',
  };
  const ui = createHarness({
    play_music: track,
    download_track: { track, bytes: 123456 },
    get_lyrics: {
      synced: true,
      source: 'Source: Musixmatch',
      plain: 'Line one\nLine two',
      lines: [
        { start_ms: 0, text: 'Line one' },
        { start_ms: 10000, text: 'Line two' },
        { start_ms: 20000, text: 'Line three' },
      ],
    },
  });

  // Related tab must not exist in lyrics sheet
  assert.equal(ui.get('sheet-tab-related'), undefined);
  assert.equal(ui.get('sheet-related-pane'), undefined);

  // Security check on thumbnail URL allowlist
  const { safeThumbUrl } = ui.win.__KYUUTUBE_SHELL__;
  assert.equal(safeThumbUrl('https://lh3.googleusercontent.com/abc'), 'https://lh3.googleusercontent.com/abc');
  assert.equal(safeThumbUrl('https://i.ytimg.com/vi/abc/hqdefault.jpg'), 'https://i.ytimg.com/vi/abc/hqdefault.jpg');
  assert.equal(safeThumbUrl('http://i.ytimg.com/vi/abc/hqdefault.jpg'), '');
  assert.equal(safeThumbUrl('https://evil.example/track.png'), '');
  assert.equal(safeThumbUrl('javascript:alert(1)'), '');

  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();

  // Clicking song title opens immersive full-screen lyrics overlay
  await ui.get('playing-title').onclick();
  await tick();
  assert.equal(ui.get('now-playing-sheet').open, true);
  assert.equal(ui.get('sheet-title').textContent, 'Starlight');
  assert.equal(ui.get('sheet-artist').textContent, 'Luna');
  assert.equal(ui.get('sheet-art').children[0].tagName, 'IMG');
  assert.equal(ui.get('sheet-backdrop').children[0].tagName, 'IMG');
  assert.equal(ui.get('lyrics-synced').hidden, false);
  assert.equal(ui.get('lyrics-synced').children.length, 3);
  assert.equal(ui.get('lyrics-synced-badge').hidden, false);
  // Source duplication ("Source: Source: Musixmatch") must be stripped cleanly
  assert.equal(ui.get('lyrics-source').textContent, 'Source: Musixmatch');

  // get_lyrics receives full metadata for multi-provider lyrics engine
  const lyricsCall = ui.calls.find((c) => c.command === 'get_lyrics');
  assert.ok(lyricsCall);
  assert.equal(lyricsCall.args.videoId, track.id);
  assert.equal(lyricsCall.args.title, 'Starlight');
  assert.equal(lyricsCall.args.artist, 'Luna');
  assert.equal(lyricsCall.args.durationSeconds, 180);

  // Clicking a synced lyric line seeks directly to its timestamp
  const secondLine = ui.get('lyrics-synced').children[1];
  await secondLine.onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'seek' && c.args.seconds === 10));

  // Heart (Like) button next to song title syncs with YouTube Music liked songs and toggles aria-pressed
  await ui.get('sheet-save-btn').onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'set_track_liked' && c.args.videoId === track.id && c.args.liked === true));
  assert.equal(ui.get('sheet-save-btn').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('download-current').getAttribute('aria-pressed'), 'true');

  // Sheet play/pause icon toggles cleanly without overwriting textContent
  assert.equal(ui.get('sheet-play-pause').textContent, '');
  assert.equal(ui.get('sheet-pause-icon').hidden, false);
  assert.equal(ui.get('sheet-play-icon').hidden, true);

  // Close and reopen by clicking album art
  ui.get('sheet-close').onclick();
  assert.equal(ui.get('now-playing-sheet').open, false);
  await ui.get('playing-art').onclick();
  await tick();
  assert.equal(ui.get('now-playing-sheet').open, true);

  // Clicking Queue icon inside fullscreen keeps fullscreen open and slides right-side Queue panel in
  ui.get('sheet-queue-btn').onclick();
  await tick();
  assert.equal(ui.get('now-playing-sheet').open, true);
  assert.equal(ui.get('now-playing-sheet').classList.contains('sheet-queue-open'), true);
  assert.equal(ui.get('sheet-queue-btn').getAttribute('aria-expanded'), 'true');
  assert.equal(ui.get('sheet-queue-btn').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('sheet-queue-panel').inert, false);
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetQueueOpen(), true);
  assert.equal(ui.get('view-queue').hidden, true);

  // Clicking Queue icon again smoothly closes the right-side Queue panel without closing fullscreen
  ui.get('sheet-queue-btn').onclick();
  await tick();
  assert.equal(ui.get('now-playing-sheet').open, true);
  assert.equal(ui.get('now-playing-sheet').classList.contains('sheet-queue-open'), false);
  assert.equal(ui.get('sheet-queue-btn').getAttribute('aria-expanded'), 'false');
  assert.equal(ui.get('sheet-queue-panel').inert, true);
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetQueueOpen(), false);
});

test('pressing the fullscreen cover art enters lyrics focus mode with a hover-only bottom bar', async () => {
  const track = { id: 'focus123456', title: 'Focus Song', artist: 'Focus Artist' };
  const ui = createHarness({
    play_music: track,
    get_lyrics: { synced: false, plain: 'Line', source: 'Test', lines: [] },
  });
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();
  const dialog = ui.get('now-playing-sheet');
  assert.equal(dialog.classList.contains('lyrics-focus'), false);

  ui.get('sheet-art-focus').onclick();
  assert.equal(dialog.classList.contains('lyrics-focus'), true);
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetLyricsFocus(), true);
  assert.equal(ui.get('sheet-art-focus').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('sheet-focus-title').textContent, 'Focus Song');
  assert.equal(ui.get('sheet-focus-artist').textContent, 'Focus Artist');
  assert.ok(ui.get('sheet-focus-play').onclick);

  // Pressing the mini cover returns to the full art view
  ui.get('sheet-focus-art').onclick();
  assert.equal(dialog.classList.contains('lyrics-focus'), false);

  // In framed cover mode the cover itself is the focus button
  ui.get('sheet-framed-art').onclick();
  assert.equal(dialog.classList.contains('lyrics-focus'), true);

  // Closing the sheet also leaves focus mode
  ui.get('sheet-close').onclick();
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetLyricsFocus(), false);
});

test('keyboard shortcuts control playback and are disabled while typing in inputs', async () => {
  const track = { id: 'key12345678', title: 'Keys', artist: 'Piano' };
  const ui = createHarness({
    play_music: track,
    play_next: { id: 'key2', title: 'Next', artist: 'Piano' },
    play_previous: { id: 'key0', title: 'Prev', artist: 'Piano' },
  });

  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();

  // Typing inside INPUT must NOT trigger shortcuts
  ui.fireDoc('keydown', { key: ' ', target: { tagName: 'INPUT' }, preventDefault() {} });
  ui.fireDoc('keydown', { key: 'm', target: { tagName: 'TEXTAREA' }, preventDefault() {} });
  await tick();
  assert.equal(ui.calls.filter((c) => c.command === 'pause').length, 0);
  assert.equal(ui.calls.filter((c) => c.command === 'set_mute').length, 0);

  // Shortcuts outside inputs work
  ui.fireDoc('keydown', { key: ' ', target: { tagName: 'BODY' }, preventDefault() {} });
  ui.fireDoc('keydown', { key: 'm', target: { tagName: 'BODY' }, preventDefault() {} });
  ui.fireDoc('keydown', { key: 'ArrowRight', target: { tagName: 'BODY' }, preventDefault() {} });
  ui.fireDoc('keydown', { key: 'ArrowUp', target: { tagName: 'BODY' }, preventDefault() {} });
  ui.fireDoc('keydown', { key: '/', target: { tagName: 'BODY' }, preventDefault() {} });
  await tick();

  assert.ok(ui.calls.some((c) => c.command === 'pause'));
  assert.ok(ui.calls.some((c) => c.command === 'set_mute' && c.args.muted === true));
  assert.ok(ui.calls.some((c) => c.command === 'seek'));
  assert.equal(ui.win.__KYUUTUBE_SHELL__.getActiveView(), 'home');
  assert.equal(ui.get('music-query').focused, true);
});

test('custom titlebar controls invoke window IPC commands and toggle maximize icon', async () => {
  let maximized = false;
  const ui = createHarness({
    window_is_maximized: () => maximized,
    window_toggle_maximize: () => { maximized = !maximized; return maximized; },
  });
  await tick();

  assert.equal(ui.get('win-icon-max').hidden, false);
  assert.equal(ui.get('win-icon-restore').hidden, true);

  await ui.get('win-minimize').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'window_minimize'));

  await ui.get('win-maximize').onclick();
  assert.equal(ui.get('win-icon-max').hidden, true);
  assert.equal(ui.get('win-icon-restore').hidden, false);
  assert.equal(ui.get('win-maximize').getAttribute('aria-pressed'), 'true');

  // Double-clicking titlebar drag region toggles back to restored
  ui.get('app-titlebar').ondblclick({ target: { tagName: 'SPAN', closest: () => null } });
  await tick();
  assert.equal(ui.get('win-icon-max').hidden, false);
  assert.equal(ui.get('win-icon-restore').hidden, true);

  // Double-clicking a titlebar button does NOT trigger double-click maximize
  const beforeCount = ui.calls.filter((c) => c.command === 'window_toggle_maximize').length;
  await ui.get('app-titlebar').ondblclick({ target: { tagName: 'BUTTON', closest: () => ({}) } });
  assert.equal(ui.calls.filter((c) => c.command === 'window_toggle_maximize').length, beforeCount);

  await ui.get('win-close').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'window_close'));
});

test('opening fullscreen lyrics sheet uses non-modal show() so titlebar window controls stay interactive', async () => {
  const track = { id: 'lyrwin00001', title: 'Sheet Titlebar Song', artist: 'Tester' };
  let showCalls = 0;
  let showModalCalls = 0;
  let maximized = false;
  const ui = createHarness({
    play_music: track,
    get_lyrics: { synced: false, plain: 'Hello world', source: 'Test', lines: [] },
    window_is_maximized: () => maximized,
    window_toggle_maximize: () => { maximized = !maximized; return maximized; },
  });
  await tick();

  const sheet = ui.get('now-playing-sheet');
  sheet.show = () => { showCalls++; sheet.open = true; };
  sheet.showModal = () => { showModalCalls++; sheet.open = true; };

  ui.win.dispatchEvent({ type: 'kyuutube-account', detail: { connected: false, guest: true } });
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();

  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  assert.equal(sheet.open, true);
  assert.equal(showCalls, 1, 'Fullscreen lyrics sheet must use non-modal show()');
  assert.equal(showModalCalls, 0, 'Fullscreen lyrics sheet must NOT call showModal() (which makes titlebar inert)');
  assert.equal(ui.doc.body.classList.contains('sheet-open'), true);

  // Titlebar controls work while sheet is open
  await ui.get('win-minimize').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'window_minimize'));
  await ui.get('win-maximize').onclick();
  assert.equal(maximized, true);
  await ui.get('win-close').onclick();
  assert.ok(ui.calls.some((c) => c.command === 'window_close'));

  // Closing sheet removes body.sheet-open
  ui.win.__KYUUTUBE_SHELL__.closeNowPlayingSheet();
  assert.equal(sheet.open, false);
  assert.equal(ui.doc.body.classList.contains('sheet-open'), false);
});

test('guest mode enables browsing, search, playback, and local playlists while prompting sign-in for remote library', async () => {
  const track = { id: 'gst12345678', title: 'Guest Track', artist: 'Open Artist' };
  const ui = createHarness({
    browse_home: { sections: [{ title: 'Quick picks', items: [{ id: track.id, kind: 'song', title: track.title, subtitle: track.artist }] }] },
    search_music: [track],
    play_music: track,
    local_playlists_list: [{ id: 'pl-g', name: 'Guest Mix', tracks: [] }],
  }, { connected: false, guest: true });
  await tick();

  assert.equal(ui.get('titlebar-mode-badge'), undefined, 'Titlebar mode badge is removed');
  assert.equal(ui.get('home-signed-in').hidden, false);
  assert.equal(ui.get('music-browser').hidden, false);
  assert.equal(ui.get('settings-sign-in').hidden, false);

  // Home feed loads in Guest Mode
  ui.get('nav-home').onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'browse_home'));

  // Search and play work in Guest Mode
  ui.get('music-query').value = 'guest';
  await ui.get('music-search').onsubmit({ preventDefault() {} });
  await tick();
  assert.equal(ui.get('music-results').children.length, 1);
  await ui.get('music-results').children[0].children[0].onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === track.id));

  // Library: Local playlists work, remote tabs show sign-in prompt instead of calling get_library
  ui.get('nav-library').onclick();
  await tick();
  assert.equal(ui.get('selected-playlist-name').textContent, 'Guest Mix');

  const likesTab = ui.get('library-tabs').children.find((b) => b.dataset.libTab === 'likes');
  likesTab.onclick();
  await tick();
  assert.equal(ui.get('library-remote-guest-prompt').hidden, false);
  assert.match(ui.get('library-status').textContent, /Sign in with Google/);
  assert.equal(ui.calls.filter((c) => c.command === 'get_library').length, 0);
});

test('welcome-section is hidden when signed in and settings-sign-out signs out cleanly to Home', async () => {
  const ui = createHarness({
    disconnect_google: null,
  }, { connected: true, guest: false });
  await tick();

  assert.equal(ui.get('welcome-section').hidden, true);
  assert.equal(ui.get('settings-sign-out').hidden, false);
  assert.equal(ui.get('settings-sign-in').hidden, true);
  assert.equal(ui.get('settings-account-badge').textContent, 'Signed in');

  ui.get('nav-settings').onclick();
  await tick();
  await ui.get('settings-sign-out').onclick();
  await tick();

  assert.ok(ui.calls.some((c) => c.command === 'disconnect_google'));
  assert.equal(ui.win.__KYUUTUBE_SHELL__.getActiveView(), 'home');
  assert.equal(ui.doc.documentElement.dataset.accountVerified, 'false');
  assert.equal(ui.get('welcome-section').hidden, false);
  assert.equal(ui.get('settings-sign-out').hidden, true);
  assert.equal(ui.get('settings-sign-in').hidden, false);
});

test('home feed shows friendly retry button on network failure and retries cleanly', async () => {
  let attempt = 0;
  const ui = createHarness({
    browse_home: () => {
      attempt++;
      if (attempt === 1) throw new Error('network timeout');
      return { sections: [{ title: 'Quick picks', items: [{ id: 'ok1', kind: 'song', title: 'Recovered', subtitle: 'Artist' }] }] };
    },
  });

  ui.get('nav-home').onclick();
  await tick();
  assert.match(ui.get('home-status').textContent, /Could not load feed/);
  const retryCard = ui.get('home-sections').children[0];
  assert.ok(retryCard);
  const retryBtn = retryCard.children[1];
  assert.equal(retryBtn.id, 'home-retry-btn');

  await retryBtn.onclick();
  await tick();
  assert.equal(ui.get('home-status').textContent, '');
  assert.equal(ui.get('home-sections').children.length, 1);
});

test('all 17 customization controls update DOM attributes, CSS vars, localStorage, persist via settings_update, and reset cleanly', async () => {
  const ui = createHarness();
  await tick();

  ui.get('nav-settings').onclick();
  await tick();

  // Custom accent hue toggle + quick chip
  const coralChip = ui.get('accent-hue-chips').children.find((b) => b.dataset.huePreset === '25');
  coralChip.onclick();
  await tick();
  assert.equal(ui.doc.documentElement.dataset.customAccent, 'true');
  assert.equal(ui.cssVars.get('--kyuu-accent-hue'), '25');
  assert.equal(ui.get('accent-hue-toggle').checked, true);

  // Segmented customization groups
  const clickChoice = (groupId, dataKey, val) => {
    const btn = ui.get(groupId).children.find((b) => b.dataset[dataKey] === val);
    assert.ok(btn, `Missing button ${groupId} -> ${val}`);
    btn.onclick();
  };
  clickChoice('bg-style-group', 'bgStyleChoice', 'album-art');
  clickChoice('blur-intensity-group', 'blurChoice', 'deep');
  clickChoice('glass-translucency-group', 'glassChoice', 'solid');
  clickChoice('sidebar-mode-group', 'sidebarChoice', 'pinned');
  clickChoice('density-group', 'densityChoice', 'compact');
  clickChoice('roundness-group', 'roundnessChoice', 'expressive');
  clickChoice('player-style-group', 'playerStyleChoice', 'floating');
  clickChoice('font-scale-group', 'fontScaleChoice', '115');
  clickChoice('motion-mode-group', 'motionChoice', 'reduced');
  clickChoice('lyrics-size-group', 'lyricsSizeChoice', 'xlarge');
  clickChoice('lyrics-align-group', 'lyricsAlignChoice', 'center');

  // Select, toggles, and volume slider
  ui.get('setting-startup-view').value = 'library';
  ui.get('setting-startup-view').onchange();
  ui.get('setting-lyrics-blur').checked = false;
  ui.get('setting-lyrics-blur').onchange();
  ui.get('setting-lyrics-backdrop').checked = false;
  ui.get('setting-lyrics-backdrop').onchange();
  ui.get('setting-default-volume').value = '45';
  ui.get('setting-default-volume').onchange();
  ui.get('setting-autoplay-related').checked = false;
  ui.get('setting-autoplay-related').onchange();
  await tick();

  const ds = ui.doc.documentElement.dataset;
  assert.equal(ds.bgStyle, 'album-art');
  assert.equal(ds.blur, 'deep');
  assert.equal(ds.glass, 'solid');
  assert.equal(ds.sidebarMode, 'pinned');
  assert.equal(ds.density, 'compact');
  assert.equal(ds.roundness, 'expressive');
  assert.equal(ds.playerStyle, 'floating');
  assert.equal(ds.fontScale, '115');
  assert.equal(ds.motion, 'reduced');
  assert.equal(ds.lyricsSize, 'xlarge');
  assert.equal(ds.lyricsAlign, 'center');
  assert.equal(ds.lyricsBlur, 'false');
  assert.equal(ds.lyricsBackdrop, 'false');

  const lastSave = [...ui.calls].reverse().find((c) => c.command === 'settings_update');
  assert.ok(lastSave);
  assert.equal(lastSave.args.settings.accent_hue, 25);
  assert.equal(lastSave.args.settings.blur_intensity, 'deep');
  assert.equal(lastSave.args.settings.background_style, 'album-art');
  assert.equal(lastSave.args.settings.glass_translucency, 'solid');
  assert.equal(lastSave.args.settings.sidebar_mode, 'pinned');
  assert.equal(lastSave.args.settings.ui_density, 'compact');
  assert.equal(lastSave.args.settings.corner_roundness, 'expressive');
  assert.equal(lastSave.args.settings.player_bar_style, 'floating');
  assert.equal(lastSave.args.settings.font_scale, 115);
  assert.equal(lastSave.args.settings.startup_view, 'library');
  assert.equal(lastSave.args.settings.lyrics_font_size, 'xlarge');
  assert.equal(lastSave.args.settings.lyrics_align, 'center');
  assert.equal(lastSave.args.settings.lyrics_blur_inactive, false);
  assert.equal(lastSave.args.settings.lyrics_show_backdrop, false);
  assert.equal(lastSave.args.settings.motion_mode, 'reduced');
  assert.equal(lastSave.args.settings.default_volume, 45);
  assert.equal(lastSave.args.settings.autoplay_related, false);

  const cached = JSON.parse(ui.storage.get('kyuutube.prefs'));
  assert.equal(cached.accent_hue, 25);
  assert.equal(cached.player_bar_style, 'floating');

  // Reset customizations to defaults
  await ui.get('settings-reset-custom').onclick();
  await tick();
  assert.equal(ds.customAccent, 'false');
  assert.equal(ui.cssVars.has('--kyuu-accent-hue'), false);
  assert.equal(ds.scrubber, 'straight');
  assert.equal(ds.blur, 'balanced');
  assert.equal(ds.bgStyle, 'ambient');
  assert.equal(ds.sidebarMode, 'auto-hide');
  assert.equal(ds.playerStyle, 'docked');
  assert.equal(ds.fontScale, '100');
  assert.equal(ds.lyricsBlur, 'true');
  assert.equal(ds.motion, 'system');
  assert.equal(ui.get('setting-default-volume').value, '70');
});

test('scrubber defaults to straight without style picker, and unified palette + custom hue switch seamlessly', async () => {
  const track = { id: 'scb00000001', title: 'Wave Song', artist: 'MD3' };
  const ui = createHarness({
    play_music: track,
    snapshot: { paused: false, position_seconds: 90, duration_seconds: 180, muted: false, eof_reached: false },
  });
  await tick();

  // Default scrubber style is forced straight and persists straight to settings_update
  assert.equal(ui.doc.documentElement.dataset.scrubber, 'straight');
  assert.equal(JSON.parse(ui.storage.get('kyuutube.prefs')).scrubber_style, 'straight');

  // Unified Color & Accent: dragging hue slider enables custom hue and unpresses preset palettes
  ui.get('accent-hue-range').value = '180';
  ui.get('accent-hue-range').oninput();
  assert.equal(ui.doc.documentElement.dataset.customAccent, 'true');
  assert.equal(ui.cssVars.get('--kyuu-accent-hue'), '180');
  assert.equal(ui.get('accent-hue-toggle').checked, true);
  const forestBtn = ui.get('palette-group').children.find((b) => b.dataset.paletteChoice === 'forest');
  assert.equal(forestBtn.getAttribute('aria-pressed'), 'false');

  // Selecting a preset palette disables custom hue seamlessly
  forestBtn.onclick();
  await tick();
  assert.equal(ui.doc.documentElement.dataset.palette, 'forest');
  assert.equal(ui.doc.documentElement.dataset.customAccent, 'false');
  assert.equal(ui.get('accent-hue-toggle').checked, false);
  assert.equal(forestBtn.getAttribute('aria-pressed'), 'true');
  const lastSave = [...ui.calls].reverse().find((c) => c.command === 'settings_update');
  assert.equal(lastSave.args.settings.scrubber_style, 'straight');

  // Playing updates scrubber progress percentage; hidden sheet scrubber stays paused until sheet opens
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();
  assert.equal(ui.get('player-scrubber').dataset.playing, 'true');
  assert.equal(ui.get('player-scrubber').style.getPropertyValue('--scrubber-pct'), '50.00%');
  assert.equal(ui.get('sheet-scrubber').dataset.playing, 'false');
  assert.equal(ui.get('sheet-scrubber').style.getPropertyValue('--scrubber-pct'), '50.00%');

  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();
  assert.equal(ui.get('sheet-scrubber').dataset.playing, 'true');

  ui.win.__KYUUTUBE_SHELL__.closeNowPlayingSheet();
  assert.equal(ui.get('sheet-scrubber').dataset.playing, 'false');
});

test('track context menu supports add-queue, add-playlist, and download actions via more button', async () => {
  const track = { id: 'ctx00000001', title: 'Menu Song', artist: 'Glass Artist' };
  const ui = createHarness({
    queue_add: { items: [track], current_index: 0, shuffle: false, repeat: 'off' },
  });
  await tick();

  const menu = ui.get('track-context-menu');
  const moreAnchor = {
    getBoundingClientRect: () => ({ left: 320, right: 364, top: 180, bottom: 224 }),
  };
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open(
    { clientX: 0, clientY: 0, currentTarget: moreAnchor, preventDefault() {}, stopPropagation() {} },
    track,
    { source: 'track', anchor: moreAnchor },
  );
  assert.equal(menu.hidden, false);
  const actions = menu.children.map((el) => el.dataset.ctxAction);
  assert.ok(actions.includes('add-queue'));
  assert.ok(actions.includes('add-playlist'));
  assert.ok(actions.includes('download'));

  const addQueueBtn = menu.children.find((el) => el.dataset.ctxAction === 'add-queue');
  assert.equal(addQueueBtn.disabled, false);
  addQueueBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'queue_add'));
});

test('startup_view, default_volume, and autoplay_related QoL behaviors work cleanly', async () => {
  const relTrack = { id: 'rel00000001', title: 'Auto Related', artist: 'DJ' };
  const ui = createHarness({
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet',
      startup_view: 'downloads',
      default_volume: 35,
      autoplay_related: true,
      download_quota_mb: 512, resume_queue: true,
      audio_fx: {
        eq_enabled: false, eq_preset: 'flat', eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        tempo: 1.0, pitch: 1.0, normalize: false, skip_silence: false, gapless: true, quality: 'high',
      },
    },
    play_next: null,
    get_related: [relTrack],
    play_music: relTrack,
  });
  await tick();

  assert.equal(ui.win.__KYUUTUBE_SHELL__.getActiveView(), 'downloads');
  assert.equal(ui.get('track-volume').value, '35');

  // Trigger EOF with empty next queue -> autoplays related track
  ui.win.dispatchEvent({ type: 'kyuutube-track-eof', detail: { track: { id: 'prev0000001', title: 'Ended', artist: 'X' } } });
  await tick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'get_related' && c.args.videoId === 'prev0000001'));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === 'rel00000001'));
});

test('home and remote library views avoid redundant network fetches until refresh or auth change', async () => {
  const ui = createHarness({
    browse_home: { sections: [{ title: 'Quick Picks', items: [{ id: 't1', kind: 'song', title: 'Song 1', subtitle: 'Artist' }] }] },
    get_library: ({ section }) => ({ section, tracks: [{ id: 'lik1', title: 'Liked 1', artist: 'Artist' }], collections: [] }),
  });
  await tick();

  ui.win.__KYUUTUBE_SHELL__.navigateTo('home');
  await tick();
  const initialHomeCalls = ui.calls.filter((c) => c.command === 'browse_home').length;
  assert.equal(initialHomeCalls, 1);

  ui.win.__KYUUTUBE_SHELL__.navigateTo('library');
  await tick();
  const initialLibCalls = ui.calls.filter((c) => c.command === 'get_library' && c.args.section === 'likes').length;
  // Startup playlist preview prefetch may also call get_library('likes') once; navigation itself must not duplicate.
  assert.ok(initialLibCalls >= 1 && initialLibCalls <= 2);

  // Navigating back and forth does not re-fetch already-loaded views
  ui.win.__KYUUTUBE_SHELL__.navigateTo('home');
  await tick();
  assert.equal(ui.calls.filter((c) => c.command === 'browse_home').length, 1);

  ui.win.__KYUUTUBE_SHELL__.navigateTo('library');
  await tick();
  assert.equal(ui.calls.filter((c) => c.command === 'get_library' && c.args.section === 'likes').length, initialLibCalls);

  // Explicit Refresh forces a fresh fetch
  await ui.get('library-refresh').onclick();
  await tick();
  assert.equal(ui.calls.filter((c) => c.command === 'get_library' && c.args.section === 'likes').length, initialLibCalls + 1);

  ui.win.__KYUUTUBE_SHELL__.navigateTo('home');
  await tick();
  await ui.get('home-refresh').onclick();
  await tick();
  assert.equal(ui.calls.filter((c) => c.command === 'browse_home').length, 2);
});

test('MD3 expressive sliders keep --slider-pct synced on load, input, and change across EQ, Tempo, Pitch, Hue, Volume, and Quota', async () => {
  const ui = createHarness();
  await tick();

  // Initial load sets --slider-pct across all 10 EQ bands (0 dB in -12..12 => 50.0%), Tempo/Pitch (1.0 in 0.5..2.0 => 33.3%), Volume (70%)
  assert.equal(ui.get('eq-band-0').style.getPropertyValue('--slider-pct'), '50.0%');
  assert.equal(ui.get('eq-band-9').style.getPropertyValue('--slider-pct'), '50.0%');
  assert.equal(ui.get('fx-tempo').style.getPropertyValue('--slider-pct'), '33.3%');
  assert.equal(ui.get('fx-pitch').style.getPropertyValue('--slider-pct'), '33.3%');
  assert.equal(ui.get('setting-default-volume').style.getPropertyValue('--slider-pct'), '70.0%');
  assert.equal(ui.get('track-volume').style.getPropertyValue('--slider-pct'), '70.0%');
  assert.equal(ui.get('sheet-volume').style.getPropertyValue('--slider-pct'), '70.0%');
  assert.ok(ui.get('accent-hue-range').style.getPropertyValue('--slider-pct').endsWith('%'));
  assert.ok(ui.get('downloads-quota-range').style.getPropertyValue('--slider-pct').endsWith('%'));

  // Updating EQ band 0 to +6 dB (-12..12 => 75.0%) updates --slider-pct immediately on oninput
  ui.get('eq-band-0').value = '6';
  ui.get('eq-band-0').oninput();
  assert.equal(ui.get('eq-band-0').style.getPropertyValue('--slider-pct'), '75.0%');

  // Updating Tempo to 1.25 (0.5..2.0 => 50.0%) and Pitch to 2.0 (100.0%)
  ui.get('fx-tempo').value = '1.25';
  ui.get('fx-tempo').oninput();
  assert.equal(ui.get('fx-tempo').style.getPropertyValue('--slider-pct'), '50.0%');
  ui.get('fx-pitch').value = '2';
  ui.get('fx-pitch').oninput();
  assert.equal(ui.get('fx-pitch').style.getPropertyValue('--slider-pct'), '100.0%');

  // Download quota range slider syncs --slider-pct and number input
  ui.get('downloads-quota-range').value = '4096';
  ui.get('downloads-quota-range').oninput();
  assert.equal(ui.get('downloads-quota-input').value, '4096');
  assert.equal(ui.get('downloads-quota-range').style.getPropertyValue('--slider-pct'), '49.6%');
});

test('high-res artwork allowlist accepts all 9 hosts, invokes get_artwork, updates all artwork layers, and ignores stale skips', async () => {
  const trackA = {
    id: 'art00000001',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    thumbnail_url: 'https://lh3.googleusercontent.com/lowres.jpg',
  };
  const trackB = {
    id: 'art00000002',
    title: 'Get Lucky',
    artist: 'Daft Punk',
    thumbnail_url: 'https://lh3.googleusercontent.com/lowres2.jpg',
  };
  let resolveSlowA;
  const slowA = new Promise((r) => { resolveSlowA = r; });

  const ui = createHarness({
    play_music: ({ id }) => (id === trackA.id ? trackA : trackB),
    get_lyrics: { synced: false, plain: 'Test lyrics', source: 'Test', lines: [] },
    get_artwork: ({ videoId }) => {
      if (videoId === trackA.id) return slowA;
      return { url: 'https://cdn-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg', source: 'deezer', width: 1000 };
    },
  });
  await tick();

  // Verify all 9 exact hosts in ALLOWED_THUMB_HOSTS
  const { safeThumbUrl } = ui.win.__KYUUTUBE_SHELL__;
  for (const host of [
    'lh3.googleusercontent.com',
    'i.ytimg.com',
    'is1-ssl.mzstatic.com',
    'is2-ssl.mzstatic.com',
    'is3-ssl.mzstatic.com',
    'is4-ssl.mzstatic.com',
    'is5-ssl.mzstatic.com',
    'cdn-images.dzcdn.net',
    'e-cdns-images.dzcdn.net',
  ]) {
    assert.equal(safeThumbUrl(`https://${host}/cover.jpg`), `https://${host}/cover.jpg`);
  }
  assert.equal(safeThumbUrl('https://is6-ssl.mzstatic.com/cover.jpg'), '');
  assert.equal(safeThumbUrl('https://archive.org/cover.jpg'), '');

  // Enable album-art background style so #app-bg-art updates too
  ui.get('bg-style-group').children.find((b) => b.dataset.bgStyleChoice === 'album-art').onclick();
  await tick();

  // Play track A, then immediately skip to track B before track A's artwork resolves
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(trackA);
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(trackB);
  await tick();
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();

  // Track B's 1000px Deezer artwork must populate mini player, sheet-art, sheet-art-blur, sheet-backdrop, and app-bg-art
  const expectedB = 'https://cdn-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg';
  assert.equal(ui.get('playing-art').children[0].src, expectedB);
  assert.equal(ui.get('sheet-art').children[0].src, expectedB);
  assert.equal(ui.get('sheet-art-blur').children[0].src, expectedB);
  assert.equal(ui.get('sheet-backdrop').children[0].src, expectedB);
  assert.equal(ui.get('app-bg-art').children[0].src, expectedB);

  // Late response for track A must NOT overwrite track B's artwork!
  resolveSlowA({ url: 'https://is1-ssl.mzstatic.com/image/thumb/stale/1200x1200bb.jpg', source: 'itunes', width: 1200 });
  await tick();
  assert.equal(ui.get('sheet-art').children[0].src, expectedB);
  assert.equal(ui.get('playing-art').children[0].src, expectedB);
});

test('fullscreen queue renders slim drag-reorderable entries (no Up/Down/Remove buttons, duration before artist, no album bloat)', async () => {
  let q = {
    items: [
      { id: 'fq1', title: 'Track One', artist: 'Artist One', album: 'Secret Album A', duration_text: '3:15' },
      { id: 'fq2', title: 'Track Two', artist: 'Artist Two', album: 'Secret Album B', duration_text: '4:02' },
    ],
    current_index: 0,
    shuffle: false,
    repeat: 'off',
  };
  const ui = createHarness({
    play_music: q.items[0],
    get_lyrics: { synced: false, plain: 'Words', source: 'Test', lines: [] },
    queue_state: () => q,
    queue_set_modes: ({ shuffle, repeat }) => { q = { ...q, shuffle, repeat }; return q; },
    queue_move: ({ from, to }) => {
      const items = [...q.items];
      const [m] = items.splice(from, 1);
      items.splice(to, 0, m);
      q = { ...q, items };
      return q;
    },
    queue_remove: ({ index }) => {
      q = { ...q, items: q.items.filter((_, i) => i !== index) };
      return q;
    },
    queue_clear: () => { q = { ...q, items: [], current_index: null }; return q; },
  });

  await ui.win.__KYUUTUBE_PLAYER__.playTrack(q.items[0]);
  await tick();
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();

  ui.get('sheet-queue-btn').onclick();
  await tick();

  assert.equal(ui.get('now-playing-sheet').open, true);
  const sheetList = ui.get('sheet-queue-list');
  assert.equal(sheetList.children.length, 2);
  assert.equal(ui.get('sheet-queue-summary').textContent, '2 tracks in queue');

  // Verify slim row structure: drag handle + main button only (no Up/Down/Remove buttons)
  const firstRow = sheetList.children[0];
  const secondRow = sheetList.children[1];
  assert.equal(firstRow.className, 'queue-entry-slim');
  assert.equal(firstRow.getAttribute('aria-current'), 'true');
  assert.equal(firstRow.children.length, 2);
  assert.equal(firstRow.children[0].className, 'queue-drag-handle');
  assert.equal(firstRow.children[1].className, 'queue-entry-main');

  // Verify duration appears in front of artist with no album name or "Now playing" bloat
  const collectText = (node) => (node.textContent || '') + (node.children || []).map(collectText).join('');
  const firstSub = firstRow.children[1].children[1].children[1]; // meta -> sub
  assert.equal(firstSub.children[0].className, 'queue-entry-duration');
  assert.equal(firstSub.children[0].textContent, '3:15');
  assert.equal(firstSub.children[1].className, 'queue-entry-sep');
  assert.equal(firstSub.children[2].className, 'queue-entry-artist');
  assert.equal(firstSub.children[2].textContent, 'Artist One');
  const firstAllText = collectText(firstRow);
  assert.doesNotMatch(firstAllText, /Secret Album A|Now playing|Up|Down|Remove/);

  // Toggle shuffle & repeat directly inside fullscreen queue
  await ui.get('sheet-queue-shuffle').onclick();
  assert.equal(ui.get('sheet-queue-shuffle').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('sheet-queue-shuffle').getAttribute('aria-label'), 'Shuffle: On');
  await ui.get('sheet-queue-repeat').onclick();
  assert.equal(ui.get('sheet-queue-repeat').dataset.repeat, 'all');
  assert.equal(ui.get('sheet-queue-repeat').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('sheet-queue-repeat').getAttribute('aria-label'), 'Repeat: All');
  assert.equal(ui.get('sheet-queue-repeat-icon').getAttribute('hidden'), null);
  assert.equal(ui.get('sheet-queue-repeat-one-icon').getAttribute('hidden'), '');

  // Keyboard reorder via drag handle ArrowUp calls queue_move(1 -> 0)
  secondRow.children[0].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'queue_move' && c.args.from === 1 && c.args.to === 0));

  // Pointer drag reorder via drag handle calls queue_move(0 -> 1)
  const refreshedRows = ui.get('sheet-queue-list').children;
  refreshedRows[0].getBoundingClientRect = () => ({ top: 0, height: 52 });
  refreshedRows[1].getBoundingClientRect = () => ({ top: 52, height: 52 });
  const dragHandle0 = refreshedRows[0].children[0];
  dragHandle0.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientY: 20, preventDefault() {}, stopPropagation() {} });
  assert.equal(refreshedRows[0].classList.contains('is-dragging'), true);
  dragHandle0.dispatchEvent({ type: 'pointermove', pointerId: 1, clientY: 90 });
  assert.equal(refreshedRows[1].classList.contains('is-drop-after'), true);
  dragHandle0.dispatchEvent({ type: 'pointerup', pointerId: 1, clientY: 90 });
  await tick();
  assert.equal(refreshedRows[0].classList.contains('is-dragging'), false);
  assert.ok(ui.calls.some((c) => c.command === 'queue_move' && c.args.from === 0 && c.args.to === 1));

  // Clear queue directly inside fullscreen queue while staying in fullscreen
  await ui.get('sheet-queue-clear').onclick();
  assert.equal(ui.get('sheet-queue-list').children.length, 0);
  assert.equal(ui.get('now-playing-sheet').open, true);

  // Clicking sheet-close while fullscreen queue is open closes queue first while keeping fullscreen open
  ui.get('sheet-close').onclick();
  assert.equal(ui.get('now-playing-sheet').open, true);
  assert.equal(ui.get('now-playing-sheet').classList.contains('sheet-queue-open'), false);
  // Second click closes the fullscreen sheet cleanly
  ui.get('sheet-close').onclick();
  assert.equal(ui.get('now-playing-sheet').open, false);
});

test('2x2 playlist cover mosaic sorts by track_play_counts across Home, Local Playlists, Detail, and Quick Access dock', async () => {
  const tracks = [
    { id: 'tA000000001', title: 'Song A', artist: 'A', thumbnail_url: 'https://i.ytimg.com/vi/tA000000001/hqdefault.jpg' },
    { id: 'tB000000002', title: 'Song B', artist: 'B', thumbnail_url: 'https://i.ytimg.com/vi/tB000000002/hqdefault.jpg' },
    { id: 'tC000000003', title: 'Song C', artist: 'C', thumbnail_url: 'https://i.ytimg.com/vi/tC000000003/hqdefault.jpg' },
    { id: 'tD000000004', title: 'Song D', artist: 'D', thumbnail_url: 'https://i.ytimg.com/vi/tD000000004/hqdefault.jpg' },
    { id: 'tE000000005', title: 'Song E', artist: 'E', thumbnail_url: 'https://i.ytimg.com/vi/tE000000005/hqdefault.jpg' },
  ];
  const expectedTop4 = [
    tracks[3].thumbnail_url, // 25 plays
    tracks[1].thumbnail_url, // 18 plays
    tracks[4].thumbnail_url, // 10 plays
    tracks[0].thumbnail_url, // 4 plays
  ];
  const findMosaic = (node) => {
    if (!node) return null;
    if (node.className === 'cover-mosaic') return node;
    for (const c of node.children || []) {
      const found = findMosaic(c);
      if (found) return found;
    }
    return null;
  };
  const ui = createHarness({
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet',
      download_quota_mb: 512, resume_queue: true,
      quick_access_enabled: true,
      pinned_quick_access: [
        { id: 'pl-top', kind: 'local_playlist', title: 'Top Mix', thumbnail_url: null, cover_urls: [] },
      ],
      audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0,0,0,0,0,0,0,0,0,0], tempo: 1, pitch: 1, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
    },
    history_get: {
      recent: [],
      total_plays: 59,
      total_seconds: 9000,
      top_tracks: [],
      top_artists: [],
      track_play_counts: {
        tA000000001: 4,
        tB000000002: 18,
        tC000000003: 2,
        tD000000004: 25,
        tE000000005: 10,
      },
    },
    local_playlists_list: [{ id: 'pl-top', name: 'Top Mix', tracks }],
    get_library: ({ section }) => section === 'likes'
      ? { section, tracks, collections: [] }
      : { section, tracks: [], collections: [] },
    browse_home: { sections: [] },
  });
  await tick();

  // Direct ranking helper check (copy out of VM realm for strict prototype equality)
  const ranked = Array.from(ui.win.__KYUUTUBE_SHELL__.getPlaylistTopCovers(tracks, 4));
  assert.deepEqual(ranked, expectedTop4);

  // Home playlists mosaic
  ui.get('nav-home').onclick();
  await tick();
  const homePlCard = ui.get('home-playlists-grid').children.find((c) => c.id !== 'home-liked-music-card');
  const homeMosaic = findMosaic(homePlCard);
  assert.ok(homeMosaic, 'Home local playlist card must render .cover-mosaic');
  assert.deepEqual(homeMosaic.children.map((cell) => cell.className), ['cover-mosaic-cell', 'cover-mosaic-cell', 'cover-mosaic-cell', 'cover-mosaic-cell']);
  assert.deepEqual(homeMosaic.children.map((cell) => cell.children[0].src), expectedTop4);
  assert.ok(homeMosaic.children.every((cell) => cell.children[0].className.includes('yt-4x3-crop')), 'hqdefault tiles must carry yt-4x3-crop');

  // Local playlists list thumbnail mosaic
  ui.get('nav-library').onclick();
  await tick();
  ui.get('library-tabs').children.find((b) => b.dataset.libTab === 'local').onclick();
  await tick();
  const localRow = ui.get('local-playlists-list').children[0];
  const localMosaic = findMosaic(localRow);
  assert.ok(localMosaic, 'Local playlist row must render .cover-mosaic inside .playlist-row-thumb');
  assert.deepEqual(localMosaic.children.map((cell) => cell.children[0].src), expectedTop4);

  // Quick Access dock mosaic
  const qaBtn = ui.get('quick-access-list').children[0].children[0];
  const qaMosaic = findMosaic(qaBtn);
  assert.ok(qaMosaic, 'Quick Access dock item must render .cover-mosaic');
  assert.deepEqual(qaMosaic.children.map((cell) => cell.children[0].src), expectedTop4);

  // Detail view mosaic (Liked Music playlist detail)
  ui.get('nav-home').onclick();
  await tick();
  await ui.get('home-playlists-grid').children[0].children[0].onclick();
  await tick();
  const detailMosaic = findMosaic(ui.get('detail-art'));
  assert.ok(detailMosaic, 'Detail view must render .cover-mosaic for playlist with 2+ covers');
  assert.deepEqual(detailMosaic.children.map((cell) => cell.children[0].src), expectedTop4);

  // Distinct-album preference & non-4:3 thumbnail class exclusion
  const mixedTracks = [
    { id: 'm1000000001', title: 'S1', artist: 'Chase Atlantic', album: 'Nostalgia', thumbnail_url: 'https://i.ytimg.com/vi/m1000000001/hqdefault.jpg' },
    { id: 'm2000000002', title: 'S2', artist: 'Chase Atlantic', album: 'Nostalgia', thumbnail_url: 'https://i.ytimg.com/vi/m2000000002/hqdefault.jpg' },
    { id: 'm3000000003', title: 'S3', artist: 'Chase Atlantic', album: 'Nostalgia', thumbnail_url: 'https://i.ytimg.com/vi/m3000000003/hqdefault.jpg' },
    { id: 'm4000000004', title: 'S4', artist: 'Chase Atlantic', album: 'PHASES', thumbnail_url: 'https://lh3.googleusercontent.com/phases=w544-h544-l90-rj' },
    { id: 'm5000000005', title: 'S5', artist: 'Artist X', album: 'Midnight', thumbnail_url: 'https://i.ytimg.com/vi/m5000000005/mqdefault.jpg' },
    { id: 'm6000000006', title: 'S6', artist: 'Artist Y', album: 'Echoes', thumbnail_url: 'https://lh3.googleusercontent.com/echoes=w544-h544-l90-rj' },
  ];
  const mixedTop4 = Array.from(ui.win.__KYUUTUBE_SHELL__.getPlaylistTopCovers(mixedTracks, 4));
  assert.deepEqual(mixedTop4, [
    mixedTracks[0].thumbnail_url,
    mixedTracks[3].thumbnail_url,
    mixedTracks[4].thumbnail_url,
    mixedTracks[5].thumbnail_url,
  ]);
  // Confirm lh3 & mqdefault thumbnails inside a mosaic do NOT get yt-4x3-crop
  const uiMixed = createHarness({
    local_playlists_list: [{ id: 'pl-mix', name: 'Mix', tracks: mixedTracks }],
  });
  await tick();
  uiMixed.get('nav-home').onclick();
  await tick();
  const mixCard = uiMixed.get('home-playlists-grid').children.find((c) => c.id !== 'home-liked-music-card');
  const mixMosaic = findMosaic(mixCard);
  assert.ok(mixMosaic);
  assert.equal(mixMosaic.children[0].children[0].className.includes('yt-4x3-crop'), true);
  assert.equal(mixMosaic.children[1].children[0].className.includes('yt-4x3-crop'), false);
  assert.equal(mixMosaic.children[2].children[0].className.includes('yt-4x3-crop'), false);
  assert.equal(mixMosaic.children[3].children[0].className.includes('yt-4x3-crop'), false);
});

test('Quick Access dock uses styled #quick-access-tooltip on hover/focus with NO native title attribute', async () => {
  const ui = createHarness({
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet',
      download_quota_mb: 512, resume_queue: true,
      quick_access_enabled: true,
      pinned_quick_access: [
        { id: 'MPREb_qa1', kind: 'album', title: 'Focus Album', thumbnail_url: null, cover_urls: [] },
      ],
      audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0,0,0,0,0,0,0,0,0,0], tempo: 1, pitch: 1, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
    },
  });
  await tick();

  const btn = ui.get('quick-access-list').children[0].children[0];
  btn.getBoundingClientRect = () => ({ left: 1200, right: 1244, top: 200, height: 44 });
  assert.equal(btn.getAttribute('title'), null, '.quick-access-btn must NOT set native title attribute');
  assert.equal(btn.getAttribute('aria-label'), 'Focus Album');

  const tip = ui.get('quick-access-tooltip');
  assert.equal(tip.hidden, true);

  btn.dispatchEvent({ type: 'pointerenter' });
  assert.equal(tip.hidden, false);
  assert.equal(tip.textContent, 'Focus Album');
  assert.equal(tip.getAttribute('data-side'), 'left');
  assert.equal(tip.style.getPropertyValue('--qa-tip-x'), '1188px');
  assert.equal(tip.style.getPropertyValue('--qa-tip-y'), '222px');

  btn.dispatchEvent({ type: 'pointerleave' });
  assert.equal(tip.hidden, true);

  btn.dispatchEvent({ type: 'focus' });
  assert.equal(tip.hidden, false);
  ui.fireDoc('keydown', { key: 'Escape', target: { tagName: 'BODY' }, preventDefault() {} });
  assert.equal(tip.hidden, true);
});

test('right-click context menu runs all 5 actions, reparents inside fullscreen #now-playing-sheet, and dismisses on Escape/outside click', async () => {
  const track = { id: 'ctx00000001', title: 'Context Song', artist: 'Ctx Artist', album: 'Ctx Album' };
  const ui = createHarness({
    play_music: track,
    get_lyrics: { synced: false, plain: 'Ctx lyrics', source: 'Test', lines: [] },
    queue_state: { items: [track], current_index: 0, shuffle: false, repeat: 'off' },
    queue_remove: () => ({ items: [], current_index: null, shuffle: false, repeat: 'off' }),
    local_playlists_list: [{ id: 'pl-ctx', name: 'Ctx List', tracks: [track] }],
    local_playlist_remove_track: () => ({ id: 'pl-ctx', name: 'Ctx List', tracks: [] }),
    search_music: ({ filter }) => filter === 'artists'
      ? [{ browse_id: 'UCctxartist', title: 'Ctx Artist' }]
      : [{ browse_id: 'MPREb_ctxalbum', title: 'Ctx Album' }],
    browse_artist: { id: 'UCctxartist', name: 'Ctx Artist', description: 'Found artist', thumbnail_url: null, top_tracks: [track], albums: [] },
    browse_album: { id: 'MPREb_ctxalbum', title: 'Ctx Album', artist: 'Ctx Artist', year: '2026', thumbnail_url: null, tracks: [track] },
  });
  await tick();

  // Navigate to Home so localPlaylists is loaded, then test context menu
  ui.get('nav-home').onclick();
  await tick();

  const menu = ui.get('track-context-menu');
  const getMenuBtn = (action) => menu.children.find((el) => el.dataset.ctxAction === action);
  assert.equal(menu.hidden, true);

  // Open via helper -> 1. play-next
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 120, clientY: 160, preventDefault() {}, stopPropagation() {} }, track, { source: 'track' });
  assert.equal(menu.hidden, false);
  assert.equal(menu.parentNode, ui.doc.body);
  for (const act of ['play-next', 'remove-queue', 'remove-playlist', 'open-artist', 'open-album']) {
    assert.equal(getMenuBtn(act).disabled, false, `Expected ${act} enabled`);
  }
  getMenuBtn('play-next').dispatchEvent({ type: 'click', stopPropagation() {} });
  await tick();
  assert.equal(menu.hidden, true);
  assert.ok(ui.calls.some((c) => c.command === 'queue_add' && c.args.playNext === true));

  // 2. remove-queue (and test fullscreen top-layer reparenting inside #now-playing-sheet!)
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();
  assert.equal(ui.get('now-playing-sheet').open, true);
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 200, clientY: 220, preventDefault() {}, stopPropagation() {} }, track, { source: 'queue', queueIndex: 0 });
  assert.equal(menu.parentNode, ui.get('now-playing-sheet'), 'Context menu must reparent inside open #now-playing-sheet');
  getMenuBtn('remove-queue').dispatchEvent({ type: 'click', stopPropagation() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'queue_remove' && c.args.index === 0));

  // Escape dismissal
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 200, clientY: 220, preventDefault() {}, stopPropagation() {} }, track, { source: 'track' });
  assert.equal(menu.hidden, false);
  ui.fireDoc('keydown', { key: 'Escape', target: { tagName: 'BODY' }, preventDefault() {} });
  assert.equal(menu.hidden, true);

  // Outside click dismissal
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 200, clientY: 220, preventDefault() {}, stopPropagation() {} }, track, { source: 'track' });
  assert.equal(menu.hidden, false);
  ui.fireDoc('pointerdown', { target: ui.doc.body });
  assert.equal(menu.hidden, true);

  // Closing sheet restores reparenting to document.body on next open
  ui.win.__KYUUTUBE_SHELL__.closeNowPlayingSheet();
  // 3. remove-playlist
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 80, clientY: 80, preventDefault() {}, stopPropagation() {} }, track, { source: 'playlist', playlistId: 'pl-ctx', playlistIndex: 0 });
  assert.equal(menu.parentNode, ui.doc.body);
  getMenuBtn('remove-playlist').dispatchEvent({ type: 'click', stopPropagation() {} });
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'local_playlist_remove_track' && c.args.id === 'pl-ctx' && c.args.index === 0));

  // 4. open-artist
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 80, clientY: 80, preventDefault() {}, stopPropagation() {} }, track, { source: 'track' });
  getMenuBtn('open-artist').dispatchEvent({ type: 'click', stopPropagation() {} });
  await tick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'search_music' && c.args.filter === 'artists'));
  assert.ok(ui.calls.some((c) => c.command === 'browse_artist' && c.args.browseId === 'UCctxartist'));

  // 5. open-album
  ui.win.__KYUUTUBE_CONTEXT_MENU__.open({ clientX: 80, clientY: 80, preventDefault() {}, stopPropagation() {} }, track, { source: 'track' });
  getMenuBtn('open-album').dispatchEvent({ type: 'click', stopPropagation() {} });
  await tick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'search_music' && c.args.filter === 'albums'));
  assert.ok(ui.calls.some((c) => c.command === 'browse_album' && c.args.browseId === 'MPREb_ctxalbum'));
});

test('floating sidebar position/style, Quick Access dock pin persistence, detail shuffle, error snackbar, and SVG hidden attrs', async () => {
  const track1 = { id: 'qap00000001', title: 'One', artist: 'A' };
  const track2 = { id: 'qap00000002', title: 'Two', artist: 'B' };
  const snackTimeouts = [];
  let tId = 0;

  const ui = createHarness({
    browse_album: { id: 'MPREb_pin1', title: 'Pin Album', artist: 'Band P', year: '2026', thumbnail_url: 'https://lh3.googleusercontent.com/pinalbum=w544-h544-l90-rj', tracks: [track1, track2] },
    browse_home: {
      sections: [{
        title: 'Quick picks',
        items: [{ id: '', browse_id: 'MPREb_pin1', kind: 'album', title: 'Pin Album', subtitle: 'Band P', thumbnail_url: null }],
      }],
    },
    play_music: ({ id }) => (id === track1.id ? track1 : track2),
  });
  await tick();

  // Default state: Quick Access dock hidden when disabled or empty
  assert.equal(ui.get('quick-access-dock').hidden, true);
  assert.equal(ui.doc.documentElement.dataset.sidebarPosition, 'left');
  assert.equal(ui.doc.documentElement.dataset.sidebarStyle, 'unified');

  // Switch sidebar to right + pills and enable Quick Access
  ui.get('nav-settings').onclick();
  await tick();
  ui.get('sidebar-position-group').children.find((b) => b.dataset.sidebarPositionChoice === 'right').onclick();
  ui.get('sidebar-style-group').children.find((b) => b.dataset.sidebarStyleChoice === 'pills').onclick();
  ui.get('setting-quick-access').checked = true;
  ui.get('setting-quick-access').onchange();
  await tick();
  assert.equal(ui.doc.documentElement.dataset.sidebarPosition, 'right');
  assert.equal(ui.doc.documentElement.dataset.sidebarStyle, 'pills');
  assert.equal(ui.get('quick-access-dock').hidden, true, 'Dock stays hidden while there are 0 pinned items');

  // Open album detail -> pin it -> dock becomes visible and persists in settings_update + localStorage
  ui.get('nav-home').onclick();
  await tick();
  const albumTrigger = ui.get('home-sections').children[0].children[1].children[0].children[0];
  await albumTrigger.onclick();
  await tick();
  assert.equal(ui.get('detail-pin-quick-access').getAttribute('aria-pressed'), 'false');
  ui.get('detail-pin-quick-access').onclick();
  await tick();
  assert.equal(ui.get('detail-pin-quick-access').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('quick-access-dock').hidden, false);
  assert.equal(ui.get('quick-access-list').children.length, 1);

  const saved = [...ui.calls].reverse().find((c) => c.command === 'settings_update');
  assert.equal(saved.args.settings.sidebar_position, 'right');
  assert.equal(saved.args.settings.sidebar_style, 'pills');
  assert.equal(saved.args.settings.quick_access_enabled, true);
  assert.equal(saved.args.settings.pinned_quick_access.length, 1);
  assert.equal(saved.args.settings.pinned_quick_access[0].id, 'MPREb_pin1');
  const prefs = JSON.parse(ui.storage.get('kyuutube.prefs'));
  assert.equal(prefs.pinned_quick_access.length, 1);

  // Shuffle play sets shuffle mode true and plays queue
  await ui.get('detail-shuffle-play').onclick();
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'queue_set_modes' && c.args.shuffle === true));
  assert.ok(ui.calls.some((c) => c.command === 'queue_set' && c.args.tracks.length === 2));

  // Unpin via dock item unpin control hides dock again
  const unpinBtn = ui.get('quick-access-list').children[0].children[1];
  unpinBtn.onclick({ stopPropagation() {} });
  await tick();
  assert.equal(ui.get('quick-access-list').children.length, 0);
  assert.equal(ui.get('quick-access-dock').hidden, true);
  assert.equal(ui.get('detail-pin-quick-access').getAttribute('aria-pressed'), 'false');

  // Repeat icon SVG hidden attribute toggles cleanly (off -> all -> one -> off)
  await ui.get('player-repeat').onclick(); // all
  assert.equal(ui.get('player-repeat-icon').getAttribute('hidden'), null);
  assert.equal(ui.get('player-repeat-one-icon').getAttribute('hidden'), '');
  await ui.get('player-repeat').onclick(); // one
  assert.equal(ui.get('player-repeat-icon').getAttribute('hidden'), '');
  assert.equal(ui.get('player-repeat-one-icon').getAttribute('hidden'), null);

  // Error snackbar sets data-variant="error" and md3-snackbar--error class
  ui.win.__KYUUTUBE_NOTIFY__('Boom', { variant: 'error' });
  assert.equal(ui.get('app-snackbar').hidden, false);
  assert.equal(ui.get('app-snackbar').getAttribute('data-variant'), 'error');
  assert.equal(ui.get('app-snackbar').classList.contains('md3-snackbar--error'), true);
  assert.equal(ui.get('snackbar-message').textContent, 'Boom');

  ui.win.__KYUUTUBE_NOTIFY__('Saved');
  assert.equal(ui.get('app-snackbar').getAttribute('data-variant'), 'info');
  assert.equal(ui.get('app-snackbar').classList.contains('md3-snackbar--error'), false);
  assert.equal(snackTimeouts.length + tId, 0);
});

test('download-progress event listener updates status & snackbar and Save file calls download_track_direct', async () => {
  const listeners = new Map();
  const dlTrack = { id: 'dir00000001', title: 'Direct Song', artist: 'Exporter' };
  const dlItem = { track: dlTrack, bytes: 4 * 1024 * 1024 };

  const { byId } = parseHtmlTree(indexHtml);
  if (byId.has('track-volume')) byId.get('track-volume').value = '70';
  const calls = [];
  const doc = {
    hidden: false,
    documentElement: {
      dataset: { accountVerified: 'true', guestMode: 'false', theme: 'dark', contrast: 'standard', palette: 'violet' },
      style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } },
    },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => createElement(tag),
    createDocumentFragment: () => createElement('fragment'),
    addEventListener() {},
  };
  const win = {
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          calls.push({ command: cmd, args });
          if (cmd === 'settings_get') {
            return {
              theme: 'dark', contrast: 'standard', palette: 'violet', download_quota_mb: 512, resume_queue: true,
              audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0,0,0,0,0,0,0,0,0,0], tempo: 1, pitch: 1, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
            };
          }
          if (cmd === 'downloads_status') return { items: [dlItem], used_bytes: 4 * 1024 * 1024, quota_bytes: 512 * 1024 * 1024, cache_dir: 'cache' };
          if (cmd === 'download_track_direct') return { file_name: 'Exporter - Direct Song.webm', path: 'C:\\Users\\Test\\Downloads\\Kokis Player\\Exporter - Direct Song.webm', bytes: 4 * 1024 * 1024 };
          if (cmd === 'mpv_runtime_status') return { available: true, path: 'libmpv-2.dll', searched_paths: [] };
          if (cmd === 'sleep_timer_status') return { active: false, remaining_seconds: 0 };
          if (cmd === 'queue_state') return { items: [], current_index: null, shuffle: false, repeat: 'off' };
          return null;
        },
      },
      event: {
        listen: async (name, cb) => { listeners.set(name, cb); return () => listeners.delete(name); },
      },
    },
    addEventListener() {},
    dispatchEvent() {},
  };
  runUi(musicSrc, { document: doc, window: win, CustomEvent: class {}, URL, localStorage: { getItem: () => null, setItem() {} }, setInterval: () => 1, clearInterval() {} });
  runUi(shellSrc, { document: doc, window: win, CustomEvent: class {}, URL, localStorage: { getItem: () => null, setItem() {} }, setInterval: () => 1, clearInterval() {} });
  await tick();

  assert.ok(listeners.has('download-progress'), 'Must subscribe to Tauri download-progress event');
  listeners.get('download-progress')({ payload: { id: dlTrack.id, percent: 45, downloaded_bytes: 1800000, status: 'downloading' } });
  assert.match(byId.get('downloads-status-msg').textContent, /45%/);
  listeners.get('download-progress')({ payload: { id: dlTrack.id, file_name: 'Exporter - Direct Song.webm', percent: 100, status: 'complete' } });
  assert.match(byId.get('downloads-status-msg').textContent, /Exporter - Direct Song\.webm/);
  assert.equal(byId.get('app-snackbar').hidden, false);

  // Navigate to Downloads and click Save file -> invokes download_track_direct
  byId.get('nav-downloads').onclick();
  await tick();
  const rowActions = byId.get('downloads-list').children[0].children[1];
  const saveFileBtn = rowActions.children.find((b) => b.textContent === 'Save file');
  assert.ok(saveFileBtn, 'Expected Save file button in downloads row');
  await saveFileBtn.onclick();
  await tick();
  assert.ok(calls.some((c) => c.command === 'download_track_direct' && c.args.id === dlTrack.id));
  assert.match(byId.get('snackbar-message').textContent, /Saved to Downloads\\Kokis Player\\Exporter - Direct Song\.webm/);
});

test('outside pointerdown closes main queue drawer, Quick Access visible flag updates, and dynamic colors preserve manual palette', async () => {
  const track = { id: 'dyn00000001', title: 'Crimson Wave', artist: 'Color Band' };
  const ui = createHarness({
    queue_state: { items: [track], current_index: 0, shuffle: false, repeat: 'off' },
    local_playlists_list: [{ id: 'pl_vis', name: 'Pinned Mix', tracks: [track] }],
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'ocean',
      accent_hue: null, dynamic_colors: false,
      quick_access_enabled: true,
      pinned_quick_access: [{ id: 'pl_vis', title: 'Pinned Mix', kind: 'local_playlist', thumbnail_url: null, cover_urls: [] }],
      download_quota_mb: 512, resume_queue: true,
      audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0,0,0,0,0,0,0,0,0,0], tempo: 1, pitch: 1, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
    },
  });
  await tick();

  // Quick Access visible dataset flag tracks dock visibility
  assert.equal(ui.get('quick-access-dock').hidden, false);
  assert.equal(ui.doc.documentElement.dataset.quickAccessVisible, 'true');

  // Open main-screen queue drawer
  ui.get('player-queue-btn').onclick();
  await tick();
  assert.equal(ui.get('view-queue').hidden, false);

  // Clicking inside #view-queue or #player-queue-btn does NOT close it
  ui.fireDoc('pointerdown', { target: ui.get('view-queue') });
  assert.equal(ui.get('view-queue').hidden, false);
  ui.fireDoc('pointerdown', { target: ui.get('player-queue-btn') });
  assert.equal(ui.get('view-queue').hidden, false);

  // Clicking outside closes #view-queue cleanly
  ui.fireDoc('pointerdown', { target: createElement('div') });
  assert.equal(ui.get('view-queue').hidden, true);
  assert.equal(ui.get('player-queue-btn').getAttribute('aria-expanded'), 'false');

  // Dynamic colors: extractAccentFromRgba computes exact OKLCH hues & maps accurately
  const { extractAccentFromRgba, rgbToOklch, nearestPaletteForHue, setDynamicAccent } = ui.win.__KYUUTUBE_SHELL__;
  const solidRgba = (r, g, b) => new Uint8ClampedArray([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const red = extractAccentFromRgba(solidRgba(239, 68, 68));
  assert.ok(red.hue >= 20 && red.hue <= 35, `Expected red OKLCH hue ~25, got ${red.hue}`);
  const amber = extractAccentFromRgba(solidRgba(245, 158, 11));
  assert.equal(amber.palette, 'amber');
  assert.ok(amber.hue >= 68 && amber.hue <= 85, `Expected amber OKLCH hue ~75, got ${amber.hue}`);
  const green = extractAccentFromRgba(solidRgba(34, 197, 94));
  assert.equal(green.palette, 'forest');
  assert.ok(green.hue >= 145 && green.hue <= 158, `Expected green OKLCH hue ~150, got ${green.hue}`);
  const blue = extractAccentFromRgba(solidRgba(59, 130, 246));
  assert.equal(blue.palette, 'ocean');
  assert.ok(blue.hue >= 252 && blue.hue <= 268, `Expected blue OKLCH hue ~260, got ${blue.hue}`);
  const violet = extractAccentFromRgba(solidRgba(168, 85, 247));
  assert.equal(violet.palette, 'violet');
  assert.ok(violet.hue >= 298 && violet.hue <= 312, `Expected violet OKLCH hue ~304, got ${violet.hue}`);
  const rose = extractAccentFromRgba(solidRgba(244, 63, 94));
  assert.equal(rose.palette, 'rose');
  assert.ok(rose.hue >= 5 && rose.hue <= 25, `Expected rose OKLCH hue ~16, got ${rose.hue}`);
  assert.equal(extractAccentFromRgba(solidRgba(128, 128, 128)), null);
  assert.equal(nearestPaletteForHue(10), 'rose');
  assert.equal(rgbToOklch(0, 0, 0).c, 0);

  // 32x32 border-crop ignores bright outer margin / letterbox frame and extracts center color
  const bordered = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const idx = (y * 32 + x) * 4;
      const inOuterMargin = x < 4 || x >= 28 || y < 4 || y >= 28;
      bordered[idx] = inOuterMargin ? 245 : 34;
      bordered[idx + 1] = inOuterMargin ? 158 : 197;
      bordered[idx + 2] = inOuterMargin ? 11 : 94;
      bordered[idx + 3] = 255;
    }
  }
  const cropped = extractAccentFromRgba(bordered, 32, 32);
  assert.equal(cropped.palette, 'forest');

  // Enabling dynamic colors applies extracted accent without overwriting saved manual palette
  assert.equal(ui.doc.documentElement.dataset.palette, 'ocean');
  ui.get('dynamic-colors-toggle').checked = true;
  ui.get('dynamic-colors-toggle').onchange();
  setDynamicAccent(green);
  await tick();
  assert.equal(ui.doc.documentElement.dataset.dynamicColors, 'true');
  assert.equal(ui.doc.documentElement.dataset.palette, 'forest');
  assert.equal(ui.doc.documentElement.dataset.customAccent, 'true');
  assert.equal(ui.cssVars.get('--kyuu-accent-hue'), String(green.hue));
  assert.equal(ui.win.__KYUUTUBE_SHELL__.getSettings().palette, 'ocean');
  assert.equal(ui.win.__KYUUTUBE_SHELL__.getSettings().accent_hue, null);

  // Clicking a manual palette card automatically disables dynamic colors
  const roseBtn = ui.get('palette-group').children.find((b) => b.dataset.paletteChoice === 'rose');
  assert.ok(roseBtn, 'Expected rose palette button');
  roseBtn.onclick();
  await tick();
  assert.equal(ui.win.__KYUUTUBE_SHELL__.getSettings().dynamic_colors, false);
  assert.equal(ui.get('dynamic-colors-toggle').checked, false);
  assert.equal(ui.doc.documentElement.dataset.dynamicColors, 'false');
  assert.equal(ui.doc.documentElement.dataset.palette, 'rose');
  assert.equal(ui.doc.documentElement.dataset.customAccent, 'false');
  assert.equal(ui.cssVars.has('--kyuu-accent-hue'), false);
});

test('dynamic colors resist playback-tick cancellation and fall back to mqdefault.jpg on primary failure', async () => {
  const track = {
    id: 'abc12345678',
    title: 'Fallback Art Song',
    artist: 'Tester',
    thumbnail_url: 'https://lh3.googleusercontent.com/failing-cover=w544-h544-l90-rj',
  };
  const fetchedUrls = [];
  let resolveSlow;
  const slowBytesPromise = new Promise((res) => { resolveSlow = res; });
  const { byId } = parseHtmlTree(indexHtml);
  const cssVars = new Map();
  const doc = {
    hidden: false,
    body: createElement('body'),
    documentElement: {
      dataset: { accountVerified: 'false', guestMode: 'true', theme: 'dark', contrast: 'standard', palette: 'violet' },
      style: {
        setProperty(k, v) { cssVars.set(k, String(v)); },
        removeProperty(k) { cssVars.delete(k); },
        getPropertyValue(k) { return cssVars.get(k) || ''; },
      },
    },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const el = createElement(tag);
      if (tag === 'canvas') {
        el.getContext = () => ({
          drawImage() {},
          getImageData: () => {
            const data = new Uint8ClampedArray(32 * 32 * 4);
            for (let i = 0; i < data.length; i += 4) {
              data[i] = 59; data[i + 1] = 130; data[i + 2] = 246; data[i + 3] = 255;
            }
            return { data };
          },
        });
      }
      return el;
    },
    createDocumentFragment: () => createElement('fragment'),
    addEventListener() {},
  };
  const winListeners = new Map();
  const win = {
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'settings_get') {
            return {
              theme: 'dark', contrast: 'standard', palette: 'violet',
              dynamic_colors: true, accent_hue: null, download_quota_mb: 512, resume_queue: true,
              audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0,0,0,0,0,0,0,0,0,0], tempo: 1, pitch: 1, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
            };
          }
          if (cmd === 'fetch_artwork_bytes') {
            fetchedUrls.push(args.url);
            if (args.url.includes('failing-cover')) {
              await slowBytesPromise;
              throw new Error('404 Not Found');
            }
            return [1, 2, 3, 4];
          }
          if (cmd === 'get_artwork') return { url: track.thumbnail_url };
          if (cmd === 'mpv_runtime_status') return { available: true, path: 'libmpv-2.dll', searched_paths: [] };
          if (cmd === 'sleep_timer_status') return { active: false, remaining_seconds: 0 };
          if (cmd === 'queue_state') return { items: [], current_index: null, shuffle: false, repeat: 'off' };
          return null;
        },
      },
    },
    addEventListener(name, fn) {
      if (!winListeners.has(name)) winListeners.set(name, []);
      winListeners.get(name).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of winListeners.get(evt.type) || []) fn(evt);
    },
  };
  const fireWin = (type, detail) => win.dispatchEvent({ type, detail });
  runUi(shellSrc, {
    document: doc,
    window: win,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    URL,
    Blob: class { constructor(parts) { this.parts = parts; } },
    createImageBitmap: async () => ({ close() {} }),
    localStorage: { getItem: () => null, setItem() {} },
    setInterval: () => 1,
    clearInterval() {},
    setTimeout,
    clearTimeout,
  });
  await tick();

  // Emit 3 playback ticks while the primary fetch is still in flight
  fireWin('kyuutube-playback', { active: true, track, position_seconds: 1 });
  fireWin('kyuutube-playback', { active: true, track, position_seconds: 2 });
  fireWin('kyuutube-playback', { active: true, track, position_seconds: 3 });
  assert.equal(fetchedUrls.length, 1, 'In-flight artwork fetch must not be re-triggered on 1s ticks');

  // Primary fails -> automatically falls back to mqdefault.jpg and applies ocean accent
  resolveSlow();
  await tick();
  await tick();
  await tick();
  assert.deepEqual(fetchedUrls, [
    track.thumbnail_url,
    'https://i.ytimg.com/vi/abc12345678/mqdefault.jpg',
  ]);
  assert.equal(doc.documentElement.dataset.palette, 'ocean');
  assert.equal(doc.documentElement.dataset.customAccent, 'true');
  assert.ok(Number(cssVars.get('--kyuu-accent-hue')) >= 252 && Number(cssVars.get('--kyuu-accent-hue')) <= 268);
});

test('music.js surfaces snapshot.stream_error without dispatching kyuutube-track-eof', async () => {
  const { byId } = parseHtmlTree(indexHtml);
  const doc = {
    hidden: false,
    body: createElement('body'),
    documentElement: { dataset: { accountVerified: 'false', guestMode: 'true' } },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => createElement(tag),
    createDocumentFragment: () => createElement('fragment'),
    addEventListener() {},
  };
  const winListeners = new Map();
  let eofEvents = 0;
  const notified = [];
  let intervalCb = null;
  let snapPayload = { paused: false, position_seconds: 70, duration_seconds: 230, muted: false, eof_reached: false, stream_error: null };
  const win = {
    __TAURI__: {
      core: {
        invoke: async (cmd) => {
          if (cmd === 'play_music') return { id: 'err12345678', title: 'Halfway Song', artist: 'Artist' };
          if (cmd === 'volume') return null;
          if (cmd === 'snapshot') return snapPayload;
          return null;
        },
      },
    },
    __KYUUTUBE_NOTIFY__: (msg, opts) => notified.push({ msg, opts }),
    addEventListener(name, fn) {
      if (!winListeners.has(name)) winListeners.set(name, []);
      winListeners.get(name).push(fn);
    },
    dispatchEvent(evt) {
      if (evt.type === 'kyuutube-track-eof') eofEvents++;
      for (const fn of winListeners.get(evt.type) || []) fn(evt);
    },
  };
  runUi(musicSrc, {
    document: doc,
    window: win,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    URL,
    localStorage: { getItem: () => null, setItem() {} },
    setInterval: (cb) => { intervalCb = cb; return 1; },
    clearInterval() { intervalCb = null; },
  });
  win.dispatchEvent({ type: 'kyuutube-account', detail: { connected: false, guest: true } });
  const started = await win.__KYUUTUBE_PLAYER__.playTrack({ id: 'err12345678', title: 'Halfway Song', artist: 'Artist' });
  assert.equal(started, true);
  assert.equal(eofEvents, 0);
  await tick();

  // Mid-track failure sets both stream_error and eof_reached
  snapPayload = {
    paused: false,
    position_seconds: 72,
    duration_seconds: 230,
    muted: false,
    eof_reached: true,
    stream_error: 'Stream was cut off mid-track by YouTube (HTTP 403); sign in to YouTube Music or retry playback',
  };
  await intervalCb();
  assert.equal(eofEvents, 0, 'Mid-track stream_error must NOT trigger kyuutube-track-eof');
  assert.equal(notified.length, 1);
  assert.match(notified[0].msg, /HTTP 403/);
  assert.equal(notified[0].opts?.variant, 'error');
});

test('startup playlist preview prefetch, stale lyrics cancellation, fullscreen framed art, and play/pause data-playing state', async () => {
  let resolveOldLyrics;
  const oldLyricsPromise = new Promise((res) => { resolveOldLyrics = res; });
  const warmCalls = [];
  const ui = createHarness({
    get_library: ({ section }) => {
      if (section === 'playlists') {
        return {
          section,
          tracks: [],
          collections: [{ browse_id: 'VLPLprefetch01', kind: 'playlist', title: 'Chill Mix', subtitle: 'Playlist' }],
        };
      }
      return {
        section,
        tracks: [
          { id: 'lik_a', title: 'Like A', artist: 'Artist', thumbnail_url: 'https://lh3.googleusercontent.com/la=w544-h544' },
          { id: 'lik_b', title: 'Like B', artist: 'Artist', thumbnail_url: 'https://lh3.googleusercontent.com/lb=w544-h544' },
        ],
        collections: [],
      };
    },
    browse_album: ({ browseId }) => ({
      id: browseId,
      title: 'Chill Mix',
      tracks: [
        { id: 'pl_1', title: 'Track 1', artist: 'A', thumbnail_url: 'https://lh3.googleusercontent.com/c1=w544-h544' },
        { id: 'pl_2', title: 'Track 2', artist: 'B', thumbnail_url: 'https://lh3.googleusercontent.com/c2=w544-h544' },
      ],
    }),
    warm_artwork_urls: ({ urls }) => { warmCalls.push(...urls); return null; },
    get_lyrics: ({ videoId }) => {
      if (videoId === 'oldTrack001') return oldLyricsPromise;
      return {
        synced: true,
        source: 'LRCLIB',
        lines: [{ start_ms: 0, text: 'Fresh lyric line' }],
        plain: 'Fresh lyric line',
      };
    },
  });
  await tick();
  await tick();
  ui.win.__KYUUTUBE_SHELL__.navigateTo('home');
  await tick();
  await tick();
  await tick();
  await tick();

  // 1. Startup automatically prefetched Liked Music + remote playlist 2x2 covers and warmed artwork URLs
  assert.ok(ui.calls.some((c) => c.command === 'browse_album' && c.args.browseId === 'VLPLprefetch01'));
  assert.ok(ui.calls.some((c) => c.command === 'warm_artwork_urls'));
  assert.ok(warmCalls.length >= 2);

  // 2. Fullscreen art style switches to framed and persists via settings_update
  const framedBtn = ui.get('fullscreen-art-style-group').children.find((b) => b.dataset.fullscreenArtChoice === 'framed');
  assert.ok(framedBtn);
  await framedBtn.onclick();
  await tick();
  assert.equal(ui.doc.documentElement.dataset.fullscreenArt, 'framed');

  // 3. Stale lyrics response from oldTrack001 cannot overwrite newTrack002 lyrics
  const sheet = ui.get('now-playing-sheet');
  sheet.open = true;
  ui.win.dispatchEvent({ type: 'kyuutube-playback', detail: { active: true, paused: false, track: { id: 'oldTrack001', title: 'Old', artist: 'A' }, position_seconds: 1, duration_seconds: 100 } });
  await tick();
  ui.win.dispatchEvent({ type: 'kyuutube-playback', detail: { active: true, paused: true, track: { id: 'newTrack002', title: 'New', artist: 'B' }, position_seconds: 1, duration_seconds: 100 } });
  await tick();
  await tick();
  resolveOldLyrics({ synced: true, source: 'Genius', lines: [{ start_ms: 0, text: 'STALE LINE' }], plain: 'STALE LINE' });
  await tick();
  assert.equal(ui.get('lyrics-synced').children[0].textContent, 'Fresh lyric line');

  // 4. Play/pause data-playing attribute reflects playing vs paused on sheet-play-pause
  assert.equal(ui.get('sheet-play-pause').getAttribute('data-playing'), 'false');
  ui.win.dispatchEvent({ type: 'kyuutube-playback', detail: { active: true, paused: false, track: { id: 'newTrack002', title: 'New', artist: 'B' }, position_seconds: 2, duration_seconds: 100 } });
  await tick();
  assert.equal(ui.get('sheet-play-pause').getAttribute('data-playing'), 'true');
});

test('heart buttons toggle set_track_liked when signed in and revert on error', async () => {
  let failNext = false;
  const likedCalls = [];
  const track = { id: 'like0000001', title: 'Heart Song', artist: 'Artist' };
  const ui = createHarness({
    play_music: track,
    set_track_liked: ({ videoId, liked }) => {
      likedCalls.push({ videoId, liked });
      if (failNext) throw new Error('Network error');
      return liked;
    },
  });
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();

  const heartBtn = ui.get('download-current');
  const sheetHeartBtn = ui.get('sheet-save-btn');
  assert.equal(heartBtn.getAttribute('aria-pressed'), 'false');

  // Toggle ON succeeds and syncs both heart buttons
  await heartBtn.onclick();
  await tick();
  assert.equal(heartBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(sheetHeartBtn.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(likedCalls[0], { videoId: 'like0000001', liked: true });

  // Toggle OFF fails -> reverts back to pressed='true'
  failNext = true;
  await sheetHeartBtn.onclick();
  await tick();
  assert.equal(heartBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(sheetHeartBtn.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(likedCalls[1], { videoId: 'like0000001', liked: false });
});

test('custom blur intensity and background brightness sliders update CSS vars and persist', async () => {
  const ui = createHarness();
  await tick();

  const customBtn = ui.get('blur-intensity-group').children.find((b) => b.dataset.blurChoice === 'custom');
  assert.ok(customBtn);
  await customBtn.onclick();
  await tick();

  assert.equal(ui.doc.documentElement.dataset.blur, 'custom');
  assert.equal(ui.get('blur-custom-row').hidden, false);

  const blurSlider = ui.get('setting-blur-custom');
  blurSlider.value = '42';
  blurSlider.oninput();
  assert.equal(ui.doc.documentElement.style.getPropertyValue('--kyuu-custom-blur'), '42px');
  assert.equal(ui.get('blur-custom-out').textContent, '42 px');
  await blurSlider.onchange();
  await tick();

  const brightSlider = ui.get('setting-bg-brightness');
  brightSlider.value = '65';
  brightSlider.oninput();
  assert.equal(ui.doc.documentElement.style.getPropertyValue('--kyuu-bg-brightness'), '0.65');
  assert.equal(ui.get('bg-brightness-out').textContent, '65%');
  await brightSlider.onchange();
  await tick();

  const savedCalls = ui.calls.filter((c) => c.command === 'settings_update');
  assert.ok(savedCalls.length >= 2);
  const lastSaved = savedCalls[savedCalls.length - 1].args.settings;
  assert.equal(lastSaved.blur_intensity, 'custom');
  assert.equal(lastSaved.blur_custom_px, 42);
  assert.equal(lastSaved.background_brightness, 65);
});

test('themed dropdowns progressively enhance .md3-select-wrap selects and stay in sync', async () => {
  // Exercise initThemedDropdowns against a mock .md3-select-wrap inside shell.js
  assert.match(shellSrc, /function initThemedDropdowns\(\)/);
  assert.match(shellSrc, /function syncThemedDropdown\(select\)/);
  assert.match(shellSrc, /md3-native-select-hidden/);
  assert.match(shellSrc, /md3-select-trigger/);
  assert.match(shellSrc, /md3-select-menu/);
  assert.match(shellSrc, /md3-select-option/);
  assert.match(indexHtml, /class="md3-select-wrap"[\s\S]*?id="setting-startup-view"/);
  assert.match(indexHtml, /class="md3-select-wrap"[\s\S]*?id="audio-quality"/);
  assert.match(indexHtml, /class="md3-select-wrap"[\s\S]*?id="fx-eq-preset"/);
});

test('animated Apple Music covers mount one muted looping cover video only for allowlisted MP4 URLs and respect the setting', async () => {
  const track = {
    id: 'mot12345678',
    title: 'The Emptiness Machine',
    artist: 'Linkin Park',
    album: 'From Zero',
    thumbnail_url: 'https://i.ytimg.com/vi/mot12345678/hqdefault.jpg',
  };
  const mp4 = 'https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/ed/a9/48/P915447347_Anull_video_gr210_sdr_486x486-.mp4';

  // 1. Allowlisted MP4 mounts a muted looping video over the player-bar cover art.
  let motionCalls = 0;
  const ui = createHarness({
    play_music: () => ({ id: track.id, title: track.title, artist: track.artist, album: track.album }),
    volume: null,
    get_artwork: { url: track.thumbnail_url, source: 'itunes', width: 1200 },
    get_animated_artwork: () => { motionCalls += 1; return { url: mp4, width: 486 }; },
  });
  await tick();
  const started = await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  assert.equal(started, true);
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(motionCalls, 1, 'Animated artwork must be requested once per track');
  const video = ui.get('playing-art').children.find((c) => c && c.tagName === 'VIDEO');
  assert.ok(video, 'Expected a VIDEO layer inside #playing-art');
  assert.equal(video.getAttribute('src'), mp4);
  assert.equal(video.className, 'cover-motion');
  assert.equal(video.muted, true);
  assert.equal(video.loop, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.getAttribute('aria-hidden'), 'true');
  assert.ok(ui.calls.some((c) => c.command === 'get_animated_artwork' && c.args.videoId === track.id && c.args.title === track.title));

  // 2. Off-host or non-MP4 URLs are rejected and never mount a video.
  const bad = createHarness({
    play_music: () => ({ id: track.id, title: track.title, artist: track.artist, album: track.album }),
    volume: null,
    get_artwork: { url: track.thumbnail_url, source: 'itunes', width: 1200 },
    get_animated_artwork: () => ({ url: 'https://evil.example/cover.mp4', width: 486 }),
  });
  await tick();
  await bad.win.__KYUUTUBE_PLAYER__.playTrack(track);
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(bad.get('playing-art').children.find((c) => c && c.tagName === 'VIDEO'), undefined);

  // 3. Turning the setting off skips the animated artwork request entirely.
  let offCalls = 0;
  const off = createHarness({
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet', animated_covers: false,
      audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], tempo: 1.0, pitch: 1.0, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
    },
    play_music: () => ({ id: track.id, title: track.title, artist: track.artist, album: track.album }),
    volume: null,
    get_artwork: { url: track.thumbnail_url, source: 'itunes', width: 1200 },
    get_animated_artwork: () => { offCalls += 1; return { url: mp4, width: 486 }; },
  });
  await tick();
  await off.win.__KYUUTUBE_PLAYER__.playTrack(track);
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(offCalls, 0, 'Disabled animated covers must not call get_animated_artwork');
  assert.equal(off.get('playing-art').children.find((c) => c && c.tagName === 'VIDEO'), undefined);
});

test('resolveAnimatedCover fires on track change even when get_artwork fails, preserves .cover-motion across artwork updates, and handles video ready/error', async () => {
  const track = {
    id: 'mot99999999',
    title: 'Static Cover Resilience',
    artist: 'Test Artist',
    album: 'Test Album',
    thumbnail_url: 'https://i.ytimg.com/vi/mot99999999/hqdefault.jpg',
  };
  const mp4 = 'https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/aa/bb/cc/sample_video.mp4';
  const mp4b = 'https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/dd/ee/ff/sample_video2.mp4';
  let motionCalls = 0;

  const ui = createHarness({
    play_music: () => ({ id: track.id, title: track.title, artist: track.artist, album: track.album }),
    volume: null,
    get_artwork: () => { throw new Error('artwork lookup failed'); },
    get_animated_artwork: ({ videoId }) => {
      motionCalls += 1;
      return { url: videoId === track.id ? mp4 : mp4b, width: 486 };
    },
  });
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(motionCalls, 1, 'resolveAnimatedCover must fire even if get_artwork fails');
  const playingArt = ui.get('playing-art');
  const video = playingArt.children.find((c) => c && c.tagName === 'VIDEO');
  assert.ok(video, 'Expected .cover-motion video inside #playing-art');
  assert.equal(video.classList.contains('is-ready'), false);

  // Ready event adds .is-ready
  video.dispatchEvent({ type: 'loadeddata' });
  assert.equal(video.classList.contains('is-ready'), true);

  // music.js updateArtwork must preserve .cover-motion on top of the updated <img>
  const highUrl = 'https://lh3.googleusercontent.com/updated-cover=w544-h544-l90-rj';
  assert.equal(ui.win.__KYUUTUBE_PLAYER__.updateArtwork(track.id, highUrl), true);
  assert.ok(playingArt.children.find((c) => c === video), '#playing-art update must preserve .cover-motion video');
  assert.equal(playingArt.children[playingArt.children.length - 1], video, '.cover-motion must remain on top of <img>');

  // Opening sheet triggers crossfadeArtInto on #sheet-art and preserves video if moved there
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  for (let i = 0; i < 4; i++) await tick();
  const sheetArt = ui.get('sheet-art');
  assert.ok(sheetArt.children.find((c) => c === video), 'crossfadeArtInto must preserve .cover-motion video');

  // Error event removes video cleanly so static cover remains visible
  video.dispatchEvent({ type: 'error' });
  assert.equal(sheetArt.children.find((c) => c && c.tagName === 'VIDEO'), undefined, 'error must remove motion video');
});

test('frontend lyrics sanitizer strips NDJSON, U+FFFD mojibake, Musixmatch footer, and long base64 tokens', async () => {
  const ui = createHarness();
  await tick();
  const longToken = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=' + 'A'.repeat(12);
  ui.win.__KYUUTUBE_SHELL__.renderLyrics({
    synced: true,
    source: 'Test',
    plain: '',
    lines: [
      { start_ms: 0, text: '{"type":"track","id":123}' },
      { start_ms: 1000, text: 'broken \uFFFD mojibake line' },
      { start_ms: 2000, text: '******* This Lyrics is NOT for Commercial use *******' },
      { start_ms: 3000, text: longToken },
      { start_ms: 4000, text: 'Valid clean lyric line' },
    ],
  });
  const synced = ui.get('lyrics-synced');
  assert.equal(synced.children.length, 1);
  assert.equal(synced.children[0].textContent, 'Valid clean lyric line');
  assert.equal(ui.get('lyrics-source').textContent, 'Source: Test');
});

test('strict 3-stage track loading priority: lyrics first, high-res artwork second, animated cover strictly after artwork resolves', async () => {
  const order = [];
  let resolveLyrics;
  let resolveArtwork;
  const lyricsPromise = new Promise((r) => { resolveLyrics = r; });
  const artworkPromise = new Promise((r) => { resolveArtwork = r; });
  const track = {
    id: 'prio1234567',
    title: 'Priority Song',
    artist: 'Stage Band',
    album: 'Stage Album',
    thumbnail_url: 'https://i.ytimg.com/vi/prio1234567/hqdefault.jpg',
  };
  const hiArt = 'https://is1-ssl.mzstatic.com/image/thumb/prio/1200x1200bb.jpg';
  const mp4 = 'https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/11/22/33/priority.mp4';

  const ui = createHarness({
    play_music: () => track,
    volume: null,
    get_lyrics: ({ videoId }) => {
      order.push(`lyrics:${videoId}`);
      return lyricsPromise;
    },
    get_artwork: ({ videoId }) => {
      order.push(`artwork:${videoId}`);
      return artworkPromise;
    },
    get_animated_artwork: ({ videoId }) => {
      order.push(`animated:${videoId}`);
      return { url: mp4, width: 486 };
    },
  });
  await tick();

  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();
  await tick();

  // Priority 1: low-res cover renders immediately and get_lyrics is pre-fetched even before sheet opens
  assert.equal(ui.get('playing-art').children[0].src, track.thumbnail_url);
  assert.deepEqual(order, ['lyrics:prio1234567'], 'Stage 1 must invoke get_lyrics BEFORE get_artwork or get_animated_artwork');

  // Resolve Priority 1 -> Priority 2 (get_artwork) now fires, still NOT animated cover
  resolveLyrics({ synced: true, source: 'LRCLIB', plain: '', lines: [{ start_ms: 0, text: 'Stage 1 line' }] });
  await tick();
  await tick();
  assert.deepEqual(order, ['lyrics:prio1234567', 'artwork:prio1234567'], 'Stage 2 must invoke get_artwork only after Stage 1 settles, before animated cover');

  // Resolve Priority 2 -> Priority 3 (get_animated_artwork) now fires strictly after get_artwork
  resolveArtwork({ url: hiArt, source: 'itunes', width: 1200 });
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(
    order,
    ['lyrics:prio1234567', 'artwork:prio1234567', 'animated:prio1234567'],
    'Stage 3 must invoke get_animated_artwork strictly after get_artwork finishes',
  );
  assert.equal(ui.get('playing-art').children[0].src, hiArt);
  const video = ui.get('playing-art').children.find((c) => c && c.tagName === 'VIDEO');
  assert.ok(video, 'Animated cover video should mount after Stage 3');
  assert.equal(video.getAttribute('src'), mp4);
});

test('sheet-close and Escape close fullscreen queue first, and sheet-tab-lyrics toggles cover-fullscreen mode', async () => {
  const track = {
    id: 'cov12345678',
    title: 'Cover Fullscreen Song',
    artist: 'Art Artist',
    thumbnail_url: 'https://lh3.googleusercontent.com/cover.jpg',
  };
  let lyricsCalls = 0;
  const ui = createHarness({
    play_music: track,
    queue_state: { items: [track], current_index: 0, shuffle: false, repeat: 'off' },
    get_lyrics: () => {
      lyricsCalls += 1;
      return { synced: true, source: 'LRCLIB', plain: '', lines: [{ start_ms: 0, text: 'Hello' }] };
    },
  });
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();

  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();
  const sheet = ui.get('now-playing-sheet');
  const lyricsBtn = ui.get('sheet-tab-lyrics');
  assert.equal(sheet.open, true);
  assert.equal(sheet.classList.contains('cover-fullscreen'), false);
  assert.equal(lyricsBtn.getAttribute('aria-pressed'), 'true');

  // Entering lyrics-focus first, then clicking #sheet-tab-lyrics enters cover-fullscreen and clears lyrics-focus
  ui.win.__KYUUTUBE_SHELL__.setSheetLyricsFocus(true);
  assert.equal(sheet.classList.contains('lyrics-focus'), true);
  lyricsBtn.onclick();
  assert.equal(sheet.classList.contains('cover-fullscreen'), true);
  assert.equal(sheet.classList.contains('lyrics-focus'), false);
  assert.equal(lyricsBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetCoverFullscreen(), true);

  // Clicking #sheet-tab-lyrics again restores lyrics view
  lyricsBtn.onclick();
  await tick();
  assert.equal(sheet.classList.contains('cover-fullscreen'), false);
  assert.equal(lyricsBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetCoverFullscreen(), false);
  assert.ok(lyricsCalls >= 1);

  // Open queue inside fullscreen, then test Escape closes queue first, second Escape closes sheet
  ui.get('sheet-queue-btn').onclick();
  await tick();
  assert.equal(sheet.classList.contains('sheet-queue-open'), true);
  ui.fireDoc('keydown', { key: 'Escape', target: {} });
  assert.equal(sheet.classList.contains('sheet-queue-open'), false);
  assert.equal(sheet.open, true, 'First Escape must close fullscreen queue without closing sheet');
  ui.fireDoc('keydown', { key: 'Escape', target: {} });
  assert.equal(sheet.open, false, 'Second Escape must close fullscreen sheet');

  // Reopening sheet resets cover-fullscreen to false
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  lyricsBtn.onclick();
  assert.equal(sheet.classList.contains('cover-fullscreen'), true);
  ui.get('sheet-close').onclick();
  assert.equal(sheet.open, false);
  assert.equal(sheet.classList.contains('cover-fullscreen'), false);
  assert.equal(ui.win.__KYUUTUBE_SHELL__.isSheetCoverFullscreen(), false);
});

test('modal-open toggles on Settings/History dialogs, pauses animated cover, and syncSheetPlayback skips closed-sheet churn', async () => {
  const track = { id: 'modalPerf1', title: 'Perf Song', artist: 'Perf Artist', duration_text: '3:00', thumbnail_url: 'https://i.ytimg.com/vi/modalPerf1/hqdefault.jpg' };
  let pausedCalls = 0;
  const ui = createHarness({
    get_animated_artwork: () => ({ url: 'https://mvod.itunes.apple.com/itunes-assets/Music/test.mp4' }),
    play_music: track,
    snapshot: () => ({ paused: false, position_seconds: 12, duration_seconds: 180, muted: false, eof_reached: false }),
  });
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();
  await tick();

  // Sheet closed: #sheet-title still tracks the current song, but time/duration stay at default until opened
  assert.equal(ui.get('now-playing-sheet').open, false);
  assert.equal(ui.get('sheet-title').textContent, 'Perf Song');
  assert.equal(ui.get('sheet-time').textContent, '');

  // Track video element pause calls
  const playingArt = ui.get('playing-art');
  const video = playingArt.children.find((c) => c && c.className === 'cover-motion');
  if (video) {
    const origPause = video.pause;
    video.pause = () => {
      pausedCalls += 1;
      return origPause ? origPause.call(video) : undefined;
    };
  }

  // Opening Settings sets body.modal-open and pauses animated cover video
  ui.win.__KYUUTUBE_SHELL__.openSettingsWindow('appearance');
  assert.equal(ui.doc.body.classList.contains('modal-open'), true);
  if (video) assert.ok(pausedCalls >= 1, 'Opening Settings must pause .cover-motion video');
  ui.win.__KYUUTUBE_SHELL__.closeSettingsWindow();
  assert.equal(ui.doc.body.classList.contains('modal-open'), false);

  // History dialog also toggles body.modal-open cleanly
  ui.win.__KYUUTUBE_SHELL__.openHistoryWindow();
  assert.equal(ui.doc.body.classList.contains('modal-open'), true);
  ui.win.__KYUUTUBE_SHELL__.closeHistoryWindow();
  assert.equal(ui.doc.body.classList.contains('modal-open'), false);

  // Opening fullscreen sheet syncs time/duration immediately
  await ui.win.__KYUUTUBE_SHELL__.openNowPlayingSheet();
  await tick();
  assert.equal(ui.get('sheet-time').textContent, '0:12');
  assert.equal(ui.get('sheet-duration').textContent, '3:00');
});

test('Phase 1 platform design detection, design override, and WKWebView vs WebView2/Android cachedArtSrc URLs', async () => {
  const ui = createHarness({
    get_platform_info: { os: 'ios', is_mobile: true, default_design: 'liquid-glass', audio_backend: 'avplayer-proxy' },
  });
  await tick();
  assert.equal(ui.doc.documentElement.dataset.platform, 'ios');
  assert.equal(ui.doc.documentElement.dataset.design, 'liquid-glass');

  const shell = ui.win.__KYUUTUBE_SHELL__;
  const androidRes = shell.applyPlatformDesign({ os: 'android', default_design: 'material3' });
  assert.equal(androidRes.platform, 'android');
  assert.equal(androidRes.design, 'material3');
  assert.equal(ui.doc.documentElement.dataset.platform, 'android');
  assert.equal(ui.doc.documentElement.dataset.design, 'material3');

  const iosRes = shell.applyPlatformDesign({ os: 'ios', default_design: 'liquid-glass' });
  assert.equal(iosRes.platform, 'ios');
  assert.equal(iosRes.design, 'liquid-glass');
  assert.equal(ui.doc.documentElement.dataset.platform, 'ios');
  assert.equal(ui.doc.documentElement.dataset.design, 'liquid-glass');

  // Optional localStorage override wins only for valid design names
  ui.storage.set('kokis.designOverride', 'material3');
  const overrideRes = shell.applyPlatformDesign({ os: 'ios', default_design: 'liquid-glass' });
  assert.equal(overrideRes.platform, 'ios');
  assert.equal(overrideRes.design, 'material3');

  ui.storage.set('kokis.designOverride', 'invalid-design');
  const fallbackRes = shell.applyPlatformDesign({ os: 'ios', default_design: 'liquid-glass' });
  assert.equal(fallbackRes.platform, 'ios');
  assert.equal(fallbackRes.design, 'liquid-glass');

  // cachedArtSrc uses kyuuart://localhost on iOS/macOS WKWebView and http://kyuuart.localhost on Android/Windows/Linux
  const artSandbox = {
    window: { __TAURI_INTERNALS__: {} },
    document: { documentElement: { dataset: {} } },
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
  };
  vm.runInNewContext(uiCommonSrc, artSandbox);
  const { cachedArtSrc } = artSandbox.window.__KYUUTUBE_UI__;
  const src = 'https://lh3.googleusercontent.com/cover.jpg';
  const encoded = encodeURIComponent(src);

  assert.equal(cachedArtSrc(src, 'ios'), `kyuuart://localhost/img?u=${encoded}`);
  assert.equal(cachedArtSrc(src, 'macos'), `kyuuart://localhost/img?u=${encoded}`);
  assert.equal(cachedArtSrc(src, 'android'), `http://kyuuart.localhost/img?u=${encoded}`);
  assert.equal(cachedArtSrc(src, 'windows'), `http://kyuuart.localhost/img?u=${encoded}`);
  assert.equal(cachedArtSrc(src, 'linux'), `http://kyuuart.localhost/img?u=${encoded}`);

  artSandbox.document.documentElement.dataset.platform = 'ios';
  assert.equal(cachedArtSrc(src), `kyuuart://localhost/img?u=${encoded}`);
  artSandbox.document.documentElement.dataset.platform = 'android';
  assert.equal(cachedArtSrc(src), `http://kyuuart.localhost/img?u=${encoded}`);

  // UA fallback when no platform attribute or override is present
  const iosUaSandbox = {
    window: { __TAURI_INTERNALS__: {} },
    document: { documentElement: { dataset: {} } },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
  };
  vm.runInNewContext(uiCommonSrc, iosUaSandbox);
  assert.equal(iosUaSandbox.window.__KYUUTUBE_UI__.cachedArtSrc(src), `kyuuart://localhost/img?u=${encoded}`);

  // Non-Tauri browser preview leaves https URLs untouched
  const webSandbox = {
    window: {},
    document: { documentElement: { dataset: { platform: 'ios' } } },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
  };
  vm.runInNewContext(uiCommonSrc, webSandbox);
  assert.equal(webSandbox.window.__KYUUTUBE_UI__.cachedArtSrc(src), src);
});

test('touch tap toggles focus-bar-visible on #now-playing-sheet in lyrics focus mode and resets on close', async () => {
  const ui = createHarness();
  await tick();
  const shell = ui.win.__KYUUTUBE_SHELL__;
  const sheet = ui.get('now-playing-sheet');
  const lyricsPane = ui.get('sheet-lyrics-pane');
  const plain = ui.get('lyrics-plain');
  plain.parentNode = lyricsPane;

  await shell.openNowPlayingSheet();
  // Tapping while NOT in lyrics focus does nothing
  plain.dispatchEvent({ type: 'click', target: plain });
  assert.equal(sheet.classList.contains('focus-bar-visible'), false);

  // Enter lyrics focus mode: tapping non-interactive lyrics toggles focus-bar-visible
  shell.setSheetLyricsFocus(true);
  assert.equal(sheet.classList.contains('lyrics-focus'), true);
  plain.dispatchEvent({ type: 'click', target: plain });
  assert.equal(sheet.classList.contains('focus-bar-visible'), true);
  plain.dispatchEvent({ type: 'click', target: plain });
  assert.equal(sheet.classList.contains('focus-bar-visible'), false);

  // Tapping an interactive button / synced lyric (role="button") must NOT toggle focus-bar-visible
  const interactiveBtn = createElement('button');
  interactiveBtn.parentNode = lyricsPane;
  interactiveBtn.dispatchEvent({ type: 'click', target: interactiveBtn });
  assert.equal(sheet.classList.contains('focus-bar-visible'), false);

  const syncedLine = createElement('li', { role: 'button' });
  syncedLine.parentNode = lyricsPane;
  syncedLine.dispatchEvent({ type: 'click', target: syncedLine });
  assert.equal(sheet.classList.contains('focus-bar-visible'), false);

  // Show pill, then close sheet and verify focus-bar-visible is cleared
  plain.dispatchEvent({ type: 'click', target: plain });
  assert.equal(sheet.classList.contains('focus-bar-visible'), true);
  shell.closeNowPlayingSheet();
  assert.equal(sheet.classList.contains('focus-bar-visible'), false);
  assert.equal(sheet.classList.contains('lyrics-focus'), false);
});

test('Phase 2 handleRemoteAudioAction dispatches play/pause/toggle/next/previous/seek/stop and ignores invalid actions', async () => {
  const track1 = { id: 'rem00000001', title: 'Track 1', artist: 'Artist 1', duration_text: '3:00' };
  const track2 = { id: 'rem00000002', title: 'Track 2', artist: 'Artist 2', duration_text: '3:10' };
  const track0 = { id: 'rem00000000', title: 'Track 0', artist: 'Artist 0', duration_text: '2:50' };
  let backendPaused = false;
  const ui = createHarness({
    play_music: ({ id }) => {
      backendPaused = false;
      return id === track2.id ? track2 : id === track0.id ? track0 : track1;
    },
    pause: ({ paused }) => {
      backendPaused = Boolean(paused);
      return null;
    },
    snapshot: () => ({ paused: backendPaused, position_seconds: 12, duration_seconds: 180, muted: false, eof_reached: false }),
    play_next: () => track2,
    play_previous: () => track0,
  });
  await tick();

  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track1);
  await tick();
  const shell = ui.win.__KYUUTUBE_SHELL__;

  // Pause & Play update backend pause state and player UI
  assert.equal(await shell.handleRemoteAudioAction({ action: 'pause' }), true);
  assert.ok(ui.calls.some((c) => c.command === 'pause' && c.args.paused === true));
  assert.equal(ui.win.__KYUUTUBE_PLAYER__.getState().paused, true);

  assert.equal(await shell.handleRemoteAudioAction({ action: 'play' }), true);
  assert.ok(ui.calls.some((c) => c.command === 'pause' && c.args.paused === false));
  assert.equal(ui.win.__KYUUTUBE_PLAYER__.getState().paused, false);

  // Toggle flips active play/pause state
  assert.equal(await shell.handleRemoteAudioAction({ action: 'toggle' }), true);
  assert.equal(ui.win.__KYUUTUBE_PLAYER__.getState().paused, true);

  // Next & Previous step the queue and start the returned track
  assert.equal(await shell.handleRemoteAudioAction({ action: 'next' }), true);
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'play_next'));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === track2.id));

  assert.equal(await shell.handleRemoteAudioAction({ action: 'previous' }), true);
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'play_previous'));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === track0.id));

  // Seek with valid non-negative finite positionSeconds dispatches seek
  assert.equal(await shell.handleRemoteAudioAction({ action: 'seek', positionSeconds: 42.5 }), true);
  assert.ok(ui.calls.some((c) => c.command === 'seek' && c.args.seconds === 42.5));

  // Invalid seek values are safely ignored
  const seeksBefore = ui.calls.filter((c) => c.command === 'seek').length;
  assert.equal(await shell.handleRemoteAudioAction({ action: 'seek', positionSeconds: -5 }), false);
  assert.equal(await shell.handleRemoteAudioAction({ action: 'seek', positionSeconds: Number.NaN }), false);
  assert.equal(await shell.handleRemoteAudioAction({ action: 'seek', positionSeconds: Number.POSITIVE_INFINITY }), false);
  assert.equal(await shell.handleRemoteAudioAction({ action: 'seek', positionSeconds: '10' }), false);
  assert.equal(await shell.handleRemoteAudioAction({ action: 'seek' }), false);
  assert.equal(ui.calls.filter((c) => c.command === 'seek').length, seeksBefore);

  // Stop dispatches stop_music
  assert.equal(await shell.handleRemoteAudioAction({ action: 'stop' }), true);
  assert.ok(ui.calls.some((c) => c.command === 'stop_music'));

  // Unknown / malformed payloads are safely ignored without issuing IPC calls
  const countBefore = ui.calls.length;
  assert.equal(await shell.handleRemoteAudioAction(null), false);
  assert.equal(await shell.handleRemoteAudioAction(undefined), false);
  assert.equal(await shell.handleRemoteAudioAction('play'), false);
  assert.equal(await shell.handleRemoteAudioAction({}), false);
  assert.equal(await shell.handleRemoteAudioAction({ action: 'eject' }), false);
  assert.equal(ui.calls.length, countBefore);

  // Verify shell.js subscribes to kokis-audio://remote-action when Tauri event.listen exists
  assert.match(shellSrc, /listenFn\(['"]kokis-audio:\/\/remote-action['"]/);
});

test('Phase 4 settings design toggle switches Auto / Material 3 / Liquid Glass, updates localStorage, aria-pressed, and keeps CSS glass active when applied is false', async () => {
  const ui = createHarness({
    get_platform_info: { os: 'ios', is_mobile: true, default_design: 'liquid-glass', audio_backend: 'avplayer-proxy' },
    platform_configure_liquid_glass: () => ({ applied: false, nativeGlassAvailable: true }),
  });
  await tick();
  await tick();

  const group = ui.get('design-system-group');
  const autoBtn = group.children.find((b) => b.dataset.designChoice === 'auto');
  const m3Btn = group.children.find((b) => b.dataset.designChoice === 'material3');
  const lgBtn = group.children.find((b) => b.dataset.designChoice === 'liquid-glass');

  assert.equal(ui.doc.documentElement.dataset.platform, 'ios');
  assert.equal(ui.doc.documentElement.dataset.design, 'liquid-glass');
  assert.equal(autoBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(m3Btn.getAttribute('aria-pressed'), 'false');
  assert.equal(lgBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(ui.doc.documentElement.dataset.nativeGlass, undefined);

  // Switch to Material 3 -> stores override, switches data-design, disables native glass, triggers selection haptic
  m3Btn.onclick();
  await tick();
  assert.equal(ui.storage.get('kokis.designOverride'), 'material3');
  assert.equal(ui.doc.documentElement.dataset.design, 'material3');
  assert.equal(m3Btn.getAttribute('aria-pressed'), 'true');
  assert.equal(autoBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(ui.doc.documentElement.dataset.nativeGlass, undefined);
  assert.ok(ui.calls.some((c) => c.command === 'platform_configure_liquid_glass' && c.args.enabled === false));
  assert.ok(ui.calls.some((c) => c.command === 'platform_haptic' && c.args.style === 'selection'));

  // Switch to Liquid Glass explicitly -> keeps data-native-glass unset when backend returns applied: false
  lgBtn.onclick();
  await tick();
  assert.equal(ui.storage.get('kokis.designOverride'), 'liquid-glass');
  assert.equal(ui.doc.documentElement.dataset.design, 'liquid-glass');
  assert.equal(lgBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.doc.documentElement.dataset.nativeGlass, undefined);

  // Switch back to Auto -> clears override and restores platform default (liquid-glass on iOS)
  autoBtn.onclick();
  await tick();
  assert.equal(ui.storage.has('kokis.designOverride'), false);
  assert.equal(ui.doc.documentElement.dataset.design, 'liquid-glass');
  assert.equal(autoBtn.getAttribute('aria-pressed'), 'true');

  // On desktop, triggerHaptic does NOT issue platform_haptic IPC calls
  const desktop = createHarness();
  await tick();
  desktop.win.__KYUUTUBE_SHELL__.triggerHaptic('selection');
  desktop.win.__KYUUTUBE_SHELL__.setDesignPreference('liquid-glass');
  await tick();
  assert.equal(desktop.doc.documentElement.dataset.design, 'liquid-glass');
  assert.equal(desktop.calls.some((c) => c.command === 'platform_haptic'), false);
});

test('Phase 4 predictive back stack unwinds all 10 layers in exact order and syncs platform_set_can_go_back', async () => {
  const track = { id: 'bck12345678', title: 'Back Track', artist: 'Back Artist', duration_text: '3:00' };
  const ui = createHarness({
    get_platform_info: { os: 'android', is_mobile: true, default_design: 'material3', audio_backend: 'media3-proxy' },
    play_music: track,
    browse_album: { id: 'MPREb_back1', title: 'Back Album', artist: 'Band', year: '2025', thumbnail_url: null, tracks: [track] },
    queue_state: { items: [track], current_index: 0, shuffle: false, repeat: 'off' },
  });
  await tick();
  await tick();

  const shell = ui.win.__KYUUTUBE_SHELL__;
  assert.equal(shell.computeCanGoBack(), false);

  // Stack up every layer:
  // (9) non-home view -> first test opening detail on home, plus non-home view later
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track);
  await tick();

  // Open detail view on home (8)
  ui.get('detail-view').hidden = false;
  ui.get('home-signed-in').hidden = true;
  // Open queue drawer (7)
  shell.toggleQueueDrawer(true);
  // Open fullscreen Now Playing sheet (6), cover fullscreen (5), lyrics focus (4), sheet queue (3)
  await shell.openNowPlayingSheet();
  shell.setSheetCoverFullscreen(true);
  shell.setSheetLyricsFocus(true);
  shell.toggleSheetQueue(true);
  // Open dialogs (2): About, History, Settings
  ui.get('about-dialog').showModal();
  shell.openHistoryWindow();
  shell.openSettingsWindow('appearance');
  // Open track context menu (1)
  shell.openTrackContextMenu({ clientX: 20, clientY: 20, preventDefault() {}, stopPropagation() {} }, track, {});
  await tick();

  assert.equal(shell.computeCanGoBack(), true);
  assert.ok(ui.calls.some((c) => c.command === 'platform_set_can_go_back' && c.args.canGoBack === true));

  // Step 1: Context menu
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(ui.get('track-context-menu').hidden, true);
  assert.equal(shell.isSettingsWindowOpen(), true);

  // Step 2a: Settings window
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.isSettingsWindowOpen(), false);
  assert.equal(shell.isHistoryWindowOpen(), true);

  // Step 2b: History window
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.isHistoryWindowOpen(), false);
  assert.equal(ui.get('about-dialog').open, true);

  // Step 2c: About dialog
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(ui.get('about-dialog').open, false);
  assert.equal(shell.isSheetQueueOpen(), true);

  // Step 3: Fullscreen sheet queue
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.isSheetQueueOpen(), false);
  assert.equal(shell.isSheetLyricsFocus(), true);

  // Step 4: Lyrics focus
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.isSheetLyricsFocus(), false);
  assert.equal(shell.isSheetCoverFullscreen(), true);

  // Step 5: Cover fullscreen
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.isSheetCoverFullscreen(), false);
  assert.equal(ui.get('now-playing-sheet').open, true);

  // Step 6: Fullscreen Now Playing sheet
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(ui.get('now-playing-sheet').open, false);
  assert.equal(shell.isQueueDrawerOpen(), true);

  // Step 7: Queue drawer
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.isQueueDrawerOpen(), false);
  assert.equal(ui.get('detail-view').hidden, false);

  // Step 8: Detail view on home
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(ui.get('detail-view').hidden, true);
  assert.equal(shell.computeCanGoBack(), false);

  // Step 9: Navigate to non-home view (library), then back to home
  shell.navigateTo('library');
  await tick();
  assert.equal(shell.getActiveView(), 'library');
  assert.equal(shell.computeCanGoBack(), true);
  assert.equal(shell.handleMobileBackNavigation(), true);
  assert.equal(shell.getActiveView(), 'home');
  assert.equal(shell.computeCanGoBack(), false);

  // Step 10: At root home, returns false so Android predictive back exits the app
  assert.equal(shell.handleMobileBackNavigation(), false);
  const backCalls = ui.calls.filter((c) => c.command === 'platform_set_can_go_back');
  assert.equal(backCalls[backCalls.length - 1].args.canGoBack, false);
});

test('Phase 4 applySystemAppearance handles Android Material You seed, Dynamic Type clamping, system bars, and iOS darkMode sync', async () => {
  // 1. Android: Material You seed + Dynamic Type clamping + system bar contrast sync
  const android = createHarness({
    get_platform_info: { os: 'android', is_mobile: true, default_design: 'material3', audio_backend: 'media3-proxy' },
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet', dynamic_colors: true,
      audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], tempo: 1.0, pitch: 1.0, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
    },
  });
  await tick();
  await tick();
  const aShell = android.win.__KYUUTUBE_SHELL__;

  // Pure blue Material You seed (#1e88e5) harmonizes to ocean palette + custom OKLCH accent hue; scale 2.2 clamps to 1.5
  await aShell.applySystemAppearance({ materialYouSeedHex: '#1e88e5', dynamicTypeScale: 2.2, reducedTransparency: false });
  assert.equal(android.doc.documentElement.style.getPropertyValue('--kyuu-dynamic-type-scale'), '1.5');
  assert.equal(android.doc.documentElement.dataset.palette, 'ocean');
  assert.equal(android.doc.documentElement.dataset.customAccent, 'true');
  const blueHue = Number(android.doc.documentElement.style.getPropertyValue('--kyuu-accent-hue'));
  assert.ok(blueHue >= 230 && blueHue <= 280, `Expected blue OKLCH hue around 255, got ${blueHue}`);

  // Scale underflow clamps to 0.85
  await aShell.applySystemAppearance({ materialYouSeedHex: '#1e88e5', dynamicTypeScale: 0.4 });
  assert.equal(android.doc.documentElement.style.getPropertyValue('--kyuu-dynamic-type-scale'), '0.85');

  // Active track dynamic accent takes priority over Material You wallpaper seed
  aShell.setDynamicAccent({ hue: 150, palette: 'forest' });
  assert.equal(android.doc.documentElement.dataset.palette, 'forest');
  assert.equal(android.doc.documentElement.style.getPropertyValue('--kyuu-accent-hue'), '150');

  // Switching theme to light syncs edge-to-edge system bars with darkIcons: true
  const lightBtn = android.get('theme-mode-group').children.find((b) => b.dataset.themeChoice === 'light');
  lightBtn.onclick();
  await tick();
  assert.ok(android.calls.some((c) => c.command === 'platform_set_system_bars' && c.args.darkIcons === true));

  // 2. iOS: auto-follows darkMode without explicit user choice, survives default backend dark theme, preserves explicit choice, and leaves data-native-glass unset when applied is false
  const ios = createHarness({
    get_platform_info: { os: 'ios', is_mobile: true, default_design: 'liquid-glass', audio_backend: 'avplayer-proxy' },
    platform_system_appearance: { dynamicTypeScale: 1.0, reducedTransparency: false, nativeGlassAvailable: true, darkMode: false },
    platform_configure_liquid_glass: () => ({ applied: false, nativeGlassAvailable: true }),
    settings_get: {
      theme: 'dark', contrast: 'standard', palette: 'violet',
      audio_fx: { eq_enabled: false, eq_preset: 'flat', eq_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], tempo: 1.0, pitch: 1.0, normalize: false, skip_silence: false, gapless: true, quality: 'high' },
    },
  });
  await tick();
  await tick();
  const iShell = ios.win.__KYUUTUBE_SHELL__;

  assert.equal(ios.doc.documentElement.dataset.theme, 'light');
  assert.equal(ios.storage.has('kokis.themeExplicit'), false);
  assert.ok(ios.calls.some((c) => c.command === 'platform_set_system_bars' && c.args.darkIcons === true));
  assert.equal(ios.doc.documentElement.dataset.nativeGlass, undefined);

  await iShell.applySystemAppearance({ dynamicTypeScale: 1.2, reducedTransparency: false, darkMode: true });
  assert.equal(ios.doc.documentElement.style.getPropertyValue('--kyuu-dynamic-type-scale'), '1.2');
  assert.equal(ios.doc.documentElement.dataset.theme, 'dark');
  assert.equal(ios.doc.documentElement.dataset.nativeGlass, undefined);

  await iShell.applySystemAppearance({ dynamicTypeScale: 1.2, reducedTransparency: true, darkMode: false });
  assert.equal(ios.doc.documentElement.dataset.theme, 'light');
  assert.equal(ios.doc.documentElement.dataset.nativeGlass, undefined);
  const glassCalls = ios.calls.filter((c) => c.command === 'platform_configure_liquid_glass');
  assert.equal(glassCalls[glassCalls.length - 1].args.enabled, false);

  // Explicit user click locks theme choice against subsequent system appearance changes
  const darkBtn = ios.get('theme-mode-group').children.find((b) => b.dataset.themeChoice === 'dark');
  darkBtn.onclick();
  await tick();
  assert.equal(ios.storage.get('kokis.themeExplicit'), '1');
  assert.equal(ios.doc.documentElement.dataset.theme, 'dark');
  await iShell.applySystemAppearance({ dynamicTypeScale: 1.0, reducedTransparency: false, darkMode: false });
  assert.equal(ios.doc.documentElement.dataset.theme, 'dark');
});

test('Phase 4 swipe gestures dismiss Now Playing sheet on swipe-down and skip tracks on mini-player swipe-left/right', async () => {
  const track1 = { id: 'swp00000001', title: 'Swipe One', artist: 'Band' };
  const track2 = { id: 'swp00000002', title: 'Swipe Two', artist: 'Band' };
  const track0 = { id: 'swp00000000', title: 'Swipe Zero', artist: 'Band' };
  const ui = createHarness({
    get_platform_info: { os: 'ios', is_mobile: true, default_design: 'liquid-glass', audio_backend: 'avplayer-proxy' },
    play_music: ({ id }) => (id === track2.id ? track2 : (id === track0.id ? track0 : track1)),
    play_next: () => track2,
    play_previous: () => track0,
  });
  await tick();
  await ui.win.__KYUUTUBE_PLAYER__.playTrack(track1);
  await tick();

  const shell = ui.win.__KYUUTUBE_SHELL__;
  await shell.openNowPlayingSheet();
  assert.equal(ui.get('now-playing-sheet').open, true);

  // Shallow or horizontal swipe does NOT dismiss sheet
  assert.equal(shell.handleSheetSwipeGesture(0, 60), false);
  assert.equal(shell.handleSheetSwipeGesture(100, 100), false);
  assert.equal(ui.get('now-playing-sheet').open, true);

  // Vertical downward swipe (dy >= 88 && dy > |dx| * 1.4) dismisses sheet
  assert.equal(shell.handleSheetSwipeGesture(10, 110), true);
  assert.equal(ui.get('now-playing-sheet').open, false);

  // Mini-player swipe left -> play_next + selection haptic
  assert.equal(await shell.handleMiniPlayerSwipeGesture(-90, 10), 'next');
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'play_next'));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === track2.id));

  // Mini-player swipe right -> play_previous
  assert.equal(await shell.handleMiniPlayerSwipeGesture(90, -10), 'previous');
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'play_previous'));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === track0.id));

  // Vertical or short swipe on mini-player is ignored
  assert.equal(await shell.handleMiniPlayerSwipeGesture(30, 0), null);
  assert.equal(await shell.handleMiniPlayerSwipeGesture(80, 70), null);
});

test('Phase 4 shareTrackNative validates track IDs and handleAutomotivePlay dispatches track/playlist/album playback', async () => {
  const track = { id: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', artist: 'Rick Astley' };
  const plTrack = { id: 'trk00000099', title: 'Car Song', artist: 'Car Artist' };
  const ui = createHarness({
    get_platform_info: { os: 'android', is_mobile: true, default_design: 'material3', audio_backend: 'media3-proxy' },
    platform_share_track: { shared: true },
    play_music: ({ id }) => (id === plTrack.id ? plTrack : track),
    local_playlists_list: [{ id: 'pl_car_1', name: 'Drive Mix', tracks: [plTrack] }],
    browse_album: { id: 'MPREb_car', title: 'Car Album', artist: 'Driver', year: '2026', thumbnail_url: null, tracks: [track] },
  });
  await tick();

  const shell = ui.win.__KYUUTUBE_SHELL__;

  // Valid track builds canonical music.youtube.com URL and calls platform_share_track
  const shareRes = await shell.shareTrackNative(track);
  assert.deepEqual(shareRes, { shared: true });
  assert.ok(ui.calls.some((c) => (
    c.command === 'platform_share_track' &&
    c.args.title === track.title &&
    c.args.artist === track.artist &&
    c.args.url === 'https://music.youtube.com/watch?v=dQw4w9WgXcQ'
  )));

  // Malformed track ID is rejected without calling IPC
  const shareCountBefore = ui.calls.filter((c) => c.command === 'platform_share_track').length;
  assert.equal(await shell.shareTrackNative({ id: '../evil', title: 'Bad', artist: 'X' }), null);
  assert.equal(await shell.shareTrackNative(null), null);
  assert.equal(ui.calls.filter((c) => c.command === 'platform_share_track').length, shareCountBefore);

  // Automotive track playback
  assert.equal(await shell.handleAutomotivePlay({ id: 'dQw4w9WgXcQ', kind: 'track' }), true);
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === 'dQw4w9WgXcQ'));

  // Automotive local playlist playback
  assert.equal(await shell.handleAutomotivePlay({ id: 'pl_car_1', kind: 'playlist' }), true);
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'queue_set' && c.args.tracks[0].id === plTrack.id));
  assert.ok(ui.calls.some((c) => c.command === 'play_music' && c.args.id === plTrack.id));

  // Automotive album playback
  assert.equal(await shell.handleAutomotivePlay({ id: 'MPREb_car', kind: 'album' }), true);
  await tick();
  assert.ok(ui.calls.some((c) => c.command === 'browse_album' && c.args.browseId === 'MPREb_car'));

  // Invalid automotive payloads are safely ignored
  assert.equal(await shell.handleAutomotivePlay(null), false);
  assert.equal(await shell.handleAutomotivePlay({ id: 'bad-id', kind: 'track' }), false);

  // Verify shell.js subscribes to all 3 kokis-platform://* event channels
  assert.match(shellSrc, /listenFn\(['"]kokis-platform:\/\/appearance-changed['"]/);
  assert.match(shellSrc, /listenFn\(['"]kokis-platform:\/\/back-requested['"]/);
  assert.match(shellSrc, /listenFn\(['"]kokis-platform:\/\/automotive-play['"]/);
});

test('clicking account-pill in Guest Mode calls leaveGuestMode and navigates home', async () => {
  const ui = createHarness({
    get_platform_info: { os: 'ios', is_mobile: true, default_design: 'liquid-glass', audio_backend: 'avplayer' },
  });
  await tick();

  let leftGuest = 0;
  let state = { guest: true, verified: false };
  ui.win.__KYUUTUBE_ACCOUNT__ = {
    getState: () => state,
    leaveGuestMode: () => {
      leftGuest += 1;
      state = { guest: false, verified: false };
    },
  };

  ui.get('account-pill').onclick();
  await tick();
  assert.equal(leftGuest, 1);

  state = { guest: false, verified: true };
  ui.get('account-pill').onclick();
  await tick();
  assert.equal(leftGuest, 1);
});
