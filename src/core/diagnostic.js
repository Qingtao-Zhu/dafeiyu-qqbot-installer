'use strict';
const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const configMod = require('./config');

// v0.6.0 one-click diagnostic package. Collects app version, runtime info,
// sanitized config snapshot, sanitized install log and real component status
// into a zip bundle the user previews BEFORE it is generated. Every text field
// passes through log.sanitize (token / QQ / key / intranet IP / email masked)
// and the config snapshot goes through config.redact with a value-shape sweep,
// so a grep over the generated package finds no secret shapes.

const diagLog = require('./log');

function sha256buf(buf) {
  return require('node:crypto').createHash('sha256').update(buf).digest('hex');
}

// app version: single source of truth is package.json
function appVersion() {
  return require('./build-info').readPkgVersion();
}

// value-shape sweep: mask anything that LOOKS like a credential regardless of
// key name. DeepSeek-style keys, long hex/base64url tokens, Bearer strings,
// QQ-like long numbers, intranet IPs (same policy as the bridge log sanitizer).
function maskSecretShapes(text) {
  let s = String(text);
  s = diagLog.sanitize(s);
  s = s.replace(/\bsk-[A-Za-z0-9._-]{8,}/g, 'sk-***MASKED***');
  s = s.replace(/\b(Bearer\s+)([A-Za-z0-9._-]{12,})/g, '$1***MASKED***');
  // JSON string values that are long high-entropy tokens ("32-hex onebot token" etc.)
  s = s.replace(/(:\s*")[A-Fa-f0-9]{24,}(")/g, '$1***MASKED***$2');
  s = s.replace(/(:\s*")[A-Za-z0-9_-]{32,}(")/g, '$1***MASKED***$2');
  return s;
}

function redactDeep(value) {
  const text = JSON.stringify(value, null, 2);
  return JSON.parse(maskSecretShapes(text));
}

// component status: real detection + config-manifest state, no fake green
function componentStatus(installDir, dataDir, listComponentsFn) {
  const out = { detected: [], features: null };
  try {
    const detect = require('./detect');
    out.detected = detect.detectAll(installDir).components.map((c) => ({
      id: c.id, name: c.name, version: c.version, required: c.required,
      state: c.state, manual: !!c.manual, note: c.note || '',
    }));
  } catch (e) { out.detectedError = diagLog.sanitize(e.message); }
  try {
    const featuresMod = require('./features');
    out.features = featuresMod.featureStatus(installDir, dataDir);
  } catch (e) { out.featuresError = diagLog.sanitize(e.message); }
  try {
    out.installerComponents = (listComponentsFn ? listComponentsFn() : []).map((c) => ({
      id: c.id, status: c.status, version: c.version, required: c.required,
    }));
  } catch (_) {}
  return out;
}

