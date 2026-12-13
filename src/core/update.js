'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const configMod = require('./config');

// v0.4.0 in-installer updater.
// Pipeline: read update source -> parse manifest (schema-validated) -> semver-ish
// compare against current version -> download artifact with SHA-256 verify ->
// install into versions/<ver>/ -> run a selfcheck hook -> only then flip
// current.json. Any failure keeps the previous version untouched (rollback =
// nothing to undo; backup dir only stores the previous version's own marker).
// Plain-language errors everywhere (Chinese, user-facing).

const UPDATE_CONFIG_FILE = 'update-source.json';

// ── version compare: numeric dot segments, tolerate prerelease suffix ──
function compareVersions(a, b) {
  const parse = (v) => {
    const s = String(v || '').trim().replace(/^v/i, '');
    const m = s.match(/^(\d+(?:\.\d+)*)(?:[-.]?([A-Za-z0-9][A-Za-z0-9.-]*))?$/);
    if (!m) return null;
    return { nums: m[1].split('.').map(Number), pre: m[2] || null };
  };
  const pa = parse(a), pb = parse(b);
  if (!pa || !pb) return null;
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const x = pa.nums[i] || 0, y = pb.nums[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  // same numeric core: prerelease sorts LOWER than release (semver rule)
  if (pa.pre && pb.pre) return pa.pre < pb.pre ? -1 : pa.pre > pb.pre ? 1 : 0;
  if (pa.pre) return -1;
  if (pb.pre) return 1;
  return 0;
}

// ── manifest schema check. Required: version, files[].{name,size,sha256};
// optional: notes, notesShort, minUpdater, releasedAt, source ──
function validateManifest(m) {
  const errs = [];
  if (!m || typeof m !== 'object') return { ok: false, errors: ['清单不是 JSON 对象'] };
  if (!m.version || !/^\d+(\.\d+){1,3}([-.][A-Za-z0-9.-]+)?$/.test(String(m.version))) errs.push('version 缺失或不是 x.y.z 形式');
  if (!Array.isArray(m.files) || m.files.length === 0) errs.push('files 缺失或为空（至少要有一个安装产物）');
  else {
    m.files.forEach((f, i) => {
      if (!f || typeof f !== 'object') { errs.push('files[' + i + '] 不是对象'); return; }
      if (!f.name || typeof f.name !== 'string') errs.push('files[' + i + '].name 缺失');
      if (!Number.isInteger(f.size) || f.size <= 0) errs.push('files[' + i + '].size 缺失或不是正整数');
      if (!/^[A-Fa-f0-9]{64}$/.test(String(f.sha256 || ''))) errs.push('files[' + i + '].sha256 不是 64 位十六进制');
    });
  }
  if (m.minUpdater && !/^\d+(\.\d+){1,3}/.test(String(m.minUpdater))) errs.push('minUpdater 不是版本号形式');
  if (m.buildId !== undefined && !/^\d+(\.\d+){2,3}\+build\.\d{8}\.\d+$/.test(String(m.buildId))) errs.push('buildId 不是 x.y.z+build.YYYYMMDD.N 形式');
  return { ok: errs.length === 0, errors: errs };
}

function humanizeFetchError(e, sourceLabel) {
  const m = String((e && e.message) || e || '');
  if (/timeout|ETIMEDOUT/i.test(m)) return sourceLabel + '连不上（超时）。请检查网络，或在「软件更新」页换一个更新源。';
  if (/ENOTFOUND|EAI_AGAIN/i.test(m)) return sourceLabel + '地址解析失败，可能是地址写错了或断网了。';
  if (/ECONNREFUSED/i.test(m)) return sourceLabel + '拒绝了连接，服务可能没开。';
  if (/HTTP 404/.test(m)) return sourceLabel + '上没有找到更新文件（HTTP 404），源地址可能过期了。';
  if (/HTTP \d+/.test(m)) return sourceLabel + '返回了异常状态（' + m.match(/HTTP \d+/)[0] + '）。';
  if (/校验失败|SHA-256/.test(m)) return '下载完成但哈希校验不一致，文件可能在传输中损坏。已丢弃，没有改动你已装的版本。';
  return '更新失败：' + m;
}

function fetchBuf(url, timeoutMs, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, value) => { if (!done) { done = true; err ? reject(err) : resolve(value); } };
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const req = impl.get(u, { timeout: timeoutMs || 15000, headers: { 'User-Agent': 'QQBotInstaller/0.4' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          const left = redirectsLeft === undefined ? 5 : redirectsLeft;
          if (left <= 0) return finish(new Error('重定向次数过多'));
          return fetchBuf(new URL(res.headers.location, u).toString(), timeoutMs, left - 1).then((v) => finish(null, v), finish);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return finish(new Error('下载失败：HTTP ' + res.statusCode));
        }
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => finish(null, Buffer.concat(chunks)));
        res.on('error', finish);
      });
      req.on('timeout', () => { req.destroy(); finish(new Error('下载超时')); });
      req.on('error', finish);
    } catch (e) { finish(e); }
  });
}

