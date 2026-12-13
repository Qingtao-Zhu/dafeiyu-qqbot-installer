'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// BOM-less JSON 写入
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(obj, null, 2);
  fs.writeFileSync(file, text, { encoding: 'utf8' });
  return file;
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch (_) {
    return fallback === undefined ? null : fallback;
  }
}

function defaultConfig() {
  return {
    version: 1,
    nickname: '小Q',
    persona: 'friendly',
    ownerQq: '',
    replyMode: 'at_only',
    voiceEnabled: false,
    advanced: { onebotPort: 13001, bridgePort: 13002, dshPort: 13003 },
    autoStartBoot: false,
    autoRestart: false,
    wizardDone: false,
  };
}

function mergeConfig(base, patch) {
  const out = Object.assign({}, base || {}, patch || {});
  out.advanced = Object.assign({}, (base && base.advanced) || {}, (patch && patch.advanced) || {});
  return out;
}

// 只把安全字段写进诊断包，敏感字段由 sanitize 处理
const SECRET_FIELDS = ['apiKey', 'token', 'onebotToken', 'password', 'secret', 'accessToken'];

function redact(obj) {
  if (typeof obj === 'string') return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (SECRET_FIELDS.some((s) => k.toLowerCase().includes(s.toLowerCase()))) {
        out[k] = '<REDACTED>';
      } else {
        out[k] = redact(v);
      }
    }
    return out;
  }
  return obj;
}

function sha256File(file) {
  const buf = fs.readFileSync(file);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function uniqueBackupPath(dir, prefix, ext) {
  fs.mkdirSync(dir, { recursive: true });
  let seq = 0;
  for (;;) {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const base = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
    const suffix = seq === 0 ? '' : '-' + String(seq).padStart(3, '0');
    const candidate = path.join(dir, prefix + '-' + base + suffix + ext);
    if (!fs.existsSync(candidate) && !fs.existsSync(candidate + '.tmp')) return candidate;
    seq += 1;
  }
}

module.exports = { writeJson, readJson, defaultConfig, mergeConfig, redact, sha256File, uniqueBackupPath, SECRET_FIELDS };
