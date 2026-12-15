/* HadiEditor main window */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const body = document.body;
  const frame = $('#frame'), srcBox = $('#src');
  let pages = [], info = null, current = null, srcMode = false, savedFlag = false, canvasTheme = 'light';
  try { canvasTheme = localStorage.getItem('he-canvas-theme') || 'light'; } catch (e) {}
  $('#canvas-theme').value = canvasTheme;
  body.classList.add('no-page');

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fa = n => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  const HE = () => (frame.contentWindow && frame.contentWindow.HE) || null;
  const native = window.hadi || null;          // Electron bridge (preload)

  async function api(method, url, payload) {
    const opt = { method, headers: {} };
    if (payload !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(payload); }
    const r = await fetch(url, opt);
    let d = null; try { d = await r.json(); } catch (e) {}
    if (!r.ok) { const er = new Error((d && d.error) || 'خطا ' + r.status); er.code = d && d.code; throw er; }
    return d;
  }
  let toastT;
  function toast(msg, isErr) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = ''; }, 3000);
  }

  // ---------- version chip ----------
  function showVersion(v) {
    const el = $('#ver');
    if (!v) { el.textContent = ''; el.title = ''; return; }
    if (!v.label) { el.textContent = 'Hadista ver —'; el.title = 'در index.html برچسب «ver X.Y» پیدا نشد'; return; }
    el.textContent = 'Hadista ver ' + v.label;
    el.title = v.enabled === false ? 'افزایش خودکار نسخه در تنظیمات خاموش است'
      : `${fa(v.changes)} تغییر از نسخه‌ی قبل · ${fa(v.toNext)} تغییر دیگر تا نسخه‌ی بعد (هر ${fa(v.step)} تغییر = ۰٫۱)`;
  }

  // ---------- page tree (folders > pages, like a file explorer) ----------
  let expanded = new Set();
  try { expanded = new Set(JSON.parse(localStorage.getItem('he-expanded') || '["page"]')); } catch (e) { expanded = new Set(['page']); }
  const saveExpanded = () => { try { localStorage.setItem('he-expanded', JSON.stringify([...expanded])); } catch (e) {} };
  const isIndex = p => /^index\.html?$/i.test(p.name);
  function ancestors(file) { const parts = file.split('/'); return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')); }

  // no site folder chosen (or it disappeared): show the setup screen instead of the page list
  function setNoSite(on, msg) {
    $('#no-site').hidden = !on;
    if (on) { $('#welcome').hidden = true; if (msg) $('#no-site-msg').textContent = msg; }
    else if (!current) $('#welcome').hidden = false;
    $('#btn-export').disabled = on; $('#btn-new').disabled = on; $('#btn-refresh').disabled = on;
  }
  async function loadTree() {
    let d;
    try { d = await api('GET', '/api/tree'); }
    catch (e) {
      if (e.code !== 'no-site') throw e;
      pages = []; showVersion(null); setNoSite(true, e.message); renderTree(); return;
    }
    pages = d.pages; showVersion(d.version); setNoSite(false);
    renderTree();
  }
  function buildTree() {
    const rootNode = { name: '', path: '', dirs: new Map(), files: [] };
    for (const p of pages) {
      const parts = p.file.split('/');
      let node = rootNode;
      for (let i = 0; i < parts.length - 1; i++) {
        const key = parts.slice(0, i + 1).join('/');
        if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { name: parts[i], path: key, dirs: new Map(), files: [] });
        node = node.dirs.get(parts[i]);
      }
      node.files.push(p);
    }
    return rootNode;
  }
  const countPages = n => n.files.length + [...n.dirs.values()].reduce((a, d) => a + countPages(d), 0);
  // ---------- full-text search over all pages ----------
  let searchState = null, searchT = 0, searchSeq = 0, pendingQ = '';
  const DIG = { '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9' };
  function normChar(ch) {
    if (ch === 'ي' || ch === 'ى') return 'ی';
    if (ch === 'ك') return 'ک';
    if (ch === 'ۀ' || ch === 'ة') return 'ه';
    if (ch === 'أ' || ch === 'إ' || ch === 'ٱ') return 'ا';
    if (ch === '\u200c' || ch === '\u200d' || ch === '\u200f' || ch === '\u200e' || ch === '\u0640' || /[\u064B-\u065F\u0670]/.test(ch)) return '';
    if (DIG[ch]) return DIG[ch];
    if (/\s/.test(ch)) return ' ';
    return ch.toLowerCase();
  }
  const normStr = s => { let o = ''; for (const ch of String(s || '')) { const c = normChar(ch); if (c === '' || (c === ' ' && (o === '' || o.endsWith(' ')))) continue; o += c; } return o.trim(); };

  function renderResults() {
    const st = searchState; if (!st) return;
    const mk = x => `<span class="snip">${esc(x.a)}<mark>${esc(x.b)}</mark>${esc(x.c)}</span>`;
    const head = `<p class="out-title" style="padding:8px 10px 4px">${st.total ? fa(st.total) + ' صفحه شامل «' + esc(st.q) + '»' + (st.total > st.results.length ? ' (' + fa(st.results.length) + ' مورد اول)' : '') : 'در هیچ صفحه‌ای «' + esc(st.q) + '» پیدا نشد'}</p>`;
    $('#tree').innerHTML = head + st.results.map(r =>
      `<button class="t-item sr${r.file === current ? ' on' : ''}" data-file="${esc(r.file)}"><span class="t-name">${esc(r.title)}<em class="sr-n" title="تعداد دفعات در این صفحه">${fa(r.count)}</em></span><small>${esc(r.file)}</small>${r.snips.map(mk).join('')}</button>`).join('');
  }
  function onFilterInput() {
    const v = $('#filter').value.trim();
    clearTimeout(searchT);
    if (v.length < 2) { searchState = null; searchSeq++; renderTree(); return; }
    searchT = setTimeout(async () => {
      const my = ++searchSeq;
      try {
        const d = await api('GET', '/api/search?q=' + encodeURIComponent(v));
        if (my !== searchSeq) return;
        searchState = d; renderResults();
      } catch (e) { if (my === searchSeq) toast(e.message, true); }
    }, 250);
  }
  // after opening a result: select + scroll to the first match inside the page (no change to the page itself)
  function jumpTo(q) {
    const d = frame.contentDocument, w = frame.contentWindow;
    if (!d || !d.body || !q) return;
    const phrase = normStr(q), terms = phrase.split(' ').filter(Boolean);
    const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT, { acceptNode: n => /^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    let txt = ''; const map = [];
    for (let n; (n = walker.nextNode());) {
      const t = n.nodeValue;
      for (let i = 0; i < t.length; i++) { const c = normChar(t[i]); if (c === '') continue; for (let k = 0; k < c.length; k++) { txt += c[k]; map.push([n, i]); } }
      txt += ' '; map.push([n, t.length]);
    }
    let at = -1, len = 0;
    for (const t of [phrase, ...terms]) { const i = txt.indexOf(t); if (i >= 0) { at = i; len = t.length; break; } }
    if (at < 0) return;
    const a = map[at], b = map[at + len - 1];
    try {
      const r = d.createRange(); r.setStart(a[0], a[1]); r.setEnd(b[0], Math.min(b[1] + 1, b[0].nodeValue.length));
      const sel = w.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      (a[0].parentElement || d.body).scrollIntoView({ block: 'center' });
    } catch (_) {}
  }

  function renderTree() {
    if (searchState) { renderResults(); return; }
    const f = $('#filter').value.trim().toLowerCase();
    const match = p => !f || p.title.toLowerCase().includes(f) || p.file.toLowerCase().includes(f);
    const onPath = new Set(current ? ancestors(current) : []);

    function fileRow(p) {
      const cls = 't-item' + (p.file === current ? ' on' : '') + (p.file === 'index.html' ? ' home' : isIndex(p) ? ' idx' : '');
      return `<button class="${cls}" data-file="${esc(p.file)}"><span class="t-name">${esc(p.title)}</span><small>${esc(p.name)}</small></button>`;
    }
    function nodeHtml(node) {                       // returns '' when the filter hides everything inside
      const files = node.files.filter(match).sort((a, b) => (isIndex(b) - isIndex(a)) || a.name.localeCompare(b.name));
      const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name)).map(d => ({ d, html: nodeHtml(d) })).filter(x => x.html);
      if (!files.length && !dirs.length) return '';
      let out = files.filter(isIndex).map(fileRow).join('');
      for (const { d, html } of dirs) {
        const idx = d.files.find(isIndex);
        const label = idx ? idx.title : d.name;
        const open = f ? true : expanded.has(d.path);
        out += `<button class="t-dir${onPath.has(d.path) ? ' on-path' : ''}" data-dir="${esc(d.path)}" aria-expanded="${open}">
          <span class="caret">◀</span><span class="t-name">${esc(label)}</span><small>${esc(d.name)}/</small><span class="cnt">${fa(countPages(d))}</span></button>
          <div class="t-children"${open ? '' : ' hidden'}>${html}</div>`;
      }
      out += files.filter(x => !isIndex(x)).map(fileRow).join('');
      return out;
    }
    $('#tree').innerHTML = nodeHtml(buildTree()) || '<p class="out-title" style="padding:12px">صفحه‌ای پیدا نشد</p>';
  }
  $('#tree').addEventListener('click', e => {
    const dir = e.target.closest('[data-dir]');
    if (dir) {
      const key = dir.dataset.dir, open = dir.getAttribute('aria-expanded') !== 'true';
      if (open) expanded.add(key); else expanded.delete(key);
      saveExpanded(); dir.setAttribute('aria-expanded', open);
      dir.nextElementSibling.hidden = !open;
      return;
    }
    const b = e.target.closest('[data-file]'); if (b) openFile(b.dataset.file, searchState ? searchState.q : '');
  });
  $('#filter').addEventListener('input', onFilterInput);
  $('#filter').addEventListener('keydown', e => { if (e.key === 'Escape' && $('#filter').value) { $('#filter').value = ''; onFilterInput(); } });
  window.addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && (e.key === 'F' || e.key === 'f' || e.key === 'ب')) { e.preventDefault(); $('#filter').focus(); $('#filter').select(); } });
  // pick up folders/files created outside the editor (Explorer, other tools)
  $('#btn-refresh').addEventListener('click', async () => { await loadTree(); toast('درخت تازه شد'); });
  let lastRefresh = 0;
  window.addEventListener('focus', () => {
    if (Date.now() - lastRefresh < 3000) return;
    lastRefresh = Date.now(); loadTree().catch(() => {});
  });

  // breadcrumb: Home > folder title > page title
  function crumbHtml(file) {
    const p = pages.find(x => x.file === file);
    const home = pages.find(x => x.file === 'index.html');
    const parts = [];
    if (file !== 'index.html') {
      if (home) parts.push(home.title);
      for (const dir of ancestors(file)) {
        const idx = pages.find(x => x.file === dir + '/index.html');
        const name = dir.split('/').pop();
        if (idx && idx.file !== file) parts.push(idx.title); else if (!idx && name !== 'page') parts.push(name);
      }
    }
    const trail = parts.map(esc).join(' <span style="opacity:.5">›</span> ');
    return `${trail ? trail + ' <span style="opacity:.5">›</span> ' : ''}<b>${esc(p ? p.title : file)}</b> &nbsp;<code>${esc(file)}</code>`;
  }

  // ---------- dirty state ----------
  function isDirty() { const h = HE(); return !!(current && h && (srcMode ? srcBox.value !== srcOriginal : h.isDirty())); }
  let srcOriginal = '';
  function refreshStatus() {
    const st = $('#status'), dirty = isDirty();
    $('#btn-save').disabled = !current || !dirty;
    if (!current) { st.hidden = true; return; }
    st.hidden = false;
    st.className = 'status ' + (dirty ? 'dirty' : savedFlag ? 'saved' : '');
    st.textContent = dirty ? '● ذخیره‌نشده' : savedFlag ? '✓ ذخیره شد' : 'بدون تغییر';
  }
  function confirmLeave() { return !isDirty() || confirm('تغییرات ذخیره‌نشده از بین می‌رود. ادامه می‌دهید؟'); }
  window.addEventListener('beforeunload', e => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- open a page ----------
  function openFile(file, q) {
    if (file === current) { if (q) jumpTo(q); return; }
    pendingQ = q || '';
    if (!confirmLeave()) return;
    if (srcMode) leaveSource(false);
    current = file; savedFlag = false;
    body.classList.remove('no-page');
    $('#welcome').hidden = true;
    frame.hidden = false;
    frame.src = '/canvas?file=' + encodeURIComponent(file) + '&theme=' + canvasTheme;
    ancestors(file).forEach(a => expanded.add(a)); saveExpanded();
    $('#crumb').innerHTML = crumbHtml(file);
    renderTree(); refreshStatus();
    $('#btn-delete').hidden = file.toLowerCase() === 'index.html';
  }
  frame.addEventListener('load', () => { if (!current) return; refreshOutline(); refreshStatus(); const h = HE(); if (h) { h.setTheme(canvasTheme); h.setInsertMode($('#insert-mode').value); } if (pendingQ) { const q = pendingQ; pendingQ = ''; setTimeout(() => jumpTo(q), 200); } });

  // ---------- outline + context ----------
  let outT;
  function refreshOutline() {
    const h = HE(); if (!h) return;
    $('#outline').innerHTML = h.outline().map(o => `<a class="l${o.tag.slice(1)}" data-i="${o.i}" title="${esc(o.text)}">${esc(o.text)}</a>`).join('') || '<p class="out-title">عنوانی در صفحه نیست</p>';
    refreshCtx();
  }
  function refreshCtx() {
    const h = HE(); const c = h ? h.context() : '';
    $('#ctx').innerHTML = c ? `جایگاه فعلی: <b>${esc(c)}</b>` : 'برای شروع داخل صفحه کلیک کنید.';
  }
  $('#outline').addEventListener('click', e => { const a = e.target.closest('[data-i]'); if (a && HE()) HE().scrollToHeading(+a.dataset.i); });

  // the canvas calls these
  window.HEApp = {
    toast,
    save,
    onCanvasChange() { savedFlag = false; refreshStatus(); clearTimeout(outT); outT = setTimeout(refreshOutline, 250); },
    onSelection() { refreshCtx(); }
  };

  // ---------- save ----------
  async function save() {
    if (!current) return;
    if (srcMode) leaveSource(true);
    const h = HE();
    if (!h || !h.isDirty()) { toast('تغییری برای ذخیره نیست'); return; }
    $('#btn-save').disabled = true;
    try {
      const r = await api('PUT', '/api/page', { file: current, html: h.getHtml() });
      h.markSaved(); savedFlag = true; showVersion(r.version);
      toast(r.bumped ? `ذخیره شد ✓ — نسخه‌ی جدید: ver ${r.version.label}` : 'ذخیره شد ✓');
      await loadTree(); $('#crumb').innerHTML = crumbHtml(current);
    } catch (e) { toast('ذخیره نشد: ' + e.message, true); }
    refreshStatus();
  }
  $('#btn-save').addEventListener('click', save);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  });

  // ---------- toolbar ----------
  const tb = $('#toolbar');
  tb.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  tb.addEventListener('click', async e => {
    const w = e.target.closest('[data-w]');
    if (w) {
      $$('[data-w]', tb).forEach(b => b.classList.toggle('on', b === w));
      frame.style.setProperty('--w', w.dataset.w);
      return;
    }
    const b = e.target.closest('[data-cmd]');
    if (!b || !current || srcMode) return;
    const h = HE(); if (!h) return;
    const c = b.dataset.cmd;
    if (c === 'img') { $('#pick-img').click(); return; }
    if (c === 'link') { openLinkDialog(); return; }
    h.cmd(c);
  });
  $('#convert').addEventListener('change', e => {
    const v = e.target.value; e.target.value = '';
    if (v && current && !srcMode && HE()) HE().convert(v);
  });
  $('#insert-mode').addEventListener('change', e => { if (HE()) HE().setInsertMode(e.target.value); });
  $('#pick-img').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (f && HE()) HE().uploadImage(f);
  });
  $('#canvas-theme').addEventListener('change', e => {
    canvasTheme = e.target.value;
    try { localStorage.setItem('he-canvas-theme', canvasTheme); } catch (er) {}
    if (HE()) HE().setTheme(canvasTheme);
  });
  $('#btn-theme').addEventListener('click', () => {
    const root = document.documentElement;
    const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('he-theme', next); } catch (e) {}
  });

  // ---------- HTML source mode ----------
  function enterSource() {
    const h = HE(); if (!h) return;
    srcBox.value = h.getHtml(); srcOriginal = srcBox.value;
    srcBox.hidden = false; frame.hidden = true; srcMode = true;
    body.classList.add('src-mode'); $('#btn-source').classList.add('on');
    srcBox.focus(); refreshStatus();
  }
  function leaveSource(apply) {
    const h = HE();
    if (apply && h && srcBox.value !== srcOriginal) h.setHtml(srcBox.value);
    srcBox.hidden = true; frame.hidden = false; srcMode = false;
    body.classList.remove('src-mode'); $('#btn-source').classList.remove('on');
    refreshStatus(); refreshOutline();
  }
  $('#btn-source').addEventListener('click', () => { if (!current) return; srcMode ? leaveSource(true) : enterSource(); });
  srcBox.addEventListener('input', refreshStatus);

  // ---------- history ----------
  $('#btn-history').addEventListener('click', async () => {
    if (!current) return;
    try {
      const d = await api('GET', '/api/backups?file=' + encodeURIComponent(current));
      const fmt = id => { const m = /^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(\d\d)$/.exec(id); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toLocaleString('fa-IR') : id; };
      $('#history-list').innerHTML = d.backups.length
        ? d.backups.map(b => `<div class="vrow"><span>${esc(fmt(b.id))}</span><button class="btn" data-id="${esc(b.id)}">بارگذاری در ویرایشگر</button></div>`).join('')
        : '<p class="out-title">هنوز نسخه‌ی قبلی‌ای نیست. بعد از اولین ذخیره، نسخه‌های قبلی اینجا دیده می‌شوند.</p>';
      $('#dlg-history').showModal();
    } catch (e) { toast(e.message, true); }
  });
  $('#history-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    try {
      const d = await api('GET', `/api/backup?file=${encodeURIComponent(current)}&id=${encodeURIComponent(b.dataset.id)}`);
      if (srcMode) leaveSource(false);
      HE().setHtml(d.html);
      $('#dlg-history').close();
      toast('نسخه‌ی قدیمی بارگذاری شد؛ برای برگرداندن، «ذخیره» را بزنید.');
    } catch (er) { toast(er.message, true); }
  });
  $('#history-close').addEventListener('click', () => $('#dlg-history').close());

  // ---------- delete page ----------
  $('#btn-delete').addEventListener('click', async () => {
    if (!current) return;
    if (!confirm(`صفحه‌ی «${current}» حذف شود؟\n(فایل داخل پوشه‌ی پشتیبان، زیرپوشه‌ی _deleted نگه داشته می‌شود.)`)) return;
    try {
      const r = await api('DELETE', '/api/page?file=' + encodeURIComponent(current));
      const refs = (r.referencedBy || []).join('\n');
      current = null; savedFlag = false; frame.hidden = true; frame.removeAttribute('src');
      $('#welcome').hidden = false; body.classList.add('no-page'); $('#crumb').textContent = 'صفحه‌ای باز نیست';
      $('#outline').innerHTML = ''; refreshStatus(); await loadTree();
      toast('صفحه حذف شد');
      if (refs) alert('این فایل‌ها هنوز به صفحه‌ی حذف‌شده لینک دارند و لینکشان را باید خودتان پاک کنید:\n\n' + refs);
    } catch (e) { toast(e.message, true); }
  });

  // ---------- link dialog ----------
  const dlgLink = $('#dlg-link'), formLink = $('#form-link');
  function setKind(k) {
    $$('[data-kind]', formLink).forEach(l => { l.hidden = l.dataset.kind !== k; });
    formLink.elements.kind.value = k;
  }
  formLink.addEventListener('change', e => { if (e.target.name === 'kind') setKind(e.target.value); });
  function relLink(from, to) {                       // page-relative link between two files
    const a = from.split('/').slice(0, -1), b = to.split('/');
    let i = 0; while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
    return '../'.repeat(a.length - i) + b.slice(i).join('/');
  }
  function openLinkDialog() {
    const h = HE(); const st = h.linkState();
    $('#link-page').innerHTML = pages.map(p => `<option value="${esc(p.file)}">${esc(p.title)} — ${esc(p.file)}</option>`).join('');
    const secs = h.sectionTargets();
    $('#link-section').innerHTML = secs.map(s => `<option value="${s.i}">${esc(s.tag)} · ${esc(s.text)}</option>`).join('') || '<option value="">(عنوانی نیست)</option>';
    formLink.elements.text.value = st.text.trim();
    formLink.elements.url.value = '';
    let kind = 'page';
    if (st.exists) {
      if (st.type === 'run' && st.url) { $('#link-page').value = st.url.replace(/^\//, ''); }
      else if (st.href.startsWith('#') && st.href.length > 1) kind = 'section';
      else if (/^https?:/i.test(st.href)) { kind = 'url'; formLink.elements.url.value = st.href; }
      else { const guess = pages.find(p => relLink(current, p.file) === st.href.split('#')[0]); if (guess) $('#link-page').value = guess.file; }
    }
    setKind(kind);
    $('#link-remove').hidden = !st.exists;
    dlgLink.showModal();
  }
  formLink.addEventListener('submit', e => {
    const act = e.submitter && e.submitter.value, h = HE();
    if (act === 'cancel' || !h) return;
    if (act === 'remove') { h.removeLink(); return; }
    const f = formLink.elements, kind = f.kind.value;
    const text = f.text.value.trim();
    let spec = null;
    if (kind === 'page') {
      const target = f.page.value, nice = (pages.find(p => p.file === target) || {}).title || '';
      if (current.toLowerCase() === 'index.html') spec = { href: '#', type: 'run', url: '/' + target, text: text || nice };
      else spec = { href: relLink(current, target), text: text || nice };
    } else if (kind === 'section') {
      const id = h.ensureId(+f.section.value);
      if (id) spec = { href: '#' + id, text: text || '' };
    } else {
      const u = f.url.value.trim();
      if (u) spec = { href: /^[a-z]+:/i.test(u) ? u : 'https://' + u, target: '_blank', text: text || u };
    }
    if (spec) h.applyLink(spec); else { e.preventDefault(); toast('مقصد لینک مشخص نیست', true); }
  });

  // ---------- new page dialog ----------
  const dlgNew = $('#dlg-new'), formNew = $('#form-new');
  async function fillGroups() {
    const file = $('#new-linkto').value;
    if (!file) { $('#new-group').innerHTML = '<option value="">—</option>'; $('#new-group').disabled = true; return; }
    $('#new-group').disabled = false;
    try {
      const d = await api('GET', '/api/groups?file=' + encodeURIComponent(file));
      $('#new-group').innerHTML = d.groups.map(g => `<option value="${g.index}">${esc(g.title)} (${fa(g.links)} لینک)</option>`).join('') || '<option value="">(گروه لینکی نیست)</option>';
    } catch (e) { $('#new-group').innerHTML = '<option value="">—</option>'; }
  }
  function fillLinkTargets() {
    const folder = $('#new-folder').value;
    const idx = pages.filter(p => /(^|\/)index\.html?$/i.test(p.file));
    const pref = idx.find(p => p.folder === folder);
    $('#new-linkto').innerHTML = '<option value="">— بدون لینک —</option>' + idx.map(p => `<option value="${esc(p.file)}"${pref && pref.file === p.file ? ' selected' : ''}>${esc(p.title)} — ${esc(p.file)}</option>`).join('');
    fillGroups();
  }
  $('#btn-new').addEventListener('click', () => {
    if (!confirmLeave()) return;
    const folders = [...new Set(pages.map(p => p.folder).filter(f => f && f !== ''))].sort();
    if (!folders.includes('page')) folders.unshift('page');
    $('#new-folder').innerHTML = folders.map(f => `<option>${esc(f)}</option>`).join('');
    formNew.reset(); $('#new-err').hidden = true;
    fillLinkTargets();
    dlgNew.showModal();
  });
  $('#new-folder').addEventListener('change', fillLinkTargets);
  $('#new-linkto').addEventListener('change', fillGroups);
  formNew.addEventListener('submit', async e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    const f = formNew.elements;
    try {
      const r = await api('POST', '/api/page', { title: f.title.value, name: f.name.value, folder: f.folder.value, linkTo: f.linkTo.value || null, group: f.linkTo.value ? f.group.value : null });
      dlgNew.close();
      await loadTree();
      current = null; savedFlag = false;
      openFile(r.file);
      toast('صفحه ساخته شد ✓');
    } catch (er) { const p = $('#new-err'); p.textContent = er.message; p.hidden = false; }
  });

  // ---------- single page export ----------
  $('#btn-export-page').addEventListener('click', async () => {
    if (!current) return;
    if (isDirty()) { await save(); if (isDirty()) return; }
    const q = 'file=' + encodeURIComponent(current);
    const base = current.split('/').pop().replace(/\.html?$/i, '');
    $('#pexport-body').innerHTML = `
      <p class="out-title">صفحه‌ی <code>${esc(current)}</code> (آخرین نسخه‌ی ذخیره‌شده):</p>
      <p><a class="btn btn-primary" href="/api/export-page?${q}&mode=standalone">⬇ صفحه‌ی مستقل (${esc(base)}-standalone.html)</a></p>
      <p class="out-title">یک فایل کامل با ظاهر هادیستا و عکس‌های داخلش؛ با دابل‌کلیک در مرورگر باز می‌شود. لینک به صفحه‌های دیگر در آن کار نمی‌کند.</p>
      <p><a class="btn" href="/api/export-page?${q}&mode=file">⬇ فایل صفحه (${esc(base)}.html)</a></p>
      <p class="out-title">همان فایل داخل سایت؛ برای جایگزین کردن در پوشه‌ی سایت روی Simple Web Server (همان مسیر <code>${esc(current)}</code>).</p>`;
    $('#dlg-pexport').showModal();
  });
  $('#pexport-close').addEventListener('click', () => $('#dlg-pexport').close());

  // ---------- site address for phone / other devices ----------
  async function refreshInfo() {
    try { info = await api('GET', '/api/info'); } catch (e) { return info; }
    $('#app-ver').textContent = 'v' + info.app.version;
    const off = !info.preview.enabled;
    $('#btn-phone').hidden = off; $('#btn-preview').hidden = off;
    return info;
  }
  const copyRow = x => `<div class="vrow"><span class="path" style="flex:1">${esc(x)}</span><button class="btn" data-copy="${esc(x)}">کپی</button></div>`;
  async function renderPhone() {
    await refreshInfo();
    const pv = info.preview, u = pv.urls || { local: [], lan: [] };
    let html;
    if (!pv.running) {
      html = `<p class="err">${esc(pv.error || 'سرور پیش‌نمایش خاموش است.')}</p><p class="out-title">از «تنظیمات › پیش‌نمایش» می‌توانید آن را روشن یا پورتش را عوض کنید.</p>`;
    } else if (!pv.network) {
      html = `<p class="out-title">سایت هادیستا فقط روی همین کامپیوتر در دسترس است:</p>${u.local.map(copyRow).join('')}
        <p style="margin-top:12px">برای دیدن روی گوشی (همان Wi-Fi) باید دسترسی از شبکه فعال شود.</p>
        <p><button class="btn btn-primary" id="enable-network">فعال کردن دسترسی از شبکه</button></p>`;
    } else {
      html = `<p><b>روی همین کامپیوتر:</b></p>${u.local.map(copyRow).join('')}
        <p style="margin-top:12px"><b>روی گوشی (به همان Wi-Fi وصل باشد):</b></p>
        ${u.lan.length ? u.lan.map(copyRow).join('') : '<p class="out-title">شبکه‌ای پیدا نشد؛ مطمئن شوید کامپیوتر به Wi-Fi یا شبکه وصل است.</p>'}
        <ol class="steps"><li>HadiEditor باید روی کامپیوتر باز باشد.</li><li>آدرس بالا را در مرورگر گوشی باز کنید.</li><li>اولین بار ویندوز درباره‌ی Firewall می‌پرسد؛ برای <b>Private network</b> اجازه بدهید.</li></ol>
        <p class="out-title">اگر سایت را روی گوشی با Simple Web Server از پوشه‌ی Google Drive اجرا می‌کنید، این بخش لازم نیست.</p>`;
    }
    $('#phone-body').innerHTML = html;
  }
  $('#btn-phone').addEventListener('click', async () => { await renderPhone(); $('#dlg-phone').showModal(); });
  $('#phone-body').addEventListener('click', async e => {
    if (e.target.closest('#enable-network')) {
      try { await api('PUT', '/api/settings', { previewNetwork: true }); await renderPhone(); } catch (er) { toast(er.message, true); }
      return;
    }
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('کپی شد'); } catch (er) { toast(b.dataset.copy); }
  });
  $('#phone-close').addEventListener('click', () => $('#dlg-phone').close());

  // ---------- preview / export ----------
  $('#btn-preview').addEventListener('click', async () => {
    await refreshInfo();
    const pv = info && info.preview;
    if (!pv || !pv.running) { toast((pv && pv.error) || 'سرور پیش‌نمایش خاموش است؛ از تنظیمات روشنش کنید', true); return; }
    const hash = current && current.toLowerCase() !== 'index.html' ? '#/' + current : '';
    const url = `${pv.urls.local[0]}/${hash}`;
    if (native) native.openPreview(url); else window.open(url, '_blank');
  });
  $('#btn-export').addEventListener('click', async () => {
    if (!confirmLeave()) return;
    $('#btn-export').disabled = true; toast('در حال ساخت خروجی…');
    try {
      const r = await api('POST', '/api/export');
      const mb = (r.bytes / 1048576).toFixed(1);
      $('#export-body').innerHTML = `
        <p>پوشه‌ی کامل سایت (${fa(r.files)} فایل، ${fa(mb)} مگابایت${r.version ? '، ver ' + esc(r.version) : ''}) ساخته شد:</p>
        <div class="path">${esc(r.folder)}</div>
        <p style="margin-top:10px">و یک فایل زیپ از آن:</p>
        <div class="path">${esc(r.zip)}</div>
        ${native ? `<p style="margin-top:10px"><button class="btn btn-primary" data-show="${esc(r.folder)}">نمایش پوشه‌ی خروجی</button> <button class="btn" data-show="${esc(r.zip)}">نمایش فایل زیپ</button></p>` : ''}
        <p class="out-title" style="margin-top:10px">برای اجرا: محتوای پوشه را هر جا خواستید ببرید و در Simple Web Server همان پوشه‌ای را انتخاب کنید که <code>index.html</code> مستقیم داخلش است.</p>`;
      $('#dlg-export').showModal();
    } catch (e) { toast('خروجی ساخته نشد: ' + e.message, true); }
    $('#btn-export').disabled = false;
  });
  $('#export-body').addEventListener('click', e => { const b = e.target.closest('[data-show]'); if (b && native) native.showInFolder(b.dataset.show); });
  $('#export-close').addEventListener('click', () => $('#dlg-export').close());

  // ---------- shared with settings.js ----------
  // after the settings changed (new site folder, ...) everything on screen is reloaded
  async function refreshAll() {
    current = null; savedFlag = false; srcMode = false;
    frame.hidden = true; frame.removeAttribute('src'); srcBox.hidden = true;
    body.classList.add('no-page'); body.classList.remove('src-mode');
    $('#crumb').textContent = 'صفحه‌ای باز نیست'; $('#outline').innerHTML = ''; $('#ctx').innerHTML = '';
    $('#welcome').hidden = false;
    await refreshInfo(); await loadTree(); refreshStatus();
  }
  window.HadiUI = { api, toast, esc, fa, native, confirmLeave, isDirty, save, refreshAll, refreshInfo, loadTree, getInfo: () => info };

  $('#app-ver').addEventListener('click', () => window.HadiSettings && window.HadiSettings.open('versions'));
  $('#btn-settings').addEventListener('click', () => window.HadiSettings && window.HadiSettings.open());
  $('#btn-open-settings').addEventListener('click', () => window.HadiSettings && window.HadiSettings.open('folders'));
  $('#btn-pick-site').addEventListener('click', () => window.HadiSettings && window.HadiSettings.pickSite());

  // ---------- start ----------
  (async function init() {
    await refreshInfo();
    await loadTree();
    const f = new URLSearchParams(location.search).get('file');
    if (f) openFile(f);
  })();
})();
