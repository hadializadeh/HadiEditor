'use strict';
// Release list (GitHub API) + self-update (electron-updater, GitHub Releases).
const https = require('https');

const PLACEHOLDER = 'YOUR_GITHUB_USERNAME';

// "https://github.com/owner/repo.git" | "github:owner/repo" | {url}  ->  { owner, repo, configured }
function parseRepo(pkg) {
  let url = pkg && pkg.repository;
  if (url && typeof url === 'object') url = url.url;
  const m = /github(?:\.com)?[/:]([^/\s]+)\/([^/\s#]+?)(?:\.git)?(?:[#/].*)?$/i.exec(String(url || ''));
  if (!m) return { owner: '', repo: '', configured: false };
  return { owner: m[1], repo: m[2], configured: m[1] !== PLACEHOLDER };
}

// compare "1.2.3" style versions (a leading v and a -prerelease suffix are tolerated); returns -1, 0, 1
function cmpVersion(a, b) {
  const parse = v => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length, 3); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|ul|ol)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}
// electron-updater gives releaseNotes as a string or as an array of {version, note}
function notesToText(n) {
  if (!n) return '';
  if (Array.isArray(n)) return n.map(x => htmlToText(x.note)).filter(Boolean).join('\n\n');
  return htmlToText(n);
}

function getJson(options) {
  return new Promise((resolve, reject) => {
    const req = https.get(options, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => { data += c; if (data.length > 5e6) req.destroy(new Error('پاسخ بیش از حد بزرگ است')); });
      res.on('end', () => {
        if (res.statusCode === 404) return reject(Object.assign(new Error('مخزن GitHub پیدا نشد (یا هنوز هیچ نسخه‌ای منتشر نشده)'), { status: 404 }));
        if (res.statusCode === 403 || res.statusCode === 429) return reject(Object.assign(new Error('سقف درخواست GitHub پر شده؛ کمی بعد دوباره امتحان کنید'), { status: res.statusCode }));
        if (res.statusCode !== 200) return reject(new Error('خطای GitHub: ' + res.statusCode));
        try { resolve(JSON.parse(data)); } catch (_) { reject(new Error('پاسخ GitHub قابل خواندن نیست')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('زمان اتصال به GitHub تمام شد')));
    req.on('error', e => reject(new Error(friendlyNetError(e))));
  });
}
function friendlyNetError(e) {
  const t = String((e && (e.code || e.message)) || e);
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|INTERNET_DISCONNECTED|timed out|زمان/i.test(t)) return 'اتصال اینترنت برقرار نیست یا GitHub در دسترس نیست';
  return (e && e.message) || 'خطای ناشناخته';
}

function normalizeReleases(list) {
  return (Array.isArray(list) ? list : []).filter(r => r && !r.draft).map(r => ({
    tag: r.tag_name, version: String(r.tag_name || '').replace(/^v/i, ''), name: r.name || r.tag_name,
    date: r.published_at || r.created_at || '', prerelease: !!r.prerelease, notes: String(r.body || '').trim(), url: r.html_url || ''
  }));
}

async function fetchReleases(repo) {
  if (!repo.configured) throw new Error('آدرس مخزن GitHub هنوز در package.json تنظیم نشده است');
  const list = await getJson({
    hostname: 'api.github.com', path: `/repos/${repo.owner}/${repo.repo}/releases?per_page=20`, timeout: 12000,
    headers: { 'User-Agent': 'HadiEditor', Accept: 'application/vnd.github+json' }
  });
  return normalizeReleases(list);
}

// ---------- the updater (needs Electron) ----------
class Updater {
  // deps: { app, repo, store, send(channel, payload) }
  constructor(deps) {
    this.app = deps.app; this.repo = deps.repo; this.store = deps.store; this.send = deps.send;
    this.state = { status: 'idle' };
    this.manual = false;
    this.timer = null;
    this.au = null;
    this.enabled = this.app.isPackaged && this.repo.configured;
    this.reason = !this.app.isPackaged ? 'dev' : !this.repo.configured ? 'no-repo' : '';
  }

  set(state) { this.state = Object.assign({ status: state.status }, state); this.send('hadi:update', this.state); return this.state; }

  init() {
    if (!this.enabled) { this.set({ status: 'disabled', reason: this.reason }); return; }
    const { autoUpdater } = require('electron-updater');
    this.au = autoUpdater;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;
    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking' }));
    autoUpdater.on('update-available', info => {
      const silent = !this.manual && this.store.values.skippedVersion === info.version;
      this.set({ status: 'available', version: info.version, notes: notesToText(info.releaseNotes), date: info.releaseDate || '', silent });
    });
    autoUpdater.on('update-not-available', () => this.set({ status: 'none', manual: this.manual }));
    autoUpdater.on('download-progress', p => this.set({ status: 'downloading', version: this.state.version, percent: Math.round(p.percent || 0), speed: p.bytesPerSecond || 0, transferred: p.transferred || 0, total: p.total || 0 }));
    autoUpdater.on('update-downloaded', info => this.set({ status: 'downloaded', version: info.version }));
    autoUpdater.on('error', e => this.set({ status: 'error', message: friendlyNetError(e), manual: this.manual }));
    this.schedule();
    setTimeout(() => { if (this.store.values.autoCheckUpdates) this.check(false); }, 6000);
  }

  schedule() {
    clearInterval(this.timer);
    this.timer = setInterval(() => { if (this.store.values.autoCheckUpdates && ['idle', 'none', 'error'].includes(this.state.status)) this.check(false); }, 6 * 3600 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  async check(manual) {
    if (!this.enabled) return this.set({ status: 'disabled', reason: this.reason });
    if (['checking', 'downloading', 'downloaded'].includes(this.state.status)) return this.state;
    this.manual = !!manual;
    try { await this.au.checkForUpdates(); } catch (e) { this.set({ status: 'error', message: friendlyNetError(e), manual: this.manual }); }
    return this.state;
  }
  async download() {
    if (!this.enabled || this.state.status !== 'available') return this.state;
    this.set({ status: 'downloading', version: this.state.version, percent: 0 });
    try { await this.au.downloadUpdate(); } catch (e) { this.set({ status: 'error', message: friendlyNetError(e), manual: true }); }
    return this.state;
  }
  install() {
    if (this.enabled && this.state.status === 'downloaded') this.au.quitAndInstall(false, true);
  }
  skip(version) { this.store.values.skippedVersion = String(version || ''); try { this.store.save(); } catch (_) {} }
}

module.exports = { Updater, parseRepo, fetchReleases, normalizeReleases, cmpVersion, htmlToText, notesToText, friendlyNetError, PLACEHOLDER };
