'use strict';
// HadiEditor - Electron main process.
const { app, BrowserWindow, Menu, dialog, shell, ipcMain, session } = require('electron');
const path = require('path');
const crypto = require('crypto');
const pkg = require('../../package.json');
const { SettingsStore } = require('./settings');
const { HadiServer } = require('./server');
const { Updater, parseRepo, fetchReleases } = require('./updater');

if (process.env.HADI_USER_DATA) app.setPath('userData', process.env.HADI_USER_DATA);   // used by tests
app.setAppUserModelId('com.hadi.hadieditor');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const repo = parseRepo(pkg);
let mainWin = null, previewWin = null, server = null, store = null, updater = null;

const appInfo = () => ({ name: 'HadiEditor', version: pkg.version, packaged: app.isPackaged, platform: process.platform, repo, updatesEnabled: updater ? updater.enabled : false });

function sendToWindow(channel, payload) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload);
}

// ---------- windows ----------
function createWindow() {
  const saved = store.values.window || {};
  mainWin = new BrowserWindow({
    width: saved.width || 1400, height: saved.height || 880, x: saved.x, y: saved.y, minWidth: 900, minHeight: 600,
    show: false, autoHideMenuBar: true, backgroundColor: '#eef3f2', title: 'HadiEditor', icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  if (saved.maximized) mainWin.maximize();
  mainWin.once('ready-to-show', () => mainWin.show());

  const keepBounds = () => {
    if (mainWin.isDestroyed() || mainWin.isMinimized()) return;
    const maximized = mainWin.isMaximized();
    store.setWindow(Object.assign({}, maximized ? (store.values.window || {}) : mainWin.getBounds(), { maximized }));
  };
  let t; const later = () => { clearTimeout(t); t = setTimeout(keepBounds, 600); };
  mainWin.on('resize', later); mainWin.on('move', later); mainWin.on('close', keepBounds);

  // unsaved page: the editor UI sets a beforeunload guard; turn it into a native question
  mainWin.webContents.on('will-prevent-unload', e => {
    const choice = dialog.showMessageBoxSync(mainWin, {
      type: 'question', buttons: ['ماندن و ذخیره', 'خروج بدون ذخیره'], defaultId: 0, cancelId: 0,
      title: 'HadiEditor', message: 'تغییرات ذخیره‌نشده از بین می‌رود.', detail: 'می‌خواهید همچنان خارج شوید؟'
    });
    if (choice === 1) e.preventDefault();       // ignore the guard -> close/reload
  });

  const origin = new URL(server.editorUrl).origin;
  mainWin.webContents.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
  mainWin.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); openExternalSafe(url); } });
  mainWin.on('closed', () => { mainWin = null; });
  mainWin.loadURL(server.editorUrl + '/');
}

function openExternalSafe(url) {
  try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.toString()); } catch (_) {}
}

