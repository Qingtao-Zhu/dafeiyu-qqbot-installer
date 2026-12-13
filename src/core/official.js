'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');

// v0.6.1 official DeepSeek desktop feed resolver.
// The official app publishes an electron-updater style YAML feed:
//   https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml
//   version / files[].url / files[].size / files[].sha512 (base64) / releaseDate / stagingPercentage
// We resolve that feed at run time (never hard-code a version), verify the downloaded
// artifact against the feed's sha512, check the Authenticode signer, then hand the
// verified file to the caller. No community source is silently substituted: when the
// feed is unreachable the caller gets a plain-language error and must decide.

const FEED_BASE = 'https://download.deepseek.com/dsh-desk/feeds/win-x64/';
const CHANNELS = { stable: 'latest.yml', nightly: 'nightly.yml', beta: 'beta.yml' };
const OFFICIAL_SIGNER = 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.';
const OFFICIAL_PUBLISHER_PREFIX = 'CN=Hangzhou DeepSeek Artificial Intelligence Co., Ltd.';

function feedUrl(channel) {
  const ch = CHANNELS[channel] ? channel : 'nightly';
  return FEED_BASE + CHANNELS[ch];
}

// ── minimal YAML reader for the electron-updater feed shape ──
// Handles exactly what the feed uses: `key: value`, `key: >-` folded blocks, and
// `files:` / `  - url: ...` list items. Anything else is left untouched; we only
// ever read version/size/sha512/url/releaseDate/stagingPercentage.
function unquote(v) {
  let s = String(v == null ? '' : v).trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) s = s.slice(1, -1);
  return s;
}

function parseFeedYaml(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const out = { files: [] };
  let mode = null; // 'folded' collector target
  let folded = null;
  let inFiles = false;
  let curFile = null;

  const flushFolded = () => {
    if (folded) { folded.host[folded.key] = folded.parts.join(' ').trim(); folded = null; }
  };

  for (const raw of lines) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    // A YAML block scalar's content indent is fixed by its FIRST content line;
    // a line indented less than that ends the scalar (this is what stops the
    // folded `url:` value from swallowing the sibling `size:` key).
    if (folded) {
      const ind = raw.length - raw.trimStart().length;
      if (folded.contentIndent === null) folded.contentIndent = ind;
      if (ind >= folded.contentIndent) { folded.parts.push(raw.trim()); continue; }
      flushFolded();
    }
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (line === 'files:') { inFiles = true; continue; }
    if (inFiles && /^-\s+/.test(line)) {
      curFile = {};
      out.files.push(curFile);
      const rest = line.replace(/^-\s+/, '');
      const m = rest.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
      if (m) assign(curFile, m[1], m[2], indent);
      continue;
    }
    if (inFiles && curFile && indent >= 2) {
      const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
      if (m) assign(curFile, m[1], m[2], indent);
      continue;
    }
    if (indent === 0) {
      inFiles = false;
      const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
      if (m) assign(out, m[1], m[2], indent);
    }
  }
  flushFolded();
  return out;

  function assign(host, key, value, indent) {
    const v = value.trim();
    if (v === '>-' || v === '>' || v === '|' || v === '|-') {
      folded = { host, key, parts: [], contentIndent: null };
      return;
    }
    host[key] = unquote(v);
  }
}

function normalizeFeed(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const files = Array.isArray(parsed.files) ? parsed.files : [];
  const primary = files[0] || {};
  const url = String(primary.url || parsed.path || '');
  const size = Number(primary.size || 0);
  const sha512 = String(primary.sha512 || parsed.sha512 || '').replace(/\s+/g, '');
  return {
    version: String(parsed.version || ''),
    url, size, sha512,
    releaseDate: String(parsed.releaseDate || ''),
    stagingPercentage: Number(parsed.stagingPercentage || 0),
    fileName: url ? decodeURIComponent(url.split('/').pop().split('?')[0]) : '',
    fileCount: files.length,
    source: 'official-feed',
  };
}

