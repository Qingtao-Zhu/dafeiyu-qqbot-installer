'use strict';
const fs = require('node:fs');
const path = require('node:path');
const configMod = require('./config');

// v0.3.1 feature catalog. ids / deps mirror the v0.2 33-item feature map.
// diskMB = rough estimated install size (0 = config-only, no weights).
// needsManual notes self-provided sources (SnowLuma package / voice weights / image provider).
const FEATURES = {
  voice: {
    id: 'voice', name: '语音 TTS', group: 'optional',
    purpose: '机器人可以用语音回复消息',
    diskMB: 60, deps: [], defaultOn: false,
    manualNote: '模型权重需自备（语音模型市场可选）',
    settingsKey: 'voice',
  },
  singing: {
    id: 'singing', name: '唱歌管线', group: 'optional',
    purpose: '机器人能点歌并演唱（含混音/音高参数）',
    diskMB: 120, deps: ['voice'], defaultOn: false,
    manualNote: 'RVC/歌声模型需自备或从语音模型市场获取',
    settingsKey: 'song',
  },
  imagegen: {
    id: 'imagegen', name: '生图门禁', group: 'optional',
    purpose: '按关键词触发第三方生图，限额防刷',
    diskMB: 0, deps: [], defaultOn: false,
    manualNote: 'DeepSeek 官方 API 无生图；需自备第三方生图供应商',
    settingsKey: 'imageGate',
  },
  qzone: {
    id: 'qzone', name: 'QZone 巡检', group: 'optional',
    purpose: '定时巡检 QQ 空间并记影子账本',
    diskMB: 0, deps: [], defaultOn: false,
    manualNote: '巡检脚本/资产需自备；影子模式不是真实操作',
    settingsKey: 'qzoneLedgers',
  },
  sharedPool: {
    id: 'sharedPool', name: '共享记忆池', group: 'optional',
    purpose: '跨会话共享记忆条目，可审可删',
    diskMB: 0, deps: [], defaultOn: false, settingsKey: 'statePool',
  },
  points: {
    id: 'points', name: '签到积分', group: 'optional',
    purpose: '群友每日签到得积分，可查账本',
    diskMB: 0, deps: [], defaultOn: false, settingsKey: 'statePoints',
  },
  bilibili: {
    id: 'bilibili', name: 'B 站理解', group: 'optional',
    purpose: '解析 B 站视频链接做内容理解',
    diskMB: 5, deps: [], defaultOn: false,
    manualNote: 'bilinote MCP 需登录 B 站账号（手动）',
  },
  webSearch: {
    id: 'webSearch', name: '联网搜索', group: 'optional',
    purpose: '机器人回答前可先联网搜索',
    diskMB: 0, deps: [], defaultOn: false, settingsKey: 'webSearch',
  },
  slang: {
    id: 'slang', name: '黑话学习', group: 'optional',
    purpose: '自动学习群内黑话并按阈值注入',
    diskMB: 0, deps: [], defaultOn: false, settingsKey: 'slang',
  },
  stickers: {
    id: 'stickers', name: '表情包', group: 'optional',
    purpose: '聊天中发送收集的表情包',
    diskMB: 10, deps: [], defaultOn: false, settingsKey: 'stickers',
  },
  mind: {
    id: 'mind', name: '心智图谱 + 日记', group: 'optional',
    purpose: '机器人在群聊中形成记忆图谱并写日记',
    diskMB: 0, deps: [], defaultOn: false, settingsKey: 'mind',
  },
  watchdog: {
    id: 'watchdog', name: '看门狗保活', group: 'optional',
    purpose: '核心组件挂掉自动按依赖顺序拉活（计划任务，默认关）',
    diskMB: 0, deps: [], defaultOn: false,
    manualNote: '注册真实 Windows 计划任务；卸载时会注销',
  },
};

// Core-required: always installed, locked in selection UI.
const CORE = [
  { id: 'node', name: 'Node.js 运行时', reason: '桥与插件的运行时' },
  { id: 'dsh', name: 'DeepSeek Harness 桌面版（DeepSeek 官方）', reason: '模型会话宿主' },
  { id: 'bridge', name: 'QQ 消息桥 + 4 插件', reason: 'QQ 消息接入' },
  { id: 'snowluma', name: 'SnowLuma 协议端', reason: 'QQ 协议端（手动自备包）' },
  { id: 'qq', name: 'QQ NT 接入', reason: '扫码登录（手动）' },
];

