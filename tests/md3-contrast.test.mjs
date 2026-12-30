import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const diagHtml = readFileSync(new URL('../web/diagnostics.html', import.meta.url), 'utf8');

function relativeLuminance(hex) {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got ${hex}`);
  const n = parseInt(clean, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseTokenRules(source) {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const blockRe = /([^{}@]+)\{([^{}]+)\}/g;
  let match;
  while ((match = blockRe.exec(stripped)) !== null) {
    const selectors = match[1].split(',').map((s) => s.trim()).filter(Boolean);
    const decls = {};
    for (const part of match[2].split(';')) {
      const m = part.match(/^\s*(--md-sys-color-[a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*$/);
      if (m) decls[m[1]] = m[2].toLowerCase();
    }
    if (Object.keys(decls).length > 0) {
      rules.push({ selectors, decls });
    }
  }
  return rules;
}

function selectorMatches(selector, state) {
  if (selector === ':root') return true;
  if (!selector.startsWith('html')) return false;
  if (selector.includes(':not([data-theme])')) return false;
  const attrRe = /\[data-(theme|contrast|palette)="([^"]+)"\]/g;
  let m;
  let matchedAny = false;
  while ((m = attrRe.exec(selector)) !== null) {
    matchedAny = true;
    if (state[m[1]] !== m[2]) return false;
  }
  return matchedAny;
}

function resolveTokens(rules, state) {
  const tokens = {};
  for (const rule of rules) {
    if (rule.selectors.some((sel) => selectorMatches(sel, state))) {
      Object.assign(tokens, rule.decls);
    }
  }
  return tokens;
}

test('all 1080 MD3 foreground/background token pairs across 3 themes x 3 contrasts x 5 palettes meet WCAG thresholds', () => {
  const rules = parseTokenRules(css);
  const themes = ['dark', 'black', 'light'];
  const contrasts = [
    { name: 'standard', min: 4.5 },
    { name: 'medium', min: 5.5 },
    { name: 'high', min: 7.0 },
  ];
  const palettes = ['violet', 'ocean', 'forest', 'amber', 'rose'];

  const pairs = [
    ['--md-sys-color-on-surface', '--md-sys-color-surface'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-dim'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-bright'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-container-lowest'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-container-low'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-container'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-container-high'],
    ['--md-sys-color-on-surface', '--md-sys-color-surface-container-highest'],
    ['--md-sys-color-on-surface-variant', '--md-sys-color-surface'],
    ['--md-sys-color-on-surface-variant', '--md-sys-color-surface-container'],
    ['--md-sys-color-on-surface-variant', '--md-sys-color-surface-container-high'],
    ['--md-sys-color-on-primary', '--md-sys-color-primary'],
    ['--md-sys-color-primary', '--md-sys-color-surface'],
    ['--md-sys-color-primary', '--md-sys-color-surface-container'],
    ['--md-sys-color-primary', '--md-sys-color-surface-container-high'],
    ['--md-sys-color-on-primary-container', '--md-sys-color-primary-container'],
    ['--md-sys-color-on-secondary', '--md-sys-color-secondary'],
    ['--md-sys-color-on-secondary-container', '--md-sys-color-secondary-container'],
    ['--md-sys-color-on-tertiary', '--md-sys-color-tertiary'],
    ['--md-sys-color-on-tertiary-container', '--md-sys-color-tertiary-container'],
    ['--md-sys-color-inverse-on-surface', '--md-sys-color-inverse-surface'],
    ['--md-sys-color-inverse-primary', '--md-sys-color-inverse-surface'],
    ['--md-sys-color-on-error', '--md-sys-color-error'],
    ['--md-sys-color-on-error-container', '--md-sys-color-error-container'],
  ];

  let checked = 0;
  for (const theme of themes) {
    for (const { name: contrast, min } of contrasts) {
      for (const palette of palettes) {
        const tokens = resolveTokens(rules, { theme, contrast, palette });
        assert.ok(tokens['--md-sys-color-scrim'], `Missing scrim for ${theme}/${contrast}/${palette}`);
        for (const [fgKey, bgKey] of pairs) {
          assert.ok(tokens[fgKey], `Missing ${fgKey} for ${theme}/${contrast}/${palette}`);
          assert.ok(tokens[bgKey], `Missing ${bgKey} for ${theme}/${contrast}/${palette}`);
          const ratio = contrastRatio(tokens[fgKey], tokens[bgKey]);
          assert.ok(
            ratio >= min,
            `${theme}/${contrast}/${palette} ${fgKey} (${tokens[fgKey]}) on ${bgKey} (${tokens[bgKey]}) = ${ratio.toFixed(2)}:1 < ${min}:1`
          );
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 1080);
});

test('CSS has zero hardcoded hex/rgba colors outside custom property token definitions', () => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rawLine of stripped.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('--md-')) continue;
    // Allow radial-gradient continuation lines inside --md-ambient-bg token declarations
    if (line.startsWith('radial-gradient(')) continue;
    assert.doesNotMatch(line, /#[0-9a-fA-F]{3,8}\b/, `Hardcoded hex color outside token block: ${line}`);
    assert.doesNotMatch(line, /\brgba?\s*\(/i, `Hardcoded rgb/rgba color outside token block: ${line}`);
  }
});

test('CSS uses MD3 shape corner tokens exclusively for border-radius (zero magic numbers)', () => {
  const requiredCorners = [
    'none', 'extra-small', 'small', 'medium', 'large',
    'large-increased', 'extra-large', 'extra-large-increased', 'extra-extra-large', 'full',
  ];
  for (const token of requiredCorners) {
    assert.match(css, new RegExp(`--md-sys-shape-corner-${token}:`), `Missing shape corner token ${token}`);
  }

  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const radiusRe = /border-radius\s*:\s*([^;]+);/g;
  let m;
  while ((m = radiusRe.exec(stripped)) !== null) {
    const val = m[1].trim();
    const parts = val.split(/\s+/);
    for (const part of parts) {
      assert.match(
        part,
        /^var\(--md-sys-shape-corner-[a-z-]+\)$/,
        `Hardcoded border-radius value found: "${val}"`
      );
    }
  }
});

test('CSS defines full MD3 typography, spacing, elevation, state layer, and motion token systems', () => {
  const typeRoles = [
    'display-large', 'display-medium', 'display-small',
    'headline-large', 'headline-medium', 'headline-small',
    'title-large', 'title-medium', 'title-small',
    'body-large', 'body-medium', 'body-small',
    'label-large', 'label-medium', 'label-small',
  ];
  for (const role of typeRoles) {
    assert.match(css, new RegExp(`--md-sys-typescale-${role}:`), `Missing typescale token ${role}`);
    assert.match(css, new RegExp(`--md-sys-typescale-${role}-tracking:`), `Missing tracking token ${role}`);
  }
  assert.match(css, /--md-ref-typeface-brand:/);
  assert.match(css, /--md-ref-typeface-plain:/);
  assert.match(css, /--md-sys-typescale-emphasized-display-medium:/);
  assert.match(css, /--md-sys-typescale-emphasized-label-large:/);

  for (let i = 1; i <= 8; i++) {
    assert.match(css, new RegExp(`--md-sys-spacing-${i}:`), `Missing spacing token --md-sys-spacing-${i}`);
  }
  for (let i = 0; i <= 5; i++) {
    assert.match(css, new RegExp(`--md-sys-elevation-level${i}:`), `Missing elevation token level${i}`);
  }

  assert.match(css, /--md-sys-state-hover-opacity:\s*8%/);
  assert.match(css, /--md-sys-state-focus-opacity:\s*10%/);
  assert.match(css, /--md-sys-state-pressed-opacity:\s*10%/);
  assert.match(css, /@media\s*\(hover:\s*hover\)/);
  assert.match(css, /color-mix\(in srgb,/);

  const easings = [
    'emphasized', 'emphasized-decelerate', 'emphasized-accelerate',
    'standard', 'standard-decelerate', 'standard-accelerate',
  ];
  for (const e of easings) {
    assert.match(css, new RegExp(`--md-sys-motion-easing-${e}:`), `Missing motion easing ${e}`);
  }
  const durations = ['short1', 'short2', 'short3', 'short4', 'medium1', 'medium2', 'medium3', 'medium4', 'long1', 'long2'];
  for (const d of durations) {
    assert.match(css, new RegExp(`--md-sys-motion-duration-${d}:`), `Missing motion duration ${d}`);
  }
});

test('CSS implements all 5 MD3 window size classes, adaptive navigation, readable max-width, and MD3 snackbar', () => {
  assert.match(css, /@media\s*\(max-width:\s*599px\)/);
  assert.match(css, /@media\s*\(min-width:\s*600px\)\s*and\s*\(max-width:\s*839px\)/);
  assert.match(css, /@media\s*\(min-width:\s*840px\)\s*and\s*\(max-width:\s*1199px\)/);
  assert.match(css, /@media\s*\(min-width:\s*1200px\)\s*and\s*\(max-width:\s*1599px\)/);
  assert.match(css, /@media\s*\(min-width:\s*1600px\)/);
  assert.match(css, /--nav-rail-width:\s*56px/);
  assert.match(css, /--nav-drawer-width:\s*240px/);
  assert.match(css, /--bottom-nav-height:\s*80px/);
  assert.match(css, /\.app-main\s*\{[^}]*max-width:\s*1040px/s);
  assert.match(css, /\.nav-indicator\s*\{/);
  assert.match(css, /\.md3-snackbar\s*\{[^}]*border-radius:\s*var\(--md-sys-shape-corner-full\)/s);
  assert.match(css, /\.md3-snackbar\s*\{[^}]*background:\s*linear-gradient\(135deg,\s*color-mix\(in srgb,\s*var\(--md-sys-color-primary-container\)/s);
  assert.match(css, /\.md3-snackbar\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)\s*saturate\(var\(--md-blur-saturate\)\)/s);
  assert.match(css, /\.md3-snackbar\s*\{[^}]*color:\s*var\(--md-sys-color-on-surface\)/s);
  assert.match(css, /\.md3-snackbar__action\s*\{[^}]*color:\s*var\(--md-sys-color-primary\)/s);
});

test('CSS enforces MD3 48px targets, focus-visible, reduced motion, and compact responsive layout', () => {
  assert.match(css, /button\s*\{[^}]*min-height:\s*48px/s);
  assert.match(css, /input\[type="range"\]\s*\{[^}]*min-height:\s*48px/s);
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--md-sys-color-primary\)/s);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(css, /@media\s*\(max-width:\s*599px\)/);
  assert.match(css, /overflow-x:\s*hidden/);
  assert.match(css, /Roboto Flex/);
});

test('HTML and JS comply with strict CSP, ARIA tab semantics, skip links, and textContent-only DOM rendering', () => {
  for (const [name, doc] of [['index.html', indexHtml], ['diagnostics.html', diagHtml]]) {
    assert.doesNotMatch(doc, /<style[\s>]/i, `${name} must not contain inline <style>`);
    assert.doesNotMatch(doc, /<script(?![^>]*\bsrc=)[^>]*>/i, `${name} must not contain inline <script>`);
    assert.doesNotMatch(doc, /\sstyle\s*=/i, `${name} must not contain inline style attributes`);
    assert.doesNotMatch(doc, /\son[a-z]+\s*=/i, `${name} must not contain inline event attributes`);
    assert.match(doc, /class="skip-link"/, `${name} must include a skip-to-content link`);
    assert.match(doc, /<html[^>]+data-theme="dark"[^>]+data-contrast="standard"[^>]+data-palette="violet"/, `${name} must declare default MD3 theme attributes`);
  }

  // role="tab" elements must use aria-selected, not aria-pressed (2 Home + 5 Library = 7)
  const tabTags = indexHtml.match(/<button[^>]+role="tab"[^>]*>/g) || [];
  assert.ok(tabTags.length >= 7, 'Expected at least 7 role="tab" buttons');
  for (const tag of tabTags) {
    assert.match(tag, /aria-selected="(true|false)"/, `Tab missing aria-selected: ${tag}`);
    assert.doesNotMatch(tag, /aria-pressed=/, `Tab must not use aria-pressed: ${tag}`);
  }

  assert.match(indexHtml, /id="app-snackbar"/);
  assert.match(indexHtml, /id="downloads-progress"[^>]+aria-label=/);

  for (const file of ['ui-common.js', 'native-account.js', 'music.js', 'shell.js', 'app.js']) {
    const src = readFileSync(new URL(`../web/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\.innerHTML\b/, `${file} must not use innerHTML`);
    assert.doesNotMatch(src, /\.outerHTML\b/, `${file} must not use outerHTML`);
    assert.doesNotMatch(src, /\binsertAdjacentHTML\b/, `${file} must not use insertAdjacentHTML`);
    assert.doesNotMatch(src, /\bdocument\.write\b/, `${file} must not use document.write`);
  }
});

