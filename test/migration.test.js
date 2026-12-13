'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const mig = require('../src/core/migration');
const diag = require('../src/core/diagnostic');
const config = require('../src/core/config');
const settings = require('../src/core/settings');

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

// fabricate a minimal "installed" root pair with all migration-relevant artifacts
// returns { installDir, dataDir } mirroring the real install/data split
function makeInstall(prefix) {
  const base = tmp(prefix);
  const root = path.join(base, 'QQBot');
  const dataDir = path.join(base, 'QQBot-data');
  const pack = path.join(root, 'qqbot-share-pack');
  const configs = path.join(pack, 'configs');
  fs.mkdirSync(path.join(configs, 'roles'), { recursive: true });
  fs.mkdirSync(path.join(configs, 'state'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dsh-profile', 'plugins', 'plugin-demo'), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  config.writeJson(path.join(configs, 'qq-bridge.config.json'), {
    ownerQQ: '12345678901',
    dsh: { apiKey: 'sk-FAKE000000000000000000000000', model: 'deepseek-chat', authToken: '' },
    snowluma: { accessToken: 'a'.repeat(32) },
    consoleToken: '',
    sendDelayMs: 300,
  });
  config.writeJson(path.join(configs, 'voice-backend.json'), { task: 'tts', voice: 'huayan' });
  config.writeJson(path.join(configs, 'state', 'points.json'), { version: 1, users: { user1: { points: 42 } } });
  config.writeJson(path.join(configs, 'state', 'current-role.json'), { role: 'role-x' });
  fs.writeFileSync(path.join(configs, 'roles', 'main.md'), '# main persona\n', 'utf8');
  fs.writeFileSync(path.join(configs, 'roles', 'role-x.md'), '# extra persona\n', 'utf8');
  config.writeJson(path.join(dataDir, 'install-manifest.json'), { version: '1', features: ['voice', 'points'] });
  fs.writeFileSync(path.join(root, 'dsh-profile', 'cordis.patch.yml'), '- insert:\n    - id: plugin-demo\n', 'utf8');
  fs.writeFileSync(path.join(root, 'dsh-profile', 'plugins', 'plugin-demo', 'index.js'), 'module.exports = {};\n', 'utf8');
  return { installDir: root, dataDir };
}

// ---------- export ----------
test('migration export: manifest collects settings/persona/points/manifest + secrets omitted', () => {
  const { installDir, dataDir } = makeInstall('qb-mig-exp-');
  const pv = mig.previewExport(installDir, dataDir);
  assert.equal(pv.ok, true);
  const m = pv.manifest;
  assert.equal(m.format, mig.MIGRATION_FORMAT);
  const keys = m.entries.map((e) => e.key);
  for (const want of ['settings-bridge', 'settings-voice', 'settings-statePoints', 'file:current-role', 'install-manifest']) {
    assert.ok(keys.includes(want), 'missing entry ' + want);
  }
  assert.ok(keys.some((k) => k.startsWith('file:qqbot-share-pack/configs/roles/')), 'persona cards missing');
  assert.ok(m.entries.some((e) => e.plugin), 'profile plugins missing');
  assert.equal(m.counts.total, m.entries.length);
  // bridge secrets blanked
  const bridge = m.entries.find((e) => e.settingsKey === 'bridge');
  assert.ok(bridge.omittedSecrets.includes('dsh.apiKey'), 'apiKey not omitted');
  assert.ok(bridge.omittedSecrets.includes('snowluma.accessToken'), 'accessToken not omitted');
  const json = JSON.parse(bridge.bytes.toString('utf8'));
  assert.equal(json.dsh.apiKey, mig.OMITTED);
  assert.equal(json.snowluma.accessToken, mig.OMITTED);
  assert.equal(json.ownerQQ, '12345678901', 'non-secret config must survive');
  assert.equal(json.dsh.model, 'deepseek-chat', 'non-secret config must survive');
});

test('migration export: default package on disk has NO secret shapes (grep proof)', () => {
  const { installDir, dataDir } = makeInstall('qb-mig-nosec-');
  const dest = path.join(installDir, 'migration', 'm.zip');
  const r = mig.exportPackage(installDir, dataDir, dest, {});
  assert.equal(r.ok, true);
  assert.equal(r.encrypted, false);
  const zip = new (require('adm-zip'))(dest);
  let all = '';
  for (const e of zip.getEntries()) if (!e.isDirectory) all += e.getData().toString('utf8') + '\n';
  assert.ok(!/sk-[A-Za-z0-9]{8,}/.test(all), 'API key shape leaked into default export');
  assert.ok(!all.includes('a'.repeat(32)), 'token leaked into default export');
  assert.ok(all.includes(mig.OMITTED), 'omitted marker expected in exported bridge config');
  // manifest preview equals packaged manifest
  const mf = JSON.parse(zip.getEntry('migration-manifest.json').getData().toString('utf8'));
  assert.equal(mf.encrypted, false);
  assert.ok(Array.isArray(mf.entries) && mf.entries.length >= 8);
});

