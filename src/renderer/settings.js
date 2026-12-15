/* HadiEditor - settings dialog + update popup */
(function () {
  'use strict';
  const UI = window.HadiUI;
  if (!UI) return;
  const { api, toast, esc, fa, native } = UI;
  const $ = (s, r) => (r || document).querySelector(s);
  const clone = o => JSON.parse(JSON.stringify(o));

  let data = null;            // last payload of GET /api/settings
  let draft = {};             // values being edited
  let tab = 'folders';
  let releases = null;        // { ok, releases, error, repo } | 'loading'
  let upd = { status: 'idle' };
  let appVersion = '';
  let manualCheck = false, userDownload = false;

  const KEYS_ORDER = ['siteDir', 'backupDir', 'outputDir', 'stateDir', 'exportName', 'maxBackups', 'versionBump', 'changesPerStep', 'previewEnabled', 'previewPort', 'previewNetwork', 'previewTarget', 'autoCheckUpdates'];
  const SITE_KEYS = ['siteDir', 'backupDir', 'outputDir', 'stateDir'];

  // ---------- markup ----------
  const dlg = document.createElement('dialog');
  dlg.id = 'dlg-settings';
  dlg.innerHTML = `
    <div class="set-head"><h2>تنظیمات HadiEditor</h2><button class="btn icon" id="set-close" title="بستن">✕</button></div>
    <div id="set-msgs" style="padding:0 18px"></div>
    <div class="set-main">
      <nav class="set-tabs">
        <button data-tab="folders">پوشه‌ها و پشتیبان</button>
        <button data-tab="version">نسخه‌ی سایت</button>
        <button data-tab="preview">پیش‌نمایش (سرور محلی)</button>
        <button data-tab="versions">نسخه‌ها و به‌روزرسانی<span class="dot" id="upd-dot" hidden></span></button>
      </nav>
      <div class="set-body" id="set-body"></div>
    </div>
    <div class="set-foot">
      <span class="note" id="set-note"></span><span class="spacer"></span>
      <button class="btn btn-primary" id="set-save">ذخیره‌ی تنظیمات</button>
      <button class="btn" id="set-cancel">بستن</button>
    </div>`;
  document.body.appendChild(dlg);

  const pop = document.createElement('dialog');
  pop.id = 'dlg-update';
  document.body.appendChild(pop);

  // ---------- data ----------
  async function load() { data = await api('GET', '/api/settings'); draft = clone(data.settings); }
  const changedKeys = () => KEYS_ORDER.filter(k => draft[k] !== data.settings[k]);
  function refreshFoot() {
    const n = changedKeys().length;
    $('#set-save').disabled = !n;
    $('#set-note').textContent = n ? `${fa(n)} تغییر ذخیره‌نشده` : '';
  }
  function msgs(list) {
    $('#set-msgs').innerHTML = list.map(m => `<p class="set-msg ${m.kind}">${esc(m.text)}</p>`).join('');
  }

  // ---------- tabs ----------
  function folderRow(k, label, hint, canReset) {
    const def = data.defaultDirs[k] || '';
    return `<h3>${label}</h3><p class="hint">${hint}</p>
      <div class="frow">
        <input type="text" data-k="${k}" value="${esc(draft[k] || '')}" placeholder="${esc(def || 'هنوز انتخاب نشده')}" spellcheck="false">
        <div class="btns"><button class="btn" data-pick="${k}">انتخاب…</button><button class="btn" data-open="${k}">باز کردن</button>${canReset ? `<button class="btn" data-reset="${k}" title="برگشت به پوشه‌ی پیش‌فرض">پیش‌فرض</button>` : ''}</div>
      </div>
      ${canReset && !draft[k] ? `<p class="f-eff">پیش‌فرض: <bdi dir="ltr">${esc(def)}</bdi></p>` : ''}`;
  }

  function tabFolders() {
    return `
      ${folderRow('siteDir', 'پوشه‌ی سایت هادیستا', 'پوشه‌ای که <code>index.html</code> مستقیم داخلش است. می‌تواند داخل Google Drive باشد (برنامه‌ی Google Drive for Desktop لازم است). برای دیدن سایت روی گوشی با Simple Web Server، فایل‌ها را روی گوشی «Available offline» کنید.', false)}
      ${folderRow('backupDir', 'پوشه‌ی پشتیبان', 'قبل از هر ذخیره، نسخه‌ی قبلی صفحه اینجا نگه داشته می‌شود (و صفحه‌های حذف‌شده در زیرپوشه‌ی <code>_deleted</code>). باید بیرون از پوشه‌ی سایت باشد.', true)}
      <div class="numrow">نگه داشتن <input type="number" min="1" max="500" data-k="maxBackups" value="${esc(draft.maxBackups)}"> نسخه‌ی پشتیبان برای هر صفحه</div>
      ${folderRow('outputDir', 'پوشه‌ی خروجی', 'دکمه‌ی «خروجی HTML» پوشه‌ی کامل سایت و فایل زیپ را اینجا می‌سازد. باید بیرون از پوشه‌ی سایت باشد.', true)}
      <div class="numrow">نام پوشه‌ی خروجی: <input type="text" data-k="exportName" value="${esc(draft.exportName)}" style="width:160px !important;direction:ltr" maxlength="40"></div>
      ${folderRow('stateDir', 'پوشه‌ی داده‌ی برنامه (بانک اطلاعات)', 'فایل <code>state.json</code> که شمارنده‌ی تغییرات برای افزایش نسخه‌ی سایت را نگه می‌دارد.', true)}
      <p class="hint" style="margin-top:14px">برای ادامه‌ی کار با پشتیبان‌ها و شمارنده‌ی نسخه‌ی قدیمی، همین پوشه‌ها را از نسخه‌ی قبلی انتخاب کنید (<code>backups</code> و <code>data</code>).</p>`;
  }

  function tabVersion() {
    const v = data.siteVersion;
    const stat = v ? `<div class="stat">
        <span>نسخه‌ی فعلی هادیستا: <b>${esc(v.label || '—')}</b></span>
        <span>شمارنده: <b>${fa(v.changes)} / ${fa(v.step)}</b></span>
        <span class="spacer" style="flex:1"></span>
        <button class="btn" id="reset-counter">صفر کردن شمارنده</button></div>
        ${v.label ? '' : '<p class="set-msg warn">در index.html برچسب نسخه (مثلاً <code>&lt;label&gt;ver 6.4&lt;/label&gt;</code> داخل footer) پیدا نشد.</p>'}`
      : '<p class="set-msg warn">ابتدا پوشه‌ی سایت را انتخاب کنید.</p>';
    return `
      <h3>افزایش خودکار نسخه‌ی سایت</h3>
      <p class="hint">با هر ذخیره‌ی واقعی (ذخیره‌ای که صفحه را تغییر بدهد) یک واحد به شمارنده اضافه می‌شود. وقتی شمارنده به عدد زیر برسد، برچسب <code>ver</code> در صفحه‌ی اصلی ۰٫۱ بالا می‌رود (مثلاً 6.4 ← 6.5 ... 6.9 ← 7.0؛ متنی مثل Beta دست‌نخورده می‌ماند).</p>
      <label class="chk"><input type="checkbox" data-k="versionBump" ${draft.versionBump ? 'checked' : ''}> افزایش خودکار نسخه فعال باشد</label>
      <div class="numrow">هر <input type="number" min="1" max="1000" data-k="changesPerStep" value="${esc(draft.changesPerStep)}"> ذخیره‌ی واقعی = ۰٫۱ افزایش نسخه</div>
      ${stat}`;
  }

  function tabPreview() {
    const pv = data.preview;
    const st = !pv.enabled ? '<span class="run-bad">● خاموش</span>'
      : pv.running ? `<span class="run-ok">● در حال اجرا روی پورت ${fa(pv.port)}${pv.network ? ' (شبکه هم)' : ' (فقط همین کامپیوتر)'}</span>`
      : `<span class="run-bad">● اجرا نشد: ${esc(pv.error || '')}</span>`;
    const row = x => `<div class="vrow"><span class="path" style="flex:1">${esc(x)}</span><button class="btn" data-copy="${esc(x)}">کپی</button></div>`;
    const urls = pv.running ? pv.urls.local.map(row).join('') + pv.urls.lan.map(row).join('') : '';
    return `
      <h3>سرور محلی سایت هادیستا</h3>
      <p class="hint">همین برنامه، پوشه‌ی سایت را مثل Simple Web Server سرو می‌کند؛ هر چه ذخیره کنید همان لحظه با Refresh دیده می‌شود. دکمه‌ی «پیش‌نمایش» بالای برنامه همین آدرس را باز می‌کند.</p>
      <label class="chk"><input type="checkbox" data-k="previewEnabled" ${draft.previewEnabled ? 'checked' : ''}> سرور پیش‌نمایش روشن باشد</label>
      <div class="numrow">پورت: <input type="number" min="1024" max="65535" data-k="previewPort" value="${esc(draft.previewPort)}"></div>
      <label class="chk"><input type="checkbox" data-k="previewNetwork" ${draft.previewNetwork ? 'checked' : ''}> اجازه‌ی دسترسی از شبکه (برای گوشی روی همان Wi-Fi)</label>
      <p class="hint">با این گزینه، هر کس روی همان Wi-Fi که آدرس را بداند می‌تواند سایت را ببیند. اولین بار ویندوز درباره‌ی Firewall می‌پرسد؛ برای <b>Private network</b> اجازه بدهید. خودِ ادیتور هرگز از شبکه باز نمی‌شود.</p>
      <label>پیش‌نمایش در:
        <select data-k="previewTarget">
          <option value="browser" ${draft.previewTarget === 'browser' ? 'selected' : ''}>مرورگر پیش‌فرض سیستم</option>
          <option value="window" ${draft.previewTarget === 'window' ? 'selected' : ''}>پنجره‌ی جداگانه‌ی برنامه</option>
        </select></label>
      <div class="stat">${st}</div>${urls}
      <p class="hint">اگر تغییرات بالا را ذخیره نکرده‌اید، وضعیت بالا مربوط به تنظیمات ذخیره‌شده است.</p>`;
  }

  const fmtDate = d => { try { return d ? new Date(d).toLocaleDateString('fa-IR') : ''; } catch (_) { return ''; } };
  const cmp = (a, b) => {
    const p = v => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
    const x = p(a), y = p(b);
    for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
    return 0;
  };

  function updStatusText() {
    const u = upd;
    switch (u.status) {
      case 'disabled': return u.reason === 'dev' ? 'در حالت توسعه (npm start) به‌روزرسانی خودکار غیرفعال است.'
        : u.reason === 'no-repo' ? 'آدرس مخزن GitHub هنوز در package.json تنظیم نشده است.' : 'به‌روزرسانی غیرفعال است.';
      case 'checking': return 'در حال بررسی…';
      case 'available': return `نسخه‌ی جدید v${u.version} آماده‌ی دانلود است.`;
      case 'none': return 'شما از آخرین نسخه استفاده می‌کنید ✓';
      case 'downloading': return `در حال دانلود v${u.version}… ${fa(u.percent || 0)}٪`;
      case 'downloaded': return `v${u.version} دانلود شد و آماده‌ی نصب است.`;
      case 'error': return 'خطا: ' + (u.message || '');
      default: return 'هنوز بررسی نشده است.';
    }
  }
  function updButton() {
    if (upd.status === 'available') return '<button class="btn btn-primary" data-upd="show">مشاهده و دانلود</button>';
    if (upd.status === 'downloading') return '<button class="btn" data-upd="show">نمایش پیشرفت</button>';
    if (upd.status === 'downloaded') return '<button class="btn btn-primary" data-upd="install">راه‌اندازی مجدد و نصب</button>';
    return `<button class="btn btn-primary" data-upd="check" ${upd.status === 'checking' ? 'disabled' : ''}>بررسی به‌روزرسانی</button>`;
  }

  function releasesHtml() {
    if (releases === 'loading') return '<p class="hint">در حال دریافت فهرست نسخه‌ها از GitHub…</p>';
    if (!releases) return '';
    if (!releases.ok) return `<p class="set-msg err">${esc(releases.error)}</p>`;
    if (!releases.releases.length) return '<p class="hint">هنوز نسخه‌ای در GitHub منتشر نشده است.</p>';
    return releases.releases.map((r, i) => {
      const c = cmp(r.version, appVersion);
      return `<details class="rel" ${i === 0 ? 'open' : ''}>
        <summary><b>v${esc(r.version)}</b>
          ${c === 0 ? '<span class="pill cur">نسخه‌ی شما</span>' : c > 0 ? '<span class="pill new">جدیدتر</span>' : ''}
          ${r.prerelease ? '<span class="pill pre">پیش‌انتشار</span>' : ''}
          <span class="when">${esc(fmtDate(r.date))}</span></summary>
        <div class="notes">${r.notes ? esc(r.notes) : 'توضیحاتی برای این نسخه ثبت نشده است.'}</div>
        ${r.url ? `<p><button class="btn" data-ext="${esc(r.url)}">مشاهده در GitHub</button></p>` : ''}
      </details>`;
    }).join('');
  }

  function tabVersions() {
    return `
      <h3>نسخه‌ی برنامه</h3>
      <div class="stat"><span>HadiEditor <b>v${esc(appVersion || '—')}</b></span><span id="upd-text" style="flex:1">${esc(updStatusText())}</span><span id="upd-btn">${updButton()}</span></div>
      <label class="chk"><input type="checkbox" data-k="autoCheckUpdates" data-live="1" ${draft.autoCheckUpdates ? 'checked' : ''}> هنگام اجرای برنامه، خودکار به‌روزرسانی را بررسی کن</label>
      <h3 style="display:flex;align-items:center;gap:8px">آخرین نسخه‌ها <button class="btn" id="rel-refresh" style="margin-inline-start:auto">تازه‌سازی</button></h3>
      <p class="hint">فهرست نسخه‌های منتشرشده در GitHub و تغییرات هر کدام.</p>
      <div id="rel-list">${releasesHtml()}</div>`;
  }

  function render() {
    for (const b of dlg.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
    $('#set-body').innerHTML = ({ folders: tabFolders, version: tabVersion, preview: tabPreview, versions: tabVersions }[tab])();
    $('.set-foot').style.visibility = tab === 'versions' && !changedKeys().length ? 'hidden' : 'visible';
    refreshFoot();
  }
  function renderUpdateBits() {
    const t = $('#upd-text'); if (!t) return;
    t.textContent = updStatusText(); $('#upd-btn').innerHTML = updButton();
  }

  // ---------- events ----------
  dlg.addEventListener('click', async e => {
    const t = e.target;
    const tb = t.closest('[data-tab]');
    if (tb) { tab = tb.dataset.tab; render(); if (tab === 'versions') loadReleases(false); return; }
    if (t.closest('#set-close') || t.closest('#set-cancel')) return tryClose();
    if (t.closest('#set-save')) return save();

    const pk = t.closest('[data-pick]');
    if (pk) {
      const k = pk.dataset.pick;
      if (!native) { toast('انتخاب پوشه فقط در برنامه‌ی دسکتاپ ممکن است؛ مسیر را تایپ کنید.', true); return; }
      const dir = await native.pickFolder({ title: 'انتخاب پوشه', defaultPath: draft[k] || data.defaultDirs[k] || '' });
      if (dir) { draft[k] = dir; render(); }
      return;
    }
    const op = t.closest('[data-open]');
    if (op) {
      const k = op.dataset.open, p = draft[k] || data.defaultDirs[k];
      if (!native || !p) return;
      const err = await native.openPath(p);
      if (err) toast('پوشه باز نشد (شاید هنوز ساخته نشده): ' + err, true);
      return;
    }
    const rs = t.closest('[data-reset]');
    if (rs) { draft[rs.dataset.reset] = ''; render(); return; }
    const cp = t.closest('[data-copy]');
    if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copy); toast('کپی شد'); } catch (_) { toast(cp.dataset.copy); } return; }
    const ex = t.closest('[data-ext]');
    if (ex && native) { native.openExternal(ex.dataset.ext); return; }

    if (t.closest('#reset-counter')) {
      try { await api('POST', '/api/state/reset'); await load(); render(); await UI.loadTree(); toast('شمارنده صفر شد'); } catch (er) { toast(er.message, true); }
      return;
    }
    if (t.closest('#rel-refresh')) return loadReleases(true);
    const ub = t.closest('[data-upd]');
    if (ub) return updAction(ub.dataset.upd);
  });

  const onField = async e => {
    const el = e.target.closest('[data-k]'); if (!el) return;
    const k = el.dataset.k;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
    draft[k] = v;
    if (el.dataset.live && e.type === 'change') {          // applied immediately (no Save needed)
      try { const r = await api('PUT', '/api/settings', { [k]: v }); data = r; draft = clone(r.settings); } catch (er) { toast(er.message, true); }
      return;
    }
    refreshFoot();
  };
  dlg.addEventListener('input', onField);
  dlg.addEventListener('change', onField);
  dlg.addEventListener('cancel', e => { e.preventDefault(); tryClose(); });

  function tryClose() {
    if (changedKeys().length && !confirm('تغییرات ذخیره‌نشده از بین می‌رود. بسته شود؟')) return;
    dlg.close();
  }

  async function save() {
    const patch = {};
    for (const k of changedKeys()) patch[k] = draft[k];
    if (!Object.keys(patch).length) { toast('تغییری برای ذخیره نیست'); return; }
    const siteChanged = SITE_KEYS.some(k => k in patch);
    if (siteChanged && !UI.confirmLeave()) return;
    $('#set-save').disabled = true;
    try {
      const r = await api('PUT', '/api/settings', patch);
      data = r; draft = clone(r.settings);
      if ('siteDir' in patch) await UI.refreshAll();
      else { await UI.refreshInfo(); await UI.loadTree(); }
      const list = [{ kind: 'ok', text: 'تنظیمات ذخیره و اعمال شد ✓' }];
      for (const w of r.warnings || []) list.push({ kind: 'warn', text: w });
      if (r.preview.enabled && !r.preview.running) list.push({ kind: 'err', text: 'سرور پیش‌نمایش اجرا نشد: ' + r.preview.error });
      msgs(list);
      render();
    } catch (e) {
      msgs([{ kind: 'err', text: e.message }]);
      refreshFoot();
    }
  }

  // ---------- opening ----------
  async function open(t) {
    try { await load(); } catch (e) { toast(e.message, true); return; }
    if (native && !appVersion) { try { appVersion = (await native.appInfo()).version; } catch (_) {} }
    if (t) tab = t;
    msgs(data.siteError ? [{ kind: 'err', text: data.siteError }] : []);
    render();
    if (!dlg.open) dlg.showModal();
    if (tab === 'versions') loadReleases(false);
  }

  // choose the site folder straight from the welcome screen
  async function pickSite() {
    try {
      if (!native) return open('folders');
      const dir = await native.pickFolder({ title: 'انتخاب پوشه‌ی سایت هادیستا' });
      if (!dir) return;
      const r = await api('PUT', '/api/settings', { siteDir: dir });
      await UI.refreshAll();
      if (r.warnings && r.warnings.length) { await open('folders'); msgs(r.warnings.map(w => ({ kind: 'warn', text: w }))); }
      else toast('پوشه‌ی سایت تنظیم شد ✓');
    } catch (e) { toast(e.message, true); }
  }

  // ---------- releases ----------
  async function loadReleases(force) {
    if (!native) { releases = { ok: false, error: 'فهرست نسخه‌ها فقط در برنامه‌ی دسکتاپ نمایش داده می‌شود.' }; if (tab === 'versions') $('#rel-list').innerHTML = releasesHtml(); return; }
    if (releases && releases !== 'loading' && releases.ok && !force) return;
    releases = 'loading';
    if (tab === 'versions' && $('#rel-list')) $('#rel-list').innerHTML = releasesHtml();
    try { releases = await native.releases(); } catch (e) { releases = { ok: false, error: e.message }; }
    if (tab === 'versions' && $('#rel-list')) $('#rel-list').innerHTML = releasesHtml();
  }

  // ---------- updates ----------
  async function updAction(a) {
    if (!native) return;
    if (a === 'check') { manualCheck = true; upd = { status: 'checking' }; renderUpdateBits(); await native.updates.check(); }
    else if (a === 'show') showPopup();
    else if (a === 'install') installNow();
  }
  function installNow() {
    if (!UI.confirmLeave()) return;
    native.updates.install();
  }

  function popupHtml() {
    const u = upd;
    const head = t => `<h2>${t}</h2>`;
    const notes = u.notes ? esc(u.notes) : 'توضیحاتی برای این نسخه ثبت نشده است.';
    if (u.status === 'available') return head('نسخه‌ی جدید HadiEditor آماده است') +
      `<div class="vers"><span>v${esc(appVersion)}</span><span>←</span><b>v${esc(u.version)}</b></div>
       <p class="out-title">تغییرات این نسخه:</p><div class="notes">${notes}</div>
       <p class="out-title" style="margin-top:10px">به‌روزرسانی از GitHub دانلود می‌شود؛ تنظیمات و فایل‌های شما دست‌نخورده می‌مانند.</p>
       <div class="dlg-actions"><button class="btn btn-primary" data-pu="download">دانلود و نصب</button><button class="btn" data-pu="later">بعداً</button><button class="btn" data-pu="skip" title="تا نسخه‌ی بعدی دوباره پرسیده نمی‌شود">این نسخه را رد کن</button></div>`;
    if (u.status === 'downloading') return head('در حال دانلود به‌روزرسانی…') +
      `<div class="bar"><i style="width:${u.percent || 0}%"></i></div>
       <p class="out-title">${fa(u.percent || 0)}٪ ${u.total ? '· ' + fa((u.transferred / 1048576).toFixed(1)) + ' از ' + fa((u.total / 1048576).toFixed(1)) + ' مگابایت' : ''}</p>
       <div class="dlg-actions"><button class="btn" data-pu="later">پنهان کردن (دانلود ادامه دارد)</button></div>`;
    if (u.status === 'downloaded') return head('به‌روزرسانی آماده‌ی نصب است') +
      `<p>نسخه‌ی <b dir="ltr">v${esc(u.version)}</b> دانلود شد. برنامه بسته می‌شود، نصب انجام می‌شود و دوباره باز می‌شود.</p>
       <p class="out-title">اگر الان نمی‌خواهید، هنگام بسته شدن برنامه به‌صورت خودکار نصب می‌شود.</p>
       <div class="dlg-actions"><button class="btn btn-primary" data-pu="install">راه‌اندازی مجدد و نصب</button><button class="btn" data-pu="later">بعداً</button></div>`;
    if (u.status === 'error') return head('به‌روزرسانی انجام نشد') + `<p class="err">${esc(u.message || '')}</p><div class="dlg-actions"><button class="btn" data-pu="later">بستن</button></div>`;
    return head('به‌روزرسانی') + `<p>${esc(updStatusText())}</p><div class="dlg-actions"><button class="btn" data-pu="later">بستن</button></div>`;
  }
  function showPopup() { pop.innerHTML = popupHtml(); if (!pop.open) pop.showModal(); }
  pop.addEventListener('click', async e => {
    const b = e.target.closest('[data-pu]'); if (!b || !native) return;
    const a = b.dataset.pu;
    if (a === 'later') pop.close();
    else if (a === 'skip') { await native.updates.skip(upd.version); pop.close(); toast('این نسخه رد شد'); }
    else if (a === 'download') { userDownload = true; native.updates.download(); }
    else if (a === 'install') installNow();
  });

  function onUpdate(u) {
    upd = u;
    $('#upd-dot').hidden = !((u.status === 'available' && !u.silent) || u.status === 'downloaded');
    if (u.status === 'available' && !u.silent) showPopup();
    else if (u.status === 'downloading' || u.status === 'downloaded') { if (pop.open || userDownload) showPopup(); }
    else if (u.status === 'none' && manualCheck) { toast('شما از آخرین نسخه استفاده می‌کنید ✓'); }
    else if (u.status === 'error' && (manualCheck || userDownload)) { showPopup(); }
    else if (u.status === 'disabled' && manualCheck) { toast(updStatusText(), true); }
    if (['none', 'error', 'disabled', 'downloaded'].includes(u.status)) manualCheck = false;
    if (dlg.open && tab === 'versions') renderUpdateBits();
  }

  if (native) {
    native.appInfo().then(i => { appVersion = i.version; }).catch(() => {});
    native.updates.state().then(u => { upd = u; $('#upd-dot').hidden = !((u.status === 'available' && !u.silent) || u.status === 'downloaded'); }).catch(() => {});
    native.updates.onEvent(onUpdate);
    native.onMenu(({ action }) => {
      if (action === 'settings') open('folders');
      else if (action === 'versions') open('versions');
      else if (action === 'check-updates') { open('versions').then(() => updAction('check')); }
    });
  }

  window.HadiSettings = { open, pickSite };
})();
