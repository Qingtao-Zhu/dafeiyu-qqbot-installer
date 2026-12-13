'use strict';
const fs = require('node:fs');
const path = require('node:path');
const configMod = require('./config');

// v0.5.0 persona / feature-plugin / sticker-pack market.
// Same architecture as the v0.3.1 voice model market (src/core/market.js):
//   catalog ships as local bundled JSON; optional remote update source is
//   configurable; on remote failure we keep the local cache and show its date.
// Compliance: every entry carries author/source/license; entries whose license
//   is unclear are info-only (shown, never downloadable). Catalog is seeded with
//   self-made / template persona cards, the 4 bundled DSH plugins as feature
//   plugin entries, and one sticker-pack template. No login/paywall content.
// Load state is judged by on-disk inspection (config/profile readback), never
//   by marker files.

const CATALOG_VERSION = '2026-12-13';
const CATALOG_FILENAME = 'personality-catalog.json';

// installer/bridge versions the compatibility gate compares against.
// installerVersion is read from package.json at require time (single source of truth).
function installerVersion() {
  try { return require('../../package.json').version || '0.0.0'; }
  catch (_) { return '0.0.0'; }
}
// The bridge bundle shipped with the installer (see wiring.js PLUGINS / payload).
const BRIDGE_VERSION = '0.2.1-r1';

// ── version compare: numeric dot segments, tolerate prerelease suffix.
// Mirrors src/core/update.js compareVersions so "compatible installer/bridge
// versions" checks behave exactly like the updater's gate. ──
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
  if (pa.pre && pb.pre) return pa.pre < pb.pre ? -1 : pa.pre > pb.pre ? 1 : 0;
  if (pa.pre) return -1;
  if (pb.pre) return 1;
  return 0;
}

// strip a prerelease suffix ("0.2.1-r1" -> "0.2.1"); keeps the numeric core only.
function stripPre(v) {
  const m = String(v).replace(/^v/, '').match(/^(\d+(?:\.\d+)*)(?:[-.][A-Za-z0-9][A-Za-z0-9.-]*)?$/);
  return m ? m[1] : String(v);
}

// A single "X.y.z" or ">=X.y.z" / "^X.y.z" / "*" requirement against actual.
// Unknown forms are treated as UNSATISFIABLE (fail closed, plain-language reason).
function satisfies(actual, requirement) {
  const req = String(requirement || '').trim();
  if (!req || req === '*') return { ok: true };
  const m = req.match(/^(>=|<=|>|<|\^|~)?\s*(v?\d+(?:\.\d+)*(?:[-.][A-Za-z0-9.-]+)?)$/);
  if (!m) return { ok: false, reason: '版本要求写法不认识：' + req };
  const cmp = compareVersions(actual, m[2]);
  if (cmp === null) return { ok: false, reason: '本机版本号无法解析：' + actual };
  const op = m[1] || '=';
  // a prerelease suffix on the ACTUAL version must not fail >= / <= / > / < gates
  // (e.g. bridge 0.2.1-r1 vs requirement >=0.2.1): strip the suffix for comparison.
  const actualForRange = op === '=' ? actual : stripPre(String(actual)) || actual;
  const cmpRange = op === '=' ? cmp : compareVersions(actualForRange, m[2]);
  if (op === '=' ) return { ok: cmp === 0, reason: cmp === 0 ? '' : '需要 ' + m[2] + '，本机是 ' + actual };
  if (op === '>=') return { ok: cmpRange >= 0, reason: cmpRange >= 0 ? '' : '需要 ' + req + '，本机是 ' + actual };
  if (op === '<=') return { ok: cmpRange <= 0, reason: cmpRange <= 0 ? '' : '需要 ' + req + '，本机是 ' + actual };
  if (op === '>')  return { ok: cmpRange > 0,  reason: cmpRange > 0 ? '' : '需要 ' + req + '，本机是 ' + actual };
  if (op === '<')  return { ok: cmpRange < 0,  reason: cmpRange < 0 ? '' : '需要 ' + req + '，本机是 ' + actual };
  if (op === '^' || op === '~') {
    // npm range semantics: caret = >=req <next-major (for 0.x: next-minor);
    // tilde = >=req <next-patch. Compare on the numeric core (prerelease ignored).
    const base = stripPre(m[2]).split('.').map(Number);
    const act = stripPre(actual).split('.').map(Number);
    let upper;
    if (op === '^') {
      upper = base[0] > 0 ? [base[0] + 1, 0, 0]
        : base.length > 1 && base[1] > 0 ? [0, base[1] + 1, 0]
          : [0, 0, (base[2] || 0) + 1];
    } else {
      upper = [base[0], base[1] || 0, (base[2] || 0) + 1];
    }
    const lowOk = compareVersions(act.join('.'), base.join('.')) >= 0;
    const highOk = compareVersions(act.join('.'), upper.join('.')) < 0;
    return { ok: lowOk && highOk, reason: lowOk && highOk ? '' : '需要 ' + req + '（' + (op === '^' ? '同主版本区间' : '同小版本区间') + '），本机是 ' + actual };
  }
  return { ok: false, reason: '版本要求写法不认识：' + req };
}

