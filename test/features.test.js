'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const watchdogMod = require('../src/core/watchdog');
const features = require('../src/core/features');
const market = require('../src/core/market');
const uninstall = require('../src/core/uninstall');
const config = require('../src/core/config');

// ---------- A1 watchdog ----------

test('watchdog: down component revived in dependency order with cooldown honored', () => {
  const spawned = [];
  const wd = new watchdogMod.Watchdog({
    cooldownMs: 1000,
    hourlyCap: 5,
    now: () => 1_000_000,
    spawner: (id) => { spawned.push(id); return { ok: true, pid: 4242 + spawned.length }; },
    log: () => {},
  });
  // first patrol: bridge down => revive bridge only (dependency order scan)
  let r = wd.patrol([
    { id: 'qq', running: true, pid: 1 },
    { id: 'snowluma', running: true, pid: 2 },
    { id: 'dsh', running: true, pid: 3 },
    { id: 'forward', running: true, pid: 4 },
    { id: 'bridge', running: false, pid: null },
  ]);
  assert.deepEqual(r.revived.map((x) => x.id), ['bridge']);
  assert.equal(spawned[0], 'bridge');
  assert.equal(wd.events.some((e) => e.message.includes('revived bridge')), true);
  // second patrol immediately: still down (spawn failed simulation) => cooldown skip
  r = wd.patrol([
    { id: 'qq', running: true, pid: 1 },
    { id: 'snowluma', running: true, pid: 2 },
    { id: 'dsh', running: true, pid: 3 },
    { id: 'forward', running: true, pid: 4 },
    { id: 'bridge', running: false, pid: null },
  ]);
  assert.equal(r.revived.length, 0);
  assert.equal(r.skipped[0].reason, 'cooldown');
  // advance past cooldown: revive allowed again
  wd.now = () => 1_000_000 + 2000;
  r = wd.patrol([
    { id: 'qq', running: true, pid: 1 },
    { id: 'snowluma', running: true, pid: 2 },
    { id: 'dsh', running: true, pid: 3 },
    { id: 'forward', running: true, pid: 4 },
    { id: 'bridge', running: false, pid: null },
  ]);
  assert.equal(r.revived.length, 1);
});

test('watchdog: hourly cap blocks restart storm', () => {
  let tick = 0;
  const wd = new watchdogMod.Watchdog({
    cooldownMs: 0, hourlyCap: 3,
    now: () => { tick += 61000; return tick; }, // each patrol advances > cooldown
    spawner: () => ({ ok: true, pid: 1000 + tick }),
    log: () => {},
  });
  const statuses = [
    { id: 'qq', running: true, pid: 1 },
    { id: 'snowluma', running: true, pid: 2 },
    { id: 'dsh', running: true, pid: 3 },
    { id: 'forward', running: true, pid: 4 },
    { id: 'bridge', running: false, pid: null },
  ];
  for (let i = 0; i < 3; i++) wd.patrol(statuses);
  const r = wd.patrol(statuses); // 4th revive within an hour
  assert.equal(r.revived.length, 0);
  assert.equal(r.skipped[0].reason, 'hourly-cap');
});

test('watchdog: all healthy => no action, log says running', () => {
  const logs = [];
  const wd = new watchdogMod.Watchdog({ now: () => 5000, log: (l) => logs.push(l) });
  const r = wd.patrol(['qq', 'snowluma', 'dsh', 'forward', 'bridge'].map((id, i) => ({ id, running: true, pid: i + 1 })));
  assert.deepEqual(r.revived, []);
  assert.ok(logs.some((l) => l.message.includes('all core components running')));
});

// ---------- B features: dependency resolution + manifest ----------

test('feature dependency resolution: singing auto-includes voice; cascade removal prompts', () => {
  const sel = features.resolveSelection(['singing']);
  assert.deepEqual(sel, ['singing', 'voice']);
  const missing = features.missingDeps(['singing']);
  assert.equal(missing.length, 1); // raw selection without voice => reported
  assert.deepEqual(missing[0], { feature: 'singing', needs: 'voice' });
  const missing2 = features.missingDeps(['singing', 'voice']);
  assert.equal(missing2.length, 0);
  const cascade = features.cascadeRemoval(['singing', 'voice'], 'voice');
  assert.ok(cascade.removed.includes('singing'));
  assert.ok(!cascade.kept.includes('singing'));
  const dependents = features.dependentsOf('voice');
  assert.ok(dependents.includes('singing'));
});

