'use strict';
const path = require('node:path');

// 默认组件源定义：真实源不可得时一律走本地 payload 离线包
const DEFAULT_SOURCES = {
  version: 1,
  mirrorBase: 'https://registry.npmmirror.com/-/binary/qqbot-share-pack',
  officialBase: 'https://example.invalid/qqbot-share-pack',
  components: [
    { id: 'runtime', name: '运行环境', version: '1.0.0', file: 'runtime.zip', sha256: '', required: true },
    { id: 'snowluma', name: 'SnowLuma 协议端', version: '1.0.0', file: 'snowluma.zip', sha256: '', required: true },
    { id: 'bridge', name: '消息桥', version: '1.0.0', file: 'bridge.zip', sha256: '', required: true },
    { id: 'dsh-plugins', name: 'DSH 插件', version: '1.0.0', file: 'dsh-plugins.zip', sha256: '', required: true },
    { id: 'voice', name: '语音模块', version: '1.0.0', file: 'voice.zip', sha256: '', required: false },
    { id: 'singing', name: '唱歌模块', version: '1.0.0', file: 'singing.zip', sha256: '', required: false },
    { id: 'imagegen', name: '生图模块', version: '1.0.0', file: 'imagegen.zip', sha256: '', required: false },
  ],
};

// 解析 sources 配置：兼容对象数组 / 顶层数组，补齐默认字段
function parseSources(input) {
  let raw = input;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (_) { return null; }
  }
  if (!raw || typeof raw !== 'object') return null;
  const list = Array.isArray(raw) ? raw : raw.components;
  if (!Array.isArray(list)) return null;
  const mirrorBase = raw.mirrorBase || DEFAULT_SOURCES.mirrorBase;
  const officialBase = raw.officialBase || DEFAULT_SOURCES.officialBase;
  const components = list.filter((c) => c && typeof c.id === 'string').map((c) => ({
    id: c.id,
    name: c.name || c.id,
    version: c.version || '0.0.0',
    file: c.file || (c.id + '.zip'),
    sha256: typeof c.sha256 === 'string' ? c.sha256.toLowerCase() : '',
    required: c.required !== false,
    url: c.url || '',
  }));
  return { version: raw.version || 1, mirrorBase, officialBase, components };
}

// 根据加速开关生成下载 URL
function componentUrl(cfg, comp, useMirror) {
  const base = useMirror ? (cfg.mirrorBase || DEFAULT_SOURCES.mirrorBase) : (cfg.officialBase || DEFAULT_SOURCES.officialBase);
  if (comp.url) return comp.sha256 ? comp.url : comp.url;
  return [base.replace(/\/$/, ''), comp.version, path.posix.basename(comp.file)].join('/');
}

// 校验 sha256（空串视为不校验，走离线包模式）
function verifySha256(actual, expected) {
  if (!expected) return { check: false, reason: 'no-checksum' };
  const ok = typeof actual === 'string' && actual.toLowerCase() === String(expected).toLowerCase();
  return { ok, check: true };
}

module.exports = { DEFAULT_SOURCES, parseSources, componentUrl, verifySha256 };