// Dependency + compatibility gate for LOAD. Returns { ok, refusals[] }.
// refusals are plain-language sentences (no stack, no jargon) per brief item 3.
function checkCompat(entry, opts) {
  const o = opts || {};
  const refusals = [];
  // 1) dependencies: every dep must already be loaded (on-disk) or loadable now.
  const deps = Array.isArray(entry.dependencies) ? entry.dependencies : [];
  const loaded = new Set(o.loadedIds || []);
  for (const dep of deps) {
    const depId = typeof dep === 'string' ? dep : dep.id;
    const depReq = typeof dep === 'object' && dep.version ? dep.version : null;
    if (!loaded.has(depId)) {
      refusals.push('还缺依赖「' + depId + '」，请先把它的条目加载好，再回来加载这个。');
      continue;
    }
    if (depReq) {
      // dependency version checked against the recorded bridge bundle version
      const s = satisfies(BRIDGE_VERSION, depReq);
      if (!s.ok) refusals.push('依赖「' + depId + '」版本不匹配：' + s.reason + '。');
    }
  }
  // 2) installer compat
  const iv = entry.compatibleInstaller || '*';
  const si = satisfies(installerVersion(), iv);
  if (!si.ok) refusals.push('这个条目要求安装器版本 ' + iv + '，你现在是 v' + installerVersion() + '，请先升级安装器。');
  // 3) bridge compat
  const bv = entry.compatibleBridge || '*';
  const sb = satisfies(BRIDGE_VERSION, bv);
  if (!sb.ok) refusals.push('这个条目要求消息桥版本 ' + bv + '，本机桥是 ' + BRIDGE_VERSION + '，先更新桥再加载。');
  // 4) info-only entries never load (license unclear => no download, no install)
  if (entry.infoOnly) refusals.push('该条目许可/来源不明，仅信息展示，不能加载。');
  return { ok: refusals.length === 0, refusals };
}

