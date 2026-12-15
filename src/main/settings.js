'use strict';
// App settings: stored as JSON in the Electron userData folder (never inside the site folder, so it is not synced/served).
const fs = require('fs');
const path = require('path');

const DEFAULTS = Object.freeze({
  siteDir: '',            // the Hadista site folder (e.g. a folder inside Google Drive). Empty = not chosen yet
  backupDir: '',          // '' = default location
  outputDir: '',          // '' = default location
  stateDir: '',           // folder of state.json (the change counter). '' = default location
  exportName: 'Hadista',
  maxBackups: 30,         // backups kept per page
  versionBump: true,      // raise the site's "ver" label automatically
  changesPerStep: 20,     // real saves needed for +0.1
  maxUploadMB: 50,
  previewEnabled: true,   // built-in local server that serves the site (replaces Simple Web Server on the PC)
  previewPort: 3101,
  previewNetwork: false,  // false = this PC only, true = also phones on the same Wi-Fi
  previewTarget: 'browser', // browser | window
  autoCheckUpdates: true,
  skippedVersion: '',
  window: null
});

const PATH_KEYS = ['siteDir', 'backupDir', 'outputDir', 'stateDir'];
const win = process.platform === 'win32';
const norm = p => { const r = path.resolve(p); return win ? r.toLowerCase() : r; };
// is `child` the same as, or inside, `parent`?
function isInside(child, parent) {
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}
const fail = msg => Object.assign(new Error(msg), { status: 400 });

class SettingsStore {
  // defaultDirs: { backupDir, outputDir, stateDir } absolute paths used while the setting is empty
  constructor(file, defaultDirs) {
    this.file = file;
    this.defaultDirs = defaultDirs;
    this.values = Object.assign({}, DEFAULTS);
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''));
      const { clean } = this.check(raw, { strictPaths: false });
      this.values = Object.assign({}, DEFAULTS, clean, raw.window ? { window: raw.window } : {});
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('settings file ignored:', e.message);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.values, null, 2));
    fs.renameSync(tmp, this.file);
  }

  // settings with empty folders replaced by the default locations
  effective(v = this.values) {
    const e = Object.assign({}, v);
    for (const k of ['backupDir', 'outputDir', 'stateDir']) e[k] = v[k] || this.defaultDirs[k];
    return e;
  }

  // Validate a (partial) change. Returns { clean, warnings }; throws a 400 error with a Persian message on invalid input.
  // strictPaths=false (used when loading): folders are not touched on disk.
  check(patch, { strictPaths = true, base = this.values } = {}) {
    const clean = {}, warnings = [];
    const has = k => Object.prototype.hasOwnProperty.call(patch, k);
    const int = (k, min, max, label) => {
      if (!has(k)) return;
      const n = Number(patch[k]);
      if (!Number.isInteger(n) || n < min || n > max) throw fail(`${label} باید یک عدد صحیح بین ${min} و ${max} باشد`);
      clean[k] = n;
    };
    const bool = k => { if (has(k)) clean[k] = !!patch[k]; };

    int('changesPerStep', 1, 1000, 'تعداد تغییر برای افزایش نسخه');
    int('maxBackups', 1, 500, 'تعداد نسخه‌ی پشتیبان');
    int('maxUploadMB', 1, 500, 'حداکثر حجم تصویر');
    int('previewPort', 1024, 65535, 'پورت پیش‌نمایش');
    bool('versionBump'); bool('previewEnabled'); bool('previewNetwork'); bool('autoCheckUpdates');
    if (has('previewTarget')) {
      if (!['browser', 'window'].includes(patch.previewTarget)) throw fail('گزینه‌ی باز کردن پیش‌نمایش نامعتبر است');
      clean.previewTarget = patch.previewTarget;
    }
    if (has('exportName')) {
      const n = String(patch.exportName || '').trim();
      if (!/^[A-Za-z0-9_\- ]{1,40}$/.test(n)) throw fail('نام پوشه‌ی خروجی فقط می‌تواند انگلیسی (حروف، عدد، فاصله، - و _) و حداکثر ۴۰ حرف باشد');
      clean.exportName = n;
    }
    if (has('skippedVersion')) clean.skippedVersion = String(patch.skippedVersion || '').slice(0, 40);

    for (const k of PATH_KEYS) {
      if (!has(k)) continue;
      const v = String(patch[k] || '').trim();
      if (v && !path.isAbsolute(v)) throw fail('مسیر پوشه باید کامل (absolute) باشد');
      clean[k] = v ? path.resolve(v) : '';
    }
    if (!strictPaths) return { clean, warnings };

    const next = Object.assign({}, base, clean);
    const eff = this.effective(next);
    const label = { siteDir: 'پوشه‌ی سایت', backupDir: 'پوشه‌ی پشتیبان', outputDir: 'پوشه‌ی خروجی', stateDir: 'پوشه‌ی داده' };

    if (clean.siteDir) {
      let st; try { st = fs.statSync(clean.siteDir); } catch (_) { throw fail('پوشه‌ی سایت پیدا نشد: ' + clean.siteDir); }
      if (!st.isDirectory()) throw fail('مسیر سایت یک پوشه نیست');
      try { fs.accessSync(clean.siteDir, fs.constants.R_OK | fs.constants.W_OK); }
      catch (_) { throw fail('دسترسی خواندن/نوشتن به پوشه‌ی سایت وجود ندارد'); }
      if (!fs.existsSync(path.join(clean.siteDir, 'index.html'))) warnings.push('در پوشه‌ی سایت فایل index.html پیدا نشد. مطمئن شوید پوشه‌ی درست را انتخاب کرده‌اید (همان که index.html مستقیم داخلش است).');
    }
    for (const k of ['backupDir', 'outputDir', 'stateDir']) {
      if (!clean[k] && !(k in clean)) continue;
      try { fs.mkdirSync(eff[k], { recursive: true }); fs.accessSync(eff[k], fs.constants.W_OK); }
      catch (_) { throw fail(`${label[k]} ساخته نشد یا قابل نوشتن نیست: ${eff[k]}`); }
    }
    // backups / output must never live inside the site (they would be synced to Drive and served on the phone), and vice versa
    if (next.siteDir) {
      for (const k of ['backupDir', 'outputDir']) {
        if (isInside(eff[k], next.siteDir)) throw fail(`${label[k]} نباید داخل پوشه‌ی سایت باشد (روی گوگل درایو آپلود و روی گوشی نمایش داده می‌شود)`);
        if (isInside(next.siteDir, eff[k])) throw fail(`پوشه‌ی سایت نباید داخل ${label[k]} باشد`);
      }
      if (isInside(eff.stateDir, next.siteDir)) warnings.push('پوشه‌ی داده داخل پوشه‌ی سایت است؛ فایل state.json هم با سایت همگام و سرو می‌شود. بهتر است بیرون از آن باشد.');
    }
    if (isInside(eff.backupDir, eff.outputDir) || isInside(eff.outputDir, eff.backupDir)) throw fail('پوشه‌ی پشتیبان و پوشه‌ی خروجی نباید داخل هم باشند');
    return { clean, warnings };
  }

  update(patch) {
    const { clean, warnings } = this.check(patch);
    this.values = Object.assign({}, this.values, clean);
    this.save();
    return { warnings };
  }

  setWindow(bounds) { this.values.window = bounds; try { this.save(); } catch (_) {} }
}

module.exports = { SettingsStore, DEFAULTS, isInside };
