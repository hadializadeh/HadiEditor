'use strict';
// The editor backend (runs inside the Electron main process) and the built-in preview server of the Hadista site.
//  - editor server : 127.0.0.1, random port, every request needs the secret token header (added by Electron itself)
//  - preview server: serves the site folder like Simple Web Server would (optionally also to the phone)

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { Site, httpError } = require('./lib/site');
const { cleanRel, resolveCI, sendFile } = require('./lib/util');
const { DEFAULTS } = require('./settings');

const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src * data: blob:", "media-src * data: blob:", "font-src 'self' data:", "connect-src 'self'",
  "frame-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"
].join('; ');

function send(res, status, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(status, Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra));
  res.end(body);
}
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0, big = false;
    req.on('data', c => { n += c.length; if (n > limit) big = true; else chunks.push(c); });
    req.on('end', () => big ? reject(httpError(413, 'حجم درخواست زیاد است')) : resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw httpError(415, 'درخواست نامعتبر');
  try { return JSON.parse((await readBody(req, 40 * 1024 * 1024)).toString('utf8') || '{}'); }
  catch (_) { throw httpError(400, 'JSON نامعتبر'); }
}
const sameToken = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a || '')).digest(), y = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(x, y);
};

class HadiServer {
  // opts: { store: SettingsStore, rendererDir, token, appInfo: () => ({version,...}) }
  constructor(opts) {
    this.store = opts.store;
    this.rendererDir = path.resolve(opts.rendererDir);
    this.token = opts.token;
    this.appInfo = opts.appInfo || (() => ({ version: '?' }));
    this.site = null;
    this.siteError = null;
    this.editor = null;
    this.editorPort = 0;
    this.preview = null;
    this.previewState = { enabled: false, running: false, port: 0, network: false, error: null };
  }

  get editorUrl() { return `http://127.0.0.1:${this.editorPort}`; }

  // ---------- life cycle ----------
  async start() {
    this.buildSite();
    this.editor = http.createServer((req, res) => this.handleEditor(req, res));
    await new Promise((resolve, reject) => {
      this.editor.once('error', reject);
      this.editor.listen(0, '127.0.0.1', () => { this.editorPort = this.editor.address().port; resolve(); });
    });
    await this.restartPreview();
    return this.editorUrl;
  }
  async stop() {
    await Promise.all([this.closeServer(this.editor), this.closeServer(this.preview)]);
    this.editor = this.preview = null;
  }
  closeServer(srv) {
    return new Promise(resolve => {
      if (!srv || !srv.listening) return resolve();
      srv.close(() => resolve());
      if (srv.closeAllConnections) srv.closeAllConnections();
    });
  }

  // (re)create the Site object from the current settings
  buildSite() {
    const s = this.store.effective();
    this.site = null; this.siteError = null;
    if (!s.siteDir) return;
    try {
      this.site = new Site({
        dir: s.siteDir, backupDir: s.backupDir, outputDir: s.outputDir, stateFile: path.join(s.stateDir, 'state.json'),
        exportName: s.exportName, changesPerStep: s.changesPerStep, versionBump: s.versionBump, maxBackups: s.maxBackups
      });
    } catch (e) { this.siteError = e.message; }
  }

  // apply a settings change; returns { warnings }
  async apply(patch) {
    const { warnings } = this.store.update(patch);
    this.buildSite();
    await this.restartPreview();
    return { warnings };
  }

  // ---------- preview server ----------
  async restartPreview() {
    await this.closeServer(this.preview);
    this.preview = null;
    const s = this.store.effective();
    this.previewState = { enabled: !!s.previewEnabled, running: false, port: s.previewPort, network: !!s.previewNetwork, error: null };
    if (!s.previewEnabled) return;
    const srv = http.createServer((req, res) => this.handlePreview(req, res));
    await new Promise(resolve => {
      srv.once('error', e => {
        this.previewState.error = e.code === 'EADDRINUSE' ? `پورت ${s.previewPort} در حال استفاده است؛ پورت دیگری انتخاب کنید`
          : e.code === 'EACCES' ? `اجازه‌ی استفاده از پورت ${s.previewPort} نیست` : (e.message || 'خطا در راه‌اندازی سرور');
        resolve();
      });
      srv.listen(s.previewPort, s.previewNetwork ? '0.0.0.0' : '127.0.0.1', () => { this.preview = srv; this.previewState.running = true; resolve(); });
    });
  }
  previewUrls() {
    const st = this.previewState;
    if (!st.running) return { local: [], lan: [] };
    const local = [`http://127.0.0.1:${st.port}`], lan = [];
    if (st.network) {
      for (const list of Object.values(os.networkInterfaces()))
        for (const a of list || []) if (a.family === 'IPv4' && !a.internal) lan.push(`http://${a.address}:${st.port}`);
    }
    return { local, lan };
  }

