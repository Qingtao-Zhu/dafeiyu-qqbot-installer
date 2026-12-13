'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STEPS = [
    { n: 0, t: '欢迎' }, { n: 1, t: '环境检测' }, { n: 2, t: '安装目录' },
    { n: 3, t: '功能选择' }, { n: 4, t: '安装组件' }, { n: 5, t: '登录 QQ' },
    { n: 6, t: 'API Key' }, { n: 7, t: '基础配置' }, { n: 8, t: '启动自检' }, { n: 9, t: '完成' },
  ];
  const TITLES = ['欢迎', '环境检测', '安装目录', '功能选择', '安装组件', '登录 QQ', 'API Key', '基础配置', '启动自检', '全部完成'];
  const CC_PAGES = [
    { key: 'overview', title: '总览', icon: '🧭' },
    { key: 'chat', title: '聊天与角色', icon: '💬' },
    { key: 'model', title: '模型与连接', icon: '🧠' },
    { key: 'features', title: '功能与数据', icon: '🧩' },
    { key: 'featureLoad', title: '功能加载', icon: '🔌' },
    { key: 'market', title: '语音模型市场', icon: '🛒' },
    { key: 'pmarket', title: '个性与插件市场', icon: '🎭' },
    { key: 'migration', title: '数据迁移', icon: '🧳' },
    { key: 'diagnostic', title: '诊断包', icon: '🩺' },
    { key: 'update', title: '软件更新', icon: '🔄' },
    { key: 'voice', title: '语音与唱歌', icon: '🎤' },
    { key: 'image', title: '生图门禁', icon: '🖼️' },
    { key: 'qzone', title: 'QZone 账本', icon: '📔' },
    { key: 'data', title: '数据与维护', icon: '🗂️' },
  ];
  const S = {
    view: 'wizard', step: 0, maxStep: 0, sandbox: false,
    meta: null, ack: false, env: null, envLoading: false,
    components: [], selected: [], installed: false,
    installDir: '', pathCheck: null,
    qq: null, tokenReady: false, qqPhase: 'idle',
    apiKey: '', showKey: false, models: [], model: 'deepseek-chat', modelStatus: null, testStatus: null,
    config: { nickname: '小Q', persona: 'friendly', ownerQq: '', replyMode: 'at_only', voiceEnabled: false, advanced: { onebotPort: 13001, bridgePort: 13002, dshPort: 13003 } },
    selfcheck: [], probeAt: null, started: false, checking: false,
    consoleTab: 'overview', page: 'overview', logs: [], logFilter: '', diagStatus: null,
    settingsList: null, settings: {}, settingsLoading: false,
    roles: [], ledger: {}, backups: [], tasksStatus: null, autostart: null,
    uninstallPreview: null, confirmUninstall: false, confirmRotateToken: false, confirmBackupRestore: null,
    previewModels: null, testConnection: null, showSnowToken: false, previewAudit: null,
    orchestration: [], components: [],
    componentUninstall: { component: 'bridge', keepData: true, preview: null, result: null },
    featureSel: [], featureCatalog: null, featureStatus: {}, featureLoadBusy: {},
    market: { catalog: null, filter: { type: '', language: '', maxSizeMB: '' }, busy: {}, progress: {}, detail: null },
    pmarket: { catalog: null, filter: { type: '', query: '' }, busy: {}, msg: {}, installed: [] },
    migration: { preview: null, busy: false, password: '', msg: null, importFile: '', importPreview: null, importPassword: '', importTarget: '', importResult: null, selfcheckResult: null },
    diag: { preview: null, result: null, busy: false },
    update: { config: null, check: null, selftest: null, busy: false, applyResult: null, msg: {} },
  };
  const EFFECTIVE = { immediate: '已保存，立即生效', restart: '已保存，重启机器人后生效' };

  async function invoke(ch, payload) {
    const r = await window.api.invoke(ch, payload);
    if (r && r.error) throw new Error(r.error);
    return r;
  }
  async function call(ch, payload) {
    try { return await invoke(ch, payload); }
    catch (e) { toast('出错了：' + HUMAN_ERROR(e), 'err'); throw e; }
  }
  async function callQuiet(ch, payload) { return invoke(ch, payload); }
  let toastTimer;
  function toast(msg, kind) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg;
    t.style.background = kind === 'err' ? '#8f2b2e' : kind === 'ok' ? '#176b43' : '#1a2035';
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }
  const LED = (level) => '<span class="state-dot ' + levelClass(level) + '"></span>';
  function levelClass(level) {
    if (level === 'ok' || level === 'true' || level === true) return 'ok';
    if (level === 'warn' || level === 'warning') return 'warn';
    if (level === 'err' || level === 'error' || level === 'false' || level === false) return 'err';
    return 'idle';
  }
  const LEVEL_TEXT = { ok: '正常', warn: '注意', err: '失败', idle: '未测' };
  function stateTag(level, text) {
    return '<span class="state-tag ' + levelClass(level) + '">' + LED(level) + esc(text || LEVEL_TEXT[levelClass(level)] || '未测') + '</span>';
  }
  const HUMAN_ERROR = (e) => {
    const m = String(e && e.message || e || '未知错误');
    if (/401|unauthorized|invalid.*key|key.*invalid/i.test(m)) return 'API Key 不对或过期了，请检查后重试';
    if (/402|balance|余额/i.test(m)) return '账户余额不足，请充值后再试';
    if (/timeout|ETIMEDOUT|超时/i.test(m)) return '网络超时，稍后再试';
    if (/ENOTFOUND|ECONNREFUSED|network|网络/i.test(m)) return '网络连不上，请检查网络或代理';
    return m;
  };
  function pageHead(title, lead, shot) {
    let level = 'idle';
    let text = '未测';
    if (S.page === 'overview' || S.page === 'data') {
      const rows = S.selfcheck || [];
      level = rows.length && rows.every((r) => levelClass(r.level) === 'ok') ? 'ok'
        : rows.some((r) => levelClass(r.level) === 'err') ? 'err'
          : rows.some((r) => levelClass(r.level) === 'warn') ? 'warn' : 'idle';
      text = rows.length ? LEVEL_TEXT[level] + ' · probe:all' : '等待探测';
    } else {
      const loaded = S.settings && Object.keys(S.settings).some((k) => S.settings[k] !== undefined);
      level = loaded ? 'ok' : 'warn';
      text = loaded ? '配置已读取' : '配置待读取';
    }
    return '<h1>' + esc(title) + '</h1><p class="lead">' + esc(lead) + '</p><div class="page-shot">' + esc(shot) + '</div><div class="page-state">' + stateTag(level, text) + '</div>';
  }
  function card(title, body, opts) {
    const o = opts || {};
    return '<div class="card' + (o.wide ? ' card-wide' : '') + '"><h3>' + title + (o.badge ? ' <span class="tag">' + esc(o.badge) + '</span>' : '') + '</h3>' + body + '</div>';
  }
  function detail(summary, body) { return '<details><summary>' + esc(summary) + '</summary><div class="detail-body">' + body + '</div></details>'; }
  function field(label, input, desc, id) {
    return '<div class="field"' + (id ? ' data-shot="' + esc(id) + '"' : '') + '><label>' + esc(label) + '</label>' + input + (desc ? '<div class="desc">' + desc + '</div>' : '') + '</div>';
  }
  function txt(id, value, opts) {
    const o = opts || {};
    return '<input type="' + (o.type || 'text') + '" id="' + esc(id) + '" data-shot="' + esc(o.shot || id) + '" value="' + esc(value == null ? '' : value) + '" placeholder="' + esc(o.placeholder || '') + '" ' + (o.disabled ? 'disabled' : '') + '>';
  }
  function btn(id, label, cls, shot) {
    return '<button class="btn ' + (cls || 'ghost') + '" id="' + esc(id) + '" data-shot="' + esc(shot || id) + '">' + label + '</button>';
  }
  function yesNo(value) {
    if (value === true || value === 'true' || value === 1 || value === '1') return '开';
    if (value === false || value === 'false' || value === 0 || value === '0' || value == null || value === '') return '关';
    return String(value);
  }
  function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function qs(id) { return document.getElementById(id); }
  function val(id) { const el = qs(id); return el ? el.value : ''; }
  function checked(id) { const el = qs(id); return !!(el && el.checked); }
  function parseList(text) {
    return String(text || '').split(/[\n,，\s]+/).map((x) => x.trim()).filter(Boolean);
  }

  // ---------- settings helpers ----------
  async function loadSettingsList() {
    if (S.settingsList) return S.settingsList;
    const r = await call('settings:list');
    S.settingsList = r && r.specs && typeof r.specs === 'object' ? r : { root: r && r.root, specs: {} };
    return S.settingsList;
  }
  async function readSetting(key, force) {
    if (!force && Object.prototype.hasOwnProperty.call(S.settings, key)) return S.settings[key];
    try {
      const value = await call('settings:read', key);
      S.settings[key] = value;
      return value;
    } catch (e) {
      S.settings[key] = undefined;
      return undefined;
    }
  }
  async function ensureSettings(keys, force) {
    await Promise.all(keys.map((k) => readSetting(k, force)));
  }
  async function saveSetting(key, valueOrPatch, opts) {
    const o = opts || {};
    const payload = Object.prototype.hasOwnProperty.call(valueOrPatch || {}, 'value') || Object.prototype.hasOwnProperty.call(valueOrPatch || {}, 'patch')
      ? { key, value: valueOrPatch.value, patch: valueOrPatch.patch }
      : (o.asValue ? { key, value: valueOrPatch } : { key, patch: valueOrPatch });
    try {
      const p = payload.patch;
      const check = await callQuiet('settings:validate', { key, value: payload.value !== undefined ? payload.value : p });
      if (check && check.ok === false) throw new Error(check.message || '值不合法');
      const r = await callQuiet('settings:update', payload.patch !== undefined ? { key, patch: p } : { key, value: payload.value });
      if (!r || !r.ok || !r.verified) throw new Error((r && r.message) || '写入后校验失败');
      S.settings[key] = r.value !== undefined ? r.value : await readSetting(key, true);
      toast(o.message || EFFECTIVE[o.effective || 'immediate'], 'ok');
      return S.settings[key];
    } catch (e) {
      toast('填得不合法：' + HUMAN_ERROR(e) + '，配置未改动', 'err');
      return null;
    }
  }
  function safeGet(obj, path, fallback) {
    let cur = obj;
    for (const part of String(path || '').split('.')) {
      if (!cur || typeof cur !== 'object' || !(part in cur)) return fallback;
      cur = cur[part];
    }
    return cur === undefined ? fallback : cur;
  }
  async function savePath(key, pathName, value, effective, label) {
    const patch = {};
    let cur = patch;
    const parts = pathName.split('.');
    parts.forEach((p, i) => { if (i === parts.length - 1) cur[p] = value; else cur = cur[p] = {}; });
    return saveSetting(key, patch, { effective, message: label ? label + EFFECTIVE[effective || 'immediate'] : undefined });
  }
  async function openBackupRestore(key, file) {
    await loadSettingsList();
    const restoredKey = key || inferKeyFromFile(file);
    if (!window.confirm('确认从备份恢复 ' + restoredKey + '？当前文件会先再备份一次。')) return;
    const r = await call('settings:restore', { file, key: restoredKey }).catch((e) => ({ ok: false, message: e.message }));
    toast(r && r.ok ? '已恢复，建议重启机器人后生效' : '恢复失败：' + (r && r.message || '未知错误'), r && r.ok ? 'ok' : 'err');
    if (r && r.ok) {
      delete S.settings[restoredKey];
      await readSetting(restoredKey, true);
      render();
    }
  }

  // ---------- probe ----------
  async function runProbe() {
    S.checking = true;
    updateTopStatus();
    renderCurrentOnly();
    try {
      const rows = await call('probe:all');
      S.selfcheck = Array.isArray(rows) ? rows : [];
      S.probeAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      if (S.selfcheck.some((r) => r.id === 'model' && r.level === 'ok')) {
        const bridge = S.settings.bridge || {};
        S.apiKey = safeGet(bridge, 'dsh.apiKey', S.apiKey);
        S.model = safeGet(bridge, 'dsh.model', S.model);
      }
      toast('探测完成：' + S.selfcheck.length + ' 项结果已刷新', 'ok');
    } catch (e) {
      S.selfcheck = [];
      toast('探测失败：' + HUMAN_ERROR(e), 'err');
    }
    S.checking = false;
    updateTopStatus();
    render();
  }
  function probeRowsHtml() {
    const rows = S.selfcheck.length ? S.selfcheck : [{ id: 'empty', name: '还没探测', level: 'idle', detail: '点「立即检查」开始，结果来自 probe:all' }];
    return '<ul class="checklist">' + rows.map((r) =>
      '<li data-shot-status="' + esc(r.id) + '" data-level="' + levelClass(r.level) + '">' + LED(r.level) +
      '<div class="name">' + esc(r.name) + '<div class="detail">' + esc(r.detail) + '</div></div><span class="pill-level">' + esc(LEVEL_TEXT[levelClass(r.level)] || '未测') + '</span></li>').join('') + '</ul>' +
      (S.probeAt ? '<div class="foot-note">最近探测：' + esc(S.probeAt) + ' · 共 ' + S.selfcheck.length + ' 项 · 与向导自检、健康检查同口径</div>' : '');
  }

  // ---------- 初始化 ----------
  async function init() {
    S.meta = await call('app:meta').catch(() => ({ sandbox: false, wizardDone: false }));
    S.sandbox = !!S.meta.sandbox;
    if (S.sandbox) $('#sandboxBadge').style.display = 'block';
    const cfg = await call('config:get').catch(() => S.config);
    S.config = Object.assign({}, S.config, cfg || {});
    S.apiKey = S.config.apiKey || '';
    S.model = S.config.model || S.model;
    const def = await call('path:default').catch(() => ({ installDir: 'D:\\QQBot' }));
    S.installDir = S.config.installDir || def.installDir;
    window.api.onLog((line) => {
      S.logs.push(String(line));
      if (S.view === 'console' && S.page === 'data' && qs('instLogData')) renderLogsOnly();
    });
    window.api.onState && window.api.onState((st) => { if (st && typeof st.started === 'boolean') { S.started = st.started; updateTopStatus(); } });
    window.api.onMarketProgress && window.api.onMarketProgress((p) => {
      if (p && p.id) { S.market.progress[p.id] = p; const box = qs('mkMsg-' + p.id); if (box && p.percent) box.innerHTML = '<div class="hint">' + p.percent + '% · ' + Math.round((p.received || 0) / 1024) + ' KB</div>'; }
    });
    await ensureSettings(['bridge', 'contextCompact', 'imageGate', 'voice', 'song', 'roleCard', 'statePoints', 'statePool', 'qzoneLedgers'], false);
    readSetting('bridge', true).then((b) => {
      if (b) {
        S.apiKey = safeGet(b, 'dsh.apiKey', S.apiKey);
        S.model = safeGet(b, 'dsh.model', S.model);
      }
    }).catch(() => {});
    if (S.meta.wizardDone) { S.view = 'console'; S.page = 'overview'; }
    render();
    runProbe().catch(() => {});
  }

  // ---------- 导航 ----------
  function goto(stepOrConsole) {
    if (stepOrConsole === 'console') { S.view = 'console'; }
    else {
      S.view = 'wizard';
      S.step = Math.max(0, Math.min(9, stepOrConsole));
      S.maxStep = Math.max(S.maxStep, S.step);
    }
    render();
    $('#content').scrollTop = 0;
  }
  function setPage(key) {
    const p = CC_PAGES.find((x) => x.key === key);
    if (!p) return false;
    S.view = 'console';
    S.page = p.key;
    render();
    $('#content').scrollTop = 0;
    return true;
  }
  function next() {
    if (S.step >= 9) { goto('console'); return; }
    goto(S.step + 1);
  }
  function renderSteps() {
    const ol = $('#steps');
    if (S.view === 'console') {
      ol.innerHTML = CC_PAGES.map((p) =>
        '<li class="' + (S.page === p.key ? 'active' : '') + '" data-page="' + p.key + '" data-shot="nav-' + p.key + '" data-ready="1"><span class="num">' + p.icon + '</span><span>' + p.title + '</span></li>').join('');
    } else {
      ol.innerHTML = STEPS.map((s) => {
        const cls = s.n === S.step ? 'active' : (s.n < S.maxStep ? 'done' : '');
        const num = s.n < S.maxStep ? '✓' : (s.n + 1);
        return '<li class="' + cls + '" data-shot="nav-wizard-' + s.n + '"><span class="num">' + num + '</span><span>' + s.t + '</span></li>';
      }).join('');
    }
  }
  function updateTopStatus() {
    const pill = $('#topStatus'); if (!pill) return;
    let level = 'idle';
    let text = '第 ' + (S.step + 1) + ' / 10 步';
    if (S.view === 'console') {
      const rows = S.selfcheck || [];
      level = rows.length && rows.every((r) => levelClass(r.level) === 'ok') ? 'ok' : rows.some((r) => levelClass(r.level) === 'err') ? 'err' : rows.some((r) => levelClass(r.level) === 'warn') ? 'warn' : 'idle';
      text = rows.length ? (LEVEL_TEXT[level] + ' · ' + rows.filter((r) => levelClass(r.level) === 'ok').length + '/' + rows.length + ' 项通过') : '待探测';
      if (S.checking) { level = 'idle'; text = '探测中…'; }
    }
    pill.innerHTML = '<span class="led ' + level + '"></span><span>' + esc(text) + '</span>';
  }
  function render() {
    renderSteps();
    $('#pageTitle').textContent = S.view === 'console' ? ('控制中心 · ' + (CC_PAGES.find((p) => p.key === S.page) || CC_PAGES[0]).title) : TITLES[S.step];
    $('#btnConsole').style.display = (S.view === 'wizard' && S.maxStep >= 1) ? 'inline-block' : 'none';
    const c = $('#content');
    if (S.view === 'console') {
      const key = S.page;
      const bodies = { overview: ccOverview, chat: ccChat, model: ccModel, features: ccFeatures, featureLoad: ccFeatureLoad, market: ccMarket, pmarket: ccPMarket, migration: ccMigration, diagnostic: ccDiagnostic, update: ccUpdate, voice: ccVoice, image: ccImage, qzone: ccQzone, data: ccData };
      const body = (bodies[key] || ccOverview)();
      c.innerHTML = '<section class="page wide cc-page" data-shot="cc-' + key + '" data-ready="1" data-page="' + key + '">' + body + '</section>';
      bindConsole(key);
    } else {
      const pages = [pageWelcome, pageEnv, pageDir, pageFeatureSelect, pageComponents, pageQQ, pageApiKey, pageConfig, pageSelfcheck, pageDone];
      pages[S.step](c);
    }
    updateTopStatus();
  }
  function renderCurrentOnly() {
    const pill = $('#topStatus'); if (pill) pill.innerHTML = '<span class="led idle"></span><span>探测中…</span>';
    const box = $('#probeBox'); if (box) box.innerHTML = probeRowsHtml();
  }
  function renderPage(key) { if (key === S.page && S.view === 'console') render(); else setPage(key); }

  // ---------- 九步向导 ----------
  function pageWelcome(c) {
    c.innerHTML = '<div class="page">' +
      '<h1>给你的 QQ 装一个 AI 助手 🤖</h1>' +
      '<p class="lead">不用懂代码，跟着这个向导点几下，就能让一个聪明的小助手在 QQ 里陪你聊天、回答问题。</p>' +
      '<div class="card"><h3>我们要做四件事 <span class="tag">大约 10~20 分钟</span></h3>' +
      '<div class="feature-grid">' +
      '<div class="feature"><div class="ic">📦</div><div class="t">装组件</div><div class="d">把需要的文件放到位</div></div>' +
      '<div class="feature"><div class="ic">📱</div><div class="t">登录 QQ</div><div class="d">用手机扫个码</div></div>' +
      '<div class="feature"><div class="ic">🔑</div><div class="t">填 Key</div><div class="d">让助手能思考</div></div>' +
      '<div class="feature"><div class="ic">💬</div><div class="t">开聊</div><div class="d">私聊或群里 @ 它</div></div>' +
      '</div>' +
      '<div class="grid2">' +
      '<div class="notice ok"><span class="ic">⏱️</span><span><b>预计耗时：</b>10~20 分钟<br><b>占用磁盘：</b>约 1~2 GB</span></div>' +
      '<div class="notice warn"><span class="ic">🛡️</span><span><b>小提醒：</b>机器人登录的是你的 QQ，建议用一个<b>小号</b>来玩。个人号有被风控的可能，别用主力号哦。</span></div>' +
      '</div></div>' +
      '<label class="chk"><input type="checkbox" id="ack" ' + (S.ack ? 'checked' : '') + '><span>我已经了解：会用小号、知道个人号有风控风险，出问题我会看日志排查。</span></label>' +
      '<div class="actions"><button class="btn primary" id="nextBtn" ' + (S.ack ? '' : 'disabled') + '>开始检测环境 →</button>' +
      '<span class="hint">' + (S.ack ? '准备好了，出发！' : '先勾选上面的「我了解」才能继续') + '</span></div></div>';
    qs('ack').addEventListener('change', (e) => { S.ack = e.target.checked; qs('nextBtn').disabled = !S.ack; $('.hint').textContent = S.ack ? '准备好了，出发！' : '先勾选上面的「我了解」才能继续'; });
    qs('nextBtn').addEventListener('click', next);
  }
  function pageEnv(c) {
    const rows = S.env ? S.env.map((r) =>
      '<li data-shot-status="env-' + esc(r.id) + '">' + LED(r.level) + '<div class="name">' + esc(r.name) + '<div class="detail">' + esc(r.detail) + '</div></div>' +
      '<span class="pill-level">' + esc(LEVEL_TEXT[levelClass(r.level)] || '注意') + '</span></li>').join('') :
      '<li>' + LED('idle') + '<div class="name">还没检测<div class="detail">点下面的按钮开始逐项检查电脑环境</div></div></li>';
    c.innerHTML = '<div class="page"><h1>先看看电脑准备好了没</h1>' +
      '<p class="lead">我们会自动检查几件事。有问题会告诉你原因，大多能自动搞定。</p>' +
      '<div class="card"><h3>检查清单 <span class="tag">真实检测</span></h3><ul class="checklist">' + rows + '</ul>' +
      '<div class="actions"><button class="btn primary" id="checkBtn" ' + (S.envLoading ? 'disabled' : '') + '>' + (S.envLoading ? '<span class="spin"></span> 检测中…' : (S.env ? '🔄 重新检测' : '开始检测')) + '</button>' +
      (S.env && S.env.some((r) => levelClass(r.level) === 'err') ? '<span class="hint" style="color:var(--err)">有项目没通过，请按提示处理后重试</span>' : '') +
      '</div></div>' +
      (S.env ? '<div class="notice ok"><span class="ic">✅</span><span>检测完成。端口如果有冲突，我们已经自动换成了空闲端口，你不用管。</span></div>' : '') +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(0)">← 上一步</button><button class="btn primary" id="nextBtn" ' + (S.env ? '' : 'disabled') + '>下一步：选安装位置 →</button></div></div>';    qs('checkBtn').addEventListener('click', async () => {
      S.envLoading = true; render();
      const r = await call('env:check').catch(() => null);
      S.env = r; S.envLoading = false;
      const cfg = await call('config:get').catch(() => null);
      if (cfg && cfg.advanced) S.config.advanced = cfg.advanced;
      render();
    });
    const nb = qs('nextBtn'); if (nb) nb.addEventListener('click', next);
  }
  const OPTIONAL = [
    { id: 'voice', n: '语音模块', d: '让助手能说话（可后装）' },
    { id: 'singing', n: '唱歌模块', d: '让它给你唱首歌（可后装）' },
    { id: 'imagegen', n: '生图模块', d: '根据描述画张图（可后装）' },
  ];
  function pageDir(c) {
    const pc = S.pathCheck || { level: 'ok', reasons: [] };
    c.innerHTML = '<div class="page"><h1>装在哪里好？</h1>' +
      '<p class="lead">选个文件夹放程序文件。不用改的话，用默认的就行。</p>' +
      '<div class="card"><h3>安装位置</h3>' +
      '<div class="inline"><input type="text" id="dirInput" value="' + esc(S.installDir) + '"><button class="btn ghost sm" id="browseBtn">浏览…</button></div>' +
      '<div id="pathFeedback" style="margin-top:10px">' + pathFeedbackHtml(pc) + '</div>' +
      '<div class="notice ok" style="margin-top:14px"><span class="ic">📂</span><span><b>程序和数据是分开的：</b>程序装在你选的文件夹，你的设置和 Key 单独放在用户目录。以后升级程序不会弄丢你的配置。</span></div>' +
      '</div>' +
      '<div class="card"><h3>要装哪些功能 <span class="tag">下一步选</span></h3>' +
      '<div class="foot-note">核心组件（Node / DSH / 桥 / SnowLuma / QQ 接入）默认安装；可选功能在下一步用卡片勾选，不勾就不下载、不占空间。</div>' +
      '</div>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(1)">← 上一步</button><button class="btn primary" id="nextBtn" ' + (pc.level === 'error' ? 'disabled' : '') + '>下一步：功能选择 →</button></div></div>';
    const inp = qs('dirInput');
    const validate = async () => {
      S.installDir = inp.value.trim();
      const r = await call('path:validate', S.installDir).catch(() => ({ level: 'err', reasons: ['校验失败'] }));
      S.pathCheck = r;
      qs('pathFeedback').innerHTML = pathFeedbackHtml(r);
      qs('nextBtn').disabled = r.level === 'error';
    };
    inp.addEventListener('input', debounce(validate, 400));
    qs('browseBtn').addEventListener('click', async () => {
      const r = await call('dialog:open', { title: '选择安装文件夹', defaultPath: S.installDir, properties: ['openDirectory', 'createDirectory'] }).catch(() => null);
      if (r && !r.canceled && r.filePaths[0]) { inp.value = r.filePaths[0]; validate(); }
    });
    c.querySelectorAll('[data-opt]').forEach((el) => el.addEventListener('change', () => {
      S.selected = Array.from(c.querySelectorAll('[data-opt]:checked')).map((x) => x.dataset.opt);
    }));
    qs('nextBtn').addEventListener('click', async () => {
      await call('config:set', { installDir: S.installDir });
      next();
    });
    validate();
  }
  // v0.3.1 feature selection page (wizard step 3, before components)
  function pageFeatureSelect(c) {
    const cat = S.featureCatalog;
    const head = '<div class="page"><h1>想给机器人配哪些能力？</h1>' +
      '<p class="lead">核心组件默认必装；下面这些可选功能只有勾了才会下载安装，不勾就一点空间都不占。以后随时能在控制台「功能加载」页补装。</p>';
    if (!cat) {
      c.innerHTML = head + '<div class="card"><div class="foot-note">加载功能目录…</div></div>' +
        '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(2)">← 上一步</button></div></div>';
      call('features:catalog').then((cat2) => { S.featureCatalog = cat2; render(); }).catch(() => {});
      return;
    }
    const cards = cat.features.map((f) => {
      const deps = (f.deps || []).map((d) => (cat.features.find((x) => x.id === d) || {}).name || d).join('、');
      const autoIncluded = f.deps && f.deps.length && f.deps.every((d) => S.featureSel.includes(d)) && !S.featureSel.includes(f.id);
      const size = f.diskMB ? ('约 ' + f.diskMB + ' MB') : '几乎不占空间';
      return '<label class="chk feature-card" data-shot="fsel-' + esc(f.id) + '" style="display:block;padding:10px 0;border-bottom:1px dashed var(--line, #e5e8f0)">' +
        '<input type="checkbox" data-opt="' + esc(f.id) + '" ' + (S.featureSel.includes(f.id) ? 'checked' : '') + '>' +
        '<span><b>' + esc(f.name) + '</b> <span class="tag">' + esc(size) + '</span>' +
        (deps ? ' <span class="tag">依赖：' + esc(deps) + '</span>' : '') +
        (autoIncluded ? ' <span class="tag ok">将被自动带上</span>' : '') +
        '<div class="desc" style="font-weight:400">' + esc(f.purpose) + (f.manualNote ? '。' + esc(f.manualNote) : '') + '</div></span></label>';
    }).join('');
    const resolved = cat.features.filter((f) => S.featureSel.includes(f.id)).map((f) => f.name);
    c.innerHTML = head +
      '<div class="card"><h3>可选功能 <span class="tag">' + cat.features.length + ' 项</span></h3>' + cards +
      '<div class="notice ok" data-shot="fsel-resolved"><span class="ic">📦</span><span><b>本次将安装：</b>核心组件（默认必装）' + (resolved.length ? ' + ' + esc(resolved.join('、')) : '（未选任何可选功能）') + '。没勾的功能不会下载、不占空间。</span></div>' +
      '</div>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(2)">← 上一步</button><button class="btn primary" id="nextBtn">下一步：开始安装 →</button></div></div>';
    c.querySelectorAll('[data-opt]').forEach((el) => el.addEventListener('change', async (e) => {
      const id = e.target.dataset.opt;
      let sel = S.featureSel.slice();
      if (e.target.checked) {
        sel.push(id);
        // dependency closure: auto-add deps
        const resolvedIds = await call('features:resolve', sel).catch(() => sel);
        S.featureSel = resolvedIds;
      } else {
        // cascade removal: removing a dependency removes dependents (confirm)
        const cascade = await call('features:cascade', { kept: sel, removedId: id }).catch(() => ({ removed: [id] }));
        const removed = (cascade.removed || []).filter((x) => x !== id);
        if (removed.length && !window.confirm('取消「' + id + '」会连带取消依赖它的：' + removed.join('、') + '。确定？')) {
          e.target.checked = true; return;
        }
        S.featureSel = cascade.kept || sel.filter((x) => x !== id);
      }
      // persist manifest immediately
      await call('features:manifest-write', { selected: S.featureSel }).catch(() => {});
      render();
    }));
    qs('nextBtn').addEventListener('click', async () => {
      await call('features:manifest-write', { selected: S.featureSel }).catch(() => {});
      next();
    });
  }
  function pathFeedbackHtml(pc) {
    if (pc.level === 'ok') return '<div class="notice ok"><span class="ic">✓</span><span>这个位置挺好，可以用。</span></div>';
    if (pc.level === 'warn') return '<div class="notice warn"><span class="ic">⚠️</span><span>' + (pc.reasons || []).map(esc).join('<br>') + '</span></div>';
    return '<div class="notice err"><span class="ic">✕</span><span>' + (pc.reasons || ['路径不可用']).map(esc).join('<br>') + '</span></div>';
  }
  function debounce(fn, ms) { let t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  function pageComponents(c) {
    const rows = S.components.length ? S.components.map((x) =>
      '<div class="comp"><div class="info"><div class="n">' + esc(x.name) + (x.required ? ' <span class="req">必需</span>' : '') + '</div><div class="v">版本 ' + esc(x.version) + ' · ' +
      (x.status === 'done' ? '✅ 已装好' : x.status === 'error' ? '❌ 失败' : x.status === 'working' ? '⏳ 安装中…' : '待安装') + '</div></div>' +
      '<div class="progress"><i style="width:' + (x.progress || 0) + '%"></i></div></div>').join('') : '<div class="foot-note">加载组件清单…</div>';
    c.innerHTML = '<div class="page"><h1>正在安装需要的东西</h1>' +
      '<p class="lead">Node.js 从官方源<b>真实下载</b>并校验 SHA-256；DSH 用 <b>DeepSeek 官方源</b>（download.deepseek.com 的 feed）实时解析版本、按官方公布的 SHA-512 校验并核对 Authenticode 签名后才静默安装；消息桥用随程序带的离线包解压；SnowLuma 和 QQ 需要你手动安装（界面会给引导）。只安装你在上一步勾选的功能。</p>' +
      '<div class="card"><h3>组件清单 <span class="tag">官方源 + 哈希/签名校验</span></h3>' + rows +
      '<div class="actions"><button class="btn ghost sm" id="retryBtn" ' + (S.installed ? 'disabled' : '') + '>🔄 只重试失败的组件</button></div>' +
      '<details style="margin-top:12px"><summary>看安装日志（出问题点开）</summary><div class="logbox" id="instLog">' + esc(S.logs.slice(-40).join('\n')) + '</div></details>' +
      '</div>' +
      (S.installed ? '<div class="notice ok"><span class="ic">🎉</span><span><b>组件安装完成。</b>DSH 已按 DeepSeek 官方 feed 的 SHA-512 校验并核对签名；Node 已校验 SHA-256；SnowLuma / QQ 按引导手动安装。</span></div>' : '') +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(3)">← 上一步</button><button class="btn primary" id="nextBtn" ' + (S.installed ? '' : 'disabled') + '>下一步：登录 QQ →</button></div></div>';
    if (!S.components.length) {
      call('install:components', []).then((list) => { S.components = list.map((x) => ({ id: x.id, name: x.name, version: x.version, required: x.required, status: x.status, progress: x.status === 'done' ? 100 : 0 })); S.installed = list.length > 0 && S.components.every((x) => x.status === 'done'); render(); });
    }
    qs('retryBtn').addEventListener('click', async () => {
      S.installed = false; S.components = []; render();
      const list = await call('install:components', S.selected).catch(() => []);
      S.components = list.map((x) => ({ id: x.id, name: x.name, version: x.version, required: x.required, status: x.status, progress: x.status === 'done' ? 100 : 0 }));
      S.installed = list.length > 0 && list.every((x) => x.status === 'done');
      render();
    });
    qs('nextBtn').addEventListener('click', next);
  }
  function pageQQ(c) {
    const phaseMap = { idle: ['还没开始', 'idle'], waiting: ['等扫码', 'warn'], scanned: ['已扫，等你手机确认', 'warn'], manual: ['凭证已生成，登录态需人工确认', 'warn'], logged: ['已登录', 'ok'] };
    const [phaseText, phaseLevel] = phaseMap[S.qqPhase] || phaseMap.idle;
    c.innerHTML = '<div class="page"><h1>让机器人登录你的 QQ</h1>' +
      '<p class="lead">这一步需要你亲自扫一下码。我们会自动把登录凭证配好，你全程看不到也不用管那些复杂的东西。</p>' +
      '<div class="card"><div class="qr-hero"><div class="big">📱</div><h2>' + phaseText + '</h2>' +
      '<div style="color:var(--muted);font-size:13px">' + LED(phaseLevel) + ' 当前状态：' + phaseText + '</div></div>' +
      '<div class="notice warn"><span class="ic">👉</span><span>点「打开 QQ」后，在 QQ 左下角找到 <b>「消息」→ 头像 → 设置 → 账号安全 / 扫码登录入口」</b>，用手机 QQ 扫屏幕上的二维码。不同版本位置略有不同，找不到就更新 QQ 到最新版。</span></div>' +
      '<div class="actions"><button class="btn primary" id="openQQ">打开 QQ</button>' +
      '<button class="btn ghost" id="phaseBtn">我扫好了，检查状态</button>' +
      '<button class="btn ghost" id="refreshBtn">🔄 刷新</button></div>' +
      '<div id="qqMsg" style="margin-top:14px">' + (S.qq ? '<div class="notice ' + (S.qq.installed ? 'ok' : 'err') + '"><span class="ic">' + (S.qq.installed ? '✓' : '✕') + '</span><span>' + (S.qq.installed ? ('检测到 QQ：' + esc(S.qq.path) + (S.qq.version ? '（版本 ' + esc(S.qq.version) + '）' : '')) : '没检测到 QQ。请先安装 PC 版 QQ 再回来。') + '</span></div>' : '') + '</div>' +
      '</div>' +
      '<div class="card"><h3>掉线了 / 被风控怎么办</h3>' +
      '<div class="notice warn"><span class="ic">🛡️</span><span>如果提示「账号异常」「登录受限」，先别急：换个网络、用手机 QQ 正常登录一次，过几小时再试。频繁自动操作容易触发风控，建议用小号。</span></div>' +
      '<div class="foot-note">登录凭证（OneBot token）已自动生成并保存在本机配置文件里，界面上不会显示，你也无需填写。</div></div>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(4)">← 上一步</button><button class="btn primary" id="nextBtn">下一步：填 API Key →</button></div></div>';
    qs('openQQ').addEventListener('click', async () => {
      const r = await call('qq:launch').catch(() => ({ ok: false, message: '拉起失败' }));
      S.qq = await call('qq:detect').catch(() => S.qq);
      toast(r.message || '已尝试打开 QQ', r.ok ? 'ok' : 'err');
      render();
    });
    qs('phaseBtn').addEventListener('click', async () => {
      const r = await call('qq:token').catch(() => null);
      if (r && r.token) {
        S.tokenReady = true;
        S.qqPhase = 'manual';
        toast('本机凭证已生成；扫码登录态无法自动验证，请在 QQ 内人工确认', 'warn');
        render();
      }
    });
    qs('refreshBtn').addEventListener('click', async () => {
      S.qq = await call('qq:detect').catch(() => S.qq);
      toast('状态已刷新'); render();
    });
    qs('nextBtn').addEventListener('click', next);
    if (!S.qq) call('qq:detect').then((r) => { S.qq = r; render(); }).catch(() => {});
  }
  function pageApiKey(c) {
    c.innerHTML = '<div class="page"><h1>填一个「大脑」的钥匙</h1>' +
      '<p class="lead">机器人要靠 AI 才能听懂你说的话。这里填一个 DeepSeek 的 API Key——放心，它只存在你这台电脑上，不会发给别人。</p>' +
      '<div class="card"><h3>DeepSeek API Key</h3>' +
      '<div class="field"><label>API Key</label>' +
      '<div class="inline"><input type="' + (S.showKey ? 'text' : 'password') + '" id="keyInput" value="' + esc(S.apiKey) + '" placeholder="sk- 开头，去开放平台复制">' +
      '<button class="btn ghost sm" id="eyeBtn">' + (S.showKey ? '🙈 隐藏' : '👁 显示') + '</button></div>' +
      '<div class="desc">没有 Key？<a href="https://platform.deepseek.com/api_keys" target="_blank">去 DeepSeek 开放平台创建一个 ↗</a>（注册后点「API keys」→「创建」）</div></div>' +
      '<div class="field"><label>用哪个模型</label>' +
      '<div class="inline"><select id="modelSel">' + modelOptions() + '</select><button class="btn ghost sm" id="modelsBtn">获取模型列表</button></div>' +
      '<div class="desc">默认就行。想看看账号能用哪些模型，点「获取模型列表」。</div>' +
      '<div id="modelMsg" style="margin-top:8px">' + modelStatusHtml() + '</div></div>' +
      '<div class="actions"><button class="btn primary" id="testBtn">🔌 测试连接</button><span class="hint" id="testHint">' + (S.testStatus ? esc(S.testStatus.message) : '填好 Key 后点一下，确认能用') + '</span></div>' +
      (S.testStatus ? '<div class="notice ' + (S.testStatus.ok ? 'ok' : levelClass(S.testStatus.level) === 'warn' ? 'warn' : 'err') + '"><span class="ic">' + (S.testStatus.ok ? '✓' : '✕') + '</span><span>' + esc(HUMAN_ERROR(S.testStatus.message)) + '</span></div>' : '') +
      '</div>' +
      '<div class="notice ok"><span class="ic">🔒</span><span><b>只存本机：</b>Key 保存在你的用户目录，导出的诊断包会自动打码，不会泄露。</span></div>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(5)">← 上一步</button><button class="btn primary" id="nextBtn">下一步：基础配置 →</button></div></div>';
    qs('keyInput').addEventListener('input', (e) => { S.apiKey = e.target.value.trim(); });
    qs('eyeBtn').addEventListener('click', () => { S.showKey = !S.showKey; render(); });
    qs('modelSel').addEventListener('change', (e) => { S.model = e.target.value; });
    qs('modelsBtn').addEventListener('click', async () => {
      if (!S.apiKey) { toast('先填 API Key 再获取模型', 'err'); return; }
      qs('modelsBtn').innerHTML = '<span class="spin"></span> 获取中…';
      const r = await call('api:models', S.apiKey).catch(() => ({ ok: false, message: '请求失败' }));
      S.modelStatus = r;
      if (r.ok && r.models) { S.models = r.models; if (!r.models.includes(S.model)) S.model = r.models[0] || 'deepseek-chat'; }
      render();
    });
    qs('testBtn').addEventListener('click', async () => {
      if (!S.apiKey) { toast('先填 API Key', 'err'); return; }
      qs('testHint').innerHTML = '<span class="spin"></span> 正在连接…';
      const r = await call('api:test', { apiKey: S.apiKey, model: S.model }).catch(() => ({ ok: false, level: 'err', message: '连接失败' }));
      S.testStatus = r; render();
    });
    qs('nextBtn').addEventListener('click', async () => {
      await call('config:set', { apiKey: S.apiKey, model: S.model });
      await savePath('bridge', 'dsh.apiKey', S.apiKey, 'restart', 'API Key ');
      await savePath('bridge', 'dsh.model', S.model, 'restart', '模型 ');
      next();
    });
  }
  function modelOptions() {
    const base = ['deepseek-chat', 'deepseek-reasoner'];
    const all = Array.from(new Set(base.concat(S.models || [], S.model ? [S.model] : [])));
    return all.map((m) => '<option value="' + esc(m) + '" ' + (m === S.model ? 'selected' : '') + '>' + esc(m) + '</option>').join('');
  }
  function modelStatusHtml() {
    if (!S.modelStatus) return '';
    if (S.modelStatus.ok) return '<div class="notice ok"><span class="ic">✓</span><span>找到 ' + S.modelStatus.models.length + ' 个可用模型，已帮你选好。</span></div>';
    return '<div class="notice ' + (levelClass(S.modelStatus.level) === 'warn' ? 'warn' : 'err') + '"><span class="ic">✕</span><span>' + esc(HUMAN_ERROR(S.modelStatus.message)) + '</span></div>';
  }
  const PERSONAS = [
    { id: 'friendly', n: '温柔小伙伴', d: '亲切、有耐心，像朋友一样聊天' },
    { id: 'nerd', n: '博学小教授', d: '严谨、爱讲道理，适合同学提问' },
    { id: 'quip', n: '毒舌段子手', d: '幽默、爱吐槽，聊天更有梗' },
  ];
  function pageConfig(c) {
    c.innerHTML = '<div class="page"><h1>给它起个名字、定个性格</h1>' +
      '<p class="lead">都有默认值，改不改随你。以后也能在控制台里改。</p>' +
      '<div class="card"><h3>基本信息</h3>' +
      '<div class="grid2"><div class="field"><label>机器人昵称</label><input type="text" id="nickname" value="' + esc(S.config.nickname) + '"><div class="desc">群里 @ 它时用的名字</div></div>' +
      '<div class="field"><label>主人 QQ 号（选填，推荐填）</label><input type="text" id="ownerQq" value="' + esc(S.config.ownerQq) + '" placeholder="你的 QQ 号"><div class="desc">填了以后它只听你的，更安全</div></div></div>' +
      '<div class="field"><label>性格预设</label><div class="pill-row" id="personas">' +
      PERSONAS.map((p) => '<div class="pill ' + (S.config.persona === p.id ? 'sel' : '') + '" data-persona="' + p.id + '">' + p.n + '</div>').join('') +
      '</div><div class="desc" id="personaDesc">' + esc((PERSONAS.find((p) => p.id === S.config.persona) || PERSONAS[0]).d) + '</div></div>' +
      '<div class="grid2"><div class="field"><label>群里什么时候回复</label><select id="replyMode">' +
      '<option value="at_only" ' + (S.config.replyMode === 'at_only' ? 'selected' : '') + '>只在 @ 它时回复（推荐）</option>' +
      '<option value="all" ' + (S.config.replyMode === 'all' ? 'selected' : '') + '>群里每条都回复</option></select></div>' +
      '<div class="field"><label>语音功能</label><select id="voiceEnabled">' +
      '<option value="false" ' + (!S.config.voiceEnabled ? 'selected' : '') + '>关闭（推荐先关）</option>' +
      '<option value="true" ' + (S.config.voiceEnabled ? 'selected' : '') + '>开启（可后装语音模块）</option></select></div></div>' +
      '</div>' +
      '<details><summary>⚙️ 高级设置（一般不用动）</summary><div class="card" style="margin-top:10px;box-shadow:none">' +
      '<div class="grid2"><div class="field"><label>OneBot 端口</label><input type="text" id="p1" value="' + esc(S.config.advanced.onebotPort) + '"></div>' +
      '<div class="field"><label>消息桥端口</label><input type="text" id="p2" value="' + esc(S.config.advanced.bridgePort) + '"></div></div>' +
      '<div class="foot-note">端口冲突时安装器会自动换空闲端口，这里显示的是当前值。</div></div></details>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(6)">← 上一步</button><button class="btn primary" id="nextBtn">下一步：启动看看 →</button></div></div>';
    const bind = (id, key) => { const el = qs(id); if (el) el.addEventListener('input', () => { S.config[key] = el.value; }); };
    bind('nickname', 'nickname'); bind('ownerQq', 'ownerQq');
    qs('replyMode').addEventListener('change', (e) => { S.config.replyMode = e.target.value; });
    qs('voiceEnabled').addEventListener('change', (e) => { S.config.voiceEnabled = e.target.value === 'true'; });
    c.querySelectorAll('[data-persona]').forEach((el) => el.addEventListener('click', () => {
      S.config.persona = el.dataset.persona;
      c.querySelectorAll('[data-persona]').forEach((x) => x.classList.toggle('sel', x === el));
      qs('personaDesc').textContent = (PERSONAS.find((p) => p.id === S.config.persona) || PERSONAS[0]).d;
    }));
    const p1 = qs('p1'), p2 = qs('p2');
    if (p1) p1.addEventListener('input', () => { S.config.advanced.onebotPort = +p1.value || 13001; });
    if (p2) p2.addEventListener('input', () => { S.config.advanced.bridgePort = +p2.value || 13002; });
    qs('nextBtn').addEventListener('click', async () => {
      await call('config:set', { nickname: S.config.nickname, persona: S.config.persona, ownerQq: S.config.ownerQq,
        replyMode: S.config.replyMode, voiceEnabled: S.config.voiceEnabled, advanced: S.config.advanced });
      await savePath('bridge', 'ownerQQ', S.config.ownerQq, 'restart', '主人 QQ ');
      next();
    });
  }
  function pageSelfcheck(c) {
    c.innerHTML = '<div class="page"><h1>启动，然后自己检查一遍</h1>' +
      '<p class="lead">点一下就启动了。我们会逐项检查是不是真的能用——不会为了好看假装全绿。</p>' +
      '<button class="big-start" id="startBtn" ' + (S.started ? 'disabled' : '') + '>' + (S.started ? '✅ 已启动' : '🚀 一键启动机器人') + '</button>' +
      '<div class="card" style="margin-top:18px"><h3>自检清单 <span class="tag">probe:all 真实探测</span></h3>' +
      '<div id="probeBox">' + probeRowsHtml() + '</div>' +
      '<div class="actions"><button class="btn ghost sm" id="checkAgainBtn">' + (S.checking ? '<span class="spin"></span> 检查中…' : '🔄 重新自检') + '</button><button class="btn ghost sm" id="viewLogBtn">看日志</button></div>' +
      (S.sandbox ? '<div class="notice warn" style="margin-top:12px"><span class="ic">🧪</span><span>沙盒模式：探测的是隔离端口，没有真实 bot 服务时「自测消息」会如实标为未就绪，这是预期的，不算失败。</span></div>' : '') +
      '</div>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(7)">← 上一步</button><button class="btn primary" id="nextBtn" ' + (S.started ? '' : 'disabled') + '>下一步：完成 →</button></div></div>';
    qs('startBtn').addEventListener('click', async () => {
      await call('start:run'); S.started = true; toast('已发出启动指令，开始自检', 'ok'); render(); await runProbe();
    });
    qs('checkAgainBtn').addEventListener('click', runProbe);
    qs('viewLogBtn').addEventListener('click', () => { S.view = 'console'; setPage('data'); });
    qs('nextBtn').addEventListener('click', async () => {
      await call('config:set', { wizardDone: true }); next();
    });
  }
  function pageDone(c) {
    const rows = S.selfcheck || [];
    const probed = rows.length > 0;
    const coreIds = ['qq', 'onebot', 'bridge', 'dsh', 'model'];
    const core = rows.filter((r) => coreIds.includes(r.id));
    const allCoreOk = core.length > 0 && core.every((r) => levelClass(r.level) === 'ok');
    const anyErr = rows.some((r) => levelClass(r.level) === 'err');
    const hero = !probed
      ? { ic: '⏳', title: '安装结束，还没做最后检查', lead: '先回到上一步点「重新自检」，我们只按真实探测结果告诉你状态。' }
      : allCoreOk
        ? { ic: '🎉', title: '核心检查通过', lead: '关键项目都通过了探测。QQ 登录仍需你在客户端确认；下面告诉你怎么跟它说话。' }
        : anyErr
          ? { ic: '⚠️', title: '装好了，但还有项目没通过', lead: '下面这些项没有全部通过探测，别急着当它已经上线；按未通过项逐条处理。' }
          : { ic: '🟡', title: '装好了，还差临门一脚', lead: '探测结果里还有「注意 / 未测」项，说明还不能确认全部就绪。请按下面的清单处理。' };
    const failed = rows.filter((r) => levelClass(r.level) !== 'ok');
    c.innerHTML = '<div class="page"><div class="result-hero"><div class="ic">' + hero.ic + '</div><h1>' + esc(hero.title) + '</h1>' +
      '<p class="lead">' + esc(hero.lead) + '</p></div>' +
      (probed && failed.length ? '<div class="notice warn"><span class="ic">📋</span><span>未通过 / 未测清单：' + failed.map((r) => esc(r.name) + '（' + esc(r.detail) + '）').join('；') + '</span></div>' : '') +
      '<div class="card"><h3>怎么跟它聊天</h3>' +
      '<div style="font-weight:600;margin:8px 0 4px">💬 私聊</div>' +
      '<div class="example">找到它（你登录的那个 QQ 号），直接发消息：<br>「你好呀」→ 它就会回你</div>' +
      '<div style="font-weight:600;margin:14px 0 4px">👥 群里</div>' +
      '<div class="example">在群里这样发：<br>@' + esc(S.config.nickname) + ' 今天天气怎么样？<br>默认只有 @ 它才回复，避免刷屏。</div>' +
      '<div class="notice warn"><span class="ic">⚠️</span><span>刚上线先小范围试试，别一下子拉很多群。发现异常去控制台看日志。</span></div></div>' +
      '<div class="card"><h3>开机自动启动？</h3>' +
      '<label class="chk" style="padding:6px 0"><input type="checkbox" id="autoboot" ' + (S.config.autoStartBoot ? 'checked' : '') + '><span>开机自动启动安装器（默认关，需要时再开）</span></label>' +
      '<label class="chk" style="padding:6px 0"><input type="checkbox" id="autorestart" ' + (S.config.autoRestart ? 'checked' : '') + '><span>机器人崩了自动拉起（默认关）</span></label>' +
      '<div class="foot-note">两个开关都写进本地配置。开机自启会调用系统的登录项设置。</div></div>' +
      '<div class="actions"><button class="btn ghost" onclick="window.__APP.goto(8)">← 上一步</button><button class="btn primary" id="consoleBtn">打开控制台 →</button></div></div>';
    qs('autoboot').addEventListener('change', async (e) => {
      S.config.autoStartBoot = e.target.checked;
      await call('config:set', { autoStartBoot: e.target.checked });
      const r = await call('autostart:set', e.target.checked).catch(() => ({ ok: false }));
      toast(r.ok ? '开机自启已写入' : '配置已存，开机自启需系统支持', r.ok ? 'ok' : 'warn');
    });
    qs('autorestart').addEventListener('change', async (e) => {
      S.config.autoRestart = e.target.checked;
      await call('config:set', { autoRestart: e.target.checked });
    });
    qs('consoleBtn').addEventListener('click', () => goto('console'));
  }

  // ---------- 控制中心 8 页 ----------
  function ccOverview() {
    const probe = probeRowsHtml();
    const orch = Array.isArray(S.orchestration) ? S.orchestration : [];
    const orchHtml = orch.length ? orch.map((r) => '<span class="tag ' + (r.running ? 'ok' : 'idle') + '">' + esc(r.id) + ' ' + (r.running ? '运行中' : '未运行') + '</span>').join(' ') : '（未读取）';
    const auto = S.autostart && S.autostart.openAtLogin;
    const crash = !!safeGet(S.settings.bridge, 'autoRestart', false) || !!S.config.autoRestart;
    const cfgTask = (S.tasksStatus && S.tasksStatus.configured) || {};
    const taskOn = !!(cfgTask.autostart || cfgTask.watchdog || cfgTask.revive);
    return pageHead('总览：先看机器人现在到底好不好', '这里的状态全部来自真实探测，不用启动标记冒充绿灯；启动 / 停止只发指令，沙盒不会碰真实进程。', '总览') +
      '<div class="cc-toolbar"><button class="btn primary" id="healthBtn">' + (S.checking ? '<span class="spin"></span> 检查中…' : '🩺 立即健康检查') + '</button>' +
      btn('startRun', '启动', 'ghost'), btn('startStop', '停止', 'ghost'), btn('startRestart', '重启', 'ghost') +
      (S.sandbox ? '<span class="tag sandbox-tag">🧪 沙盒提示：不碰真实进程</span>' : '') + '</div>' +
       card('健康探测 <span class="tag">probe:all</span>', '<div id="probeBox">' + probe + '</div><div class="foot-note">沙盒进程状态（真实 pid，非假绿）：' + orchHtml + '</div>', { badge: '7 项同口径' }) +
      '<div class="cc-grid">' +
      '<div class="stat" data-shot="cc-status-start"><div class="h">启动指令<span class="state-tag idle">' + (S.started ? '已发出启动' : '未启动') + '</span></div><div class="sub">仅表示安装器发出过指令，不代表服务真的就绪。真实就绪看上方探测卡。</div></div>' +
      '<div class="stat" data-shot="cc-status-autostart"><div class="h">开机自启<span class="state-tag ' + (auto ? 'ok' : 'idle') + '">' + (auto ? '已开启' : '已关闭') + '</span></div><div class="sub">真开关，来自 autostart:get / set。</div><label class="chk"><input type="checkbox" id="autostartSwitch" ' + (auto ? 'checked' : '') + '><span>开机时自动打开安装器</span></label></div>' +
      '<div class="stat" data-shot="cc-status-crash"><div class="h">崩溃自启<span class="state-tag ' + (crash ? 'ok' : 'idle') + '">' + (crash ? '已开启' : '已关闭') + '</span></div><div class="sub">写入 state.config.autoRestart，属于本机安装器状态，不控制系统计划任务。</div><label class="chk"><input type="checkbox" id="crashSwitch" ' + (crash ? 'checked' : '') + '><span>崩溃后自动拉起（需外部守护脚本配合）</span></label></div>' +
      '<div class="stat" data-shot="cc-status-tasks"><div class="h">计划任务<span class="state-tag ' + (taskOn ? 'ok' : 'idle') + '">' + (taskOn ? '已开启' : '默认关') + '</span></div><div class="sub">' + esc(S.tasksStatus && S.tasksStatus.message || '真实注册/注销；默认全关') + '</div>' +
      '<label class="chk"><input type="checkbox" id="watchdogSwitch" ' + (cfgTask.watchdog ? 'checked' : '') + '><span>崩溃看门狗（每 5 分钟）</span></label>' +
      '<label class="chk"><input type="checkbox" id="reviveSwitch" ' + (cfgTask.revive ? 'checked' : '') + '><span>拉活检查（每 10 分钟）</span></label>' +
      '<div class="actions">' + btn('tasksRefresh', '刷新状态', 'ghost sm') + btn('tasksSandboxTest', '沙盒注册自检', 'ghost sm') + '</div></div>' +
      '</div>' +
      card('快速按钮', '<div class="actions">' + btn('qHealth', '🩺 健康检查', 'ghost') + btn('qExport', '📤 导出诊断', 'ghost') + btn('qBackup', '💾 备份配置', 'ghost') + btn('qLog', '📋 查看日志', 'ghost') + '</div><div id="diagMsg"></div>');
  }
  function ccChat() {
    const b = S.settings.bridge || {};
    const role = typeof S.settings.roleCard === 'string' ? S.settings.roleCard : '';
    const compact = S.settings.contextCompact || {};
    return pageHead('聊天与角色：让它像你想要的那样说话', '管角色卡、谁能私聊、群里什么时候回、回复速度和上下文记多久；能保存的都写回配置文件并回读确认。', '聊天') +
      card('角色卡 <span class="tag">roles/main.md</span>', field('角色提示词', '<textarea id="roleCardText" data-shot="roleCardText" rows="9">' + esc(role) + '</textarea>', '角色卡直接写入 <code class="code">roleCard</code>，保存后会回读核验。', 'roleCardEditor') +
        '<div class="actions">' + btn('roleSave', '保存角色卡', 'primary') + btn('roleRestore', '恢复上次保存', 'ghost') + btn('roleBrowse', '查看已有角色卡', 'ghost') + '</div><div id="roleFiles" class="desc"></div>', { badge: '重启生效' }) +
      '<div class="cc-grid">' +
      '<div class="card" data-shot="chat-owner">' + '<h3>主人和信任名单</h3>' +
      field('主人 QQ', txt('ownerQQ', safeGet(b, 'ownerQQ', ''), { placeholder: '留空表示不限制' }), '5–12 位数字，或留空。', 'ownerQQField') +
      field('私聊信任名单', txt('trustPrivate', (safeGet(b, 'trustPrivate', []) || []).join(', '), { placeholder: '多个用逗号分隔' }), '只有名单里的 QQ 能私聊它。', 'trustPrivateField') +
      field('允许私聊', txt('allowPrivate', (safeGet(b, 'allow.private', []) || []).join(', ')), '额外允许名单。', 'allowPrivateField') +
      field('拒绝私聊', txt('denyPrivate', (safeGet(b, 'deny.private', []) || []).join(', ')), '拒绝优先于允许。', 'denyPrivateField') +
      field('允许群聊', txt('allowGroups', (safeGet(b, 'allow.groups', []) || []).join(', ')), '留空时看下面的空名单策略。', 'allowGroupsField') +
      field('拒绝群聊', txt('denyGroups', (safeGet(b, 'deny.groups', []) || []).join(', ')), '拒绝优先于允许。', 'denyGroupsField') +
      '<label class="chk"><input type="checkbox" id="allowAllWhenEmpty" ' + (safeGet(b, 'allowAllWhenEmpty', true) ? 'checked' : '') + '><span>名单为空时允许所有人私聊 / 群聊</span></label>' +
      '<div class="actions">' + btn('chatSave', '保存聊天权限', 'primary') + '</div></div>' +
      '<div class="card" data-shot="chat-rules"><h3>群 @ 与冒泡规则</h3>' +
      '<div class="notice"><span class="ic">💬</span><span>默认只在群聊里被 @ 时才回复，避免刷屏。这条行为由 bot 运行时策略决定，当前界面只展示说明，不做假开关。</span></div>' +
      '<div class="notice warn"><span class="ic">🪙</span><span>骰子冒泡：需手动。现有配置没有独立可写键，不在界面上伪造保存按钮。</span></div>' +
      field('普通回复延迟（毫秒）', txt('sendDelayMs', safeGet(b, 'sendDelayMs', 300)), '数值越小回复越快。', 'sendDelayMsField') +
      field('分条消息基础间隔（毫秒）', txt('gapBaseMs', safeGet(b, 'socialV2.send.gapBaseMs', 800)), '影响多条消息之间的停顿。', 'gapBaseMsField') +
      '<div class="actions">' + btn('delaySave', '保存回复速度', 'primary') + '</div></div>' +
      '<div class="card" data-shot="chat-compact"><h3>上下文压缩</h3>' +
      '<p class="desc">聊天变长时自动压掉旧内容，保留最近几轮和一个摘要。</p>' +
      '<label class="chk"><input type="checkbox" id="compactEnabled" ' + (compact.enabled ? 'checked' : '') + '><span>启用上下文压缩</span></label>' +
      field('触发轮数', txt('compactTriggerTurns', safeGet(compact, 'triggerTurns', 40)), '超过这个轮数开始压缩。', 'compactTriggerTurnsField') +
      field('保留最近轮数', txt('compactRecentKeep', safeGet(compact, 'recentKeep', 10)), '摘要之外原样保留的轮数。', 'compactRecentKeepField') +
      field('摘要最多字数', txt('compactSummaryMaxChars', safeGet(compact, 'summaryMaxChars', 2400)), '摘要越长越占上下文。', 'compactSummaryMaxCharsField') +
      '<div class="actions">' + btn('compactSave', '保存压缩设置', 'primary') + '</div></div>' +
      '</div>' + detail('高级：权限规则怎么判断', '<p>先看拒绝名单，再看允许名单；都为空时由「空名单策略」决定。保存会调用 settings:validate，失败时配置不会改动。</p>');
  }
  function ccModel() {
    const b = S.settings.bridge || {};
    const d = safeGet(b, 'dsh', {}) || {};
    const snow = safeGet(b, 'snowluma', {}) || {};
    return pageHead('模型与连接：填对钥匙，机器人才能思考', '模型配置写进 bridge 配置文件；测试连接只做真实请求，失败会用人话说明原因。', '模型') +
      '<div class="cc-grid">' +
      '<div class="card" data-shot="model-basic"><h3>模型基础设置</h3>' +
      field('供应商 / provider', txt('provider', safeGet(d, 'provider', 'deepseek')), '一般保持 deepseek。', 'providerField') +
      field('接口地址 apiBaseUrl', txt('apiBaseUrl', safeGet(d, 'apiBaseUrl', 'https://api.deepseek.com')), '兼容性接口根地址。', 'apiBaseUrlField') +
      field('模型', txt('modelText', safeGet(d, 'model', 'deepseek-chat')), '文本模型名。', 'modelTextField') +
      field('视觉模型', txt('visionModel', safeGet(d, 'visionModel', '')), '能看图时填写。', 'visionModelField') +
      field('兜底模型', txt('fallbackModel', safeGet(d, 'fallbackModel', '')), '主模型失败时使用。', 'fallbackModelField') +
      field('推理强度', (() => { const v = safeGet(d, 'reasoningEffort', 'high'); return '<select id="reasoningEffort" data-shot="reasoningEffort">' + ['low', 'medium', 'high', 'max'].map((x) => '<option ' + (x === v ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>'; })(), '', 'reasoningEffortField') +
      field('兜底冷却（毫秒）', txt('fallbackCooldownMs', safeGet(d, 'fallbackCooldownMs', 3600000)), '模型失败后多久不再重试。', 'fallbackCooldownMsField') +
      '<div class="actions">' + btn('modelSave', '保存模型配置', 'primary') + '</div></div>' +
      '<div class="card" data-shot="model-key"><h3>API Key 与连通性</h3>' +
      field('API Key', txt('modelApiKey', safeGet(d, 'apiKey', ''), { type: S.showKey ? 'text' : 'password' }), '只存本机；显示 / 隐藏只影响输入框。', 'modelApiKeyField') +
      '<div class="actions">' + btn('modelEye', S.showKey ? '🙈 隐藏 Key' : '👁 显示 Key', 'ghost') + btn('fetchModels', 'GET /models 真拉列表', 'ghost') + btn('testConnection', '测试连接', 'primary') + '</div>' +
      '<div id="modelMsg">' + (S.previewModels || S.testConnection ? (S.previewModels && S.previewModels.ok ? '<div class="notice ok">可用模型：' + esc((S.previewModels.models || []).join('、')) + '</div>' : '') + (S.testConnection ? '<div class="notice ' + (S.testConnection.ok ? 'ok' : 'err') + '">' + esc(HUMAN_ERROR(S.testConnection.message)) + '</div>' : '') : '') + '</div>' +
      detail('余额地板线', '<div class="notice warn">需手动。当前没有独立配置文件键可以安全写入；请在模型供应商控制台自行设置额度提醒，本页不做假保存。</div>') +
      '</div>' +
      '<div class="card" data-shot="model-snowluma"><h3>SnowLuma 连接信息</h3>' +
      '<p class="desc">仅支持 QQ（NTQQ hook → OneBot v11）；SnowLuma 为源码可见非商业许可，须自行从原作者处手动安装，安装器不捆绑、不自动部署。微信 / Telegram / Discord 等其他平台未集成，无时间表承诺。详见仓库 docs/snowluma-bridge.md。</p>' +
      field('WebSocket 地址', txt('snowWsUrl', safeGet(snow, 'wsUrl', '')), '', 'snowWsUrlField') +
      field('HTTP 地址', txt('snowHttpUrl', safeGet(snow, 'httpUrl', '')), '', 'snowHttpUrlField') +
      field('访问令牌', txt('snowAccessToken', safeGet(snow, 'accessToken', ''), { type: S.showSnowToken ? 'text' : 'password' }), '密码框只在本页显示切换。', 'snowAccessTokenField') +
      '<div class="actions">' + btn('snowEye', S.showSnowToken ? '🙈 隐藏令牌' : '👁 显示令牌', 'ghost') + btn('snowSave', '保存连接信息', 'primary') + '</div></div>' +
      '<div class="card" data-shot="model-token"><h3>令牌轮子</h3><p class="desc">重新生成本机 OneBot token，写入后需要重启桥才生效；旧 token 会留备份。</p>' + btn('rotateToken', '🔄 轮换 token（二次确认）', 'danger') + '</div>' +
      '</div>';
  }
  function ccFeatures() {
    const b = S.settings.bridge || {};
    const pts = S.settings.statePoints || {};
    const pool = S.settings.statePool || {};
    const pricing = safeGet(b, 'pricing.models', {}) || {};
    const slang = safeGet(b, 'slang', {}) || {};
    const web = safeGet(b, 'webSearch', {}) || {};
    const sticker = safeGet(b, 'socialV2.sticker', {}) || {};
    const mind = safeGet(b, 'socialV2.mind', {}) || {};
    const diary = safeGet(b, 'socialV2.diary', {}) || {};
    const priceRows = Object.entries(pricing).map(([k, v]) => '<li><b>' + esc(k) + '</b><span class="desc">' + esc(v && v.label || '') + ' · ' + esc(JSON.stringify((v && v.off) || {})) + '</span></li>').join('') || '<li>暂无模型价格配置</li>';
    return pageHead('功能与数据：看清楚有哪些能力、哪些只能手动', '有配置键的走真实保存；没有写通道的功能只给只读说明，不让按钮骗你。', '功能') +
      '<div class="cc-grid">' +
      '<div class="card" data-shot="feat-points"><h3>签到积分</h3><p class="desc">账本可查看，用户与审计记录只读；当前没有可信写通道，调分需手动，按账本文件处理。</p>' + btn('pointsView', '查看积分账本', 'ghost') + '<div id="pointsViewBox"></div></div>' +
      '<div class="card" data-shot="feat-pool"><h3>共享记忆池</h3><p class="desc">可查看共享记忆池；删除条目标为需手动，避免误删机器人长期记忆。</p>' + btn('poolView', '查看记忆池', 'ghost') + '<div id="poolViewBox"></div></div>' +
      '<div class="card" data-shot="feat-web"><h3>联网搜索</h3>' +
      field('服务商', txt('webProvider', safeGet(web, 'provider', 'auto')), '', 'webProviderField') +
      field('接口地址', txt('webBaseURL', safeGet(web, 'baseURL', '')), '', 'webBaseURLField') +
      field('搜索模型', txt('webModel', safeGet(web, 'model', '')), '', 'webModelField') +
      field('每次最多次数', txt('webMaxUses', safeGet(web, 'maxUses', 5)), '', 'webMaxUsesField') +
      field('超时（毫秒）', txt('webTimeoutMs', safeGet(web, 'timeoutMs', 35000)), '', 'webTimeoutMsField') +
      '<label class="chk"><input type="checkbox" id="webEnabled" ' + (!!web.apiKey || !!web.apiKeyEnv) + ' disabled><span>凭据来源由配置文件决定是否可用（只读）</span></label>' +
      '<div class="actions">' + btn('webSave', '保存联网搜索', 'primary') + '</div></div>' +
      '<div class="card" data-shot="feat-slang"><h3>黑话学习</h3>' +
      '<label class="chk"><input type="checkbox" id="slangEnabled" ' + (slang.enabled ? 'checked' : '') + '><span>启用黑话抽取</span></label>' +
      field('最少消息数', txt('slangMin', safeGet(slang, 'extractMinMessages', 10)), '', 'slangMinField') +
      field('冷却时间（毫秒）', txt('slangCooldown', safeGet(slang, 'extractCooldownMs', 300000)), '', 'slangCooldownField') +
      '<div class="actions">' + btn('slangSave', '保存黑话设置', 'primary') + '</div></div>' +
      '<div class="card" data-shot="feat-sticker"><h3>表情包</h3>' +
      '<label class="chk"><input type="checkbox" id="stickerEnabled" ' + (sticker.enabled ? 'checked' : '') + '><span>启用表情包能力</span></label>' +
      field('列表数量上限', txt('stickerMax', safeGet(sticker, 'maxListCount', 100)), '', 'stickerMaxField') +
      '<div class="actions">' + btn('stickerSave', '保存表情包设置', 'primary') + '</div></div>' +
      '<div class="card" data-shot="feat-mind"><h3>心智 / 日记</h3>' +
      '<label class="chk"><input type="checkbox" id="mindEnabled" ' + (mind.enabled ? 'checked' : '') + '><span>启用心智沉淀</span></label>' +
      '<label class="chk"><input type="checkbox" id="diaryEnabled" ' + (diary.enabled ? 'checked' : '') + '><span>启用日记</span></label>' +
      field('日记字数上限', txt('diaryMaxChars', safeGet(diary, 'maxChars', 300)), '', 'diaryMaxCharsField') +
      field('每日日记上限', txt('diaryDailyCap', safeGet(diary, 'dailyCap', 3)), '', 'diaryDailyCapField') +
      '<div class="actions">' + btn('mindSave', '保存心智 / 日记', 'primary') + '</div></div>' +
      '<div class="card" data-shot="feat-errors"><h3>错误码速查</h3><ul class="list-clean">' +
      '<li><b>E101</b><span>配置读取失败：检查文件权限或先安装组件</span></li>' +
      '<li><b>E102</b><span>登录凭证缺失：重新确认 QQ 登录或轮换 token</span></li>' +
      '<li><b>E201</b><span>模型 Key 无效：检查 Key 是否复制完整</span></li>' +
      '<li><b>E202</b><span>余额不足：到供应商控制台充值</span></li>' +
      '<li><b>E301</b><span>端口被占用：重新运行环境检测自动换端口</span></li>' +
      '<li><b>E500</b><span>未知内部错误：导出诊断包再排查</span></li></ul></div>' +
      '<div class="card" data-shot="feat-pricing"><h3>Token 账本</h3><ul class="list-clean">' + priceRows + '</ul></div>' +
      '</div>' +
      detail('只读说明：help / B站 / 敏感词 / 出口过滤', '<div class="notice"><b>help</b>：帮助指令由插件自带说明维护。<b>B站</b>：链接解析依赖歌曲 / 视频工具链；<b>敏感词</b>与<b>出口过滤</b>：当前没有独立可写配置键，均标为需手动，不在安装器里伪造开关。</div>');
  }
  // ---------- v0.3.1 feature-load page ----------
  function ccFeatureLoad() {
    const st = S.featureStatus || {};
    const order = ['voice', 'singing', 'imagegen', 'webSearch', 'slang', 'stickers', 'mind', 'points', 'sharedPool', 'qzone', 'bilibili', 'watchdog'];
    const STATUS_TAG = {
      loaded: ['ok', '已加载'],
      'manual-needed': ['warn', '缺自备件'],
      'selected-not-loaded': ['warn', '已选未加载'],
      'not-loaded': ['idle', '未加载'],
    };
    const cards = order.filter((id) => st[id]).map((id) => {
      const f = st[id];
      const [cls, label] = STATUS_TAG[f.status] || ['idle', f.status];
      const busy = S.featureLoadBusy[id];
      const action = f.status === 'loaded'
        ? btn('featOff-' + id, '停用 / 卸载', 'danger sm') + ' <label class="chk" style="display:inline"><input type="checkbox" id="featKeep-' + id + '"><span>保留数据</span></label>'
        : f.status === 'manual-needed'
          ? '<span class="tag warn">需要自备权重/配置（语音模型市场可补）</span>' + btn('featLoad-' + id, '一键补齐配置', 'ghost sm')
          : btn('featLoad-' + id, busy ? '<span class="spin"></span> 加载中…' : '一键加载', 'primary sm');
      return '<div class="card" data-shot="fload-' + esc(id) + '"><h3>' + esc(f.name) + ' <span class="state-tag ' + cls + '">' + label + '</span></h3>' +
        '<p class="desc">' + (f.loaded ? '盘上配置/权重齐全（真实检测，非标记文件）。' : f.present ? '配置在但缺权重或开关未开；设置页显示「未加载，去加载」，没有假开关。' : '尚未加载；相关设置页此时不出现。') + '</p>' +
        '<div class="actions">' + action + '</div><div id="featMsg-' + esc(id) + '"></div></div>';
    }).join('');
    return pageHead('功能加载：装完再补装 / 停用，全走真实状态', '加载状态由盘上文件与配置回读判定（不是标记文件）；加载走 下载→校验→接线→自检 同一条管线；停用单个功能不影响核心栈。', '功能加载') +
      '<div class="cc-toolbar">' + btn('featRefresh', '🔄 刷新真实状态', 'ghost') + '<span class="hint">状态 = featureStatus 盘态检查</span></div>' +
      '<div class="cc-grid">' + cards + '</div>';
  }
  // ---------- v0.3.1 voice model market page ----------
  function ccMarket() {
    const m = S.market;
    const head = pageHead('语音模型市场：许可先看清，再决定下不下', '目录来自本地 JSON + 可配置远端更新（失败回退缓存）；每条目有许可与商用限制；下载走 国内镜像 / 海外源 双路，支持断点与哈希校验。', '语音市场');
    if (!m.catalog) {
      call('market:catalog').then((r) => { if (r && r.ok) { S.market.catalog = r.catalog; render(); } }).catch(() => {});
      return head + '<div class="card"><div class="foot-note">加载目录…</div></div>';
    }
    const cat = m.catalog;
    const f = m.filter;
    const TYPE_TXT = { TTS: 'TTS 音色', RVC: 'RVC 变声', singing: '歌声' };
    const filtered = cat.entries.filter((e) => {
      if (f.type && e.type !== f.type) return false;
      if (f.language && e.language !== f.language) return false;
      if (f.maxSizeMB && Number(e.sizeMB) > Number(f.maxSizeMB)) return false;
      if (f.commercialOnly && (e.commercial === false || e.nonCommercial === true)) return false;
      return true;
    });
    const rows = filtered.map((e) => {
      const busy = m.busy[e.id];
      const prog = m.progress[e.id];
      const canDownload = !e.infoOnly && ((e.routes && (e.routes.domestic || e.routes.overseas)));
      const routeSel = '<select id="mkRoute-' + esc(e.id) + '" data-shot="mk-route-' + esc(e.id) + '">' +
        (e.routes && e.routes.domestic ? '<option value="domestic">国内镜像</option>' : '') +
        (e.routes && e.routes.overseas ? '<option value="overseas">海外源</option>' : '') +
        (e.routes && e.routes.domestic && e.routes.overseas ? '<option value="auto">自动测速选快</option>' : '') + '</select>';
      const lic = String(e.license || '').replace(/\*\*/g, '');
      const cu = String(e.commercialUse || '').replace(/\*\*/g, '');
      const nc = e.commercial === false || e.nonCommercial === true;
      return '<div class="card" data-shot="mkt-' + esc(e.id) + '"><h3>' + esc(e.name) +
        ' <span class="tag">' + esc(TYPE_TXT[e.type] || e.type) + '</span><span class="tag">' + esc(e.language) + '</span><span class="tag">约 ' + e.sizeMB + ' MB</span>' +
        (e.infoOnly ? ' <span class="state-tag err">仅信息展示 · 不可下载</span>' : '') +
        (nc ? ' <span class="state-tag err">非商业许可 · 禁止商用</span>' : '') +
        (e.commercialCaveat ? ' <span class="state-tag warn">商用待确认</span>' : '') + '</h3>' +
        '<p class="desc">作者：' + esc(e.author || '未知') + ' · 许可：<b>' + esc(lic) + '</b> · 商用：<b>' + esc(cu) + '</b></p>' +
        '<p class="desc">来源：<a href="#" data-open="' + esc(e.source) + '">' + esc(e.source || '（无，来源不明）') + '</a>' +
        (e.sha256 ? ' · SHA-256 已记录' : ' · <b>哈希未验证</b>（' + esc(e.sha256Note || '') + '）') + '</p>' +
        (nc ? '<div class="notice err"><span class="ic">🚫</span><span><b>该权重是非商业许可（' + esc(e.licenseKind || '') + '）。</b>仅可个人非商业使用；商用请勿下载。下载前需勾选确认。</span></div>' : '') +
        (e.infoOnly ? '<div class="notice err"><span class="ic">🚫</span><span>' + esc(e.note || '许可或来源不明，不提供下载入口。') + '</span></div>'
          : canDownload ? '<div class="actions">' + routeSel + btn('mkDl-' + esc(e.id), busy ? '<span class="spin"></span> 下载中…' : '⬇️ 下载并校验', 'primary sm') +
            (prog ? '<span class="hint">' + prog.percent + '% · ' + Math.round(prog.received / 1024) + ' KB</span>' : '') +
            btn('mkLoad-' + esc(e.id), '加载并切换', 'ghost sm') + btn('mkOff-' + esc(e.id), '卸载模型', 'danger sm') + '</div>' +
            '<div id="mkMsg-' + esc(e.id) + '"></div>'
          : '<div class="foot-note">该条目没有可用下载路由。</div>') + '</div>';
    }).join('');
    return head +
      '<div class="cc-toolbar">目录版本 ' + esc(cat.updatedAt || '') + ' · 共 ' + cat.entries.length + ' 条（本页过滤后 ' + filtered.length + ' 条）' +
      btn('mkRefresh', '🔄 重新加载目录', 'ghost sm') + btn('mkUpdate', '☁️ 远端更新目录', 'ghost sm') + '</div>' +
      '<div class="cc-toolbar">筛选：' +
      '<select id="mkFilterType"><option value="">全部类型</option>' + ['TTS', 'singing', 'RVC'].map((t) => '<option value="' + t + '"' + (f.type === t ? ' selected' : '') + '>' + (TYPE_TXT[t] || t) + '</option>').join('') + '</select>' +
      '<select id="mkFilterLang"><option value="">全部语言</option>' + ['zh', 'en', 'ja'].map((t) => '<option value="' + t + '"' + (f.language === t ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' +
      '<select id="mkFilterSize"><option value="">任意大小</option><option value="100"' + (f.maxSizeMB === '100' ? ' selected' : '') + '>≤100MB</option><option value="600"' + (f.maxSizeMB === '600' ? ' selected' : '') + '>≤600MB</option></select>' +
      '<select id="mkFilterCommercial"><option value="">商用不限</option><option value="1"' + (f.commercialOnly ? ' selected' : '') + '>只看可商用</option></select>' +
      '</div>' +
      '<div class="cc-grid">' + rows + '</div>';
  }
  // ---------- v0.5.0 persona / plugin / sticker market page ----------
  function ccPMarket() {
    const m = S.pmarket;
    const head = pageHead('个性与插件市场：人设卡 / 功能插件 / 表情包，许可先看清再用', '目录来自本地 JSON + 可配置远端更新（失败回退缓存并显示目录日期）；只收录许可清晰或自制内容，许可不明只展示不可下载；加载/停用/卸载状态全部按盘上文件与配置回读判定。', '个性市场');
    if (!m.catalog) {
      call('pmarket:catalog').then((r) => { if (r && r.ok) { S.pmarket.catalog = r.catalog; render(); } }).catch(() => {});
      return head + '<div class="card"><div class="foot-note">加载目录…</div></div>';
    }
    const cat = m.catalog;
    const f = m.filter;
    const TYPE_TXT = { persona: '人设卡', plugin: '功能插件', sticker: '表情包' };
    const stOf = (id) => m.installed.find((x) => x.id === id) || {};
    const filtered = cat.entries.filter((e) => {
      if (f.type && e.type !== f.type) return false;
      if (f.query) {
        const hay = String(e.name + ' ' + (e.description || '') + ' ' + (e.author || '')).toLowerCase();
        if (!hay.includes(String(f.query).toLowerCase())) return false;
      }
      return true;
    });
    const rows = filtered.map((e) => {
      const busy = m.busy[e.id];
      const msg = m.msg[e.id];
      const st = stOf(e.id);
      const stateTag2 = e.infoOnly ? '<span class="state-tag err">仅信息展示 · 不可下载/加载</span>'
        : st.active ? '<span class="state-tag ok">已加载（盘态回读）</span>'
          : st.present ? '<span class="state-tag warn">文件在 · 未激活</span>' : '<span class="state-tag">未加载</span>';
      const deps = (e.dependencies || []).map((d) => '<span class="tag">依赖：' + esc(typeof d === 'string' ? d : d.id) + '</span>').join(' ');
      const actions = e.infoOnly ? '' :
        '<div class="actions">' +
        btn('pmLoad-' + esc(e.id), busy === 'load' ? '<span class="spin"></span> 加载中…' : '▶️ 一键加载', 'primary sm') +
        (st.active ? btn('pmDisable-' + esc(e.id), busy === 'disable' ? '<span class="spin"></span> 停用中…' : '⏸️ 停用（保留文件）', 'ghost sm') : '') +
        (st.present ? btn('pmUninstall-' + esc(e.id), busy === 'uninstall' ? '<span class="spin"></span> 卸载中…' : '🗑️ 卸载', 'danger sm') : '') +
        '</div>';
      return '<div class="card" data-shot="pmk-' + esc(e.id) + '"><h3>' + esc(e.name) +
        ' <span class="tag">' + esc(TYPE_TXT[e.type] || e.type) + '</span>' + stateTag2 + '</h3>' +
        '<p class="desc">' + esc(e.description || '') + '</p>' +
        '<p class="desc">作者/来源：' + esc(e.author || '未知') + ' · 许可：<b>' + esc(e.license) + '</b>' +
        ' · 约 ' + esc(e.sizeKB != null ? e.sizeKB + ' KB' : '未知大小') + '</p>' +
        '<p class="desc">兼容：安装器 <b>' + esc(e.compatibleInstaller || '*') + '</b> · 桥 <b>' + esc(e.compatibleBridge || '*') + '</b>' +
        ' · 哈希：' + (e.sha256 ? 'SHA-256 已记录' : '<b>未验证</b>（' + esc(e.sha256Note || '') + '）') + '</p>' +
        (deps ? '<p class="desc">' + deps + '</p>' : '') +
        (e.infoOnly ? '<div class="notice err"><span class="ic">🚫</span><span>' + esc(e.note || '许可或来源不明，不提供下载与加载入口。') + '</span></div>' : '') +
        actions + (msg ? '<div class="notice ' + (msg.ok ? 'ok' : 'err') + '"><span class="ic">' + (msg.ok ? '✓' : '✕') + '</span><span>' + esc(msg.text) + '</span></div>' : '') +
        '</div>';
    }).join('');
    return head +
      '<div class="cc-toolbar">目录版本 ' + esc(cat.updatedAt || '') + ' · 共 ' + cat.entries.length + ' 条（本页过滤后 ' + filtered.length + ' 条）' +
      btn('pmRefresh', '🔄 重新加载目录', 'ghost sm') + btn('pmUpdate', '☁️ 远端更新目录', 'ghost sm') + '</div>' +
      '<div class="cc-toolbar">筛选：' +
      '<select id="pmFilterType"><option value="">全部类型</option>' + ['persona', 'plugin', 'sticker'].map((t) => '<option value="' + t + '"' + (f.type === t ? ' selected' : '') + '>' + (TYPE_TXT[t] || t) + '</option>').join('') + '</select>' +
      '<input type="text" id="pmFilterQuery" placeholder="搜名称/描述/作者…" value="' + esc(f.query) + '">' +
      '</div>' +
      '<div class="cc-grid">' + rows + '</div>';
  }
  // ---------- v0.6.0 migration page ----------
  function ccMigration() {
    const m = S.migration;
    const head = pageHead('数据迁移：整包搬家，密钥跟着人走', '导出配置 / 人设卡 / 记忆积分 / 功能清单 / 已装插件到迁移包（可选口令加密）；导入到新目录前先看清单、冲突自动备份；API Key 和 token 默认不导出，导入后要重新填。', '数据迁移');
    // export preview card
    let exportCard = '<div class="card" data-shot="mig-export"><h3>导出到迁移包 <span class="tag">先预览清单</span></h3>';
    if (!m.preview) {
      exportCard += '<div class="foot-note">点「生成导出清单」先看要打包哪些内容，还没有任何文件被写出。</div>' +
        '<div class="actions">' + btn('migPreview', '📋 生成导出清单', 'primary') + '</div>';
    } else {
      const pv = m.preview;
      const counts = pv.summary || {};
      exportCard += '<div class="actions">' + btn('migPreview', '🔄 重新收集', 'ghost') + '</div>' +
        '<div class="notice ok" data-shot="mig-preview-summary"><span class="ic">📦</span><span><b>将打包 ' + counts.total + ' 项：</b>配置 ' + (counts.settings || 0) + ' 类 · 人设卡 ' + (counts.persona || 0) + ' 张 · 记忆/积分 ' + (counts.userData || 0) + ' 份 · 已装插件 ' + (counts.plugins || 0) + ' 个。</span></div>' +
        (pv.omittedSecrets && pv.omittedSecrets.length ? '<div class="notice warn" data-shot="mig-omitted"><span class="ic">🔑</span><span><b>密钥不导出</b>（默认策略）：' + esc(pv.omittedSecrets.join('、')) + ' 已从包里摘除，导入后需重新填写。</span></div>' : '') +
        detail('完整清单（每项含哈希）', '<pre class="code-block">' + esc(pv.manifest.entries.map((e) => e.file + (e.omittedSecrets && e.omittedSecrets.length ? '  [密钥已摘除]' : '')).join('\n')) + '</pre>') +
        field('加密口令（选填）', txt('migPassword', m.password, { type: 'password', placeholder: '留空 = 不加密；填了 = 包整体加密' }), '加密用标准算法（scrypt + AES-256-CBC + HMAC）；忘了口令包就打不开。', 'migPasswordField') +
        '<div class="actions">' + btn('migExport', m.busy ? '<span class="spin"></span> 导出中…' : '📤 导出迁移包', 'primary') + '</div>';
    }
    if (m.msg && m.msg.kind === 'export') {
      exportCard += '<div class="notice ' + (m.msg.ok ? 'ok' : 'err') + '" data-shot="mig-export-result"><span class="ic">' + (m.msg.ok ? '✓' : '✕') + '</span><span>' + esc(m.msg.text) + '</span></div>';
    }
    exportCard += '</div>';
    // import card
    let importCard = '<div class="card" data-shot="mig-import"><h3>导入到目录 <span class="tag">冲突自动备份</span></h3>' +
      field('迁移包文件', txt('migImportFile', m.importFile, { placeholder: '导出时生成的 .zip 路径' }), '', 'migImportFileField') +
      field('包口令（加密包才填）', txt('migImportPassword', m.importPassword, { type: 'password' }), '', 'migImportPasswordField') +
      field('目标安装目录', txt('migImportTarget', m.importTarget || S.installDir, { placeholder: '新机器/新目录的安装位置' }), '配置写到该目录的 qqbot-share-pack；功能清单写到旁边的同名 -data 数据目录。', 'migImportTargetField') +
      '<div class="actions">' + btn('migImportPreview', '👁 预览包内容', 'ghost') + btn('migImport', m.busy ? '<span class="spin"></span> 导入中…' : '📥 导入', 'primary') + (m.importResult && m.importResult.ok ? btn('migSelfcheck', '🩺 导入后自检', 'ghost') : '') + '</div>';
    if (m.importPreview) {
      const ip = m.importPreview;
      importCard += ip.ok
        ? '<div class="notice ok" data-shot="mig-import-preview"><span class="ic">📦</span><span>包内 ' + (ip.summary ? ip.summary.total : ip.manifest.entries.length) + ' 项' + (ip.encrypted ? '（已加密验证通过）' : '') + '：' + esc((ip.manifest.entries || []).slice(0, 12).map((e) => e.file).join('；')) + '…</span></div>'
        : '<div class="notice err"><span class="ic">✕</span><span>' + esc(ip.message || '包读不出来') + '</span></div>';
    }
    if (m.importResult) {
      const ir = m.importResult;
      importCard += ir.ok
        ? '<div class="notice ok" data-shot="mig-import-result"><span class="ic">✓</span><span>' + esc(ir.message) + '</span></div>'
        : '<div class="notice err" data-shot="mig-import-result"><span class="ic">✕</span><span>' + esc(ir.message || '导入失败') + '</span></div>';
    }
    if (m.selfcheckResult) {
      const sc = m.selfcheckResult;
      importCard += '<div class="notice ' + (sc.ok ? 'ok' : 'err') + '" data-shot="mig-selfcheck"><span class="ic">' + (sc.ok ? '🩺' : '✕') + '</span><span>' + esc(sc.message || '') + '</span></div>';
    }
    importCard += '<div class="notice"><span class="ic">💡</span><span>导入后重启安装器并指向新目录，再跑一次健康检查（probe:all）确认配置被认出来。</span></div></div>';
    return head + '<div class="cc-grid">' + exportCard + importCard + '</div>';
  }
  // ---------- v0.6.0 diagnostic page ----------
  function ccDiagnostic() {
    const d = S.diag;
    const head = pageHead('诊断包：一键打包问题现场，敏感信息先打码', '生成前先看清单：版本信息 / 脱敏配置快照 / 组件真实状态 / 最近日志；token、QQ 号、Key、内网 IP 统一打码，可以直接发给别人求助。', '诊断包');
    let card = '<div class="card" data-shot="diag-main"><h3>一键诊断包 <span class="tag">先预览再生成</span></h3>';
    if (!d.preview) {
      card += '<div class="foot-note">点「预览诊断内容」看看包里会有什么；预览本身不写任何文件。</div>' +
        '<div class="actions">' + btn('diagPreview', '📋 预览诊断内容', 'primary') + '</div>';
    } else {
      card += '<div class="actions">' + btn('diagPreview', '🔄 重新收集', 'ghost') + '</div>' +
        '<div class="notice ok" data-shot="diag-preview"><span class="ic">📋</span><span><b>将包含 ' + d.preview.sectionCount + ' 个部分：</b>' + esc(d.preview.manifest.sections.map((s) => s.title).join(' · ')) + '。</span></div>' +
        '<div class="notice warn" data-shot="diag-masked"><span class="ic">🛡️</span><span><b>自动打码：</b>' + esc(d.preview.manifest.maskedFields.join('、')) + '。生成后可以用下面的「打码验证」自己复核。</span></div>' +
        '<div class="actions">' + btn('diagGenerate', d.busy ? '<span class="spin"></span> 生成中…' : '📦 生成诊断包', 'primary') + '</div>';
    }
    if (d.result) {
      card += d.result.ok
        ? '<div class="notice ok" data-shot="diag-result"><span class="ic">✓</span><span>' + esc(d.result.message) + '<br>文件：' + esc(d.result.file) + '（' + d.result.size + ' B，SHA-256 ' + esc(String(d.result.sha256).slice(0, 16)) + '…）</span></div>'
        : '<div class="notice err"><span class="ic">✕</span><span>' + esc(d.result.message || '生成失败') + '</span></div>';
    }
    card += '</div>';
    return head + '<div class="cc-grid">' + card + '</div>';
  }
  // ---------- v0.4.0 software update page ----------
  function ccUpdate() {
    const u = S.update;
    const head = pageHead('软件更新：检查新版、一键升级，坏了自动回滚', '检查走可配置的双更新源（国内加速 + 海外兜底）；下载后先 SHA-256 校验，再装到新版本目录跑自检，通过才切换当前版本；任何失败都不动你已装的旧版。', '软件更新');
    const cur = u.check || {};
    const cfg = u.config || {};
    const versionRow = '<div class="card" data-shot="upd-version"><h3>当前版本</h3>' +
      '<p class="desc">本程序版本：<b>v' + esc(u.appVersion || '') + '</b>' +
      (u.build && u.build.buildId ? ' · 构建号：<b>' + esc(u.build.buildId) + '</b>' : '') +
      (u.installedVersion ? ' · 本机版本记录：<b>v' + esc(u.installedVersion) + '</b>（最近一次通过更新源安装的版本）' : '') +
      (cur.manifestVersion ? ' · 更新源上的版本：<b>v' + esc(cur.manifestVersion) + '</b>' : '') + '</p></div>';
    const srcForm = '<div class="card" data-shot="upd-source"><h3>更新源配置 <span class="tag">双源可切换</span></h3>' +
      field('国内加速源（清单地址）', txt('updSrcDomestic', safeGet(cfg, 'routes.domestic', ''), { placeholder: 'https://…/update-manifest.json 或 file:///D:/…' }), '国内镜像优先。留空则跳过。', 'updSrcDomesticField') +
      field('海外源（清单地址）', txt('updSrcOverseas', safeGet(cfg, 'routes.overseas', '')), '海外兜底。留空则跳过。', 'updSrcOverseasField') +
      field('优先顺序', (() => { const ro = safeGet(cfg, 'routeOrder', ['domestic', 'overseas']); return '<select id="updRouteOrder"><option value="domestic,overseas"' + (ro[0] === 'domestic' ? ' selected' : '') + '>国内优先</option><option value="overseas,domestic"' + (ro[0] === 'overseas' ? ' selected' : '') + '>海外优先</option></select>'; })(), '第一路失败自动换第二路。', 'updRouteOrderField') +
      '<div class="actions">' + btn('updSaveSrc', '保存更新源（保存后回读核验）', 'primary') + btn('updSelftest', S.sandbox ? '🧪 沙盒全链路自检' : '🧪 沙盒自检（仅沙盒模式可用）', 'ghost') + '</div>' +
      (u.selftest ? '<div class="notice ' + (u.selftest.ok ? 'ok' : 'err') + '" data-shot="upd-selftest-result"><span class="ic">' + (u.selftest.ok ? '✓' : '✕') + '</span><span>' + esc(u.selftest.message || '') + (u.selftest.ok ? '' : ' · ' + esc(JSON.stringify(u.selftest.steps || u.selftest.error || {}))) + '</span></div>' : '') +
      '</div>';
    const checkCard = '<div class="card" data-shot="upd-check"><h3>检查更新</h3>' +
      '<div class="actions">' + btn('updCheck', u.busy ? '<span class="spin"></span> 检查中…' : '🔍 检查更新', 'primary') + btn('updCurrent', '查看本机版本记录', 'ghost') + '</div>' +
      (cur.ok === false ? '<div class="notice err"><span class="ic">✕</span><span>' + esc(cur.message || '') + '</span></div>' : '') +
      (cur.ok ? (cur.updateAvailable
        ? '<div class="notice ok" data-shot="upd-check-found"><span class="ic">⬆️</span><span>' + esc(cur.message || '') + (cur.manifest && cur.manifest.notes ? '<br>更新说明：' + esc(cur.manifest.notes) : '') + '</span></div>'
        : '<div class="notice"><span class="ic">✓</span><span>' + esc(cur.message || '已是最新') + '</span></div>') : '') +
      (cur.ok && cur.updateAvailable ? '<div class="actions">' + btn('updDownload', u.busy ? '<span class="spin"></span> 下载校验中…' : '⬇️ 下载并校验（SHA-256）', 'primary') + '</div>' : '') +
      (u.msg.download ? '<div class="notice ' + (u.msg.download.ok ? 'ok' : 'err') + '" data-shot="upd-download-result"><span class="ic">' + (u.msg.download.ok ? '✓' : '✕') + '</span><span>' + esc(u.msg.download.message) + '</span></div>' : '') +
      (cur.ok && cur.updateAvailable && u.msg.download && u.msg.download.ok ? '<div class="actions">' + btn('updApply', '🚀 一键升级到 v' + esc(cur.manifestVersion), 'primary') + '</div>' : '') +
      (u.msg.apply ? '<div class="notice ' + (u.msg.apply.ok ? 'ok' : 'err') + '" data-shot="upd-apply-result"><span class="ic">' + (u.msg.apply.ok ? '✓' : '↩️') + '</span><span>' + esc(u.msg.apply.message) + '</span></div>' : '') +
      '</div>';
    const rollbackCard = '<div class="card" data-shot="upd-rollback"><h3>回退上一版 <span class="tag">保险绳</span></h3>' +
      '<p class="desc">升级成功后，旧版本目录仍保留在本机。升级后发现问题可以随时退回去。</p>' +
      '<div class="actions">' + btn('updRollback', '↩️ 回退到上一版（二次确认）', 'danger') + '</div>' +
      (u.msg.rollback ? '<div class="notice ' + (u.msg.rollback.ok ? 'ok' : 'err') + '">' + esc(u.msg.rollback.message) + '</div>' : '') +
      '</div>';
    return head + '<div class="cc-grid">' + versionRow + srcForm + checkCard + rollbackCard + '</div>';
  }
  function ccVoice() {
    const v = S.settings.voice || {};
    const song = S.settings.song || {};
    const b = S.settings.bridge || {};
    const tts = safeGet(b, 'socialV2.voice.tts', {}) || {};
    const probeVoice = (S.selfcheck || []).find((r) => r.id === 'voice');
    return pageHead('语音与唱歌：能听得到，也要知道后端在不在', '任务 / 音色切换写 voice-backend.json；试听不会假装发声，检测不到后端会明说。', '语音') +
      '<div class="cc-grid">' +
      '<div class="card" data-shot="voice-backend"><h3>语音后端 <span class="tag">voice-backend.json</span></h3>' +
      '<p class="desc">当前探测：' + esc(probeVoice ? probeVoice.detail : '尚未探测') + '</p>' +
      field('任务 task', txt('voiceTask', v.task || ''), '例如语音合成任务名。', 'voiceTaskField') +
      field('音色 voice', txt('voiceVoice', v.voice || ''), '后端支持的音色名。', 'voiceVoiceField') +
      '<div class="actions">' + btn('voiceSave', '保存后端配置', 'primary') + btn('voicePreview', '试听一句', 'ghost') + '</div>' +
      '<div id="voicePreviewMsg"></div></div>' +
      '<div class="card" data-shot="voice-tts"><h3>TTS 参数</h3>' +
      '<label class="chk"><input type="checkbox" id="ttsEnabled" ' + (tts.enabled ? 'checked' : '') + '><span>启用 TTS</span></label>' +
      field('接口地址', txt('ttsBaseUrl', safeGet(tts, 'baseUrl', '')), '', 'ttsBaseUrlField') +
      field('提示文本', txt('ttsPromptText', safeGet(tts, 'promptText', '')), '', 'ttsPromptTextField') +
      field('最大字数', txt('ttsMaxChars', safeGet(tts, 'maxChars', 120)), '', 'ttsMaxCharsField') +
      field('超时（毫秒）', txt('ttsTimeoutMs', safeGet(tts, 'timeoutMs', 180000)), '', 'ttsTimeoutMsField') +
      '<div class="actions">' + btn('ttsSave', '保存 TTS 参数', 'primary') + '</div></div>' +
      '<div class="card" data-shot="voice-song"><h3>唱歌参数</h3>' +
      '<label class="chk"><input type="checkbox" id="songWithBacking" ' + (safeGet(song, 'sing.with_backing', false) ? 'checked' : '') + '><span>默认混伴奏（关闭则清唱）</span></label>' +
      field('开头静音比例', txt('songLeadingSilence', safeGet(song, 'sing.leading_silence_ratio', 0.05)), '超过这个比例才裁掉开头空白。', 'songLeadingSilenceField') +
      field('音源最短秒数', txt('songMinSourceSeconds', safeGet(song, 'sing.min_source_seconds', 90)), '低于这个值不点歌，避免试听片段。', 'songMinSourceSecondsField') +
      field('音高策略', (() => { const v0 = safeGet(song, 'pitch.strategy', 'auto'); return '<select id="songPitchStrategy" data-shot="songPitchStrategy">' + ['auto', 'table', 'fixed'].map((x) => '<option ' + (x === v0 ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>'; })(), '', 'songPitchStrategyField') +
      '<div class="actions">' + btn('songSave', '保存唱歌参数', 'primary') + '</div></div>' +
      '<div class="card" data-shot="voice-readonly"><h3>说明</h3>' +
      '<div class="notice"><b>曲库目录</b>：需手动，安装器不修改安装目录外的曲库文件。</div>' +
      '<div class="notice warn"><b>权重下载</b>：需手动。按你的语音 / 唱歌工具链文档下载模型到本地，再在对应配置里填路径。</div>' +
      '</div></div>';
  }
  function ccImage() {
    const g = S.settings.imageGate || {};
    return pageHead('生图门禁：别让余额被一次画光', '门禁参数真实写入生图插件配置；DeepSeek 没有生图接口，必须自备生图供应商。', '生图') +
      '<div class="notice warn"><span class="ic">🖼️</span><span><b>固定说明：</b>DeepSeek 无生图接口。这里只管理门禁开关和额度来源，不虚构图片生成能力；实际生图供应商需你自行准备。</span></div>' +
      card('门禁参数', '<div class="cc-grid">' +
      '<div><label class="chk"><input type="checkbox" id="imageEnabled" ' + (g.enabled ? 'checked' : '') + '><span>启用生图门禁</span></label>' +
      '<label class="chk"><input type="checkbox" id="imageDiagnostic" ' + (g.diagnostic ? 'checked' : '') + '><span>诊断模式（记录拒绝原因）</span></label></div>' +
      field('每会话每日上限', txt('imagePerConvDaily', safeGet(g, 'perConvDaily', 3)), '', 'imagePerConvDailyField') +
      field('全局每日上限', txt('imageGlobalDaily', safeGet(g, 'globalDaily', 10)), '', 'imageGlobalDailyField') +
      field('余额地板线', txt('imagePoolFloor', safeGet(g, 'poolFloor', 150)), '低于这个余额时拒绝生图。', 'imagePoolFloorField') +
      field('余额查询地址', txt('imageBalanceUrl', safeGet(g, 'balanceUrl', '')), '指向你自己的额度来源。', 'imageBalanceUrlField') +
      '</div><div class="actions">' + btn('imageSave', '保存生图门禁', 'primary') + '</div>', { badge: '重启生效' });
  }
  function ccQzone() {
    const led = S.ledger.qzoneLedgers || '';
    return pageHead('QZone 账本：只查看，不乱写', '账本文件可以从安装目录内读取；巡检、限额、时段目前没有安全可写配置键，明确标为需手动。', 'QZone') +
      card('账本查看 <span class="tag">ledgers:read</span>', '<div class="actions">' + btn('qzoneRead', '读取 qzone-ledgers.md', 'primary') + '</div><div id="qzoneLedgerBox" class="table-wrap"><pre class="code-block">' + esc(led || '（点上面的按钮读取）') + '</pre></div>') +
      '<div class="cc-grid">' +
      '<div class="card" data-shot="qzone-manual"><h3>需手动 / 影子模式</h3><div class="qzone-manual-list">' +
      '<div class="notice warn"><b>巡检</b>：需手动。当前没有独立配置文件键，安装器不写安装目录外的文件。</div>' +
      '<div class="notice warn"><b>每日限额</b>：需手动 / 影子模式。不在界面伪造开关。</div>' +
      '<div class="notice warn"><b>活跃时段</b>：需手动 / 影子模式。不在界面伪造开关。</div></div></div>' +
      '<div class="card" data-shot="qzone-settings"><h3>账本格式文件</h3><p class="desc">对应 key：<code class="code">qzoneLedgers</code>。如需改格式模板，请用真实保存控件。</p>' +
      '<textarea id="qzoneText" data-shot="qzoneText" rows="8">' + esc(led) + '</textarea>' +
      '<div class="actions">' + btn('qzoneSave', '保存账本格式', 'primary') + btn('qzoneRestore', '恢复上次保存', 'ghost') + '</div></div>' +
      '</div>';
  }
  function ccData() {
    const bks = S.backups || [];
    const tasks = S.tasksStatus || {};
    const cu = S.componentUninstall;
    return pageHead('数据与维护：备份、导出、修复、卸载都在这里', '这里集中做备份恢复、诊断导出、日志查看、组件修复、token 轮换和卸载；危险操作都有二次确认。', '数据') +
      '<div class="cc-grid">' +
      '<div class="card" data-shot="data-backup"><h3>备份列表 <span class="tag">settings:backups</span></h3>' +
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>类型</th><th>文件</th><th>操作</th></tr></thead><tbody>' +
      (bks.length ? bks.map((f) => '<tr><td>' + esc((f.match(/[\\/](.+?)-/) || [])[1] || '配置') + '</td><td class="path-cell">' + esc(f) + '</td><td><button class="btn ghost sm" data-restore-file="' + esc(f) + '">恢复</button></td></tr>').join('') : '<tr><td colspan="3">暂无备份</td></tr>') + '</tbody></table></div>' +
      '<div class="actions">' + btn('refreshBackups', '刷新备份列表', 'ghost') + btn('createBackup', '立即备份', 'ghost') + '</div></div>' +
      '<div class="card" data-shot="data-export"><h3>诊断导出</h3><p class="desc">导出当前诊断信息，自动脱敏。</p>' + btn('exportLog', '📤 导出诊断包', 'primary') + '<div id="diagMsg"></div></div>' +
      '<div class="card" data-shot="data-tasks"><h3>计划任务 <span class="tag">真实注册</span></h3><p class="desc">' + esc(tasks.message || '尚未读取') + '</p>' + btn('tasksRefresh', '刷新状态', 'ghost') + btn('tasksSandboxTest', '沙盒注册自检', 'ghost') + '</div>' +
      '<div class="card" data-shot="data-repair"><h3>组件修复 / 重装</h3><p class="desc">用随包离线包重新解压安装，不会联网下载。</p>' + btn('repairComponents', '修复组件（install:components）', 'primary') + '</div>' +
      '<div class="card" data-shot="data-token"><h3>令牌轮换</h3><p class="desc">重新生成 OneBot token；需要重启桥后生效。</p>' + btn('rotateToken', '🔄 轮换 token（二次确认）', 'danger') + '</div>' +
      '<div class="card" data-shot="data-update"><h3>更新检查 <span class="tag">未验证</span></h3><p class="desc">更新检查暂未验证，不提供假按钮；请按发布说明手动更新。</p></div>' +
      '<div class="card" data-shot="data-component-uninstall"><h3>按组件卸载 <span class="tag">保留数据可选</span></h3>' +
      field('组件', '<select id="componentUninstallSelect">' + ['bridge', 'node', 'dsh', 'dshProfile', 'forward'].map((id) => '<option value="' + id + '"' + (cu.component === id ? ' selected' : '') + '>' + esc(id) + '</option>').join('') + '</select>', '先备份配置，再删除组件文件。', 'componentUninstallSelectField') +
      '<label class="chk"><input type="checkbox" id="componentKeepData" ' + (cu.keepData ? 'checked' : '') + '><span>保留数据文件（配置/账本/状态）</span></label>' +
      '<div class="actions">' + btn('componentUninstallPreview', '预览组件卸载', 'ghost') + btn('componentUninstallApply', '确认卸载该组件', 'danger') + '</div>' +
      (cu.preview ? '<div class="notice">将删除 ' + cu.preview.remove.filter((r) => r.exists).length + ' 项；保留 ' + cu.preview.keep.filter((k) => k.exists && k.willKeep).length + ' 项；先备份 ' + cu.preview.backup.filter((b) => b.exists).length + ' 项。</div>' : '') +
      (cu.result ? '<div class="notice ' + (cu.result.ok ? 'ok' : 'err') + '">' + esc(cu.result.message) + '</div>' : '') +
      '</div>' +
      '</div>' +
      card('日志查看与搜索', '<div class="inline"><input type="text" id="logFilter" value="' + esc(S.logFilter) + '" placeholder="搜索日志关键字…">' + btn('copyLog', '复制', 'ghost sm') + btn('clearLog', '清空视图', 'ghost sm') + '</div><div class="logbox" id="instLogData" style="max-height:320px"></div>') +
      card('卸载 / 回滚 <span class="tag">危险操作</span>', '<div class="notice warn">先备份，再预览，最后才允许确认删除；只处理安装目录内文件。</div>' +
        '<div class="actions">' + btn('previewUninstall', '② 预览删除', 'ghost') + '<button class="btn danger" id="doUninstall"' + (S.uninstallPreview && S.uninstallPreview.safe && S.confirmUninstall ? '' : ' disabled') + '>③ 彻底卸载（需二次确认）</button></div>' +
        (S.uninstallPreview ? '<div class="notice ' + (S.uninstallPreview.safe ? 'ok' : 'err') + '">将删除 ' + S.uninstallPreview.fileCount + ' 个文件，目录外 ' + S.uninstallPreview.outsideCount + ' 个。</div>' + detail('预览文件清单（前 200 个）', '<div class="logbox">' + esc((S.uninstallPreview.files || []).join('\n')) + '</div>') : '') +
        (S.uninstallPreview && S.uninstallPreview.safe && !S.confirmUninstall ? '<label class="chk"><input type="checkbox" id="confirmChk"><span>我确认已备份，且要删除上面这些文件</span></label>' : '') +
        '<div id="uninstallResult"></div>');
  }

  // ---------- 控制台事件 ----------
  async function loadConsoleData(key) {
    if (key === 'overview') {
      S.tasksStatus = await call('tasks:status').catch(() => ({ ok: false, message: '读取失败' }));
      const a = await call('autostart:get').catch(() => ({ ok: false }));
      S.autostart = a && a.ok ? a : { openAtLogin: false };
      S.orchestration = await call('orchestration:status').catch(() => []);
    }
    if (key === 'features' || key === 'voice' || key === 'qzone' || key === 'image' || key === 'chat' || key === 'model') await ensureSettings(['bridge', 'contextCompact', 'imageGate', 'voice', 'song', 'roleCard', 'statePoints', 'statePool', 'qzoneLedgers'], false);
    if (key === 'data') {
      S.backups = await call('settings:backups').catch(() => []);
      S.tasksStatus = await call('tasks:status').catch(() => ({ ok: false, message: '读取失败' }));
    }
    if (key === 'featureLoad') {
      S.featureStatus = await call('features:status').catch(() => ({}));
    }
    if (key === 'market') {
      const r = await call('market:catalog').catch(() => null);
      if (r && r.ok) S.market.catalog = r.catalog;
      S.market.installed = await call('market:installed').catch(() => []);
    }
    if (key === 'pmarket') {
      const r = await call('pmarket:catalog').catch(() => null);
      if (r && r.ok) S.pmarket.catalog = r.catalog;
      S.pmarket.installed = await call('pmarket:installed').catch(() => []);
    }
    if (key === 'migration') {
      // nothing auto-loaded; preview is explicit (no writes before user asks)
    }
    if (key === 'diagnostic') {
      // nothing auto-loaded; preview is explicit (no writes before user asks)
    }
    if (key === 'update') {
      const cfg = await call('update:config').catch(() => null);
      if (cfg && cfg.ok) S.update.config = cfg.config;
      const curMeta = await call('update:current').catch(() => null);
      if (curMeta) { S.update.appVersion = curMeta.appVersion; S.update.build = curMeta.build; S.update.installedVersion = curMeta.current && curMeta.current.version !== undefined ? curMeta.current.version : null; }
    }
    if (key === 'qzone' && !S.ledger.qzoneLedgers) {
      const r = await call('ledgers:read', 'qzone-ledgers.md').catch(() => ({ ok: false }));
      if (r.ok) S.ledger.qzoneLedgers = r.text;
    }
  }
  let lastLoadedPage = '';
  function bindConsole(key) {
    if (key === 'data' && !S.ledger.qzoneLedgers) {
      call('ledgers:read', 'qzone-ledgers.md').then((r) => { if (r && r.ok) S.ledger.qzoneLedgers = r.text; }).catch(() => {});
    }
    if (lastLoadedPage !== key) {
      lastLoadedPage = key;
      loadConsoleData(key).then(() => { if (S.page === key) render(); }).catch(() => {});
    }
    if (key === 'data') renderLogsOnly();
    const handlers = {
      healthBtn: runProbe, qHealth: () => setPage('overview'),
      startRun: async () => { const r = await call('start:run'); S.started = !!(r && r.started); toast(r && r.message || '已发出启动指令', 'ok'); render(); },
      startStop: async () => { const r = await call('start:stop'); S.started = false; toast(r && r.message || '已发出停止指令'); render(); },
      startRestart: async () => { const r = await call('start:restart'); S.started = true; toast(r && r.message || '已发出重启指令', 'ok'); render(); },
      tasksRefresh: async () => { S.tasksStatus = await call('tasks:status').catch(() => ({ ok: false, message: '读取失败' })); render(); },
      tasksSandboxTest: runTasksSandboxTest,
      componentUninstallPreview: previewComponentUninstall,
      componentUninstallApply: applyComponentUninstall,
      autostartSwitch: null, crashSwitch: null,
      qExport: exportDiag, exportLog: exportDiag,
      qBackup: createBackup, createBackup: createBackup,
      qLog: () => setPage('data'),
      refreshBackups: async () => { S.backups = await call('settings:backups').catch(() => []); renderPage('data'); },
      copyLog: copyLogs, clearLog: () => { S.logs = []; renderPage('data'); },
      repairComponents: async () => { const r = await call('install:components', []).catch(() => []); toast(Array.isArray(r) && r.length ? '组件修复已完成' : '组件修复失败', Array.isArray(r) && r.length ? 'ok' : 'err'); },
      rotateToken: rotateToken,
      previewUninstall: previewUninstall, doUninstall: applyUninstall,
      roleSave: saveRole, roleRestore: restoreRole, roleBrowse: browseRoles,
      chatSave: saveChat, delaySave: saveDelay, compactSave: saveCompact,
      modelSave: saveModel, fetchModels: fetchModelsAction, testConnection: testConnectionAction, snowSave: saveSnow,
      modelEye: () => { S.showKey = !S.showKey; renderPage('model'); }, snowEye: () => { S.showSnowToken = !S.showSnowToken; renderPage('model'); },
      pointsView: viewPoints, poolView: viewPool,
      webSave: saveWebSearch, slangSave: saveSlang, stickerSave: saveSticker, mindSave: saveMindDiary,
      voiceSave: saveVoice, voicePreview: previewVoice, ttsSave: saveTts, songSave: saveSong,
      imageSave: saveImageGate,
      qzoneRead: readQzone, qzoneSave: saveQzone, qzoneRestore: restoreQzone,
      featRefresh: async () => { S.featureStatus = await call('features:status').catch(() => ({})); renderPage('featureLoad'); },
      mkRefresh: async () => { const r = await call('market:catalog').catch(() => null); if (r && r.ok) S.market.catalog = r.catalog; renderPage('market'); },
      mkUpdate: async () => {
        const r = await call('market:update', { url: '' }).catch(() => ({ ok: false, message: '未配置远端源' }));
        toast(r.ok ? '目录已更新（' + r.entryCount + ' 条）' : '远端更新失败，使用本地缓存（' + (r.message || '') + '）', r.ok ? 'ok' : 'warn');
        const rr = await call('market:catalog').catch(() => null);
        if (rr && rr.ok) S.market.catalog = rr.catalog;
        renderPage('market');
      },
      // ---------- v0.5.0 personality market bindings ----------
      pmRefresh: async () => {
        const r = await call('pmarket:catalog').catch(() => null);
        if (r && r.ok) S.pmarket.catalog = r.catalog;
        S.pmarket.installed = await call('pmarket:installed').catch(() => []);
        renderPage('pmarket');
      },
      pmUpdate: async () => {
        const r = await call('pmarket:update', { url: '' }).catch(() => ({ ok: false, message: '未配置远端源' }));
        toast(r.ok ? '目录已更新（' + r.entryCount + ' 条，远端日期 ' + (r.updatedAt || '未知') + '）'
          : '远端更新失败，继续用本地缓存（目录日期不变）：' + (r.message || ''), r.ok ? 'ok' : 'warn');
        const rr = await call('pmarket:catalog').catch(() => null);
        if (rr && rr.ok) S.pmarket.catalog = rr.catalog;
        renderPage('pmarket');
      },
      // ---------- v0.6.0 migration + diagnostic bindings ----------
      migPreview: async () => {
        S.migration.preview = await call('migration:preview-export').catch((e) => ({ ok: false, message: e.message }));
        if (!S.migration.preview.ok) { toast('收集清单失败：' + S.migration.preview.message, 'err'); S.migration.preview = null; }
        renderPage('migration');
      },
      migExport: async () => {
        const password = val('migPassword');
        S.migration.busy = true; renderPage('migration');
        const r = await call('migration:export', { password }).catch((e) => ({ ok: false, message: e.message }));
        S.migration.busy = false;
        S.migration.msg = { kind: 'export', ok: !!r.ok, text: r.ok ? r.message + ' → ' + r.file : (r.message || '导出失败') };
        if (r.ok) toast('迁移包已导出' + (r.encrypted ? '（加密）' : ''), 'ok');
        renderPage('migration');
      },
      migImportPreview: async () => {
        const file = val('migImportFile').trim();
        const r = await call('migration:preview-import', { file, password: val('migImportPassword') }).catch((e) => ({ ok: false, message: e.message }));
        S.migration.importFile = file;
        S.migration.importPreview = r;
        if (!r.ok) toast(r.message || '包读不出来', 'err');
        renderPage('migration');
      },
      migImport: async () => {
        const file = val('migImportFile').trim();
        const target = val('migImportTarget').trim();
        if (!file) { toast('先填迁移包文件路径', 'err'); return; }
        if (!target) { toast('先填目标安装目录', 'err'); return; }
        if (!window.confirm('确认导入到 ' + target + '？目标目录里已有的同名配置会先备份到它的 backups/ 再覆盖。')) return;
        S.migration.busy = true; renderPage('migration');
        const r = await call('migration:import', { file, password: val('migImportPassword'), targetDir: target }).catch((e) => ({ ok: false, message: e.message }));
        S.migration.busy = false;
        S.migration.importResult = r;
        toast(r.ok ? '导入完成，逐项回读核验一致' : '导入失败：' + (r.message || ''), r.ok ? 'ok' : 'err');
        renderPage('migration');
      },
      migSelfcheck: async () => {
        const file = val('migImportFile').trim();
        const target = val('migImportTarget').trim() || S.installDir;
        const r = await call('migration:selfcheck', { file, targetDir: target }).catch((e) => ({ ok: false, message: e.message }));
        S.migration.selfcheckResult = r;
        toast(r.ok ? '导入后自检 PASS' : '自检有不一致项', r.ok ? 'ok' : 'err');
        renderPage('migration');
      },
      diagPreview: async () => {
        S.diag.preview = await call('diag:preview').catch((e) => ({ ok: false, message: e.message }));
        if (!S.diag.preview.ok) { toast('预览失败：' + S.diag.preview.message, 'err'); S.diag.preview = null; }
        renderPage('diagnostic');
      },
      diagGenerate: async () => {
        S.diag.busy = true; renderPage('diagnostic');
        const r = await call('diag:generate', {}).catch((e) => ({ ok: false, message: e.message }));
        S.diag.busy = false;
        S.diag.result = r;
        if (r.ok) toast('诊断包已生成（敏感字段已打码）', 'ok');
        renderPage('diagnostic');
      },
      // ---------- v0.4.0 update bindings ----------
      updSaveSrc: async () => {
        const order = (val('updRouteOrder') || 'domestic,overseas').split(',');
        const payload = {
          routes: { domestic: val('updSrcDomestic').trim(), overseas: val('updSrcOverseas').trim() },
          routeOrder: order,
        };
        const r = await call('update:config-set', payload).catch((e) => ({ ok: false, message: e.message }));
        S.update.msg.save = r;
        if (r && r.ok) S.update.config = r.config;
        toast(r.ok ? '更新源已保存并回读一致' : '保存失败：' + (r.message || '未知'), r.ok ? 'ok' : 'err');
        renderPage('update');
      },
      updSelftest: async () => {
        const r = await call('update:sandbox-selftest').catch((e) => ({ ok: false, message: e.message }));
        S.update.selftest = r;
        toast(r.ok ? '沙盒更新链路自检 PASS' : '沙盒自检有失败项，看页面结果', r.ok ? 'ok' : 'err');
        renderPage('update');
      },
      updCheck: async () => {
        S.update.busy = true; renderPage('update');
        const r = await call('update:check', {}).catch((e) => ({ ok: false, message: e.message }));
        S.update.busy = false;
        S.update.check = r;
        S.update.msg.download = null; S.update.msg.apply = null;
        toast(r.ok ? (r.updateAvailable ? '发现新版本 v' + r.manifestVersion : r.message) : r.message, r.ok ? (r.updateAvailable ? 'ok' : '') : 'err');
        renderPage('update');
      },
      updCurrent: async () => {
        const r = await call('update:current').catch(() => null);
        if (r) { S.update.appVersion = r.appVersion; S.update.build = r.build; S.update.installedVersion = r.current ? r.current.version : null; toast('本机版本：v' + r.appVersion + (r.current ? ' · 已升级记录：v' + r.current.version : ' · 无升级记录')); }
        renderPage('update');
      },
      updDownload: async () => {
        const chk = S.update.check;
        if (!chk || !chk.manifest) return;
        S.update.busy = true; renderPage('update');
        const results = [];
        let allOk = true;
        for (const f of chk.manifest.files) {
          const r = await call('update:download', { manifestFile: f }).catch((e) => ({ ok: false, message: e.message }));
          results.push(r);
          if (!r.ok) { allOk = false; break; }
        }
        S.update.busy = false;
        S.update.msg.download = { ok: allOk, message: allOk
          ? '全部产物下载并校验通过（' + results.map((x) => x.name || '').filter(Boolean).length + ' 个文件，SHA-256 与清单一致）'
          : (results[results.length - 1] || {}).message || '下载失败' };
        renderPage('update');
      },
      updApply: async () => {
        const chk = S.update.check;
        if (!chk || !chk.manifest) return;
        if (!window.confirm('确认升级到 v' + chk.manifestVersion + '？升级期间不会动你的配置；失败会自动回滚。')) return;
        S.update.busy = true; renderPage('update');
        const r = await call('update:apply', { manifest: chk.manifest }).catch((e) => ({ ok: false, message: e.message, rolledBack: true }));
        S.update.busy = false;
        S.update.msg.apply = r;
        if (r.ok) { S.update.installedVersion = r.version; toast('已升级到 v' + r.version, 'ok'); }
        else toast(r.rolledBack ? '升级失败，已回滚，旧版本完好' : '升级失败', 'err');
        renderPage('update');
      },
      updRollback: async () => {
        if (!window.confirm('确认回退到上一版？当前版本记录会被旧版本记录替换。')) return;
        const r = await call('update:rollback').catch((e) => ({ ok: false, message: e.message }));
        S.update.msg.rollback = r;
        toast(r.ok ? (r.message || '已回退') : '回退失败：' + (r.message || ''), r.ok ? 'ok' : 'err');
        renderPage('update');
      },
    };
    Object.entries(handlers).forEach(([id, fn]) => {
      if (!fn) return;
      const el = qs(id);
      if (el) el.addEventListener('click', fn);
    });
    const auto = qs('autostartSwitch');
    if (auto) auto.addEventListener('change', async (e) => {
      const r = await call('autostart:set', e.target.checked).catch(() => ({ ok: false }));
      toast(r.ok ? EFFECTIVE.immediate : '开机自启设置失败，配置未改动', r.ok ? 'ok' : 'err');
      if (!r.ok) e.target.checked = !e.target.checked;
      else S.autostart = { openAtLogin: e.target.checked };
    });
    const crash = qs('crashSwitch');
    if (crash) crash.addEventListener('change', async (e) => {
      await call('config:set', { autoRestart: e.target.checked });
      toast(EFFECTIVE.restart, 'ok');
    });
    const watchdog = qs('watchdogSwitch');
    const revive = qs('reviveSwitch');
    const tasksChanged = async () => {
      const cfg = (S.tasksStatus && S.tasksStatus.configured) || {};
      const payload = { autostart: !!cfg.autostart, watchdog: !!(watchdog && watchdog.checked), revive: !!(revive && revive.checked) };
      const r = await call('tasks:set', payload).catch(() => ({ ok: false }));
      toast(r.ok ? '计划任务状态已按勾选更新' : '计划任务设置失败', r.ok ? 'ok' : 'err');
      S.tasksStatus = await call('tasks:status').catch(() => ({ ok: false, message: '读取失败' }));
      render();
    };
    if (watchdog) watchdog.addEventListener('change', tasksChanged);
    if (revive) revive.addEventListener('change', tasksChanged);
    const cuSelect = qs('componentUninstallSelect');
    const cuKeep = qs('componentKeepData');
    if (cuSelect) cuSelect.addEventListener('change', (e) => { S.componentUninstall.component = e.target.value; renderPage('data'); });
    if (cuKeep) cuKeep.addEventListener('change', (e) => { S.componentUninstall.keepData = e.target.checked; renderPage('data'); });
    const logFilter = qs('logFilter');
    if (logFilter) logFilter.addEventListener('input', (e) => { S.logFilter = e.target.value; renderLogsOnly(); });
    const confirmChk = qs('confirmChk');
    if (confirmChk) confirmChk.addEventListener('change', (e) => { S.confirmUninstall = e.target.checked; renderPage('data'); });
    $$('[data-restore-file]').forEach((el) => el.addEventListener('click', () => openBackupRestore(inferKeyFromFile(el.dataset.restoreFile), el.dataset.restoreFile)));
    // v0.3.1 feature-load bindings
    Object.keys(S.featureStatus || {}).forEach((id) => {
      const loadBtn = qs('featLoad-' + id);
      if (loadBtn) loadBtn.addEventListener('click', async () => {
        S.featureLoadBusy[id] = true; renderPage('featureLoad');
        const r = await call('features:load', { id }).catch(() => ({ ok: false, message: '加载失败' }));
        S.featureLoadBusy[id] = false;
        S.featureStatus = await call('features:status').catch(() => ({}));
        const box = qs('featMsg-' + id);
        if (box) box.innerHTML = '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">' + esc(r.ok ? '加载完成（配置已写盘并回读）' : r.message) + '</div>';
        renderPage('featureLoad');
      });
      const offBtn = qs('featOff-' + id);
      if (offBtn) offBtn.addEventListener('click', async () => {
        const keep = !!(qs('featKeep-' + id) && qs('featKeep-' + id).checked);
        if (!window.confirm('确认卸载功能「' + id + '」？核心栈不受影响。' + (keep ? '（保留数据）' : ''))) return;
        const r = await call('features:uninstall', { id, keepData: keep }).catch(() => ({ ok: false, message: '卸载失败' }));
        S.featureStatus = await call('features:status').catch(() => ({}));
        const box = qs('featMsg-' + id);
        if (box) box.innerHTML = '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">' + esc(r.ok ? (keep ? '已卸载，数据保留' : '已卸载（含数据）') : r.message) + '</div>';
        renderPage('featureLoad');
      });
    });
    // v0.5.0 personality market per-entry bindings + filters
    (S.pmarket.catalog ? S.pmarket.catalog.entries : []).forEach((e) => {
      const mk = (suffix, kind, confirmText) => {
        const b = qs(suffix + e.id);
        if (!b) return;
        b.addEventListener('click', async () => {
          if (confirmText && !window.confirm(confirmText(e))) return;
          S.pmarket.busy[e.id] = kind; renderPage('pmarket');
          const r = await call('pmarket:' + kind, { id: e.id }).catch((err) => ({ ok: false, message: err.message }));
          S.pmarket.busy[e.id] = false;
          S.pmarket.msg[e.id] = {
            ok: !!r.ok,
            text: r.ok ? (r.message || '操作完成（盘态已回读核验）')
              : (r.refusals && r.refusals.length ? '不能加载：' + r.refusals.join(' ') : (r.message || '操作失败')),
          };
          S.pmarket.installed = await call('pmarket:installed').catch(() => []);
          renderPage('pmarket');
        });
      };
      mk('pmLoad-', 'load');
      mk('pmDisable-', 'disable', (x) => '确认停用「' + x.name + '」？文件保留，只是不再生效（盘态可回读）。');
      mk('pmUninstall-', 'uninstall', (x) => '确认卸载「' + x.name + '」？会删除它的文件并核验无残留。');
    });
    const pft = qs('pmFilterType');
    if (pft) pft.addEventListener('change', () => { S.pmarket.filter.type = pft.value; renderPage('pmarket'); });
    const pfq = qs('pmFilterQuery');
    if (pfq) pfq.addEventListener('input', debounce(() => { S.pmarket.filter.query = pfq.value.trim(); renderPage('pmarket'); }, 300));
    // v0.3.1 market bindings
    const mkSel = (id) => qs('mkRoute-' + id);
    (S.market.catalog ? S.market.catalog.entries : []).forEach((e) => {
      const dl = qs('mkDl-' + e.id);
      if (dl) dl.addEventListener('click', async () => {
        const sel = mkSel(e.id);
        const route = sel ? sel.value : 'domestic';
        const routes = route === 'auto' ? ['domestic', 'overseas'] : [route];
        S.market.busy[e.id] = true; renderPage('market');
        const r = await call('market:download', { id: e.id, routes }).catch(() => ({ ok: false, message: '下载失败' }));
        S.market.busy[e.id] = false;
        const box = qs('mkMsg-' + e.id);
        if (box) box.innerHTML = r.ok
          ? '<div class="notice ok"><span class="ic">✓</span><span>下载完成（' + esc(r.route) + ' 路，' + r.bytes + ' 字节' + (r.sha256Verified === true ? '，SHA-256 校验一致' : r.sha256Verified === false ? '，<b>哈希不一致，已拒绝</b>' : '，无官方哈希可比对') + '）</span></div>'
          : '<div class="notice err"><span class="ic">✕</span><span>' + esc(r.message) + '</span></div>';
        renderPage('market');
      });
      const ld = qs('mkLoad-' + e.id);
      if (ld) ld.addEventListener('click', async () => {
        const r = await call('market:load', { id: e.id, file: '' }).catch(() => ({ ok: false, message: '加载失败' }));
        const box = qs('mkMsg-' + e.id);
        if (box) box.innerHTML = '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">' + esc(r.ok ? '已加载并切换当前音色（配置回读一致）' : r.message) + '</div>';
      });
      const off = qs('mkOff-' + e.id);
      if (off) off.addEventListener('click', async () => {
        const keep = window.confirm('卸载模型时保留配置吗？（确定=保留配置，取消=连配置一起清）');
        const r = await call('market:uninstall', { id: e.id, keepConfig: keep }).catch(() => ({ ok: false, message: '卸载失败' }));
        const box = qs('mkMsg-' + e.id);
        if (box) box.innerHTML = '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">' + esc(r.message) + '</div>';
      });
    });
    const ft = qs('mkFilterType');
    if (ft) ft.addEventListener('change', async () => { S.market.filter.type = ft.value; await applyMarketFilter(); });
    const fl = qs('mkFilterLang');
    if (fl) fl.addEventListener('change', async () => { S.market.filter.language = fl.value; await applyMarketFilter(); });
    const fsz = qs('mkFilterSize');
    if (fsz) fsz.addEventListener('change', async () => { S.market.filter.maxSizeMB = fsz.value; await applyMarketFilter(); });
    const fcm = qs('mkFilterCommercial');
    if (fcm) fcm.addEventListener('change', async () => { S.market.filter.commercialOnly = !!fcm.value; await applyMarketFilter(); });
    $$('[data-open]').forEach((el) => el.addEventListener('click', async (ev) => {
      ev.preventDefault();
      const url = el.dataset.open;
      if (url) await call('shell:open', url).catch(() => {});
    }));
  }
  async function applyMarketFilter() {
    const f = S.market.filter;
    const r = await call('market:filter', { filter: { type: f.type || undefined, language: f.language || undefined, maxSizeMB: f.maxSizeMB ? Number(f.maxSizeMB) : undefined } }).catch(() => null);
    if (r && r.ok && S.market.catalog) {
      // keep full catalog; just re-render (server filter used for verification)
    }
    renderPage('market');
  }
  function inferKeyFromFile(file) {
    const hit = Object.keys((S.settingsList && S.settingsList.specs) || {}).find((k) => String(file).includes(k + '-'));
    return hit || 'bridge';
  }
  function renderLogsOnly() {
    const box = qs('instLogData') || qs('instLogConsole');
    if (!box) return;
    const kw = (S.logFilter || '').toLowerCase();
    const lines = S.logs.filter((l) => !kw || String(l).toLowerCase().includes(kw));
    box.textContent = lines.slice(-300).join('\n') || '（暂无日志）';
    box.scrollTop = box.scrollHeight;
  }
  async function exportDiag() {
    const r = await call('log:export', null).catch(() => ({ ok: false }));
    const msg = r.ok ? ('诊断包已导出：' + r.file) : '导出失败';
    toast(msg, r.ok ? 'ok' : 'err');
    const box = $('#diagMsg'); if (box) box.innerHTML = '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">' + esc(msg) + '</div>';
  }
  async function createBackup() {
    const r = await call('backup:create').catch(() => ({ ok: false }));
    toast(r.ok ? '备份已创建' : '备份失败', r.ok ? 'ok' : 'err');
    if (S.page === 'data') { S.backups = await call('settings:backups').catch(() => []); renderPage('data'); }
  }
  async function copyLogs() {
    try { await navigator.clipboard.writeText(S.logs.join('\n')); toast('日志已复制', 'ok'); }
    catch (_) { toast('复制失败，请手动选中'); }
  }
  async function rotateToken() {
    if (!window.confirm('确认轮换 token？旧 token 会留备份，桥需要重启后生效。')) return;
    const r = await call('tokens:rotate').catch(() => ({ ok: false }));
    toast(r.ok ? 'token 已轮换，重启桥后生效' : 'token 轮换失败', r.ok ? 'ok' : 'err');
  }
  async function previewUninstall() {
    S.uninstallPreview = await call('uninstall:preview').catch(() => null);
    S.confirmUninstall = false;
    renderPage('data');
  }
  async function applyUninstall() {
    if (!S.uninstallPreview || !S.uninstallPreview.safe || !S.confirmUninstall) { toast('请先预览并勾选确认', 'err'); return; }
    const r = await call('uninstall:apply').catch(() => ({ ok: false, message: '失败' }));
    const box = $('#uninstallResult'); if (box) box.innerHTML = '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">' + esc(r.message) + '</div>';
    S.uninstallPreview = null; S.confirmUninstall = false;
  }
  async function runTasksSandboxTest() {
    const r = await call('tasks:sandbox-test').catch(() => ({ ok: false, message: '自检失败' }));
    toast(r.ok ? '计划任务注册→存在→注销→消失，全链路通过' : '计划任务自检失败', r.ok ? 'ok' : 'err');
    const box = $('#uninstallResult');
    if (box) box.innerHTML += '<div class="notice ' + (r.ok ? 'ok' : 'err') + '">计划任务沙盒自检：' + esc(r.ok ? 'PASS' : (r.message || 'FAIL')) + '</div>';
  }
  async function previewComponentUninstall() {
    const cu = S.componentUninstall;
    cu.preview = await call('uninstall:component-preview', { component: cu.component, keepData: cu.keepData }).catch(() => null);
    cu.result = null;
    renderPage('data');
  }
  async function applyComponentUninstall() {
    const cu = S.componentUninstall;
    if (!cu.preview || !cu.preview.safe) { toast('请先预览组件卸载', 'err'); return; }
    if (!window.confirm('确认卸载组件 ' + cu.component + '？配置会先备份，数据按勾选项处理。')) return;
    cu.result = await call('uninstall:component-apply', { component: cu.component, keepData: cu.keepData }).catch(() => ({ ok: false, message: '卸载失败' }));
    toast(cu.result.ok ? '组件已卸载并核验' : '组件卸载失败', cu.result.ok ? 'ok' : 'err');
    renderPage('data');
  }
  async function saveRole() {
    const v = qs('roleCardText').value;
    const r = await saveSetting('roleCard', v, { asValue: true, effective: 'restart', message: '角色卡' + EFFECTIVE.restart });
    if (r !== null) S.settings.roleCard = r;
  }
  async function restoreRole() {
    await readSetting('roleCard', true);
    const el = qs('roleCardText'); if (el) el.value = typeof S.settings.roleCard === 'string' ? S.settings.roleCard : '';
    toast('已恢复上次保存的内容');
  }
  async function browseRoles() {
    const r = await call('roles:list').catch(() => ({ ok: false }));
    const box = $('#roleFiles');
    if (box) box.innerHTML = r.ok ? ('角色卡文件：' + esc((r.files || []).join('、') || '（无）')) : '读取失败';
  }
  async function saveChat() {
    await savePath('bridge', 'ownerQQ', val('ownerQQ'), 'restart', '主人 QQ ');
    await savePath('bridge', 'trustPrivate', parseList(val('trustPrivate')), 'restart', '信任名单 ');
    await savePath('bridge', 'allow.private', parseList(val('allowPrivate')), 'restart', '允许私聊 ');
    await savePath('bridge', 'deny.private', parseList(val('denyPrivate')), 'restart', '拒绝私聊 ');
    await savePath('bridge', 'allow.groups', parseList(val('allowGroups')), 'restart', '允许群聊 ');
    await savePath('bridge', 'deny.groups', parseList(val('denyGroups')), 'restart', '拒绝群聊 ');
    await savePath('bridge', 'allowAllWhenEmpty', checked('allowAllWhenEmpty'), 'restart', '空名单策略 ');
  }
  async function saveDelay() {
    await savePath('bridge', 'sendDelayMs', num(val('sendDelayMs'), 300), 'restart', '回复延迟 ');
    await savePath('bridge', 'socialV2.send.gapBaseMs', num(val('gapBaseMs'), 800), 'restart', '分条间隔 ');
  }
  async function saveCompact() {
    await saveSetting('contextCompact', {
      enabled: checked('compactEnabled'),
      triggerTurns: num(val('compactTriggerTurns'), 40),
      recentKeep: num(val('compactRecentKeep'), 10),
      summaryMaxChars: num(val('compactSummaryMaxChars'), 2400),
    }, { effective: 'restart' });
  }
  async function saveModel() {
    const patch = {
      provider: val('provider'), apiBaseUrl: val('apiBaseUrl'), model: val('modelText'),
      visionModel: val('visionModel'), fallbackModel: val('fallbackModel'),
      reasoningEffort: val('reasoningEffort'), fallbackCooldownMs: num(val('fallbackCooldownMs'), 3600000),
      apiKey: val('modelApiKey'),
    };
    await savePath('bridge', 'dsh', patch, 'restart', '模型配置 ');
    S.apiKey = patch.apiKey; S.model = patch.model;
  }
  async function fetchModelsAction() {
    const key = val('modelApiKey') || S.apiKey;
    if (!key) { toast('先填 API Key 再获取模型', 'err'); return; }
    S.previewModels = await call('api:models', key).catch((e) => ({ ok: false, message: e.message }));
    renderPage('model');
  }
  async function testConnectionAction() {
    const key = val('modelApiKey') || S.apiKey;
    const model = val('modelText') || S.model;
    if (!key) { toast('先填 API Key', 'err'); return; }
    S.testConnection = await call('api:test', { apiKey: key, model }).catch((e) => ({ ok: false, message: e.message }));
    if (S.testConnection.ok) toast('连接成功', 'ok'); else toast('连接失败：' + HUMAN_ERROR(S.testConnection.message), 'err');
    renderPage('model');
  }
  async function saveSnow() {
    await savePath('bridge', 'snowluma', { wsUrl: val('snowWsUrl'), httpUrl: val('snowHttpUrl'), accessToken: val('snowAccessToken') }, 'restart', 'SnowLuma 连接 ');
  }
  async function viewPoints() {
    const box = $('#pointsViewBox'); if (!box) return;
    box.innerHTML = '<pre class="code-block">' + esc(JSON.stringify(S.settings.statePoints || {}, null, 2)) + '</pre>';
  }
  async function viewPool() {
    const box = $('#poolViewBox'); if (!box) return;
    box.innerHTML = '<pre class="code-block">' + esc(JSON.stringify(S.settings.statePool || {}, null, 2)) + '</pre>';
  }
  async function saveWebSearch() {
    await savePath('bridge', 'webSearch', {
      provider: val('webProvider'), baseURL: val('webBaseURL'), model: val('webModel'),
      maxUses: num(val('webMaxUses'), 5), timeoutMs: num(val('webTimeoutMs'), 35000),
    }, 'restart', '联网搜索 ');
  }
  async function saveSlang() {
    await savePath('bridge', 'slang', { enabled: checked('slangEnabled'), extractMinMessages: num(val('slangMin'), 10), extractCooldownMs: num(val('slangCooldown'), 300000) }, 'restart', '黑话设置 ');
  }
  async function saveSticker() {
    await savePath('bridge', 'socialV2.sticker', { enabled: checked('stickerEnabled'), maxListCount: num(val('stickerMax'), 100) }, 'restart', '表情包设置 ');
  }
  async function saveMindDiary() {
    await savePath('bridge', 'socialV2.mind', { enabled: checked('mindEnabled') }, 'restart', '心智设置 ');
    await savePath('bridge', 'socialV2.diary', { enabled: checked('diaryEnabled'), maxChars: num(val('diaryMaxChars'), 300), dailyCap: num(val('diaryDailyCap'), 3) }, 'restart', '日记设置 ');
  }
  async function saveVoice() {
    const v = await saveSetting('voice', { task: val('voiceTask'), voice: val('voiceVoice') }, { effective: 'restart' });
    if (v !== null) S.settings.voice = v;
  }
  async function previewVoice() {
    const voice = (S.selfcheck || []).find((r) => r.id === 'voice');
    const box = $('#voicePreviewMsg'); if (!box) return;
    if (!voice || levelClass(voice.level) !== 'ok') {
      box.innerHTML = '<div class="notice warn">未检测到语音后端，不会假装发声。请先保存 task / voice 并重新健康检查。</div>';
      return;
    }
    box.innerHTML = '<div class="notice ok">后端配置存在：' + esc(voice.detail) + '。试听由真实语音工具链执行，本安装器不模拟声音。</div>';
  }
  async function saveTts() {
    await savePath('bridge', 'socialV2.voice.tts', {
      enabled: checked('ttsEnabled'), baseUrl: val('ttsBaseUrl'), promptText: val('ttsPromptText'),
      maxChars: num(val('ttsMaxChars'), 120), timeoutMs: num(val('ttsTimeoutMs'), 180000),
    }, 'restart', 'TTS 参数 ');
  }
  async function saveSong() {
    await saveSetting('song', {
      sing: { with_backing: checked('songWithBacking'), leading_silence_ratio: num(val('songLeadingSilence'), 0.05), min_source_seconds: num(val('songMinSourceSeconds'), 90) },
      pitch: { strategy: val('songPitchStrategy') },
    }, { effective: 'restart' });
  }
  async function saveImageGate() {
    await saveSetting('imageGate', {
      enabled: checked('imageEnabled'), diagnostic: checked('imageDiagnostic'),
      perConvDaily: num(val('imagePerConvDaily'), 3), globalDaily: num(val('imageGlobalDaily'), 10),
      poolFloor: num(val('imagePoolFloor'), 150), balanceUrl: val('imageBalanceUrl'),
    }, { effective: 'restart' });
  }
  async function readQzone() {
    const r = await call('ledgers:read', 'qzone-ledgers.md').catch((e) => ({ ok: false, message: e.message }));
    const box = $('#qzoneLedgerBox');
    if (box) box.innerHTML = r.ok ? '<pre class="code-block">' + esc(r.text) + '</pre>' : '<div class="notice err">' + esc(HUMAN_ERROR(r.message)) + '</div>';
    if (r.ok) S.ledger.qzoneLedgers = r.text;
  }
  async function saveQzone() {
    const v = qs('qzoneText').value;
    const r = await saveSetting('qzoneLedgers', v, { asValue: true, effective: 'restart', message: '账本格式' + EFFECTIVE.restart });
    if (r !== null) S.ledger.qzoneLedgers = r;
  }
  async function restoreQzone() {
    await readSetting('qzoneLedgers', true);
    const el = qs('qzoneText'); if (el) el.value = typeof S.settings.qzoneLedgers === 'string' ? S.settings.qzoneLedgers : '';
    toast('已恢复上次保存的内容');
  }

  // ---------- 稳定 API ----------
  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-page]') : null;
    if (el && el.dataset.page) setPage(el.dataset.page);

  });
  qs('btnConsole').addEventListener('click', () => goto('console'));

  window.__APP = {
    goto, setPage, render, state: S,
    snapshot: () => ({
      step: S.step, view: S.view, page: S.page,
      probeAt: S.probeAt, probe: S.selfcheck.map((r) => ({ id: r.id, name: r.name, ok: !!r.ok, level: r.level, detail: r.detail })),
      sandbox: S.sandbox, started: S.started,
    }),
  };
  init();
})();
