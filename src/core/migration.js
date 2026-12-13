'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const configMod = require('./config');
const settings = require('./settings');
const featuresMod = require('./features');

// v0.6.0 migration export/import. Collects every user-owned artifact of an
// install (config / persona cards / memory & points ledgers / feature manifest
// / profile plugins) into one migration package (zip). Encryption is optional
// and password-based with standard crypto only (scrypt KDF + AES-256-CBC +
// HMAC-SHA256 Encrypt-then-MAC). Secrets (API keys / tokens) are NOT exported
// by default; the export manifest records exactly what was collected so the
// user previews it before anything is written.

const MIGRATION_FORMAT = 'qqbot-migration';
const MIGRATION_FORMAT_VERSION = 1;
const OMITTED = '__MIGRATION_OMITTED__';

// bridge config keys that hold credentials: recorded as omitted in the export.
const BRIDGE_SECRET_PATHS = ['dsh.apiKey', 'dsh.authToken', 'snowluma.accessToken', 'consoleToken'];

function stripBom(buf) {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.slice(3);
  return buf;
}

function readRaw(file) {
  if (!fs.existsSync(file)) return null;
  return stripBom(fs.readFileSync(file));
}

function sha256buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function setByPath(obj, dotted, value) {
  const parts = String(dotted).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

// ── collection: every entry { key, root, file, kind, sha256, note } ──
// root: 'install' (relative to installDir) or 'data' (relative to dataDir).
// kind: settings (validated through CONFIG_SPECS, settingsRoot = install/qqbot-share-pack),
//       file (copied as-is), json, manifest (feature manifest), dir (plugin dir).
function collectEntries(installDir, dataDir) {
  const entries = [];
  const missing = [];
  const pack = path.join(installDir, 'qqbot-share-pack');
  const configs = path.join(pack, 'configs');

  // 1) all nine settings-managed config types (skip ones not yet on disk)
  for (const key of Object.keys(settings.CONFIG_SPECS)) {
    const rel = 'qqbot-share-pack/' + settings.CONFIG_SPECS[key].file.replace(/\\/g, '/');
    const file = path.join(pack, settings.CONFIG_SPECS[key].file);
    if (!fs.existsSync(file)) { missing.push(key); continue; }
    const bytes = readRaw(file);
    const entry = { key: 'settings-' + key, root: 'install', file: rel, kind: 'settings', settingsKey: key, sha256: sha256buf(bytes), size: bytes.length };
    // secrets are NOT exported: the bridge config credentials are blanked.
    if (key === 'bridge') {
      const json = JSON.parse(bytes.toString('utf8'));
      const omitted = [];
      for (const p of BRIDGE_SECRET_PATHS) {
        let cur = json, found = false;
        const parts = p.split('.');
        for (let i = 0; i < parts.length - 1; i++) { cur = cur && cur[parts[i]]; }
        const last = parts[parts.length - 1];
        if (cur && typeof cur === 'object' && cur[last] !== undefined && cur[last] !== '') {
          setByPath(json, p, OMITTED);
          found = true;
        }
        if (found) omitted.push(p);
      }
      entry.omittedSecrets = omitted;
      entry.bytes = Buffer.from(JSON.stringify(json, null, 2) + '\n', 'utf8');
      entry.sha256 = sha256buf(entry.bytes);
    }
    entry.bytesLen = (entry.bytes || bytes).length;
    entries.push(entry);
  }

  // 2) persona cards: every roles/*.md (current card included)
  const rolesDir = path.join(configs, 'roles');
  if (fs.existsSync(rolesDir)) {
    for (const f of fs.readdirSync(rolesDir)) {
      if (!/\.md$/i.test(f)) continue;
      const file = path.join(rolesDir, f);
      const bytes = readRaw(file);
      const rel = 'qqbot-share-pack/configs/roles/' + f;
      entries.push({ key: 'file:' + rel, root: 'install', file: rel, kind: 'file', sha256: sha256buf(bytes), size: bytes.length, persona: true });
    }
  }
  // current-role pointer
  const curRole = path.join(configs, 'state', 'current-role.json');
  if (fs.existsSync(curRole)) {
    const bytes = readRaw(curRole);
    entries.push({ key: 'file:current-role', root: 'install', file: 'qqbot-share-pack/configs/state/current-role.json', kind: 'json', sha256: sha256buf(bytes), size: bytes.length });
  }

  // 3) memory / points ledgers (user data, not templates)
  for (const name of ['points.json', 'shared-pool.json', 'qzone-ledgers.md', 'stickers.json']) {
    const file = path.join(configs, 'state', name);
    if (!fs.existsSync(file)) continue;
    const bytes = readRaw(file);
    entries.push({ key: 'file:state-' + name, root: 'install', file: 'qqbot-share-pack/configs/state/' + name, kind: name.endsWith('.json') ? 'json' : 'file', sha256: sha256buf(bytes), size: bytes.length, userData: true });
  }

  // 4) feature manifest (what was selected at install time; lives in dataDir)
  const manifestFile = path.join(dataDir, 'install-manifest.json');
  if (fs.existsSync(manifestFile)) {
    const bytes = readRaw(manifestFile);
    entries.push({ key: 'install-manifest', root: 'data', file: 'install-manifest.json', kind: 'manifest', sha256: sha256buf(bytes), size: bytes.length });
  }

  // 5) profile plugins (persona-market/plugin-market loads live here)
  const profPlugins = path.join(installDir, 'dsh-profile', 'plugins');
  if (fs.existsSync(profPlugins)) {
    for (const d of fs.readdirSync(profPlugins, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      let count = 0;
      const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walk(p); else { count++; }
        }
      };
      walk(path.join(profPlugins, d.name));
      entries.push({
        key: 'plugin:' + d.name, root: 'install', file: 'dsh-profile/plugins/' + d.name, kind: 'dir',
        files: count, plugin: true, note: 'profile 插件目录整体打包',
      });
    }
  }
  // profile cordis.patch.yml (wiring of those plugins)
  const patchFile = path.join(installDir, 'dsh-profile', 'cordis.patch.yml');
  if (fs.existsSync(patchFile)) {
    const bytes = readRaw(patchFile);
    entries.push({ key: 'file:cordis-patch', root: 'install', file: 'dsh-profile/cordis.patch.yml', kind: 'file', sha256: sha256buf(bytes), size: bytes.length });
  }
  return { entries, missing };
}