  handlePreview(req, res) {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
      const site = this.site;
      if (!site) return send(res, 503, '<meta charset="utf-8"><p dir="rtl">پوشه‌ی سایت هنوز در HadiEditor انتخاب نشده است.</p>');
      const url = new URL(req.url, 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      // built-in search button for the site (the site files themselves are not touched)
      if (rel === '/__hadi/search.js') return sendFile(res, path.join(this.rendererDir, 'site-search.js'));
      if (rel === '/__hadi/search') return json(res, 200, site.search(url.searchParams.get('q') || ''));
      if (rel.endsWith('/')) rel += 'index.html';
      if (rel.split('/').some(seg => seg.startsWith('.'))) return send(res, 404, 'Not found', 'text/plain');   // never expose .git etc.
      const f = resolveCI(site.dir, rel);
      if (f && fs.existsSync(f) && fs.statSync(f).isFile()) {
        if (f === resolveCI(site.dir, 'index.html')) {
          const html = fs.readFileSync(f, 'utf8');
          const i = html.toLowerCase().lastIndexOf('</body>');
          const tag = '<script src="/__hadi/search.js"></script>';
          return send(res, 200, i >= 0 ? html.slice(0, i) + tag + html.slice(i) : html + tag);
        }
        return sendFile(res, f);
      }
      send(res, 404, 'Not found', 'text/plain');
    } catch (_) { send(res, 400, 'Bad request', 'text/plain'); }
  }

  // ---------- canvas: the page rendered with the real Hadista stylesheet ----------
  canvasHtml(file, theme) {
    const site = this.requireSite();
    const { html } = site.read(file);
    const rel = site.rel(file);
    const dir = path.posix.dirname(rel);
    const base = '/site/' + (dir === '.' ? '' : dir + '/');
    const t = ['light', 'dark', 'night', 'reading'].includes(theme) ? theme : 'light';
    return `<!DOCTYPE html>
<html lang="fa" data-theme="${t}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base href="${base}">
<link rel="stylesheet" href="/site/source/Style.css">
<link rel="stylesheet" href="/static/canvas.css">
</head>
<body>
<main id="divMain">${html}</main>
<script src="/static/canvas.js"></script>
</body>
</html>`;
  }

  requireSite() {
    if (this.site) return this.site;
    throw Object.assign(httpError(409, this.siteError || 'پوشه‌ی سایت انتخاب نشده است. از «تنظیمات» پوشه‌ی سایت را انتخاب کنید.'), { code: 'no-site' });
  }

  // ---------- settings payload ----------
  settingsPayload() {
    const v = this.store.values, eff = this.store.effective();
    return {
      settings: v, effective: eff, defaults: DEFAULTS, defaultDirs: this.store.defaultDirs,
      preview: Object.assign({}, this.previewState, { urls: this.previewUrls() }),
      siteError: this.siteError, siteVersion: this.site ? this.site.version() : null
    };
  }