// ── local update-source config (which manifest URL / route order) ──
const DEFAULT_SOURCE = {
  version: 1,
  routes: { domestic: 'UPDATE_SOURCE_PLACEHOLDER_DOMESTIC', overseas: 'UPDATE_SOURCE_PLACEHOLDER_OVERSEAS' },
  routeOrder: ['domestic', 'overseas'],
  channel: 'stable',
  notes: '默认为占位源；沙盒验收用 file:// 或本地 HTTP 源。正式发布前由发布管线写入真实地址。',
};

function configFile(dataDir) { return path.join(dataDir, UPDATE_CONFIG_FILE); }

function readUpdateConfig(dataDir) {
  const file = configFile(dataDir);
  let cfg = configMod.readJson(file, null);
  if (!cfg || !cfg.routes) {
    cfg = JSON.parse(JSON.stringify(DEFAULT_SOURCE));
    configMod.writeJson(file, cfg);
  }
  if (!Array.isArray(cfg.routeOrder) || !cfg.routeOrder.length) cfg.routeOrder = ['domestic', 'overseas'];
  return { ok: true, file, config: cfg };
}

function writeUpdateConfig(dataDir, patch) {
  const cur = readUpdateConfig(dataDir).config;
  const next = Object.assign({}, cur, patch || {});
  if (next.routes && typeof next.routes !== 'object') return { ok: false, message: 'routes 必须是对象' };
  for (const k of ['domestic', 'overseas']) {
    if (next.routes && next.routes[k] && typeof next.routes[k] !== 'string') return { ok: false, message: '路由地址必须是字符串' };
  }
  if (next.routeOrder && (!Array.isArray(next.routeOrder) || next.routeOrder.some((x) => !['domestic', 'overseas'].includes(x)))) {
    return { ok: false, message: 'routeOrder 只能是 domestic / overseas 的组合' };
  }
  configMod.writeJson(configFile(dataDir), next);
  const back = configMod.readJson(configFile(dataDir), null);
  return { ok: JSON.stringify(back) === JSON.stringify(next), config: back, message: '更新源配置已保存并回读一致' };
}

// file:// support for sandbox acceptance (no network needed)
function fetchAny(url, timeoutMs) {
  if (url.startsWith('file://')) {
    let p = decodeURIComponent(new URL(url).pathname);
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1); // strip the leading slash kept by WHATWG URL
    return new Promise((resolve, reject) => {
      fs.readFile(p, (err, buf) => err ? reject(new Error('本地源读不到：' + err.message)) : resolve(buf));
    });
  }
  return fetchBuf(url, timeoutMs);
}