// ── export manifest (what the preview shows) ──
function buildManifest(installDir, dataDir, opts) {
  const o = opts || {};
  const { entries, missing } = collectEntries(installDir, dataDir);
  return {
    format: MIGRATION_FORMAT,
    formatVersion: MIGRATION_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    encrypted: !!o.encrypt,
    kdf: o.encrypt ? 'scrypt(N=16384,r=8,p=1) + AES-256-CBC + HMAC-SHA256(Encrypt-then-MAC)' : null,
    sourceVersion: (() => { try { return require('../../package.json').version || ''; } catch (_) { return ''; } })(),
    entries,
    missingSettings: missing,
    secretsPolicy: 'secrets NOT exported: bridge config credentials are recorded as "' + OMITTED + '"; fill them again after import',
    counts: {
      settings: entries.filter((e) => e.kind === 'settings').length,
      persona: entries.filter((e) => e.persona).length,
      userData: entries.filter((e) => e.userData).length,
      plugins: entries.filter((e) => e.plugin).length,
      total: entries.length,
    },
  };
}

function previewExport(installDir, dataDir) {
  const manifest = buildManifest(installDir, dataDir, {});
  return { ok: true, manifest, summary: manifest.counts, omittedSecrets: (manifest.entries.find((e) => e.settingsKey === 'bridge') || {}).omittedSecrets || [] };
}

// resolve an entry's absolute path under the right root
function entryPath(targetInstall, targetData, entry) {
  return entry.root === 'data' ? path.join(targetData, entry.file) : path.join(targetInstall, entry.file);
}