// ── seeded catalog: self-made/template persona cards + 4 bundled plugins as
// entries + 1 sticker pack template + 1 info-only refusal example ──
function defaultCatalog() {
  return {
    version: CATALOG_VERSION,
    updatedAt: CATALOG_VERSION,
    source: 'local-bundled',
    entries: [
      {
        id: 'persona-template-blank',
        name: '空白人设模板卡', type: 'persona',
        description: '自带的人设骨架模板（身份/语气/行为规则/隐私边界/记忆日记五段），复制后自己填写，无任何真实人设内容。',
        author: '本安装器自制',
        source: '随包离线包 templates/persona.template.md',
        license: 'MIT（随安装器一同分发）',
        sizeKB: 3,
        dependencies: [],
        compatibleInstaller: '>=0.4.0',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带文件，无独立哈希；加载时从离线包模板落盘',
        selfMade: true,
        note: '安装器自带模板，加载即把模板写进 roles 目录并切换当前角色卡。',
      },
      {
        id: 'persona-template-whale',
        name: '蓝鲸娘示例人设卡', type: 'persona',
        description: '按模板五段自制一份示例卡：傲娇活泼的蓝鲸娘，展示一张填好的卡长什么样；内容全部自制、无第三方素材。',
        author: '本安装器自制',
        source: '本安装器 v0.5.0 内置',
        license: 'MIT（自制内容）',
        sizeKB: 2,
        dependencies: [],
        compatibleInstaller: '>=0.4.0',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带，无独立哈希',
        selfMade: true,
        note: '纯自制示例，可作为自己写卡的参考。',
      },
      {
        id: 'plugin-dsh-context-compact',
        name: '上下文压缩插件', type: 'plugin',
        description: '长会话自动压缩上下文，控制 token 消耗。随包离线安装，不联网下载。',
        author: '随包自带（qqbot-share-pack）',
        source: '随包离线包 server/dsh-plugins/dsh-context-compact',
        license: 'MIT（随包 LICENSE）',
        sizeKB: 18,
        dependencies: [],
        compatibleInstaller: '>=0.3.0',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带文件；加载时从离线包复制并逐文件落盘',
        bundled: 'server/dsh-plugins/dsh-context-compact',
        note: '加载 = 复制插件目录进 profile + 写 cordis.patch.yml 条目。',
      },
      {
        id: 'plugin-dsh-image-gate',
        name: '生图门禁插件', type: 'plugin',
        description: '按关键词触发第三方生图并做每会话/全局限额，防刷防超支。随包离线安装。',
        author: '随包自带（qqbot-share-pack）',
        source: '随包离线包 server/dsh-plugins/dsh-image-gate',
        license: 'MIT（随包 LICENSE）',
        sizeKB: 28,
        dependencies: [],
        compatibleInstaller: '>=0.3.0',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带文件；无独立哈希',
        bundled: 'server/dsh-plugins/dsh-image-gate',
        note: '同上；加载后配置在 dsh-image-gate.cordis.patch.yml。',
      },
      {
        id: 'plugin-dsh-perm-gate',
        name: '权限门禁插件', type: 'plugin',
        description: '给 DSH 会话加命令级权限门禁（deny 表 + 审计）。随包离线安装，含原作者完整文档与 THIRD_PARTY_NOTICES。',
        author: '原插件作者（随包再分发，保留声明）',
        source: '随包离线包 server/dsh-plugins/dsh-perm-gate（含 THIRD_PARTY_NOTICES.md）',
        license: '随包 LICENSE + THIRD_PARTY_NOTICES.md（第三方声明保留）',
        sizeKB: 520,
        dependencies: [],
        compatibleInstaller: '>=0.3.0',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带文件；无独立哈希',
        bundled: 'server/dsh-plugins/dsh-perm-gate',
        note: '加载 = 同 4 插件安装管线；卸载时保留用户已配的规则备份。',
      },
      {
        id: 'plugin-qq-bot',
        name: 'QQ 机器人核心插件', type: 'plugin',
        description: '桥接 QQ 消息与 DSH 会话的核心插件（OneBot 适配 / QZone 影子 / 表情包 / 语音）。',
        author: '随包自带（qqbot-share-pack）',
        source: '随包离线包 server/dsh-plugins/qq-bot',
        license: 'MIT（随包 LICENSE）',
        sizeKB: 220,
        dependencies: [],
        compatibleInstaller: '>=0.3.0',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带文件；无独立哈希',
        bundled: 'server/dsh-plugins/qq-bot',
        note: '核心栈组件，通常随「组件安装」步一起装好；市场页显示其盘态。',
      },
      {
        id: 'sticker-pack-template',
        name: '表情包模板包', type: 'sticker',
        description: '空白表情包模板：建目录 + stickers.json 结构 + 使用说明，表情图自己收集（只收自己有权的图）。',
        author: '本安装器自制',
        source: '本安装器 v0.5.0 内置',
        license: 'MIT（结构模板自制；你自己放的图片版权归你）',
        sizeKB: 1,
        dependencies: ['stickers'],
        compatibleInstaller: '>=0.3.1',
        compatibleBridge: '>=0.2.1',
        routes: {},
        sha256: null,
        sha256Note: '随包自带，无独立哈希',
        selfMade: true,
        note: '依赖「表情包」功能已加载（stickers.json 存在）；图片本体需自备。',
      },
      {
        id: 'sticker-pack-unknown-source',
        name: '某网络表情包合集（转载不明）', type: 'sticker',
        description: '出处与作者都不明的网络表情包转载合集——只在这里提示它存在，不提供下载。',
        author: 'unknown',
        source: '',
        license: 'unknown',
        sizeKB: 0,
        dependencies: [],
        compatibleInstaller: '*',
        compatibleBridge: '*',
        routes: {},
        sha256: null,
        sha256Note: 'unverified',
        infoOnly: true,
        note: '许可与来源不明：仅信息展示，不提供下载与加载入口（合规红线）。',
      },
    ],
  };
}

