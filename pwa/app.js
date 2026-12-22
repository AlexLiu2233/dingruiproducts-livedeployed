/* Dingrui Scholars notes: web app layer. Hand-written; loaded on every product page by the
   block scripts/pwa_layer.py stamps. Spec: rag/style-guide.md "Web app layer".

   Four jobs, each small and each allowed to fail without hurting the page:
     1. register /sw.js;
     2. show "Update available" when a new version is waiting (never swap content unasked);
     3. offer install once: the browser prompt where there is one, an "Add to Home Screen" sheet
        on iPhone and iPad Safari, an "open in your browser" hint inside WeChat and other in-app
        browsers. One dismissal is remembered;
     4. on a course hub, "Save for offline": size first, progress, remove.

   Access rule (decision D3): a locked unit is saved only on a device that holds an unlock token.
   A unit is saved whole (guide, Practice Pair, runners, figures) or not at all. */
(function () {
  'use strict';
  if (window.__drPwa) return;
  window.__drPwa = true;

  var d = document, nav = navigator, ls = null;
  try { ls = window.localStorage; } catch (e) {}
  var DISMISS_KEY = 'dr_pwa_dismissed', UNLOCK_KEY = 'dingrui_unlock';
  var COURSE_PREFIX = 'dr-course-v1-', SHARED = 'dr-shared-v1', META = '/__dr/meta';
  var host = location.hostname;
  var secure = location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
  if (!secure) return;
  // In-app browsers often have no service worker at all; the "open in your browser" hint must
  // still show there, so only the worker, update and save parts depend on this.
  var canSW = !!nav.serviceWorker && !!window.caches;

  var css = d.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/pwa/app.css';
  (d.head || d.documentElement).appendChild(css);

  function get(k) { try { return ls && ls.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (ls) ls.setItem(k, v); } catch (e) {} }
  function bi(en, zh) { return '<span data-lang="en">' + en + '</span><span data-lang="zh">' + zh + '</span>'; }
  function el(tag, cls, html) { var n = d.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function mb(bytes) { return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB'; }
  function unlocked() {
    try { var t = JSON.parse(get(UNLOCK_KEY) || 'null'); return !!(t && t.token && (!t.expires_at || Date.parse(t.expires_at) > Date.now())); }
    catch (e) { return false; }
  }
  function standalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || nav.standalone === true;
  }
  function ready(fn) { if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', fn); else fn(); }
  function tray() {
    var t = d.getElementById('drPwaTray');
    if (!t) { t = el('div', 'dr-pwa dr-pwa-tray'); t.id = 'drPwaTray'; d.body.appendChild(t); }
    return t;
  }

  /* ---- 1 and 2: worker and update control ---------------------------------------------------- */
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
    tray().appendChild(card);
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

  /* ---- 3: install, once ----------------------------------------------------------------------- */
  var ua = nav.userAgent || '';
  var inApp = /MicroMessenger|WeChat|QQ\/|Weibo|FBAN|FBAV|Instagram|Line\/|DingTalk|AlipayClient|XiaoHongShu|discover\//i.test(ua);
  var ios = /iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  var iosSafari = ios && !inApp && !/CriOS|FxiOS|EdgiOS/.test(ua);

  function installCard(id, bodyHtml, action) {
    if (get(DISMISS_KEY) || standalone() || d.getElementById('drPwaInstall')) return null;
    var card = el('div', 'dr-pwa-card dr-pwa-card--install', bodyHtml);
    card.id = 'drPwaInstall';
    card.setAttribute('data-kind', id);
    var row = el('div', 'dr-pwa-row');
    if (action) row.appendChild(action);
    var no = el('button', 'dr-pwa-btn dr-pwa-btn--quiet', bi('Not now', '暂不'));
    no.type = 'button';
    no.addEventListener('click', function () { set(DISMISS_KEY, '1'); card.remove(); });
    row.appendChild(no);
    card.appendChild(row);
    tray().appendChild(card);
    return card;
  }
  var SHARE_ICON = '<svg class="dr-pwa-ico" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  var PLUS_ICON = '<svg class="dr-pwa-ico" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    var go = el('button', 'dr-pwa-btn', bi('Install', '安装'));
    go.type = 'button';
    go.addEventListener('click', function () {
      var card = d.getElementById('drPwaInstall');
      if (card) card.remove();
      set(DISMISS_KEY, '1');                    // asked once, whatever the answer
      try { e.prompt(); } catch (err) {}
    });
    ready(function () {
      installCard('prompt', '<span>' + bi('Install these study guides as an app and save a course for offline use.',
                                           '将学习指南安装为应用，并可保存课程以便离线使用。') + '</span>', go);
    });
  });
  window.addEventListener('appinstalled', function () {
    set(DISMISS_KEY, '1');
    var card = d.getElementById('drPwaInstall');
    if (card) card.remove();
  });
  ready(function () {
    if (inApp) {
      installCard('inapp', '<span>' + bi('To install this as an app or save a course offline, open this page in your browser: tap the menu (···) and choose “Open in browser”.',
                                         '如需安装为应用或离线保存课程，请在浏览器中打开本页：点击右上角菜单（···），选择“在浏览器打开”。') + '</span>', null);
    } else if (iosSafari && canSW) {
      installCard('ios', '<strong>' + bi('Add to Home Screen', '添加到主屏幕') + '</strong><ol class="dr-pwa-steps"><li>' + SHARE_ICON +
        bi('Tap Share in Safari’s toolbar.', '点击 Safari 工具栏中的“分享”。') + '</li><li>' + PLUS_ICON +
        bi('Choose “Add to Home Screen”.', '选择“添加到主屏幕”。') + '</li></ol>', null);
    }
  });

  /* ---- 4: save for offline, on a course hub --------------------------------------------------- */
  function decoded(p) { try { return decodeURIComponent(p); } catch (e) { return p; } }
  function hubPath() { var p = decoded(location.pathname); return p.endsWith('/') ? p + 'index.html' : p; }
  function key(u) { return new URL(u, location.origin).href; }

  function readMeta(id) {
    return caches.has(COURSE_PREFIX + id).then(function (has) {
      if (!has) return null;
      return caches.open(COURSE_PREFIX + id).then(function (c) { return c.match(META); })
        .then(function (r) { return r ? r.json() : null; }).catch(function () { return null; });
    });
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

  /* What this device may save: free units always, locked units only with an unlock token. A free
     unit can link a locked runner (`locked_urls`): that file too is saved only with a token. */
  function unitUrls(u, open) { return u.urls.concat(open ? (u.locked_urls || []) : []); }
  function plan(course, data) {
    var open = unlocked();
    var units = course.units.filter(function (u) { return u.tier === 'free' || open; });
    var bytes = units.reduce(function (n, u) { return n + u.bytes; }, 0) + data.shared.bytes;
    return { open: open, units: units, locked: course.units.length - units.length, bytes: bytes };
  }

  /* The record of what is saved (`pages`) is what the worker serves from: a page is offered
     offline only when its unit is in the record. A unit enters the record after every one of its
     files is stored, and leaves it before any is replaced, so a save that stops half way (no
     connection, no space, tab closed) never leaves half a unit, or half a Practice Pair, readable. */
  function saveCourse(course, data, onStep) {
    var p = plan(course, data), done = 0, total = p.units.length + 1;
    var hubFiles = [course.hub].concat(course.hub_images || []);
    if (nav.storage && nav.storage.persist) { try { nav.storage.persist(); } catch (e) {} }
    return caches.open(SHARED).then(function (shared) {
      var urls = data.shared.urls.concat(course.jsxgraph ? (data.jsxgraph || []) : []);
      return fetchAll(urls).then(function (files) { return putAll(shared, files); });
    }).then(function () {
      onStep(++done, total);
      return caches.open(COURSE_PREFIX + course.id);
    }).then(function (cache) {
      return cache.match(META).then(function (r) { return r ? r.json() : null; }).catch(function () { return null; }).then(function (old) {
        var meta = { id: course.id, build: data.build, saved_at: new Date().toISOString(), pending: true,
                     units: (old && old.units) || [], unit_pages: (old && old.unit_pages) || {}, failed: [], pages: [],
                     bytes: p.bytes, name_en: course.name_en, name_zh: course.name_zh, hub: course.hub };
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
          var urls = unitUrls(u, p.open);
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
            }).then(null, function () {
              meta.failed.push(u.key);
              // A download that failed before anything was replaced leaves the earlier saved copy
              // of the unit as it was: a student updating on a bad connection loses nothing.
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
          meta.pending = false;
          return record().then(function () { return meta; });
        });
      });
    });
  }
  function removeCourse(id) {
    return caches.delete(COURSE_PREFIX + id).then(function () { return caches.keys(); }).then(function (names) {
      var any = names.some(function (n) { return n.indexOf(COURSE_PREFIX) === 0; });
      return any ? null : caches.delete(SHARED);
    });
  }

  function courseRow(course, data) {
    var row = el('div', 'dr-pwa-save');
    row.setAttribute('data-course', course.id);
    var text = el('div', 'dr-pwa-save__text'), actions = el('div', 'dr-pwa-row');
    var bar = el('progress', 'dr-pwa-save__bar');
    bar.max = 1; bar.value = 0; bar.hidden = true;
    bar.setAttribute('aria-label', 'Saving · 正在保存');
    row.appendChild(text); row.appendChild(bar); row.appendChild(actions);

    function paint(meta, note) {
      var p = plan(course, data);
      var name = '<strong>' + bi(course.name_en, course.name_zh) + '</strong> ';
      var lockedNote = p.locked ? ' ' + bi(p.locked + ' locked unit(s) are saved after you unlock them.', '另有 ' + p.locked + ' 个未解锁单元，解锁后可保存。') : '';
      actions.innerHTML = '';
      if (meta) {
        var stale = meta.pending || meta.build !== data.build || meta.units.length < p.units.length;
        text.innerHTML = name + bi('Saved for offline: ' + meta.units.length + ' unit(s), about ' + mb(meta.bytes) + '.',
                                    '已离线保存：' + meta.units.length + ' 个单元，约 ' + mb(meta.bytes) + '。') +
          (meta.failed && meta.failed.length ? ' ' + bi(meta.failed.length + ' unit(s) could not be saved; try again.', meta.failed.length + ' 个单元保存失败，请重试。') : '') +
          (stale ? ' ' + bi('A newer version is available.', '有更新的版本。') : '') + lockedNote + (note || '');
        if (stale || (meta.failed && meta.failed.length)) actions.appendChild(button(bi('Update saved copy', '更新已保存内容'), 'save'));
        actions.appendChild(button(bi('Remove', '移除'), 'remove', true));
      } else {
        text.innerHTML = name + bi('Save ' + p.units.length + ' unit(s) to this device, about ' + mb(p.bytes) + ', to study with no connection.',
                                    '将 ' + p.units.length + ' 个单元保存到本设备（约 ' + mb(p.bytes) + '），无网络时也能学习。') + lockedNote + (note || '');
        actions.appendChild(button(bi('Save for offline', '离线保存'), 'save'));
      }
    }
    function button(html, act, quiet) {
      var b = el('button', 'dr-pwa-btn' + (quiet ? ' dr-pwa-btn--quiet' : ''), html);
      b.type = 'button';
      b.setAttribute('data-act', act);
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(actions.querySelectorAll('button'), function (x) { x.disabled = true; });
        if (act === 'remove') {
          removeCourse(course.id).then(function () { paint(null); }, function () { readMeta(course.id).then(function (m) { paint(m); }); });
          return;
        }
        bar.hidden = false; bar.value = 0;
        row.setAttribute('aria-busy', 'true');
        saveCourse(course, data, function (n, total) { bar.value = n / total; }).then(function (meta) {
          bar.hidden = true; row.removeAttribute('aria-busy'); paint(meta);
        }, function () {
          bar.hidden = true; row.removeAttribute('aria-busy');
          readMeta(course.id).then(function (m) { paint(m, ' ' + bi('Saving stopped: check your connection and try again.', '保存中断：请检查网络后重试。')); });
        });
      });
      return b;
    }
    readMeta(course.id).then(function (meta) { paint(meta); });
    return row;
  }

  ready(function () {
    var here = hubPath();
    if (!canSW || !/^\/[^/]+\/index\.html$/.test(here) || d.getElementById('drPwaSave')) return;
    // The box is placed at once, with its height reserved, and filled when the course data
    // arrives: content below it does not jump.
    var box = el('section', 'dr-pwa dr-pwa-savebox');
    box.id = 'drPwaSave';
    box.style.minHeight = (window.innerWidth <= 600 ? 150 : 108) + 'px';   // inline: the stylesheet may not have arrived yet
    box.setAttribute('aria-label', 'Save for offline · 离线保存');
    var hero = d.querySelector('.hero');
    if (hero && hero.parentNode) hero.parentNode.insertBefore(box, hero.nextSibling);
    else (d.querySelector('main') || d.body).appendChild(box);
    fetch('/pwa/courses.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      var mine = data ? data.courses.filter(function (c) { return decoded(c.hub) === here; }) : [];
      if (!mine.length) { box.remove(); return; }
      mine.forEach(function (c) { box.appendChild(courseRow(c, data)); });
    }).catch(function () { box.remove(); });
  });
})();