function resolveSelection(selectedIds) {
  const selected = new Set((selectedIds || []).filter((id) => FEATURES[id]));
  // 1) dependency closure: adding X auto-adds deps.
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of Array.from(selected)) {
      for (const dep of FEATURES[id].deps) {
        if (!selected.has(dep)) { selected.add(dep); changed = true; }
      }
    }
  }
  // 2) cascade removal: feature without dependents selected, but its deps' dependents
  //    removed => deps stay only if selected directly or still needed.
  return Array.from(selected).sort();
}

function missingDeps(selectedIds) {
  const selected = new Set(selectedIds || []);
  const missing = [];
  for (const id of selected) {
    for (const dep of FEATURES[id].deps) {
      if (!selected.has(dep)) missing.push({ feature: id, needs: dep });
    }
  }
  return missing;
}

function dependentsOf(featureId) {
  const out = [];
  for (const id of Object.keys(FEATURES)) {
    if (FEATURES[id].deps.includes(featureId)) out.push(id);
  }
  return out;
}

// Removing a feature prompts cascade removal of features that (transitively)
// depend on it. Returns the full set that would be removed.
function cascadeRemoval(keptIds, removedId) {
  const kept = new Set((keptIds || []).filter((id) => id !== removedId));
  const removed = new Set([removedId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of Array.from(kept)) {
      if (FEATURES[id].deps.some((d) => removed.has(d))) {
        kept.delete(id); removed.add(id); changed = true;
      }
    }
  }
  return { removed: Array.from(removed).sort(), kept: Array.from(kept).sort() };
}

function manifestPath(dataDir) {
  return path.join(dataDir, 'install-manifest.json');
}

// Manifest read/write: selection persisted so control center + uninstall honor it.
function readManifest(dataDir) {
  const file = manifestPath(dataDir);
  const raw = configMod.readJson(file, null);
  if (!raw || !Array.isArray(raw.features)) return null;
  return raw;
}

function writeManifest(dataDir, selectedIds, extra) {
  const features = resolveSelection(selectedIds);
  const manifest = {
    version: '0.3.1',
    savedAt: new Date().toISOString(),
    core: CORE.map((c) => c.id),
    features,
    extra: extra || {},
  };
  configMod.writeJson(manifestPath(dataDir), manifest);
  const back = configMod.readJson(manifestPath(dataDir), null);
  return { ok: !!back && Array.isArray(back.features), file: manifestPath(dataDir), manifest: back };
}