// ── zip assembly ──
function zipFromManifest(installDir, dataDir, manifest) {
  const zip = new AdmZip();
  zip.addFile('migration-manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  for (const e of manifest.entries) {
    if (e.kind === 'dir') {
      const dir = entryPath(installDir, dataDir, e);
      if (!fs.existsSync(dir)) throw new Error('打包失败：目录不存在 ' + e.file);
      zip.addLocalFolder(dir, 'files/' + e.file.replace(/\\/g, '/'));
    } else {
      const file = entryPath(installDir, dataDir, e);
      const bytes = readRaw(file);
      if (!bytes) throw new Error('打包失败：文件不存在 ' + e.file);
      // bridge secrets were blanked in the manifest copy: re-apply blanking here
      let payload = bytes;
      if (e.kind === 'settings' && e.settingsKey === 'bridge') {
        payload = e.bytes;
      }
      zip.addFile('files/' + e.file.replace(/\\/g, '/'), payload);
    }
  }
  return zip;
}

// ── standard crypto: scrypt KDF -> AES-256-CBC -> HMAC-SHA256 (EtM) ──
function deriveKeys(password, salt) {
  const master = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return { enc: master.slice(0, 32), mac: master.slice(32, 64) };
}

function encryptPayload(plain, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(16);
  const { enc, mac } = deriveKeys(password, salt);
  const cipher = crypto.createCipheriv('aes-256-cbc', enc, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const macTag = crypto.createHmac('sha256', mac).update(Buffer.concat([salt, iv, ct])).digest();
  return { salt, iv, ct, macTag };
}

function decryptPayload(blob, password) {
  if (blob.length < 17 + 32 + 16) throw new Error('SHORT');
  const salt = blob.slice(0, 16);
  const iv = blob.slice(16, 32);
  const macTag = blob.slice(blob.length - 32);
  const ct = blob.slice(32, blob.length - 32);
  const { enc, mac } = deriveKeys(password, salt);
  const expect = crypto.createHmac('sha256', mac).update(Buffer.concat([salt, iv, ct])).digest();
  if (!crypto.timingSafeEqual(expect, macTag)) throw new Error('BAD-MAC');
  const decipher = crypto.createDecipheriv('aes-256-cbc', enc, iv);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

// ── export: write the package file. encrypted=true wraps the whole zip. ──
function exportPackage(installDir, dataDir, destFile, opts) {
  const o = opts || {};
  const manifest = buildManifest(installDir, dataDir, { encrypt: !!o.password });
  if (o.password && String(o.password).length < 4) {
    return { ok: false, message: '加密口令至少要 4 个字符；留空则导出不加密的包' };
  }
  const zip = zipFromManifest(installDir, dataDir, manifest);
  let out = zip.toBuffer();
  if (o.password) {
    const { salt, iv, ct, macTag } = encryptPayload(out, o.password);
    out = Buffer.concat([salt, iv, ct, macTag]);
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, out);
  const back = fs.readFileSync(destFile);
  return {
    ok: back.equals(out),
    file: destFile,
    size: out.length,
    sha256: sha256buf(out),
    encrypted: !!o.password,
    manifest,
    message: (o.password ? '已导出加密迁移包（' : '已导出迁移包（') + manifest.entries.length + ' 项；密钥没有导出，导入后需重新填写',
  };
}

// ── import: read package (decrypt if needed), verify, back up conflicts, restore, verify readback ──
function listPackage(packageFile, password) {
  let blob = fs.readFileSync(packageFile);
  let decrypted = false;
  const head = blob.slice(0, 4);
  const isZip = head[0] === 0x50 && head[1] === 0x4B;
  if (!isZip) {
    if (!password) return { ok: false, encrypted: true, message: '这个迁移包是加密的，请输入导出时设置的口令' };
    try { blob = decryptPayload(blob, password); decrypted = true; }
    catch (e) {
      if (e.message === 'BAD-MAC') return { ok: false, encrypted: true, message: '口令不对，或者包被改过——已拒绝导入，目标目录没有任何改动' };
      return { ok: false, encrypted: true, message: '迁移包损坏或不是本安装器导出的格式，已拒绝导入' };
    }
  }
  let zip;
  try { zip = new AdmZip(blob); } catch (_) { return { ok: false, message: '迁移包损坏（不是合法的 zip 结构），已拒绝导入' }; }
  const mf = zip.getEntry('migration-manifest.json');
  if (!mf) return { ok: false, message: '迁移包里没有 migration-manifest.json，不是本安装器导出的包' };
  let manifest;
  try { manifest = JSON.parse(mf.getData().toString('utf8').replace(/^\uFEFF/, '')); }
  catch (_) { return { ok: false, message: '迁移清单不是合法 JSON，包可能被截断或改过' }; }
  if (!manifest || manifest.format !== MIGRATION_FORMAT || !Array.isArray(manifest.entries)) {
    return { ok: false, message: '迁移清单格式不对（缺 format/entries），已拒绝导入' };
  }
  return { ok: true, encrypted: decrypted || manifest.encrypted === true, manifest, zip };
}

function previewImport(packageFile, password) {
  const l = listPackage(packageFile, password);
  if (!l.ok) return l;
  return { ok: true, encrypted: l.encrypted, manifest: l.manifest, summary: l.manifest.counts };
}

function uniqueStamp(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (;;) {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const name = 'migration-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(process.pid);
    if (!fs.existsSync(path.join(dir, name))) return name;
  }
}

// byte/JSON equality after restore; per-entry verification evidence
function verifyRestored(targetInstall, targetData, entry, zip) {
  const target = entryPath(targetInstall, targetData, entry);
  if (entry.kind === 'dir') {
    if (!fs.existsSync(target)) return { ok: false, detail: '目录未还原' };
    let count = 0;
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else count++; } };
    walk(target);
    return { ok: count > 0, detail: count + ' 个文件', count };
  }
  const got = readRaw(target);
  if (!got) return { ok: false, detail: '文件未还原' };
  const zipped = zip.getEntry('files/' + entry.file.replace(/\\/g, '/'));
  if (!zipped) return { ok: false, detail: '包内缺该文件' };
  const want = zipped.getData();
  if (entry.kind === 'settings' && entry.settingsKey === 'bridge') {
    // compare parsed JSON (manifest copy was normalized/secret-blanked)
    let a, b;
    try { a = JSON.parse(got.toString('utf8')); b = JSON.parse(want.toString('utf8')); }
    catch (_) { return { ok: false, detail: 'JSON 解析失败' }; }
    return { ok: JSON.stringify(a) === JSON.stringify(b), detail: JSON.stringify(a) === JSON.stringify(b) ? 'JSON 一致' : '内容不一致' };
  }
  const eq = got.equals(want);
  return { ok: eq && sha256buf(got) === entry.sha256, detail: eq ? '字节一致' : '内容不一致' };
}

