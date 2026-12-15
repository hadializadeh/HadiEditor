/* Hadista site search: runs fully in the browser (works with any local server, e.g. HadiBrowser). */
(function () {
  'use strict';
  if (window.__hadiSearch) return; window.__hadiSearch = true;

  var css = [
    '.hs-btn{position:fixed;top:10px;left:calc(max(14px,calc((100vw - 760px)/2 + 6px)) + 160px);z-index:800;width:42px;height:42px;border-radius:50%;border:1px solid var(--border,#dce7e2);background:var(--surface,#fff);color:var(--text,#17312e);box-shadow:var(--shadow,0 4px 14px rgba(0,0,0,.12));cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}',
    'body.inner .hs-btn{left:max(14px,calc((100vw - 760px)/2 + 6px))}',
    '.hs-btn svg{width:20px;height:20px}',
    '.hs-ov{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.45);display:none;align-items:flex-start;justify-content:center;padding:6vh 12px 12px}',
    '.hs-ov.on{display:flex}',
    '.hs-box{width:min(680px,100%);max-height:86vh;display:flex;flex-direction:column;background:var(--surface,#fff);color:var(--text,#17312e);border:1px solid var(--border,#dce7e2);border-radius:18px;box-shadow:0 20px 60px rgba(0,0,0,.35);overflow:hidden;direction:rtl;font-family:inherit}',
    '.hs-in{display:flex;gap:8px;padding:12px;border-bottom:1px solid var(--border,#dce7e2)}',
    '.hs-in input{flex:1;min-width:0;font:inherit;font-size:16px;padding:10px 14px;border-radius:12px;border:1px solid var(--border,#dce7e2);background:var(--bg,#f4f7f5);color:inherit;outline:none}',
    '.hs-in input:focus{border-color:var(--accent,#d96b4c)}',
    '.hs-x{border:0;background:none;color:var(--muted,#71807d);font-size:22px;cursor:pointer;padding:0 8px}',
    '.hs-res{overflow:auto;padding:4px 0}',
    '.hs-info{padding:10px 16px;font-size:13px;color:var(--muted,#71807d)}',
    '.hs-it{display:block;width:100%;text-align:right;border:0;border-bottom:1px solid var(--border,#dce7e2);background:none;color:inherit;font:inherit;padding:11px 16px;cursor:pointer}',
    '.hs-it:hover,.hs-it:focus{background:var(--surface-2,#edf5f0);outline:none}',
    '.hs-t{font-weight:700;font-size:15px}',
    '.hs-n{font-size:11px;font-weight:400;background:var(--surface-2,#edf5f0);color:var(--primary,#123f3b);border-radius:10px;padding:1px 8px;margin-inline-start:8px}',
    '.hs-s{display:block;font-size:13px;color:var(--muted,#71807d);margin-top:4px;line-height:1.9}',
    '.hs-s mark{background:#ffe08a;color:#1b1b1b;border-radius:3px;padding:0 1px}',
    '.hs-bar{position:fixed;left:50%;transform:translateX(-50%);bottom:14px;z-index:900;display:flex;align-items:center;gap:4px;padding:5px;background:var(--surface,#fff);color:var(--text,#17312e);border:1px solid var(--border,#dce7e2);border-radius:999px;box-shadow:0 8px 28px rgba(0,0,0,.22);direction:ltr;font-family:inherit;font-size:13px;white-space:nowrap;max-width:calc(100vw - 16px)}',
    '.hs-bar[hidden]{display:none}',
    'body.has-nav .hs-bar{bottom:62px}',
    '.hs-bar button{border:0;border-radius:999px;background:var(--surface-2,#edf5f0);color:inherit;font:inherit;padding:6px 12px;cursor:pointer}',
    '.hs-bar button:hover{background:var(--accent,#d96b4c);color:#fff}',
    '.hs-bar button:disabled{opacity:.35;cursor:default;background:var(--surface-2,#edf5f0);color:inherit}',
    '.hs-c{padding:0 8px;direction:rtl;min-width:60px;text-align:center}',
    '@media print{.hs-btn,.hs-ov,.hs-bar{display:none!important}}'
  ].join('');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'hs-btn no-print'; btn.title = 'جستجو در همه‌ی صفحه‌ها (Ctrl+K)'; btn.setAttribute('aria-label', 'جستجو');
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>';
  document.body.appendChild(btn);

  var ov = document.createElement('div'); ov.className = 'hs-ov no-print';
  ov.innerHTML = '<div class="hs-box" role="dialog" aria-label="جستجو"><div class="hs-in"><input type="search" placeholder="جستجو در متن همه‌ی صفحه‌ها…" aria-label="جستجو"><button type="button" class="hs-x" aria-label="بستن">×</button></div><div class="hs-res"><p class="hs-info">حداقل دو حرف بنویسید.</p></div></div>';
  document.body.appendChild(ov);
  var input = ov.querySelector('input'), res = ov.querySelector('.hs-res');

  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fa = function (n) { return String(n).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); };

  function open() { ov.classList.add('on'); input.focus(); input.select(); }
  function close() { ov.classList.remove('on'); }
  btn.addEventListener('click', open);
  ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
  ov.querySelector('.hs-x').addEventListener('click', close);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && ov.classList.contains('on')) { close(); return; }
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).nodeName) || (e.target && e.target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); open(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); open(); }
  });

  /* ---- the index is built in the browser: every page reachable from the home page is read once per visit ---- */
  var DIG = { '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
  function nc(ch) {
    if (ch === 'ي' || ch === 'ى') return 'ی';
    if (ch === 'ك') return 'ک';
    if (ch === 'ۀ' || ch === 'ة') return 'ه';
    if (ch === 'أ' || ch === 'إ' || ch === 'ٱ') return 'ا';
    if (ch === '\u200c' || ch === '\u200d' || ch === '\u200f' || ch === '\u200e' || ch === '\u0640' || /[\u064B-\u065F\u0670]/.test(ch)) return '';
    if (DIG[ch]) return DIG[ch];
    if (/\s/.test(ch)) return ' ';
    return ch.toLowerCase();
  }
  function normMap(s) {
    var t = '', m = [];
    for (var i = 0; i < s.length; i++) {
      var c = nc(s[i]); if (c === '') continue;
      if (c === ' ' && (t === '' || t.slice(-1) === ' ')) continue;
      t += c; for (var k = 0; k < c.length; k++) m.push(i);
    }
    return { t: t, m: m };
  }
  function normStr(s) { return normMap(s).t.trim(); }

  var pages = null, building = null;
  function buildIndex() {
    if (pages) return Promise.resolve(pages);
    if (building) return building;
    building = new Promise(function (resolve) {
      var seen = { '/index.html': 1 }, queue = ['/index.html'], out = [], active = 0;
      function pump() {
        while (active < 6 && queue.length) (function (u) {
          active++;
          fetch(u, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; }).then(function (html) {
            if (html) {
              var doc = new DOMParser().parseFromString(html, 'text/html');
              doc.querySelectorAll('a').forEach(function (a) {
                var h = a.getAttribute('url') || a.getAttribute('href');
                if (!h || h.charAt(0) === '#' || a.getAttribute('target') === '_blank') return;
                var x; try { x = new URL(h, location.origin + u); } catch (e) { return; }
                if (x.origin !== location.origin || !/\.html?$/i.test(x.pathname)) return;
                var p = x.pathname, key = p.toLowerCase();
                if (!seen[key]) { seen[key] = 1; queue.push(p); }
              });
              doc.querySelectorAll('script,style,.back-btn').forEach(function (e) { e.remove(); });
              var h1 = doc.querySelector('h1');
              var text = (doc.body ? doc.body.textContent : '').replace(/\s+/g, ' ').trim();
              var title = (h1 ? h1.textContent.replace(/\s+/g, ' ').trim() : '') || u.split('/').pop().replace(/\.html?$/i, '');
              var n = normMap(text);
              out.push({ path: u, title: title, text: text, n: n, nt: normStr(title) });
            }
            active--; pump();
          });
        })(queue.shift());
        if (!active && !queue.length) { pages = out; resolve(out); }
      }
      pump();
    });
    return building;
  }

  function runSearch(q) {
    var nq = normStr(q);
    if (nq.length < 2) return { q: q, total: 0, results: [] };
    var terms = nq.split(' ').filter(function (v, i, a) { return v && a.indexOf(v) === i; });
    var results = [];
    pages.forEach(function (pg) {
      var all = terms.every(function (t) { return pg.n.t.indexOf(t) >= 0 || pg.nt.indexOf(t) >= 0; });
      if (!all) return;
      var phrase = terms.length > 1 && pg.n.t.indexOf(nq) >= 0 ? [nq] : terms;
      var count = 0, spots = [];
      phrase.forEach(function (t) { var i = -1; while ((i = pg.n.t.indexOf(t, i + 1)) !== -1) { count++; spots.push([i, t.length]); } });
      spots.sort(function (a, b) { return a[0] - b[0]; });
      var snips = [], lastEnd = -1;
      for (var k = 0; k < spots.length && snips.length < 3; k++) {
        var i = spots[k][0], len = spots[k][1];
        if (i < lastEnd) continue;
        var hs = pg.n.m[i], he = pg.n.m[i + len - 1] + 1;
        var s0 = Math.max(0, hs - 55), e0 = Math.min(pg.text.length, he + 80);
        snips.push({ a: (s0 > 0 ? '… ' : '') + pg.text.slice(s0, hs), b: pg.text.slice(hs, he), c: pg.text.slice(he, e0) + (e0 < pg.text.length ? ' …' : '') });
        lastEnd = i + len + 80;
      }
      results.push({ file: pg.path, title: pg.title, count: count, snips: snips, inTitle: terms.every(function (t) { return pg.nt.indexOf(t) >= 0; }) });
    });
    results.sort(function (a, b) { return (b.inTitle - a.inTitle) || (b.count - a.count); });
    return { q: q, total: results.length, results: results.slice(0, 150) };
  }

  var timer = 0, seq = 0, last = null;
  input.addEventListener('input', function () {
    clearTimeout(timer);
    var v = input.value.trim();
    if (v.length < 2) { seq++; res.innerHTML = '<p class="hs-info">حداقل دو حرف بنویسید.</p>'; return; }
    if (!pages) res.innerHTML = '<p class="hs-info">در حال خواندن صفحه‌ها…</p>';
    timer = setTimeout(function () {
      var my = ++seq;
      buildIndex().then(function () { if (my === seq) show(runSearch(v)); });
    }, 220);
  });
  btn.addEventListener('click', function () { buildIndex(); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var f = res.querySelector('.hs-it'); if (f) f.click(); }
    if (e.key === 'ArrowDown') { var f2 = res.querySelector('.hs-it'); if (f2) { e.preventDefault(); f2.focus(); } }
  });
  res.addEventListener('keydown', function (e) {
    var t = e.target.closest('.hs-it'); if (!t) return;
    if (e.key === 'ArrowDown' && t.nextElementSibling) { e.preventDefault(); t.nextElementSibling.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (t.previousElementSibling && t.previousElementSibling.classList.contains('hs-it') ? t.previousElementSibling : input).focus(); }
  });

  function show(d) {
    last = d;
    if (!d.total) { res.innerHTML = '<p class="hs-info">در هیچ صفحه‌ای «' + esc(d.q) + '» پیدا نشد.</p>'; return; }
    res.innerHTML = '<p class="hs-info">' + fa(d.total) + ' صفحه شامل «' + esc(d.q) + '»' + (d.total > d.results.length ? ' (' + fa(d.results.length) + ' مورد اول)' : '') + '</p>' +
      d.results.map(function (r, i) {
        return '<button type="button" class="hs-it" data-i="' + i + '"><span class="hs-t">' + esc(r.title) + '<span class="hs-n">' + fa(r.count) + '</span></span>' +
          r.snips.map(function (s) { return '<span class="hs-s">' + esc(s.a) + '<mark>' + esc(s.b) + '</mark>' + esc(s.c) + '</span>'; }).join('') + '</button>';
      }).join('');
  }
  res.addEventListener('click', function (e) {
    var b = e.target.closest('.hs-it'); if (!b || !last) return;
    var i = +b.dataset.i, r = last.results[i]; close(); nav = { q: last.q, results: last.results, idx: i, hits: [], cur: 0, hash: '' }; goTo(r.file, last.q);
  });

  /* ---- next / previous match (inside the page, and between result pages) ---- */
  var nav = null;
  var bar = document.createElement('div');
  bar.className = 'hs-bar no-print'; bar.hidden = true;
  bar.innerHTML = '<button type="button" data-a="x" title="بستن (Esc)">×</button>' +
    '<button type="button" data-a="pp" title="صفحه‌ی قبلیِ نتیجه‌ها">‹ صفحه قبل</button>' +
    '<button type="button" data-a="p" title="مورد قبلی (Shift+F3)">▲</button>' +
    '<span class="hs-c"></span>' +
    '<button type="button" data-a="n" title="مورد بعدی (F3)">▼</button>' +
    '<button type="button" data-a="np" title="صفحه‌ی بعدیِ نتیجه‌ها">صفحه بعد ›</button>';
  document.body.appendChild(bar);
  var cnt = bar.querySelector('.hs-c');

  function collect(q) {
    var root = document.getElementById('divMain'); if (!root) return [];
    var phrase = normStr(q), terms = phrase.split(' ').filter(Boolean);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: function (n) { return /^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; } });
    var txt = '', map = [], n;
    while ((n = w.nextNode())) {
      var t = n.nodeValue;
      for (var i = 0; i < t.length; i++) { var c = nc(t[i]); if (c === '') continue; for (var k = 0; k < c.length; k++) { txt += c[k]; map.push([n, i]); } }
      txt += ' '; map.push([n, t.length]);
    }
    var pats = txt.indexOf(phrase) >= 0 ? [phrase] : terms, list = [];
    pats.forEach(function (p) { var i = -1; while (p && (i = txt.indexOf(p, i + 1)) !== -1) list.push([i, p.length]); });
    list.sort(function (x, y) { return x[0] - y[0]; });
    var out = [];
    list.forEach(function (x) {
      var a = map[x[0]], b = map[x[0] + x[1] - 1];
      try { var r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(b[0], Math.min(b[1] + 1, b[0].nodeValue.length)); out.push(r); } catch (e) {}
    });
    return out;
  }

  function updateBar() {
    if (!nav) { bar.hidden = true; return; }
    var total = nav.results ? nav.results.length : 1;
    cnt.innerHTML = '<span dir="ltr"><b>' + (nav.hits.length ? fa(nav.cur + 1) + ' / ' + fa(nav.hits.length) : '۰') + '</b></span>' + (total > 1 ? ' <span dir="rtl" style="opacity:.7">· صفحه ' + fa(nav.idx + 1) + ' از ' + fa(total) + '</span>' : '');
    bar.querySelector('[data-a="pp"]').disabled = !(nav.results && nav.idx > 0);
    bar.querySelector('[data-a="np"]').disabled = !(nav.results && nav.idx < nav.results.length - 1);
    bar.querySelector('[data-a="p"]').disabled = bar.querySelector('[data-a="n"]').disabled = nav.hits.length < 2;
    bar.hidden = false;
  }
  function showHit(i) {
    if (!nav || !nav.hits.length) { updateBar(); return; }
    if (!nav.hits[i] || !nav.hits[i].startContainer.isConnected) { nav.hits = collect(nav.q); if (!nav.hits.length) { updateBar(); return; } i = Math.min(i, nav.hits.length - 1); }
    nav.cur = i;
    var r = nav.hits[i];
    try {
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      (r.startContainer.parentElement || document.body).scrollIntoView({ block: 'center' });
    } catch (e) {}
    updateBar();
  }
  function step(d) { if (nav && nav.hits.length) showHit((nav.cur + d + nav.hits.length) % nav.hits.length); }
  function pageStep(d) {
    if (!nav || !nav.results) return;
    var j = nav.idx + d; if (j < 0 || j >= nav.results.length) return;
    nav = { q: nav.q, results: nav.results, idx: j, hits: [], cur: 0, hash: '' };
    goTo(nav.results[j].file, nav.q);
  }
  bar.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    var a = b.dataset.a;
    if (a === 'n') step(1); else if (a === 'p') step(-1);
    else if (a === 'np') pageStep(1); else if (a === 'pp') pageStep(-1);
    else if (a === 'x') { nav = null; bar.hidden = true; }
  });
  document.addEventListener('keydown', function (e) {
    if (!nav || bar.hidden || ov.classList.contains('on')) return;
    if (e.key === 'F3') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { nav = null; bar.hidden = true; }
  });
  // leaving the page by hand (a link, back button...) hides the bar
  setInterval(function () { if (nav && nav.hash !== undefined && nav.hashSet && (location.hash || '') !== nav.hash) { nav = null; bar.hidden = true; } }, 400);

  function goTo(file, q) {
    var home = /^\/?index\.html?$/i.test(file);
    var want = home ? '' : '#' + file;
    var same = (location.hash || '') === want;
    nav.hash = want; nav.hashSet = true;
    if (!same) location.hash = want;
    var me = nav, tries = 0;
    (function wait() {
      if (nav !== me) return;
      var root = document.getElementById('divMain');
      var ready = root && root.querySelector('h1,h2,h3,h4,p,li') && (same || tries > 1);
      if (ready) {
        var hits = collect(q);
        if (hits.length) { me.hits = hits; showHit(0); return; }
      }
      if (++tries < 20) setTimeout(wait, 150); else { updateBar(); }
    })();
  }
})();
