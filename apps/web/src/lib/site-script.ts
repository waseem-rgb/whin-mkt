// M08-02 / M08-03: the two small first-party scripts.
// - /t/frame.js: loaded by every landing page and pop-up frame (they allow scripts only from this
//   site, nothing inline). It keeps embedded form frames as tall as their form, runs countdowns,
//   and, inside a pop-up frame, tells the page around it the frame's height and when its form was sent.
// - /t/<site key>.js: the brand's site script, on its landing pages and on any site of the brand.
//   It reports page views (never with Do Not Track / Global Privacy Control, and only after
//   analytics consent where the country pack asks for it: the site calls whin('consent', true) or
//   sets data-consent="granted" on the script tag), and shows the brand's pop-ups by their rules.
//   It sets no cookies and keeps no visitor id; frequency caps live in this browser's storage
//   (localStorage: when each pop-up was shown, its variant, whether it was answered; sessionStorage:
//   shown in this visit). No call goes anywhere but this site.

export type SitePopup = {
  id: string;
  variants: ('a' | 'b')[];
  split: number;
  winner: 'a' | 'b' | null;
  trigger: { kind: 'load' | 'time' | 'scroll' | 'exit'; seconds: number; percent: number };
  pages: { op: 'contains' | 'equals' | 'starts_with'; value: string; exclude: boolean }[];
  caps: { frequency: 'session' | 'day' | 'days' | 'always'; everyDays: number; maxPerVisitor: number | null; stopAfterConversion: boolean };
  schedule: { startsAt: string | null; endsAt: string | null };
  position: 'center' | 'bottom';
  dir: 'ltr' | 'rtl';
};
export type SiteConfig = { siteKey: string; consentRequired: boolean; closeLabel: string; popups: SitePopup[] };

