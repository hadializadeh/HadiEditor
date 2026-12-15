'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SettingsStore, DEFAULTS } = require('../src/main/settings');
const { tmp, rm, makeSite } = require('./helpers');

function setup() {
  const root = tmp();
  const store = new SettingsStore(path.join(root, 'cfg', 'settings.json'), {
    backupDir: path.join(root, 'def', 'Backups'), outputDir: path.join(root, 'def', 'Output'), stateDir: path.join(root, 'def', 'data')
  });
  return { root, store, site: makeSite(root) };
}

test('defaults: nothing chosen yet, folders fall back to the default locations', () => {
  const { root, store } = setup();
  assert.equal(store.values.siteDir, '');
  assert.equal(store.values.changesPerStep, DEFAULTS.changesPerStep);
  const e = store.effective();
  assert.equal(e.backupDir, path.join(root, 'def', 'Backups'));
  assert.equal(e.stateDir, path.join(root, 'def', 'data'));
  rm(root);
});

test('saving writes the file and a new store reads it back', () => {
  const { root, store, site } = setup();
  const r = store.update({ siteDir: site, changesPerStep: 40, previewPort: 4000, previewNetwork: true });
  assert.deepEqual(r.warnings, []);
  const again = new SettingsStore(store.file, store.defaultDirs);
  assert.equal(again.values.siteDir, site);
  assert.equal(again.values.changesPerStep, 40);
  assert.equal(again.values.previewNetwork, true);
  assert.ok(!fs.existsSync(store.file + '.tmp'));
  rm(root);
});

test('rejects invalid numbers and values with a Persian message', () => {
  const { root, store } = setup();
  for (const bad of [{ changesPerStep: 0 }, { changesPerStep: 1.5 }, { changesPerStep: 'abc' }, { maxBackups: 9999 }, { previewPort: 80 }, { previewPort: 70000 }, { previewTarget: 'x' }, { exportName: '../x' }, { exportName: '' }]) {
    assert.throws(() => store.update(bad), e => e.status === 400 && /[\u0600-\u06FF]/.test(e.message), JSON.stringify(bad));
  }
  rm(root);
});

test('site folder must exist, be a folder and be absolute', () => {
  const { root, store, site } = setup();
  assert.throws(() => store.update({ siteDir: 'relative/path' }), /کامل/);
  assert.throws(() => store.update({ siteDir: path.join(root, 'nope') }), /پیدا نشد/);
  assert.throws(() => store.update({ siteDir: path.join(site, 'index.html') }), /پوشه نیست/);
  rm(root);
});

test('warns when the folder has no index.html', () => {
  const { root, store } = setup();
  const empty = path.join(root, 'empty'); fs.mkdirSync(empty);
  const { warnings } = store.update({ siteDir: empty });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /index\.html/);
  rm(root);
});

test('backup/output folders may not be inside the site (Drive would sync and serve them) nor contain it', () => {
  const { root, store, site } = setup();
  store.update({ siteDir: site });
  assert.throws(() => store.update({ backupDir: path.join(site, 'backups') }), /داخل پوشه‌ی سایت/);
  assert.throws(() => store.update({ outputDir: path.join(site, 'page') }), /داخل پوشه‌ی سایت/);
  assert.throws(() => store.update({ backupDir: root }), /سایت نباید داخل/);
  assert.throws(() => store.update({ backupDir: path.join(root, 'x'), outputDir: path.join(root, 'x', 'y') }), /داخل هم/);
  // nothing from the failed attempts was stored
  assert.equal(store.values.backupDir, '');
  rm(root);
});

test('custom backup / output / state folders are created and used', () => {
  const { root, store, site } = setup();
  const b = path.join(root, 'my backups'), o = path.join(root, 'my out'), s = path.join(root, 'my state');
  store.update({ siteDir: site, backupDir: b, outputDir: o, stateDir: s });
  for (const d of [b, o, s]) assert.ok(fs.statSync(d).isDirectory());
  const e = store.effective();
  assert.equal(e.backupDir, b); assert.equal(e.outputDir, o); assert.equal(e.stateDir, s);
  // empty string = back to default
  store.update({ backupDir: '' });
  assert.equal(store.effective().backupDir, store.defaultDirs.backupDir);
  rm(root);
});

test('a corrupt settings file does not crash the app', () => {
  const { root, store } = setup();
  fs.mkdirSync(path.dirname(store.file), { recursive: true });
  fs.writeFileSync(store.file, '{ not json');
  const again = new SettingsStore(store.file, store.defaultDirs);
  assert.equal(again.values.changesPerStep, DEFAULTS.changesPerStep);
  rm(root);
});

test('unknown keys in a patch are ignored', () => {
  const { root, store } = setup();
  store.update({ evil: '<script>', password: 'x' });
  assert.equal(store.values.evil, undefined);
  rm(root);
});