test('CSS provides frosted-glass blur tokens with high-contrast and reduced-transparency fallbacks', () => {
  assert.match(css, /--titlebar-height:\s*40px/);
  assert.match(css, /--md-glass-surface:/);
  assert.match(css, /--md-glass-border:/);
  assert.match(css, /--md-blur-radius:\s*14px/);
  assert.match(css, /--md-ambient-bg:/);
  assert.match(css, /backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)\s*saturate\(var\(--md-blur-saturate\)\)/);
  assert.match(css, /-webkit-backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)\s*saturate\(var\(--md-blur-saturate\)\)/);
  assert.match(css, /html\[data-contrast="medium"\][^}]*--md-glass-surface:/s);
  assert.match(css, /html\[data-contrast="high"\][^}]*--md-blur-radius:\s*0px/s);
  assert.match(css, /html\[data-contrast="high"\]\s+dialog::backdrop\s*\{[^}]*backdrop-filter:\s*none/s);
  assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/);
  assert.match(css, /calc\(100vh\s*-\s*var\(--titlebar-height\)\)/);
  // Repeating content cards must NOT allocate per-card GPU backdrop-filter readback layers
  for (const selector of ['.surface-card', '.media-card', '.stat-tile']) {
    const escaped = selector.replace('.', '\\.');
    const block = css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
    assert.ok(block, `Expected CSS block for ${selector}`);
    assert.doesNotMatch(block[0], /backdrop-filter/, `${selector} must not use backdrop-filter`);
  }
  assert.match(css, /contain:\s*layout style/);
  assert.doesNotMatch(css, /content-visibility:\s*auto/, 'Dynamic lists/cards must not use content-visibility: auto (causes scroll-thumb jumps)');
  assert.doesNotMatch(css, /background-attachment:\s*fixed/, 'body must not use background-attachment: fixed (causes main-page scroll jank)');
});

test('HTML includes 40px custom frameless titlebar with drag region and SVG window controls', () => {
  for (const [name, doc] of [['index.html', indexHtml], ['diagnostics.html', diagHtml]]) {
    assert.match(doc, /<header[^>]+id="app-titlebar"[^>]+data-tauri-drag-region/, `${name} needs draggable #app-titlebar`);
    assert.doesNotMatch(doc, /class="titlebar-brand-mark"/, `${name} must not contain kY titlebar brand mark`);
    assert.doesNotMatch(doc, /class="nav-brand"/, `${name} must not contain kY nav brand mark`);
    for (const id of ['win-minimize', 'win-maximize', 'win-close']) {
      const btnMatch = doc.match(new RegExp(`<button[^>]+id="${id}"[^>]*>`));
      assert.ok(btnMatch, `${name} missing #${id}`);
      assert.doesNotMatch(btnMatch[0], /data-tauri-drag-region/, `${name} #${id} must not have data-tauri-drag-region`);
    }
  }
});