function openPreview(url) {
  let u; try { u = new URL(url); } catch (_) { return; }
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.port !== String(server.previewState.port)) return;   // only the built-in site server
  if (store.values.previewTarget !== 'window') return openExternalSafe(u.toString());
  if (previewWin && !previewWin.isDestroyed()) { previewWin.loadURL(u.toString()); previewWin.focus(); return; }
  previewWin = new BrowserWindow({
    width: 1100, height: 800, autoHideMenuBar: true, title: 'پیش‌نمایش هادیستا', icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  previewWin.webContents.setWindowOpenHandler(({ url: x }) => { openExternalSafe(x); return { action: 'deny' }; });
  previewWin.on('closed', () => { previewWin = null; });
  previewWin.loadURL(u.toString());
}

function buildMenu() {
  const act = action => () => sendToWindow('hadi:menu', { action });
  const tpl = [
    { label: 'برنامه', submenu: [
      { label: 'تنظیمات…', accelerator: 'CommandOrControl+,', click: act('settings') },
      { label: 'بررسی به‌روزرسانی…', click: act('check-updates') },
      { type: 'separator' }, { role: 'quit', label: 'خروج' }
    ] },
    { label: 'نمایش', submenu: [
      { role: 'resetZoom', label: 'اندازه‌ی عادی' }, { role: 'zoomIn', label: 'بزرگ‌نمایی' }, { role: 'zoomOut', label: 'کوچک‌نمایی' },
      { type: 'separator' }, { role: 'togglefullscreen', label: 'تمام‌صفحه' }, { role: 'toggleDevTools', label: 'ابزار توسعه‌دهنده' }
    ] },
    { label: 'راهنما', submenu: [
      { label: 'صفحه‌ی پروژه در GitHub', enabled: repo.configured, click: () => openExternalSafe(`https://github.com/${repo.owner}/${repo.repo}`) },
      { label: 'نسخه‌ها و تغییرات', click: act('versions') }
    ] }
  ];
  if (process.platform === 'darwin') tpl.splice(1, 0, { role: 'editMenu' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

// ---------- IPC (only from our own window) ----------
function guard(handler) {
  return async (e, ...args) => {
    if (!mainWin || e.sender !== mainWin.webContents) throw new Error('not allowed');
    return handler(e, ...args);
  };
}
function registerIpc() {
  ipcMain.handle('hadi:appInfo', guard(() => appInfo()));
  ipcMain.handle('hadi:pickFolder', guard(async (_e, o) => {
    const r = await dialog.showOpenDialog(mainWin, {
      title: String(o.title || 'انتخاب پوشه'), defaultPath: o.defaultPath && path.isAbsolute(o.defaultPath) ? o.defaultPath : undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  }));
  ipcMain.handle('hadi:openPath', guard(async (_e, p) => (path.isAbsolute(p) ? shell.openPath(p) : 'invalid path')));
  ipcMain.handle('hadi:showInFolder', guard((_e, p) => { if (path.isAbsolute(p)) shell.showItemInFolder(p); }));
  ipcMain.handle('hadi:openExternal', guard((_e, url) => openExternalSafe(url)));
  ipcMain.handle('hadi:openPreview', guard((_e, url) => openPreview(url)));
  ipcMain.handle('hadi:releases', guard(async () => {
    try { return { ok: true, releases: await fetchReleases(repo), repo }; }
    catch (e) { return { ok: false, error: e.message, repo }; }
  }));
  ipcMain.handle('hadi:update:state', guard(() => updater.state));
  ipcMain.handle('hadi:update:check', guard(() => updater.check(true)));
  ipcMain.handle('hadi:update:download', guard(() => updater.download()));
  ipcMain.handle('hadi:update:install', guard(() => updater.install()));
  ipcMain.handle('hadi:update:skip', guard((_e, v) => updater.skip(v)));
}

// ---------- start ----------
app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });
app.on('window-all-closed', () => app.quit());

app.whenReady().then(async () => {
  const userData = app.getPath('userData');
  const docs = path.join(app.getPath('documents'), 'HadiEditor');
  store = new SettingsStore(path.join(userData, 'settings.json'), {
    backupDir: path.join(docs, 'Backups'), outputDir: path.join(docs, 'Output'), stateDir: path.join(userData, 'data')
  });
  const token = crypto.randomBytes(24).toString('hex');
  server = new HadiServer({ store, rendererDir: path.join(__dirname, '../renderer'), token, appInfo });
  await server.start();

  // Electron adds the secret to every request to our own editor server (page, iframes, fetch, downloads)
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${server.editorUrl}/*`] }, (d, cb) => {
    d.requestHeaders['X-Hadi-Token'] = token; cb({ requestHeaders: d.requestHeaders });
  });

  updater = new Updater({ app, repo, store, send: sendToWindow });
  registerIpc();
  buildMenu();
  createWindow();
  updater.init();
}).catch(err => { dialog.showErrorBox('HadiEditor', String((err && err.stack) || err)); app.exit(1); });

process.on('uncaughtException', e => console.error('uncaught:', e));