function importPackage(targetInstall, packageFile, opts) {
  const o = opts || {};
  const l = listPackage(packageFile, o.password);
  if (!l.ok) return l;
  const manifest = l.manifest;
  const zip = l.zip;
  // targetData defaults to a sibling data dir next to the target install dir
  const targetData = path.resolve(o.dataDir || path.join(path.dirname(path.resolve(targetInstall)), path.basename(path.resolve(targetInstall)) + '-data'));
  const tInstall = path.resolve(targetInstall);
  const tData = path.resolve(targetData);
  const resolvedRoots = { install: tInstall, data: tData };
  const conflicts = [];
  // conflict scan + backup existing files first (target never overwritten silently)
  for (const e of manifest.entries) {
    const target = entryPath(tInstall, tData, e);
    const guard = resolvedRoots[e.root === 'data' ? 'data' : 'install'] + path.sep;
    if (!target.startsWith(guard)) {
      return { ok: false, message: '包内路径越界（' + e.file + '），已拒绝导入' };
    }
    if (e.kind === 'dir') {
      if (fs.existsSync(target)) conflicts.push({ file: e.file, existed: true, action: 'merged（目录合并，同名文件会被包内版本替换）' });
      continue;
    }
    if (fs.existsSync(target)) {
      const backupBase = path.join(resolvedRoots[e.root === 'data' ? 'data' : 'install'], 'backups');
      const backupDir = path.join(backupBase, uniqueStamp(backupBase));
      fs.mkdirSync(backupDir, { recursive: true });
      const dest = path.join(backupDir, e.file.replace(/[\\/]/g, '__'));
      fs.copyFileSync(target, dest);
      conflicts.push({ file: e.file, existed: true, backedUpTo: dest });
    }
  }
  // restore
  const restored = [];
  for (const e of manifest.entries) {
    const target = entryPath(tInstall, tData, e);
    try {
      if (e.kind === 'dir') {
        const srcPrefix = 'files/' + e.file.replace(/\\/g, '/');
        for (const ent of zip.getEntries()) {
          if (!ent.entryName.startsWith(srcPrefix + '/') || ent.isDirectory) continue;
          const rel = ent.entryName.slice(srcPrefix.length + 1);
          const dest = path.join(target, rel);
          const normalized = path.resolve(dest);
          if (!normalized.startsWith(path.resolve(target) + path.sep)) throw new Error('包内路径越界：' + ent.entryName);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, ent.getData());
        }
        restored.push({ file: e.file, ok: true });
      } else {
        const zipped = zip.getEntry('files/' + e.file.replace(/\\/g, '/'));
        if (!zipped) throw new Error('包内缺文件 ' + e.file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, zipped.getData());
        restored.push({ file: e.file, ok: true });
      }
    } catch (err) {
      return { ok: false, message: '还原 ' + e.file + ' 失败：' + err.message, conflicts, restored };
    }
  }
  // readback verification
  const verifications = manifest.entries.map((e) => ({ file: e.file, key: e.key, ...verifyRestored(tInstall, tData, e, zip) }));
  const failed = verifications.filter((v) => !v.ok);
  return {
    ok: failed.length === 0 && restored.length === manifest.entries.length,
    installDir: tInstall,
    dataDir: tData,
    encrypted: l.encrypted,
    conflictsBackedUp: conflicts.length,
    conflicts,
    restoredCount: restored.length,
    verifications,
    failedVerifications: failed,
    manifestCounts: manifest.counts,
    message: failed.length === 0
      ? '导入完成：' + restored.length + ' 项已还原并逐项回读核验一致' + (conflicts.length ? '；' + conflicts.length + ' 个已有文件先备份到了 backups/' : '')
      : failed.length + ' 项回读不一致，见 failedVerifications',
  };
}

