'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const upd = require('../src/core/update');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qqbot-upd-'));
}

function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

// ---------- version compare ----------
test('update: compareVersions numeric semantics incl. prerelease', () => {
  assert.equal(upd.compareVersions('0.4.0', '0.3.1'), 1);
  assert.equal(upd.compareVersions('0.10.0', '0.9.9'), 1);      // numeric, not lexicographic
  assert.equal(upd.compareVersions('0.3.1', '0.3.1'), 0);
  assert.equal(upd.compareVersions('0.3.1', '0.4.0'), -1);
  assert.equal(upd.compareVersions('v0.4.0', '0.4.0'), 0);       // leading v tolerated
  assert.equal(upd.compareVersions('0.4.0-beta', '0.4.0'), -1);  // prerelease < release
  assert.equal(upd.compareVersions('0.4.0-beta', '0.4.0-alpha'), 1);
  assert.equal(upd.compareVersions('1.0', '1.0.0'), 0);          // missing segments = 0
  assert.equal(upd.compareVersions('garbage', '0.4.0'), null);   // unparseable => null (caller must not guess)
});

// ---------- manifest schema ----------
test('update: validateManifest accepts valid and rejects each defect', () => {
  const good = {
    version: '0.4.0', channel: 'stable', minUpdater: '0.4.0', notes: 'x',
    files: [{ name: 'a.exe', size: 123, sha256: 'a'.repeat(64) }],
  };
  assert.equal(upd.validateManifest(good).ok, true);
  const badCases = [
    ['no version', Object.assign({}, good, { version: '' })],
    ['bad version', Object.assign({}, good, { version: 'abc' })],
    ['no files', Object.assign({}, good, { files: [] })],
    ['file missing sha', { version: '1.0.0', files: [{ name: 'a', size: 1 }] }],
    ['short sha', { version: '1.0.0', files: [{ name: 'a', size: 1, sha256: 'abc' }] }],
    ['bad size', { version: '1.0.0', files: [{ name: 'a', size: -5, sha256: 'a'.repeat(64) }] }],
    ['not object', null],
    ['bad minUpdater', Object.assign({}, good, { minUpdater: 'nope' })],
  ];
  for (const [label, m] of badCases) {
    const r = upd.validateManifest(m);
    assert.equal(r.ok, false, 'expected reject: ' + label);
    assert.ok(r.errors.length >= 1);
  }
});

