'use strict';
const fs = require('node:fs');
const path = require('node:path');

const CONFIG_SPECS = {
  bridge: { label: '桥配置', file: 'configs/qq-bridge.config.json', kind: 'json' },
  contextCompact: { label: '上下文压缩插件', file: 'configs/dsh-context-compact.cordis.patch.yml', kind: 'yml', entryId: 'context-compact' },
  imageGate: { label: '生图门禁插件', file: 'configs/dsh-image-gate.cordis.patch.yml', kind: 'yml', entryId: 'image-gate' },
  voice: { label: '语音后端', file: 'configs/voice-backend.json', kind: 'json' },
  song: { label: '唱歌参数', file: 'configs/songkit.config.json', kind: 'json' },
  roleCard: { label: '角色卡', file: 'configs/roles/main.md', kind: 'text', template: 'templates/persona.template.md' },
  statePoints: { label: '签到积分账本', file: 'configs/state/points.json', kind: 'json', template: 'templates/state-points.template.json' },
  statePool: { label: '共享记忆池', file: 'configs/state/shared-pool.json', kind: 'json', template: 'templates/state-shared-pool.template.json' },
  qzoneLedgers: { label: 'QZone 账本格式', file: 'configs/state/qzone-ledgers.md', kind: 'text', template: 'templates/qzone-ledgers.template.md' },
};

const VALIDATORS = {
  ownerQQ: (v) => (typeof v === 'string' && (/^\d{5,12}$/.test(v) || v === '' || /^<YOUR_[A-Z_]+>$/.test(v))) ? null : '主人 QQ 号应是 5–12 位数字，或留空',
  allowList: (v) => Array.isArray(v) && v.every((x) => x === '' || /^\d{5,12}$/.test(x) || /^<YOUR_[A-Z_]+>$/.test(x)) ? null : '名单要写成 QQ 号数组，例如 ["12345"]',
  enabled: (v) => typeof v === 'boolean' ? null : '这个开关只能是开或关',
  port: (v) => Number.isInteger(v) && v >= 1024 && v <= 65535 ? null : '端口要在 1024–65535 之间',
  timeoutMs: (v) => Number.isInteger(v) && v >= 0 && v <= 86400000 ? null : '时间要在 0–86400000 毫秒之间',
  messageChars: (v) => Number.isInteger(v) && v >= 1 && v <= 100000 ? null : '单条字数要在 1–100000 之间',
  model: (v) => typeof v === 'string' && v.trim().length > 0 && (!v.includes('<') || /^<YOUR_[A-Z_]+>$/.test(v)) ? null : '请填一个有效的模型名',
  voice: (v) => v && typeof v.task === 'string' && v.task.trim() && typeof v.voice === 'string' && v.voice.trim() ? null : '语音后端需要填 task 和 voice',
  song: (v) => {
    if (!v || typeof v !== 'object') return '唱歌配置必须是一个对象';
    if (!v.sing && !('with_backing' in v)) return null;
    const target = v.sing || v;
    if ('with_backing' in target && typeof target.with_backing !== 'boolean') return '混伴奏开关只能是开或关';
    return null;
  },
  daily: (v) => Number.isInteger(v) && v >= 0 && v <= 1000000 ? null : '每日上限要是 0–1000000 的整数',
  text: (v) => typeof v === 'string' && v.trim().length > 0 ? null : '内容不能为空',
};

function getSpec(key) {
  const s = CONFIG_SPECS[key];
  if (!s) throw new Error('未知的配置类型：' + key);
  return s;
}

function safeResolve(root, rel) {
  const absRoot = path.resolve(root || '.');
  const abs = path.resolve(absRoot, rel);
  if (!abs.startsWith(absRoot + path.sep)) throw new Error('路径越界，已拒绝写入');
  return abs;
}

function normalizePath(rootPath, key) {
  return safeResolve(rootPath, getSpec(key).file);
}

function deepMerge(base, patch) {
  const out = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {};
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch === undefined ? out : patch;
  for (const [k, v] of Object.entries(patch)) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]))
      ? deepMerge(out[k], v)
      : v;
  }
  return out;
}