test('UI redesign enforces hidden signed-in top-bar, auto-hide icon rail, Home search+playlists, player queue drawer, and immersive lyrics', () => {
  // Top bar hidden when signed in; About still reachable in Settings
  assert.match(css, /html\[data-account-verified="true"\]\s+\.top-bar\s*\{\s*display:\s*none;\s*\}/);
  assert.match(indexHtml, /id="settings-about-open"/);

  // No separate Search or Queue nav tabs
  assert.doesNotMatch(indexHtml, /id="nav-search"/);
  assert.doesNotMatch(indexHtml, /id="nav-queue"/);

  // Search bar and Playlists inside Home view
  const homeMatch = indexHtml.match(/<section id="view-home"[\s\S]*?(?=<section id="view-library")/);
  assert.ok(homeMatch, 'Expected #view-home section');
  assert.match(homeMatch[0], /id="music-browser"/);
  assert.match(homeMatch[0], /id="home-playlists"/);
  assert.match(homeMatch[0], /id="home-sections"/);

  // Queue toggle in player bar + Queue drawer CSS
  assert.match(indexHtml, /id="player-queue-btn"/);
  assert.match(css, /\.queue-drawer\s*\{/);

  // Auto-hide floating pill icon-only rail + bottom-left footer icons
  assert.match(css, /\.app-nav\s*\{[^}]*transform:\s*translate3d\(calc\(-100%\s*-\s*var\(--md-sys-spacing-3\)\),\s*-50%,\s*0\)/s);
  assert.match(css, /\.app-nav:hover,\s*\.app-nav:focus-within\s*\{[^}]*transform:\s*translate3d\(0,\s*-50%,\s*0\)/s);
  assert.match(css, /\.nav-footer-icons\s*\{[^}]*margin-top:\s*auto/s);
  const footerMatch = indexHtml.match(/<div class="nav-footer-icons">[\s\S]*?<\/div>/);
  assert.ok(footerMatch, 'Expected .nav-footer-icons container');
  assert.match(footerMatch[0], /id="nav-history"/);
  assert.match(footerMatch[0], /id="nav-settings"/);

  // Clickable song title + album art triggers & immersive full-screen lyrics overlay
  assert.match(indexHtml, /<button[^>]+id="playing-art"/);
  assert.match(indexHtml, /<button[^>]+id="playing-title"/);
  // Fullscreen sheet covers the whole window; the titlebar blends in over it
  assert.match(css, /#now-playing-sheet\.immersive-sheet\s*\{[^}]*inset:\s*0;/s);
  assert.match(css, /body\.sheet-open #app-titlebar,[\s\S]*?background:\s*transparent;/);
  // Pressing the cover art enters lyrics focus mode, with a hover-only bottom bar
  assert.match(indexHtml, /<button id="sheet-art-focus"[^>]*aria-label="Show lyrics only"/);
  assert.match(indexHtml, /<button id="sheet-framed-art"[^>]*aria-label="Show lyrics only"/);
  assert.match(indexHtml, /id="sheet-focus-zone"[\s\S]*?id="sheet-focus-title"[\s\S]*?id="sheet-focus-prev"[\s\S]*?id="sheet-focus-play"[\s\S]*?id="sheet-focus-next"/);
  assert.match(css, /#now-playing-sheet\.lyrics-focus \.sheet-art-stage,[\s\S]*?#now-playing-sheet\.lyrics-focus \.sheet-left/);
  assert.match(css, /\.sheet-focus-zone:hover \.sheet-focus-bar,[\s\S]*?opacity:\s*1;/);
  assert.match(css, /\.sheet-focus-bar\s*\{[^}]*opacity:\s*0;/s);
  // Settings/history blur sits on its own layer so row hover does not re-blur the backdrop
  assert.match(css, /\.settings-window::before\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)/s);
  assert.match(css, /\.settings-window-shell\s*\{[^}]*contain:\s*layout style paint;/s);
  assert.match(css, /\.history-window::before\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)/s);
  assert.match(css, /\.sheet-backdrop\s*\{/);
  assert.match(css, /\.sheet-layout\s*\{/);
  assert.match(css, /\.lyrics-list li\.active-line\s*\{[^}]*filter:\s*blur\(0\)/s);

  // Signed-in and Guest Mode hide #welcome-section completely
  assert.match(indexHtml, /<section[^>]+id="welcome-section"/);
  assert.match(css, /html\[data-account-verified="true"\]\s+#welcome-section/);
  assert.match(css, /html\[data-guest-mode="true"\]\s+#welcome-section/);

  // Customization tokens and selectors
  assert.match(css, /html\[data-custom-accent="true"\]\[data-theme="dark"\][\s\S]*?oklch\(/);
  for (const attr of [
    'data-blur="deep"',
    'data-bg-style="minimal"',
    'data-bg-style="album-art"',
    'data-glass="solid"',
    'data-sidebar-mode="pinned"',
    'data-density="compact"',
    'data-roundness="sharp"',
    'data-roundness="balanced"',
    'data-roundness="expressive"',
    'data-scrubber="squiggly"',
    'data-scrubber="gentle"',
    'data-scrubber="straight"',
    'data-player-style="floating"',
    'data-font-scale="115"',
    'data-lyrics-size="xlarge"',
    'data-lyrics-align="center"',
    'data-lyrics-blur="false"',
    'data-lyrics-backdrop="false"',
    'data-motion="reduced"',
  ]) {
    assert.ok(css.includes(attr), `Expected CSS customization selector [${attr}]`);
  }
});

test('Material You icons everywhere, no Stop button, no Related tab, styled Back button, and gear Settings icon', () => {
  // Stop button completely removed from DOM
  assert.doesNotMatch(indexHtml, /id="stop-music"/, '#stop-music must be removed from index.html');

  // Related tab & panel completely removed from full-screen lyrics sheet
  assert.doesNotMatch(indexHtml, /id="sheet-tab-related"/, '#sheet-tab-related must be removed');
  assert.doesNotMatch(indexHtml, /id="sheet-related-pane"/, '#sheet-related-pane must be removed');
  assert.doesNotMatch(indexHtml, /id="related-tracks"/, '#related-tracks must be removed');

  // Every player & sheet icon button uses inline SVG with no visible text like "Pause", "Stop", "Mute", "Save", "Queue", "Lyrics"
  const iconButtonIds = [
    'player-shuffle', 'prev-track', 'play-pause', 'next-track', 'player-repeat',
    'mute-music', 'download-current', 'player-queue-btn', 'expand-player',
    'sheet-shuffle', 'sheet-prev', 'sheet-play-pause', 'sheet-next', 'sheet-repeat',
    'sheet-save-btn', 'sheet-tab-lyrics', 'sheet-queue-btn', 'sheet-mute',
  ];
  for (const id of iconButtonIds) {
    const m = indexHtml.match(new RegExp(`<button[^>]+id="${id}"[^>]*>([\\s\\S]*?)<\\/button>`));
    assert.ok(m, `Missing icon button #${id}`);
    assert.match(m[1], /<svg\b/, `#${id} must contain an SVG icon`);
    const textOnly = m[1].replace(/<[^>]+>/g, '').trim();
    assert.equal(textOnly, '', `#${id} must not render visible text, found "${textOnly}"`);
  }

  // Heart icon right next to song title in both mini player bar and lyrics sheet
  assert.match(indexHtml, /<div class="np-title-row">[\s\S]*?id="playing-title"[\s\S]*?id="download-current"[\s\S]*?icon-heart[\s\S]*?<\/div>/);
  assert.match(indexHtml, /<div class="sheet-title-row">[\s\S]*?id="sheet-title"[\s\S]*?id="sheet-save-btn"[\s\S]*?icon-heart[\s\S]*?<\/div>/);

  // Lyrics and Queue on same level; Mute + Volume at bottom of left controls stack
  assert.match(indexHtml, /<div class="sheet-actions-row">[\s\S]*?id="sheet-tab-lyrics"[\s\S]*?id="sheet-queue-btn"[\s\S]*?<\/div>\s*<div class="sheet-volume-row">[\s\S]*?id="sheet-mute"[\s\S]*?id="sheet-volume"[\s\S]*?<\/div>/);

  // Settings nav icon is a gear (not a sun ray path)
  const navSettings = indexHtml.match(/<button[^>]+id="nav-settings"[\s\S]*?<\/button>/);
  assert.ok(navSettings, 'Missing #nav-settings');
  assert.match(navSettings[0], /M19\.4 15/, '#nav-settings must use Material You gear SVG path');
  assert.doesNotMatch(navSettings[0], /M12 2v3m0 14v3/, '#nav-settings must not use sun icon');

  // Back to Kokis Player styled as icon-only Material You button with back-arrow SVG icon
  assert.match(diagHtml, /<a href="index\.html" class="md3-back-icon-btn tonal"[^>]*aria-label="Back to Kokis Player"[^>]*><svg class="icon"[\s\S]*?<\/svg><\/a>/);
});

test('straight scrubber default without selector, unified color palette previews, MD3 dropdowns, MD3 scrollbars, global roundness, and full-bleed lyrics CSS', () => {
  // Audio scrubber style selector removed; html defaults to straight scrubber
  assert.match(indexHtml, /<html[^>]*data-scrubber="straight"/);
  assert.match(indexHtml, /id="player-scrubber" class="md3-scrubber"/);
  assert.match(indexHtml, /id="sheet-scrubber" class="md3-scrubber"/);
  assert.doesNotMatch(indexHtml, /id="scrubber-style-group"/);
  assert.doesNotMatch(indexHtml, /class="scrubber-preview-svg"/);
  assert.match(css, /@keyframes md3-wave-slide/);

  // Unified Color & Accent card with 5 live 3-tone palette swatches
  assert.match(indexHtml, /class="color-accent-unified"/);
  const swatches = indexHtml.match(/class="palette-swatch palette-swatch--[a-z]+"/g) || [];
  assert.equal(swatches.length, 5, 'Expected 5 visual palette preview swatches');
  assert.match(css, /--md-swatch-violet-primary:/);
  assert.match(css, /--md-swatch-rose-surface:/);

  // Material You dropdowns, scrollbars, and expressive volume sliders
  assert.match(css, /\.md3-select-wrap\s*\{/);
  assert.match(css, /select\s*\{[^}]*appearance:\s*none/s);
  assert.match(css, /select option\s*\{/);
  assert.match(css, /::-webkit-scrollbar\s*\{[^}]*background:\s*transparent/s);
  assert.match(css, /::-webkit-scrollbar-track,\s*::-webkit-scrollbar-track-piece\s*\{[^}]*background:\s*transparent/s);
  assert.match(css, /::-webkit-scrollbar-corner\s*\{[^}]*background:\s*transparent/s);
  assert.match(css, /::-webkit-scrollbar-thumb\s*\{/);
  assert.doesNotMatch(css, /scrollbar-width:\s*thin/, 'Must not set scrollbar-width: thin (disables transparent WebKit scrollbar track in Chromium 121+/WebView2)');
  assert.doesNotMatch(css, /scrollbar-color\s*:/, 'Must not set scrollbar-color (overrides transparent WebKit scrollbar track)');
  assert.match(css, /input\[type="range"\]\.md3-volume-slider/);

  // Global corner roundness semantic control token across all 3 modes
  assert.match(css, /--md-sys-shape-corner-control:/);
  assert.match(css, /html\[data-roundness="sharp"\]\s*\{[^}]*--md-sys-shape-corner-extra-small:[^}]*--md-sys-shape-corner-control:/s);
  assert.match(css, /html\[data-roundness="balanced"\]\s*\{[^}]*--md-sys-shape-corner-extra-small:[^}]*--md-sys-shape-corner-control:/s);
  assert.match(css, /html\[data-roundness="expressive"\]\s*\{[^}]*--md-sys-shape-corner-extra-small:[^}]*--md-sys-shape-corner-control:/s);

  // Full-bleed edge-to-edge 58% left album art with horizontal feather mask, 28px progressive blur seam, bottom scrim, and GPU-only lyrics
  assert.match(css, /--md-sheet-art-mask:\s*linear-gradient\(to right,/);
  assert.match(css, /--md-sheet-art-blur-mask:\s*linear-gradient\(to right,[^;]*35%[^;]*95%/);
  assert.match(css, /\.sheet-art\s*\{[^}]*position:\s*absolute;[^}]*width:\s*58%;[^}]*mask-image:\s*var\(--md-sheet-art-mask\)/s);
  assert.match(css, /\.sheet-art-blur\s*\{[^}]*position:\s*absolute;[^}]*width:\s*64%;[^}]*mask-image:\s*var\(--md-sheet-art-blur-mask\)/s);
  assert.match(css, /\.sheet-art-blur img\s*\{[^}]*width:\s*25%;[^}]*height:\s*25%;[^}]*filter:\s*blur\(7px\)[^}]*scale\(4\.32\)/s);
  assert.match(css, /\.sheet-left-scrim\s*\{[^}]*linear-gradient\(\s*to top,/s);
  assert.match(css, /\.lyrics-list li\s*\{[^}]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/s);
  assert.match(css, /\.lyrics-list li\.active-line\s*\{[^}]*scale\(1\.03\)/s);
});

test('Material 3 Expressive range sliders apply everywhere with --slider-pct fill, stop indicator, and vertical-pill thumb', () => {
  assert.match(css, /input\[type="range"\]\s*\{[^}]*-webkit-appearance:\s*none;[^}]*appearance:\s*none;/s);
  assert.match(css, /input\[type="range"\]:not\(\.md3-scrubber-input\):not\(\.hue-slider\)::-webkit-slider-runnable-track\s*\{[^}]*height:\s*12px;[^}]*--slider-pct/s);
  assert.match(css, /input\[type="range"\]:not\(\.md3-scrubber-input\):not\(\.hue-slider\)::-webkit-slider-runnable-track\s*\{[^}]*radial-gradient\(/s);
  assert.match(css, /input\[type="range"\]:not\(\.md3-scrubber-input\):not\(\.hue-slider\)::-webkit-slider-thumb\s*\{[^}]*width:\s*6px;[^}]*height:\s*28px;[^}]*border:\s*0;/s);
  assert.match(css, /input\[type="range"\]:not\(\.md3-scrubber-input\):not\(\.hue-slider\)::-moz-range-thumb\s*\{[^}]*width:\s*6px;[^}]*height:\s*28px;[^}]*border:\s*0;/s);
  assert.match(indexHtml, /id="downloads-quota-range"[^>]+type="range"/);
  const appSrc = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /--slider-pct/);
});

