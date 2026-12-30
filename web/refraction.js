/* ============================================================================
   Liquid Glass refraction (lensing) for Kokis Mobile
   ----------------------------------------------------------------------------
   Adapted from the apple-liquid-glass skill (assets/refraction.js).
   - Strict CSP compliance: zero <style>/<script> injection, zero innerHTML,
     zero setAttribute('style', ...), zero style.cssText writes. Uses CSSOM
     style.setProperty/removeProperty and PNG data URIs from canvas.toDataURL.
   - Strictly gated on html[data-design="liquid-glass"], blur !== "off",
     contrast !== "high", and prefers-reduced-transparency !== reduce.
   - Chromium engines run live backdrop displacement via backdrop-filter: url().
     Safari/WKWebView and Firefox gracefully keep regular 3-layer CSS blur/rim
     glass unless an explicit static data-refract-source is provided.
   ========================================================================== */

(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var count = 0;
  var svgRoot = null;
  var defs = null;
  var observed = new WeakMap();
  var activeElements = new Set();
  var mirrors = new Set();
  var syncing = false;

  function isChromium() {
    var brands = navigator.userAgentData && navigator.userAgentData.brands;
    if (brands && brands.some(function (b) { return /Chromium/.test(b.brand); })) return true;
    var ua = navigator.userAgent || '';
    return /Chrome\/\d+/.test(ua) && !/Firefox|FxiOS|EdgiOS|CriOS/.test(ua);
  }

  function reducedTransparency() {
    var mq = window.matchMedia && window.matchMedia('(prefers-reduced-transparency: reduce)');
    return Boolean((mq && mq.matches) || document.documentElement.hasAttribute('data-rt'));
  }

  function highContrast() {
    var mq = window.matchMedia && window.matchMedia('(prefers-contrast: more)');
    return Boolean((mq && mq.matches) || document.documentElement.dataset.contrast === 'high');
  }

  function isActive() {
    var docEl = document.documentElement;
    if (!docEl || !docEl.dataset) return false;
    if (docEl.dataset.design !== 'liquid-glass') return false;
    if (docEl.dataset.blur === 'off') return false;
    if (highContrast()) return false;
    if (reducedTransparency()) return false;
    return true;
  }

  function supported() {
    if (!isActive()) return false;
    if (!isChromium()) return false;
    if (!window.CSS || typeof CSS.supports !== 'function' || !CSS.supports('backdrop-filter', 'url(#a)')) return false;
    return true;
  }

  function sourceOf(el) {
    var sel = el.getAttribute('data-refract-source');
    if (!sel) return null;
    try { return document.querySelector(sel); } catch (e) { return null; }
  }

  function ensureDefs() {
    if (defs) return defs;
    svgRoot = document.createElementNS(SVG_NS, 'svg');
    svgRoot.setAttribute('aria-hidden', 'true');
    svgRoot.setAttribute('width', '0');
    svgRoot.setAttribute('height', '0');
    svgRoot.style.setProperty('position', 'absolute');
    svgRoot.style.setProperty('width', '0');
    svgRoot.style.setProperty('height', '0');
    svgRoot.style.setProperty('overflow', 'hidden');
    svgRoot.style.setProperty('pointer-events', 'none');
    defs = document.createElementNS(SVG_NS, 'defs');
    svgRoot.appendChild(defs);
    document.body.appendChild(svgRoot);
    return defs;
  }

  function roundedRectField(x, y, hw, hh, r) {
    var ax = Math.abs(x), ay = Math.abs(y);
    var qx = ax - (hw - r), qy = ay - (hh - r);
    var sx = x < 0 ? -1 : 1, sy = y < 0 ? -1 : 1;
    var dist, nx, ny;
    if (qx > 0 && qy > 0) {
      var len = Math.sqrt(qx * qx + qy * qy) || 1;
      dist = len - r;
      nx = (qx / len) * sx;
      ny = (qy / len) * sy;
    } else if (qx > qy) {
      dist = qx - r;
      nx = sx;
      ny = 0;
    } else {
      dist = qy - r;
      nx = 0;
      ny = sy;
    }
    return { d: dist, nx: nx, ny: ny };
  }

  function buildMap(w, h, radius, bezel, magnify) {
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var data = img.data;
    var hw = w / 2, hh = h / 2;
    var maxMag = Math.max(1e-6, magnify);
    for (var py = 0; py < h; py++) {
      for (var px = 0; px < w; px++) {
        var x = px + 0.5 - hw, y = py + 0.5 - hh;
        var f = roundedRectField(x, y, hw, hh, radius);
        var inside = -f.d;
        var vx = 0, vy = 0;
        if (inside < bezel && inside > -1) {
          var t = 1 - Math.max(0, inside) / bezel;
          var m = t * t * (3 - 2 * t);
          m = Math.pow(m, 1.6);
          vx = -f.nx * m;
          vy = -f.ny * m;
        }
        if (magnify > 0) {
          vx -= (x / hw) * magnify / maxMag * 0.25;
          vy -= (y / hh) * magnify / maxMag * 0.25;
        }
        var i = (py * w + px) * 4;
        data[i] = Math.round(128 + Math.max(-1, Math.min(1, vx)) * 127);
        data[i + 1] = Math.round(128 + Math.max(-1, Math.min(1, vy)) * 127);
        data[i + 2] = 128;
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function readNumber(el, name, fallback) {
    var v = parseFloat(el.getAttribute(name));
    return isFinite(v) ? v : fallback;
  }

  function apply(el, mode) {
    var rect = el.getBoundingClientRect();
    var w = Math.round(rect.width), h = Math.round(rect.height);
    if (w < 8 || h < 8) return;

    var cs = getComputedStyle(el);
    var radius = parseFloat(cs.borderTopLeftRadius) || 0;
    radius = Math.min(radius, w / 2, h / 2);

    var strength = Math.max(0, Math.min(2, readNumber(el, 'data-refract', 1) || 1));
    var bezel = readNumber(el, 'data-refract-bezel', Math.max(8, Math.min(20, radius * 0.5 || 12)));
    bezel = Math.min(bezel, Math.min(w, h) * 0.32);
    var isClear = el.classList.contains('glass-clear') || el.id === 'sheet-focus-bar';
    var blur = readNumber(el, 'data-refract-blur', isClear ? 0.5 : 10);
    var dispersion = Math.max(0, Math.min(0.2, readNumber(el, 'data-refract-dispersion', 0.04)));
    var magnify = readNumber(el, 'data-refract-magnify', 0);
    var scale = Math.round(bezel * 1.2 * strength);

    var key = [mode, w, h, radius, bezel, scale, blur, magnify, dispersion].join('|');
    var state = observed.get(el);
    if (state && state.key === key) return;
    if (state && state.mode !== mode) {
      remove(el);
      state = null;
    }

    var id = state ? state.id : 'lg-refract-' + (++count);
    var old = document.getElementById(id);
    if (old) old.remove();

    var filter = document.createElementNS(SVG_NS, 'filter');
    filter.setAttribute('id', id);
    filter.setAttribute('x', '0');
    filter.setAttribute('y', '0');
    filter.setAttribute('width', String(w));
    filter.setAttribute('height', String(h));
    filter.setAttribute('filterUnits', 'userSpaceOnUse');
    filter.setAttribute('color-interpolation-filters', 'sRGB');

    function node(tag, attrs) {
      var n = document.createElementNS(SVG_NS, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, String(attrs[k])); });
      filter.appendChild(n);
      return n;
    }

    node('feImage', {
      href: buildMap(w, h, radius, bezel, magnify),
      x: 0,
      y: 0,
      width: w,
      height: h,
      preserveAspectRatio: 'none',
      result: 'raw'
    });
    node('feGaussianBlur', {
      in: 'raw',
      stdDeviation: Math.max(1.5, bezel * 0.25).toFixed(1),
      result: 'map'
    });

    if (dispersion > 0) {
      var channels = [
        { c: 'r', s: scale, m: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0' },
        { c: 'g', s: scale * (1 - dispersion), m: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0' },
        { c: 'b', s: scale * (1 - 2 * dispersion), m: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0' }
      ];
      channels.forEach(function (ch) {
        node('feDisplacementMap', {
          in: 'SourceGraphic',
          in2: 'map',
          scale: ch.s.toFixed(2),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'd' + ch.c
        });
        node('feColorMatrix', {
          in: 'd' + ch.c,
          type: 'matrix',
          values: ch.m,
          result: ch.c
        });
      });
      node('feComposite', { in: 'r', in2: 'g', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'rg' });
      node('feComposite', { in: 'rg', in2: 'b', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0 });
    } else {
      node('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'map',
        scale: scale,
        xChannelSelector: 'R',
        yChannelSelector: 'G'
      });
    }
    ensureDefs().appendChild(filter);

    var value = 'url(#' + id + ') blur(' + blur + 'px) saturate(170%)';
    var next = { key: key, id: id, mode: mode };
    if (mode === 'backdrop') {
      el.style.setProperty('backdrop-filter', value);
      el.style.setProperty('-webkit-backdrop-filter', value);
    } else {
      next.mirror = state && state.mirror ? state.mirror : buildMirror(el);
      next.mirror.bend.style.setProperty('filter', value);
    }
    el.classList.add('is-refracting');
    observed.set(el, next);
    activeElements.add(el);
    if (mode === 'mirror') {
      mirrors.add(el);
      startSync();
    }
  }

  function buildMirror(el) {
    var src = sourceOf(el);
    var box = document.createElement('div');
    box.className = 'lg-refract-mirror';
    box.setAttribute('aria-hidden', 'true');
    var bend = document.createElement('div');
    bend.className = 'lg-refract-bend';
    box.appendChild(bend);

    var copy = src.cloneNode(true);
    copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id'); });
    copy.querySelectorAll('[data-refract]').forEach(function (n) { n.remove(); });
    copy.querySelectorAll('a, button, input, select, textarea, [tabindex]').forEach(function (n) {
      n.setAttribute('tabindex', '-1');
    });
    copy.setAttribute('inert', '');

    var cs = getComputedStyle(src);
    copy.style.setProperty('position', 'absolute');
    copy.style.setProperty('margin', '0');
    copy.style.setProperty('box-sizing', 'border-box');
    copy.style.setProperty('color', cs.color);
    copy.style.setProperty('font', cs.font);
    bend.appendChild(copy);

    var tint = document.createElement('div');
    tint.className = 'lg-refract-tint';
    tint.setAttribute('aria-hidden', 'true');
    el.insertBefore(tint, el.firstChild);
    el.insertBefore(box, el.firstChild);

    el.style.setProperty('background-color', 'transparent');
    el.style.setProperty('background-image', 'none');
    el.style.setProperty('backdrop-filter', 'none');
    el.style.setProperty('-webkit-backdrop-filter', 'none');

    var m = { box: box, bend: bend, copy: copy, tint: tint, src: src, x: NaN, y: NaN, w: NaN, h: NaN };
    syncMirror(el, m);
    return m;
  }

  function syncMirror(el, m) {
    var a = el.getBoundingClientRect();
    var b = m.src.getBoundingClientRect();
    var cl = el.clientLeft, ct = el.clientTop;
    var x = b.left - a.left - cl, y = b.top - a.top - ct;
    if (x !== m.x || y !== m.y) {
      m.copy.style.setProperty('transform', 'translate(' + x + 'px,' + y + 'px)');
      m.x = x;
      m.y = y;
    }
    if (b.width !== m.w || b.height !== m.h) {
      m.copy.style.setProperty('left', '0');
      m.copy.style.setProperty('top', '0');
      m.copy.style.setProperty('width', b.width + 'px');
      m.copy.style.setProperty('height', b.height + 'px');
      m.w = b.width;
      m.h = b.height;
    }
  }

  function startSync() {
    if (syncing) return;
    syncing = true;
    (function frame() {
      if (!mirrors.size) {
        syncing = false;
        return;
      }
      mirrors.forEach(function (el) {
        var st = observed.get(el);
        if (st && st.mirror) syncMirror(el, st.mirror);
      });
      requestAnimationFrame(frame);
    })();
  }

  function remove(el) {
    var state = observed.get(el);
    if (!state) {
      el.classList.remove('is-refracting');
      activeElements.delete(el);
      return;
    }
    var f = document.getElementById(state.id);
    if (f) f.remove();
    if (state.mirror) {
      state.mirror.box.remove();
      state.mirror.tint.remove();
      el.style.removeProperty('background-color');
      el.style.removeProperty('background-image');
      mirrors.delete(el);
    }
    el.style.removeProperty('backdrop-filter');
    el.style.removeProperty('-webkit-backdrop-filter');
    el.classList.remove('is-refracting');
    observed.delete(el);
    activeElements.delete(el);
  }

  function modeFor(el) {
    if (!isActive()) return null;
    if (supported()) return 'backdrop';
    if (sourceOf(el)) return 'mirror';
    return null;
  }

  var ro = typeof ResizeObserver === 'function'
    ? new ResizeObserver(function (entries) {
        entries.forEach(function (e) {
          var m = modeFor(e.target);
          if (m) apply(e.target, m);
          else remove(e.target);
        });
      })
    : null;

  function clearAll() {
    activeElements.forEach(function (el) {
      remove(el);
      if (ro) ro.unobserve(el);
    });
    activeElements.clear();
    if (defs) {
      while (defs.firstChild) defs.removeChild(defs.firstChild);
    }
    document.documentElement.classList.remove('refraction-on');
  }

  function refresh() {
    if (!isActive()) {
      clearAll();
      return;
    }
    var els = document.querySelectorAll('[data-refract]');
    var any = false;
    els.forEach(function (el) {
      var mode = modeFor(el);
      if (mode) {
        apply(el, mode);
        any = true;
        if (ro) ro.observe(el);
      } else {
        remove(el);
        if (ro) ro.unobserve(el);
      }
    });
    document.documentElement.classList.toggle('refraction-on', any);
  }

  function modeOf(el) {
    var st = observed.get(el);
    return st ? st.mode : null;
  }

  window.LiquidGlassRefraction = {
    refresh: refresh,
    supported: supported,
    modeOf: modeOf,
    isActive: isActive
  };

  function start() {
    refresh();
    var rtMq = window.matchMedia && window.matchMedia('(prefers-reduced-transparency: reduce)');
    if (rtMq && rtMq.addEventListener) rtMq.addEventListener('change', refresh);
    var hcMq = window.matchMedia && window.matchMedia('(prefers-contrast: more)');
    if (hcMq && hcMq.addEventListener) hcMq.addEventListener('change', refresh);
    if (typeof MutationObserver === 'function' && document.documentElement) {
      new MutationObserver(refresh).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-design', 'data-blur', 'data-contrast', 'data-rt']
      });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refresh);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