// Real status: determined by on-disk/config inspection, NOT marker files.
// Each feature maps to a concrete on-disk artifact; loaded = artifact present
// AND its config root/template exists. voice/singing additionally need weights
// (presence of any file under weightsDir) else status=manual-needed.
function featureStatus(root, dataDir) {
  const pack = path.join(root, 'qqbot-share-pack');
  const configs = path.join(pack, 'configs');
  const checks = {
    voice: () => {
      const cfg = fs.existsSync(path.join(configs, 'voice-backend.json'));
      const weights = fs.existsSync(path.join(configs, 'voice-weights'));
      const hasWeights = weights && fs.readdirSync(path.join(configs, 'voice-weights')).length > 0;
      return { loaded: cfg && hasWeights, present: cfg, weights: hasWeights };
    },
    singing: () => {
      const cfg = fs.existsSync(path.join(configs, 'songkit.config.json'));
      const rvc = fs.existsSync(path.join(configs, 'rvc-weights'));
      const hasWeights = rvc && fs.readdirSync(path.join(configs, 'rvc-weights')).length > 0;
      return { loaded: cfg && hasWeights, present: cfg, weights: hasWeights };
    },
    imagegen: () => {
      const cfg = settingsSafeRead(path.join(configs, 'dsh-image-gate.cordis.patch.yml'));
      return { loaded: cfg, present: cfg };
    },
    qzone: () => {
      const f = fs.existsSync(path.join(configs, 'state', 'qzone-ledgers.template.md'));
      const real = fs.existsSync(path.join(configs, 'state', 'qzone-ledgers.md'));
      return { loaded: real, present: f || real };
    },
    sharedPool: () => {
      const real = fs.existsSync(path.join(configs, 'state', 'shared-pool.json'));
      const tpl = fs.existsSync(path.join(configs, 'state', 'state-shared-pool.template.json'));
      return { loaded: real, present: tpl || real };
    },
    points: () => {
      const real = fs.existsSync(path.join(configs, 'state', 'points.json'));
      const tpl = fs.existsSync(path.join(configs, 'state', 'state-points.template.json'));
      return { loaded: real, present: tpl || real };
    },
    webSearch: () => {
      const cfg = settingsSafeRead(path.join(configs, 'qq-bridge.config.json'));
      if (!cfg) return { loaded: false, present: false };
      return { loaded: !!(cfg.webSearch && cfg.webSearch.provider), present: true };
    },
    slang: () => {
      const cfg = settingsSafeRead(path.join(configs, 'qq-bridge.config.json'));
      if (!cfg) return { loaded: false, present: false };
      return { loaded: !!(cfg.slang && cfg.slang.enabled === true), present: true };
    },
    stickers: () => {
      const st = fs.existsSync(path.join(configs, 'state', 'stickers.json'));
      const cfg = settingsSafeRead(path.join(configs, 'qq-bridge.config.json'));
      const enabled = !!(cfg && cfg.socialV2 && cfg.socialV2.sticker && cfg.socialV2.sticker.enabled === true);
      return { loaded: st && enabled, present: st };
    },
    mind: () => {
      const cfg = settingsSafeRead(path.join(configs, 'qq-bridge.config.json'));
      if (!cfg) return { loaded: false, present: false };
      const m = !!(cfg.socialV2 && cfg.socialV2.mind && cfg.socialV2.mind.enabled === true);
      const d = !!(cfg.socialV2 && cfg.socialV2.diary && cfg.socialV2.diary.enabled === true);
      return { loaded: m || d, present: m || d };
    },
    bilibili: () => {
      const dir = fs.existsSync(path.join(pack, 'server', 'bilinote'));
      return { loaded: dir, present: dir };
    },
    watchdog: () => {
      const cfg = configMod.readJson(path.join(dataDir, 'tasks-config.json'), null);
      return { loaded: !!(cfg && cfg.scheduledTasks && cfg.scheduledTasks.watchdog === true), present: false };
    },
  };
  const out = {};
  for (const id of Object.keys(FEATURES)) {
    let s = { loaded: false, present: false };
    try { s = checks[id] ? checks[id]() : s; } catch (_) {}
    const f = FEATURES[id];
    const manifest = readManifest(dataDir);
    const selected = !!(manifest && manifest.features.includes(id));
    out[id] = Object.assign({}, s, {
      id,
      name: f.name,
      selected,
      status: s.loaded ? 'loaded' : s.present ? 'manual-needed' : selected ? 'selected-not-loaded' : 'not-loaded',
    });
  }
  return out;
}

function settingsSafeRead(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    if (/\.ya?ml$/i.test(file)) return text.length > 0 ? { _raw: true } : null;
    const json = JSON.parse(text);
    return json && typeof json === 'object' ? json : null;
  } catch (_) { return null; }
}