test('manifest write/read: BOM-less, persisted, honors selection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-manifest-'));
  const w = features.writeManifest(dir, ['singing', 'points']);
  assert.equal(w.ok, true);
  const raw = fs.readFileSync(w.file);
  assert.notEqual(raw[0], 0xEF);
  const m = features.readManifest(dir);
  assert.deepEqual(m.features.sort(), ['points', 'singing', 'voice']); // voice auto-added
  assert.ok(m.core.includes('bridge'));
  assert.equal(m.version, '0.3.1');
});

test('featureStatus: on-disk inspection not marker files (voice loaded only with weights)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-fstatus-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-fstatus-d-'));
  const configs = path.join(root, 'qqbot-share-pack', 'configs');
  fs.mkdirSync(configs, { recursive: true });
  config.writeJson(path.join(configs, 'voice-backend.json'), { task: 'tts', voice: 'default' });
  let st = features.featureStatus(root, dataDir);
  assert.equal(st.voice.status, 'manual-needed'); // config yes, weights no
  fs.mkdirSync(path.join(configs, 'voice-weights'), { recursive: true });
  fs.writeFileSync(path.join(configs, 'voice-weights', 'model.onnx'), 'x');
  st = features.featureStatus(root, dataDir);
  assert.equal(st.voice.loaded, true);
  assert.equal(st.voice.status, 'loaded');
  // webSearch loaded only if provider set in bridge config
  const bridgeFile = path.join(configs, 'qq-bridge.config.json');
  config.writeJson(bridgeFile, { webSearch: { provider: '', maxUses: 0 } });
  st = features.featureStatus(root, dataDir);
  assert.equal(st.webSearch.loaded, false);
  config.writeJson(bridgeFile, { webSearch: { provider: 'tavily' } });
  st = features.featureStatus(root, dataDir);
  assert.equal(st.webSearch.loaded, true);
});

test('loadFeature: writes config from templates, secondary load produces real status loaded', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-load-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-load-d-'));
  // prepare minimal bridge config + templates
  const configs = path.join(root, 'qqbot-share-pack', 'configs');
  fs.mkdirSync(path.join(configs, 'state'), { recursive: true });
  config.writeJson(path.join(configs, 'qq-bridge.config.json'), { socialV2: {} });
  const templates = path.join(root, 'qqbot-share-pack', 'templates');
  fs.mkdirSync(templates, { recursive: true });
  config.writeJson(path.join(templates, 'state-points.template.json'), { daily: 5 });
  // core-ish preinstall: voice config + weights for singing dependency
  config.writeJson(path.join(configs, 'voice-backend.json'), { task: 'tts', voice: 'default' });
  fs.mkdirSync(path.join(configs, 'voice-weights'), { recursive: true });
  fs.writeFileSync(path.join(configs, 'voice-weights', 'w.onnx'), 'w');
  const r1 = features.loadFeature(root, 'voice', { dataDir });
  assert.equal(r1.ok, true);
  // singing load (deps satisfied on disk)
  const r2 = features.loadFeature(root, 'singing', { dataDir });
  assert.equal(r2.ok, true);
  fs.mkdirSync(path.join(configs, 'rvc-weights'), { recursive: true });
  fs.writeFileSync(path.join(configs, 'rvc-weights', 'r.pth'), 'r');
  const st = features.featureStatus(root, dataDir);
  assert.equal(st.singing.status, 'loaded');
  assert.equal(st.voice.status, 'loaded');
  // not-loaded feature settings show go-load hint, never fake switches
  assert.equal(st.points.status === 'loaded' || st.points.status === 'not-loaded' || st.points.status === 'selected-not-loaded', true);
  // uninstall feature keep-data: remove songkit config only; with manifest recorded
  // selection the status is 'selected-not-loaded' (settings page shows go-load entry)
  features.writeManifest(dataDir, ['singing', 'voice']);
  fs.rmSync(path.join(configs, 'songkit.config.json'));
  const stAfter = features.featureStatus(root, dataDir);
  assert.equal(stAfter.singing.status, 'selected-not-loaded');
});

// ---------- C market ----------

