'use strict';
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

// 沙盒判定由外部传入 isSandbox，避免模块依赖 process.argv
function sandboxPaths(root) {
  const base = root || path.join(__dirname, '..', '..');
  return {
    dataDir: path.join(base, 'sandbox-v03', 'data'),
    installDir: path.join(base, 'sandbox-v03', 'QQBot'),
    ports: { onebot: 13101, bridge: 13102, dsh: 13103 },
  };
}

function defaultInstallDir(opts) {
  opts = opts || {};
  const drives = opts.drives || ['D:\\', 'E:\\', 'C:\\'];
  const hasDrive = (d) => {
    try { return fs.existsSync(d); } catch (_) { return false; }
  };
  for (const d of drives) {
    if (d && d[1] === ':' && hasDrive(d)) return path.join(d, 'QQBot');
  }
  return path.join(os.homedir(), 'QQBot');
}

// 路径合法性与风险校验：返回 { ok, level, reasons[] }
// level: ok | warn | error
function validateInstallPath(target, opts) {
  opts = opts || {};
  const reasons = [];
  let level = 'ok';
  if (typeof target !== 'string' || !target.trim()) {
    return { ok: false, level: 'error', reasons: ['路径不能为空'] };
  }
  const p = path.resolve(target);
  const root = path.parse(p).root;
  if (p === root) {
    return { ok: false, level: 'error', reasons: ['不能把整个磁盘根目录当作安装目录'] };
  }
  const basename = path.basename(p);
  if (/[\u4e00-\u9fa5]/.test(p)) {
    reasons.push('路径含中文：部分组件可能读不到，建议改成全英文路径');
    level = 'warn';
  }
  if (/\s/.test(p)) {
    reasons.push('路径含空格：命令行工具可能出错，建议去掉空格');
    level = 'warn';
  }
  const forbidden = ['\\Windows\\', '\\Program Files\\', '\\ProgramData\\', '/etc/', '/usr/'];
  for (const f of forbidden) {
    if (('\\' + p.replace(/\//g, '\\') + '\\').toLowerCase().includes(f.toLowerCase())) {
      return { ok: false, level: 'error', reasons: ['系统目录不能作为安装目录：' + f] };
    }
  }
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  for (const seg of p.split(/[\\/]/)) {
    if (reserved.test(seg)) {
      return { ok: false, level: 'error', reasons: ['路径包含系统保留名称：' + seg] };
    }
  }
  if (basename.length > 80) {
    reasons.push('路径很长，部分老工具可能打不开');
    if (level === 'ok') level = 'warn';
  }
  return { ok: level !== 'error', level, reasons };
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// 测试写权限：尝试创建临时文件再删除
function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, '.qqbot-write-test-' + process.pid);
    fs.writeFileSync(tmp, 'ok');
    fs.unlinkSync(tmp);
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { sandboxPaths, defaultInstallDir, validateInstallPath, ensureDir, writable };
