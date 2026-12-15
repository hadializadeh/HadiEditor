'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRepo, cmpVersion, htmlToText, notesToText, normalizeReleases, fetchReleases, Updater, PLACEHOLDER } = require('../src/main/updater');
const pkg = require('../package.json');

test('parseRepo understands the usual GitHub URL shapes', () => {
  for (const url of ['https://github.com/hadi/HadiEditor.git', 'git+https://github.com/hadi/HadiEditor.git', 'github:hadi/HadiEditor', 'git@github.com:hadi/HadiEditor.git', 'https://github.com/hadi/HadiEditor']) {
    assert.deepEqual(parseRepo({ repository: { url } }), { owner: 'hadi', repo: 'HadiEditor', configured: true }, url);
  }
  assert.deepEqual(parseRepo({ repository: 'github:hadi/HadiEditor' }), { owner: 'hadi', repo: 'HadiEditor', configured: true });
  assert.equal(parseRepo({}).configured, false);
  assert.equal(parseRepo({ repository: 'https://gitlab.com/a/b' }).configured, false);
});

test('package.json: repository and the publish target point to the same GitHub repo (no placeholder left)', () => {
  const r = parseRepo(pkg);
  assert.notEqual(r.owner, PLACEHOLDER);
  assert.equal(r.configured, true);
  assert.equal(pkg.build.publish[0].owner, r.owner);
  assert.equal(pkg.build.publish[0].repo, r.repo);
});

test('cmpVersion', () => {
  assert.equal(cmpVersion('3.0.0', '3.0.0'), 0);
  assert.equal(cmpVersion('v3.1.0', '3.0.9'), 1);
  assert.equal(cmpVersion('3.0.9', '3.1.0'), -1);
  assert.equal(cmpVersion('3.10.0', '3.9.0'), 1);
  assert.equal(cmpVersion('4.0.0-beta.1', '3.9.9'), 1);
  assert.equal(cmpVersion('3.0', '3.0.0'), 0);
});

test('release notes: html and arrays become readable text', () => {
  assert.equal(htmlToText('<h2>New</h2><ul><li>A &amp; B</li><li>C</li></ul><p>x<br>y</p>'), 'New\n• A & B\n• C\n\nx\ny');
  assert.equal(htmlToText('<script>alert(1)</script>ok'), 'alert(1)ok');   // tags stripped; shown as plain text only
  assert.equal(notesToText([{ version: '1', note: '<p>one</p>' }, { version: '2', note: 'two' }]), 'one\n\ntwo');
  assert.equal(notesToText(null), '');
});

test('normalizeReleases skips drafts and tolerates junk', () => {
  const list = normalizeReleases([
    { tag_name: 'v1.2.0', name: 'One two', body: ' notes ', prerelease: false, draft: false, published_at: '2026-01-02T00:00:00Z', html_url: 'https://github.com/o/r/releases/tag/v1.2.0' },
    { tag_name: 'v1.3.0', draft: true }, { tag_name: 'v1.3.0-beta', prerelease: true }, null
  ]);
  assert.deepEqual(list.map(r => r.version), ['1.2.0', '1.3.0-beta']);
  assert.equal(list[0].notes, 'notes');
  assert.equal(list[1].prerelease, true);
  assert.deepEqual(normalizeReleases('nope'), []);
});

test('fetchReleases refuses to run until the repository is configured', async () => {
  await assert.rejects(fetchReleases({ owner: PLACEHOLDER, repo: 'x', configured: false }), /package\.json/);
});

test('Updater is disabled in development and when the repo is not configured (no electron-updater needed)', () => {
  const events = [];
  const dev = new Updater({ app: { isPackaged: false }, repo: { configured: true }, store: { values: {} }, send: (c, p) => events.push(p) });
  dev.init();
  assert.equal(dev.state.status, 'disabled'); assert.equal(dev.state.reason, 'dev');
  const norepo = new Updater({ app: { isPackaged: true }, repo: { configured: false }, store: { values: {} }, send: () => {} });
  norepo.init();
  assert.equal(norepo.state.reason, 'no-repo');
  return dev.check(true).then(s => assert.equal(s.status, 'disabled'));
});