// ---------- crypto ----------
test('migration crypto: encrypted roundtrip + wrong password refused with zero writes', () => {
  const { installDir, dataDir } = makeInstall('qb-mig-enc-');
  const dest = path.join(installDir, 'migration', 'm-enc.zip');
  const r = mig.exportPackage(installDir, dataDir, dest, { password: 'correct-horse' });
  assert.equal(r.ok, true);
  assert.equal(r.encrypted, true);
  // raw file is NOT a plain zip anymore
  const head = fs.readFileSync(dest).slice(0, 2);
  assert.notDeepEqual([...head], [0x50, 0x4B], 'encrypted package must not be a plain zip');
  // right password roundtrip
  const pv = mig.previewImport(dest, 'correct-horse');
  assert.equal(pv.ok, true);
  assert.equal(pv.encrypted, true);
  assert.equal(pv.manifest.format, mig.MIGRATION_FORMAT);
  // wrong password refused, plain language, no target writes
  const target = tmp('qb-mig-target-');
  const bad = mig.importPackage(target, dest, { password: 'wrong-pass' });
  assert.equal(bad.ok, false);
  assert.ok(/口令不对/.test(bad.message), 'plain-language refusal expected: ' + bad.message);
  assert.equal(fs.readdirSync(target).length, 0, 'wrong password must write NOTHING to target');
  // corrupted package refused
  const corrupt = path.join(installDir, 'migration', 'corrupt.zip');
  fs.writeFileSync(corrupt, Buffer.concat([fs.readFileSync(dest).slice(0, 40), Buffer.from('garbage')]));
  const bad2 = mig.importPackage(target, corrupt, { password: 'correct-horse' });
  assert.equal(bad2.ok, false);
  assert.equal(fs.readdirSync(target).length, 0);
  // crypto primitives directly: tamper ciphertext -> HMAC rejects
  const blob = fs.readFileSync(dest);
  const tampered = Buffer.from(blob);
  tampered[40] ^= 0xFF;
  assert.throws(() => mig.decryptPayload(tampered, 'correct-horse'), /BAD-MAC/);
});

// ---------- import ----------
test('migration import: fresh-dir restore byte-equal + readback verification', () => {
  const { installDir, dataDir } = makeInstall('qb-mig-imp-');
  const dest = path.join(installDir, 'migration', 'm.zip');
  const r = mig.exportPackage(installDir, dataDir, dest, {});
  assert.equal(r.ok, true);
  const base = tmp('qb-mig-fresh-');
  const target = path.join(base, 'QQBot-new');
  const targetData = path.join(base, 'QQBot-new-data');
  const imp = mig.importPackage(target, dest, { dataDir: targetData });
  assert.equal(imp.ok, true, imp.message);
  assert.equal(imp.restoredCount, r.manifest.entries.length);
  assert.ok(imp.verifications.every((v) => v.ok), JSON.stringify(imp.failedVerifications));
  // spot-check byte equality on disk
  const a = fs.readFileSync(path.join(installDir, 'qqbot-share-pack', 'configs', 'roles', 'role-x.md'));
  const b = fs.readFileSync(path.join(target, 'qqbot-share-pack', 'configs', 'roles', 'role-x.md'));
  assert.ok(a.equals(b), 'persona card byte mismatch');
  const pa = JSON.parse(fs.readFileSync(path.join(installDir, 'qqbot-share-pack', 'configs', 'state', 'points.json'), 'utf8'));
  const pb = JSON.parse(fs.readFileSync(path.join(target, 'qqbot-share-pack', 'configs', 'state', 'points.json'), 'utf8'));
  assert.deepEqual(pb, pa, 'points ledger mismatch');
  const ma = JSON.parse(fs.readFileSync(path.join(dataDir, 'install-manifest.json'), 'utf8'));
  const mb = JSON.parse(fs.readFileSync(path.join(targetData, 'install-manifest.json'), 'utf8'));
  assert.deepEqual(mb, ma, 'feature manifest mismatch');
  // plugin dir restored
  assert.ok(fs.existsSync(path.join(target, 'dsh-profile', 'plugins', 'plugin-demo', 'index.js')));
  // post-import selfcheck: re-collect target == export manifest
  const chk = mig.postImportCheck(target, dest, undefined, { dataDir: targetData });
  assert.equal(chk.ok, true, chk.message);
  assert.ok(chk.checked >= 8);
});