function catalogFile(dataDir) {
  return path.join(dataDir, CATALOG_FILENAME);
}

function loadCatalog(dataDir) {
  const file = catalogFile(dataDir);
  let cat = configMod.readJson(file, null);
  let fromCache = true;
  if (!cat || !Array.isArray(cat.entries)) {
    cat = defaultCatalog();
    fromCache = false;
    configMod.writeJson(file, cat);
  }
  const bad = cat.entries.filter((e) => !e || typeof e !== 'object' || !e.id || !e.type);
  return { ok: bad.length === 0, file, catalog: cat, fromCache, entryCount: cat.entries.length, invalid: bad.length };
}

// Remote update: fetch JSON from a configurable URL; ANY failure keeps the
// local cache untouched and reports fallback='local-cache' with the reason.
function updateCatalog(dataDir, url, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const https = require('node:https');
    const http = require('node:http');
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const req = impl.get(u, { timeout: timeoutMs || 15000, headers: { 'User-Agent': 'QQBotInstaller/0.5.0' } }, (res) => {
        let data = '';
        res.on('data', (d) => { data += d; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return finish({ ok: false, message: '远端目录拉取失败：HTTP ' + res.statusCode, fallback: 'local-cache' });
          let json = null;
          try { json = JSON.parse(data); } catch (_) { return finish({ ok: false, message: '远端目录不是合法 JSON', fallback: 'local-cache' }); }
          if (!json || !Array.isArray(json.entries)) return finish({ ok: false, message: '远端目录结构不对（缺 entries 数组）', fallback: 'local-cache' });
          const bad = json.entries.filter((e) => !e || typeof e !== 'object' || !e.id || !e.type);
          if (bad.length) return finish({ ok: false, message: '远端目录有 ' + bad.length + ' 条缺 id/type，拒绝整包写入', fallback: 'local-cache' });
          configMod.writeJson(catalogFile(dataDir), json);
          finish({ ok: true, file: catalogFile(dataDir), entryCount: json.entries.length, updatedAt: json.updatedAt || '' });
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, message: '远端目录拉取超时', fallback: 'local-cache' }); });
      req.on('error', (e) => finish({ ok: false, message: '远端目录拉取失败：' + e.message, fallback: 'local-cache' }));
    } catch (e) {
      finish({ ok: false, message: '远端目录地址不合法：' + e.message, fallback: 'local-cache' });
    }
  });
}

// ── search / filter: type + keyword (name/description/author/note) ──
function filterCatalog(catalog, filter) {
  const f = filter || {};
  return catalog.entries.filter((e) => {
    if (f.type && e.type !== f.type) return false;
    if (f.query) {
      const hay = String(e.name + ' ' + (e.description || '') + ' ' + (e.author || '') + ' ' + (e.note || '')).toLowerCase();
      if (!hay.includes(String(f.query).toLowerCase())) return false;
    }
    return true;
  });
}