/** JSON that is safe inside a script (no "</script>", no line separators). */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const SITE_RUNTIME = `(function (config) {
  'use strict';
  var registry = window.__whinSites = window.__whinSites || {};
  if (registry[config.siteKey]) return;
  registry[config.siteKey] = true;
  var script = document.currentScript;
  var origin = script && script.src ? new URL(script.src).origin : window.location.origin;
  var nav = window.navigator || {};
  var noTracking = nav.doNotTrack === '1' || window.doNotTrack === '1' || nav.globalPrivacyControl === true;
  function consented() {
    if (!config.consentRequired) return true;
    if (window.whinConsent === true) return true;
    return !!(script && script.getAttribute('data-consent') === 'granted');
  }
  function hit(params) {
    var query = Object.keys(params).map(function (key) { return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]); }).join('&');
    try { window.fetch(origin + '/api/v1/public/sites/' + encodeURIComponent(config.siteKey) + '/hit?' + query, { mode: 'no-cors', keepalive: true, credentials: 'omit' }); } catch (error) { /* nothing to do */ }
  }
  var viewSent = false;
  function pageView() {
    if (viewSent || noTracking || !consented()) return;
    viewSent = true;
    hit({ e: 'pv' });
  }
  var queued = window.whin && window.whin.q ? window.whin.q : [];
  window.whin = function (command, value) {
    if (command === 'consent') {
      window.whinConsent = value === true;
      if (value === true) pageView();
    }
  };
  queued.forEach(function (args) { window.whin.apply(null, args); });
  pageView();

  var KEY = 'whin_pu_' + config.siteKey;
  function load() { try { return JSON.parse(window.localStorage.getItem(KEY) || '{}') || {}; } catch (error) { return {}; } }
  function save(state) { try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { /* storage off */ } }
  function seenThisVisit(id) { try { return window.sessionStorage.getItem(KEY + ':' + id) === '1'; } catch (error) { return false; } }
  function markVisit(id) { try { window.sessionStorage.setItem(KEY + ':' + id, '1'); } catch (error) { /* storage off */ } }

  function urlMatches(rules, path) {
    function test(rule) {
      var value = rule.value.toLowerCase();
      if (rule.op === 'equals') {
        var target = (path.split('?')[0].replace(/\\/+$/, '') || '/').toLowerCase();
        return target === (value.replace(/\\/+$/, '') || '/');
      }
      if (rule.op === 'starts_with') return path.toLowerCase().indexOf(value) === 0;
      return path.toLowerCase().indexOf(value) >= 0;
    }
    if (rules.some(function (rule) { return rule.exclude && test(rule); })) return false;
    var shows = rules.filter(function (rule) { return !rule.exclude; });
    return shows.length === 0 || shows.some(test);
  }
  function capAllows(caps, seen, now) {
    if (caps.stopAfterConversion && seen.converted) return false;
    if (caps.maxPerVisitor !== null && seen.shown.length >= caps.maxPerVisitor) return false;
    var last = seen.shown.length ? Math.max.apply(null, seen.shown) : null;
    if (caps.frequency === 'session') return !seen.sessionShown;
    if (caps.frequency === 'day') return last === null || now - last >= 86400000;
    if (caps.frequency === 'days') return last === null || now - last >= caps.everyDays * 86400000;
    return true;
  }
  function scheduled(popup, now) {
    if (popup.schedule.startsAt && Date.parse(popup.schedule.startsAt) > now) return false;
    if (popup.schedule.endsAt && Date.parse(popup.schedule.endsAt) <= now) return false;
    return true;
  }

  var openPopup = null;
  function close() {
    if (!openPopup) return;
    openPopup.overlay.parentNode && openPopup.overlay.parentNode.removeChild(openPopup.overlay);
    document.removeEventListener('keydown', openPopup.onKey);
    if (openPopup.focus && openPopup.focus.focus) openPopup.focus.focus();
    openPopup = null;
  }
  function show(popup) {
    if (openPopup) return;
    var now = Date.now();
    if (!scheduled(popup, now)) return;
    var state = load();
    var seen = state[popup.id] || { shown: [], converted: false, variant: null };
    if (!capAllows(popup.caps, { shown: seen.shown, converted: seen.converted, sessionShown: seenThisVisit(popup.id) }, now)) return;
    var variant = popup.winner || seen.variant;
    if (!variant || popup.variants.indexOf(variant) < 0) variant = popup.variants.length > 1 ? (Math.random() * 100 < popup.split ? 'a' : 'b') : popup.variants[0];
    seen.variant = variant;
    seen.shown = seen.shown.concat([now]).slice(-50);
    state[popup.id] = seen;
    save(state);
    markVisit(popup.id);

    var overlay = document.createElement('div');
    overlay.setAttribute('data-whin-popup', popup.id);
    var s = overlay.style;
    s.position = 'fixed'; s.inset = '0'; s.zIndex = '2147483000'; s.background = 'rgba(15,17,21,0.55)';
    s.display = 'flex'; s.justifyContent = 'center'; s.alignItems = popup.position === 'bottom' ? 'flex-end' : 'center'; s.padding = '16px';
    var dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('dir', popup.dir);
    var d = dialog.style;
    d.position = 'relative'; d.background = '#ffffff'; d.borderRadius = '12px'; d.width = '100%'; d.maxWidth = '480px';
    d.maxHeight = 'calc(100vh - 32px)'; d.overflow = 'auto'; d.boxShadow = '0 20px 50px rgba(0,0,0,0.3)';
    var frame = document.createElement('iframe');
    frame.src = origin + '/t/popup/' + encodeURIComponent(popup.id) + '/' + variant;
    frame.title = config.closeLabel;
    var f = frame.style;
    f.display = 'block'; f.width = '100%'; f.height = '360px'; f.border = '0'; f.borderRadius = '12px';
    var button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', config.closeLabel);
    button.textContent = '\\u00d7';
    var b = button.style;
    b.position = 'absolute'; b.top = '4px'; b.insetInlineEnd = '4px'; b.width = '44px'; b.height = '44px'; b.border = '0';
    b.background = 'transparent'; b.fontSize = '28px'; b.lineHeight = '1'; b.cursor = 'pointer'; b.color = '#1f2937';
    button.addEventListener('click', close);
    overlay.addEventListener('click', function (event) { if (event.target === overlay) close(); });
    var onKey = function (event) { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    dialog.appendChild(frame);
    dialog.appendChild(button);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    openPopup = { overlay: overlay, frame: frame, popup: popup, onKey: onKey, focus: document.activeElement };
    button.focus();
    if (!noTracking) hit({ e: 'pu', p: popup.id, v: variant });
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== origin || !event.data || !openPopup || event.data.whinPopup !== openPopup.popup.id) return;
    var height = Number(event.data.height);
    if (height > 0 && height < 4000) openPopup.frame.style.height = height + 'px';
    if (event.data.converted) {
      var state = load();
      var seen = state[openPopup.popup.id] || { shown: [], converted: false, variant: null };
      seen.converted = true;
      state[openPopup.popup.id] = seen;
      save(state);
    }
  });

  function arm(popup) {
    if (!urlMatches(popup.pages, window.location.pathname + window.location.search)) return;
    var kind = popup.trigger.kind;
    if (kind === 'load') return window.setTimeout(function () { show(popup); }, 300);
    if (kind === 'time') return window.setTimeout(function () { show(popup); }, popup.trigger.seconds * 1000);
    if (kind === 'scroll') {
      var onScroll = function () {
        var doc = document.documentElement;
        var room = doc.scrollHeight - window.innerHeight;
        var percent = room <= 0 ? 100 : (window.scrollY / room) * 100;
        if (percent >= popup.trigger.percent) { window.removeEventListener('scroll', onScroll); show(popup); }
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      return onScroll();
    }
    if (kind === 'exit') {
      // Exit intent is a desktop gesture: the pointer leaves through the top of the window.
      if (window.matchMedia && !window.matchMedia('(pointer: fine)').matches) return;
      var onOut = function (event) {
        if (!event.relatedTarget && event.clientY <= 0) { document.removeEventListener('mouseout', onOut); show(popup); }
      };
      document.addEventListener('mouseout', onOut);
    }
  }
  function start() { config.popups.forEach(arm); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})`;

