'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Site } = require('../src/main/lib/site');
const { tmp, rm, makeSite } = require('./helpers');

function mk(over = {}) {
  const root = tmp();
  const dir = makeSite(root);
  const site = new Site(Object.assign({
    dir, backupDir: path.join(root, 'bk'), outputDir: path.join(root, 'out'), stateFile: path.join(root, 'st', 'state.json'),
    exportName: 'Hadista', changesPerStep: 3, versionBump: true, maxBackups: 30
  }, over));
  return { root, dir, site };
}
const body = n => `<h1> Page A </h1>\n<small><li><span>edit ${n}</span></li></small>\n`;

test('the site version goes up by 0.1 after N real saves, and unchanged saves are not counted', () => {
  const { root, site } = mk();
  assert.equal(site.version().label, '6.7 Beta');
  assert.equal(site.write('page/a.html', body(1)).changed, true);
  assert.equal(site.write('page/a.html', body(1)).changed, false);        // same content
  site.write('page/a.html', body(2));
  assert.equal(site.version().changes, 2);
  const r = site.write('page/a.html', body(3));                            // 3rd real save -> bump
  assert.equal(r.bumped, true);
  assert.equal(site.version().label, '6.8 Beta');                          // suffix kept
  assert.equal(site.version().changes, 0);
  assert.match(fs.readFileSync(path.join(site.dir, 'index.html'), 'utf8'), /<label> 6\.8 Beta <\/label>/);
  rm(root);
});

test('6.9 rolls over to 7.0', () => {
  const { root, site } = mk({ changesPerStep: 1 });
  fs.writeFileSync(path.join(site.dir, 'index.html'), fs.readFileSync(path.join(site.dir, 'index.html'), 'utf8').replace('6.7', '6.9'));
  site.write('page/a.html', body(1));
  assert.equal(site.version().label, '7.0 Beta');
  rm(root);
});

test('with automatic versioning off, nothing is counted or changed', () => {
  const { root, site } = mk({ versionBump: false, changesPerStep: 1 });
  site.write('page/a.html', body(1)); site.write('page/a.html', body(2));
  assert.equal(site.version().label, '6.7 Beta');
  assert.equal(site.version().enabled, false);
  assert.equal(site.state().changes, 0);
  rm(root);
});

test('the counter lives in the chosen state folder and can be reset', () => {
  const { root, site } = mk();
  site.write('page/a.html', body(1));
  assert.ok(fs.existsSync(path.join(root, 'st', 'state.json')));
  assert.equal(site.resetCounter().changes, 0);
  rm(root);
});

test('backups go to the chosen folder and only maxBackups are kept', async () => {
  const { root, site } = mk({ maxBackups: 2, changesPerStep: 1000 });
  for (let i = 1; i <= 5; i++) { site.write('page/a.html', body(i)); await new Promise(r => setTimeout(r, 1100)); }
  const dir = path.join(root, 'bk', 'page__a.html');
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.equal(site.backupList('page/a.html').length, 2);
  rm(root);
});

test('writing keeps CRLF and everything outside the editable region', () => {
  const { root, site } = mk();
  const before = fs.readFileSync(path.join(site.dir, 'index.html'), 'utf8');
  const { html } = site.read('index.html');
  site.write('index.html', html.replace('Home', 'Home2'));
  const after = fs.readFileSync(path.join(site.dir, 'index.html'), 'utf8');
  assert.ok(after.includes('<h1>Home2</h1>'));
  assert.ok(after.startsWith(before.slice(0, before.indexOf('<main'))));
  assert.ok(!/[^\r]\n/.test(after), 'line endings stay CRLF');
  rm(root);
});

test('delete moves the page to <backups>/_deleted and reports who still links to it', () => {
  const { root, site } = mk();
  const r = site.remove('page/a.html');
  assert.ok(!fs.existsSync(path.join(site.dir, 'page', 'a.html')));
  assert.equal(fs.readdirSync(path.join(root, 'bk', '_deleted')).length, 1);
  assert.deepEqual(r.referencedBy, ['index.html']);
  assert.throws(() => site.remove('index.html'), /اصلی/);
  rm(root);
});

test('new page is created and linked into a hd-list group of the index', () => {
  const { root, site } = mk();
  site.create({ folder: 'page', name: 'b', title: 'Page B', linkTo: 'index.html', group: 0 });
  assert.ok(site.exists('page/b.html'));
  assert.match(fs.readFileSync(path.join(site.dir, 'index.html'), 'utf8'), /url="\/page\/b\.html"> Page B </);
  assert.throws(() => site.create({ folder: 'page', name: 'b', title: 'x' }), /وجود دارد/);
  assert.throws(() => site.create({ folder: 'bad folder!', name: 'c', title: 'x' }), /انگلیسی/);
  assert.throws(() => site.create({ folder: 'page', name: '../c', title: 'x' }), /انگلیسی/);
  site.create({ folder: '../../outside', name: 'c', title: 'x' });          // ".." is clamped: the file stays inside the site
  assert.ok(fs.existsSync(path.join(site.dir, 'outside', 'c.html')));
  assert.ok(!fs.existsSync(path.join(root, 'outside')));
  rm(root);
});

test('export builds the folder + zip in the chosen output folder, without .git', () => {
  const { root, site } = mk();
  const r = site.export();
  assert.ok(r.folder.startsWith(path.join(root, 'out')));
  assert.ok(fs.existsSync(path.join(r.folder, 'index.html')));
  assert.ok(!fs.existsSync(path.join(r.folder, '.git')));
  assert.ok(fs.existsSync(r.zip));
  assert.match(r.zipName, /^Hadista-ver6\.7-Beta-/);
  rm(root);
});

test('path tricks cannot leave the site folder', () => {
  const { root, site } = mk();
  assert.throws(() => site.readText('../../etc/passwd.html'));
  assert.ok(site.abs('../../x.html').startsWith(site.dir));
  rm(root);
});

test('search finds Persian text', () => {
  const { root, site } = mk();
  const r = site.search('سلام');
  assert.equal(r.total, 1);
  assert.equal(r.results[0].file, 'page/a.html');
  rm(root);
});

test('constructor fails clearly when the site folder is missing', () => {
  assert.throws(() => new Site({ dir: '/definitely/not/here', backupDir: '/tmp/x1', outputDir: '/tmp/x2', stateFile: '/tmp/x3/state.json' }), /پیدا نشد/);
});
