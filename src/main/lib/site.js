'use strict';
// Everything that touches the Hadista project files lives here.
const fs = require('fs');
const path = require('path');
const { stamp, cleanRel, resolveCI } = require('./util');
const { writeZip } = require('./zip');

const HADISTA_SKIP_DIRS = new Set(['node_modules', '.git']);

class Site {
  // o: { dir, backupDir, outputDir, stateFile, exportName, changesPerStep, versionBump, maxBackups }
  constructor(o) {
    this.dir = path.resolve(o.dir);
    this.out = path.resolve(o.outputDir);
    this.backups = path.resolve(o.backupDir);
    this.stateFile = path.resolve(o.stateFile);
    this.exportName = o.exportName || 'Hadista';
    this.changesPerStep = Math.max(1, Number(o.changesPerStep) || 20);
    this.versionBump = o.versionBump !== false;
    this.maxBackups = Math.max(1, Number(o.maxBackups) || 30);
    if (!fs.existsSync(this.dir) || !fs.statSync(this.dir).isDirectory()) throw httpError(400, 'پوشه‌ی سایت پیدا نشد: ' + this.dir);
    fs.mkdirSync(this.backups, { recursive: true });
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
  }

  // ---------- paths ----------
  rel(file) {
    const r = cleanRel(file);
    if (!/\.html?$/i.test(r)) throw httpError(400, 'فقط فایل‌های HTML پشتیبانی می‌شوند');
    return r;
  }
  abs(file) {
    const r = this.rel(file);
    return resolveCI(this.dir, r) || path.join(this.dir, r);
  }
  exists(file) { try { return fs.statSync(this.abs(file)).isFile(); } catch (_) { return false; } }

