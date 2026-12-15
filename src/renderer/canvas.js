/* HadiEditor canvas: editing logic for Hadista pages (runs inside the preview iframe). */
(function () {
  'use strict';
  const doc = document;
  const root = doc.getElementById('divMain');
  root.setAttribute('contenteditable', 'true');
  root.setAttribute('spellcheck', 'false');
  const App = () => (window.parent && window.parent.HEApp) || null;

  // ---------- small helpers ----------
  const $$ = (s, r) => [...(r || root).querySelectorAll(s)];
  const isLi = n => n.tagName === 'LI', isPre = n => n.tagName === 'PRE', isNav = n => n.tagName === 'NAV', isA = n => n.tagName === 'A';
  const isBox = n => n.tagName === 'SMALL' || n.tagName === 'ARTICLE';
  const isHead = n => /^H[1-6]$/.test(n.tagName);
  const NL = () => doc.createTextNode('\n');
  function up(node, test) {
    while (node && node !== root) { if (node.nodeType === 1 && test(node)) return node; node = node.parentNode; }
    return null;
  }
  function topOf(node) {
    if (!node || node === root) return null;
    while (node && node.parentNode !== root) node = node.parentNode;
    return node && node.nodeType === 1 ? node : null;
  }
  function caret() {
    const s = doc.getSelection();
    return s && s.rangeCount && root.contains(s.anchorNode) ? s.anchorNode : null;
  }
  // The top-level block the caret belongs to. Also works when the caret sits in the root itself
  // or in whitespace between blocks (clicking in an empty area of the page).
  function anchorBlock() {
    if (selImg && root.contains(selImg)) return topOf(selImg) || selImg;
    const s = doc.getSelection(), n = caret();
    if (!n) return null;
    const near = (start, dir) => { for (let x = start; x; x = dir < 0 ? x.previousSibling : x.nextSibling) if (x.nodeType === 1) return x; return null; };
    if (n === root) {
      const kids = root.childNodes, i = Math.min(s.anchorOffset, kids.length);
      return near(kids[i - 1], -1) || near(kids[i], 1);
    }
    let t = n;
    while (t && t.parentNode !== root) t = t.parentNode;
    if (!t) return null;
    return t.nodeType === 1 ? t : (near(t.previousSibling, -1) || near(t.nextSibling, 1));
  }
  let insertMode = 'after';
  const holderOf = li => li.querySelector(':scope > span') || li;
  const isEmptyItem = li => { const h = holderOf(li); return !h.textContent.trim() && !h.querySelector('img'); };
  function newItem(text) {
    const li = doc.createElement('li'), sp = doc.createElement('span');
    if (text) sp.textContent = text; else sp.appendChild(doc.createElement('br'));
    li.appendChild(sp);
    return li;
  }
  function selectAll(el) {
    const r = doc.createRange(); r.selectNodeContents(el);
    const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r);
    root.focus({ preventScroll: true });
  }
  function placeCaret(el, end) {
    const r = doc.createRange(); r.selectNodeContents(el); r.collapse(!end);
    const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r);
    root.focus({ preventScroll: true });
  }
  const reveal = el => { try { el.scrollIntoView({ block: 'nearest' }); } catch (_) {} };
  function placeAfterTop(node) {            // inserts a new top-level block next to the current one
    const top = anchorBlock();
    if (!top) root.append(NL(), node, NL());
    else if (insertMode === 'before') top.before(node, NL());
    else top.after(NL(), node, NL());
  }
  function toast(msg, err) { const a = App(); if (a && a.toast) a.toast(msg, err); }

  // ---------- state: dirty tracking + own undo stack ----------
  let selImg = null, lastRange = null;
  function getHtml() {
    const c = root.cloneNode(true);
    c.removeAttribute('contenteditable'); c.removeAttribute('spellcheck');
    c.querySelectorAll('[style]').forEach(el => {          // e.g. style="color: rgb(..); background-color: rgb(..)" added by the browser
      if (/^\s*((color|background-color)\s*:\s*rgba?\([^)]*\)\s*;?\s*)+$/i.test(el.getAttribute('style'))) el.removeAttribute('style');
    });
    c.querySelectorAll('span,li,pre,a,h1,h2,h3,h4,h5,h6').forEach(el => {
      if (el.childNodes.length === 1 && el.firstChild.nodeName === 'BR') el.removeChild(el.firstChild);
    });
    return c.innerHTML;
  }
  let baseline = getHtml();
  let hist = [root.innerHTML], hi = 0, timer = null;

  function commit() {
    const h = root.innerHTML;
    if (h !== hist[hi]) {
      hist = hist.slice(0, hi + 1); hist.push(h);
      if (hist.length > 200) hist.shift();
      hi = hist.length - 1;
    }
  }
  function changed() {
    syncBody(); updateCur();
    const a = App(); if (a && a.onCanvasChange) a.onCanvasChange();
  }
  function mutate(fn) { clearTimeout(timer); commit(); fn(); commit(); changed(); }
  function undo() { clearTimeout(timer); commit(); if (hi > 0) { hi--; root.innerHTML = hist[hi]; selImg = null; changed(); } }
  function redo() { clearTimeout(timer); if (hi < hist.length - 1) { hi++; root.innerHTML = hist[hi]; selImg = null; changed(); } }

  function syncBody() {
    doc.body.classList.toggle('inner', !root.querySelector(':scope > footer'));
    doc.body.classList.toggle('has-nav', !!root.querySelector('nav'));
  }
  syncBody();

  // ---------- overlay marking the current block ----------
  const cur = doc.createElement('div'); cur.id = 'he-cur'; doc.body.appendChild(cur);
  function currentTarget() {
    if (selImg && root.contains(selImg)) return selImg;
    const c = caret();
    return c ? (up(c, n => isLi(n) || isHead(n) || n.tagName === 'ARTICLE') || anchorBlock()) : null;
  }
  function updateCur() {
    const el = currentTarget();
    if (!el) { cur.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    cur.style.display = 'block';
    cur.style.top = (r.top + window.scrollY - 3) + 'px';
    cur.style.left = (r.left + window.scrollX - 4) + 'px';
    cur.style.width = (r.width + 8) + 'px';
    cur.style.height = (r.height + 6) + 'px';
  }
  function context() {
    const el = currentTarget();
    if (!el) return '';
    if (el.tagName === 'LI') {
      const p = el.parentElement && el.parentElement.tagName;
      return p === 'ARTICLE' ? 'ردیف داخل باکس' : p === 'NAV' ? 'ردیف فهرست' : 'ردیف کارت';
    }
    if (isHead(el) && el.parentNode !== root && isBox(el.parentNode)) return `عنوان ${el.tagName.toLowerCase()} داخل کارت`;
    const names = { H1: 'عنوان صفحه (h1)', H2: 'تیتر h2', H3: 'تیتر h3', H4: 'عنوان مبحث (h4)', H5: 'زیرعنوان (h5)', H6: 'زیرعنوان (h6)', SMALL: 'کارت', ARTICLE: 'باکس', NAV: 'فهرست', IMG: 'تصویر', PRE: 'متن چندخطی' };
    return names[el.tagName] || el.tagName.toLowerCase();
  }
  doc.addEventListener('selectionchange', () => {
    const s = doc.getSelection();
    if (s.rangeCount && root.contains(s.anchorNode)) lastRange = s.getRangeAt(0).cloneRange();
    updateCur();
    const a = App(); if (a && a.onSelection) a.onSelection();
  });
  window.addEventListener('scroll', updateCur, { passive: true });
  window.addEventListener('resize', updateCur);
  function restoreRange() {
    root.focus({ preventScroll: true });
    if (lastRange) { const s = doc.getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
  }

  // ---------- commands ----------
  function insertHeading(tag) {             // always adds a NEW heading next to the current block
    mutate(() => {
      const n = doc.createElement(tag);
      n.textContent = 'عنوان جدید';
      const el = currentTarget();
      const inCard = el && el.parentNode !== root && isBox(el.parentNode);
      if (tag === 'h6' && inCard) {                                // h6 lives inside cards in Hadista
        if (insertMode === 'before') el.before(n, NL()); else el.after(NL(), n);
      } else placeAfterTop(n);
      selectAll(n); reveal(n);
    });
  }
  // moves a row out of its top-level card so the heading can sit between two cards
  function replaceRowWithTopHeading(li, h) {
    const box = li.parentNode;
    if (box.parentNode !== root || box.tagName !== 'SMALL') { li.replaceWith(h); return; }
    const after = [];
    for (let n = li.nextSibling; n; n = n.nextSibling) after.push(n);
    li.remove();
    box.after(NL(), h, NL());
    if (after.some(n => n.nodeType === 1)) {
      const sm2 = doc.createElement('small');
      [...box.attributes].forEach(a => sm2.setAttribute(a.name, a.value));
      sm2.append(...after);
      h.after(sm2, NL());
    }
    if (!box.querySelector('li,h1,h2,h3,h4,h5,h6,pre,img')) box.remove();
  }
  // converts the row (li) or heading the caret is in: -> h2..h6 or -> row ("li")
  function convertBlock(target) {
    const el = currentTarget();
    if (!el || !(isLi(el) || isHead(el))) { toast('برای تبدیل، ابتدا داخل یک ردیف یا یک عنوان کلیک کنید', true); return; }
    if (isLi(el) && (up(el, isNav) || el.querySelector(':scope > pre, :scope > img'))) { toast('این ردیف (فهرست، متن چندخطی یا تصویر) قابل تبدیل نیست', true); return; }
    if (isHead(el) && el.tagName.toLowerCase() === target) return;
    mutate(() => {
      const inner = isLi(el) ? holderOf(el).innerHTML : el.innerHTML;
      if (target === 'li') {
        const li = newItem(), sp = li.firstChild;
        if (inner.replace(/<br\s*\/?>/gi, '').trim()) sp.innerHTML = inner;
        if (el.parentNode === root) { const sm = doc.createElement('small'); sm.append(doc.createTextNode('\n    '), li, NL()); el.replaceWith(sm); }
        else el.replaceWith(li);
        placeCaret(sp, true);
        return;
      }
      const h = doc.createElement(target);
      if (isHead(el)) [...el.attributes].forEach(a => h.setAttribute(a.name, a.value));
      h.innerHTML = inner;
      if (isLi(el) && target !== 'h6') replaceRowWithTopHeading(el, h); else el.replaceWith(h);
      placeCaret(h, true); reveal(h);
    });
  }
  function makeCard(text) {
    const sm = doc.createElement('small');
    sm.append(doc.createTextNode('\n    '), newItem(text), NL());
    return sm;
  }
  function addCard() {
    mutate(() => { const sm = makeCard('متن جدید'); placeAfterTop(sm); selectAll(holderOf(sm.querySelector('li'))); reveal(sm); });
  }
  function addItem() {
    mutate(() => {
      const c = caret(), li = up(c, isLi);
      const n = newItem('متن جدید');
      if (li && !up(li, isNav)) li.after(doc.createTextNode('\n    '), n);
      else {
        const box = up(c, isBox);
        if (box) box.append(doc.createTextNode('    '), n, NL());
        else { const sm = makeCard(); sm.replaceChildren(doc.createTextNode('\n    '), n, NL()); placeAfterTop(sm); }
      }
      selectAll(holderOf(n)); reveal(n);
    });
  }
  function addBox() {
    mutate(() => {
      const li = up(caret(), isLi);
      const art = doc.createElement('article'), n = newItem('توضیح');
      art.append(NL(), n, NL());
      if (li && li.parentNode !== root) li.after(NL(), art);
      else { const sm = doc.createElement('small'); sm.append(NL(), art, NL()); placeAfterTop(sm); }
      selectAll(holderOf(n)); reveal(art);
    });
  }
  function addPre() {
    mutate(() => {
      const li = doc.createElement('li'), pre = doc.createElement('pre');
      pre.textContent = 'متن چندخطی'; li.appendChild(pre);
      const cur = up(caret(), isLi);
      if (cur && cur.parentNode !== root) cur.after(NL(), li);
      else { const sm = doc.createElement('small'); sm.append(NL(), li, NL()); placeAfterTop(sm); }
      selectAll(pre); reveal(li);
    });
  }
  function insertImage(url) {
    restoreRange();
    mutate(() => {
      const img = doc.createElement('img'); img.setAttribute('src', url);
      placeAfterTop(img); selImg = img; reveal(img);
    });
  }
  function buildNav() {
    mutate(() => {
      const kids = [...root.children];
      const h4s = kids.filter(e => e.tagName === 'H4');
      if (!h4s.length) { toast('در این صفحه عنوان h4 نیست تا فهرست ساخته شود', true); return; }
      const used = new Set(h4s.map(h => h.id).filter(Boolean));
      let n = 0;
      h4s.forEach(h => { if (!h.id) { do { n++; } while (used.has(String(n))); h.id = String(n); used.add(h.id); } });
      let nav = kids.find(e => e.tagName === 'NAV');
      if (!nav) {
        const h2 = doc.createElement('h2'); h2.textContent = 'فهرست مطالب';
        nav = doc.createElement('nav');
        const h1 = kids.find(e => e.tagName === 'H1');
        if (h1) h1.after(NL(), h2, NL(), nav, NL()); else root.prepend(h2, NL(), nav, NL());
      }
      nav.replaceChildren(NL());
      h4s.forEach(h => {
        const li = doc.createElement('li'), a = doc.createElement('a');
        a.setAttribute('href', '#' + h.id); a.textContent = h.textContent.trim();
        li.appendChild(a); nav.append(li, NL());
      });
      toast('فهرست مطالب به‌روز شد');
    });
  }
  function move(dir) {
    mutate(() => {
      const el = currentTarget(); if (!el) return;
      const sib = dir < 0 ? el.previousElementSibling : el.nextElementSibling;
      if (!sib) return;
      if (dir < 0) sib.before(el); else sib.after(el);
      if (el.tagName === 'LI') placeCaret(holderOf(el), true); else if (el.tagName !== 'IMG') placeCaret(el, true);
      reveal(el);
    });
  }
  function remove() {
    mutate(() => {
      const el = currentTarget(); if (!el) return;
      const parent = el.parentElement;
      const near = el.nextElementSibling || el.previousElementSibling;
      el.remove(); selImg = null;
      if (parent && parent !== root && isBox(parent) && !parent.querySelector('li,h1,h2,h3,h4,h5,h6,pre,img')) parent.remove();
      const t = (near && near.isConnected) ? near : root.lastElementChild;
      if (t) { const li = t.tagName === 'LI' ? t : null; placeCaret(li ? holderOf(li) : t, false); }
    });
  }

  // ---------- links ----------
  function linkState() {
    restoreRange();
    const a = up(caret(), isA), s = doc.getSelection();
    return {
      exists: !!a, text: a ? a.textContent : (s && s.rangeCount ? s.toString() : ''),
      href: a ? a.getAttribute('href') || '' : '', type: a ? a.getAttribute('type') || '' : '',
      url: a ? a.getAttribute('url') || '' : '', target: a ? a.getAttribute('target') || '' : ''
    };
  }
  function setLinkAttrs(a, spec) {
    ['type', 'url', 'target', 'rel'].forEach(k => a.removeAttribute(k));
    a.setAttribute('href', spec.href);
    if (spec.type) a.setAttribute('type', spec.type);
    if (spec.url) a.setAttribute('url', spec.url);
    if (spec.target) { a.setAttribute('target', spec.target); a.setAttribute('rel', 'noopener'); }
  }
  function applyLink(spec) {
    restoreRange();
    mutate(() => {
      const existing = up(caret(), isA);
      if (existing) { setLinkAttrs(existing, spec); if (spec.text) existing.textContent = spec.text; return; }
      const s = doc.getSelection();
      if (!s.rangeCount || s.isCollapsed) {
        const a = doc.createElement('a'); setLinkAttrs(a, spec); a.textContent = spec.text || spec.href;
        if (s.rangeCount) { const r = s.getRangeAt(0); r.insertNode(a); r.setStartAfter(a); r.collapse(true); s.removeAllRanges(); s.addRange(r); }
        else root.appendChild(a);
      } else {
        doc.execCommand('createLink', false, '#he-tmp');
        $$('a[href="#he-tmp"]').forEach(a => setLinkAttrs(a, spec));
      }
    });
  }
  function removeLink() {
    restoreRange();
    mutate(() => {
      const a = up(caret(), isA);
      if (a) { while (a.firstChild) a.before(a.firstChild); a.remove(); }
    });
  }
  function sectionTargets() {
    return $$('h2,h3,h4,h5,h6').map((h, i) => ({ i, tag: h.tagName.toLowerCase(), text: h.textContent.trim() || '(بدون عنوان)', id: h.id || '' }));
  }
  function ensureId(i) {
    const h = $$('h2,h3,h4,h5,h6')[i]; if (!h) return '';
    if (!h.id) {
      const used = new Set($$('[id]').map(e => e.id));
      let n = 1; while (used.has(String(n))) n++;
      h.id = String(n); commit(); changed();
    }
    return h.id;
  }

  // ---------- every row keeps its <span> ----------
  const needsSpan = li => !up(li, isNav) && !li.querySelector(':scope > span') && !li.querySelector(':scope > pre');
  function wrapSpan(li, keepCaret) {
    const s = doc.getSelection();
    const an = keepCaret && s.rangeCount ? s.anchorNode : null, ao = keepCaret && s.rangeCount ? s.anchorOffset : 0;
    const sp = doc.createElement('span');
    while (li.firstChild) sp.appendChild(li.firstChild);
    if (!sp.textContent.trim() && !sp.querySelector('img,a')) { sp.textContent = ''; sp.appendChild(doc.createElement('br')); }
    li.appendChild(sp);
    if (!keepCaret) return;
    if (an && an !== li && sp.contains(an)) {
      const r = doc.createRange();
      r.setStart(an, Math.min(ao, an.nodeType === 3 ? an.length : an.childNodes.length)); r.collapse(true);
      s.removeAllRanges(); s.addRange(r);
    } else placeCaret(sp, true);
  }
  function keepSpanAtCaret() {                // called after every edit: the browser drops an emptied <span>
    const c = caret(), li = c && up(c, isLi);
    if (li && needsSpan(li)) wrapSpan(li, true);
  }
  function addSpan() {
    const el = currentTarget(), li = el && isLi(el) ? el : up(caret(), isLi);
    if (!li) { toast('ابتدا داخل یک ردیف کلیک کنید', true); return; }
    if (up(li, isNav)) { toast('ردیف‌های فهرست (nav) span ندارند', true); return; }
    if (!needsSpan(li)) { toast('این ردیف از قبل span دارد'); return; }
    mutate(() => wrapSpan(li, true)); toast('span ساخته شد');
  }
  function fixAllSpans() {
    let n = 0;
    mutate(() => { $$('li').forEach(li => { if (needsSpan(li)) { wrapSpan(li, false); n++; } }); });
    toast(n ? `${n} ردیف اصلاح شد (span اضافه شد)` : 'همه‌ی ردیف‌ها span دارند');
  }

  // ---------- selection safety ----------
  // Triple-click (or dragging to the end of a line) often leaves the selection end at the START of the next block.
  // Typing/deleting then merges that block (e.g. the image below) into the row. We shrink the selection to the
  // real text it contains before any edit.
  function trimSelection() {
    const s = doc.getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) return;
    const r = s.getRangeAt(0);
    if (!root.contains(r.commonAncestorContainer)) return;
    if (r.cloneContents().querySelector('img')) return;               // an image is selected on purpose
    const scope = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer;
    const w = doc.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let first = null, last = null, fo = 0, lo = 0;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!r.intersectsNode(n)) continue;
      const a = n === r.startContainer ? r.startOffset : 0;
      const b = n === r.endContainer ? r.endOffset : n.length;
      if (b <= a || !n.data.slice(a, b).trim()) continue;            // whitespace between blocks is not content
      if (!first) { first = n; fo = a; }
      last = n; lo = b;
    }
    if (!first) return;
    if (first === r.startContainer && fo === r.startOffset && last === r.endContainer && lo === r.endOffset) return;
    const nr = doc.createRange();
    nr.setStart(first, fo); nr.setEnd(last, lo);
    s.removeAllRanges(); s.addRange(nr);
  }
  root.addEventListener('beforeinput', trimSelection, true);

  // ---------- keyboard ----------
  function atStart(li, s) {
    const r = doc.createRange(); r.selectNodeContents(li); r.setEnd(s.anchorNode, s.anchorOffset);
    return r.toString().replace(/\s/g, '') === '' && !r.cloneContents().querySelector('img');
  }
  function atEnd(li, s) {
    const r = doc.createRange(); r.selectNodeContents(li); r.setStart(s.anchorNode, s.anchorOffset);
    return r.toString().replace(/\s/g, '') === '' && !r.cloneContents().querySelector('img');
  }
  function onEnter(e) {
    const s = doc.getSelection(); if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    if (up(r.startContainer, isPre)) return;                       // newline inside <pre>: default behaviour
    const hd = up(r.startContainer, n => /^H[1-6]$/.test(n.tagName));
    if (hd && hd.parentNode === root && !e.shiftKey) {             // Enter in a heading -> new card under it
      e.preventDefault(); commit();
      const sm = makeCard(); hd.after(NL(), sm);
      placeCaret(holderOf(sm.querySelector('li')), false); reveal(sm);
      commit(); changed(); return;
    }
    const li = up(r.startContainer, isLi);
    if (e.shiftKey || !li || up(li, isNav)) {                      // plain line break, never a stray <div>
      e.preventDefault(); doc.execCommand('insertLineBreak'); return;
    }
    e.preventDefault();
    commit();
    const holder = holderOf(li);
    if (isEmptyItem(li)) {                                         // Enter on an empty row removes it
      const nb = li.previousElementSibling || li.nextElementSibling;
      if (nb) { const prev = !!li.previousElementSibling; li.remove(); placeCaret(nb.tagName === 'LI' ? holderOf(nb) : nb, prev); }
      commit(); changed(); return;
    }
    r.deleteContents();
    const tail = doc.createRange();
    if (holder.contains(r.endContainer)) tail.setStart(r.endContainer, r.endOffset); else tail.setStart(holder, holder.childNodes.length);
    tail.setEnd(holder, holder.childNodes.length);
    const frag = tail.extractContents();
    const nli = li.cloneNode(false);
    let nh = nli;
    if (holder !== li) { nh = holder.cloneNode(false); nli.appendChild(nh); }
    nh.appendChild(frag);
    if (!nh.textContent.trim() && !nh.querySelector('img')) nh.innerHTML = '<br>';
    if (!holder.textContent.trim() && !holder.querySelector('img')) holder.innerHTML = '<br>';
    li.after(doc.createTextNode('\n    '), nli);
    placeCaret(nh, false); reveal(nli);
    commit(); changed();
  }
  function mergeInto(target, source) {                              // moves the content of source li into target li
    const th = holderOf(target), sh = holderOf(source);
    if (th.querySelector(':scope > br')) th.querySelector(':scope > br').remove();
    const pos = th.childNodes.length;
    while (sh.firstChild) th.appendChild(sh.firstChild);
    source.remove();
    const rr = doc.createRange();
    const node = th.childNodes[pos] || th;
    if (th.childNodes[pos]) rr.setStartBefore(node); else rr.selectNodeContents(th), rr.collapse(false);
    rr.collapse(true);
    const s = doc.getSelection(); s.removeAllRanges(); s.addRange(rr);
  }
  // Backspace / Delete inside an empty heading removes the heading (never the whole card)
  function removeEmptyHeading(e) {
    const s = doc.getSelection();
    if (!s.rangeCount || !s.isCollapsed) return false;
    const hd = up(s.anchorNode, isHead);
    if (!hd || hd.textContent.trim() || hd.querySelector('img')) return false;
    e.preventDefault(); commit();
    const prev = hd.previousElementSibling, next = hd.nextElementSibling, parent = hd.parentElement;
    hd.remove();
    if (parent && parent !== root && isBox(parent) && !parent.querySelector('li,h1,h2,h3,h4,h5,h6,pre,img')) parent.remove();
    const t = prev || next;
    if (t && t.isConnected) placeCaret(t.tagName === 'LI' ? holderOf(t) : t, !!prev);
    commit(); changed();
    return true;
  }
  function onBackspace(e) {
    if (removeEmptyHeading(e)) return;
    const s = doc.getSelection();
    if (!s.rangeCount || !s.isCollapsed) return;
    if (up(s.anchorNode, isPre)) return;
    const li = up(s.anchorNode, isLi);
    if (!li || up(li, isNav) || !atStart(li, s)) return;
    e.preventDefault();
    const prev = li.previousElementSibling;
    commit();
    if (isEmptyItem(li)) {
      const nb = prev || li.nextElementSibling;
      if (nb && nb.tagName === 'LI') { li.remove(); placeCaret(holderOf(nb), !!prev); }
    } else if (prev && prev.tagName === 'LI') mergeInto(prev, li);
    commit(); changed();
  }
  function onDelete(e) {
    if (removeEmptyHeading(e)) return;
    const s = doc.getSelection();
    if (!s.rangeCount || !s.isCollapsed) return;
    if (up(s.anchorNode, isPre)) return;
    const li = up(s.anchorNode, isLi);
    if (!li || up(li, isNav) || !atEnd(li, s)) return;
    e.preventDefault();
    const next = li.nextElementSibling;
    if (next && next.tagName === 'LI') { commit(); mergeInto(li, next); commit(); changed(); }
  }
  root.addEventListener('keydown', e => {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (!mod && (e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Delete')) trimSelection();
    if (mod && !e.shiftKey && k === 'z') { e.preventDefault(); undo(); return; }
    if (mod && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); redo(); return; }
    if (mod && k === 's') { e.preventDefault(); const a = App(); if (a) a.save(); return; }
    if (mod && 'biu'.includes(k) && k.length === 1) { e.preventDefault(); return; }   // Hadista has no bold/italic markup
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(e.key === 'ArrowUp' ? -1 : 1); return; }
    if (selImg && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove(); return; }
    selImg = e.key.length === 1 || e.key === 'Enter' ? null : selImg;
    if (e.key === 'Enter') return onEnter(e);
    if (e.key === 'Backspace') return onBackspace(e);
    if (e.key === 'Delete') return onDelete(e);
  });
  root.addEventListener('input', () => {
    keepSpanAtCaret();
    clearTimeout(timer); timer = setTimeout(commit, 500); changed();
  });

  // ---------- paste / drop / click ----------
  async function uploadImage(file) {
    try {
      toast('در حال بارگذاری تصویر…');
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'بارگذاری ناموفق بود');
      insertImage(d.url);
      toast('تصویر درج شد ✓');
    } catch (err) { toast(err.message, true); }
  }
  function pastePlain(text) {
    text = text.replace(/\r\n?/g, '\n');
    const s = doc.getSelection(), li = s.rangeCount ? up(s.getRangeAt(0).startContainer, isLi) : null;
    if (!li || up(li, isNav) || up(li, n => n.tagName === 'PRE') || !text.includes('\n')) { doc.execCommand('insertText', false, text); return; }
    const lines = text.split('\n').map(x => x.replace(/\s+$/, '')).filter(x => x.length);
    if (lines.length <= 1) { doc.execCommand('insertText', false, lines[0] || ''); return; }
    commit();
    doc.execCommand('insertText', false, lines[0]);
    let ref = li, last = null;
    lines.slice(1).forEach(ln => { const n = newItem(ln); ref.after(doc.createTextNode('\n    '), n); ref = n; last = n; });
    if (last) placeCaret(holderOf(last), true);
    commit(); changed();
  }
  root.addEventListener('paste', e => {
    const cd = e.clipboardData;
    const imgs = [...(cd.files || [])].filter(f => f.type.startsWith('image/'));
    if (imgs.length) { e.preventDefault(); imgs.forEach(uploadImage); return; }
    e.preventDefault();
    trimSelection();
    const t = cd.getData('text/plain');
    if (t) pastePlain(t);
  });
  root.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  root.addEventListener('drop', e => {
    const files = [...(e.dataTransfer ? e.dataTransfer.files : [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); return; }
    e.preventDefault();
    if (doc.caretRangeFromPoint) { const r = doc.caretRangeFromPoint(e.clientX, e.clientY); if (r) { const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r); } }
    files.forEach(uploadImage);
  });
  root.addEventListener('click', e => {
    if (e.target.closest('a')) e.preventDefault();                 // never navigate inside the editor
    if (e.target.tagName === 'IMG') { selImg = e.target; const r = doc.createRange(); r.selectNode(e.target); const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r); }
    else selImg = null;
    updateCur();
  });
  doc.addEventListener('click', e => { if (e.target.closest && e.target.closest('a')) e.preventDefault(); }, true);

  // ---------- public API for the parent window ----------
  const CMDS = {
    undo, redo, span: addSpan, fixspans: fixAllSpans, card: addCard, item: addItem, box: addBox, pre: addPre, nav: buildNav,
    up: () => move(-1), down: () => move(1), del: remove,
    h2: () => insertHeading('h2'), h3: () => insertHeading('h3'), h4: () => insertHeading('h4'), h5: () => insertHeading('h5'), h6: () => insertHeading('h6')
  };
  window.HE = {
    getHtml,
    setHtml(html) { mutate(() => { root.innerHTML = html; selImg = null; }); },
    markSaved() { baseline = getHtml(); changed(); },
    isDirty() { return getHtml() !== baseline; },
    cmd(name) { if (name !== 'undo' && name !== 'redo') restoreRange(); if (CMDS[name]) CMDS[name](); },
    outline() { return $$('h1,h2,h3,h4,h5,h6').map((h, i) => ({ i, tag: h.tagName.toLowerCase(), text: h.textContent.trim() || '(بدون عنوان)' })); },
    scrollToHeading(i) { const h = $$('h1,h2,h3,h4,h5,h6')[i]; if (h) { h.scrollIntoView({ block: 'center', behavior: 'smooth' }); placeCaret(h, true); } },
    convert(target) { restoreRange(); convertBlock(target); },
    setInsertMode(m) { insertMode = m === 'before' ? 'before' : 'after'; },
    context, linkState, applyLink, removeLink, sectionTargets, ensureId, insertImage, uploadImage,
    setTheme(t) { doc.documentElement.setAttribute('data-theme', t); },
    focus() { restoreRange(); }
  };
  changed();
})();