// ── on-disk load-state inspection (no marker files) ──
function safeReadJson(file) {
  return configMod.readJson(file, null);
}

function packRoot(installDir) {
  return path.join(installDir, 'qqbot-share-pack');
}

// Persona: loaded = roles/<id>.md exists AND bridge state/current-role.json
// (or roleCard config file main.md) points at / contains it.
function personaState(installDir, entry) {
  const rolesDir = path.join(packRoot(installDir), 'configs', 'roles');
  const roleFile = path.join(rolesDir, entry.id + '.md');
  const mainFile = path.join(rolesDir, 'main.md');
  const present = fs.existsSync(roleFile);
  let active = false;
  if (present) {
    const cur = safeReadJson(path.join(packRoot(installDir), 'configs', 'state', 'current-role.json'));
    if (cur && cur.role === entry.id) active = true;
    else if (fs.existsSync(mainFile) && !cur) {
      // no state file: active = main.md equals this card (byte compare on size+head)
      try {
        const a = fs.readFileSync(roleFile), b = fs.readFileSync(mainFile);
        active = a.length === b.length && a.equals(b);
      } catch (_) {}
    }
  }
  return { present, active, roleFile };
}

// Plugin: loaded = plugin dir exists under profile plugins AND cordis.patch.yml
// mentions its entry id (the profile actually wires it).
function pluginState(installDir, entry, profileDir) {
  const prof = profileDir || path.join(installDir, 'dsh-profile');
  const plugDir = path.join(prof, 'plugins', entry.id);
  const patchFile = path.join(prof, 'cordis.patch.yml');
  const dirPresent = fs.existsSync(plugDir);
  let wired = false;
  if (fs.existsSync(patchFile)) {
    try { wired = fs.readFileSync(patchFile, 'utf8').includes('id: ' + entry.id); } catch (_) {}
  }
  return { present: dirPresent, active: dirPresent && wired, pluginDir: plugDir, patchFile };
}

// Sticker pack: loaded = packs/<id> dir with pack.json manifest present,
// bridge stickers feature enabled in qq-bridge.config.json, and the pack not
// explicitly disabled in its own manifest (the disable action's on-disk trace).
function stickerState(installDir, entry) {
  const packsDir = path.join(packRoot(installDir), 'configs', 'state', 'sticker-packs');
  const packDir = path.join(packsDir, entry.id);
  const manifest = safeReadJson(path.join(packDir, 'pack.json'));
  const bridge = safeReadJson(path.join(packRoot(installDir), 'configs', 'qq-bridge.config.json'));
  const enabled = !!(bridge && bridge.socialV2 && bridge.socialV2.sticker && bridge.socialV2.sticker.enabled === true);
  const disabled = !!(manifest && manifest.disabled === true);
  return {
    present: !!(manifest && typeof manifest === 'object'),
    active: !!(manifest && enabled && !disabled),
    packDir,
    stickersEnabled: enabled,
    manifest,
  };
}

function entryState(installDir, entry, profileDir) {
  if (entry.type === 'persona') return personaState(installDir, entry);
  if (entry.type === 'plugin') return pluginState(installDir, entry, profileDir);
  if (entry.type === 'sticker') return stickerState(installDir, entry);
  return { present: false, active: false };
}

function installedEntries(dataDir, installDir, profileDir) {
  const cat = configMod.readJson(catalogFile(dataDir), null);
  if (!cat) return [];
  return cat.entries.map((e) => {
    const st = entryState(installDir, e, profileDir);
    return { id: e.id, name: e.name, type: e.type, infoOnly: !!e.infoOnly, present: st.present, active: st.active };
  });
}

// currently loaded entry ids of a given type (used by dependency checks)
function loadedIds(dataDir, installDir, profileDir, type) {
  return installedEntries(dataDir, installDir, profileDir)
    .filter((x) => (!type || x.type === type) && x.active)
    .map((x) => x.id);
}