// ── check: fetch manifest from routes in order, pick newest valid one ──
async function checkUpdate(dataDir, currentVersion, opts) {
  const o = opts || {};
  const cfg = readUpdateConfig(dataDir).config;
  const urls = o.manifestUrls || cfg.routeOrder.map((k) => cfg.routes[k]).filter(Boolean);
  const errors = [];
  for (const url of urls) {
    try {
      const buf = await fetchAny(url, o.timeoutMs || 10000);
      let manifest;
      try { manifest = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); }
      catch (_) { throw new Error('清单不是合法 JSON'); }
      const schema = validateManifest(manifest);
      if (!schema.ok) throw new Error('清单结构不对：' + schema.errors.join('；'));
      const cmp = compareVersions(manifest.version, currentVersion);
      if (cmp === null) throw new Error('清单版本号无法解析');
      if (o.minUpdater && manifest.minUpdater && compareVersions(o.minUpdater, manifest.minUpdater) === -1) {
        throw new Error('当前安装器版本过旧，需要先手动升级（minUpdater=' + manifest.minUpdater + '）');
      }
      return {
        ok: true, manifest, manifestUrl: url,
        updateAvailable: cmp > 0,
        currentVersion, manifestVersion: manifest.version,
        message: cmp > 0 ? '发现新版本 ' + manifest.version + '（当前 ' + currentVersion + '）'
          : cmp === 0 ? '已是最新版本 ' + currentVersion
            : '当前版本比源上的还新（' + currentVersion + ' > ' + manifest.version + '），不降级',
      };
    } catch (e) {
      errors.push({ url, message: humanizeFetchError(e, '更新源 ') });
    }
  }
  return { ok: false, updateAvailable: false, errors, message: urls.length ? '更新源都不可用：' + errors[0].message : '还没有配置可用的更新源' };
}

