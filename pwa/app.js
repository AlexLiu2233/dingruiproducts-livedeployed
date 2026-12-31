/* Dingrui Scholars notes: web app layer. Hand-written; loaded by the block scripts/pwa_layer.py
   stamps. Spec: rag/style-guide.md "Web app layer".

   Jobs, each allowed to fail without hurting the page: register /sw.js; offer a waiting update
   (never swap content unasked); offer install (browser prompt, iPhone/iPad sheet, in-app browser
   hint; one card at a time; "Not now" lasts 30 days); "Save for offline" on course hubs; mark
   links that cannot open offline; point to saving; app mode (class dr-app, booking links open
   outside); "Send feedback" and "Privacy" links; counting events (with the app mode, and a capped
   one for an uncaught error); remember the chosen language; in app mode, the app home on the
   start page.

   Access rule (decision D3): a locked unit is saved only on a device that holds an unlock token.
   With purchasing switched on (pwa/entitlement.js), the licence decides instead, unit by unit.
   A unit is saved whole (guide, Practice Pair, runners, figures) or not at all. */
(function () {
  'use strict';
  if (window.__drPwa) return;
  window.__drPwa = true;

  var d = document, nav = navigator, ls = null;
  try { ls = window.localStorage; } catch (e) {}

  /* ---- app mode (decision D12), set as early as this script runs ------------------------------ */
  function media(mode) { return !!window.matchMedia && window.matchMedia('(display-mode: ' + mode + ')').matches; }
  var appMode = false, twa = false;
  try {
    var forced = (/[?&]nh-app=([01])(?=&|$)/.exec(location.search) || [])[1], ss = null;
    try { ss = window.sessionStorage; } catch (e) {}
    appMode = forced ? forced === '1' :
      standalone() || media('fullscreen') || media('minimal-ui') || d.referrer.indexOf('android-app://') === 0 ||
      /[?&]source=(pwa|twa)(?=&|$)/.test(location.search) || (!!ss && ss.getItem('dr_app') === '1');
    if (appMode) d.documentElement.classList.add('dr-app');
    if (ss && appMode) ss.setItem('dr_app', '1');
    if (ss && forced === '0') ss.removeItem('dr_app');
    // nh-app never turns this off: the Android app must stay recognised for the whole session (D5).
    twa = d.referrer.indexOf('android-app://') === 0 || /[?&]source=twa(?=&|$)/.test(location.search) ||
      (!!ss && ss.getItem('dr_twa') === '1');
    if (ss && twa) ss.setItem('dr_twa', '1');
  } catch (e) {}
  // Match site_config.py, privacy_config.py (test_feedback_config.py).
  var FEEDBACK_ENABLED = true;
  var FEEDBACK_URL_EN = 'https://www.dingruischolars.com/feedback';
  var FEEDBACK_URL_ZH = 'https://www.dingruischolars.com/zh/feedback';
  var PRIVACY_URL_EN = 'https://www.dingruischolars.com/privacy#study-notes';
  var PRIVACY_URL_ZH = 'https://www.dingruischolars.com/zh/privacy#study-notes';
  var DISMISS_KEY = 'dr_pwa_dismissed', UNLOCK_KEY = 'dingrui_unlock';
  var LANG_KEY = 'dr_lang';                   // 'zh' or 'en': the reader's last switch
  var PERSIST_KEY = 'dr_persist';             // '1' or '0': navigator.storage.persist()'s answer (entitlement.js too)
  var COURSE_PREFIX = 'dr-course-v1-', SHARED = 'dr-shared-v1', HEADER = 'dr-header-v1', META = '/__dr/meta';
  var DISMISS_MS = 30 * 864e5, UNDO_MS = 6000;
  // Hubs that hold more than one course: the save box reserves its rows before courses.json
  // arrives. tests/e2e/pwa.spec.js checks this table against pwa/courses.json.
  var HUB_COURSES = { '/University Calculus/index.html': 4 };
  var host = location.hostname;
  var secure = location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
  if (!secure) return;
  // In-app browsers often have no worker; their hint must still show.
  var canSW = !!nav.serviceWorker && !!window.caches;

  var css = d.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/pwa/app.css';
  var styled = new Promise(function (done) {
    css.onload = function () { layoutTray(); done(); };
    css.onerror = done;
  });
  (d.head || d.documentElement).appendChild(css);

  function get(k) { try { return ls && ls.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (ls) ls.setItem(k, v); } catch (e) {} }
  function bi(en, zh) { return '<span data-lang="en">' + en + '</span><span data-lang="zh">' + zh + '</span>'; }
  function el(tag, cls, html) { var n = d.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function mb(bytes) { return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB'; }
  function units(n) { return n === 1 ? '1 unit' : n + ' units'; }
  function zhNow() {
    return /^zh/i.test(d.documentElement.lang || '') || (!!d.body && d.body.classList.contains('lang-zh'));
  }
  /* An aria-label holds one language: the page's current one. */
  function aria(node, en, zh) {
    node.setAttribute('data-aria-en', en);
    node.setAttribute('data-aria-zh', zh);
    node.setAttribute('aria-label', zhNow() ? zh : en);
  }
  /* May a locked unit be saved and shown as open? course, unit: ids of pwa/courses.json. With
     purchasing on, the licence answers (grace counts); off, or without the module, a stored token. */
  function unlocked(course, unit) {
    var m = window.drEntitlement;
    if (m && m.enabled) return m.hasNow(course, unit);
    try { var t = JSON.parse(get(UNLOCK_KEY) || 'null'); return !!(t && t.token && (!t.expires_at || Date.parse(t.expires_at) > Date.now())); }
    catch (e) { return false; }
  }
  /* Loads pwa/entitlement.js (inert while purchasing is off) and waits for its verdict. Never
     rejects: without it the stored-token rule above stands. */
  function entitlement() {
    return new Promise(function (done) {
      function held() { var m = window.drEntitlement; if (m && m.ready) m.ready.then(done, done); else done(); }
      if (window.drEntitlement) return held();
      var s = el('script');
      s.src = '/pwa/entitlement.js';
      s.onload = s.onerror = held;
      (d.head || d.documentElement).appendChild(s);
    });
  }
  function standalone() { return media('standalone') || nav.standalone === true; }
  function ready(fn) { if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', fn); else fn(); }
  function tray() {
    var t = d.getElementById('drPwaTray');
    if (!t) { t = el('div', 'dr-pwa dr-pwa-tray'); t.id = 'drPwaTray'; d.body.appendChild(t); }
    return t;
  }

  /* ---- counting, through the page's Google tag if any; nothing about the student -------------- */
  var sent = {};                              // for events sent once per page load
  function runMode() { return twa ? 'twa' : appMode || standalone() ? 'pwa' : 'browser'; }
  // True when the event was handed to the tag.
  function track(name, params, once) {
    try {
      if (typeof window.gtag !== 'function' || (once && sent[name])) return false;
      sent[name] = true;
      var all = {};
      Object.keys(params || {}).forEach(function (k) { all[k] = params[k]; });
      all.app_mode = runMode();
      window.gtag('event', name, all);
      return true;
    } catch (e) { return false; }
  }

  /* ---- field signals: one uncaught error per page load, a few per session ---------------------- */
  var ERRORS_KEY = 'dr_errors', ERRORS_CAP = 5, ERROR_CHARS = 100;
  // Nothing the reader may have typed: no query or fragment of an address, no email address, and
  // nothing in quotation marks (an error message may quote its input).
  function scrub(text) {
    return String(text).replace(/[?#][^\s'"`)]*/g, '').replace(/[^\s'"`(]+@[^\s'"`)]+/g, '*')
      .replace(/"[^"]*"?|'[^']*'?|`[^`]*`?/g, '*').replace(/\s+/g, ' ').slice(0, ERROR_CHARS);
  }
  function fault(kind, message) {
    try {
      var ss = null, count = 0;
      try { ss = window.sessionStorage; count = Number(ss.getItem(ERRORS_KEY)) || 0; } catch (e) {}
      if (count >= ERRORS_CAP) return;
      var went = track('app_error', { kind: kind, message: scrub(message), page: location.pathname.slice(0, 120) }, true);
      if (went && ss) ss.setItem(ERRORS_KEY, String(count + 1));
    } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    // Another origin's script says only "Script error."; the ResizeObserver notice is not a fault.
    if (!e.message || /^Script error\.?$|^ResizeObserver loop/.test(e.message)) return;
    fault('error', e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;                           // anything but an Error could hold anything: not sent
    fault('rejection', r instanceof Error ? r.name + ': ' + r.message : 'not an Error');
  });

  /* ---- the tray: one card, room reserved for it, clear of a docked contents list -------------- */
  var room = null, roomH = -1;   // screen only: print keeps its own padding
  function layoutTray(e) {
    try {
      var t = d.getElementById('drPwaTray'), body = d.body;
      if (!t || !body) return;
      var update = d.getElementById('drPwaUpdate'), install = d.getElementById('drPwaInstall');
      if (install) install.hidden = !!update;   // the update notice goes first
      if (update && landing) update.hidden = heroShown();
      // Counted when it is seen, not when it is made: behind an update notice it is not an offer yet.
      if (install && !install.hidden) track('app_install_offered', { variant: install.getAttribute('data-kind'), surface: surface }, true);
      var card = update || install;

      t.style.left = '';
      var side = window.innerWidth >= 1000 && d.querySelector('.sidebar, #sidebar');
      if (side) {
        var r = side.getBoundingClientRect();
        if (r.width > 0 && r.left <= 1 && r.right > 0 && r.right < window.innerWidth / 2 &&
            window.getComputedStyle(side).visibility !== 'hidden') t.style.left = (r.right + 12) + 'px';
      }

      var h = card ? card.offsetHeight : 0;
      if (h === roomH && !e) return;
      roomH = h;
      if (!room) room = d.head.appendChild(el('style'));
      room.textContent = '';
      if (h) {
        var own = parseFloat(window.getComputedStyle(body).paddingBottom) || 0;
        room.textContent = '@media screen{html:root body{padding-bottom:' + (own + h + 24) + 'px!important}}';
      }
    } catch (e) {}
  }
  var sizes = window.ResizeObserver ? new ResizeObserver(function () { requestAnimationFrame(layoutTray); }) : null;
  function addCard(card) {
    tray().appendChild(card);
    if (sizes) sizes.observe(card);
    layoutTray();
  }
  function dropCard(card) {
    if (!card) return;
    if (sizes) sizes.unobserve(card);
    card.remove();
    layoutTray();
  }
  window.addEventListener('resize', layoutTray);
  /* On the landing page the update notice waits until the hero is out of view. */
  var landing = /^\/(index\.html)?$/.test(location.pathname);
  function heroShown() {
    var hero = d.querySelector('.hero');
    return (window.pageYOffset || 0) < window.innerHeight && (!hero || hero.getBoundingClientRect().bottom > 0);
  }
  if (landing) window.addEventListener('scroll', function () {
    var u = d.getElementById('drPwaUpdate');
    if (u && u.hidden !== heroShown()) layoutTray();
  }, { passive: true });
  // A button may open or close the contents list; measure again once it has moved.
  d.addEventListener('click', function () { if (d.getElementById('drPwaTray')) setTimeout(layoutTray, 400); }, true);

  /* ---- language switches ---------------------------------------------------------------------- */
  // A change of language is stored only after a tap or key press: a page's own load code (and
  // the restore below) is not the reader's choice.
  var reader = false;
  d.addEventListener('click', function (e) { if (e.isTrusted) reader = true; }, true);
  ready(function () {
    if (!window.MutationObserver) return;
    var was = zhNow();
    var watch = new MutationObserver(function () {
      var now = zhNow();
      if (now === was) return;
      was = now;
      if (reader) set(LANG_KEY, now ? 'zh' : 'en');
      each(d.querySelectorAll('[data-aria-zh]'), function (n) { n.setAttribute('aria-label', n.getAttribute(now ? 'data-aria-zh' : 'data-aria-en')); });
      pointerHref();
      each(d.querySelectorAll('.dr-apphome__row'), homeHref);
      each(d.querySelectorAll('.dr-pwa-foot a'), footHref);
      markLinks();
      layoutTray();
    });
    watch.observe(d.documentElement, { attributes: true, attributeFilter: ['lang'] });
    watch.observe(d.body, { attributes: true, attributeFilter: ['class'] });
  });

  /* A visit with no ?lang= opens in the stored language, by the shared header's own in-place switch
     (the header need not be there). This script is deferred, so this waits for DOMContentLoaded:
     some pages get window.toggleLang only then. */
  function restoreLang() {
    // The address as asked for: a runner page writes ?lang=en into location while it loads.
    var entry = window.performance && performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (/[?&]lang=/.test(entry ? entry.name : location.search) || get(LANG_KEY) !== 'zh' || zhNow() ||
        !d.querySelector('[data-lang="zh"]')) return;
    try {
      var own = d.getElementById('langToggle');
      if (typeof window.toggleLang === 'function') window.toggleLang();
      else if (own) own.click();
      d.body.classList.add('lang-zh');
      if (typeof window.applyDocLang === 'function') window.applyDocLang();
      var url = new URL(location.href);
      url.searchParams.set('lang', 'zh');       // links to other pages carry it
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) {}
  }
  if (d.readyState === 'complete') restoreLang();
  else d.addEventListener('DOMContentLoaded', restoreLang);

  /* ---- worker and update control -------------------------------------------------------------- */
  var refreshing = false;
  function offerUpdate(reg) {
    if (!reg.waiting || !nav.serviceWorker.controller || d.getElementById('drPwaUpdate')) return;
    var card = el('div', 'dr-pwa-card', '<span>' + bi('A new version is ready.', '有新版本可用。') + '</span>');
    card.id = 'drPwaUpdate';
    card.setAttribute('role', 'status');
    var go = el('button', 'dr-pwa-btn', bi('Update', '更新'));
    go.type = 'button';
    go.addEventListener('click', function () {
      refreshing = true;
      go.disabled = true;
      if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    });
    card.appendChild(go);
    addCard(card);
  }
  if (canSW) nav.serviceWorker.addEventListener('controllerchange', function () {
    if (refreshing) location.reload();          // only after the student pressed Update
  });
  if (canSW) nav.serviceWorker.register('/sw.js', { scope: '/' }).then(function (reg) {
    window.__drPwaReg = reg;
    ready(function () { offerUpdate(reg); });
    reg.addEventListener('updatefound', function () {
      var w = reg.installing;
      if (w) w.addEventListener('statechange', function () { if (w.state === 'installed') ready(function () { offerUpdate(reg); }); });
    });
  }).catch(function () {});

  /* ---- install -------------------------------------------------------------------------------- */
  var ua = nav.userAgent || '';
  var inApp = /MicroMessenger|WeChat|QQ\/|Weibo|FBAN|FBAV|Instagram|Line\/|DingTalk|AlipayClient|XiaoHongShu|discover\//i.test(ua);
  var ios = /iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  var iosSafari = ios && !inApp && !/CriOS|FxiOS|EdgiOS/.test(ua);
  var deferred = null;                          // the saved beforeinstallprompt event

  /* Installed for good, or "Not now" within 30 days. An old '1' becomes a time on first read. */
  function dismissed() {
    var v = get(DISMISS_KEY);
    if (!v) return false;
    if (v === 'installed') return true;
    if (v === '1') { set(DISMISS_KEY, String(Date.now())); return true; }
    return Date.now() - Number(v) < DISMISS_MS;
  }
  function notNow() { set(DISMISS_KEY, String(Date.now())); }
  function changed() {
    try {
      var e = d.createEvent('Event');
      e.initEvent('dr:pwa-state', false, false);
      d.dispatchEvent(e);
    } catch (err) {}
  }
  function promptInstall() {
    var e = deferred;
    if (!e) return Promise.resolve('unavailable');
    deferred = null;                            // a saved event can be used once
    dropCard(d.getElementById('drPwaInstall'));
    changed();
    var asked;
    try { asked = e.prompt(); } catch (err) { return Promise.resolve('unavailable'); }
    return Promise.resolve(asked).then(function () { return e.userChoice; }).then(function (choice) {
      var yes = !!choice && choice.outcome === 'accepted';
      if (yes) { set(DISMISS_KEY, 'installed'); track('app_installed', { surface: surface }, true); } else notNow();
      changed();
      return yes ? 'accepted' : 'dismissed';
    }).catch(function () { return 'unavailable'; });
  }
  window.drPwa = {
    canInstall: function () { return !!deferred; },
    promptInstall: promptInstall,
    platform: function () { return appMode || standalone() ? 'installed' : inApp ? 'inapp' : ios ? 'ios' : deferred ? 'prompt' : 'none'; }
  };

  /* The landing page never shows the card by itself: it covered the hero's controls on a phone's
     first screen, and the hero links to "Get the app", which is itself the offer. */
  var getApp = location.pathname === '/download.html';
  var surface = getApp ? 'page' : 'tray';
  function installCard(id, bodyHtml, action) {
    if (landing || getApp || dismissed() || appMode || standalone() || d.getElementById('drPwaInstall')) return;
    var card = el('div', 'dr-pwa-card dr-pwa-card--install dr-pwa-card--' + id, bodyHtml);
    card.id = 'drPwaInstall';
    card.setAttribute('data-kind', id);
    var row = el('div', 'dr-pwa-row');
    if (action) row.appendChild(action);
    var no = el('button', 'dr-pwa-btn dr-pwa-btn--quiet', bi('Not now', '暂不'));
    no.type = 'button';
    no.addEventListener('click', function () { notNow(); dropCard(card); });
    row.appendChild(no);
    card.appendChild(row);
    addCard(card);
  }
  var SENTENCE = '<span>' + bi('Install the study notes as an app and save a course for offline use.',
                               '将学习笔记安装为应用，并可保存课程以便离线使用。') + '</span>';
  var SHARE_ICON = '<svg class="dr-pwa-ico" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  var PLUS_ICON = '<svg class="dr-pwa-ico" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    changed();
    var go = el('button', 'dr-pwa-btn', bi('Install', '安装'));
    go.type = 'button';
    go.addEventListener('click', function () { promptInstall(); });
    ready(function () { installCard('prompt', SENTENCE, go); });
  });
  window.addEventListener('appinstalled', function () {
    track('app_installed', { surface: surface }, true);
    set(DISMISS_KEY, 'installed');
    deferred = null;
    dropCard(d.getElementById('drPwaInstall'));
    changed();
  });
  ready(function () {
    if (inApp) {
      installCard('inapp', '<span>' + bi('To install the app, open this page in your browser: tap the menu (···) and choose “Open in browser”.',
                                         '如需安装为应用，请在浏览器中打开本页：点击右上角菜单（···），选择“在浏览器打开”。') + '</span>', null);
    } else if (iosSafari && canSW) {
      installCard('ios', '<strong>' + bi('Add to Home Screen', '添加到主屏幕') + '</strong>' + SENTENCE + '<ol class="dr-pwa-steps"><li>' + SHARE_ICON +
        bi('Tap Share in Safari’s toolbar.', '点击 Safari 工具栏中的“分享”。') + '</li><li>' + PLUS_ICON +
        bi('Choose “Add to Home Screen”.', '选择“添加到主屏幕”。') + '</li></ol>', null);
    }
  });

  /* ---- save for offline, on a course hub ------------------------------------------------------ */
  function decoded(p) { try { return decodeURIComponent(p); } catch (e) { return p; } }
  function herePath() { var p = decoded(location.pathname); return p.charAt(p.length - 1) === '/' ? p + 'index.html' : p; }
  function key(u) { return new URL(u, location.origin).href; }

  function metaOf(cache) {
    return cache.match(META).then(function (r) { return r ? r.json() : null; }).catch(function () { return null; });
  }
  function readMeta(id) {
    return caches.has(COURSE_PREFIX + id).then(function (has) {
      return has ? caches.open(COURSE_PREFIX + id).then(metaOf) : null;
    });
  }
  /* The record of every saved course on this device. */
  function savedRecords() {
    return caches.keys().then(function (names) {
      return Promise.all(names.filter(function (n) { return n.indexOf(COURSE_PREFIX) === 0; }).map(function (n) {
        return caches.open(n).then(metaOf);
      }));
    }).then(function (all) { return all.filter(function (m) { return m && m.pages; }); });
  }
  /* Download every file completely (headers and body) before anything is stored. */
  function fetchAll(urls) {
    return Promise.all(urls.map(function (u) {
      // cache: 'reload' is also the mark the worker reads to leave this request alone: the bytes
      // come from the network or the download fails.
      return fetch(u, { cache: 'reload', credentials: 'same-origin' }).then(function (r) {
        if (!r.ok || r.redirected) throw new Error(r.status + ' ' + u);
        var type = r.headers.get('Content-Type') || '';
        return r.blob().then(function (body) { return [key(u), body, type]; });
      });
    }));
  }
  function putAll(cache, files) {
    return Promise.all(files.map(function (f) {
      return cache.put(f[0], new Response(f[1], { status: 200, headers: f[2] ? { 'Content-Type': f[2] } : {} }));
    }));
  }
  function pathOf(u) { return new URL(u, location.origin).pathname; }
  function writeMeta(cache, meta) {
    return cache.put(META, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
  }
  function add(list) { return list.reduce(function (n, x) { return n + x; }, 0); }
  /* Bytes of the files a cache holds (the record itself is not counted). */
  function sizeOf(cache) {
    return cache.keys().then(function (reqs) {
      return Promise.all(reqs.filter(function (q) { return pathOf(q.url) !== META; }).map(function (q) {
        return cache.match(q).then(function (r) { return r ? r.blob().then(function (b) { return b.size; }) : 0; });
      }));
    }).then(add);
  }

  /* Free units always; locked units, and a free unit's locked runner (`locked_urls`), only where
     unlocked() opens that unit. */
  function unitUrls(u, open) { return u.urls.concat(open ? (u.locked_urls || []) : []); }
  function plan(course, data) {
    var opens = {};
    var list = course.units.filter(function (u) {
      var open = opens[u.key] = unlocked(course.id, u.key);
      return u.tier === 'free' || open;
    });
    // What a save stores: the units, the shared files, and the hub page, this script and the graph
    // library (`extra_bytes`).
    var bytes = add(list.map(function (u) {
      var open = opens[u.key];
      return u.bytes + (open && u.locked_bytes || 0);
    })) + data.shared.bytes + (course.extra_bytes || 0);
    return { opens: opens, units: list, locked: course.units.length - list.length, bytes: bytes };
  }

  /* The worker serves from the record (`pages`). A unit enters it after all its files are stored
     and leaves it before any is replaced: a save that stops half way (no connection, no space, tab
     closed) never leaves half a unit, or half a Practice Pair, readable. */
  function storeCourse(course, data, onStep) {
    var p = plan(course, data), done = 0, total = p.units.length + 1, full = null, asked = askPersist();
    var hubFiles = [course.hub].concat(course.hub_images || []);
    var solo = data.courses.filter(function (c) { return c.hub === course.hub; }).length === 1;
    return caches.open(SHARED).then(function (shared) {
      // This script goes too: a saved page needs it offline to mark what cannot open. So does the
      // licence check, so that a saved locked page can ask it with no connection.
      var urls = data.shared.urls.concat('/pwa/app.js', '/pwa/entitlement.js', course.jsxgraph ? (data.jsxgraph || []) : []);
      return fetchAll(urls).then(function (files) { return putAll(shared, files); });
    }).then(function () {
      onStep(++done, total);
      return caches.open(COURSE_PREFIX + course.id);
    }).then(function (cache) {
      return metaOf(cache).then(function (old) {
        var meta = { id: course.id, build: data.build, saved_at: new Date().toISOString(), pending: true,
                     units: (old && old.units) || [], unit_pages: (old && old.unit_pages) || {}, failed: [], pages: [],
                     bytes: p.bytes, name_en: course.name_en, name_zh: course.name_zh, hub: course.hub, solo: solo };
        function record() {
          meta.pages = [pathOf(course.hub)];
          meta.units.forEach(function (k) { meta.pages = meta.pages.concat(meta.unit_pages[k] || []); });
          return writeMeta(cache, meta);
        }
        function drop(k) {
          meta.units = meta.units.filter(function (x) { return x !== k; });
          delete meta.unit_pages[k];
        }
        var chain = fetchAll(hubFiles).then(function (files) { return putAll(cache, files); }).then(record);
        p.units.forEach(function (u) {
          var urls = unitUrls(u, p.opens[u.key]);
          chain = chain.then(function () {
            var replacing = false;
            return fetchAll(urls).then(function (files) {
              replacing = true;
              drop(u.key);
              return record().then(function () { return putAll(cache, files); });
            }).then(function () {
              meta.units.push(u.key);
              meta.unit_pages[u.key] = urls.map(pathOf);
              return record();
            }).then(null, function (err) {
              if (noSpace(err)) full = err;
              meta.failed.push(u.key);
              // Failed before anything was replaced: the earlier saved copy of the unit stays.
              if (!replacing) return null;
              drop(u.key);
              return record().then(function () {
                // A file that another saved unit also lists (two units can link one runner) stays.
                var kept = {};
                meta.units.forEach(function (k) { (meta.unit_pages[k] || []).forEach(function (pth) { kept[pth] = true; }); });
                return Promise.all(urls.filter(function (x) { return !kept[pathOf(x)]; }).map(function (x) { return cache.delete(key(x)); }));
              }).catch(function () {});
            }).then(function () { onStep(++done, total); });
          });
        });
        return chain.then(function () {
          // Units that are no longer offered to this device (a course changed) leave the record too.
          var offered = p.units.map(function (u) { return u.key; });
          meta.units.slice().forEach(function (k) { if (offered.indexOf(k) < 0) drop(k); });
          // No unit stored: the course is not saved (saveCourse clears what is left of it).
          if (p.units.length && !meta.units.length) throw full || new Error('no unit saved');
          meta.pending = false;
          return record().then(function () {
            // The size shown from now on is the size stored: this course plus the shared files.
            return Promise.all([sizeOf(cache), caches.open(SHARED).then(sizeOf)]).then(function (n) {
              meta.bytes = add(n);
              return writeMeta(cache, meta);
            }).catch(function () {});
          }).then(function () { return asked; }).then(function () {
            meta.full = !!full;               // for the message only: set after the record is written
            return meta;
          });
        });
      });
    });
  }
  /* The shared header's two files. On a first visit they arrive before the worker does, so it never
     saw them: a save puts them where the worker looks. A save does not wait for them or fail on them. */
  function keepHeader() {
    var files = d.querySelectorAll('link[href*="/notes-header/notes-header."], script[src*="/notes-header/notes-header."]');
    if (files.length) caches.open(HEADER).then(function (cache) {
      each(files, function (n) {
        var u = n.href || n.src;
        fetch(u, { mode: 'no-cors' }).then(function (r) { return cache.put(u, r); }).catch(function () {});
      });
    }).catch(function () {});
  }
  /* Keeps the browser's answer: whether it may clear what is saved when space runs low. Never
     rejects, and a save waits no more than a second for it (a browser may ask the reader). */
  function askPersist() {
    var answer;
    try {
      answer = nav.storage.persist().then(function (kept) { set(PERSIST_KEY, kept ? '1' : '0'); }, function () {});
    } catch (e) { return Promise.resolve(); }
    return Promise.race([answer, new Promise(function (done) { setTimeout(done, 1000); })]);
  }
  function noSpace(err) { return !!err && err.name === 'QuotaExceededError'; }
  /* Free bytes by the browser's estimate; null where it cannot say. */
  function freeBytes() {
    try {
      return nav.storage.estimate().then(function (e) {
        var free = e.quota - e.usage;
        return isFinite(free) ? Math.max(0, free) : null;
      }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  /* What a save still has to find room for (an update has most of it already), plus 5 per cent. */
  function needed(course, data) {
    var bytes = plan(course, data).bytes;
    return readMeta(course.id).then(function (m) {
      var held = m && m.units && m.units.length ? m.bytes || 0 : 0;
      return Math.max(0, bytes - held) + bytes * 0.05;
    });
  }
  /* The message for a save that found no room. A free figure is given only when it explains why. */
  function spaceNote(course, data) {
    return Promise.all([needed(course, data), freeBytes()]).then(function (n) {
      var need = mb(n[0]), free = n[1] != null && n[1] < n[0] ? mb(n[1]) : '';
      return bi('Not enough free space on this device: this course needs about ' + need +
                  (free ? ', and about ' + free + ' is free.' : '.'),
                '本设备空间不足：本课程约需 ' + need + (free ? '，目前可用约 ' + free + '。' : '。'));
    });
  }
  /* A first save that stops leaves nothing behind; a failed update keeps the units still in the record. */
  var saving = 0;
  function saveCourse(course, data, onStep) {
    // Too little room: do not start, and store nothing.
    return Promise.all([needed(course, data), freeBytes()]).then(function (n) {
      if (n[1] != null && n[1] < n[0]) {
        var err = new Error('no space');
        err.name = 'QuotaExceededError';
        throw err;
      }
      return startSave(course, data, onStep);
    });
  }
  function startSave(course, data, onStep) {
    saving++;
    keepHeader();
    return storeCourse(course, data, onStep).then(function (meta) { saving--; return meta; }, function (err) {
      saving--;
      return readMeta(course.id).then(function (m) {
        return m && m.units && m.units.length ? null : removeCourse(course.id);
      }).catch(function () {}).then(function () { throw err; });
    });
  }
  /* The shared files go with the last course. An empty course cache (left by a stopped save of an
     earlier version) does not count as a course and goes too, unless a save is running. */
  function removeCourse(id) {
    return caches.delete(COURSE_PREFIX + id).then(function () { return caches.keys(); }).then(function (names) {
      return Promise.all(names.filter(function (n) { return n.indexOf(COURSE_PREFIX) === 0; }).map(function (n) {
        return caches.open(n).then(function (c) { return c.keys(); }).then(function (held) {
          return held.length || saving ? 1 : caches.delete(n).then(function () { return 0; });
        });
      }));
    }).then(function (left) { return saving || add(left) ? null : caches.delete(SHARED); });
  }

  /* One course. `line`, on a hub with several: name, status, one button; "More" for the rest. */
  function courseRow(course, data, line) {
    var row = el('div', 'dr-pwa-save' + (line ? ' dr-pwa-save--line' : ''));
    row.setAttribute('data-course', course.id);
    var text = el('div', 'dr-pwa-save__text'), actions = el('div', 'dr-pwa-row');
    var bar = el('progress', 'dr-pwa-save__bar');
    bar.max = 1; bar.value = 0; bar.hidden = true;
    aria(bar, 'Saving', '正在保存');
    row.appendChild(text); row.appendChild(bar); row.appendChild(actions);
    var name = '<strong>' + bi(course.name_en, course.name_zh) + '</strong> ', extra = null;
    if (line) {
      row.insertBefore(el('strong', 'dr-pwa-save__name', bi(course.name_en, course.name_zh)), text);
      name = '';
    }
    function fold() { if (extra) extra.remove(); extra = null; }
    // `detail` unfolds under the status; `removable` puts Remove there too (a folded row in trouble).
    function more(status, detail, removable) {
      var t = el('button', 'dr-pwa-more', status + ' <u>' + bi('More', '更多') + '</u>');
      t.type = 'button';
      t.setAttribute('data-act', 'more');
      t.setAttribute('aria-expanded', 'false');
      t.addEventListener('click', function () {
        var open = !extra;
        fold();
        t.setAttribute('aria-expanded', String(open));
        if (!open) return;
        extra = row.appendChild(el('div', 'dr-pwa-save__extra', '<span>' + detail + '</span>'));
        if (removable) extra.appendChild(button(bi('Remove', '移除'), 'remove', true));
      });
      text.innerHTML = '';
      text.appendChild(t);
    }

    function paint(meta, note) {
      var p = plan(course, data);
      var lockedNote = !p.locked || line ? '' : ' ' + bi(
        p.locked === 1 ? '1 locked unit is saved after you unlock it.' : p.locked + ' locked units are saved after you unlock them.',
        '另有 ' + p.locked + ' 个未解锁单元，解锁后可保存。');
      actions.innerHTML = '';
      fold();
      if (meta && meta.units.length) {          // a record with no unit (a first save cut short) is not a saved course
        var stale = meta.pending || meta.build !== data.build || meta.units.length < p.units.length;
        var failed = (meta.failed && meta.failed.length) || 0;
        var saved = bi('Saved for offline: ' + units(meta.units.length) + ', about ' + mb(meta.bytes) + '.',
                       '已离线保存：' + meta.units.length + ' 个单元，约 ' + mb(meta.bytes) + '。');
        var changed = stale ? bi('This course has changed.', '课程内容有更新。') : '';
        var trouble = stale || failed || (line && note);
        if (trouble) actions.appendChild(button(bi('Update saved copy', '更新已保存内容'), 'save'));
        // Said only on request, so the box keeps its reserved height.
        var mayClear = get(PERSIST_KEY) !== '0' ? '' :
          bi('This browser may clear saved courses when the device runs low on space.', '设备空间不足时，此浏览器可能会清除已保存的课程。');
        if (line && trouble) {
          more(note || (failed ? bi(units(failed) + ' could not be saved.', failed + ' 个单元保存失败。') : changed),
               saved + (mayClear ? ' ' + mayClear : ''), true);
          return;
        }
        text.innerHTML = name + saved +
          (failed ? ' ' + bi(units(failed) + ' could not be saved; try again.', failed + ' 个单元保存失败，请重试。') : '') +
          (changed ? ' ' + changed : '') + lockedNote + (note ? ' ' + note : '');
        if (mayClear) more(text.innerHTML, mayClear);
        actions.appendChild(button(bi('Remove', '移除'), 'remove', true));
      } else {
        var n = p.units.length;
        text.innerHTML = name + (line
          ? note || bi(units(n) + ', about ' + mb(p.bytes), n + ' 个单元，约 ' + mb(p.bytes))
          : bi('Save ' + units(n) + ' to this device, about ' + mb(p.bytes) + ', to study with no connection.',
               '将 ' + n + ' 个单元保存到本设备（约 ' + mb(p.bytes) + '），无网络时也能学习。') + (note ? ' ' + note : lockedNote));   // one or the other: the box keeps its height
        actions.appendChild(button(bi('Save for offline', '离线保存'), 'save'));
      }
    }
    /* "Remove" waits: nothing is deleted until the Undo time is over, so leaving the page keeps
       the course. */
    function removeLater() {
      var timer = 0;
      function restore() {
        clearTimeout(timer);
        window.removeEventListener('pagehide', restore);
        readMeta(course.id).then(function (m) { paint(m); });
      }
      fold();
      text.innerHTML = name + bi('Removed.', '已移除。');
      text.setAttribute('role', 'status');
      actions.innerHTML = '';
      var undo = el('button', 'dr-pwa-btn', bi('Undo', '撤销'));
      undo.type = 'button';
      undo.setAttribute('data-act', 'undo');
      undo.addEventListener('click', restore);
      actions.appendChild(undo);
      undo.focus({ preventScroll: true });
      window.addEventListener('pagehide', restore);
      timer = setTimeout(function () {
        window.removeEventListener('pagehide', restore);
        undo.disabled = true;
        removeCourse(course.id).then(function () { paint(null); markLinks(); }, restore);
      }, UNDO_MS);
    }
    function button(html, act, quiet) {
      var b = el('button', 'dr-pwa-btn' + (quiet ? ' dr-pwa-btn--quiet' : ''), html);
      b.type = 'button';
      b.setAttribute('data-act', act);
      b.addEventListener('click', function () {
        if (act === 'remove') { removeLater(); return; }
        each(row.querySelectorAll('button'), function (x) { x.disabled = true; });
        bar.hidden = false; bar.value = 0;
        row.setAttribute('aria-busy', 'true');
        function show(meta, note) {
          bar.hidden = true; row.removeAttribute('aria-busy'); paint(meta, note);
        }
        saveCourse(course, data, function (n, total) { bar.value = n / total; }).then(function (meta) {
          if (meta.units.length) track('course_saved', { course: course.id, units: meta.units.length });
          return (meta.full ? spaceNote(course, data) : Promise.resolve('')).then(function (note) {
            show(meta, note); markLinks();
          });
        }, function (err) {
          var note = noSpace(err) ? spaceNote(course, data) : Promise.resolve(line
            ? bi('Saving stopped. Try again.', '保存中断，请重试。')
            : bi('Saving stopped: check your connection and try again.', '保存中断：请检查网络后重试。'));
          return note.then(function (words) {
            return readMeta(course.id).then(function (m) { show(m, words); });
          });
        });
      });
      return b;
    }
    row.painted = readMeta(course.id).then(function (meta) { paint(meta); });
    return row;
  }

  ready(function () {
    var here = herePath();
    if (!canSW || !/^\/[^/]+\/index\.html$/.test(here) || d.getElementById('drPwaSave')) return;
    // Placed at once with its height reserved (numbers match app.css), filled when the course
    // data arrives: nothing below it jumps.
    var count = HUB_COURSES[here] || 1, narrow = window.innerWidth <= 600;
    var height = count === 1 ? (narrow ? 172 : 128)
      : count * (narrow ? 70 : 58) + (count - 1) * 8 + (unlocked() ? 0 : 30);
    height += count > 1 ? 38 : 54;
    var box = el('section', 'dr-pwa dr-pwa-savebox' + (count > 1 ? ' dr-pwa-savebox--lines' : ''));
    box.id = 'drPwaSave';
    box.style.minHeight = height + 'px';        // inline: the stylesheet may not have arrived yet
    aria(box, 'Save for offline', '离线保存');
    var hero = d.querySelector('.hero');
    if (hero && hero.parentNode) hero.parentNode.insertBefore(box, hero.nextSibling);
    else (d.querySelector('main') || d.body).appendChild(box);
    var checked = entitlement();                // the rows ask unlocked(): the licence is read first
    fetch('/pwa/courses.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (got) {
      return checked.then(function () { return got; });
    }).then(function (data) {
      var mine = data ? data.courses.filter(function (c) { return decoded(c.hub) === here; }) : [];
      if (!mine.length) { box.remove(); feedbackLine(); return; }
      feedbackBuild = data.build;
      var rows = mine.map(function (c) { return box.appendChild(courseRow(c, data, mine.length > 1)); });
      if (mine.length > 1 && mine.some(function (c) { return plan(c, data).locked; })) {
        box.appendChild(el('p', 'dr-pwa-note', bi('Locked units are saved after you unlock them.', '未解锁单元解锁后可保存。')));
      }
      feedbackLine(box);
      // Arriving from "Save this course for offline use".
      if (location.hash === '#drPwaSave') Promise.all(rows.map(function (r) { return r.painted; })).then(function () {
        box.scrollIntoView();
        var first = box.querySelector('button');
        if (first) first.focus({ preventScroll: true });
      }).catch(function () {});
    }).catch(function () { box.remove(); feedbackLine(); });
  });

  /* ---- in app mode, booking is the one way out, and it opens outside the app ------------------ */
  var BOOKING = 'a[href^="https://www.dingruischolars.com/book"], a[href^="https://www.dingruischolars.com/zh/book"], ' +
    'a[href^="https://dingruischolars.com/book"], a[href^="https://dingruischolars.com/zh/book"]';
  if (appMode) ready(function () {
    each(d.querySelectorAll(BOOKING), function (a) {
      if (!a.closest('.nh, #dr-wall')) { a.target = '_blank'; a.rel = 'noopener'; }
    });
  });

  /* ---- with no connection, say which links cannot open ---------------------------------------- */
  var marking = 0;
  var NO_NOTE = '.dr-pwa-foot, .dr-tb, nav, aside, [class*="sidebar"], [class*="toc"]';
  function unmark() {
    each(d.querySelectorAll('a.dr-offline-link'), function (a) {
      a.classList.remove('dr-offline-link');
      var note = a.querySelector('.dr-offline-note');
      if (note) note.remove();
      if (a.hasAttribute('data-dr-title')) {
        a.title = a.getAttribute('data-dr-title');
        if (!a.title) a.removeAttribute('title');
        a.removeAttribute('data-dr-title');
        a.removeAttribute('aria-disabled');
      }
    });
  }
  function cannotOpen(a, saved) {
    var u;
    try { u = new URL(a.getAttribute('href'), location.href); } catch (e) { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.origin !== location.origin) return true;
    if (u.pathname === location.pathname) return false;
    return /(\.html|\/)$/i.test(u.pathname) && !saved[u.pathname];
  }
  function markLinks() {
    var turn = ++marking;
    if (!canSW || !d.body) return;
    if (nav.onLine !== false) { unmark(); return; }
    savedRecords().then(function (records) {
      if (turn !== marking) return;
      unmark();
      var saved = {}, words = zhNow() ? '需要联网' : 'Needs a connection';
      records.forEach(function (m) { m.pages.forEach(function (p) { saved[p] = true; }); });
      var boxes = [];
      each(d.querySelectorAll('a[href]'), function (a) {
        if (!cannotOpen(a, saved)) return;
        a.classList.add('dr-offline-link');
        if (a.closest('.nh')) return;            // the shared header: the class only
        a.setAttribute('data-dr-title', a.getAttribute('title') || '');
        a.title = words;
        a.setAttribute('aria-disabled', 'true');
        // The feedback line keeps its height: title and fade only. So do the compact controls, where
        // the words would not fit: a topic chip, a row of a contents or course list.
        if (!a.textContent.trim() || a.closest(NO_NOTE)) return;
        // A link in a sentence takes the words as text. A link drawn as a box takes them only if they
        // fit: its height is read now and compared once every note is in (reads, writes, reads, writes).
        var kind = window.getComputedStyle(a).display;
        if (kind !== 'inline') boxes.push([a, a.getBoundingClientRect().height, /^inline/.test(kind)]);
      });
      each(d.querySelectorAll('a.dr-offline-link[aria-disabled]'), function (a) {
        if (a.textContent.trim() && !a.closest(NO_NOTE)) a.appendChild(el('span', 'dr-offline-note', ' (' + words + ')'));
      });
      var wide = d.documentElement.clientWidth, drop = [];
      boxes.forEach(function (b) {
        var note = b[0].querySelector('.dr-offline-note');
        if (!note) return;
        var r = note.getClientRects();
        // A button or pill may not grow; a card or a row may gain a line, but the note stays whole and on screen.
        if (r.length !== 1 || r[0].right > wide + 1 || (b[2] && b[0].getBoundingClientRect().height > b[1] + 2)) drop.push(note);
      });
      drop.forEach(function (note) { note.remove(); });
    }).catch(function () {});
  }
  window.addEventListener('offline', markLinks);
  window.addEventListener('online', markLinks);
  ready(markLinks);

  /* ---- app home: in app mode the start page opens with "Continue" and the saved courses ------ */
  var RESUME_KEY = 'dr_resume:';              // + pathname, {s: section id}: written by the guides
  var LAST_KEY = 'dr_last';                   // {p: pathname, en, zh}: the guide last read
  function isGuide(p) { return /^\/[^/]+\/Study Guides\/[^/]+\.html$/.test(decoded(p)); }
  function parsed(k) { try { return JSON.parse(get(k) || 'null'); } catch (e) { return null; } }
  function sectionOf(p) { var st = parsed(RESUME_KEY + p); return st && typeof st.s === 'string' ? st.s : ''; }

  // The guides keep no time with a reading position, so the newest one is named here.
  if (isGuide(location.pathname)) (function () {
    var timer = 0;
    function title(lang) {
      var h = d.querySelector('h1[data-lang="' + lang + '"], h1 [data-lang="' + lang + '"]') || d.querySelector('h1');
      return h ? h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    }
    function note() {
      clearTimeout(timer);
      if (sectionOf(location.pathname)) set(LAST_KEY, JSON.stringify({ p: location.pathname, en: title('en'), zh: title('zh') }));
    }
    window.addEventListener('scroll', function () { clearTimeout(timer); timer = setTimeout(note, 800); }, { passive: true });
    window.addEventListener('pagehide', note);
    d.addEventListener('visibilitychange', function () { if (d.visibilityState === 'hidden') note(); });
  })();

  /* The place to go back to: the guide named last, else the only guide with a reading position.
     Several positions and no name: nothing says which is the newest, so none is offered. */
  function lastRead() {
    var last = parsed(LAST_KEY);
    if (!last || typeof last.p !== 'string' || !isGuide(last.p) || !sectionOf(last.p)) {
      var held = [];
      try {
        for (var i = 0; i < ls.length; i++) {
          var k = ls.key(i), p = k.indexOf(RESUME_KEY) === 0 ? k.slice(RESUME_KEY.length) : '';
          if (p && isGuide(p) && sectionOf(p)) held.push(p);
        }
      } catch (e) {}
      if (held.length !== 1) return null;
      var name = decoded(held[0]).split('/').pop().replace(/\.html$/, '').replace(/_/g, ' ');
      last = { p: held[0], en: name, zh: name };
    }
    return { path: last.p, hash: '#' + encodeURIComponent(sectionOf(last.p)), en: String(last.en || ''), zh: String(last.zh || last.en || '') };
  }
  function words(tag, cls, en, zh) {          // text from storage and records: never read as HTML
    var n = el(tag, cls, bi('', ''));
    n.firstChild.textContent = en;
    n.lastChild.textContent = zh;
    return n;
  }
  // The language, and the start address's source tag, go along.
  function homeHref(a) {
    var source = (/[?&](source=(?:pwa|twa))(?=&|$)/.exec(location.search) || [])[1];
    var query = [zhNow() ? 'lang=zh' : '', source || ''].filter(Boolean).join('&');
    a.href = a.getAttribute('data-to') + (query ? '?' + query : '') + (a.getAttribute('data-at') || '');
  }
  function homeRow(path, hash, en, zh, subEn, subZh) {
    var a = el('a', 'dr-apphome__row');
    a.setAttribute('data-to', path);
    a.setAttribute('data-at', hash);
    a.appendChild(words('strong', '', en, zh));
    a.appendChild(words('small', '', subEn, subZh));
    homeHref(a);
    return a;
  }
  if (appMode && landing) ready(function () {
    var saved = canSW ? savedRecords().catch(function () { return []; }) : Promise.resolve([]);
    Promise.all([saved, styled]).then(function (got) {
      var courses = got[0].filter(function (m) { return m.units && m.units.length && m.hub; });
      var last = lastRead();
      var top = d.querySelector('main') || d.body;
      // Once, at the top, and never under a reader who has already moved on.
      if ((!courses.length && !last) || d.getElementById('drAppHome') || window.pageYOffset > 8) return;
      courses.sort(function (a, b) { return String(a.name_en).localeCompare(String(b.name_en)); });
      var box = el('section', 'dr-pwa dr-apphome');
      box.id = 'drAppHome';
      aria(box, courses.length ? 'Saved courses' : 'Continue reading', courses.length ? '已保存的课程' : '继续阅读');
      if (last) {
        var go = box.appendChild(homeRow(last.path, last.hash, 'Continue', '继续阅读', last.en, last.zh));
        go.id = 'drAppContinue';
      }
      if (courses.length) box.appendChild(words('p', 'dr-apphome__title', 'Saved courses', '已保存的课程'));
      courses.forEach(function (m) {
        var n = m.units.length;
        box.appendChild(homeRow(m.hub, '', m.name_en, m.name_zh, units(n), n + ' 个单元'));
      });
      top.insertBefore(box, top.firstChild);
      markLinks();
    }).catch(function () {});
  });

  /* ---- "Send feedback" and "Privacy": one line per page --------------------------------------- */
  var feedbackBuild = '';
  function feedbackSource() { return twa ? 'twa' : appMode || standalone() ? 'pwa' : 'web'; }
  function feedbackHref(a) {
    a.href = (zhNow() ? FEEDBACK_URL_ZH : FEEDBACK_URL_EN) + '?page=' + encodeURIComponent(decoded(location.pathname)) +
      '&source=' + feedbackSource() + (feedbackBuild ? '&build=' + encodeURIComponent(feedbackBuild) : '');
  }
  function footHref(a) {
    if (/priv/.test(a.className)) a.href = zhNow() ? PRIVACY_URL_ZH : PRIVACY_URL_EN;
    else feedbackHref(a);
  }
  function mainOf() { return d.querySelector('main') || d.querySelector('.main-wrap, .wrap') || d.body; }
  function feedbackLine(parent) {
    if (d.querySelector('.dr-pwa-foot')) return;
    var open = ' target="_blank" rel="noopener">';
    var line = el('p', 'dr-pwa dr-pwa-foot', (FEEDBACK_ENABLED ? '<a' + open + bi('Send feedback', '意见反馈') + '</a>' : '') +
      '<a class="dr-pwa-privacy"' + open + bi('Privacy', '隐私政策') + '</a>');
    each(line.children, footHref);
    if (FEEDBACK_ENABLED) line.firstChild.addEventListener('click', function () { track('feedback_opened', { source: feedbackSource() }); });
    (parent || mainOf()).appendChild(line);
  }
  ready(function () {
    var here = herePath();
    // With a worker, a hub's line is in its save box.
    if (/^\/[^/]+\/(Study Guides|Practice Questions(\/Solutions)?)\/[^/]+\.html$/.test(here) ||
        (!canSW && /^\/[^/]+\/index\.html$/.test(here))) feedbackLine();
  });

  /* ---- a pointer to saving, on guides, practice and solutions --------------------------------- */
  function pointerHref() {
    var a = d.querySelector('#drPwaPointer a');
    if (a) a.setAttribute('href', a.getAttribute('data-hub') + (zhNow() ? '?lang=zh' : '') + '#drPwaSave');
  }
  ready(function () {
    var m = /^\/([^/]+)\/(Study Guides|Practice Questions(\/Solutions)?)\/[^/]+\.html$/.exec(herePath());
    if (!canSW || !m) return;
    var hub = '/' + m[1] + '/index.html';
    savedRecords().then(function (records) {
      // Saved: this page is in a record, or the folder's one course has one.
      var has = records.some(function (r) {
        return r.pages.indexOf(location.pathname) >= 0 || (r.units.length && r.solo !== false && decoded(r.hub || '') === hub);
      });
      if (has || d.getElementById('drPwaPointer')) return;
      var line = el('p', 'dr-pwa dr-pwa-pointer', '<a>' + bi('Save this course for offline use', '保存本课程以便离线使用') + '</a>');
      line.id = 'drPwaPointer';
      line.firstChild.setAttribute('data-hub', '/' + encodeURIComponent(m[1]) + '/index.html');
      mainOf().insertBefore(line, mainOf().querySelector(':scope > .dr-pwa-foot'));
      pointerHref();
      markLinks();
    }).catch(function () {});
  });
})();
