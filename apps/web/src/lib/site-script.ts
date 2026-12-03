// M08-02 / M08-03 / M11-01 / M11-02: the two small first-party scripts.
// - /t/frame.js: loaded by every landing page and pop-up frame (they allow scripts only from this
//   site, nothing inline). It keeps embedded form frames as tall as their form, runs countdowns,
//   and, inside a pop-up frame, tells the page around it the frame's height and when its form was sent.
// - /t/<site key>.js: the brand's site script, on its landing pages and on any site of the brand.
//   Nothing at all with Do Not Track / Global Privacy Control. Without analytics consent: only an
//   anonymous count where the country pack allows it (no id, no storage, no page, no UTM; WD-131).
//   With analytics consent: a first-party visitor id and session id (this browser's storage only;
//   no cookies), page views with the path, referrer host, UTM tags and short link, and custom events
//   (whin.track('name', { allowed fields })). With marketing consent: our own email / WhatsApp link
//   (wmc) or a form answer's receipt names the visitor, and the pop-ups show (WD-132, WD-134).
//   The brand's cookie banner (when on) asks for consent: Accept all and Reject all side by side,
//   categories, EN / AR / HI, asked again when its version changes. Without the banner the site
//   says whin('consent', true) or whin('consent', { analytics, marketing }) or data-consent="granted".
//   No call goes anywhere but this site.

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
export type BannerTexts = Record<'title' | 'body' | 'acceptAll' | 'rejectAll' | 'customise' | 'save' | 'necessary' | 'necessaryText' | 'analytics' | 'analyticsText' | 'marketing' | 'marketingText' | 'policyLink' | 'settingsLink', string>;
export type SiteBanner = {
  version: number;
  position: 'bottom' | 'center';
  languages: ('en' | 'ar' | 'hi')[];
  defaultLanguage: 'en' | 'ar' | 'hi';
  texts: Partial<Record<'en' | 'ar' | 'hi', BannerTexts>>;
  policyUrl: string | null;
  colours: { primary: string; buttonText: string; background: string; text: string };
};
export type SiteConfig = {
  siteKey: string;
  consentRequired: boolean;
  closeLabel: string;
  popups: SitePopup[];
  tracking?: { anonymousCount: boolean; props: string[] };
  banner?: SiteBanner | null;
};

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
  var tracking = config.tracking || { anonymousCount: false, props: [] };
  var banner = config.banner || null;
  var K = config.siteKey;
  var CK = 'whin_c_' + K, VK = 'whin_v_' + K, SK = 'whin_s_' + K;
  function get(store, key) { try { return JSON.parse(window[store].getItem(key) || 'null'); } catch (error) { return null; } }
  function put(store, key, value) { try { if (value === null) window[store].removeItem(key); else window[store].setItem(key, JSON.stringify(value)); } catch (error) { /* storage off */ } }
  var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function rid() {
    var bytes = new Uint8Array(22);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes); else for (var i = 0; i < 22; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    var out = '';
    for (var j = 0; j < 22; j += 1) out += LETTERS.charAt(bytes[j] % 64);
    return out;
  }
  function savedChoice() { var c = get('localStorage', CK); return c && banner && c.v === banner.version ? c : null; }
  var choice = banner ? savedChoice() : null;
  function given() { return window.whinConsent; }
  // A banner choice counts only once the server kept its proof (p: pending until then; WD-143).
  function kept() { return !!(choice && !choice.p); }
  function analyticsOk() {
    if (noTracking) return false;
    if (banner) return !!(kept() && choice.a);
    if (!config.consentRequired) return true;
    var g = given();
    if (g === true || (g && g.analytics === true)) return true;
    return !!(script && script.getAttribute('data-consent') === 'granted');
  }
  function marketingOk() {
    if (banner) return !!(kept() && choice.m);
    if (!config.consentRequired) return true;
    var g = given();
    return !!(g && g.marketing === true);
  }
  function send(path, params) {
    // An automated browser says so: the server counts it as a bot and keeps nothing.
    if (path === 'collect' && navigator.webdriver) params.wd = '1';
    var query = Object.keys(params).filter(function (key) { return params[key] !== '' && params[key] !== undefined && params[key] !== null; }).map(function (key) { return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]); }).join('&');
    try { window.fetch(origin + '/api/v1/public/sites/' + encodeURIComponent(K) + '/' + path + '?' + query, { mode: 'cors', keepalive: true, credentials: 'omit' }); } catch (error) { /* nothing to do */ }
  }
  function hit(params) { send('hit', params); }
  function visitor() {
    if (!analyticsOk()) return null;
    var v = get('localStorage', VK);
    if (v && v.id) return v.id;
    v = { id: rid() };
    put('localStorage', VK, v);
    return v.id;
  }
  function session() {
    var now = Date.now();
    var s = get('sessionStorage', SK);
    var fresh = !s || !s.id || now - s.t > 1800000;
    if (fresh) s = { id: rid(), t: now };
    s.t = now;
    put('sessionStorage', SK, s);
    return { id: s.id, fresh: fresh };
  }
  function base(kind) {
    var p = { e: kind };
    var v = visitor();
    if (!v) return p;
    var s = session();
    p.a = '1'; p.v = v; p.s = s.id;
    if (s.fresh) p.ns = '1';
    if (marketingOk()) p.m = '1';
    return p;
  }
  var here = new URLSearchParams(window.location.search);
  function entry() { try { return !document.referrer || new URL(document.referrer).host !== window.location.host ? '1' : ''; } catch (error) { return '1'; } }
  var anonSent = false, viewSent = false;
  function pageView() {
    if (noTracking || viewSent) return;
    if (!analyticsOk()) {
      if (tracking.anonymousCount && !anonSent) { anonSent = true; send('collect', { e: 'pv', en: entry() }); }
      return;
    }
    viewSent = true;
    var p = base('pv');
    p.p = window.location.pathname;
    p.en = entry();
    if (anonSent) p.lc = '1';
    try { if (document.referrer) p.r = new URL(document.referrer).host; } catch (error) { /* no referrer */ }
    var utm = { us: 'utm_source', um: 'utm_medium', uc: 'utm_campaign', ut: 'utm_term', ux: 'utm_content' };
    Object.keys(utm).forEach(function (key) { var value = here.get(utm[key]); if (value) p[key] = value.slice(0, 100); });
    var wl = here.get('wl');
    if (wl) p.wl = wl.slice(0, 20);
    var wmc = here.get('wmc');
    if (wmc && p.m) p.wmc = wmc.slice(0, 40);
    send('collect', p);
    if (wmc && window.history && window.history.replaceState) {
      try { var url = new URL(window.location.href); url.searchParams.delete('wmc'); window.history.replaceState(window.history.state, '', url.toString()); } catch (error) { /* keep the address */ }
    }
  }
  function track(name, props) {
    if (noTracking || typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(name)) return;
    var p;
    if (analyticsOk()) p = base('ev'); else if (tracking.anonymousCount) p = { e: 'ev' }; else return;
    p.n = name;
    if (p.v) {
      p.p = window.location.pathname;
      var clean = {};
      if (props && typeof props === 'object') Object.keys(props).forEach(function (key) { if ((tracking.props || []).indexOf(key) >= 0) clean[key] = props[key]; });
      var text = JSON.stringify(clean);
      if (text !== '{}' && text.length <= 1000) p.pr = text;
    }
    send('collect', p);
  }
  function identifyForm(receipt) {
    if (!analyticsOk() || !marketingOk() || typeof receipt !== 'string') return;
    var p = base('id');
    p.fr = receipt.slice(0, 200);
    send('collect', p);
  }

  var panel = null;
  function words() {
    var lang = String(document.documentElement.lang || nav.language || '').slice(0, 2).toLowerCase();
    if (banner.languages.indexOf(lang) < 0) lang = banner.defaultLanguage;
    return { lang: lang, t: banner.texts[lang] || banner.texts[banner.defaultLanguage] };
  }
  function el(tag, text, css) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) Object.keys(css).forEach(function (key) { node.style[key] = css[key]; });
    return node;
  }
  function button(text, strong, onClick) {
    var c = banner.colours;
    var b = el('button', text, { minHeight: '44px', padding: '10px 18px', borderRadius: '8px', font: 'inherit', fontWeight: '600', cursor: 'pointer', border: '2px solid ' + c.primary, background: strong ? c.primary : 'transparent', color: strong ? c.buttonText : c.primary });
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function closeBanner() { if (panel && panel.parentNode) panel.parentNode.removeChild(panel); panel = null; }
  // Sends the choice; tracking with it starts only when the server answers 204 (proof kept). Not
  // kept (a limit, no network): the choice stays pending and is sent again on the next page.
  var asking = false;
  function sendChoice() {
    if (!choice || !choice.p || asking) return;
    asking = true;
    var q = { c: choice.ref, x: choice.x, bv: choice.v, l: choice.l };
    if (choice.x === 'c') { q.a = choice.a ? '1' : '0'; q.m = choice.m ? '1' : '0'; }
    if (choice.a && !noTracking) {
      var stored = get('localStorage', VK);
      if (!stored || !stored.id) { stored = { id: rid() }; put('localStorage', VK, stored); }
      q.v = stored.id;
    }
    var query = Object.keys(q).map(function (key) { return encodeURIComponent(key) + '=' + encodeURIComponent(q[key]); }).join('&');
    var done = function (ok) {
      asking = false;
      if (!ok || !choice || !choice.p) return;
      delete choice.p;
      put('localStorage', CK, choice);
      pageView();
      startPopups();
    };
    try {
      window.fetch(origin + '/api/v1/public/sites/' + encodeURIComponent(K) + '/consent?' + query, { mode: 'cors', keepalive: true, credentials: 'omit' })
        .then(function (response) { done(response.status === 204); }, function () { done(false); });
    } catch (error) { done(false); }
  }
  function decide(action, a, m) {
    var before = get('localStorage', CK) || {};
    // Turning everything off after an earlier yes is a withdrawal ("changed their mind").
    if (!a && !m && (before.a || before.m)) action = 'w';
    choice = { ref: before.ref || rid(), v: banner.version, a: a, m: m, at: Date.now(), x: action, l: words().lang, p: 1 };
    put('localStorage', CK, choice);
    if (!a) { put('localStorage', VK, null); put('sessionStorage', SK, null); }
    closeBanner();
    pageView();
    sendChoice();
  }
  function showBanner(open) {
    if (!banner || panel || !document.body) return;
    var w = words(), t = w.t, c = banner.colours;
    if (!t) return;
    var center = banner.position === 'center';
    panel = el('div', '', center ? { position: 'fixed', inset: '0', zIndex: '2147483001', background: 'rgba(15,17,21,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' } : { position: 'fixed', insetInlineStart: '0', insetInlineEnd: '0', bottom: '0', zIndex: '2147483001', padding: '12px' });
    panel.setAttribute('data-whin-consent', String(banner.version));
    var box = el('div', '', { background: c.background, color: c.text, borderRadius: '12px', boxShadow: '0 10px 40px rgba(0,0,0,0.25)', padding: '20px', maxWidth: '720px', margin: '0 auto', fontFamily: 'system-ui, sans-serif', fontSize: '15px', lineHeight: '1.5', maxHeight: 'calc(100vh - 32px)', overflow: 'auto' });
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', center ? 'true' : 'false');
    box.setAttribute('aria-labelledby', 'whin-consent-title');
    box.setAttribute('dir', w.lang === 'ar' ? 'rtl' : 'ltr');
    box.setAttribute('lang', w.lang);
    var title = el('h2', t.title, { fontSize: '18px', margin: '0 0 8px' });
    title.id = 'whin-consent-title';
    box.appendChild(title);
    box.appendChild(el('p', t.body, { margin: '0 0 12px' }));
    if (banner.policyUrl) {
      var link = el('a', t.policyLink, { color: c.primary, textDecoration: 'underline' });
      link.href = banner.policyUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      var line = el('p', '', { margin: '0 0 12px' });
      line.appendChild(link);
      box.appendChild(line);
    }
    var boxes = {};
    var list = el('div', '', { display: open ? 'block' : 'none', margin: '0 0 12px' });
    [['necessary', t.necessary, t.necessaryText], ['analytics', t.analytics, t.analyticsText], ['marketing', t.marketing, t.marketingText]].forEach(function (row) {
      var label = el('label', '', { display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '8px 0', cursor: 'pointer' });
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.style.width = '20px'; input.style.height = '20px'; input.style.marginTop = '2px';
      input.checked = row[0] === 'necessary' || !!(choice && (row[0] === 'analytics' ? choice.a : choice.m));
      input.disabled = row[0] === 'necessary';
      boxes[row[0]] = input;
      var text = el('span', '');
      text.appendChild(el('strong', row[1], { display: 'block' }));
      text.appendChild(el('span', row[2]));
      label.appendChild(input);
      label.appendChild(text);
      list.appendChild(label);
    });
    box.appendChild(list);
    var actions = el('div', '', { display: 'flex', flexWrap: 'wrap', gap: '8px' });
    var reject = button(t.rejectAll, true, function () { decide('r', false, false); });
    var accept = button(t.acceptAll, true, function () { decide('a', true, true); });
    var save = button(t.save, false, function () { decide('c', boxes.analytics.checked, boxes.marketing.checked); });
    var more = button(t.customise, false, function () { list.style.display = 'block'; more.style.display = 'none'; save.style.display = ''; });
    save.style.display = open ? '' : 'none';
    if (open) more.style.display = 'none';
    actions.appendChild(reject);
    actions.appendChild(accept);
    actions.appendChild(more);
    actions.appendChild(save);
    box.appendChild(actions);
    panel.appendChild(box);
    document.body.appendChild(panel);
    if (center || open) reject.focus();
  }

  var queued = window.whin && window.whin.q ? window.whin.q : [];
  window.whin = function (command, value, extra) {
    if (command === 'consent' && !banner) {
      window.whinConsent = value === true ? true : value && typeof value === 'object' ? { analytics: value.analytics === true, marketing: value.marketing === true } : false;
      pageView();
      startPopups();
    } else if (command === 'track') track(value, extra);
    else if (command === 'consent-settings') showBanner(true);
  };
  window.whin.track = function (name, props) { track(name, props); };
  window.whin.consentSettings = function () { showBanner(true); };
  queued.forEach(function (args) { window.whin.apply(null, args); });
  window.addEventListener('message', function (event) {
    if (event.origin === origin && event.data && typeof event.data.receipt === 'string' && (event.data.submitted || event.data.converted)) identifyForm(event.data.receipt);
  });
  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-whin-consent-settings]') : null;
    if (target) { event.preventDefault(); showBanner(true); }
  });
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
  var armed = false;
  function startPopups() {
    if (armed || (banner && !marketingOk())) return;
    if (document.readyState === 'loading') return;
    armed = true;
    config.popups.forEach(arm);
  }
  function start() {
    if (banner && !choice) showBanner(false);
    sendChoice();
    startPopups();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})`;

/** The runtime with each line's indentation and the blank lines taken out (smaller to send). */
const SQUEEZED = SITE_RUNTIME.split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .join('\n');

/** The brand's site script with its settings. */
export function siteScript(config: SiteConfig): string {
  return `${SQUEEZED}(${scriptJson(config)});\n`;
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
    if (event.data.submitted && popupId && window.parent !== window) window.parent.postMessage({ whinPopup: popupId, converted: true, receipt: typeof event.data.receipt === 'string' ? event.data.receipt : undefined }, '*');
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