  // ---------- regions: the editable part of a file ----------
  // The element with id="divMain" if there is one (home page), else the <body> content.
  region(text) {
    const m = /<(\w+)\b[^>]*\bid\s*=\s*["']divMain["'][^>]*>/i.exec(text);
    if (m) {
      const tag = m[1].toLowerCase();
      const start = m.index + m[0].length;
      const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
      re.lastIndex = start;
      let depth = 1, x;
      while ((x = re.exec(text))) {
        depth += x[1] ? -1 : 1;
        if (!depth) return { start, end: x.index };
      }
    }
    const b = /<body\b[^>]*>/i.exec(text);
    if (b) {
      const start = b.index + b[0].length;
      const end = text.toLowerCase().lastIndexOf('</body>');
      return { start, end: end > start ? end : text.length };
    }
    return { start: 0, end: text.length };
  }

  readText(file) { return fs.readFileSync(this.abs(file), 'utf8'); }

  read(file) {
    const text = this.readText(file);
    const r = this.region(text);
    const html = text.slice(r.start, r.end);
    return { html, title: titleOf(html) || path.basename(file, path.extname(file)) };
  }

  // ---------- backups ----------
  backupDirFor(file) { return path.join(this.backups, cleanRel(file).replace(/\//g, '__')); }
  backup(file) {
    const abs = this.abs(file);
    if (!fs.existsSync(abs)) return;
    const dir = this.backupDirFor(file);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(abs, path.join(dir, stamp() + '.html'));
    const old = fs.readdirSync(dir).filter(n => n.endsWith('.html')).sort().reverse().slice(this.maxBackups);
    old.forEach(n => { try { fs.unlinkSync(path.join(dir, n)); } catch (_) {} });
  }
  backupList(file) {
    const dir = this.backupDirFor(file);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => n.endsWith('.html')).sort().reverse()
      .map(n => ({ id: n.replace(/\.html$/, ''), size: fs.statSync(path.join(dir, n)).size }));
  }
  backupRead(file, id) {
    const p = path.join(this.backupDirFor(file), path.basename(id) + '.html');
    if (!fs.existsSync(p)) throw httpError(404, 'نسخه‌ی پشتیبان پیدا نشد');
    const text = fs.readFileSync(p, 'utf8');
    const r = this.region(text);
    return text.slice(r.start, r.end);
  }

  // ---------- state + version ----------
  state() {
    try { return Object.assign({ changes: 0 }, JSON.parse(fs.readFileSync(this.stateFile, 'utf8'))); }
    catch (_) { return { changes: 0 }; }
  }
  saveState(s) { fs.writeFileSync(this.stateFile, JSON.stringify(s, null, 2)); }
  resetCounter() { const st = this.state(); st.changes = 0; this.saveState(st); return this.version(); }

  homeText() { return this.exists('index.html') ? this.readText('index.html') : ''; }

  // The version label in the footer of the home page. Accepted shapes (anything around the number is kept):
  //   <label>ver 6.4</label>   <label> 6.5 Beta </label>   <label>v6.5</label>
  static get VERSION_RE() { return /(<label[^>]*>\s*)((?:ver(?:sion)?\.?\s*|v\s*)?)(\d+)\.(\d+)([^<]*?)(\s*<\/label>)/i; }
  versionScope(text) {                       // prefer the <footer> block so other labels are never touched
    const f = /<footer\b[\s\S]*?<\/footer>/i.exec(text);
    return f ? { start: f.index, end: f.index + f[0].length } : { start: 0, end: text.length };
  }
  versionOf(text) {
    const sc = this.versionScope(text);
    const m = Site.VERSION_RE.exec(text.slice(sc.start, sc.end));
    return m ? { major: +m[3], minor: +m[4], suffix: m[5].trim() } : null;
  }
  version() {
    const v = this.versionOf(this.homeText());
    const step = this.changesPerStep, ch = this.state().changes;
    return { label: v ? `${v.major}.${v.minor}${v.suffix ? ' ' + v.suffix : ''}` : null, changes: ch, step, toNext: Math.max(0, step - ch), enabled: this.versionBump };
  }
  bumpText(text) {                           // +0.1 : 6.4 -> 6.5, 6.9 -> 7.0 (prefix and suffix such as "Beta" are kept)
    const sc = this.versionScope(text);
    const part = text.slice(sc.start, sc.end).replace(Site.VERSION_RE, (_, open, pre, ma, mi, suf, close) => {
      let major = +ma, minor = +mi + 1;
      if (minor > 9) { major++; minor = 0; }
      return `${open}${pre}${major}.${minor}${suf}${close}`;
    });
    return text.slice(0, sc.start) + part + text.slice(sc.end);
  }

  // ---------- write ----------
  write(file, html) {
    const rel = this.rel(file);
    const abs = this.abs(rel);
    const old = fs.readFileSync(abs, 'utf8');
    const r = this.region(old);
    const crlf = old.includes('\r\n');
    let body = String(html).replace(/\r\n?/g, '\n');
    if (crlf) body = body.replace(/\n/g, '\r\n');
    const oldBody = old.slice(r.start, r.end);
    if (oldBody === body) return { changed: false, version: this.version() };

    let text = old.slice(0, r.start) + body + old.slice(r.end);
    const st = this.state();
    let bumped = 0;
    const isHome = rel.toLowerCase() === 'index.html';
    if (this.versionBump) {
      st.changes += 1;
      while (st.changes >= this.changesPerStep) { st.changes -= this.changesPerStep; bumped++; }
      if (bumped && isHome) for (let i = 0; i < bumped; i++) text = this.bumpText(text);
    }

    this.backup(rel);
    fs.writeFileSync(abs, text);

    if (bumped && !isHome && this.exists('index.html')) {
      let home = this.readText('index.html');
      if (this.versionOf(home)) {
        for (let i = 0; i < bumped; i++) home = this.bumpText(home);
        this.backup('index.html');
        fs.writeFileSync(this.abs('index.html'), home);
      }
    }
    if (this.versionBump) this.saveState(st);
    return { changed: true, bumped: bumped > 0, version: this.version() };
  }

  // ---------- tree ----------
  list() {
    const out = [];
    const walk = (dir, rel) => {
      let ents;
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        if (e.isDirectory()) {
          // never list git/node folders; the site's asset folders (File, source) are hidden only at the root
          if (HADISTA_SKIP_DIRS.has(e.name) || (!rel && (e.name.toLowerCase() === 'file' || e.name.toLowerCase() === 'source'))) continue;
          walk(path.join(dir, e.name), rel ? rel + '/' + e.name : e.name);
        } else if (/\.html?$/i.test(e.name)) {
          const file = rel ? rel + '/' + e.name : e.name;
          let title = '';
          try {
            const text = fs.readFileSync(path.join(dir, e.name), 'utf8');
            const r = this.region(text);
            title = titleOf(text.slice(r.start, r.end));
          } catch (_) {}
          out.push({ file, folder: rel, name: e.name, title: title || e.name.replace(/\.html?$/i, '') });
        }
      }
    };
    walk(this.dir, '');
    out.sort((a, b) => a.folder.localeCompare(b.folder) || (a.name.toLowerCase() === 'index.html' ? -1 : b.name.toLowerCase() === 'index.html' ? 1 : a.name.localeCompare(b.name)));
    return out;
  }

  // ---------- full-text search over every page ----------
  search(q, limit = 150) {
    const nq = norm(q).text.trim();
    if (nq.length < 2) return { q: String(q || ''), total: 0, results: [] };
    const terms = [...new Set(nq.split(' ').filter(Boolean))];
    const results = [];
    for (const pg of this.list()) {
      let raw;
      try { raw = fs.readFileSync(path.join(this.dir, pg.file), 'utf8'); } catch (_) { continue; }
      const r = this.region(raw);
      const text = plainText(raw.slice(r.start, r.end));
      const n = norm(text);
      const nt = norm(pg.title).text;
      if (!terms.every(t => n.text.includes(t) || nt.includes(t))) continue;
      // every occurrence of the whole phrase, else of the individual words
      let count = 0, spots = [];
      const phrase = terms.length > 1 && n.text.includes(nq) ? [nq] : terms;
      for (const t of phrase) {
        let i = -1;
        while ((i = n.text.indexOf(t, i + 1)) !== -1) { count++; spots.push([i, t.length]); }
      }
      spots.sort((a, b) => a[0] - b[0]);
      const snips = []; let lastEnd = -1;
      for (const [i, len] of spots) {
        if (snips.length >= 3) break;
        if (i < lastEnd) continue;
        const hs = n.map[i], he = n.map[i + len - 1] + 1;
        const s0 = Math.max(0, hs - 55), e0 = Math.min(text.length, he + 80);
        snips.push({ a: (s0 > 0 ? '… ' : '') + text.slice(s0, hs), b: text.slice(hs, he), c: text.slice(he, e0) + (e0 < text.length ? ' …' : '') });
        lastEnd = i + len + 80;
      }
      const inTitle = terms.every(t => nt.includes(t));
      results.push({ file: pg.file, name: pg.name, title: pg.title, count, inTitle, snips });
    }
    results.sort((a, b) => (b.inTitle - a.inTitle) || (b.count - a.count) || a.file.localeCompare(b.file));
    return { q: String(q), total: results.length, results: results.slice(0, limit) };
  }

  // ---------- link groups (the <div class="hd-list"> blocks of an index page) ----------
  groups(file) {
    const text = this.readText(file);
    const re = /<div\b[^>]*class\s*=\s*["'][^"']*\bhd-list\b[^"']*["'][^>]*>/gi;
    const out = [];
    let m;
    while ((m = re.exec(text))) {
      const before = text.slice(0, m.index);
      const h = [...before.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].pop();
      const close = text.indexOf('</div>', m.index + m[0].length);
      out.push({
        index: out.length,
        title: h ? stripTags(h[1]) : `گروه ${out.length + 1}`,
        links: close > 0 ? (text.slice(m.index, close).match(/<a\b/gi) || []).length : 0
      });
    }
    return out;
  }

  addLink(indexFile, groupIndex, target, title) {
    const rel = this.rel(indexFile);
    const text = this.readText(rel);
    const re = /<div\b[^>]*class\s*=\s*["'][^"']*\bhd-list\b[^"']*["'][^>]*>/gi;
    const starts = [...text.matchAll(re)];
    const g = starts[groupIndex];
    if (!g) throw httpError(400, 'گروه فهرست پیدا نشد');
    const bodyStart = g.index + g[0].length;
    const close = text.indexOf('</div>', bodyStart);
    if (close < 0) throw httpError(400, 'ساختار فهرست نامعتبر است');
    const before = text.slice(0, close).replace(/\s*$/, '');
    const ws = text.slice(before.length, close);
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    const indent = (/(?:\r?\n)([ \t]*)<a\b[^>]*>[^<]*<\/a>\s*$/i.exec(before) || [])[1] ?? '  ';
    const safeTitle = escapeHtml(title);
    const link = rel.toLowerCase() === 'index.html'
      ? `<a href="#" type="run" url="/${cleanRel(target)}"> ${safeTitle} </a>`
      : `<a href="${path.posix.relative(path.posix.dirname(rel), cleanRel(target))}">${safeTitle}</a>`;
    this.backup(rel);
    fs.writeFileSync(this.abs(rel), before + nl + indent + link + (ws || nl) + text.slice(close));
  }

  // ---------- create / delete ----------
  create({ folder, name, title, linkTo, group }) {
    const f = cleanRel(folder || 'page').replace(/\/+$/, '');
    if (!/^[A-Za-z0-9_\-\/]*$/.test(f)) throw httpError(400, 'نام پوشه فقط می‌تواند انگلیسی (حروف، عدد، - و _) باشد');
    if (!/^[A-Za-z0-9_\-]+$/.test(String(name || ''))) throw httpError(400, 'نام فایل فقط می‌تواند انگلیسی (حروف، عدد، - و _) باشد');
    const t = String(title || '').trim();
    if (!t) throw httpError(400, 'عنوان صفحه خالی است');
    const file = (f ? f + '/' : '') + name + '.html';
    if (this.exists(file)) throw httpError(409, 'این فایل از قبل وجود دارد');
    const nl = '\r\n';
    const skeleton = [
      '<!DOCTYPE html>', '<html lang="fa" xmlns="http://www.w3.org/1999/xhtml">', '<head>', '  <meta charset="utf-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1">', '', '</head>', '<body>', '', '',
      `<h1> ${escapeHtml(t)} </h1>`, '', '<h4>عنوان بخش</h4>', '<small>', '    <li><span>متن</span></li>', '</small>', '', '</body>', '</html>', ''
    ].join(nl);
    const abs = path.join(this.dir, file);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, skeleton);
    if (linkTo && group !== undefined && group !== null && group !== '') this.addLink(linkTo, Number(group), file, t);
    return { file };
  }

  remove(file) {
    const rel = this.rel(file);
    if (rel.toLowerCase() === 'index.html') throw httpError(400, 'صفحه‌ی اصلی قابل حذف نیست');
    const abs = this.abs(rel);
    if (!fs.existsSync(abs)) throw httpError(404, 'صفحه پیدا نشد');
    const dir = path.join(this.backups, '_deleted');
    fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(abs, path.join(dir, `${stamp()}-${rel.replace(/\//g, '__')}`));
    // tell which pages still link to it
    const name = path.posix.basename(rel).toLowerCase();
    const refs = this.list().filter(p => {
      try { return this.readText(p.file).toLowerCase().includes(name); } catch (_) { return false; }
    }).map(p => p.file);
    return { referencedBy: refs };
  }

  // ---------- uploads ----------
  uploadDir() {
    const ex = fs.readdirSync(this.dir, { withFileTypes: true }).find(e => e.isDirectory() && e.name.toLowerCase() === 'file');
    const dir = path.join(this.dir, ex ? ex.name : 'File');
    fs.mkdirSync(dir, { recursive: true });
    return { dir, urlBase: '/' + path.basename(dir) + '/' };
  }

  // ---------- single page export ----------
  // mode "file": the page file exactly as it is in the site.
  // mode "standalone": ONE html file (Hadista CSS, font, script and images embedded) that opens with a double click.
  exportPage(file, mode) {
    const rel = this.rel(file);
    const base = path.posix.basename(rel, path.posix.extname(rel));
    if (mode !== 'standalone') return { name: base + '.html', data: fs.readFileSync(this.abs(rel)) };

    const { html, title } = this.read(rel);
    const read = r => { const f = resolveCI(this.dir, r); return f && fs.existsSync(f) ? fs.readFileSync(f) : null; };
    let css = (read('source/Style.css') || Buffer.alloc(0)).toString('utf8');
    const font = read('source/Font.woff2');
    if (font) css = css.replace(/url\(\s*['"]?(?:\.\/)?Font\.woff2['"]?\s*\)/gi, `url(data:font/woff2;base64,${font.toString('base64')})`);
    const script = (read('source/Script.js') || Buffer.alloc(0)).toString('utf8').replace(/<\/script/gi, '<\\/script');

    const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
    const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
    let embedded = 0, skipped = 0;
    const body = html.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi, (m, pre, q, src) => {
      if (/^(data:|https?:|\/\/)/i.test(src)) return m;
      const target = path.posix.normalize('/' + (src.startsWith('/') ? src : dir + '/' + src)).slice(1);
      const f = resolveCI(this.dir, decodeURIComponent(target.split('?')[0]));
      const type = f && mime[path.extname(f).toLowerCase()];
      if (!f || !type || !fs.existsSync(f) || fs.statSync(f).size > 6 * 1024 * 1024) { skipped++; return m; }
      embedded++;
      return `${pre}${q}data:${type};base64,${fs.readFileSync(f).toString('base64')}${q}`;
    });

    const doc = `<!DOCTYPE html>
<html lang="fa">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title || base)}</title>
<style>
${css}
</style>
</head>
<body>
<div class="reading-progress"><span id="progressBar"></span></div>
<main id="divMain">${body}</main>
<script>
(function () {
  var m = document.getElementById("divMain");
  document.body.classList.toggle("inner", !m.querySelector(":scope > footer"));
  document.body.classList.toggle("has-nav", !!m.querySelector("nav"));
})();
</script>
<script>
${script}
</script>
</body>
</html>
`;
    return { name: base + '-standalone.html', data: Buffer.from(doc, 'utf8'), embedded, skipped };
  }

  // ---------- export ----------
  export() {
    const name = this.exportName;
    const dest = path.join(this.out, name);
    fs.mkdirSync(this.out, { recursive: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(this.dir, dest, { recursive: true, filter: s => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) });
    const files = [];
    const walk = (d, rel) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const abs = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) walk(abs, r); else files.push({ abs, name: name + '/' + r });
      }
    };
    walk(dest, '');
    const v = this.version().label;
    const zipName = `${name}-${v ? 'ver' + String(v).replace(/[^\w.]+/g, '-') + '-' : ''}${stamp()}.zip`;
    writeZip(path.join(this.out, zipName), files);
    // keep the 5 newest zips
    fs.readdirSync(this.out).filter(n => n.startsWith(name + '-') && n.endsWith('.zip')).sort().reverse().slice(5)
      .forEach(n => { try { fs.unlinkSync(path.join(this.out, n)); } catch (_) {} });
    const bytes = files.reduce((a, f) => a + fs.statSync(f.abs).size, 0);
    return { folder: dest, zip: path.join(this.out, zipName), zipName, files: files.length, bytes, version: v };
  }
}

// ---------- search helpers: Arabic/Persian letters, digits, ZWNJ and diacritics are treated as equal ----------
const FA_DIGITS = { '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9' };
function normChar(ch) {
  if (ch === 'ي' || ch === 'ى') return 'ی';
  if (ch === 'ك') return 'ک';
  if (ch === 'ۀ' || ch === 'ة') return 'ه';
  if (ch === 'أ' || ch === 'إ' || ch === 'ٱ') return 'ا';
  if (ch === '\u200c' || ch === '\u200d' || ch === '\u200f' || ch === '\u200e' || ch === '\u0640' || /[\u064B-\u065F\u0670]/.test(ch)) return '';
  if (FA_DIGITS[ch]) return FA_DIGITS[ch];
  if (/\s/.test(ch)) return ' ';
  return ch.toLowerCase();
}
function norm(s) {                           // normalised text + map from each normalised char back to the original index
  s = String(s || '');
  let text = ''; const map = [];
  for (let i = 0; i < s.length; i++) {
    const c = normChar(s[i]);
    if (c === '') continue;
    if (c === ' ' && (text === '' || text.endsWith(' '))) continue;
    text += c; for (let k = 0; k < c.length; k++) map.push(i);
  }
  return { text, map };
}
function plainText(html) {
  return String(html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?(?:a|b|i|u|s|em|strong|span|mark|small|sub|sup|font|abbr|cite|code)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (_) { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (_) { return ' '; } })
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim();
}

function titleOf(html) {
  const m = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  return m ? stripTags(m[1]) : '';
}
const stripTags = s => String(s).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

module.exports = { Site, httpError };