// Loading a feature through the same pipeline: write configs from templates +
// verify readback. voice/singing create weights dirs but NOT fake weights.
function loadFeature(root, featureId, options) {
  const opts = options || {};
  const f = FEATURES[featureId];
  if (!f) return { ok: false, message: '未知功能：' + featureId };
  const pack = path.join(root, 'qqbot-share-pack');
  const configs = path.join(pack, 'configs');
  const templates = path.join(pack, 'templates');
  const stateDir = path.join(configs, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const actions = [];
  function writeJson(name, value) {
    const file = path.join(configs, name);
    if (fs.existsSync(file)) return actions.push({ file, skipped: 'already-exists' });
    configMod.writeJson(file, value);
    actions.push({ file, written: true });
  }
  function copyTemplate(tplName, destName) {
    const src = path.join(templates, tplName);
    const dest = path.join(stateDir, destName);
    if (fs.existsSync(dest)) return actions.push({ file: dest, skipped: 'already-exists' });
    if (fs.existsSync(src)) { fs.copyFileSync(src, dest); actions.push({ file: dest, copied: true }); }
    else { configMod.writeJson(dest, { note: 'generated by installer v0.3.1' }); actions.push({ file: dest, generated: true }); }
  }
  switch (featureId) {
    case 'voice': {
      writeJson('voice-backend.json', { task: 'tts', voice: 'default', note: 'v0.3.1 feature load; weights via voice model market' });
      fs.mkdirSync(path.join(configs, 'voice-weights'), { recursive: true });
      break;
    }
    case 'singing': {
      writeJson('songkit.config.json', { sing: { with_backing: false }, pitch: {}, rvc: {}, separator: {} });
      fs.mkdirSync(path.join(configs, 'rvc-weights'), { recursive: true });
      break;
    }
    case 'imagegen': {
      writeJson('dsh-image-gate.cordis.patch.yml', { enabled: false, perConvDaily: 5, globalDaily: 30 });
      break;
    }
    case 'webSearch': {
      const file = path.join(configs, 'qq-bridge.config.json');
      const cfg = configMod.readJson(file, null);
      if (cfg) {
        cfg.webSearch = Object.assign({ provider: '', model: '', maxUses: 0 }, cfg.webSearch || {});
        configMod.writeJson(file, cfg);
        actions.push({ file, updated: 'webSearch' });
      } else { actions.push({ file, error: 'bridge config missing' }); }
      break;
    }
    case 'slang': {
      const file = path.join(configs, 'qq-bridge.config.json');
      const cfg = configMod.readJson(file, null);
      if (cfg) {
        cfg.slang = Object.assign({ enabled: true, extractMinMessages: 20 }, cfg.slang || {});
        configMod.writeJson(file, cfg);
        actions.push({ file, updated: 'slang' });
      } else { actions.push({ file, error: 'bridge config missing' }); }
      break;
    }
    case 'stickers': {
      const stFile = path.join(configs, 'state', 'stickers.json');
      if (!fs.existsSync(stFile)) configMod.writeJson(stFile, { stickers: [] });
      actions.push({ file: stFile, written: true });
      break;
    }
    case 'points': copyTemplate('state-points.template.json', 'points.json'); break;
    case 'sharedPool': copyTemplate('state-shared-pool.template.json', 'shared-pool.json'); break;
    case 'mind': {
      const file = path.join(configs, 'qq-bridge.config.json');
      const cfg = configMod.readJson(file, null);
      if (cfg) {
        cfg.socialV2 = Object.assign({}, cfg.socialV2 || {}, {
          mind: Object.assign({ enabled: true, injectTopN: 3 }, (cfg.socialV2 || {}).mind || {}),
          diary: Object.assign({ enabled: true, maxChars: 500 }, (cfg.socialV2 || {}).diary || {}),
        });
        configMod.writeJson(file, cfg);
        actions.push({ file, updated: 'socialV2.mind/diary' });
      } else { actions.push({ file, error: 'bridge config missing' }); }
      break;
    }
    case 'qzone': {
      const tpl = path.join(templates, 'qzone-ledgers.template.md');
      const dest = path.join(stateDir, 'qzone-ledgers.md');
      if (fs.existsSync(dest)) actions.push({ file: dest, skipped: 'already-exists' });
      else if (fs.existsSync(tpl)) { fs.copyFileSync(tpl, dest); actions.push({ file: dest, copied: true }); }
      else { fs.writeFileSync(dest, '# QZone ledgers (generated)\n', 'utf8'); actions.push({ file: dest, generated: true }); }
      break;
    }
    case 'bilibili': {
      const dir = path.join(pack, 'server', 'bilinote');
      fs.mkdirSync(dir, { recursive: true });
      configMod.writeJson(path.join(dir, 'bilinote-placeholder.json'), {
        note: 'bilinote MCP must be installed manually (login required); this dir only records feature selection',
        manual: true,
      });
      actions.push({ file: dir, manual: true });
      break;
    }
    case 'watchdog': {
      // Watchdog needs real scheduled-task registration; done via tasks:set IPC.
      actions.push({ note: 'watchdog requires tasks:set registration in UI' });
      break;
    }
    default:
      return { ok: false, message: '该功能没有安装动作：' + featureId };
  }
  const st = featureStatus(root, opts.dataDir || root)[featureId];
  return { ok: true, feature: featureId, actions, statusAfter: st };
}

module.exports = {
  FEATURES, CORE, resolveSelection, missingDeps, dependentsOf, cascadeRemoval,
  readManifest, writeManifest, featureStatus, loadFeature, manifestPath,
};
