/* Dingrui Scholars notes: who may open the paid units. Hand-written, logic only: it draws nothing
   and holds no text for the student. Defines window.drEntitlement.

   A purchase is a row in the backend's access list; its proof on this device is a licence, a
   compact JWS (ES256, typ DRL1) with {v, email, scope, src, iat, exp}, verified offline with
   WebCrypto against the public key below. After exp it still opens for GRACE_DAYS; the backend
   may renew it or end it (403). A backend that cannot be reached changes nothing.

   With PURCHASE_ENABLED false nothing is sent or written and the answer is the rule the gate has
   today (a stored token that has not expired).

   A scope entry is 'all', a course id of rag/pack_manifest.json, or one unit of a course written
   '<course-id>/<unit-key>'. Sold the same three ways. This is a client-side wall: it is an honesty box
   with a receipt, not a lock. */
(function () {
  'use strict';
  // Copy of scripts/entitlement_config.py, plus site_config.BACKEND_API_BASE
  // (scripts/test_entitlement_config.py). No runtime override on purpose.
  var PURCHASE_ENABLED = false;
  var PLAY_BILLING_ENABLED = false;
  var CHECKOUT_URL_EN = '';
  var CHECKOUT_URL_ZH = '';
  var PRICE_TEXT_EN = '';
  var PRICE_TEXT_ZH = '';
  var CHECKOUT_URL_COURSE_EN = '';
  var CHECKOUT_URL_COURSE_ZH = '';
  var PRICE_TEXT_COURSE_EN = '';
  var PRICE_TEXT_COURSE_ZH = '';
  var CHECKOUT_URL_UNIT_EN = '';
  var CHECKOUT_URL_UNIT_ZH = '';
  var PRICE_TEXT_UNIT_EN = '';
  var PRICE_TEXT_UNIT_ZH = '';
  var ACCESS_PERIOD_EN = '';
  var ACCESS_PERIOD_ZH = '';
  var REFUND_URL_EN = '';
  var REFUND_URL_ZH = '';
  var TERMS_URL_EN = '';
  var TERMS_URL_ZH = '';
  var SUPPORT_EMAIL = '';
  var PLAY_PRODUCT_ID = 'all_access';
  var PLAY_PACKAGE_NAME = '';
  var LICENCE_PUBLIC_KEY = '';
  var LICENCE_PUBLIC_KEY_NEXT = '';
  var GRACE_DAYS = 30;
  var API_BASE = 'https://dingrui-backend.onrender.com/';

  if (window.drEntitlement) return;

  var d = document, nav = navigator, ls = null;
  try { ls = window.localStorage; } catch (e) {}

  var UNLOCK_KEY = 'dingrui_unlock', CHECKED_KEY = 'dr_licence_checked', PERSIST_KEY = 'dr_persist';
  var MIRROR_CACHE = 'dr-licence-v1', MIRROR_URL = '/__dr/licence';
  var LICENCE_ROUTE = API_BASE + 'api/notes/licence';
  var PLAY_METHOD = 'https://play.google.com/billing';
  var DAY_MS = 864e5, REFRESH_BEFORE_MS = 30 * DAY_MS;
  var UNLOCK_METHODS = ['purchase_web', 'purchase_play', 'restore'];
  var KINDS = ['unit', 'course', 'all'];   // smallest first
  var ID = /^[A-Za-z0-9_.-]+$/;            // a course id or a unit key: never a '/'

  var enabled = PURCHASE_ENABLED;
  var playEnabled = PURCHASE_ENABLED && PLAY_BILLING_ENABLED;

  function get(k) { try { return ls && ls.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (ls) ls.setItem(k, v); } catch (e) {} }
  function drop(k) { try { if (ls) ls.removeItem(k); } catch (e) {} }
  function parse(s) { try { return JSON.parse(s || 'null'); } catch (e) { return null; } }
  function no(reason) { return { ok: false, reason: reason }; }
  function later(value) { return Promise.resolve(value); }
  function zhNow() {
    return /^zh/i.test((d.documentElement && d.documentElement.lang) || '') ||
      (!!d.body && d.body.classList.contains('lang-zh'));
  }

  /* ---- app mode, the same rule as pwa/app.js ------------------------------------------------- */
  var appMode = false, twa = false;
  function media(mode) { return !!window.matchMedia && window.matchMedia('(display-mode: ' + mode + ')').matches; }
  try {
    var forced = (/[?&]nh-app=([01])(?=&|$)/.exec(location.search) || [])[1], ss = null;
    try { ss = window.sessionStorage; } catch (e) {}
    var fromAndroid = String(d.referrer || '').indexOf('android-app://') === 0;
    // Unlike app.js, nh-app never turns this off: the web checkout must not show in the Android app.
    twa = fromAndroid || /[?&]source=twa(?=&|$)/.test(location.search) || (!!ss && ss.getItem('dr_twa') === '1');
    appMode = forced ? forced === '1' :
      nav.standalone === true || media('standalone') || media('fullscreen') || media('minimal-ui') || fromAndroid ||
      /[?&]source=(pwa|twa)(?=&|$)/.test(location.search) || (!!ss && ss.getItem('dr_app') === '1');
    // Remembered here too, so that a later page of the Android app can never offer a web checkout.
    if (enabled && twa && ss) ss.setItem('dr_twa', '1');
  } catch (e) {}

  /* ---- counting: the page's Google tag if any; never an email, a licence or a token ---------- */
  var sent = {};
  var TRACK_KEYS = ['method', 'source', 'page', 'surface', 'provider', 'product', 'reason', 'course', 'variant'];
  function plain(v) {
    if (typeof v === 'string') return v.length <= 120 && v.indexOf('@') < 0;
    return typeof v === 'boolean' || (typeof v === 'number' && isFinite(v));
  }
  function track(name, params, once) {
    try {
      if (typeof window.gtag !== 'function' || (once && sent[name])) return;
      var clean = {};
      Object.keys(params || {}).forEach(function (k) {
        if (TRACK_KEYS.indexOf(k) >= 0 && plain(params[k])) clean[k] = params[k];
      });
      clean.app_mode = twa ? 'twa' : appMode ? 'pwa' : 'browser';
      sent[name] = true;
      window.gtag('event', name, clean);
    } catch (e) {}
  }

  /* ---- the state ------------------------------------------------------------------------------ */
  var state = enabled ? 'pending' : 'none';
  var payload = null, compact = null;         // set only for a licence that verified and still opens
  var onPage = null;                          // the wall's page: {course, unit}, see forPage()

  // Today's rule, the same as unlocked() in pwa/app.js and in the gate block.
  function legacy() {
    try {
      var t = parse(get(UNLOCK_KEY));
      return !!(t && t.token && (!t.expires_at || Date.parse(t.expires_at) > Date.now()));
    } catch (e) { return false; }   // an expires_at that Date.parse cannot convert
  }
  function current() { return enabled ? state : (legacy() ? 'legacy' : 'none'); }
  function fire() {
    try {
      var e = d.createEvent('Event');
      e.initEvent('dr:entitlement', false, false);
      d.dispatchEvent(e);
    } catch (err) {}
  }
  function apply(found, raw) {                // found: {state, payload} from verify(), or null
    var next = found ? found.state : 'none';
    payload = found ? found.payload : null;
    compact = found ? raw : null;
    if (next !== state) { state = next; fire(); }
  }
  function given(v) { return v !== undefined && v !== null && v !== ''; }
  function isId(v) { return typeof v === 'string' && ID.test(v); }
  function unitKey(unit) {                    // '' for none or an unusable one
    var key = typeof unit === 'number' ? String(unit) : unit;
    return isId(key) ? key : '';
  }
  // Entries are only ever compared whole, so a malformed one opens nothing and harms no other.
  function covers(scope, course, unit) {
    if (!given(course) && !given(unit)) return true;
    if (scope.indexOf('all') >= 0) return true;
    var key = unitKey(unit);
    return [].concat(course).some(function (id) {
      return isId(id) && (scope.indexOf(id) >= 0 || (!!key && scope.indexOf(id + '/' + key) >= 0));
    });
  }
  function opened() { return state === 'valid' || state === 'grace'; }
  function hasNow(course, unit) {
    if (!enabled) return legacy();
    return opened() && covers(payload.scope, course, unit);
  }

  /* ---- what is sold --------------------------------------------------------------------------- */
  // The kind a scope entry belongs to, '' when it is not one.
  function kindOf(item) {
    if (item === 'all') return 'all';
    var parts = typeof item === 'string' ? item.split('/') : [];
    if (!parts.every(isId)) return '';
    return parts.length === 1 ? 'course' : parts.length === 2 ? 'unit' : '';
  }
  // The scope entry a purchase of this kind would grant for a page, '' when the page names none.
  function itemOf(kind, page) {
    if (kind === 'all') return 'all';
    var id = [].concat((page || {}).course).filter(isId)[0] || '';
    if (kind === 'course') return id;
    var key = unitKey((page || {}).unit);
    return id && key ? id + '/' + key : '';
  }
  // what: nothing (everything), a kind (with its page), or a scope entry.
  function wanted(what, page) {
    if (!what || what === 'all' || what === PLAY_PRODUCT_ID) return 'all';
    if (what === 'unit' || what === 'course') return itemOf(what, page);
    return kindOf(what) ? what : '';
  }
  function owned(kind, page) {
    if (!opened()) return false;
    if (kind === 'all') return payload.scope.indexOf('all') >= 0;
    return hasNow(page.course, kind === 'unit' ? page.unit : undefined);
  }

  /* ---- verification --------------------------------------------------------------------------- */
  function bytes(b64) {
    var s = String(b64).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = window.atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function json(part) { return JSON.parse(new window.TextDecoder().decode(bytes(part))); }

  function signedBy(keyText, signature, data) {
    if (!keyText) return later(false);
    return new Promise(function (resolve) {
      resolve(window.crypto.subtle.importKey('spki', bytes(keyText), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
    }).then(function (key) {
      return window.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, data);
    }).then(function (ok) { return ok === true; }, function () { return false; });
  }

  // Resolves {state: 'valid' | 'grace', payload} or null. Never rejects.
  function verify(raw) {
    return new Promise(function (resolve) {
      var parts = String(raw).split('.');
      if (parts.length !== 3 || !window.crypto || !window.crypto.subtle) { resolve(null); return; }
      var head = json(parts[0]);
      if (!head || head.alg !== 'ES256' || head.typ !== 'DRL1') { resolve(null); return; }
      var signature = bytes(parts[2]), data = new window.TextEncoder().encode(parts[0] + '.' + parts[1]);
      resolve(signedBy(LICENCE_PUBLIC_KEY, signature, data).then(function (ok) {
        return ok || signedBy(LICENCE_PUBLIC_KEY_NEXT, signature, data);
      }).then(function (ok) {
        if (!ok) return null;
        var p = json(parts[1]);
        if (!p || p.v !== 1 || typeof p.exp !== 'number' || !Array.isArray(p.scope)) return null;
        var end = p.exp * 1000, now = Date.now();
        if (isNaN(new Date(end).getTime())) return null;   // beyond what a date can hold
        if (now < end) return { state: 'valid', payload: p };
        if (now < end + GRACE_DAYS * DAY_MS) return { state: 'grace', payload: p };
        return null;
      }));
    }).then(null, function () { return null; });
  }

  /* ---- storage: localStorage, mirrored in Cache Storage --------------------------------------- */
  function mirrorWrite(text) {
    if (!window.caches) return later();
    return window.caches.open(MIRROR_CACHE).then(function (c) {
      return c.put(MIRROR_URL, new window.Response(text, { headers: { 'Content-Type': 'application/json' } }));
    }).then(null, function () {});
  }
  function mirrorRead() {
    if (!window.caches) return later(null);
    return window.caches.open(MIRROR_CACHE)
      .then(function (c) { return c.match(MIRROR_URL); })
      .then(function (r) { return r ? r.json() : null; })
      .then(null, function () { return null; });
  }
  function forget() {
    drop(UNLOCK_KEY);
    apply(null);
    if (!window.caches) return later();
    return window.caches.open(MIRROR_CACHE)
      .then(function (c) { return c.delete(MIRROR_URL); })
      .then(null, function () {});
  }
  function askPersist() {
    try {
      if (get(PERSIST_KEY) !== null || !nav.storage || !nav.storage.persist) return;
      nav.storage.persist().then(function (kept) { set(PERSIST_KEY, kept ? '1' : '0'); }, function () {});
    } catch (e) {}
  }
  // Verifies before anything is written. method: only for something the student did (counted).
  function keep(response, email, method) {
    var raw = response && response.licence;
    if (!raw) return later(no('invalid'));
    return verify(raw).then(function (found) {
      if (!found) return no('invalid');
      var text = JSON.stringify({
        token: response.token || 'licence',
        expires_at: new Date(found.payload.exp * 1000).toISOString(),
        email: email || found.payload.email || '',
        licence: raw
      });
      set(UNLOCK_KEY, text);
      apply(found, raw);
      askPersist();
      return mirrorWrite(text).then(function () {
        // On a walled page, a licence that does not cover it has unlocked nothing there.
        if (method && (!onPage || covers(found.payload.scope, onPage.course, onPage.unit))) {
          track('unlock', { method: method, source: location.pathname.slice(0, 120) });
        }
        return { ok: true };
      });
    });
  }
  function store(response, email, method) {
    if (!enabled) return later(no('disabled'));
    return ready.then(function () { return keep(response, email, method); });
  }

  /* ---- the one backend route ------------------------------------------------------------------ */
  // Resolves {status, body}; status 0 when there was no usable answer.
  function post(body) {
    return new Promise(function (resolve) {
      resolve(window.fetch(LICENCE_ROUTE, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      }));
    }).then(function (r) {
      if (r.status !== 200) return { status: r.status };
      return r.json().then(function (got) { return { status: 200, body: got }; });
    }).then(null, function () { return { status: 0 }; });
  }
  function exchange(body, email, method) {
    return post(body).then(function (a) {
      if (a.status === 200) return keep(a.body, email, method);
      return no(a.status === 403 ? 'not_entitled' : 'network');
    });
  }

  function refresh() {
    var sentRaw = compact;
    if (!sentRaw || nav.onLine === false) return later();
    if (state !== 'grace' && payload.exp * 1000 - Date.now() >= REFRESH_BEFORE_MS) return later();
    var last = Number(get(CHECKED_KEY)) || 0;
    if (last && Math.abs(Date.now() - last) < DAY_MS) return later();
    set(CHECKED_KEY, String(Date.now()));
    var stored = parse(get(UNLOCK_KEY)) || {};
    return post({ licence: sentRaw }).then(function (a) {
      if (compact !== sentRaw) return;      // restored or bought meanwhile: that answer is newer
      if (a.status === 200) return keep(a.body, stored.email);
      if (a.status === 403) return forget();
    });
  }

  // The stored licence, else the mirrored one. A copy is written back only after it verified.
  function load() {
    var held = parse(get(UNLOCK_KEY));
    var first = held && held.licence ? verify(held.licence) : later(null);
    return first.then(function (result) {
      if (result) { apply(result, held.licence); return state; }
      return mirrorRead().then(function (copy) {
        if (!copy || !copy.licence) { apply(null); return state; }
        return verify(copy.licence).then(function (mirrored) {
          if (mirrored) set(UNLOCK_KEY, JSON.stringify(copy));
          apply(mirrored, copy.licence);
          return state;
        });
      });
    });
  }

  /* ---- providers ------------------------------------------------------------------------------ */
  var providers = {};

  function restoreByEmail(opts) {
    var email = String((opts && opts.email) || '').trim();
    if (!email) return later(no('need_email'));
    var method = UNLOCK_METHODS.indexOf(opts.method) >= 0 ? opts.method : 'restore';
    return ready.then(function () { return exchange({ email: email }, email, method); });
  }

  var ADDRESS = {
    unit: { en: CHECKOUT_URL_UNIT_EN, zh: CHECKOUT_URL_UNIT_ZH },
    course: { en: CHECKOUT_URL_COURSE_EN, zh: CHECKOUT_URL_COURSE_ZH },
    all: { en: CHECKOUT_URL_EN, zh: CHECKOUT_URL_ZH }
  };
  var PRICE = {
    unit: { en: PRICE_TEXT_UNIT_EN, zh: PRICE_TEXT_UNIT_ZH },
    course: { en: PRICE_TEXT_COURSE_EN, zh: PRICE_TEXT_COURSE_ZH },
    all: { en: PRICE_TEXT_EN, zh: PRICE_TEXT_ZH }
  };
  function pageLang() { return zhNow() ? 'zh' : 'en'; }
  function sells(lang) { return KINDS.some(function (kind) { return !!ADDRESS[kind][lang]; }); }
  // page: a path (this page's by default). Only a slug of the path goes into the address.
  // item: the scope entry being bought, 'all' by default.
  function checkoutUrl(lang, page, item) {
    var entry = item || 'all', kind = kindOf(entry);
    var base = kind ? ADDRESS[kind][(lang || pageLang()) === 'zh' ? 'zh' : 'en'] : '';
    if (!base) return '';
    var path = String(page || location.pathname).split(/[?#]/)[0];
    try { path = decodeURIComponent(path); } catch (e) {}
    var slug = path.replace(/\.html$/i, '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+/, '').slice(-60);
    var hash = base.indexOf('#'), tail = '';
    if (hash >= 0) { tail = base.slice(hash); base = base.slice(0, hash); }
    return base + (base.indexOf('?') >= 0 ? '&' : '?') +
      'utm_source=notes&utm_medium=wall&utm_content=' + encodeURIComponent(slug) +
      '&item=' + encodeURIComponent(entry) + tail;
  }
  var web = {
    checkoutUrl: checkoutUrl,
    // The kinds sold in the page's language, smallest first, for the offer page: [{kind, priceText}].
    kinds: function () {
      var lang = pageLang();
      return KINDS.filter(function (kind) { return !!ADDRESS[kind][lang]; })
        .map(function (kind) { return { kind: kind, priceText: PRICE[kind][lang] }; });
    },
    available: function () { return later(sells(pageLang())); },
    products: function () {
      return later([{ id: PLAY_PRODUCT_ID, title: '', price: zhNow() ? PRICE_TEXT_ZH : PRICE_TEXT_EN }]);
    },
    // The caller navigates to `redirect`. what: see wanted(); page: {course, unit}.
    buy: function (what, page) {
      var item = wanted(what, page), url = item ? checkoutUrl('', '', item) : '';
      return later(url ? { ok: true, redirect: url } : no('unavailable'));
    },
    restore: restoreByEmail
  };
  // Never inside the Android app (Google Play's payment rule). The page's language can change
  // under us, so the address of the current one is checked at each look.
  if (enabled && !twa && (sells('en') || sells('zh'))) {
    Object.defineProperty(providers, 'web', {
      enumerable: true,
      get: function () { return sells(pageLang()) ? web : undefined; }
    });
  }

  function service() {
    return new Promise(function (resolve) { resolve(window.getDigitalGoodsService(PLAY_METHOD)); });
  }
  function priceText(price) {
    if (!price) return '';
    try {
      return new Intl.NumberFormat(zhNow() ? 'zh' : 'en', { style: 'currency', currency: price.currency })
        .format(Number(price.value));
    } catch (e) { return price.value + ' ' + price.currency; }
  }
  function playBody(productId, purchaseToken) {
    return { play: { package: PLAY_PACKAGE_NAME, product_id: productId, purchase_token: purchaseToken } };
  }
  function done(response, result) {
    try {
      return later(response.complete(result)).then(null, function () {});
    } catch (e) { return later(); }
  }
  var play = {
    available: function () { return service().then(function (s) { return !!s; }, function () { return false; }); },
    products: function () {
      return service().then(function (s) { return s.getDetails([PLAY_PRODUCT_ID]); }).then(function (list) {
        return list.map(function (item) { return { id: item.itemId, title: item.title, price: priceText(item.price) }; });
      }).then(null, function () { return []; });
    },
    buy: function (productId) {
      var id = productId || PLAY_PRODUCT_ID;
      // show() needs the student's tap, so nothing is awaited before it.
      return new Promise(function (resolve) {
        var request = new window.PaymentRequest(
          [{ supportedMethods: PLAY_METHOD, data: { sku: id } }],
          { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } });
        resolve(request.show());
      }).then(function (response) {
        var details = response.details || {}, token = details.purchaseToken || details.token;
        var result = token ? exchange(playBody(id, token), '', 'purchase_play') : later(no('unavailable'));
        return result.then(null, function () { return no('network'); }).then(function (r) {
          return done(response, r.ok ? 'success' : 'fail').then(function () { return r; });
        });
      }, function (err) {
        return no(err && err.name === 'AbortError' ? 'cancelled' : 'unavailable');
      });
    },
    restore: function () {
      return ready.then(service).then(function (s) { return s.listPurchases(); }).then(function (list) {
        var mine = list.filter(function (p) { return p.itemId === PLAY_PRODUCT_ID; })[0];
        if (!mine) return no('not_entitled');
        return exchange(playBody(PLAY_PRODUCT_ID, mine.purchaseToken), '', 'restore');
      }).then(null, function () { return no('unavailable'); });
    }
  };
  if (playEnabled && twa && typeof window.getDigitalGoodsService === 'function') providers.play = play;

  /* ---- the offers for a page ------------------------------------------------------------------ */
  // [{kind, item, priceText, checkoutUrl}], unit then course then all, without what is not sold
  // here and what the reader already has. page: {course, unit}.
  function offers(page) {
    if (!enabled) return later([]);
    var p = page || {};
    return ready.then(function () {
      if (twa) {
        // One Google Play product, and Play's own price. No web address is ever named.
        var shop = providers.play;
        if (!shop || owned('all', p)) return [];
        return shop.available().then(function (ok) {
          if (!ok) return [];
          return shop.products().then(function (list) {
            return [{ kind: 'all', item: 'all', priceText: (list[0] && list[0].price) || '', checkoutUrl: '' }];
          });
        });
      }
      if (!providers.web) return [];
      var lang = pageLang();
      return KINDS.map(function (kind) {
        var item = itemOf(kind, p);
        if (!item || owned(kind, p)) return null;
        var url = checkoutUrl(lang, '', item);
        return url ? { kind: kind, item: item, priceText: PRICE[kind][lang], checkoutUrl: url } : null;
      }).filter(Boolean);
    });
  }

  /* ---- public surface ------------------------------------------------------------------------- */
  function words(price, period, refund, terms) {
    // No price is named inside the Android app; Google Play shows its own.
    return { priceText: twa ? '' : price, accessPeriod: period, refundUrl: refund, termsUrl: terms };
  }
  var ready = enabled ? load() : later(current());

  window.drEntitlement = {
    enabled: enabled,
    playEnabled: playEnabled,
    twa: twa,
    config: {
      en: words(PRICE_TEXT_EN, ACCESS_PERIOD_EN, REFUND_URL_EN, TERMS_URL_EN),
      zh: words(PRICE_TEXT_ZH, ACCESS_PERIOD_ZH, REFUND_URL_ZH, TERMS_URL_ZH),
      supportEmail: SUPPORT_EMAIL
    },
    get state() { return current(); },
    ready: ready,
    providers: providers,
    has: function (course, unit) { return ready.then(function () { return hasNow(course, unit); }); },
    hasNow: hasNow,
    licence: function () { return payload; },
    raw: function () { return compact; },
    store: store,
    forPage: function (page) { onPage = page || null; },
    offers: offers,
    buy: function (what, page) {
      if (!enabled) return later(no('disabled'));
      if (providers.play) {   // Google Play sells everything only
        return wanted(what, page) === 'all' ? providers.play.buy(PLAY_PRODUCT_ID) : later(no('unavailable'));
      }
      return providers.web ? providers.web.buy(what, page) : later(no('unavailable'));
    },
    restore: function (opts) {
      if (!enabled) return later(no('disabled'));
      if (opts && opts.email) return restoreByEmail(opts);
      return providers.play ? providers.play.restore() : later(no('need_email'));
    },
    track: track
  };

  if (enabled) ready.then(refresh).then(null, function () {});
})();