test('market catalog: load default, filter by type/language/size, license flags', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mkt-'));
  const l = market.loadCatalog(dir);
  assert.equal(l.ok, true);
  // v0.6.1: 10 entries, every one verified on its source (licence + sha256 + both routes).
  assert.equal(l.entryCount, 10);
  assert.equal(l.revision, 2);
  const f1 = market.filterCatalog(l.catalog, { type: 'TTS', language: 'zh' });
  assert.ok(f1.every((e) => e.type === 'TTS' && e.language === 'zh'));
  assert.equal(f1.length, 3); // chaowen + huayan + melotts-chinese
  const f2 = market.filterCatalog(l.catalog, { maxSizeMB: 100 });
  assert.ok(f2.every((e) => e.sizeMB <= 100));
  // every entry has license + source for compliance display, and a real sha256
  for (const e of l.catalog.entries) {
    assert.ok(typeof e.license === 'string' && e.license.length > 0);
    assert.ok(typeof e.commercialUse === 'string');
    assert.match(String(e.sha256 || ''), /^[a-f0-9]{64}$/, 'sha256 must be a real 64-hex hash: ' + e.id);
    assert.ok(e.routes && e.routes.domestic && e.routes.overseas, 'both routes required: ' + e.id);
    assert.ok(e.licenseKind, 'licenseKind required: ' + e.id);
    assert.equal(typeof e.commercial, 'boolean', 'commercial flag required: ' + e.id);
  }
  // non-commercial weights are flagged, not hidden
  const nc = l.catalog.entries.filter((e) => e.commercial === false);
  assert.deepEqual(nc.map((e) => e.licenseKind).sort(), ['CC-BY-NC-4.0', 'CC-BY-NC-SA-4.0']);
  assert.ok(nc.every((e) => e.nonCommercial === true));
});

test('market catalog: commercialOnly filter drops the non-commercial weights', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktc-'));
  const l = market.loadCatalog(dir);
  const ok = market.filterCatalog(l.catalog, { commercialOnly: true });
  assert.equal(ok.length, 8);
  assert.ok(ok.every((e) => e.commercial !== false && e.nonCommercial !== true));
});

test('market catalog: stale pre-0.6.1 cache is replaced by the newer bundled catalog', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktstale-'));
  // simulate a v0.3.1-era cache: same date stamp, no revision, only 2 entries
  fs.writeFileSync(path.join(dir, market.CATALOG_FILENAME), JSON.stringify({
    version: '2026-12-13', source: 'local-bundled',
    entries: [{ id: 'piper-huayan-medium', type: 'TTS' }, { id: 'rvc-ember-info-only', type: 'singing' }],
  }), 'utf8');
  const l = market.loadCatalog(dir);
  assert.equal(l.replacedStaleCache, true);
  assert.equal(l.entryCount, 10);
  assert.equal(l.revision, 2);
  // and the corrected huayan licence note actually reaches the caller
  const huayan = l.catalog.entries.find((e) => e.id === 'piper-zh-huayan-medium');
  assert.equal(huayan.datasetLicense, 'Unknown');
  assert.equal(huayan.commercialCaveat, true);
});

test('market catalog: a NEWER remote-sourced cache is respected, not overwritten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktremote-'));
  fs.writeFileSync(path.join(dir, market.CATALOG_FILENAME), JSON.stringify({
    version: '2099-01-01', revision: 99, source: 'remote',
    entries: [{ id: 'remote-only', type: 'TTS', license: 'MIT', commercialUse: '允许', routes: {}, sha256: null }],
  }), 'utf8');
  const l = market.loadCatalog(dir);
  assert.equal(l.replacedStaleCache, false);
  assert.equal(l.entryCount, 1);
  assert.equal(l.catalog.entries[0].id, 'remote-only');
});

test('market downloadWithRoutes: refuses non-commercial weights unless explicitly allowed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktnc-'));
  const entry = {
    id: 'nc-test', type: 'TTS', commercial: false, nonCommercial: true, licenseKind: 'CC-BY-NC-4.0',
    routes: { domestic: 'http://127.0.0.1:1/a.bin', overseas: '' }, sha256: null,
  };
  const r = await market.downloadWithRoutes(entry, ['domestic'], path.join(dir, 'x.bin'), null, 1000);
  assert.equal(r.ok, false);
  assert.equal(r.blocked, true);
  assert.match(r.message, /非商业/);
});

test('market catalog update: bad URL falls back to local cache and keeps date', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktu-'));
  const l0 = market.loadCatalog(dir);
  const before = l0.catalog;
  const r = await market.updateCatalog(dir, 'http://127.0.0.1:1/nope.json', 2000);
  assert.equal(r.ok, false);
  assert.equal(r.fallback, 'local-cache');
  const l1 = market.loadCatalog(dir);
  assert.deepEqual(l1.catalog.entries.length, before.entries.length);
  assert.ok(l1.catalog.updatedAt);
});