function getByPath(obj, dotted) {
  let cur = obj;
  for (const part of String(dotted).split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function validateValue(value, rules) {
  for (const [field, ruleName] of Object.entries(rules || {})) {
    const actual = getByPath(value, field);
    if (actual === undefined) continue;
    const msg = VALIDATORS[ruleName] ? VALIDATORS[ruleName](actual) : null;
    if (msg) return { ok: false, message: field + '：' + msg };
  }
  return { ok: true };
}

function validate(key, value) {
  try {
    getSpec(key);
    if (key === 'bridge') {
      const base = validateValue(value, {
        ownerQQ: 'ownerQQ', trustPrivate: 'allowList', sendDelayMs: 'timeoutMs',
        'dsh.model': 'model', 'dsh.visionModel': 'model', 'dsh.fallbackModel': 'model',
        'socialV2.send.gapBaseMs': 'timeoutMs', 'socialV2.send.maxMessageChars': 'messageChars',
        'socialV2.enabled': 'enabled', 'webSearch.maxUses': 'daily', 'webSearch.timeoutMs': 'timeoutMs',
      });
      if (!base.ok) return base;
      const rules = { 'allow.private': 'allowList', 'allow.groups': 'allowList', 'deny.private': 'allowList', 'deny.groups': 'allowList' };
      for (const [k, r] of Object.entries(rules)) {
        const v = getByPath(value, k);
        if (v !== undefined && Array.isArray(v) && v.some((x) => typeof x === 'string' && /^<.*>$/.test(x))) continue;
        const check = validateValue(value, { [k]: r });
        if (!check.ok) return check;
      }
      return base;
    }
    if (key === 'voice') return validateValue(value, { task: 'text', voice: 'text' });
    if (key === 'song') return validateValue(value, { sing: 'song' });
    if (key === 'contextCompact' || key === 'imageGate') {
      const v = value || {};
      const intKeys = key === 'contextCompact' ? ['triggerTurns', 'recentKeep', 'summaryMaxChars'] : ['perConvDaily', 'globalDaily', 'poolFloor'];
      for (const k of intKeys) {
        if (k in v && (!Number.isInteger(v[k]) || v[k] < 0 || v[k] > 100000000)) {
          return { ok: false, message: k + '：请填 0–100000000 的整数' };
        }
      }
      if ('enabled' in v && typeof v.enabled !== 'boolean') return { ok: false, message: 'enabled：只能是开或关' };
      if (key === 'imageGate' && 'diagnostic' in v && typeof v.diagnostic !== 'boolean') return { ok: false, message: 'diagnostic：只能是开或关' };
      return { ok: true };
    }
    if (key === 'roleCard' || key === 'qzoneLedgers') return typeof value === 'string' && value.trim() ? { ok: true } : { ok: false, message: '内容不能为空' };
    if (key === 'statePoints' || key === 'statePool') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: '账本必须是 JSON 对象' };
      return { ok: true };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

function readTextOrInit(root, key, opts) {
  const spec = getSpec(key);
  const target = safeResolve(root, spec.file);
  if (fs.existsSync(target)) return fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, '');
  if (spec.template && opts && opts.rootTemplate) {
    const tpl = path.resolve(opts.rootTemplate, path.basename(spec.template));
    if (fs.existsSync(tpl)) return fs.readFileSync(tpl, 'utf8').replace(/^\uFEFF/, '');
  }
  if (spec.template) {
    const tpl = safeResolve(root, spec.template);
    if (fs.existsSync(tpl)) return fs.readFileSync(tpl, 'utf8').replace(/^\uFEFF/, '');
  }
  throw new Error('配置文件还不存在：' + spec.file + '（请先运行向导安装组件）');
}

function parseYmlConfig(text, entryId) {
  const lines = text.split(/\r?\n/);
  let configLine = -1;
  let configIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)config:\s*$/);
    if (m) { configLine = i; configIndent = m[1].length; break; }
  }
  if (configLine < 0) throw new Error('插件配置缺少 config 段');
  let end = lines.length;
  for (let i = configLine + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= configIndent) { end = i; break; }
  }
  const configLineRE = new RegExp('^(\\s*)([A-Za-z0-9_.-]+):(.*)$');
  const map = new Map();
  for (let i = configLine + 1; i < end; i++) {
    const m = lines[i].match(configLineRE);
    if (m) map.set(m[2], { line: i, indent: m[1], rest: m[3] });
  }
  return { lines, configLine, configIndent, end, map };
}

function formatYmlValue(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (value === null || value === undefined) return "''";
  return JSON.stringify(String(value));
}

function applyYmlPatch(text, entryId, patch) {
  const parsed = parseYmlConfig(text, entryId);
  for (const [k, v] of Object.entries(patch || {})) {
    if (Array.isArray(v)) continue;
    const found = parsed.map.get(k);
    const encoded = formatYmlValue(v);
    if (found) {
      parsed.lines[found.line] = found.indent + k + ':' + (encoded ? ' ' + encoded : '') + (found.rest && found.rest.includes('#') ? ' ' + found.rest.slice(found.rest.indexOf('#')) : '');
    } else {
      const indent = ' '.repeat(parsed.configIndent + 2);
      parsed.lines.splice(parsed.end, 0, indent + k + ': ' + encoded);
      parsed.end++;
    }
  }
  return parsed.lines.join('\n');
}