function fetchText(url, timeoutMs, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, val) => { if (!done) { done = true; err ? reject(err) : resolve(val); } };
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const req = impl.get(u, { timeout: timeoutMs || 15000, headers: { 'User-Agent': 'QQBotInstaller/0.6.1' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          const left = redirectsLeft === undefined ? 5 : redirectsLeft;
          if (left <= 0) return finish(new Error('重定向次数过多'));
          return fetchText(new URL(res.headers.location, u).toString(), timeoutMs, left - 1).then((v) => finish(null, v), finish);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return finish(new Error('HTTP ' + res.statusCode));
        }
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
        res.on('error', finish);
      });
      req.on('timeout', () => { req.destroy(); finish(new Error('超时')); });
      req.on('error', finish);
    } catch (e) { finish(e); }
  });
}

// Resolve the live feed. Never falls back silently; `fallbackAllowed` is only
// informational so the UI can explain what the user may do next.
async function resolveFeed(options) {
  const o = options || {};
  const channel = CHANNELS[o.channel] ? o.channel : 'nightly';
  const url = o.feedUrl || feedUrl(channel);
  try {
    const text = await fetchText(url, o.timeoutMs || 15000);
    const meta = normalizeFeed(parseFeedYaml(text));
    const problems = [];
    if (!meta || !meta.version) problems.push('feed 里没有 version');
    if (!meta || !meta.url) problems.push('feed 里没有文件地址');
    if (!meta || !meta.size) problems.push('feed 里没有文件大小');
    if (!meta || !/^[A-Za-z0-9+/=]{80,}$/.test(meta.sha512)) problems.push('feed 里没有可用的 sha512（base64）');
    if (problems.length) {
      return { ok: false, channel, feedUrl: url, message: '官方 feed 内容不完整：' + problems.join('；'), fallbackAllowed: true };
    }
    return {
      ok: true, channel, feedUrl: url, resolvedAt: new Date().toISOString(),
      version: meta.version, url: meta.url, size: meta.size, sha512: meta.sha512,
      sha512Hex: base64ToHex(meta.sha512),
      releaseDate: meta.releaseDate, stagingPercentage: meta.stagingPercentage,
      fileName: meta.fileName, source: 'official-feed',
      official: true, signerExpected: OFFICIAL_SIGNER,
    };
  } catch (e) {
    const msg = String((e && e.message) || e);
    const human = /HTTP \d+/.test(msg) ? '官方 feed 返回异常状态（' + msg.match(/HTTP \d+/)[0] + '）'
      : /超时|timeout/i.test(msg) ? '官方 feed 连不上（超时）'
        : /ENOTFOUND|EAI_AGAIN/i.test(msg) ? '官方 feed 域名解析失败（可能断网或 DNS 被拦）'
          : '官方 feed 读取失败：' + msg;
    return {
      ok: false, channel, feedUrl: url, message: human, raw: msg,
      fallbackAllowed: true,
      fallbackNote: '官方源不可用时不会自动改下社区包；界面上会把社区发行版单独标注为「社区回退」，由你决定。',
    };
  }
}

function base64ToHex(b64) {
  try { return Buffer.from(String(b64), 'base64').toString('hex').toUpperCase(); } catch (_) { return ''; }
}

function sha512File(file) {
  const hash = crypto.createHash('sha512');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
  try {
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      hash.update(buf.slice(0, n));
      pos += n;
    }
  } finally { fs.closeSync(fd); }
  return hash.digest();
}

// Verify a downloaded artifact against the resolved feed entry.
function verifyArtifact(file, meta) {
  if (!fs.existsSync(file)) return { ok: false, message: '文件不存在：' + file };
  const size = fs.statSync(file).size;
  const result = { file, size, expectedSize: meta && meta.size, checks: {} };
  if (meta && meta.size) {
    result.checks.size = size === Number(meta.size);
    if (!result.checks.size) {
      return Object.assign(result, { ok: false, message: '文件大小不符（实际 ' + size + 'B，feed ' + meta.size + 'B）' });
    }
  }
  if (meta && meta.sha512) {
    const actualHex = sha512File(file).toString('hex').toUpperCase();
    const expectedHex = base64ToHex(meta.sha512);
    result.sha512Actual = actualHex;
    result.sha512Expected = expectedHex;
    result.checks.sha512 = actualHex === expectedHex;
    if (!result.checks.sha512) {
      return Object.assign(result, { ok: false, message: 'SHA-512 与官方 feed 不一致，已拒绝（文件可能损坏或被替换）' });
    }
  } else {
    return Object.assign(result, { ok: false, message: '官方 feed 没给 sha512，拒绝安装' });
  }
  result.ok = true;
  result.message = 'SHA-512 与官方 feed 一致';
  return result;
}

