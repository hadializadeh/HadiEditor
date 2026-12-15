'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { SettingsStore } = require('../src/main/settings');
const { HadiServer } = require('../src/main/server');
const { tmp, rm, makeSite, freePort, request } = require('./helpers');

const TOKEN = 'test-token';
async function boot({ withSite = true, patch = {} } = {}) {
  const root = tmp();
  const store = new SettingsStore(path.join(root, 'cfg', 'settings.json'), {
    backupDir: path.join(root, 'def', 'Backups'), outputDir: path.join(root, 'def', 'Output'), stateDir: path.join(root, 'def', 'data')
  });
  const site = makeSite(root);
  const previewPort = await freePort();
  store.update(Object.assign({ previewPort }, withSite ? { siteDir: site } : {}, patch));
  const srv = new HadiServer({ store, rendererDir: path.join(__dirname, '../src/renderer'), token: TOKEN, appInfo: () => ({ version: '9.9.9' }) });
  await srv.start();
  const api = (m, p, o = {}) => request(srv.editorPort, m, p, Object.assign({}, o, { headers: Object.assign({ 'x-hadi-token': TOKEN }, o.headers) }));
  const done = async () => { await srv.stop(); rm(root); };
  return { root, store, site, srv, api, previewPort, done };
}

test('editor server: refuses everything without the secret token, or with a foreign Host', async () => {
  const t = await boot();
  assert.equal((await request(t.srv.editorPort, 'GET', '/')).status, 403);
  assert.equal((await request(t.srv.editorPort, 'GET', '/api/info', { headers: { 'x-hadi-token': 'wrong' } })).status, 403);
  assert.equal((await request(t.srv.editorPort, 'GET', '/api/info', { headers: { 'x-hadi-token': TOKEN, host: 'evil.example:80' } })).status, 403);
  assert.equal((await t.api('PUT', '/api/page', { body: { file: 'page/a.html', html: 'x' }, headers: { origin: 'http://evil.example' } })).status, 403);
  const ok = await t.api('GET', '/api/info');
  assert.equal(ok.status, 200);
  assert.equal(ok.json().app.version, '9.9.9');
  await t.done();
});

test('editor server only listens on loopback', async () => {
  const t = await boot();
  assert.equal(t.srv.editor.address().address, '127.0.0.1');
  await t.done();
});

test('serves the app, static files, CSP and the canvas', async () => {
  const t = await boot();
  const home = await t.api('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.text, /settings\.js/);
  assert.ok(home.headers['content-security-policy']);
  assert.equal((await t.api('GET', '/static/app.js')).status, 200);
  assert.equal((await t.api('GET', '/static/../main/main.js')).status, 404);
  assert.equal((await t.api('GET', '/static/%2e%2e/main/main.js')).status, 404);
  const canvas = await t.api('GET', '/canvas?file=page/a.html&theme=dark');
  assert.equal(canvas.status, 200);
  assert.match(canvas.text, /<base href="\/site\/page\/">/);
  assert.match(canvas.text, /data-theme="dark"/);
  assert.equal((await t.api('GET', '/site/source/Style.css')).text, 'body{color:red}');
  await t.done();
});

test('no site chosen: page APIs answer 409 no-site, settings still work', async () => {
  const t = await boot({ withSite: false });
  const info = (await t.api('GET', '/api/info')).json();
  assert.equal(info.hasSite, false);
  const tree = await t.api('GET', '/api/tree');
  assert.equal(tree.status, 409);
  assert.equal(tree.json().code, 'no-site');
  assert.equal((await t.api('GET', '/canvas?file=index.html')).status, 409);
  assert.equal((await t.api('GET', '/api/settings')).status, 200);
  // choose the site through the settings API
  const r = await t.api('PUT', '/api/settings', { body: { siteDir: t.site } });
  assert.equal(r.status, 200);
  assert.equal((await t.api('GET', '/api/tree')).json().pages.length, 2);
  await t.done();
});

test('settings API validates and applies; the site folder can be switched at runtime', async () => {
  const t = await boot();
  const bad = await t.api('PUT', '/api/settings', { body: { changesPerStep: -1 } });
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /تعداد تغییر/);
  const bk = path.join(t.root, 'mybk');
  const ok = await t.api('PUT', '/api/settings', { body: { backupDir: bk, changesPerStep: 2 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json().effective.backupDir, bk);
  // saving a page now backs up into the new folder and the counter step is 2
  await t.api('PUT', '/api/page', { body: { file: 'page/a.html', html: '<h1> A </h1>\n<small><li><span>1</span></li></small>\n' } });
  const w = await t.api('PUT', '/api/page', { body: { file: 'page/a.html', html: '<h1> A </h1>\n<small><li><span>2</span></li></small>\n' } });
  assert.equal(w.json().bumped, true);
  assert.ok(fs.existsSync(path.join(bk, 'page__a.html')));
  // second site
  const other = path.join(t.root, 'other'); fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'index.html'), '<body><h1>other</h1></body>');
  await t.api('PUT', '/api/settings', { body: { siteDir: other } });
  assert.deepEqual((await t.api('GET', '/api/tree')).json().pages.map(p => p.file), ['index.html']);
  // the window bounds can not be set through the API
  await t.api('PUT', '/api/settings', { body: { window: { width: 1 } } });
  assert.equal(t.store.values.window, null);
  await t.done();
});