function ymlConfigObject(text, entryId) {
  const parsed = parseYmlConfig(text, entryId);
  const out = {};
  for (const [k, info] of parsed.map) {
    const raw = (info.rest || '').trim().replace(/\s+#.*$/, '').trim();
    if (/^(true|false)$/i.test(raw)) out[k] = raw.toLowerCase() === 'true';
    else if (/^-?\d+(\.\d+)?$/.test(raw)) out[k] = Number(raw);
    else if (raw === "''" || raw === '""') out[k] = '';
    else out[k] = raw.replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function read(root, key, opts) {
  const spec = getSpec(key);
  if (spec.kind === 'yml') return ymlConfigObject(readTextOrInit(root, key, opts), spec.entryId);
  const text = readTextOrInit(root, key, opts);
  if (spec.kind === 'json') {
    try { return JSON.parse(text); } catch (e) { throw new Error('配置文件不是合法 JSON：' + spec.file); }
  }
  return text;
}

let backupSeq = 0;
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const base = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
  backupSeq += 1;
  return base + '-' + String(process.pid).padStart(5, '0') + '-' + String(backupSeq).padStart(4, '0');
}

function uniqueStamp(root) {
  for (;;) {
    const name = stamp();
    const dir = path.resolve(root, 'backups', name);
    if (!fs.existsSync(dir)) return name;
  }
}

function backupFile(root, key) {
  const spec = getSpec(key);
  const target = safeResolve(root, spec.file);
  if (!fs.existsSync(target)) return null;
  const dir = path.resolve(root, 'backups', uniqueStamp(root));
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, key + '-' + path.basename(target));
  fs.copyFileSync(target, dest);
  return dest;
}


function listBackups(root, key) {
  const base = path.resolve(root, 'backups');
  if (!fs.existsSync(base)) return [];
  const result = [];
  for (const d of fs.readdirSync(base).sort().reverse()) {
    const dir = path.join(base, d);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!key || f.startsWith(key + '-')) result.push(path.join(dir, f));
    }
  }
  return result;
}

function writeAtomic(target, text) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, text, { encoding: 'utf8' });
  fs.renameSync(tmp, target);
}

function update(root, key, patch, opts) {
  const spec = getSpec(key);
  const opts2 = opts || {};
  const check = validate(key, patch);
  if (!check.ok) throw new Error(check.message);
  const before = readTextOrInit(root, key, opts2);
  let next;
  if (spec.kind === 'yml') {
    next = applyYmlPatch(before, spec.entryId, patch);
  } else if (spec.kind === 'json') {
    let base;
    try { base = JSON.parse(before); } catch (e) { throw new Error('配置文件不是合法 JSON：' + spec.file); }
    next = JSON.stringify(deepMerge(base, patch), null, 2) + '\n';
  } else {
    next = String(patch);
  }
  const checkNext = validate(key, spec.kind === 'yml' ? ymlConfigObject(next, spec.entryId) : (spec.kind === 'json' ? JSON.parse(next) : next));
  if (!checkNext.ok) throw new Error(checkNext.message);
  const backup = fs.existsSync(safeResolve(root, spec.file)) ? backupFile(root, key) : null;
  const target = safeResolve(root, spec.file);
  writeAtomic(target, next);
  if (!backup) {
    const dir = path.resolve(root, 'backups', uniqueStamp(root) + '-init');
    fs.mkdirSync(dir, { recursive: true });
    const initBackup = path.join(dir, key + '-' + path.basename(spec.file));
    writeAtomic(initBackup, before);
    return { ok: true, file: target, backup: initBackup, value: read(root, key, opts2), verified: true };
  }
  const back = read(root, key, opts2);
  return { ok: true, file: target, backup, value: back, verified: true };
}

function restore(root, backupPath, key) {
  const abs = path.resolve(backupPath);
  const backupRoot = path.resolve(root, 'backups') + path.sep;
  if (!abs.startsWith(backupRoot) || !fs.existsSync(abs)) throw new Error('备份文件不存在或不在 backups 目录内');
  const inferred = key || Object.keys(CONFIG_SPECS).find((k) => path.basename(abs).startsWith(k + '-'));
  if (!inferred) throw new Error('无法从备份文件名推断配置类型');
  const spec = getSpec(inferred);
  const expectedBasename = path.basename(spec.file);
  if (path.basename(abs) !== inferred + '-' + expectedBasename) {
    throw new Error('备份文件与目标配置类型不匹配，已拒绝恢复，避免写坏配置');
  }
  const text = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
  let parsedBackup = text;
  try {
    parsedBackup = spec.kind === 'yml' ? ymlConfigObject(text, spec.entryId) : (spec.kind === 'json' ? JSON.parse(text) : text);
  } catch (e) {
    throw new Error('备份文件不是合法的 ' + spec.kind.toUpperCase() + '，已拒绝恢复');
  }
  const check = validate(inferred, parsedBackup);
  if (!check.ok) throw new Error(check.message);
  const backup = backupFile(root, inferred);
  const target = safeResolve(root, spec.file);
  writeAtomic(target, text.endsWith('\n') ? text : text + '\n');
  const readBack = read(root, inferred, {});
  return { ok: true, file: target, backup, value: readBack, verified: true };
}

module.exports = { CONFIG_SPECS, getSpec, normalizePath, validate, read, update, backupFile, listBackups, restore, deepMerge };
