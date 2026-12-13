'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const registry = require('./registry');

const QQ_CANDIDATES = [
  'C:\\Program Files (x86)\\Tencent\\QQ\\QQ.exe',
  'C:\\Program Files\\Tencent\\QQ\\QQ.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Tencent\\QQ\\QQ.exe'),
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Tencent\\QQ\\QQ.exe'),
];

function fileVersion(file) {
  try {
    const ps = " (Get-Item -LiteralPath '" + String(file).replace(/'/g, "''") + "').VersionInfo.ProductVersion";
    return String(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 8000, windowsHide: true })).trim();
  } catch (_) { return ''; }
}

function detectNode() {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const out = String(execFileSync(cmd, ['node'], { encoding: 'utf8', timeout: 5000, windowsHide: true })).trim().split(/\r?\n/)[0];
    const v = String(execFileSync(out || 'node', ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true })).trim();
    return { installed: !!out, version: v.replace(/^v/, ''), path: out };
  } catch (_) { return { installed: false, version: '', path: '' }; }
}

function detectDsh() {
  const candidates = [
    'D:\\ds',
    path.join(process.env.LOCALAPPDATA || '', 'DSHDesktop'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'DeepSeek Harness'),
  ];
  const exeNames = ['DeepSeek Harness.exe', 'DSH Desktop.exe', 'DSHDesktop.exe'];
  for (const dir of candidates) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const name of exeNames) {
      const exe = path.join(dir, name);
      if (fs.existsSync(exe)) return { installed: true, version: fileVersion(exe), path: exe, name };
    }
  }
  return { installed: false, version: '', path: '' };
}

function detectSnowluma() {
  const dirs = ['D:\\SnowLuma', path.join(process.env.USERPROFILE || '', 'SnowLuma')];
  for (const dir of dirs) {
    const p = path.join(dir, 'package.json');
    if (!fs.existsSync(p)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
      if (j && (j.name === '@snowluma/runtime' || /snowluma/i.test(j.name || ''))) {
        return { installed: true, version: j.version || '', path: dir };
      }
    } catch (_) {}
  }
  return { installed: false, version: '', path: '' };
}

function detectQQ() {
  for (const c of QQ_CANDIDATES) {
    if (c && fs.existsSync(c)) return { installed: true, version: fileVersion(c), path: c };
  }
  return { installed: false, version: '', path: '' };
}

function detectBridge(installDir) {
  const p = path.join(installDir || '', 'qqbot-share-pack', 'server', 'qq-bridge', 'package.json');
  if (!fs.existsSync(p)) return { installed: false, version: '', path: '' };
  try { return { installed: true, version: JSON.parse(fs.readFileSync(p, 'utf8')).version || '', path: p }; }
  catch (_) { return { installed: true, version: '', path: p }; }
}

function detectAll(installDir) {
  const detected = { node: detectNode(), dsh: detectDsh(), snowluma: detectSnowluma(), qq: detectQQ(), bridge: detectBridge(installDir) };
  const components = registry.list().map((c) => Object.assign({}, c, {
    detected: detected[c.id] || null,
    state: registry.installState(c, detected[c.id]),
  }));
  return { components, detected };
}

module.exports = { detectAll, detectNode, detectDsh, detectSnowluma, detectQQ, detectBridge, fileVersion, QQ_CANDIDATES };