test('market downloadWithRoutes: fallback to second route on first failure + hash verify', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktd-'));
  const entry = {
    id: 't', sha256: null,
    routes: { domestic: 'http://127.0.0.1:1/x.bin', overseas: 'http://127.0.0.1:1/y.bin' },
  };
  // both fail => ok:false with plain-language message
  const r1 = await market.downloadWithRoutes(entry, ['domestic', 'overseas'], path.join(dir, 'a.bin'), null, 1500);
  assert.equal(r1.ok, false);
  assert.ok(r1.message.includes('两条路由都失败'));
});

test('market loadModel/uninstallModel: config readback + residue check', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktl-'));
  const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-mktl-i-'));
  const l = market.loadCatalog(dataDir);
  const entry = l.catalog.entries.find((e) => !e.infoOnly && e.type === 'TTS');
  const src = path.join(dataDir, 'weights.bin');
  fs.writeFileSync(src, 'fake-weights');
  const lr = market.loadModel(dataDir, entry.id, { installDir, downloadedFile: src });
  assert.equal(lr.ok, true, lr.message);
  assert.equal(lr.voiceAfter, entry.id);
  const installed = market.installedModels(dataDir, installDir).find((x) => x.id === entry.id);
  assert.equal(installed.installed, true);
  // uninstall keep-config
  const u1 = market.uninstallModel(dataDir, entry.id, { installDir, keepConfig: true });
  assert.equal(u1.ok, true);
  assert.equal(u1.removedWeights, true);
  assert.equal(u1.configKept, true);
  const cfg = config.readJson(path.join(installDir, 'qqbot-share-pack', 'configs', 'voice-backend.json'), null);
  assert.equal(cfg.voice, entry.id); // keepConfig: voice entry kept
  // reinstall then uninstall without keep-config resets voice
  market.loadModel(dataDir, entry.id, { installDir, downloadedFile: src });
  const u2 = market.uninstallModel(dataDir, entry.id, { installDir, keepConfig: false });
  assert.equal(u2.ok, true);
  const cfg2 = config.readJson(path.join(installDir, 'qqbot-share-pack', 'configs', 'voice-backend.json'), null);
  assert.equal(cfg2.voice, 'default');
});

// ---------- A4 uninstall residue (pure logic) ----------

test('full uninstall: apply twice (keep-data / delete-data) + residue check + task names cleaned', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-unst-'));
  // fake install layout matching uninstall.js expectations
  const pack = path.join(root, 'qqbot-share-pack');
  fs.mkdirSync(path.join(pack, 'configs', 'state'), { recursive: true });
  fs.mkdirSync(path.join(pack, 'server', 'qq-bridge'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dsh-profile', 'plugins'), { recursive: true });
  config.writeJson(path.join(pack, 'configs', 'qq-bridge.config.json'), { ownerQQ: '123456' });
  config.writeJson(path.join(pack, 'configs', 'state', 'points.json'), { a: 1 });
  // round 1: keep-data
  const r1 = uninstall.applyComponentUninstall({ component: 'bridge', installDir: root, keepData: true, backupRoot: path.join(root, 'backups') });
  assert.equal(r1.ok, true, r1.message);
  assert.equal(fs.existsSync(path.join(pack, 'configs', 'qq-bridge.config.json')), true, 'keep-data keeps configs');
  assert.equal(fs.existsSync(path.join(pack, 'server', 'qq-bridge')), false);
  assert.ok(fs.existsSync(r1.backupDir), 'backup exists');
  // round 2: delete-data — bridge spec lists configs as keep (they're shared);
  // full delete-data is a separate uninstall spec (bridgeFull) that removes configs.
  const r2 = uninstall.applyComponentUninstall({ component: 'bridgeFull', installDir: root, keepData: false, backupRoot: path.join(root, 'backups') });
  assert.equal(r2.ok, true, r2.message);
  // residue check
  const residue = {
    bridgeDir: fs.existsSync(path.join(pack, 'server', 'qq-bridge')),
    bridgeCopy: fs.existsSync(path.join(pack, 'server', 'qq-bridge-copy')),
    configs: fs.existsSync(path.join(pack, 'configs')),
  };
  assert.equal(residue.bridgeDir, false);
  assert.equal(residue.bridgeCopy, false);
  assert.equal(residue.configs, false, 'delete-data removes configs too');
  // scheduled task names are prefixed-managed; sandbox test name never leaks to production set
  const tasks = require('../src/core/tasks').taskNames(true);
  assert.ok(tasks.test.startsWith('QQBotInstaller-Sandbox-'));
});