// post-import selfcheck: re-collect the target dirs and compare with the manifest
function postImportCheck(targetInstall, packageFile, password, opts) {
  const o = opts || {};
  const l = listPackage(packageFile, password);
  if (!l.ok) return l;
  const tData = path.resolve(o.dataDir || path.join(path.dirname(path.resolve(targetInstall)), path.basename(path.resolve(targetInstall)) + '-data'));
  const again = collectEntries(targetInstall, tData);
  const expected = new Map(l.manifest.entries.filter((e) => e.kind !== 'dir').map((e) => [e.key, e]));
  const got = new Map(again.entries.map((e) => [e.key, e]));
  const checks = [];
  for (const [key, exp] of expected) {
    const g = got.get(key);
    // bridge config differs by design: secrets were blanked at export; the
    // imported copy has the same blanked shape, so compare sha256 directly.
    const same = !!(g && g.sha256 === exp.sha256);
    checks.push({ key, ok: same, expectedSha: exp.sha256, gotSha: g ? g.sha256 : null });
  }
  const extra = [...got.keys()].filter((k) => {
    if (expected.has(k)) return false;
    const g = got.get(k);
    return !!(g && (g.persona || g.plugin || g.userData));
  });
  return {
    ok: checks.every((c) => c.ok),
    checked: checks.length,
    failed: checks.filter((c) => !c.ok),
    extraMigrated: extra,
    message: checks.every((c) => c.ok) ? '导入后自检 PASS：' + checks.length + ' 项与导出清单逐项哈希一致' : '导入后自检有 ' + checks.filter((c) => !c.ok).length + ' 项不一致',
  };
}

module.exports = {
  MIGRATION_FORMAT, MIGRATION_FORMAT_VERSION, OMITTED, BRIDGE_SECRET_PATHS,
  collectEntries, buildManifest, previewExport, exportPackage,
  listPackage, previewImport, importPackage, postImportCheck,
  encryptPayload, decryptPayload,
};