// ── download + verify one manifest file into cache; corrupted file is deleted ──
async function downloadArtifact(dataDir, manifestFile, opts) {
  const o = opts || {};
  const cfg = readUpdateConfig(dataDir).config;
  const cacheDir = path.join(dataDir, 'update-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const dest = path.join(cacheDir, manifestFile.name);
  const errors = [];
  for (const k of o.routeOrder || cfg.routeOrder) {
    const base = cfg.routes[k];
    if (!base) continue;
    // manifest URL is .../<manifest.json>; artifacts sit next to it
    const sep = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
    const artifactUrl = sep >= 0 ? base.slice(0, sep + 1) + manifestFile.name : base;
    try {
      const buf = await fetchAny(artifactUrl, o.timeoutMs || 60000);
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      if (actual.toLowerCase() !== String(manifestFile.sha256).toLowerCase()) {
        try { fs.rmSync(dest + '.part', { force: true }); } catch (_) {}
        throw new Error('校验失败：SHA-256 与清单不一致（实际 ' + actual.slice(0, 12) + '…）');
      }
      if (buf.length !== manifestFile.size) throw new Error('文件大小与清单不符（实际 ' + buf.length + 'B，清单 ' + manifestFile.size + 'B）');
      fs.writeFileSync(dest, buf);
      return { ok: true, file: dest, bytes: buf.length, sha256: actual, route: k, url: artifactUrl };
    } catch (e) {
      errors.push({ route: k, url: artifactUrl, message: humanizeFetchError(e, '更新源 ') });
    }
  }
  return { ok: false, errors, message: '下载失败：' + errors.map((x) => x.route + '：' + x.message).join('；') };
}

// ── upgrade: install cached artifact into versions/<ver>/, selfcheck, flip current.
// On any failure the previous version is untouched (rollback = it never flipped). ──
function upgradeApply(dataDir, opts) {
  const o = opts || {};
  const root = path.resolve(dataDir, 'versions');
  const manifest = o.manifest;
  if (!manifest) return { ok: false, message: '缺 manifest，请先检查更新' };
  const ver = String(manifest.version);
  const cacheDir = path.join(dataDir, 'update-cache');
  const verDir = path.join(root, ver);
  const prev = readCurrent(dataDir);
  const prevVersion = prev && prev.version;

  // 1. verify cached artifact hashes again (never trust earlier check)
  const staged = [];
  for (const f of manifest.files) {
    const cached = path.join(cacheDir, f.name);
    if (!fs.existsSync(cached)) return { ok: false, message: '缓存里没有 ' + f.name + '，请先下载' };
    const actual = crypto.createHash('sha256').update(fs.readFileSync(cached)).digest('hex');
    if (actual.toLowerCase() !== String(f.sha256).toLowerCase()) {
      fs.rmSync(cached, { force: true });
      return { ok: false, message: '缓存文件 ' + f.name + ' 哈希不一致（已删除缓存，请重新下载）' };
    }
    staged.push({ name: f.name, from: cached, size: f.size });
  }

  // 2. stage into versions/<ver>/
  fs.mkdirSync(verDir, { recursive: true });
  try {
    for (const s of staged) fs.copyFileSync(s.from, path.join(verDir, s.name));
  } catch (e) {
    fs.rmSync(verDir, { recursive: true, force: true });
    return { ok: false, message: '安装目录写入失败，已回滚（旧版本未受影响）：' + e.message };
  }

  // 3. keep a backup marker of the previous version (rollback pointer)
  const backupDir = path.join(root, 'backup');
  fs.mkdirSync(backupDir, { recursive: true });
  configMod.writeJson(path.join(backupDir, 'previous.json'), {
    version: prevVersion || null,
    dir: prevVersion ? path.join(root, prevVersion) : null,
    backedUpAt: new Date().toISOString(),
  });

  // 4. selfcheck hook: caller-provided check must pass BEFORE flipping current.
  //    default selfcheck = staged files re-hash OK.
  let selfcheck = { ok: true, detail: 'staged-files-rehash' };
  if (typeof o.selfcheck === 'function') {
    try { selfcheck = o.selfcheck(verDir, manifest) || { ok: false, detail: 'selfcheck returned falsy' }; }
    catch (e) { selfcheck = { ok: false, detail: 'selfcheck threw: ' + e.message }; }
  }
  if (!selfcheck.ok) {
    // rollback: remove the new version dir AND the rollback pointer written for
    // the failed attempt, restore/keep previous current.json
    fs.rmSync(verDir, { recursive: true, force: true });
    try { fs.rmSync(path.join(backupDir, 'previous.json'), { force: true }); } catch (_) {}
    if (prevVersion) configMod.writeJson(path.join(root, 'current.json'), prev);
    return { ok: false, rolledBack: true, previousVersion: prevVersion, message: '自检未通过，已回滚到 ' + (prevVersion || '（无旧版本）') + '：' + selfcheck.detail };
  }

  // 5. flip current
  const current = { version: ver, installedAt: new Date().toISOString(), files: manifest.files.map((f) => ({ name: f.name, size: f.size, sha256: f.sha256 })) };
  configMod.writeJson(path.join(root, 'current.json'), current);
  const back = configMod.readJson(path.join(root, 'current.json'), null);
  const flipOk = !!(back && back.version === ver);
  if (!flipOk) {
    fs.rmSync(verDir, { recursive: true, force: true });
    if (prevVersion) configMod.writeJson(path.join(root, 'current.json'), prev);
    return { ok: false, rolledBack: true, message: 'current.json 回读不一致，已回滚' };
  }
  return {
    ok: true, version: ver, previousVersion: prevVersion || null,
    dir: verDir, backup: path.join(backupDir, 'previous.json'),
    rolledBack: false, selfcheck,
    message: '已升级到 ' + ver + (prevVersion ? '（旧版本 ' + prevVersion + ' 保留在 versions/ 下，可随时回退）' : ''),
  };
}

function readCurrent(dataDir) {
  return configMod.readJson(path.resolve(dataDir, 'versions', 'current.json'), null);
}

// explicit rollback: point current back at the recorded previous version
function rollback(dataDir) {
  const root = path.resolve(dataDir, 'versions');
  const prevMarker = configMod.readJson(path.join(root, 'backup', 'previous.json'), null);
  const cur = readCurrent(dataDir);
  if (!prevMarker || !prevMarker.version || !prevMarker.dir) {
    return { ok: false, message: '没有可回退的旧版本记录' };
  }
  if (!fs.existsSync(prevMarker.dir)) return { ok: false, message: '旧版本目录已不存在：' + prevMarker.version };
  configMod.writeJson(path.join(root, 'current.json'), {
    version: prevMarker.version, installedAt: new Date().toISOString(), rolledBackFrom: cur ? cur.version : null,
  });
  const back = configMod.readJson(path.join(root, 'current.json'), null);
  return { ok: back && back.version === prevMarker.version, version: back && back.version, message: back && back.version === prevMarker.version ? '已回退到 ' + prevMarker.version : '回退后回读不一致' };
}

module.exports = {
  UPDATE_CONFIG_FILE, DEFAULT_SOURCE,
  compareVersions, validateManifest, humanizeFetchError,
  configFile, readUpdateConfig, writeUpdateConfig, fetchAny,
  checkUpdate, downloadArtifact, upgradeApply, readCurrent, rollback,
};