// ---------- update source config: write/read/validate roundtrip ----------
test('update: writeUpdateConfig validates and readback matches', () => {
  const dataDir = tmpDir();
  const first = upd.readUpdateConfig(dataDir);
  assert.equal(first.ok, true);
  assert.ok(first.config.routes.domestic.includes('PLACEHOLDER')); // default placeholder source

  const w = upd.writeUpdateConfig(dataDir, {
    routes: { domestic: 'http://127.0.0.1:13411/update-manifest.json', overseas: 'file:///D:/mirror/update-manifest.json' },
    routeOrder: ['domestic', 'overseas'],
    notes: 'sandbox test source',
  });
  assert.equal(w.ok, true);
  const back = upd.readUpdateConfig(dataDir).config;
  assert.equal(back.routes.domestic, 'http://127.0.0.1:13411/update-manifest.json');
  assert.equal(back.routes.overseas, 'file:///D:/mirror/update-manifest.json');
  assert.deepEqual(back.routeOrder, ['domestic', 'overseas']);

  // mirror switch readback: flip order only
  upd.writeUpdateConfig(dataDir, { routeOrder: ['overseas', 'domestic'] });
  assert.deepEqual(upd.readUpdateConfig(dataDir).config.routeOrder, ['overseas', 'domestic']);
  upd.writeUpdateConfig(dataDir, { routeOrder: ['domestic', 'overseas'] });

  // invalid values are rejected and config unchanged
  const bad = upd.writeUpdateConfig(dataDir, { routeOrder: ['mirror', 'x'] });
  assert.equal(bad.ok, false);
  assert.equal(upd.readUpdateConfig(dataDir).config.routeOrder.includes('mirror'), false);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- checkUpdate: fake old version finds new via local file source ----------
test('update: checkUpdate finds newer manifest from file:// source', async () => {
  const dataDir = tmpDir();
  const manifest = {
    version: '0.4.0', channel: 'stable',
    files: [{ name: 'QQBotInstaller Setup 0.4.0.exe', size: 10, sha256: 'b'.repeat(64) }],
  };
  const mFile = path.join(dataDir, 'update-manifest.json');
  fs.writeFileSync(mFile, JSON.stringify(manifest), 'utf8');
  upd.writeUpdateConfig(dataDir, {
    routes: { domestic: 'file:///' + mFile.replace(/\\/g, '/'), overseas: '' },
    routeOrder: ['domestic', 'overseas'],
  });
  const r = await upd.checkUpdate(dataDir, '0.3.1');
  assert.equal(r.ok, true);
  assert.equal(r.updateAvailable, true);
  assert.equal(r.manifest.version, '0.4.0');
  // same version => no downgrade / no update
  const same = await upd.checkUpdate(dataDir, '0.4.0');
  assert.equal(same.updateAvailable, false);
  // higher local => refuses to downgrade
  const newerLocal = await upd.checkUpdate(dataDir, '0.5.0');
  assert.equal(newerLocal.updateAvailable, false);
  assert.ok(/不降级/.test(newerLocal.message));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- checkUpdate: broken source => plain-language error, not stack ----------
test('update: checkUpdate both sources down => human error list', async () => {
  const dataDir = tmpDir();
  upd.writeUpdateConfig(dataDir, {
    routes: { domestic: 'http://127.0.0.1:13412/update-manifest.json', overseas: 'http://127.0.0.1:13413/update-manifest.json' },
  });
  const r = await upd.checkUpdate(dataDir, '0.3.1', { timeoutMs: 800 });
  assert.equal(r.ok, false);
  assert.equal(r.updateAvailable, false);
  assert.ok(r.errors.length === 2);
  assert.ok(r.errors.every((e) => typeof e.message === 'string' && e.message.length > 0));
  assert.ok(!/at Object|node:internal/.test(r.message)); // no stack junk in user message
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- corrupted download => verify rejects, nothing installed ----------
test('update: downloadArtifact rejects hash-mismatched file and deletes cache', async () => {
  const dataDir = tmpDir();
  const manifest = {
    version: '0.4.0',
    files: [{ name: 'setup.exe', size: 10, sha256: 'c'.repeat(64) }],
  };
  const mFile = path.join(dataDir, 'update-manifest.json');
  fs.writeFileSync(mFile, JSON.stringify(manifest), 'utf8');
  // source dir actually contains a CORRUPTED artifact (hash will mismatch)
  fs.writeFileSync(path.join(dataDir, 'setup.exe'), 'CORRUPTED-BYTES');
  upd.writeUpdateConfig(dataDir, { routes: { domestic: 'file:///' + mFile.replace(/\\/g, '/'), overseas: '' } });
  const r = await upd.downloadArtifact(dataDir, manifest.files[0]);
  assert.equal(r.ok, false);
  assert.ok(/校验失败|SHA-256|哈希/.test(r.message));
  const cache = path.join(dataDir, 'update-cache', 'setup.exe');
  assert.equal(fs.existsSync(cache), false);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- full upgrade loop: download ok -> install -> selfcheck -> flip ----------
test('update: upgrade happy path with fake old version, current flipped', async () => {
  const dataDir = tmpDir();
  const artifact = Buffer.from('FAKE-INSTALLER-PAYLOAD-0.4.0');
  const manifest = {
    version: '0.4.0', minUpdater: '0.4.0', notes: 'test',
    files: [{ name: 'setup.exe', size: artifact.length, sha256: sha(artifact) }],
  };
  const mFile = path.join(dataDir, 'update-manifest.json');
  fs.writeFileSync(mFile, JSON.stringify(manifest), 'utf8');
  // source dir serves the REAL artifact bytes (happy path)
  fs.writeFileSync(path.join(dataDir, 'setup.exe'), artifact);
  upd.writeUpdateConfig(dataDir, { routes: { domestic: 'file:///' + mFile.replace(/\\/g, '/'), overseas: '' } });

  // fake old version installed
  fs.mkdirSync(path.join(dataDir, 'versions', '0.3.1'), { recursive: true });
  configWrite(path.join(dataDir, 'versions', 'current.json'), { version: '0.3.1', installedAt: 'x' });

  const chk = await upd.checkUpdate(dataDir, '0.3.1');
  assert.equal(chk.updateAvailable, true);
  const dl = await upd.downloadArtifact(dataDir, chk.manifest.files[0]);
  assert.equal(dl.ok, true, dl.message);
  const up = upd.upgradeApply(dataDir, { manifest: chk.manifest });
  assert.equal(up.ok, true, up.message);
  assert.equal(up.previousVersion, '0.3.1');
  assert.equal(upd.readCurrent(dataDir).version, '0.4.0');
  const installed = fs.readFileSync(path.join(dataDir, 'versions', '0.4.0', 'setup.exe'));
  assert.deepEqual(installed, artifact);
  // previous version dir preserved (rollback possible)
  assert.equal(fs.existsSync(path.join(dataDir, 'versions', '0.3.1')), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'versions', 'backup', 'previous.json'), 'utf8')).version, '0.3.1');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- failed selfcheck => rollback proof ----------
test('update: failing selfcheck rolls back, previous version intact', async () => {
  const dataDir = tmpDir();
  const artifact = Buffer.from('BAD-PAYLOAD');
  const manifest = {
    version: '0.9.0',
    files: [{ name: 'setup.exe', size: artifact.length, sha256: sha(artifact) }],
  };
  const mFile = path.join(dataDir, 'update-manifest.json');
  fs.writeFileSync(mFile, JSON.stringify(manifest), 'utf8');
  fs.writeFileSync(path.join(dataDir, 'setup.exe'), artifact);
  upd.writeUpdateConfig(dataDir, { routes: { domestic: 'file:///' + mFile.replace(/\\/g, '/'), overseas: '' } });
  fs.mkdirSync(path.join(dataDir, 'versions', '0.3.1'), { recursive: true });
  configWrite(path.join(dataDir, 'versions', 'current.json'), { version: '0.3.1', installedAt: 'x' });

  const chk = await upd.checkUpdate(dataDir, '0.3.1');
  const dl = await upd.downloadArtifact(dataDir, chk.manifest.files[0]);
  assert.equal(dl.ok, true);
  const up = upd.upgradeApply(dataDir, { manifest: chk.manifest, selfcheck: () => ({ ok: false, detail: 'selfcheck FAIL (injected)' }) });
  assert.equal(up.ok, false);
  assert.equal(up.rolledBack, true);
  assert.equal(up.previousVersion, '0.3.1');
  // rollback proof: new version dir gone, current.json still old, old dir intact
  assert.equal(fs.existsSync(path.join(dataDir, 'versions', '0.9.0')), false);
  assert.equal(upd.readCurrent(dataDir).version, '0.3.1');
  assert.equal(fs.existsSync(path.join(dataDir, 'versions', '0.3.1')), true);
  // and the cached artifact was NOT silently promoted
  assert.equal(fs.existsSync(path.join(dataDir, 'versions', 'backup', 'previous.json')), false);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- corrupted cache re-verify inside upgradeApply ----------
test('update: upgradeApply re-verifies cache and refuses tampered artifact', async () => {
  const dataDir = tmpDir();
  const manifest = {
    version: '0.9.0',
    files: [{ name: 'setup.exe', size: 5, sha256: sha(Buffer.from('AAAAA')) }],
  };
  const cache = path.join(dataDir, 'update-cache');
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(path.join(cache, 'setup.exe'), 'TAMPERED-CONTENT'); // hash mismatch
  const up = upd.upgradeApply(dataDir, { manifest });
  assert.equal(up.ok, false);
  assert.ok(/哈希不一致|重新下载/.test(up.message));
  assert.equal(fs.existsSync(path.join(cache, 'setup.exe')), false); // poisoned cache deleted
  assert.equal(upd.readCurrent(dataDir), null); // nothing flipped
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------- explicit rollback ----------
test('update: rollback() returns to recorded previous version', () => {
  const dataDir = tmpDir();
  fs.mkdirSync(path.join(dataDir, 'versions', '0.3.1'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'versions', '0.4.0'), { recursive: true });
  configWrite(path.join(dataDir, 'versions', 'backup', 'previous.json'), { version: '0.3.1', dir: path.join(dataDir, 'versions', '0.3.1') });
  configWrite(path.join(dataDir, 'versions', 'current.json'), { version: '0.4.0' });
  const r = upd.rollback(dataDir);
  assert.equal(r.ok, true, r.message);
  assert.equal(upd.readCurrent(dataDir).version, '0.3.1');
  // no previous record => honest refusal
  const dataDir2 = tmpDir();
  const r2 = upd.rollback(dataDir2);
  assert.equal(r2.ok, false);
  assert.ok(/没有可回退/.test(r2.message));
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(dataDir2, { recursive: true, force: true });
});

function configWrite(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}