/** The brand's site script with its settings. */
export function siteScript(config: SiteConfig): string {
  return `${SITE_RUNTIME}(${scriptJson(config)});\n`;
}

/** An empty script for an unknown key (the page that loads it keeps working). */
export const EMPTY_SITE_SCRIPT = '/* WHIN-MKT: unknown site */\n';

export const FRAME_SCRIPT = `(function () {
  'use strict';
  var popup = /^\\/t\\/popup\\/([0-9a-f-]{36})\\/[ab]$/.exec(window.location.pathname);
  var popupId = popup ? popup[1] : null;
  function report() {
    if (!popupId || window.parent === window) return;
    window.parent.postMessage({ whinPopup: popupId, height: document.documentElement.scrollHeight }, '*');
  }
  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin || !event.data || typeof event.data.whinForm !== 'string') return;
    var frames = document.querySelectorAll('iframe[data-whin-form-frame]');
    for (var i = 0; i < frames.length; i += 1) {
      if (frames[i].getAttribute('data-whin-form-frame') !== event.data.whinForm || frames[i].contentWindow !== event.source) continue;
      var height = Number(event.data.height);
      if (height > 0 && height < 20000) frames[i].style.height = height + 'px';
    }
    if (event.data.submitted && popupId && window.parent !== window) window.parent.postMessage({ whinPopup: popupId, converted: true }, '*');
    report();
  });
  function pad(value) { return value < 10 ? '0' + value : String(value); }
  function tick() {
    var boxes = document.querySelectorAll('[data-ends-at]');
    for (var i = 0; i < boxes.length; i += 1) {
      var box = boxes[i];
      var left = Date.parse(box.getAttribute('data-ends-at')) - Date.now();
      if (!(left > 0)) {
        if (!box.getAttribute('data-done')) {
          box.setAttribute('data-done', '1');
          box.textContent = box.getAttribute('data-ended') || '';
        }
        continue;
      }
      var parts = { days: Math.floor(left / 86400000), hours: Math.floor(left / 3600000) % 24, minutes: Math.floor(left / 60000) % 60, seconds: Math.floor(left / 1000) % 60 };
      var values = box.querySelectorAll('[data-unit]');
      for (var j = 0; j < values.length; j += 1) {
        var unit = values[j].getAttribute('data-unit');
        values[j].textContent = unit === 'days' ? String(parts.days) : pad(parts[unit]);
      }
    }
  }
  function start() {
    tick();
    if (document.querySelector('[data-ends-at]')) window.setInterval(tick, 1000);
    report();
    if (popupId && window.ResizeObserver) new window.ResizeObserver(report).observe(document.body);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
`;