// build the preview manifest (what WILL go into the package, nothing written)
function buildDiagnosticManifest(opts) {
  const o = opts || {};
  const sections = [];
  const add = (id, title, detail, items) => sections.push({ id, title, detail, items });

  add('version', '版本信息', '安装器版本、Node 运行时版本、生成时间', [
    { item: 'appVersion', value: appVersion() },
    { item: 'nodeVersion', value: process.version },
    { item: 'platform', value: process.platform + ' ' + process.arch },
    { item: 'generatedAt', value: new Date().toISOString() },
    { item: 'sandboxMode', value: !!o.sandbox },
  ]);

  const cfg = o.config ? redactDeep(configMod.redact(o.config)) : null;
  add('config-snapshot', '配置快照（已脱敏）',
    'config.json 全量快照；API Key / token / 密码字段替换为 <REDACTED>，长令牌形态再过一遍形态打码',
    cfg ? Object.keys(cfg).map((k) => ({ item: k, value: typeof cfg[k] === 'object' ? JSON.stringify(cfg[k]) : String(cfg[k]) })) : []);

  const tokenInfo = o.tokenConfig ? { hasToken: !!o.tokenConfig.onebotToken, tokenLength: (o.tokenConfig.onebotToken || '').length } : null;
  add('credentials-shape', '凭据形态（不含值）',
    '只记录「有没有 token / 多少位」，绝不包含 token 本体',
    tokenInfo ? Object.keys(tokenInfo).map((k) => ({ item: k, value: String(tokenInfo[k]) })) : []);

  add('components', '组件状态', '真实检测结果 + 功能盘态 + 安装器组件状态', [
    { item: 'components', value: JSON.stringify(componentStatus(o.installDir, o.dataDir, o.listComponents)) },
  ]);

  const logs = (o.installLog || []).slice(-500).map((l) => diagLog.sanitize(String(l)));
  add('logs', '运行日志（最近 500 条，已脱敏）', '安装器自身日志，敏感形态已在写入前与打包时双重打码', logs.map((l, i) => ({ item: String(i), value: l })));

  return {
    format: 'qqbot-diagnostic',
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    appVersion: appVersion(),
    sandbox: !!o.sandbox,
    maskedFields: ['apiKey', 'token', 'onebotToken', 'password', 'secret', 'accessToken', 'Bearer 形态', 'sk- 形态', '24+ 位长令牌'],
    sections,
  };
}

function previewDiagnostic(opts) {
  const manifest = buildDiagnosticManifest(opts);
  return { ok: true, manifest, sectionCount: manifest.sections.length };
}

// generate the zip; every section is also sanitize()d here so even a key that
// slipped through upstream cannot survive into the package.
function generateDiagnostic(destFile, opts) {
  const o = opts || {};
  const manifest = buildDiagnosticManifest(o);
  const zip = new AdmZip();
  zip.addFile('diagnostic-manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  for (const s of manifest.sections) {
    const body = s.items.map((it) => it.item + ': ' + diagLog.sanitize(String(it.value))).join('\n');
    zip.addFile('sections/' + s.id + '.txt', Buffer.from(body, 'utf8'));
  }
  // raw log transcript, sanitized line by line
  const logText = (o.installLog || []).slice(-1000).map((l) => diagLog.sanitize(String(l))).join('\n');
  zip.addFile('sections/logs-raw.txt', Buffer.from(logText, 'utf8'));
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, zip.toBuffer());
  const size = fs.statSync(destFile).size;
  return {
    ok: true, file: destFile, size, sha256: sha256buf(fs.readFileSync(destFile)),
    sections: manifest.sections.map((s) => s.id),
    message: '诊断包已生成：' + manifest.sections.length + ' 个部分，敏感字段已打码（生成前预览过清单）',
  };
}

// proof helper: scan a generated package for secret shapes; returns findings.
function grepPackage(packageFile) {
  const zip = new AdmZip(packageFile);
  const patterns = [
    { name: 'sk-key-shape', re: /sk-[A-Za-z0-9]{8,}/ },
    { name: 'bearer-shape', re: /Bearer\s+[A-Za-z0-9._-]{12,}/i },
    { name: 'hex-token-24', re: /\b[a-fA-F0-9]{24,}\b/ },
    { name: 'long-token-32', re: /\b[A-Za-z0-9_-]{32,}\b/ },
    { name: 'long-qq-number', re: /\b[1-9]\d{7,11}\b/ },
  ];
  const findings = [];
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue;
    const text = e.getData().toString('utf8');
    for (const p of patterns) {
      const m = text.match(p.re);
      if (m) findings.push({ file: e.entryName, kind: p.name, sample: m[0].slice(0, 12) + '…' });
    }
  }
  return { ok: findings.length === 0, findings, scannedEntries: zip.getEntries().length };
}

module.exports = {
  buildDiagnosticManifest, previewDiagnostic, generateDiagnostic, grepPackage,
  componentStatus, maskSecretShapes, appVersion,
};