  // ---------- API ----------
  async api(req, res, url) {
    const m = req.method, p = url.pathname, q = url.searchParams;

    if (m === 'GET' && p === '/api/info') {
      const s = this.site;
      return json(res, 200, {
        app: this.appInfo(), hasSite: !!s, siteError: this.siteError,
        siteDir: s ? s.dir : '', outputDir: s ? s.out : '', backupDir: s ? s.backups : '',
        version: s ? s.version() : null,
        preview: Object.assign({}, this.previewState, { urls: this.previewUrls() }),
        previewTarget: this.store.values.previewTarget
      });
    }
    if (m === 'GET' && p === '/api/settings') return json(res, 200, this.settingsPayload());
    if (m === 'PUT' && p === '/api/settings') {
      const patch = await readJson(req);
      delete patch.window;
      const { warnings } = await this.apply(patch);
      return json(res, 200, Object.assign(this.settingsPayload(), { warnings }));
    }
    if (m === 'POST' && p === '/api/state/reset') return json(res, 200, { version: this.requireSite().resetCounter() });

    const site = this.requireSite();
    if (m === 'GET' && p === '/api/tree') return json(res, 200, { pages: site.list(), version: site.version() });
    if (m === 'GET' && p === '/api/search') return json(res, 200, site.search(q.get('q') || ''));
    if (m === 'GET' && p === '/api/groups') return json(res, 200, { groups: site.groups(q.get('file')) });
    if (m === 'GET' && p === '/api/backups') return json(res, 200, { backups: site.backupList(q.get('file')) });
    if (m === 'GET' && p === '/api/backup') return json(res, 200, { html: site.backupRead(q.get('file'), q.get('id') || '') });

    if (m === 'PUT' && p === '/api/page') {
      const b = await readJson(req);
      if (typeof b.html !== 'string') throw httpError(400, 'محتوا ارسال نشده');
      return json(res, 200, site.write(b.file, b.html));
    }
    if (m === 'POST' && p === '/api/page') return json(res, 200, site.create(await readJson(req)));
    if (m === 'DELETE' && p === '/api/page') return json(res, 200, site.remove(q.get('file')));

    if (m === 'GET' && p === '/api/export-page') {
      const r = site.exportPage(q.get('file'), q.get('mode'));
      return send(res, 200, r.data, 'text/html; charset=utf-8', { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(r.name)}` });
    }
    if (m === 'POST' && p === '/api/export') return json(res, 200, site.export());

    if (m === 'POST' && p === '/api/upload') {
      const types = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
      const ext = types[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
      if (!ext) throw httpError(415, 'فقط تصویر (png, jpg, gif, webp) قابل بارگذاری است');
      const { dir, urlBase } = site.uploadDir();
      const name = `img-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}${ext}`;
      const dest = path.join(dir, name);
      let size = 0;
      const maxMB = this.store.effective().maxUploadMB;
      const limit = maxMB * 1024 * 1024;
      const counter = new Transform({ transform(c, _e, cb) { size += c.length; size > limit ? cb(httpError(413, `حجم تصویر بیش از ${maxMB} مگابایت است`)) : cb(null, c); } });
      try { await pipeline(req, counter, fs.createWriteStream(dest)); }
      catch (e) { fs.unlink(dest, () => {}); throw e; }
      return json(res, 200, { url: urlBase + name, name });
    }
    return json(res, 404, { error: 'آدرس نامعتبر' });
  }

  // ---------- editor server ----------
  async handleEditor(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname;

      // only the app's own window may talk to this server: right Host (no DNS rebinding) + secret token
      const host = String(req.headers.host || '').toLowerCase();
      if (host !== `127.0.0.1:${this.editorPort}` && host !== `localhost:${this.editorPort}`) return send(res, 403, 'Forbidden', 'text/plain');
      if (!sameToken(req.headers['x-hadi-token'], this.token)) return send(res, 403, 'Forbidden', 'text/plain');
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
        let oh = ''; try { oh = new URL(req.headers.origin).host; } catch (_) {}
        if (oh !== req.headers.host) return send(res, 403, 'Forbidden', 'text/plain');
      }

      if (p.startsWith('/api/')) return await this.api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');

      if (p === '/') return send(res, 200, fs.readFileSync(path.join(this.rendererDir, 'app.html'), 'utf8'), 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });
      if (p === '/favicon.ico') return sendFile(res, path.join(this.rendererDir, 'favicon.ico'));
      if (p === '/canvas') return send(res, 200, this.canvasHtml(url.searchParams.get('file'), url.searchParams.get('theme')), 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });
      if (p.startsWith('/static/')) {
        const f = path.resolve(this.rendererDir, '.' + path.sep + cleanRel(decodeURIComponent(p.slice(8))));
        return f.startsWith(this.rendererDir + path.sep) ? sendFile(res, f) : send(res, 404, 'Not found', 'text/plain');
      }

      // the Hadista project files (CSS, images, ...) - read only
      const rel = p.startsWith('/site/') ? p.slice(6) : p.slice(1);
      const site = this.site;
      let f = null;
      if (site) { try { f = resolveCI(site.dir, decodeURIComponent(rel)); } catch (_) {} }
      if (f && fs.existsSync(f) && fs.statSync(f).isFile()) return sendFile(res, f);
      return send(res, 404, 'Not found', 'text/plain');
    } catch (e) {
      const status = e.status || (e.code === 'ENOENT' ? 404 : 500);
      if (status === 500) console.error(e);
      if (res.headersSent) return res.end();
      return json(res, status, { error: status === 404 ? 'فایل پیدا نشد' : e.message || 'خطای داخلی', code: e.code === 'no-site' ? 'no-site' : undefined });
    }
  }
}

module.exports = { HadiServer };