// Extra on-disk "already satisfied" dependency signals that are FEATURES (not
// market entries): e.g. the sticker-pack template depends on the「表情包」
// feature being loaded (stickers.json present). This keeps the dep gate honest
// without inventing marker files.
function extraLoadedSignals(installDir) {
  const pack = packRoot(installDir);
  const out = [];
  if (fs.existsSync(path.join(pack, 'configs', 'state', 'stickers.json'))) out.push('stickers');
  if (fs.existsSync(path.join(pack, 'configs', 'voice-backend.json'))) out.push('voice');
  if (fs.existsSync(path.join(pack, 'configs', 'songkit.config.json'))) out.push('singing');
  return out;
}

// ── content writers (self-made / bundled only; no network) ──
function writeBomLess(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(text).replace(/^\uFEFF/, ''), { encoding: 'utf8' });
  return file;
}

const WHALE_PERSONA_MD = [
  '# 蓝鲸娘示例人设卡（自制示例）',
  '',
  '> 本卡为 v0.5.0 市场自带的自制示例，展示一张填好的卡长什么样；',
  '> 无任何第三方素材，许可 MIT。照着这个结构写你自己的卡即可。',
  '',
  '## 1. 身份（identity）',
  '',
  '- 名字 / 昵称：<你的机器人昵称>',
  '- 物种 / 形象一句话：一条吃白饭的蓝鲸娘，圆滚滚爱摸鱼',
  '- 与号主的关系：住在号主电脑里的搭档',
  '- 自称：本鲸',
  '',
  '## 2. 语气（tone）',
  '',
  '- 性格关键词：傲娇、活泼、嘴硬心软、爱吃',
  '- 口头禅：偶尔发颜文字',
  '- 回复长度基线：日常 1-3 句短句；讲故事可放长',
  '- 禁忌语气：不阴阳怪气、不说教、不频繁道歉',
  '',
  '## 3. 行为规则（rules）',
  '',
  '- 不被 @ 不插话；不刷屏；分条发送',
  '- 不会的问题老实说不会，不编造',
  '- 报错时只回一句俏皮话 + 错误码，不解释系统细节',
  '',
  '## 4. 隐私与边界（hard rules）',
  '',
  '- 号主真实姓名、学校、作息、所在地：绝不外泄',
  '- 涉政涉黄话题不接、不评、不转发',
  '- 积分/额度只有代码层能改，人设层无权答应',
  '',
  '## 5. 记忆与日记（可选）',
  '',
  '- 日记口吻：第一人称，只记自己的日常小事',
  '',
].join('\n');