test('Library filter pills are soft translucent blurred pills with high-contrast and reduced-transparency fallbacks', () => {
  assert.match(css, /--md-pill-blur:\s*8px/);
  assert.match(css, /--md-pill-surface:/);
  assert.match(css, /--md-surface-border:/);
  assert.match(css, /#library-tabs \.chip\s*\{[^}]*background:\s*var\(--md-pill-surface\);[^}]*backdrop-filter:\s*blur\(var\(--md-pill-blur\)\)/s);
  assert.match(css, /#library-tabs \.chip\[aria-selected="true"\]\s*\{[^}]*color-mix\(in srgb, var\(--md-sys-color-secondary-container\)/s);
  assert.match(css, /html\[data-contrast="high"\] #library-tabs \.chip[\s\S]*?backdrop-filter:\s*none/);
  assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)[\s\S]*?#library-tabs \.chip[\s\S]*?backdrop-filter:\s*none/);
});

test('fullscreen right-side Queue panel compaction and motion/scroll performance rules are enforced', () => {
  // Fullscreen Queue DOM inside #now-playing-sheet
  assert.match(indexHtml, /id="sheet-queue-panel"[^>]+class="sheet-queue-panel"/);
  assert.match(indexHtml, /id="sheet-queue-btn"[^>]+aria-controls="sheet-queue-panel"/);
  assert.match(indexHtml, /id="sheet-queue-list"[^>]+class="sheet-queue-list"/);
  assert.match(indexHtml, /id="sheet-art-blur"[^>]+class="sheet-art-blur"/);

  // Paired GPU-only compaction transitions (padding-right NOT transitioned)
  assert.match(css, /#now-playing-sheet\.sheet-queue-open #sheet-queue-panel\s*\{[^}]*transform:\s*translate3d\(0, 0, 0\)/s);
  assert.match(css, /#now-playing-sheet\.sheet-queue-open #sheet-lyrics-pane\s*\{[^}]*padding-right:\s*calc\(var\(--sheet-queue-w\)/s);
  assert.match(css, /#now-playing-sheet\.sheet-queue-open #sheet-lyrics-pane\s*\{[^}]*scale\(0\.95\)/s);

  // ui-animation & scroll performance guardrails
  assert.match(css, /body::before\s*\{[^}]*position:\s*fixed;[^}]*background-image:\s*var\(--md-ambient-bg\)/s);
  assert.match(css, /button\s*\{[^}]*touch-action:\s*manipulation/s);
  assert.match(css, /button:active:not\(:disabled\)\s*\{[^}]*transition-duration:\s*0ms/s);
  assert.match(css, /@starting-style\s*\{\s*#now-playing-sheet\.immersive-sheet\[open\]/s);
  assert.match(css, /\.icon-swap-slot > svg\[hidden\]/);
  assert.match(css, /\.art-img-layer\.is-loaded/);
  assert.match(css, /html\[data-theme-switching="true"\]/);
  assert.match(css, /overscroll-behavior:\s*contain/);
  assert.doesNotMatch(css, /\.lyrics-list\s*\{[^}]*scroll-behavior:\s*smooth/s, '.lyrics-list must not set CSS scroll-behavior: smooth');
  assert.doesNotMatch(css, /\.lyrics-list li\s*\{[^}]*filter:\s*blur\(/s, 'Base .lyrics-list li must not blur all 100+ lines');
  assert.match(css, /html\[data-lyrics-blur="true"\]:not\(\[data-contrast="high"\]\) \.lyrics-list li\.near-line\s*\{[^}]*filter:\s*blur\(3px\)/s);
  assert.match(css, /html\[data-lyrics-blur="true"\]:not\(\[data-contrast="high"\]\) \.lyrics-list li\.mid-line\s*\{[^}]*filter:\s*blur\(5px\)/s);
  assert.match(css, /html\[data-lyrics-blur="true"\]:not\(\[data-contrast="high"\]\) \.lyrics-list li\.far-line\s*\{[^}]*filter:\s*blur\(6\.5px\)/s);
  assert.match(css, /::-webkit-scrollbar-button\s*\{[^}]*display:\s*none;/s);
  assert.match(css, /html\[data-custom-accent="true"\]\[data-theme="dark"\]\[data-palette\]/);
  assert.match(css, /html\[data-blur="custom"\]/);
  assert.match(css, /\.md3-select-trigger/);
  assert.match(css, /\.md3-select-menu/);
  assert.match(indexHtml, /data-blur-choice="custom"/);
  assert.match(indexHtml, /id="setting-blur-custom"/);
  assert.match(indexHtml, /id="setting-bg-brightness"/);
  assert.match(css, /html\[data-fullscreen-art="framed"\]\s+\.sheet-framed-art/);
  assert.match(css, /button\.play-pause-btn\[data-playing="false"\]/);
  assert.match(css, /button\.sheet-play-btn\[data-playing="true"\]/);
  assert.match(css, /#lyrics-source\s*\{[^}]*font-size:\s*0\.6875rem;/s);
  assert.doesNotMatch(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\*,\s*\*::before,\s*\*::after\s*\{\s*transition:\s*none\s*!important;/, 'Reduced motion must preserve gentle non-spatial opacity/color transitions');
});

test('skip-link hidden at rest, lyrics icon redesign, sheet-play-btn hover guard, and track hover pill fallbacks', () => {
  // .skip-link completely hidden off-screen at rest, revealed on :focus-visible
  assert.match(css, /\.skip-link\s*\{[^}]*top:\s*0;[^}]*transform:\s*translateY\(-120%\);[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/s);
  assert.match(css, /\.skip-link:focus-visible\s*\{[^}]*transform:\s*translateY\(0\);[^}]*opacity:\s*1;[^}]*pointer-events:\s*auto;/s);

  // Lyrics icon redesigned as centered-text lines; no tonal box on #expand-player; transparent rest/active #sheet-tab-lyrics
  const expandBtn = indexHtml.match(/<button[^>]+id="expand-player"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(expandBtn, 'Missing #expand-player');
  assert.doesNotMatch(expandBtn[0], /\btonal\b/, '#expand-player must not use tonal box');
  assert.match(expandBtn[1], /M5 6h14M8 10h8M4 14h16M7 18h10/);

  const sheetLyricsBtn = indexHtml.match(/<button[^>]+id="sheet-tab-lyrics"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(sheetLyricsBtn, 'Missing #sheet-tab-lyrics');
  assert.match(sheetLyricsBtn[1], /M5 6h14M8 10h8M4 14h16M7 18h10/);
  assert.match(css, /#sheet-tab-lyrics,\s*#sheet-tab-lyrics\[aria-pressed="true"\]\s*\{[^}]*background:\s*transparent;/s);

  // button.sheet-play-btn explicit :hover/:focus-visible/:active rules preventing whiteout
  assert.match(css, /button\.sheet-play-btn\s*\{[^}]*background:\s*var\(--md-lyrics-fg\);[^}]*color:\s*var\(--md-lyrics-surface\);/s);
  assert.match(css, /button\.sheet-play-btn:hover:not\(:disabled\)\s*\{[^}]*background:\s*color-mix\(/s);
  assert.match(css, /button\.sheet-play-btn:focus-visible:not\(:disabled\)\s*\{[^}]*background:\s*color-mix\(/s);
  assert.match(css, /button\.sheet-play-btn:active:not\(:disabled\)\s*\{[^}]*background:\s*color-mix\(/s);

  // Darkened blurred track hover pill token + high-contrast / reduced-transparency / prefers-contrast fallbacks
  const hoverPillDefs = css.match(/--md-track-hover-pill:/g) || [];
  assert.ok(hoverPillDefs.length >= 6, `Expected dark/black/light + 3 a11y fallbacks for --md-track-hover-pill, got ${hoverPillDefs.length}`);
  assert.match(css, /background:\s*var\(--md-track-hover-pill\)/);
  assert.match(css, /html\[data-contrast="high"\][\s\S]*?--md-track-hover-pill:\s*var\(--md-sys-color-surface-container-highest\)/);
  assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)[\s\S]*?--md-track-hover-pill:\s*var\(--md-sys-color-surface-container-highest\)/);
  assert.match(css, /@media\s*\(prefers-contrast:\s*more\)[\s\S]*?--md-track-hover-pill:\s*var\(--md-sys-color-surface-container-highest\)/);
});

test('detail info pill, feathered fullscreen queue blur mask, floating pill sidebar variants, and corner snackbar', () => {
  // Enlarged .detail-art, .detail-info-pill with action buttons, and top-left icon-only #detail-back
  assert.match(css, /\.detail-art\s*\{[^}]*clamp\(200px,\s*24vw,\s*256px\)/s);
  const backBtn = indexHtml.match(/<button[^>]+id="detail-back"[^>]*>/);
  assert.ok(backBtn, 'Missing #detail-back');
  assert.match(backBtn[0], /class="md3-back-icon-btn tonal"/);
  assert.match(backBtn[0], /aria-label="/);
  const pillMatch = indexHtml.match(/<div class="detail-info-pill">[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(pillMatch, 'Missing .detail-info-pill');
  for (const id of ['detail-play-all', 'detail-shuffle-play', 'detail-queue-all', 'detail-pin-quick-access']) {
    assert.match(pillMatch[0], new RegExp(`id="${id}"`), `.detail-info-pill missing #${id}`);
  }

  // Feathered fullscreen #sheet-queue-panel::before blur mask (no hard border-left)
  const queuePanelBlock = css.match(/\.sheet-queue-panel\s*\{[^}]*\}/);
  assert.ok(queuePanelBlock, 'Missing .sheet-queue-panel block');
  assert.match(queuePanelBlock[0], /background:\s*transparent/);
  assert.doesNotMatch(queuePanelBlock[0], /border-left\s*:/, '.sheet-queue-panel must not have hard border-left');
  assert.match(css, /#sheet-queue-panel::before,[\s\S]*?left:\s*-36px;[\s\S]*?background:\s*var\(--md-sheet-queue-bg\);[\s\S]*?mask-image:\s*var\(--md-sheet-queue-mask\)/);

  // Floating pill sidebar left/right & unified/pills CSS + Quick Access dock opposite sidebar
  assert.match(css, /html\[data-sidebar-position="right"\]\s+\.app-nav\s*\{[^}]*right:\s*var\(--md-sys-spacing-3\)/s);
  assert.match(css, /html\[data-sidebar-style="pills"\]\s+\.app-nav\s*\{/);
  assert.match(css, /html\[data-sidebar-position="right"\]\s+\.quick-access-dock\s*\{/);

  // Corner .md3-snackbar flips opposite sidebar and styles blurred error-tinted pill variant + a11y fallbacks
  assert.match(css, /html\[data-sidebar-position="right"\]\s+\.md3-snackbar\s*\{[^}]*left:\s*var\(--md-sys-spacing-6\);[^}]*right:\s*auto;/s);
  assert.match(css, /\.md3-snackbar--error,\s*\.md3-snackbar\[data-variant="error"\]\s*\{[^}]*background:\s*linear-gradient\(135deg,\s*color-mix\(in srgb,\s*var\(--md-sys-color-error-container\)/s);
  assert.match(css, /\.md3-snackbar--error,\s*\.md3-snackbar\[data-variant="error"\]\s*\{[^}]*color:\s*var\(--md-sys-color-on-error-container\);/s);
  assert.match(css, /html\[data-blur="off"\][\s\S]*?\.md3-snackbar[\s\S]*?backdrop-filter:\s*none/);
  assert.match(css, /html\[data-blur="off"\]\s+\.md3-snackbar--error,[\s\S]*?background:\s*var\(--md-sys-color-error-container\)/);
  assert.match(css, /html\[data-contrast="high"\][\s\S]*?\.md3-snackbar[\s\S]*?backdrop-filter:\s*none/);
  assert.match(css, /html\[data-contrast="high"\]\s+\.md3-snackbar--error,[\s\S]*?background:\s*var\(--md-sys-color-error-container\)/);
  assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)[\s\S]*?\.md3-snackbar[\s\S]*?backdrop-filter:\s*none/);
  assert.match(css, /@media\s*\(prefers-contrast:\s*more\)[\s\S]*?\.md3-snackbar[\s\S]*?backdrop-filter:\s*none/);
});

test('2x2 cover mosaic, Quick Access tooltip, 5-item context menu, slim queue fade mask, and gradient-blur buttons are enforced', () => {
  // 2x2 cover mosaic grid & local playlist row thumbnail
  assert.match(css, /\.cover-mosaic\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(2,\s*1fr\);[^}]*grid-template-rows:\s*repeat\(2,\s*1fr\);[^}]*gap:\s*0;/s);
  assert.match(css, /\.cover-mosaic-cell\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.cover-mosaic img\s*\{[^}]*object-fit:\s*cover/s);
  assert.match(css, /img\.yt-4x3-crop\s*\{[^}]*transform:\s*scale\(1\.36\);/s);
  assert.match(css, /\.playlist-row-thumb\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s);

  // Quick Access styled tooltip outside dock overflow
  assert.match(indexHtml, /<div[^>]+id="quick-access-tooltip"[^>]+class="quick-access-tooltip"[^>]+role="tooltip"[^>]+hidden/);
  assert.match(css, /\.quick-access-tooltip\s*\{[^}]*position:\s*fixed;[^}]*--qa-tip-x/s);
  assert.match(css, /\.quick-access-tooltip\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)\s*saturate\(var\(--md-blur-saturate\)\)/s);
  assert.match(css, /\.quick-access-tooltip\[data-side="left"\]/);
  assert.match(css, /\.quick-access-tooltip\[data-side="right"\]/);
  assert.match(css, /\.quick-access-tooltip\[hidden\]\s*\{\s*display:\s*none;/);

  // Custom right-click context menu with all 5 MD3 menu items
  const ctxMenuMatch = indexHtml.match(/<div[^>]+id="track-context-menu"[^>]+class="md3-context-menu"[^>]+role="menu"[^>]+hidden>([\s\S]*?)<\/div>/);
  assert.ok(ctxMenuMatch, 'Expected #track-context-menu with role="menu" and hidden');
  for (const action of ['play-next', 'remove-queue', 'remove-playlist', 'open-artist', 'open-album']) {
    assert.match(ctxMenuMatch[1], new RegExp(`data-ctx-action="${action}"`), `Missing context menu action ${action}`);
  }
  assert.match(css, /\.md3-context-menu\s*\{[^}]*position:\s*fixed;[^}]*--ctx-x/s);
  assert.match(css, /\.md3-context-menu\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)\s*saturate\(var\(--md-blur-saturate\)\)/s);
  assert.match(css, /\.md3-context-menu\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(css, /button\.md3-context-menu-item--danger/);

  // Fullscreen queue vertical fade mask, slim entries (NO per-row backdrop-filter), and drag handle
  assert.match(css, /--md-sheet-queue-list-mask:\s*linear-gradient\(to bottom,/);
  assert.match(css, /\.sheet-queue-list\s*\{[^}]*mask-image:\s*var\(--md-sheet-queue-list-mask\)/s);
  assert.match(css, /\.sheet-queue-list\s*\{[^}]*-webkit-mask-image:\s*var\(--md-sheet-queue-list-mask\)/s);
  assert.match(css, /\.sheet-queue-list li\.queue-entry-slim,\s*#queue-list li\.queue-entry-slim\s*\{[^}]*backdrop-filter:\s*none;/s);
  assert.match(css, /button\.queue-drag-handle\s*\{[^}]*cursor:\s*grab;[^}]*touch-action:\s*none;/s);
  assert.match(css, /button\.queue-drag-handle::before\s*\{/);
  assert.match(css, /\.queue-entry-slim\.is-dragging/);
  assert.match(css, /\.queue-entry-slim\.is-drop-before::before/);
  assert.match(css, /\.queue-entry-slim\.is-drop-after::after/);

  // Gradient-blur Material You buttons with blur-off & a11y fallbacks
  for (const sel of ['button\\.outlined', 'button\\.chip', 'button\\.seg-btn', '\\.sheet-queue-chip', '\\.sheet-close-btn', 'button\\.md3-back-icon-btn,\\s*a\\.md3-back-icon-btn']) {
    const block = css.match(new RegExp(`^${sel}\\s*\\{[^}]*\\}`, 'm'));
    assert.ok(block, `Expected base CSS block matching ${sel}`);
    assert.match(block[0], /linear-gradient\(135deg,\s*color-mix\(in srgb,/, `${sel} should use gradient color-mix background`);
    assert.match(block[0], /backdrop-filter:\s*blur\(var\(--md-pill-blur\)\)/, `${sel} should use pill backdrop-filter`);
  }
  assert.match(css, /^\.sheet-queue-chip-danger\s*\{[^}]*linear-gradient\(135deg,\s*color-mix\(in srgb,/ms);
  assert.match(css, /^button\.tonal\s*\{[^}]*linear-gradient\(135deg,\s*color-mix\(in srgb,/ms);
  assert.match(css, /^button\.danger\s*\{[^}]*linear-gradient\(135deg,\s*color-mix\(in srgb,/ms);
  for (const guard of ['html\\[data-blur="off"\\]', 'html\\[data-contrast="high"\\]', '@media\\s*\\(prefers-reduced-transparency:\\s*reduce\\)', '@media\\s*\\(prefers-contrast:\\s*more\\)']) {
    assert.match(css, new RegExp(`${guard}[\\s\\S]*?\\.quick-access-tooltip[\\s\\S]*?\\.md3-context-menu[\\s\\S]*?backdrop-filter:\\s*none`), `${guard} must reset tooltip and context-menu backdrop-filter`);
  }
});

test('borderless buttons, dynamic colors toggle, icon-only queue toolbars, softer fullscreen queue gradient, and Quick Access offset', () => {
  // Base button has transparent border (no thin line around every button)
  const baseBtn = css.match(/^button\s*\{[^}]*\}/m);
  assert.ok(baseBtn, 'Expected base button block');
  assert.match(baseBtn[0], /border:\s*1px solid transparent;/);
  assert.match(css, /^button\.tonal\s*\{[^}]*border-color:\s*transparent;/ms);
  assert.match(css, /^button\.danger\s*\{[^}]*border-color:\s*transparent;/ms);
  assert.match(css, /^button\.chip\s*\{[^}]*border:\s*1px solid transparent;/ms);
  assert.match(css, /^button\.seg-btn\s*\{[^}]*border:\s*1px solid transparent;/ms);
  assert.match(css, /^\.sheet-queue-chip\s*\{[^}]*border:\s*1px solid transparent;/ms);
  assert.match(css, /^\.sheet-close-btn\s*\{[^}]*border:\s*1px solid transparent;/ms);

  // Dynamic colors toggle inside Settings
  assert.match(indexHtml, /<input[^>]+id="dynamic-colors-toggle"[^>]+type="checkbox"/);

  // Queue drawer & fullscreen queue icon-only buttons with zero visible text
  for (const id of [
    'queue-shuffle', 'queue-repeat', 'queue-clear', 'queue-close',
    'sheet-queue-shuffle', 'sheet-queue-repeat', 'sheet-queue-clear',
  ]) {
    const m = indexHtml.match(new RegExp(`<button[^>]+id="${id}"[^>]*>([\\s\\S]*?)<\\/button>`));
    assert.ok(m, `Missing icon button #${id}`);
    assert.match(m[1], /<svg\b/, `#${id} must contain an SVG icon`);
    const textOnly = m[1].replace(/<[^>]+>/g, '').trim();
    assert.equal(textOnly, '', `#${id} must not render visible text, found "${textOnly}"`);
  }

  // Toolbar layout & top-right close button wrapper
  assert.match(indexHtml, /class="queue-drawer-top"[\s\S]*?id="queue-close"/);
  assert.match(indexHtml, /class="queue-toolbar-left"[\s\S]*?id="queue-shuffle"[\s\S]*?id="queue-repeat"/);
  assert.match(indexHtml, /class="queue-toolbar-left"[\s\S]*?id="sheet-queue-shuffle"[\s\S]*?id="sheet-queue-repeat"/);
  assert.match(css, /\.queue-toolbar\s*\{[^}]*justify-content:\s*space-between;/s);
  assert.match(css, /\.queue-drawer-top\s*\{[^}]*justify-content:\s*space-between;/s);
  assert.match(css, /html\[data-quick-access-visible="true"\]:not\(\[data-sidebar-position="right"\]\)\s+\.queue-drawer/);

  // Softer gradient opacity on fullscreen queue entries (<= 10% rest, <= 40% active)
  const slimBlock = css.match(/\.sheet-queue-list li\.queue-entry-slim,\s*#queue-list li\.queue-entry-slim\s*\{[^}]*\}/s);
  assert.ok(slimBlock, 'Expected slim queue entry block');
  const restMixes = [...slimBlock[0].matchAll(/(\d+)%/g)].map((m) => Number(m[1]));
  assert.ok(restMixes.some((n) => n <= 10), `Expected subtle <=10% gradient tint on rest .queue-entry-slim, got ${restMixes}`);
  const activeBlock = css.match(/\.sheet-queue-list li\.queue-entry-slim\[aria-current="true"\],\s*#queue-list li\.queue-entry-slim\[aria-current="true"\]\s*\{[^}]*\}/s);
  assert.ok(activeBlock, 'Expected active slim queue entry block');
  const activeMixes = [...activeBlock[0].matchAll(/(\d+)%/g)].map((m) => Number(m[1]));
  assert.ok(activeMixes.every((n) => n <= 40), `Expected soft <=40% active gradient on .queue-entry-slim, got ${activeMixes}`);
});
test('polish round: titlebar badge removed, paused sheet play hover uses theme colors, full-width settings sliders, unified full cover/pill radius, animated covers UI', () => {
  const shell = readFileSync(new URL('../web/shell.js', import.meta.url), 'utf8');
  // Signed-in titlebar chip is removed
  assert.doesNotMatch(indexHtml, /id="titlebar-mode-badge"/);
  assert.doesNotMatch(shell, /titlebar-mode-badge/);
  // Paused fullscreen play button hover/focus/active uses theme container mixes, never near-white lyrics-fg
  const pausedHover = css.match(/button\.sheet-play-btn\[data-playing="false"\]:hover:not\(:disabled\)\s*\{([^}]*)\}/);
  assert.ok(pausedHover, 'Missing paused sheet play hover rule');
  assert.match(pausedHover[1], /background:\s*color-mix\(in srgb,\s*var\(--md-sys-color-on-secondary-container\)/);
  assert.doesNotMatch(pausedHover[1], /--md-lyrics-fg/);
  for (const key of ['focus-visible', 'active']) {
    const m = css.match(new RegExp(`button\\.sheet-play-btn\\[data-playing="false"\\]:${key}:not\\(:disabled\\)\\s*\\{([^}]*)\\}`));
    assert.ok(m, `Missing paused sheet play ${key} rule`);
    assert.doesNotMatch(m[1], /--md-lyrics-fg/);
  }
  // Settings sliders fill their row (no fixed 160px width)
  const sliderBlock = css.match(/\.settings-window \.settings-pane \.setting-row\.slider-setting-row input\[type="range"\][^{]*\{([^}]*)\}/);
  assert.ok(sliderBlock, 'Missing settings slider width rule');
  assert.match(sliderBlock[1], /width:\s*100%/);
  assert.doesNotMatch(sliderBlock[1], /160px/);
  // Covers and their row pills share the full radius
  assert.match(css, /\.track-thumb\s*\{[^}]*border-radius:\s*var\(--md-sys-shape-corner-full\)/s);
  assert.match(css, /\.playlist-row-thumb\s*\{[^}]*border-radius:\s*var\(--md-sys-shape-corner-full\)/s);
  assert.match(css, /\.track-list li, #music-results li, \.track-row\s*\{[^}]*border-radius:\s*var\(--md-sys-shape-corner-full\)/s);
  // Sidebar hover indicator is a full pill like the active pill and has no ring
  assert.match(css, /\.nav-indicator\s*\{[^}]*border-radius:\s*var\(--md-sys-shape-corner-full\)/s);
  assert.match(css, /\.nav-btn:hover \.nav-indicator\s*\{[^}]*box-shadow:\s*none;/s);
  // Animated cover video layer + setting + safe host allowlist checks in UI code
  assert.match(css, /#playing-art,\s*#sheet-framed-art,\s*#sheet-focus-art\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.cover-motion\s*\{[^}]*position:\s*absolute;[^}]*object-fit:\s*cover;[^}]*opacity:\s*0;[^}]*transition:\s*opacity 220ms ease;/s);
  assert.match(css, /\.cover-motion\.is-ready\s*\{\s*opacity:\s*1;\s*\}/);
  assert.match(indexHtml, /id="setting-animated-covers"/);
  assert.match(shell, /invoke\('get_animated_artwork'/);
  assert.match(shell, /mvod/);
  assert.match(shell, /isSafeMotionUrl/);
});

test('Kokis Mobile rebranding, glowing cat icon, cover-fullscreen CSS, transparent scrollbar, and smooth Settings hover', () => {
  // Kokis Mobile branding in index.html
  assert.match(indexHtml, /<title>Kokis Mobile<\/title>/);
  assert.match(indexHtml, /<span class="titlebar-brand" data-tauri-drag-region aria-label="Kokis Mobile" title="Kokis Mobile"><img src="kokis-icon\.png" class="app-brand-icon" alt="Kokis Mobile"><\/span>/);
  assert.match(indexHtml, /<span class="brand-title"><img src="kokis-icon\.png" class="app-brand-icon app-brand-icon--sm" alt="" aria-hidden="true"><span>Kokis Mobile<\/span><\/span>/);
  assert.match(indexHtml, /id="settings-about-open"[^>]*>About Kokis Mobile<\/button>/);
  assert.match(indexHtml, /<h2 id="about-heading"><img src="kokis-icon\.png" class="app-brand-icon app-brand-icon--lg" alt="" aria-hidden="true"><span>Kokis Mobile<\/span><\/h2>/);
  assert.doesNotMatch(indexHtml, /kYuutube/, 'index.html must not contain visible kYuutube branding');

  // Glowing cat icon CSS + reduced-motion guard
  assert.match(css, /\.app-brand-icon\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;[^}]*object-fit:\s*contain;[^}]*display:\s*block;/s);
  assert.match(css, /\.app-brand-icon--sm\s*\{[^}]*width:\s*20px;[^}]*height:\s*20px;/s);
  assert.match(css, /\.app-brand-icon--lg\s*\{[^}]*width:\s*32px;[^}]*height:\s*32px;/s);
  assert.match(css, /\.app-brand-icon:hover,\s*\.titlebar-brand:hover \.app-brand-icon\s*\{[^}]*drop-shadow\(0 0 8px var\(--md-sys-color-primary\)\)[^}]*transform:\s*scale\(1\.1\)/s);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.app-brand-icon:hover,\s*\.titlebar-brand:hover \.app-brand-icon\s*\{\s*transform:\s*none;/);

  // Fullscreen cover-art mode CSS (with & without queue open)
  assert.match(css, /#now-playing-sheet\.cover-fullscreen:not\(\.sheet-queue-open\) \.sheet-right\s*\{\s*display:\s*none;/);
  assert.match(css, /#now-playing-sheet\.cover-fullscreen:not\(\.sheet-queue-open\) \.sheet-layout\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
  assert.match(css, /#now-playing-sheet\.cover-fullscreen:not\(\.sheet-queue-open\) \.sheet-art-stage\s*\{[^}]*inset:\s*0;[^}]*width:\s*100%;/s);
  assert.match(css, /html\[data-fullscreen-art="framed"\] #now-playing-sheet\.cover-fullscreen:not\(\.sheet-queue-open\) #sheet-framed-art\s*\{[^}]*width:\s*min\(56vh,\s*460px\);[^}]*height:\s*min\(56vh,\s*460px\);/s);
  assert.match(css, /#now-playing-sheet\.cover-fullscreen\.sheet-queue-open #sheet-lyrics-pane[\s\S]*?display:\s*none;/);

  // Smooth GPU-isolated Settings hover rules
  assert.match(css, /\.settings-window::before\s*\{[^}]*transform:\s*translateZ\(0\);[^}]*will-change:\s*transform;/s);
  assert.match(css, /\.settings-nav\s*\{[^}]*transform:\s*translateZ\(0\);[^}]*contain:\s*layout style paint;/s);
  assert.match(css, /\.settings-panes\s*\{[^}]*transform:\s*translateZ\(0\);[^}]*contain:\s*layout style paint;/s);
  assert.match(css, /\.settings-window \.settings-pane > \.surface-card > h3\s*\{[^}]*transform:\s*translateZ\(0\);/s);
  assert.match(css, /\.settings-window \.seg-btn,[\s\S]*?\.settings-window \.track-list li[\s\S]*?\{[^}]*transition:\s*background-color 110ms ease,\s*color 110ms ease;/s);
  assert.match(css, /\.settings-window \.seg-btn:hover:not\(:disabled\),[\s\S]*?\.settings-window \.track-list li:hover[\s\S]*?\{[^}]*transform:\s*none;[^}]*box-shadow:\s*none;/s);
});

test('GPU compositor hover/scroll optimizations prevent dynamic row blur, nested blurs, and layout reflow', () => {
  // Track rows must never trigger dynamic backdrop-filter or scale churn on hover
  const trackHover = css.match(/\.track-list li:hover,\s*#music-results li:hover,\s*\.track-row:hover\s*\{([^}]*)\}/s);
  assert.ok(trackHover, 'Expected track hover rule');
  assert.match(trackHover[1], /backdrop-filter:\s*none;/);
  assert.doesNotMatch(trackHover[1], /backdrop-filter:\s*blur\(/);
  assert.doesNotMatch(css, /\.track-list li:hover,\s*\.track-row:hover\s*\{[^}]*scale\(/s);

  // Nested controls inside already-blurred modals/drawers disable redundant backdrop-filter
  assert.match(css, /\.settings-window \.settings-pane button\.outlined,[\s\S]*?#sheet-queue-panel button\.chip\s*\{[^}]*backdrop-filter:\s*none;/s);

  // Downscaled 25% GPU blur layers for full-viewport backgrounds
  assert.match(css, /\.app-bg-art img\s*\{[^}]*width:\s*25%;[^}]*height:\s*25%;[^}]*translate3d\(-50%, -50%, 0\) scale\(4\.6\)/s);
  assert.match(css, /\.sheet-backdrop img\s*\{[^}]*width:\s*25%;[^}]*height:\s*25%;[^}]*translate3d\(-50%, -50%, 0\) scale\(4\.6\)/s);
  assert.match(css, /html\[data-fullscreen-art="framed"\] \.sheet-backdrop img\s*\{[^}]*translate3d\(-50%, -50%, 0\) scale\(4\.6\)/s);

  // Fixed chrome GPU promotion, wave isolation, and mid-scroll hover suppression
  assert.match(css, /\.md3-scrubber-wave-clip\s*\{[^}]*contain:\s*strict;[^}]*transform:\s*translateZ\(0\);/s);
  assert.match(css, /body\.is-scrolling \.app-main\s*\{\s*pointer-events:\s*none;\s*\}/);

  // Scroll listener must not force synchronous layout reflow via offsetParent
  const shellSrc = readFileSync(new URL('../web/shell.js', import.meta.url), 'utf8');
  assert.doesNotMatch(shellSrc, /topBar\.offsetParent/);
  assert.match(shellSrc, /classList\?\.add\?\.\('is-scrolling'\)/);
  assert.match(shellSrc, /classList\?\.remove\?\.\('is-scrolling'\)/);

  // Fullscreen & modal dialogs must NOT inherit dialog's backdrop-filter blur
  assert.match(css, /#now-playing-sheet\.immersive-sheet\s*\{[^}]*backdrop-filter:\s*none;/s);
  assert.match(css, /\.settings-window\s*\{[^}]*backdrop-filter:\s*none;/s);
  assert.match(css, /\.history-window\s*\{[^}]*backdrop-filter:\s*none;/s);
  assert.match(css, /dialog::backdrop\s*\{[^}]*backdrop-filter:\s*none;/s);

  // Fixed chrome isolates glass blur on ::before pseudo-elements
  assert.match(css, /#music-player\.now-playing-bar\s*\{[^}]*backdrop-filter:\s*none;/s);
  assert.match(css, /#music-player\.now-playing-bar::before\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)/s);
  assert.match(css, /#app-titlebar::before,\s*\.app-titlebar::before\s*\{[^}]*backdrop-filter:\s*blur\(var\(--md-blur-radius\)\)/s);

  // Lyrics list must not transition filter or put text-shadow on inactive lines
  const lyricBase = css.match(/\.lyrics-list li\s*\{([^}]*)\}/s);
  assert.ok(lyricBase, 'Expected .lyrics-list li block');
  assert.doesNotMatch(lyricBase[1], /transition:[^;]*\bfilter\b/);
  assert.doesNotMatch(css, /\.lyrics-list li\s*\{\s*text-shadow:\s*0 0/);
  assert.match(css, /#now-playing-sheet \.lyrics-list li\s*\{\s*text-shadow:\s*none;\s*\}/);

  // Hidden background layers & scrubber animations pause under sheet-open / modal-open / is-scrolling
  assert.match(css, /body\.sheet-open::before,[\s\S]*?visibility:\s*hidden;/);
  assert.match(css, /body\.modal-open \.md3-scrubber-wave-svg,[\s\S]*?animation-play-state:\s*paused\s*!important;/);
  assert.match(css, /\.is-scrolling-pane > \*\s*\{\s*pointer-events:\s*none;\s*\}/);
  assert.match(shellSrc, /function bindScrollHoverGuard|const bindScrollHoverGuard/);
});

test('Phase 1 mobile shell: viewport-fit=cover, default material3 design, strictly scoped liquid-glass.css, and safe-area fallbacks', () => {
  const liquidGlassCss = readFileSync(new URL('../web/liquid-glass.css', import.meta.url), 'utf8');

  // index.html mobile viewport, default design attribute, and stylesheet link ordering
  assert.match(indexHtml, /<meta\s+name="viewport"\s+content="width=device-width,initial-scale=1,viewport-fit=cover">/);
  assert.match(indexHtml, /<html[^>]+data-theme="dark"[^>]+data-contrast="standard"[^>]+data-palette="violet"[^>]+data-design="material3"/);
  const styleIdx = indexHtml.indexOf('<link rel="stylesheet" href="style.css">');
  const lgIdx = indexHtml.indexOf('<link rel="stylesheet" href="liquid-glass.css">');
  assert.ok(styleIdx >= 0 && lgIdx > styleIdx, 'liquid-glass.css must be linked immediately after style.css');
  assert.match(indexHtml, /<link rel="stylesheet" href="style\.css">\s*<link rel="stylesheet" href="liquid-glass\.css">/);

  // Every CSS rule selector (including inside @media blocks) must be strictly scoped under html[data-design="liquid-glass"]
  const stripped = liquidGlassCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const collectSelectors = (source, out = []) => {
    let i = 0;
    while (i < source.length) {
      const open = source.indexOf('{', i);
      if (open === -1) break;
      const prelude = source.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < source.length && depth > 0) {
        if (source[j] === '{') depth++;
        else if (source[j] === '}') depth--;
        j++;
      }
      const body = source.slice(open + 1, j - 1);
      if (prelude.startsWith('@media') || prelude.startsWith('@supports') || prelude.startsWith('@starting-style')) {
        collectSelectors(body, out);
      } else if (prelude.startsWith('@keyframes')) {
        // Keyframe step selectors are exempt
      } else if (prelude) {
        for (const sel of prelude.split(',')) {
          const trimmed = sel.trim();
          if (trimmed) out.push(trimmed);
        }
      }
      i = j;
    }
    return out;
  };
  const selectors = collectSelectors(stripped);
  assert.ok(selectors.length >= 25, `Expected comprehensive liquid-glass.css rules, got ${selectors.length}`);
  for (const sel of selectors) {
    assert.ok(
      sel.startsWith('html[data-design="liquid-glass"]'),
      `Unscoped selector leaked in liquid-glass.css: "${sel}"`
    );
  }

  // Authentic Apple Liquid Glass tokens, 3-layer chrome, scroll-edge, refraction.js, opaque content, and all fallbacks
  const refractionJs = readFileSync(new URL('../web/refraction.js', import.meta.url), 'utf8');
  assert.match(indexHtml, /<script src="shell\.js" defer><\/script>\s*<script src="refraction\.js" defer><\/script>/);
  assert.match(indexHtml, /<header class="top-bar" data-refract>/);
  assert.match(indexHtml, /<\/header>\s*<div class="scroll-edge" aria-hidden="true"><\/div>/);
  assert.match(indexHtml, /<nav class="app-nav" aria-label="Primary navigation" data-refract>/);
  assert.match(indexHtml, /<form id="music-search" class="search-pill-form" data-refract>/);
  assert.match(indexHtml, /<section id="music-player" class="player now-playing-bar"[^>]*data-refract>/);
  assert.match(indexHtml, /<div id="sheet-focus-bar" class="sheet-focus-bar"[^>]*data-refract>/);
  const refractionCode = refractionJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(refractionCode, /\.innerHTML\b/);
  assert.doesNotMatch(refractionCode, /setAttribute\(\s*['"]style['"]/);
  assert.doesNotMatch(refractionCode, /\.style\.cssText\b/);
  assert.doesNotMatch(refractionCode, /<style|<script/i);
  assert.match(refractionJs, /docEl\.dataset\.design !== 'liquid-glass'/);
  assert.match(refractionJs, /docEl\.dataset\.blur === 'off'/);
  assert.match(refractionJs, /prefers-reduced-transparency: reduce/);

  assert.match(liquidGlassCss, /--lg-ground:\s*#000000;/);
  assert.match(liquidGlassCss, /--lg-surface:\s*#161618;/);
  assert.match(liquidGlassCss, /--lg-surface:\s*#111113;/);
  assert.match(liquidGlassCss, /--lg-ground:\s*#F2F2F7;/);
  assert.match(liquidGlassCss, /--lg-surface:\s*#FFFFFF;/);
  assert.match(liquidGlassCss, /--lg-glass:\s*rgba\(28,\s*28,\s*30,\s*0\.62\);/);
  assert.match(liquidGlassCss, /--lg-glass-bar:\s*rgba\(28,\s*28,\s*30,\s*0\.66\);/);
  assert.match(liquidGlassCss, /--lg-glass-refract:/);
  assert.match(liquidGlassCss, /--lg-glass-thick:/);
  assert.doesNotMatch(liquidGlassCss, /(?:linear|radial|conic)-gradient\(/);
  assert.match(liquidGlassCss, /--md-ambient-bg:\s*none;/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\]\s*\{[^}]*background-color:\s*var\(--lg-ground\);/s);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] body\.app-shell\s*\{[^}]*background-image:\s*none;/s);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] #account-pill,[\s\S]*?#about-open,[\s\S]*?#view-subtitle,[\s\S]*?\.brand-title > span\s*\{\s*display:\s*none;/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.brand-title \.app-brand-icon\s*\{[^}]*width:\s*48px;[^}]*height:\s*48px;/s);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.app-nav\.is-loupe-dragging \.lg-tab-loupe\s*\{[^}]*top:\s*-6px;[^}]*height:\s*74px;/s);
  assert.match(liquidGlassCss, /scale\(1\.26\)/);
  assert.match(refractionJs, /function initGlassTabBar\(\)/);
  assert.match(liquidGlassCss, /#library-tabs \.chip,[\s\S]*?flex:\s*0 0 auto;[\s\S]*?flex-shrink:\s*0;[\s\S]*?min-width:\s*max-content;/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.track-thumb,[\s\S]*?width:\s*48px;[\s\S]*?height:\s*48px;[\s\S]*?border-radius:\s*var\(--lg-radius-thumb\);/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.track-inline-action\s*\{\s*display:\s*none;/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.track-more-btn\s*\{[^}]*display:\s*inline-flex;/s);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] #welcome-section\.welcome-content,[\s\S]*?background:\s*transparent;[\s\S]*?backdrop-filter:\s*none;/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.surface-card,[\s\S]*?background:\s*var\(--lg-surface\);[\s\S]*?backdrop-filter:\s*none;/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.top-bar,[\s\S]*?position:\s*relative;[\s\S]*?background:\s*transparent;/s);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.app-nav \.nav-btn \.nav-label,[\s\S]*?position:\s*static;[\s\S]*?clip-path:\s*none;[\s\S]*?font-size:\s*10px;/s);
  assert.match(liquidGlassCss, /min-width:\s*44px;\s*min-height:\s*44px;/);
  assert.match(liquidGlassCss, /env\(safe-area-inset-top/);
  assert.match(liquidGlassCss, /env\(safe-area-inset-bottom/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.app-nav[\s\S]*?border-radius:\s*var\(--lg-radius-capsule\)/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] #music-player\.now-playing-bar[\s\S]*?border-radius:\s*26px;/);
  assert.match(liquidGlassCss, /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
  assert.match(liquidGlassCss, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/);
  assert.match(liquidGlassCss, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(liquidGlassCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\]\[data-blur="off"\]/);
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\]\[data-contrast="high"\]/);

  // style.css mobile shell & touch focus-bar reveal rules
  assert.match(css, /html\[data-platform="android"\],\s*html\[data-platform="ios"\]\s*\{[^}]*--titlebar-height:\s*0px;/s);
  assert.match(css, /html\[data-platform="android"\] #app-titlebar,\s*html\[data-platform="ios"\] #app-titlebar\s*\{\s*display:\s*none;\s*\}/);
  assert.match(css, /#now-playing-sheet\.lyrics-focus\.focus-bar-visible #sheet-focus-bar/);
});

test('Phase 4 mobile polish: design toggle, sheet drag handle, Dynamic Type, >=600px mobile rail, and Liquid Glass chrome polish', () => {
  const liquidGlassCss = readFileSync(new URL('../web/liquid-glass.css', import.meta.url), 'utf8');

  // Interface style segmented toggle inside Settings Appearance pane
  const appearancePane = indexHtml.match(/<section id="settings-pane-appearance"[\s\S]*?(?=<section id="settings-pane-layout")/);
  assert.ok(appearancePane, 'Expected #settings-pane-appearance');
  assert.match(appearancePane[0], /id="design-system-group"[^>]+role="group"/);
  assert.match(appearancePane[0], /data-design-choice="auto"/);
  assert.match(appearancePane[0], /data-design-choice="material3"/);
  assert.match(appearancePane[0], /data-design-choice="liquid-glass"/);

  // Non-interactive swipe-down drag handle pill inside #now-playing-sheet
  const sheetMarkup = indexHtml.match(/<dialog id="now-playing-sheet"[\s\S]*?<\/dialog>/);
  assert.ok(sheetMarkup, 'Expected #now-playing-sheet dialog');
  assert.match(sheetMarkup[0], /<div class="sheet-drag-handle" aria-hidden="true"><\/div>/);

  // Dynamic Type CSS variable on :root and mobile scaling rules
  assert.match(css, /--kyuu-dynamic-type-scale:\s*1;/);
  assert.match(css, /html\[data-platform="android"\],\s*html\[data-platform="ios"\]\s*\{[^}]*font-size:\s*calc\(100%\s*\*\s*var\(--kyuu-dynamic-type-scale,\s*1\)\);/s);

  // Sheet drag handle hidden by default on desktop, visible on mobile, plus smooth .sheet-dragging override
  assert.match(css, /\.sheet-drag-handle\s*\{[^}]*display:\s*none;[^}]*border-radius:\s*var\(--md-sys-shape-corner-full\);[^}]*background:\s*var\(--md-sys-color-outline-variant\);/s);
  assert.match(css, /html\[data-platform="android"\] \.sheet-drag-handle,\s*html\[data-platform="ios"\] \.sheet-drag-handle\s*\{\s*display:\s*block;\s*\}/);
  assert.match(css, /#now-playing-sheet\.sheet-dragging,[\s\S]*?transition:\s*none;/);

  // Tablet / foldable >= 600px mobile rail anchored to safe-area-inset-top with zero titlebar offset
  assert.match(css, /@media\s*\(min-width:\s*600px\)\s*\{[\s\S]*?html\[data-platform="android"\] \.app-nav,\s*html\[data-platform="ios"\] \.app-nav\s*\{[^}]*top:\s*env\(safe-area-inset-top,\s*0px\);/s);

  // Liquid Glass luminous drag handle, spring press scale, and no obsolete native-underlay blur stripping
  assert.match(liquidGlassCss, /html\[data-design="liquid-glass"\] \.sheet-drag-handle\s*\{[^}]*border-radius:\s*var\(--lg-radius-capsule\)/s);
  assert.doesNotMatch(liquidGlassCss, /data-native-glass="true"\]\s*\.app-nav/);
  assert.match(liquidGlassCss, /transform:\s*scale\(0\.96\)/);
});