// Authenticode signer readback via PowerShell (ASCII-only command string).
function verifySigner(file, options) {
  const o = options || {};
  const expected = o.expected || OFFICIAL_SIGNER;
  return new Promise((resolve) => {
    const finish = (raw, err) => {
      let j = null;
      try { j = JSON.parse(String(raw).trim()); } catch (_) {}
      if (!j) return resolve({ ok: false, message: '签名检查没有返回结果' + (err ? '：' + String(err).slice(0, 200) : '') });
      const subject = String(j.Subject || '');
      const status = String(j.Status || '');
      const signerOk = subject.indexOf(expected) >= 0;
      const valid = status === 'Valid';
      resolve({
        ok: signerOk && valid, status, subject, thumbprint: String(j.Thumbprint || ''),
        expected, signerOk, valid,
        message: signerOk && valid ? 'Authenticode 签名有效，签名者 = ' + expected
          : !valid ? '签名状态不是 Valid（' + status + '）' : '签名者不是 DeepSeek 官方（' + subject + '）',
      });
    };
    // scriptOverride is a test hook: a JSON string standing in for the PS result,
    // so signer checks can be tested offline without spawning PowerShell.
    if (o.scriptOverride !== undefined) return finish(o.scriptOverride, '');
    const p = String(file).replace(/'/g, "''");
    const ps = "$s = Get-AuthenticodeSignature -LiteralPath '" + p + "'; "
      + "$c = $s.SignerCertificate; "
      + "$o = [pscustomobject]@{ Status = [string]$s.Status; Subject = if ($c) { [string]$c.Subject } else { '' }; "
      + "Thumbprint = if ($c) { [string]$c.Thumbprint } else { '' } }; "
      + "$o | ConvertTo-Json -Compress";
    const cp = require('node:child_process').spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true }
    );
    let out = '';
    let err = '';
    cp.stdout.on('data', (d) => { out += d; });
    cp.stderr.on('data', (d) => { err += d; });
    cp.on('error', (e) => resolve({ ok: false, message: '签名检查跑不起来：' + e.message }));
    cp.on('exit', () => finish(out, err));
  });
}

// Post-install readback: locate the installed exe, read its FileVersion, and (best
// effort) its Authenticode signer, so the UI can prove which build landed on disk.
function readbackInstall(installDir, options) {
  const o = options || {};
  const dir = String(installDir || '');
  const out = { ok: false, dir, exe: '', exeName: '', fileVersion: '', productVersion: '', company: '', signerSubject: '', message: '' };
  if (!dir || !fs.existsSync(dir)) return Object.assign(out, { message: '安装目录不存在：' + dir });
  const names = ['DeepSeek Harness.exe', 'DSH Desktop.exe', 'DSHDesktop.exe'];
  let exe = '';
  for (const n of names) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) { exe = p; out.exeName = n; break; }
  }
  if (!exe) {
    // the NSIS installer may place the app in a nested `app` folder (Electron layout)
    const nested = path.join(dir, 'app');
    for (const n of names) {
      const p = path.join(nested, n);
      if (fs.existsSync(p)) { exe = p; out.exeName = n; break; }
    }
  }
  if (!exe) return Object.assign(out, { message: '安装目录里没找到 DeepSeek Harness.exe' });
  out.exe = exe;
  const ps = o.scriptOverride || (
    "$v=(Get-Item -LiteralPath '" + exe.replace(/'/g, "''") + "').VersionInfo; "
    + "$s=Get-AuthenticodeSignature -LiteralPath '" + exe.replace(/'/g, "''") + "'; "
    + "$c=$s.SignerCertificate; "
    + "[pscustomobject]@{ FileVersion=[string]$v.FileVersion; ProductVersion=[string]$v.ProductVersion; "
    + "Company=[string]$v.CompanyName; Status=[string]$s.Status; "
    + "Subject=if($c){[string]$c.Subject}else{''} } | ConvertTo-Json -Compress"
  );
  try {
    const raw = o.scriptOverride
      ? o.scriptOverride
      : require('node:child_process').execFileSync(
        'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
        { encoding: 'utf8', timeout: o.timeoutMs || 20000, windowsHide: true }
      );
    const j = JSON.parse(String(raw).trim());
    out.fileVersion = String(j.FileVersion || '');
    out.productVersion = String(j.ProductVersion || '');
    out.company = String(j.Company || '');
    out.signerStatus = String(j.Status || '');
    out.signerSubject = String(j.Subject || '');
    const signerOk = out.signerSubject.indexOf(OFFICIAL_SIGNER) >= 0;
    out.ok = !!out.fileVersion && signerOk;
    out.message = out.ok
      ? '已安装版本 ' + out.fileVersion + '，签名者 ' + OFFICIAL_SIGNER
      : out.fileVersion ? '已安装版本 ' + out.fileVersion + '，但签名者不是 DeepSeek 官方' : '读不到已安装版本号';
  } catch (e) {
    out.message = '版本回读失败：' + e.message;
  }
  return out;
}