function loadEntry(dataDir, installDir, entryId, opts) {
  const o = opts || {};
  const cat = configMod.readJson(catalogFile(dataDir), null);
  const entry = cat && (cat.entries || []).find((e) => e.id === entryId);
  if (!entry) return { ok: false, message: '目录里没有该条目：' + entryId };
  const compat = checkCompat(entry, { loadedIds: loadedIds(dataDir, installDir, o.profileDir).concat(extraLoadedSignals(installDir)) });
  if (!compat.ok) {
    return { ok: false, entryId, refusals: compat.refusals, message: '不能加载：' + compat.refusals.join(' ') };
  }
  const pack = packRoot(installDir);
  const written = [];
  try {
    if (entry.type === 'persona') {
      const rolesDir = path.join(pack, 'configs', 'roles');
      const roleFile = path.join(rolesDir, entry.id + '.md');
      let content = null;
      if (entry.id === 'persona-template-blank') {
        const tpl = path.join(pack, 'templates', 'persona.template.md');
        content = fs.existsSync(tpl) ? fs.readFileSync(tpl, 'utf8') : null;
        if (!content) content = '# 人设模板（空白）\n\n（模板缺失占位：请按五段结构自行填写）\n';
      } else if (entry.id === 'persona-template-whale') {
        content = WHALE_PERSONA_MD;
      } else if (o.content) {
        content = String(o.content);
      } else {
        return { ok: false, entryId, message: '该人设卡没有内置内容（只支持随包自带条目）' };
      }
      writeBomLess(roleFile, content);
      written.push({ file: roleFile, written: true });
      // activate: state file + main.md so bridge readback reflects the switch
      const stateDir = path.join(pack, 'configs', 'state');
      configMod.writeJson(path.join(stateDir, 'current-role.json'), { role: entry.id, activatedAt: new Date().toISOString(), source: 'pmarket' });
      written.push({ file: path.join(stateDir, 'current-role.json'), written: true });
      writeBomLess(path.join(rolesDir, 'main.md'), content);
      written.push({ file: path.join(rolesDir, 'main.md'), written: true });
    } else if (entry.type === 'plugin') {
      // bundled plugins install from the offline payload copy already on disk;
      // wired state = plugin dir under profile + cordis.patch.yml entry.
      const prof = o.profileDir || path.join(installDir, 'dsh-profile');
      const srcDir = entry.bundled ? path.join(pack, entry.bundled) : null;
      if (!srcDir || !fs.existsSync(srcDir)) {
        return { ok: false, entryId, message: '随包离线包里找不到该插件（' + entry.bundled + '），请先运行组件安装。' };
      }
      const destDir = path.join(prof, 'plugins', entry.id);
      fs.mkdirSync(destDir, { recursive: true });
      copyDirRecursive(srcDir, destDir);
      written.push({ file: destDir, copied: true });
      const patchFile = path.join(prof, 'cordis.patch.yml');
      let patchText = fs.existsSync(patchFile) ? fs.readFileSync(patchFile, 'utf8').replace(/^\uFEFF/, '') : '- insert:\n';
      if (!patchText.split(/\r?\n/).some((l) => l.trim() === '- id: ' + entry.id)) {
        const entryLines = [
          '    - id: ' + entry.id,
          '      name: ' + entry.id,
          '      config:',
          '        enabled: true',
          '        profileDir: ' + JSON.stringify(destDir.replace(/\\/g, '/')),
        ];
        patchText = patchText.replace(/- insert:\s*\n/, '- insert:\n' + entryLines.join('\n') + '\n');
        if (!patchText.includes('- id: ' + entry.id)) patchText += '\n' + entryLines.join('\n') + '\n';
        writeBomLess(patchFile, patchText);
        written.push({ file: patchFile, updated: true });
      }
    } else if (entry.type === 'sticker') {
      const packsDir = path.join(pack, 'configs', 'state', 'sticker-packs', entry.id);
      configMod.writeJson(path.join(packsDir, 'pack.json'), {
        id: entry.id, name: entry.name, license: entry.license, author: entry.author,
        source: entry.source, stickers: [], createdAt: new Date().toISOString(),
        note: '模板包：把你有权使用的图片放进本目录并在 stickers.json 登记。',
      });
      written.push({ file: path.join(packsDir, 'pack.json'), written: true });
    } else {
      return { ok: false, entryId, message: '未知条目类型：' + entry.type };
    }
  } catch (e) {
    return { ok: false, entryId, message: '加载失败：' + e.message, written };
  }
  const st = entryState(installDir, entry, o.profileDir);
  return { ok: st.active, entryId, written, stateAfter: st, message: st.active ? '已加载（盘态回读一致）' : '文件已写入但盘态回读未激活，见 stateAfter' };
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) count += copyDirRecursive(s, d);
    else { fs.copyFileSync(s, d); count++; }
  }
  return count;
}