test('state counter reset endpoint', async () => {
  const t = await boot();
  await t.api('PUT', '/api/page', { body: { file: 'page/a.html', html: '<h1> A </h1>\n<small><li><span>x</span></li></small>\n' } });
  assert.equal((await t.api('GET', '/api/info')).json().version.changes, 1);
  assert.equal((await t.api('POST', '/api/state/reset')).json().version.changes, 0);
  await t.done();
});

test('preview server: serves the site, injects search into the home page, hides dot-folders', async () => {
  const t = await boot();
  const get = p => request(t.previewPort, 'GET', p);
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /<script src="\/__hadi\/search\.js"><\/script><\/body>/);
  assert.equal((await get('/page/a.html')).status, 200);
  assert.equal((await get('/SOURCE/style.css')).text, 'body{color:red}');       // case-insensitive like the real site expects
  assert.equal((await get('/.git/config')).status, 404);
  assert.equal((await get('/%2e%2e/%2e%2e/etc/passwd')).status, 404);
  assert.equal((await get('/__hadi/search?q=%D8%B3%D9%84%D8%A7%D9%85')).json().total, 1);
  assert.equal((await request(t.previewPort, 'POST', '/')).status, 405);
  // never reachable through the editor port's token-less access either
  assert.equal((await request(t.srv.editorPort, 'GET', '/site/index.html')).status, 403);
  await t.done();
});

test('preview server: local only by default, network / port / off are applied from settings', async () => {
  const t = await boot();
  assert.equal(t.srv.preview.address().address, '127.0.0.1');
  assert.deepEqual(t.srv.previewUrls().lan, []);
  await t.api('PUT', '/api/settings', { body: { previewNetwork: true } });
  assert.equal(t.srv.preview.address().address, '0.0.0.0');
  const p2 = await freePort();
  await t.api('PUT', '/api/settings', { body: { previewPort: p2 } });
  assert.equal((await request(p2, 'GET', '/page/a.html')).status, 200);
  await t.api('PUT', '/api/settings', { body: { previewEnabled: false } });
  const info = (await t.api('GET', '/api/info')).json();
  assert.equal(info.preview.running, false);
  await assert.rejects(request(p2, 'GET', '/'));
  await t.done();
});

test('preview server: a busy port is reported, not fatal', async () => {
  const t = await boot();
  const blocker = http.createServer().listen(0, '127.0.0.1');
  await new Promise(r => blocker.once('listening', r));
  const busy = blocker.address().port;
  const r = await t.api('PUT', '/api/settings', { body: { previewPort: busy } });
  assert.equal(r.status, 200);
  assert.equal(r.json().preview.running, false);
  assert.match(r.json().preview.error, /در حال استفاده/);
  assert.equal((await t.api('GET', '/api/tree')).status, 200);               // the editor itself keeps working
  blocker.close();
  await t.done();
});

test('upload: type and size limits, file lands in site/File', async () => {
  const t = await boot();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const bad = await t.api('POST', '/api/upload', { raw: 'x', headers: { 'content-type': 'text/plain' } });
  assert.equal(bad.status, 415);
  const ok = await request(t.srv.editorPort, 'POST', '/api/upload', { raw: png, headers: { 'x-hadi-token': TOKEN, 'content-type': 'image/png' } });
  assert.equal(ok.status, 200);
  assert.match(ok.json().url, /^\/File\/img-.*\.png$/);
  assert.ok(fs.existsSync(path.join(t.site, 'File', ok.json().name)));
  await t.api('PUT', '/api/settings', { body: { maxUploadMB: 1 } });
  const big = await request(t.srv.editorPort, 'POST', '/api/upload', { raw: Buffer.alloc(1.5 * 1024 * 1024), headers: { 'x-hadi-token': TOKEN, 'content-type': 'image/png' } });
  assert.equal(big.status, 413);
  assert.equal(fs.readdirSync(path.join(t.site, 'File')).length, 1, 'the oversize file was removed');
  await t.done();
});