test('migration import: conflicting files backed up, not silently overwritten', () => {
  const { installDir, dataDir } = makeInstall('qb-mig-cfl-');
  const dest = path.join(installDir, 'migration', 'm.zip');
  assert.equal(mig.exportPackage(installDir, dataDir, dest, {}).ok, true);
  const base = tmp('qb-mig-conf-');
  const target = path.join(base, 'QQBot-new');
  const targetData = path.join(base, 'QQBot-new-data');
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(targetData, { recursive: true });
  const pack = path.join(target, 'qqbot-share-pack', 'configs');
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'voice-backend.json'), '{"task":"old","voice":"old"}', 'utf8');
  const imp = mig.importPackage(target, dest, { dataDir: targetData });
  assert.equal(imp.ok, true);
  assert.equal(imp.conflictsBackedUp, 1);
  const backup = imp.conflicts[0].backedUpTo;
  assert.ok(fs.existsSync(backup), 'conflict backup missing');
  assert.ok(JSON.parse(fs.readFileSync(backup, 'utf8')).task === 'old', 'backup content mismatch');
  assert.equal(JSON.parse(fs.readFileSync(path.join(pack, 'voice-backend.json'), 'utf8')).task, 'tts', 'imported value must win after backup');
});

test('migration import: BOM-less outputs + path traversal refused', () => {
  const { installDir, dataDir } = makeInstall('qb-mig-bom-');
  const dest = path.join(installDir, 'migration', 'm.zip');
  assert.equal(mig.exportPackage(installDir, dataDir, dest, {}).ok, true);
  const base = tmp('qb-mig-bomtarget-');
  const target = path.join(base, 'QQBot-new');
  const targetData = path.join(base, 'QQBot-new-data');
  assert.equal(mig.importPackage(target, dest, { dataDir: targetData }).ok, true);
  for (const rel of ['qqbot-share-pack/configs/roles/main.md', 'dsh-profile/cordis.patch.yml']) {
    assert.notEqual(fs.readFileSync(path.join(target, rel))[0], 0xEF, 'BOM found in ' + rel);
  }
  // tamper the zip: an entry escaping the target root must be refused
  const evil = tmp('qb-mig-evil-');
  const zip = new (require('adm-zip'))();
  zip.addFile('migration-manifest.json', Buffer.from(JSON.stringify({
    format: mig.MIGRATION_FORMAT, formatVersion: 1, encrypted: false,
    entries: [{ key: 'x', file: '../../../evil.txt', kind: 'file', sha256: '0' }],
  }), 'utf8'));
  zip.addFile('files/../../../evil.txt', Buffer.from('pwned'));
  const evilZip = path.join(evil, 'evil.zip');
  fs.writeFileSync(evilZip, zip.toBuffer());
  const t2 = tmp('qb-mig-eviltarget-');
  const res = mig.importPackage(t2, evilZip, {});
  assert.equal(res.ok, false);
  assert.ok(/越界/.test(res.message));
});

// ---------- diagnostic package ----------
test('diagnostic: preview manifest before generation; package masked (grep proof)', () => {
  const { installDir, dataDir } = makeInstall('qb-diag-');
  const opts = {
    sandbox: true,
    config: { apiKey: 'sk-FAKE000000000000000000000000', nickname: '小Q', advanced: { onebotPort: 13001 } },
    tokenConfig: { onebotToken: 'f'.repeat(32) },
    installDir,
    dataDir,
    installLog: ['[test] apiKey=sk-FAKE000000000000000000000000 owner 12345678901 at 10.0.0.5'],
    listComponents: () => [{ id: 'node', status: 'done', version: '24.20.0', required: true }],
  };
  // 1) preview BEFORE generation: sections present, secrets not in preview text
  const pv = diag.previewDiagnostic(opts);
  assert.equal(pv.ok, true);
  assert.ok(pv.sectionCount >= 5);
  const pvText = JSON.stringify(pv.manifest);
  assert.ok(!pvText.includes('sk-FAKE'), 'preview must not contain the raw key');
  assert.ok(pv.manifest.sections.some((s) => s.id === 'components'));
  // 2) generate
  const dest = path.join(installDir, 'diag', 'diagnostic.zip');
  const gen = diag.generateDiagnostic(dest, opts);
  assert.equal(gen.ok, true);
  assert.ok(fs.existsSync(dest));
  // 3) grep the package: no secret shapes anywhere
  const g = diag.grepPackage(dest);
  assert.equal(g.ok, true, JSON.stringify(g.findings));
  // package really contains version + component status + sanitized log line
  const zip = new (require('adm-zip'))(dest);
  const ver = zip.getEntry('sections/version.txt').getData().toString('utf8');
  assert.ok(ver.includes('appVersion'), 'version section missing');
  const comp = zip.getEntry('sections/components.txt').getData().toString('utf8');
  assert.ok(comp.includes('node'), 'component status missing');
  const logs = zip.getEntry('sections/logs.txt').getData().toString('utf8');
  assert.ok(!logs.includes('sk-FAKE'), 'log key leaked');
  assert.ok(!/12345678901/.test(logs), 'raw QQ leaked from log');
});

test('diagnostic: token shape with non-hex chars also masked; QQ-number shape masked', () => {
  const masked = diag.maskSecretShapes('token: "Ab3xY9_-zQ4567CdEfGhIjKlMnOpQrStUvWx" and 13912345678 done');
  assert.ok(!/Ab3xY9_-zQ4567CdEfGhIjKlMnOpQrStUvWx/.test(masked), 'long alnum token not masked');
  assert.ok(!/13912345678/.test(masked), 'QQ-like number not masked');
});