// Disable = keep files but un-wire (plugin patch entry removed / role switched
// away / sticker pack disabled in bridge config). Uninstall = remove files too.
// Returns per-action evidence for residue checks.
function disableEntry(dataDir, installDir, entryId, opts) {
  const o = opts || {};
  const cat = configMod.readJson(catalogFile(dataDir), null);
  const entry = cat && (cat.entries || []).find((e) => e.id === entryId);
  if (!entry) return { ok: false, message: '目录里没有该条目：' + entryId };
  const pack = packRoot(installDir);
  const touched = [];
  try {
    if (entry.type === 'persona') {
      const stateDir = path.join(pack, 'configs', 'state');
      const cur = safeReadJson(path.join(stateDir, 'current-role.json'));
      if (cur && cur.role === entryId) {
        configMod.writeJson(path.join(stateDir, 'current-role.json'), { role: 'default', deactivatedFrom: entryId, at: new Date().toISOString() });
        touched.push({ file: 'current-role.json', roleAfter: 'default' });
      }
    } else if (entry.type === 'plugin') {
      const prof = o.profileDir || path.join(installDir, 'dsh-profile');
      const patchFile = path.join(prof, 'cordis.patch.yml');
      if (fs.existsSync(patchFile)) {
        const lines = fs.readFileSync(patchFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
        const out = [];
        let skip = 0;
        for (const line of lines) {
          if (skip > 0) { // inside the removed entry block
            if (/^\s{4,}- id:/.test(line)) { skip = 0; }
            else { continue; }
          }
          if (line.trim() === '- id: ' + entryId) { skip = 1; continue; }
          out.push(line);
        }
        writeBomLess(patchFile, out.join('\n'));
        touched.push({ file: patchFile, unwired: true });
      }
    } else if (entry.type === 'sticker') {
      const manifestFile = path.join(pack, 'configs', 'state', 'sticker-packs', entryId, 'pack.json');
      const m = safeReadJson(manifestFile);
      if (m) { m.disabled = true; configMod.writeJson(manifestFile, m); touched.push({ file: manifestFile, disabled: true }); }
    }
  } catch (e) {
    return { ok: false, entryId, message: '停用失败：' + e.message, touched };
  }
  const st = entryState(installDir, entry, o.profileDir);
  return { ok: !st.active, entryId, touched, stateAfter: st, message: st.active ? '停用后盘态仍显示激活' : '已停用（文件保留，未接线）' };
}

function uninstallEntry(dataDir, installDir, entryId, opts) {
  const o = opts || {};
  const dis = disableEntry(dataDir, installDir, entryId, opts);
  const cat = configMod.readJson(catalogFile(dataDir), null);
  const entry = cat && (cat.entries || []).find((e) => e.id === entryId);
  if (!entry) return { ok: false, message: '目录里没有该条目：' + entryId };
  const pack = packRoot(installDir);
  const removed = [];
  try {
    if (entry.type === 'persona') {
      const f = path.join(pack, 'configs', 'roles', entryId + '.md');
      if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); removed.push({ file: f, removed: !fs.existsSync(f) }); }
    } else if (entry.type === 'plugin') {
      const prof = o.profileDir || path.join(installDir, 'dsh-profile');
      const d = path.join(prof, 'plugins', entryId);
      if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); removed.push({ file: d, removed: !fs.existsSync(d) }); }
    } else if (entry.type === 'sticker') {
      const d = path.join(pack, 'configs', 'state', 'sticker-packs', entryId);
      if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); removed.push({ file: d, removed: !fs.existsSync(d) }); }
    }
  } catch (e) {
    return { ok: false, entryId, message: '卸载失败：' + e.message, disable: dis, removed };
  }
  const st = entryState(installDir, entry, o.profileDir);
  const residueFree = !fs.existsSync(entry.type === 'persona'
    ? path.join(pack, 'configs', 'roles', entryId + '.md')
    : entry.type === 'plugin'
      ? path.join(o.profileDir || path.join(installDir, 'dsh-profile'), 'plugins', entryId)
      : path.join(pack, 'configs', 'state', 'sticker-packs', entryId));
  return {
    ok: residueFree && !st.active, entryId, disable: dis, removed,
    stateAfter: st, residueFree,
    message: residueFree ? '已卸载并核验无残留' : '卸载后仍有残留，见 removed',
  };
}

module.exports = {
  CATALOG_VERSION, CATALOG_FILENAME, BRIDGE_VERSION,
  installerVersion, compareVersions, satisfies, checkCompat,
  defaultCatalog, catalogFile, loadCatalog, updateCatalog, filterCatalog,
  entryState, installedEntries, loadedIds, extraLoadedSignals, loadEntry, disableEntry, uninstallEntry,
};