// Full official-source pipeline used by the installer's DSH component:
// resolve feed -> (caller downloads) -> verify size+sha512 -> verify signer.
function officialComponent(options) {
  const o = options || {};
  return {
    id: 'dsh',
    name: 'DeepSeek Harness 桌面版（DeepSeek 官方）',
    kind: 'nsis',
    silentArgs: ['/S'],
    manual: false,
    official: true,
    channel: CHANNELS[o.channel] ? o.channel : 'nightly',
    feedUrl: o.feedUrl || feedUrl(o.channel),
    source: 'https://download.deepseek.com/dsh-desk/feeds/win-x64/',
    signer: OFFICIAL_SIGNER,
    publisherPrefix: OFFICIAL_PUBLISHER_PREFIX,
    // version / url / sha512 / size are resolved at install time from the live feed
    resolvedAtInstall: true,
    note: 'DeepSeek 官方桌面版（发行方 Hangzhou DeepSeek Artificial Intelligence Co., Ltd.）。'
      + '安装时实时解析官方 feed，按 feed 的 SHA-512 校验并核对 Authenticode 签名后再静默安装；'
      + '官方 feed 不可达时如实报错，不会自动换成社区包。',
  };
}

// Community fallback entry, kept but explicitly labelled. Never used silently.
function communityFallback() {
  return {
    id: 'dshCommunity',
    name: 'DSH Desktop 社区发行版（web-casa，回退选项）',
    version: '0.2.18',
    file: 'DSH.Desktop_0.2.18_x64-setup.exe',
    url: 'https://github.com/web-casa/DeepSeek-Harness-Desktop/releases/download/v0.2.18/DSH.Desktop_0.2.18_x64-setup.exe',
    sha256: 'e09592f44c3a223421243969e99dd81441893b3660dc0b99ebf25ab7afdf2b36',
    source: 'https://github.com/web-casa/DeepSeek-Harness-Desktop/releases/expanded_assets/v0.2.18',
    kind: 'nsis',
    silentArgs: ['/S'],
    official: false,
    fallback: true,
    label: '社区回退',
    note: '社区仓库 web-casa/DeepSeek-Harness-Desktop 的 Release，不是 DeepSeek 官方桌面版。'
      + '仅在官方 feed 不可用、且你明确选择时才会用到。',
  };
}

module.exports = {
  FEED_BASE, CHANNELS, OFFICIAL_SIGNER, OFFICIAL_PUBLISHER_PREFIX,
  feedUrl, parseFeedYaml, normalizeFeed, fetchText, resolveFeed,
  base64ToHex, sha512File, verifyArtifact, verifySigner, readbackInstall,
  officialComponent, communityFallback,
};
