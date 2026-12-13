'use strict';
const { app, BrowserWindow, ipcMain, Tray, Menu, dialog, shell, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const https = require('node:https');
const AdmZip = require('adm-zip');

const paths = require('./core/paths');
const portsMod = require('./core/ports');
const configMod = require('./core/config');
const tokenMod = require('./core/token');
const logMod = require('./core/log');
const sourcesMod = require('./core/sources');
const settings = require('./core/settings');
const probe = require('./core/probe');
const registry = require('./core/registry');
const detect = require('./core/detect');
const download = require('./core/download');
const orchestratorMod = require('./core/orchestrator');
const tasksMod = require('./core/tasks');
const wiring = require('./core/wiring');
const uninstallMod = require('./core/uninstall');
const featuresMod = require('./core/features');
const watchdogMod = require('./core/watchdog');
const marketMod = require('./core/market');
const officialMod = require('./core/official');
const updateMod = require('./core/update');
const pmarketMod = require('./core/pmarket');
const migrationMod = require('./core/migration');
const diagnosticMod = require('./core/diagnostic');
const buildInfoMod = require('./core/build-info');

const logger = logMod.createLogger({ level: 'debug' });
const IS_SANDBOX = process.argv.includes('--sandbox') || process.env.QQBOT_SANDBOX === '1';
const ROOT = path.join(__dirname, '..');

const state = {
  mainWindow: null,
  tray: null,
  isSandbox: IS_SANDBOX,
  paths: null,
  config: null,
  tokenConfig: null,
  installLog: [],
  components: [],
  started: false,
  downloads: {},
  orchestrator: null,
  watchdog: null,
};

function layout() {
  if (IS_SANDBOX) {
    const s = paths.sandboxPaths(ROOT);
    state.paths = {
      dataDir: s.dataDir,
      installDir: s.installDir,
      ports: s.ports,
      payloadZip: path.join(ROOT, 'resources', 'payload', 'qqbot-share-pack.zip'),
    };
  } else {
    const installDir = paths.defaultInstallDir();
    state.paths = {
      dataDir: path.join(process.env.APPDATA || os.homedir(), 'QQBotInstaller'),
      installDir,
      ports: { onebot: 13101, bridge: 13102, dsh: 13103 },
      payloadZip: path.join(process.resourcesPath || path.join(ROOT, 'resources'), 'payload', 'qqbot-share-pack.zip'),
    };
  }
  paths.ensureDir(state.paths.dataDir);
  state.config = configMod.readJson(path.join(state.paths.dataDir, 'config.json'), null) || configMod.defaultConfig();
  state.config.advanced = Object.assign(
    { onebotPort: state.paths.ports.onebot, bridgePort: state.paths.ports.bridge, dshPort: state.paths.ports.dsh },
    state.config.advanced || {}
  );
  const tcPath = path.join(state.paths.dataDir, 'onebot-token.json');
  state.tokenConfig = configMod.readJson(tcPath, null);
  if (!state.tokenConfig || !tokenMod.isValidToken(state.tokenConfig.onebotToken)) {
    state.tokenConfig = tokenMod.makeTokenConfig();
    configMod.writeJson(tcPath, state.tokenConfig);
  }
}

function sendLog(line) {
  const safe = logMod.sanitize(String(line));
  state.installLog.push(safe);
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send('log:line', safe);
  }
}

function sendState() {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send('app:state', publicState());
  }
}

function publicState() {
  return {
    sandbox: IS_SANDBOX,
    wizardDone: !!state.config.wizardDone,
    started: state.started,
    paths: { dataDir: state.paths.dataDir, installDir: state.paths.installDir },
    build: buildInfoMod.buildInfo(),
  };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'QQ Bot 一键安装器 · 控制中心',
    backgroundColor: '#f5f7fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: true,
    },
  });
  state.mainWindow = win;
  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  win.on('closed', () => { state.mainWindow = null; });
  return win;
}

function createTray() {
  try {
    let icon = nativeImage.createEmpty();
    const candidates = [
      path.join(process.resourcesPath || '', 'tray.ico'),
      path.join(ROOT, 'resources', 'tray.ico'),
    ];
    for (const p of candidates) {
      if (p && fs.existsSync(p)) { icon = nativeImage.createFromPath(p); break; }
    }
    state.tray = new Tray(icon);
    const menu = Menu.buildFromTemplate([
      { label: '打开控制中心', click: () => { if (state.mainWindow) state.mainWindow.show(); else createWindow(); } },
      { label: '状态', click: () => { if (state.mainWindow) { state.mainWindow.show(); state.mainWindow.webContents.send('app:state', publicState()); } } },
      { type: 'separator' },
      { label: '退出', click: () => { app.isQuitting = true; app.quit(); } },
    ]);
    state.tray.setToolTip('QQ Bot 控制中心' + (IS_SANDBOX ? '（沙盒）' : ''));
    state.tray.setContextMenu(menu);
  } catch (e) {
    sendLog('托盘创建失败（不影响主界面）: ' + e.message);
  }
}

async function checkEnvironment() {
  const results = [];
  const add = (id, name, ok, level, detail) => results.push({ id, name, ok, level, detail });
  const isWin = process.platform === 'win32';
  const arch = process.arch;
  add('os', 'Windows 系统（64 位）', isWin && arch === 'x64', isWin && arch === 'x64' ? 'ok' : 'error',
    isWin ? '检测到 ' + os.release() + ' / ' + arch : '当前不是 Windows 系统');
  try {
    const drive = path.parse(state.paths.installDir).root || 'C:\\';
    const st = fs.statfsSync ? fs.statfsSync(drive) : null;
    let freeGB = null;
    if (st) freeGB = (st.bavail * st.bsize) / 1024 / 1024 / 1024;
    const ok = freeGB === null ? true : freeGB >= 3;
    add('disk', '磁盘剩余空间 ≥ 3 GB', ok, ok ? 'ok' : 'error',
      freeGB === null ? '无法读取磁盘空间（Windows 版本限制）' : '剩余 ' + freeGB.toFixed(1) + ' GB');
  } catch (e) {
    add('disk', '磁盘剩余空间 ≥ 3 GB', true, 'warn', '检测失败：' + e.message);
  }
  const memGB = os.totalmem() / 1024 / 1024 / 1024;
  const memOk = memGB >= 2;
  add('mem', '内存 ≥ 2 GB', memOk, memOk ? 'ok' : 'warn', '检测到 ' + memGB.toFixed(1) + ' GB');
  const netMirror = await httpProbe('https://registry.npmmirror.com/', 6000);
  add('net_mirror', '下载源可达', netMirror.ok, netMirror.ok ? 'ok' : 'warn',
    netMirror.ok ? '镜像源连接正常' : '下载源连不上，将使用随包离线包');
  const netApi = await httpProbe('https://api.deepseek.com/', 6000);
  add('net_api', 'DeepSeek API 可达', netApi.ok, netApi.ok ? 'ok' : 'warn',
    netApi.ok ? '网络通畅' : 'DeepSeek 接口连不上，稍后可重试');
  const qq = detectQQ();
  add('qq', 'QQ 已安装', qq.installed, qq.installed ? 'ok' : 'warn',
    qq.installed ? ('版本 ' + (qq.version || '未知')) : '没找到 QQ，请先安装 QQ 再扫码登录');
  const want = [state.config.advanced.onebotPort, state.config.advanced.bridgePort, state.config.advanced.dshPort];
  const probePorts = await portsMod.probeMany(want);
  const busy = want.filter((p) => probePorts[p] === false);
  const chosen = portsMod.pickPorts(busy, want, want.length);
  state.config.advanced = Object.assign({}, state.config.advanced, {
    onebotPort: chosen[0], bridgePort: chosen[1], dshPort: chosen[2],
  });
  add('ports', '通信端口可用', busy.length === 0, busy.length === 0 ? 'ok' : 'warn',
    busy.length === 0 ? ('端口 ' + want.join(' / ') + ' 空闲') : ('端口 ' + busy.join(' / ') + ' 被占用，已自动改为 ' + chosen.join(' / ')));
  return results;
}

function httpProbe(url, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok, detail) => { if (!done) { done = true; resolve({ ok, detail }); } };
    try {
      const req = https.get(url, { timeout: timeoutMs }, (res) => {
        res.resume();
        if (res.statusCode >= 200 && res.statusCode < 300) return finish(true, 'HTTP ' + res.statusCode);
        finish(false, 'HTTP ' + res.statusCode + ' 不是 2xx');
      });
      req.on('timeout', () => { req.destroy(); finish(false, '超时'); });
      req.on('error', (e) => finish(false, e.message));
    } catch (e) { finish(false, e.message); }
  });
}

function detectQQ() {
  const candidates = [
    'C:\\Program Files (x86)\\Tencent\\QQ\\QQ.exe',
    'C:\\Program Files\\Tencent\\QQ\\QQ.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Tencent\\QQ\\QQ.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Tencent\\QQ\\QQ.exe'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      let version = '';
      try { version = require('child_process').execSync('(Get-Item "' + c + '").VersionInfo.ProductVersion', { shell: 'powershell.exe', encoding: 'utf8' }).trim(); } catch (_) {}
      return { installed: true, path: c, version };
    }
  }
  try {
    const out = require('child_process').execSync(
      'reg query "HKLM\\SOFTWARE\\WOW6432Node\\Tencent\\QQ" /v InstallPath 2>nul',
      { shell: 'cmd.exe', encoding: 'utf8' }
    );
    if (/REG_SZ/.test(out)) return { installed: true, path: out, version: '' };
  } catch (_) {}
  return { installed: false, path: '', version: '' };
}

function listComponents() {
  if (!state.components.length) {
    const found = detect.detectAll(state.paths.installDir);
    state.components = found.components.map((c) => Object.assign({}, c, {
      status: c.state === 'installed' ? 'installed' : c.state === 'manual' ? 'manual' : 'idle',
      progress: c.state === 'installed' ? 100 : 0,
      detected: c.detected,
    }));
  }
  return state.components;
}

async function installComponents(selectedIds, onProgressGlobal) {
  const all = listComponents();
  const targets = all.filter((c) => selectedIds.includes(c.id) || c.required);
  const results = [];
  const cacheDir = path.join(state.paths.dataDir, 'downloads');
  paths.ensureDir(cacheDir);
  for (const c of targets) {
    try {
      if (c.manual) {
        c.status = 'manual';
        results.push({ id: c.id, name: c.name, version: c.version, required: c.required, status: 'manual', message: c.note || '请手动安装', mode: 'manual', source: c.source });
        continue;
      }
      if (c.kind === 'offline') {
        if (!fs.existsSync(state.paths.payloadZip)) throw new Error('随包离线包缺失');
        sendLog('使用随包离线包安装：' + path.basename(state.paths.payloadZip));
        const zip = new AdmZip(state.paths.payloadZip);
        zip.extractAllTo(state.paths.installDir, true);
        c.status = 'done'; c.progress = 100;
        results.push({ id: c.id, name: c.name, version: c.version, required: c.required, status: 'done', message: '已用随包离线包安装', mode: 'offline' });
        continue;
      }
      let dest = '';
      let installed = { ok: true, mode: 'downloaded', message: '' };
      let officialEvidence = null;

      if (c.official && c.resolvedAtInstall) {
        // ── official DeepSeek feed path: resolve -> download -> sha512 -> signer ──
        sendLog('解析 DeepSeek 官方 feed：' + (c.feedUrl || officialMod.feedUrl(c.feedChannel)));
        const feed = await officialMod.resolveFeed({ channel: c.feedChannel || 'nightly', feedUrl: c.feedUrl });
        if (!feed.ok) {
          // Honest failure: no silent community substitution.
          throw new Error(feed.message + '（官方源不可用；界面里的「社区回退」需要你手动选择，不会自动替换）');
        }
        sendLog('官方 feed 解析成功：版本 ' + feed.version + '，大小 ' + feed.size + 'B，发布日期 ' + (feed.releaseDate || '未知'));
        dest = path.join(cacheDir, feed.fileName);
        const cachedOk = fs.existsSync(dest) && officialMod.verifyArtifact(dest, feed).ok;
        if (cachedOk) {
          sendLog('使用已验证的离线缓存：' + feed.fileName);
        } else {
          await download.downloadVerifiedSha512(feed.url, feed.sha512, dest, (p) => {
            state.downloads[c.id] = p;
            if (onProgressGlobal) onProgressGlobal(c.id, p);
          });
          sendLog('下载完成并校验 SHA-512 通过：' + feed.fileName);
        }
        const art = officialMod.verifyArtifact(dest, feed);
        if (!art.ok) throw new Error(art.message);
        const sig = await officialMod.verifySigner(dest, { expected: officialMod.OFFICIAL_SIGNER });
        if (!sig.ok) throw new Error('签名核验没通过：' + sig.message);
        sendLog('签名核验通过：' + sig.subject);
        officialEvidence = {
          channel: feed.channel, feedUrl: feed.feedUrl, resolvedAt: feed.resolvedAt,
          version: feed.version, size: feed.size, sha512: feed.sha512, sha512Hex: feed.sha512Hex,
          releaseDate: feed.releaseDate, fileName: feed.fileName,
          artifact: { size: art.size, sha512Match: art.checks.sha512 },
          signer: { status: sig.status, subject: sig.subject, thumbprint: sig.thumbprint, official: sig.ok },
        };
        c.version = feed.version;
        installed = { ok: true, mode: 'official-feed', message: '官方 feed 解析 + SHA-512 + 签名全部通过（' + feed.version + '）' };
      } else {
        if (!c.url || !c.sha256) throw new Error('没有可验证的官方下载地址与哈希，拒绝安装');
        dest = path.join(cacheDir, c.file);
        if (fs.existsSync(dest) && download.sha256File(dest).toLowerCase() === c.sha256.toLowerCase()) {
          sendLog('使用已验证的离线缓存：' + c.file);
        } else {
          await download.downloadVerified(c.url, c.sha256, dest, (p) => {
            state.downloads[c.id] = p;
            if (onProgressGlobal) onProgressGlobal(c.id, p);
          });
          sendLog('下载并校验通过：' + c.name + ' ' + c.version);
        }
        installed = { ok: true, mode: 'downloaded', message: '已下载并校验，安装文件在 ' + dest };
      }

      if (c.kind === 'nsis') {
        const targetDir = path.join(state.paths.installDir, c.id);
        const args = (c.silentArgs || ['/S']).concat(['/D=' + targetDir]);
        const r = await new Promise((resolve) => {
          const child = require('node:child_process').spawn(dest, args, { windowsHide: true, detached: false });
          child.on('error', (e) => resolve({ ok: false, message: e.message }));
          child.on('exit', (code) => resolve({ ok: code === 0 || code === null, message: '静默安装退出码 ' + code, code }));
        });
        installed = Object.assign(installed, r);
        if (installed.ok) {
          const readback = officialMod.readbackInstall(targetDir);
          installed.readback = readback;
          if (readback.ok) sendLog('安装回读：' + readback.exeName + ' 版本 ' + readback.fileVersion + '，签名者 ' + readback.signerSubject);
          else sendLog('安装回读未取到版本：' + readback.message);
        }
      } else if (c.kind === 'zip') {
        const target = path.join(state.paths.installDir, c.id);
        new AdmZip(dest).extractAllTo(target, true);
        installed = { ok: true, mode: 'downloaded', message: '已解压到 ' + target };
      }
      c.status = installed.ok ? 'done' : 'error';
      c.progress = installed.ok ? 100 : 0;
      results.push({
        id: c.id, name: c.name, version: c.version, required: c.required, status: c.status,
        message: installed.message, mode: installed.mode, sha256: c.sha256, url: c.url || (officialEvidence && officialEvidence.feedUrl),
        official: !!c.official, officialEvidence, readback: installed.readback || null, file: dest,
      });
    } catch (e) {
      sendLog('安装失败 ' + c.id + '：' + e.message);
      c.status = 'error';
      results.push({ id: c.id, name: c.name, version: c.version, required: c.required, status: 'error', message: e.message });
    }
  }
  return results;
}

function httpsJson(url, method, headers, body, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const u = new URL(url);
      const req = https.request({
        hostname: u.hostname, port: 443, path: u.pathname + u.search,
        method: method || 'GET',
        headers: Object.assign({ 'User-Agent': 'QQBotInstaller/0.3' }, headers || {}),
        timeout: timeoutMs || 10000,
      }, (res) => {
        let data = '';
        res.on('data', (d) => { data += d; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(data); } catch (_) {}
          finish({ status: res.statusCode, json, raw: data.slice(0, 500) });
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ error: 'timeout' }); });
      req.on('error', (e) => finish({ error: e.message }));
      if (body) req.write(body);
      req.end();
    } catch (e) { finish({ error: e.message }); }
  });
}

async function fetchModels(apiKey) {
  const r = await httpsJson('https://api.deepseek.com/models', 'GET', {
    Authorization: 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
  }, null, 10000);
  if (r.error) return { ok: false, message: '网络连不上：' + r.error };
  if (r.status === 200 && r.json && Array.isArray(r.json.data)) {
    const models = r.json.data.map((m) => m.id).filter(Boolean);
    return { ok: true, models };
  }
  if (r.status === 401) return { ok: false, message: 'Key 无效或已过期，请检查后重试' };
  if (r.status === 402) return { ok: false, message: '账户余额不足，请先充值' };
  return { ok: false, message: '接口返回异常（HTTP ' + r.status + '）' };
}

async function testApi(apiKey, model) {
  return probe.checkModel(apiKey, model);
}

async function selfCheck(options) {
  const opts = Object.assign({
    installDir: state.paths.installDir,
    ports: state.config.advanced,
    voicePath: path.join(state.paths.installDir, 'qqbot-share-pack', 'configs', 'voice-backend.json'),
    apiKey: state.config.apiKey || '',
    model: state.config.model || 'deepseek-chat',
    sandbox: IS_SANDBOX,
    qqInstalled: options && typeof options.qqInstalled === 'boolean' ? options.qqInstalled : undefined,
    qqLoginVerified: state.config.qqLoginVerified === true,
    onebotToken: state.tokenConfig && state.tokenConfig.onebotToken,
  }, options || {});
  return probe.probeAll(opts);
}

function uninstallPreview() {
  const installDir = state.paths.installDir;
  const files = [];
  function walk(dir, depth) {
    if (depth > 6 || !fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else files.push(p);
    }
  }
  walk(installDir, 0);
  const resolvedInstall = path.resolve(installDir);
  const outside = files.filter((f) => !path.resolve(f).startsWith(resolvedInstall + path.sep));
  return {
    installDir,
    fileCount: files.length,
    files: files.slice(0, 200),
    outsideCount: outside.length,
    safe: outside.length === 0,
  };
}

async function uninstallApply() {
  const preview = uninstallPreview();
  if (!preview.safe) return { ok: false, message: '检测到安装目录外文件，已停止（安全保护）' };
  const installDir = state.paths.installDir;
  const resolved = path.resolve(installDir);
  const forbidden = ['C:\\', 'D:\\', 'E:\\', os.homedir(), ROOT];
  if (forbidden.map((p) => path.resolve(p)).includes(resolved)) {
    return { ok: false, message: '拒绝删除系统根/工作区根目录' };
  }
  try {
    const taskCfg = configMod.readJson(path.join(state.paths.dataDir, 'tasks-config.json'), null) || {};
    const names = tasksMod.taskNames(IS_SANDBOX);
    const managed = [names.autostart, names.watchdog, names.revive];
    const tasksPath = path.join(state.paths.dataDir, 'tasks');
    const unregScript = path.join(tasksPath, 'uninstall-unregister.ps1');
    tasksMod.writeScript(unregScript, tasksMod.makeUnregisterScript(managed));
    const taskResult = await tasksMod.runPowerShell(unregScript);
    if (taskCfg.scheduledTasks) taskCfg.scheduledTasks = { autostart: false, watchdog: false, revive: false };
    configMod.writeJson(path.join(state.paths.dataDir, 'tasks-config.json'), taskCfg);
    fs.rmSync(installDir, { recursive: true, force: true });
    return { ok: true, message: '已删除安装目录内文件：' + installDir, scheduledTaskCleanup: taskResult };
  } catch (e) {
    return { ok: false, message: '删除失败：' + e.message };
  }
}

function diagExport(targetFile) {
  const bundle = {
    exportedAt: new Date().toISOString(),
    sandbox: IS_SANDBOX,
    config: configMod.redact(state.config),
    paths: { installDir: state.paths.installDir, dataDir: state.paths.dataDir },
    components: listComponents().map((c) => ({ id: c.id, status: c.status, version: c.version })),
    log: state.installLog.slice(),
  };
  configMod.writeJson(targetFile, bundle);
  return targetFile;
}

function defaultSettingsRoot() {
  return path.join(state.paths.installDir, 'qqbot-share-pack');
}

function normalizeBackupPath(root, filePath) {
  const abs = path.resolve(filePath || '');
  const backupRoot = path.resolve(root, 'backups');
  return abs.startsWith(backupRoot + path.sep) ? abs : null;
}

function readLedgerText(name) {
  const target = path.join(defaultSettingsRoot(), 'configs', 'state', name);
  if (!fs.existsSync(target)) return { ok: false, message: '账本文件还不存在，请先在沙盒安装组件' };
  return { ok: true, file: target, text: fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, '') };
}

function regenerateToken() {
  const next = tokenMod.makeTokenConfig();
  const file = path.join(state.paths.dataDir, 'onebot-token.json');
  const backup = path.join(state.paths.dataDir, 'backups', 'onbot-token-' + Date.now() + '.json');
  paths.ensureDir(path.dirname(backup));
  configMod.writeJson(backup, configMod.redact(state.tokenConfig));
  configMod.writeJson(file, next);
  state.tokenConfig = next;
  return { ok: true, file, backup, hint: '新 token 已写入本机配置；请重启桥后生效' };
}

function registerIpc() {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, payload) => {
    try { return await fn(payload); }
    catch (e) { sendLog('IPC ' + ch + ' 出错: ' + e.stack); return { error: e.message }; }
  });

  h('app:meta', () => publicState());
  h('sandbox:paths', () => state.paths);
  h('env:check', () => checkEnvironment());
  h('path:default', () => ({ installDir: IS_SANDBOX ? state.paths.installDir : paths.defaultInstallDir() }));
  h('path:validate', (p) => paths.validateInstallPath(p));
  h('ports:probe', (ports) => portsMod.probeMany(ports || Object.values(state.paths.ports)));
  h('components:list', () => listComponents());
  h('components:detect', () => { state.components = []; return detect.detectAll(state.paths.installDir); });
  // v0.6.1: resolve the official DeepSeek feed so the UI can show the real version
  // (and the honest failure message) before anything is downloaded.
  h('components:official-feed', async (p) => {
    const payload = p || {};
    const feed = await officialMod.resolveFeed({
      channel: payload.channel || 'nightly',
      feedUrl: payload.feedUrl,
      timeoutMs: payload.timeoutMs || 15000,
    });
    if (feed.ok) sendLog('[official] feed ' + feed.channel + ' => ' + feed.version + ' ' + feed.size + 'B ' + feed.releaseDate);
    else sendLog('[official] feed ' + feed.channel + ' 不可用：' + feed.message);
    return feed;
  });
  h('components:official-verify', async (p) => {
    const payload = p || {};
    if (!payload.file) return { ok: false, message: '缺少文件路径' };
    const feed = payload.meta || await officialMod.resolveFeed({ channel: payload.channel || 'nightly' });
    if (!feed.ok) return { ok: false, message: feed.message, feed };
    const art = officialMod.verifyArtifact(payload.file, feed);
    const sig = await officialMod.verifySigner(payload.file, { expected: officialMod.OFFICIAL_SIGNER });
    return { ok: art.ok && sig.ok, feed, artifact: art, signer: sig };
  });
  h('components:official-readback', (p) => officialMod.readbackInstall((p && p.dir) || path.join(state.paths.installDir, 'dsh')));
  h('install:components', (ids) => installComponents(ids || listComponents().map((c) => c.id), (id, p) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) state.mainWindow.webContents.send('install:progress', { id, ...p });
  }));
  h('install:log', () => state.installLog.slice());
  h('qq:detect', () => detectQQ());
  h('qq:launch', () => {
    const q = detectQQ();
    if (!q.installed) return { ok: false, message: '没找到 QQ，请先安装' };
    try {
      require('child_process').exec('start "" "' + q.path + '"', { shell: 'cmd.exe' });
      return { ok: true, message: '已尝试拉起 QQ，请扫码登录' };
    } catch (e) { return { ok: false, message: e.message }; }
  });
  h('qq:token', () => ({ token: state.tokenConfig.onebotToken, verified: state.config.qqLoginVerified === true }));
  h('api:models', (key) => fetchModels(key));
  h('api:test', (p) => testApi(p.apiKey, p.model));
  h('config:get', () => state.config);
  h('config:set', (patch) => {
    state.config = configMod.mergeConfig(state.config, patch);
    configMod.writeJson(path.join(state.paths.dataDir, 'config.json'), state.config);
    return state.config;
  });
  function ensureOrchestrator() {
    if (!state.orchestrator) {
      state.orchestrator = new orchestratorMod.Orchestrator(orchestratorMod.makeSandboxSpecs(ROOT), { sandbox: true });
    }
    return state.orchestrator;
  }
  h('start:run', () => {
    if (!IS_SANDBOX) return { ok: false, started: false, mode: 'manual', message: '生产模式下为避免扰动你正在用的服务，不自动控制真实进程。请按 README 的顺序手动启动，界面只显示真实探测结果。' };
    const o = ensureOrchestrator();
    const results = o.startAll();
    state.started = results.every((r) => r.ok);
    sendState();
    return { ok: state.started, started: state.started, mode: 'sandbox-processes', results, message: '已按 QQ → SnowLuma → DSH → 转发 → 桥的顺序启动沙盒替身进程；真实栈未触碰' };
  });
  h('start:stop', () => {
    if (!IS_SANDBOX) return { ok: true, started: false, mode: 'manual', message: '生产模式不控制真实进程；请手动停止。' };
    const o = ensureOrchestrator();
    const results = o.stopAll();
    state.started = false;
    sendState();
    return { ok: true, started: false, mode: 'sandbox-processes', results, message: '已按反向顺序停止沙盒替身进程；真实栈未触碰' };
  });
  h('start:restart', async () => {
    if (!IS_SANDBOX) return { ok: false, started: false, mode: 'manual', message: '生产模式不控制真实进程；请手动重启。' };
    const o = ensureOrchestrator();
    const r = o.restartAll();
    state.started = true;
    sendState();
    return { ok: true, started: true, mode: 'sandbox-processes', ...r, message: '沙盒替身进程已重启；真实栈未触碰' };
  });
  h('orchestration:status', () => ensureOrchestrator().statusAll());
  h('orchestration:logs', () => ensureOrchestrator().aggregatedLogs());
  h('start:selfcheck', (opts) => selfCheck(opts));
  h('probe:all', (opts) => selfCheck(opts));
  h('settings:list', () => ({ root: defaultSettingsRoot(), specs: settings.CONFIG_SPECS }));
  h('settings:read', (key) => settings.read(defaultSettingsRoot(), key));
  h('settings:update', (p) => settings.update(defaultSettingsRoot(), p.key, p.patch !== undefined ? p.patch : p.value, { rootTemplate: path.join(defaultSettingsRoot(), 'templates') }));
  h('settings:validate', (p) => settings.validate(p.key, p.value !== undefined ? p.value : p.patch));
  h('settings:backups', (key) => settings.listBackups(defaultSettingsRoot(), key));
  h('settings:restore', (p) => {
    const safe = normalizeBackupPath(defaultSettingsRoot(), p.file);
    if (!safe) return { ok: false, message: '只能从本安装目录的 backups 恢复' };
    return settings.restore(defaultSettingsRoot(), safe, p.key);
  });
  h('ledgers:read', (name) => {
    if (typeof name !== 'string' || name !== path.basename(name) || !/^[A-Za-z0-9_.-]+$/.test(name)) {
      return { ok: false, message: '账本文件名不合法' };
    }
    return readLedgerText(name);
  });
  h('roles:list', () => {
    const dir = path.join(defaultSettingsRoot(), 'configs', 'roles');
    if (!fs.existsSync(dir)) return { ok: true, files: [] };
    return { ok: true, files: fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)) };
  });
  function taskScriptDir() {
    return path.join(state.paths.dataDir, 'tasks');
  }
  function taskConfigFile() {
    return path.join(state.paths.dataDir, 'tasks-config.json');
  }
  function readTaskConfig() {
    return configMod.readJson(taskConfigFile(), { scheduledTasks: { autostart: false, watchdog: false, revive: false } });
  }
  function writeTaskConfig(cfg) {
    configMod.writeJson(taskConfigFile(), cfg);
  }
  function managedTaskNames() {
    return tasksMod.taskNames(IS_SANDBOX);
  }
  function taskActionScript() {
    const file = path.join(taskScriptDir(), 'watchdog-action.ps1');
    tasksMod.writeScript(file, tasksMod.makeWatchdogScript({
      logFile: path.join(state.paths.dataDir, 'task-action.json'),
      mode: IS_SANDBOX ? 'sandbox-watchdog' : 'watchdog',
    }));
    return file;
  }
  async function unregisterManagedTasks(names) {
    const script = path.join(taskScriptDir(), 'unregister-managed.ps1');
    tasksMod.writeScript(script, tasksMod.makeUnregisterScript(names));
    return tasksMod.runPowerShell(script);
  }
  async function verifyManagedTasks(names) {
    const script = path.join(taskScriptDir(), 'verify-managed.ps1');
    tasksMod.writeScript(script, tasksMod.makeVerifyScript(names));
    return tasksMod.runPowerShell(script);
  }
  h('tasks:status', async () => {
    const names = managedTaskNames();
    const cfg = readTaskConfig();
    const verify = await verifyManagedTasks([names.autostart, names.watchdog, names.revive]);
    const exists = {};
    for (const line of String(verify.stdout || '').split(/\r?\n/)) {
      const m = line.match(/^(EXISTS|MISSING)=(.+)$/);
      if (m) exists[m[2]] = m[1] === 'EXISTS';
    }
    return {
      ok: verify.ok,
      managed: true,
      sandbox: IS_SANDBOX,
      configured: cfg.scheduledTasks || {},
      tasks: [names.autostart, names.watchdog, names.revive].map((name) => ({ name, exists: !!exists[name] })),
      message: '真实注册/注销由 tasks:set 控制；默认全关。',
    };
  });
  h('tasks:set', async (p) => {
    const payload = p || {};
    const names = managedTaskNames();
    const cfg = readTaskConfig();
    const desired = Object.assign({}, cfg.scheduledTasks || {}, {
      autostart: !!payload.autostart,
      watchdog: !!payload.watchdog,
      revive: !!payload.revive,
    });
    if (!desired.autostart && !desired.watchdog && !desired.revive) {
      const r = await unregisterManagedTasks([names.autostart, names.watchdog, names.revive]);
      cfg.scheduledTasks = desired;
      writeTaskConfig(cfg);
      return { ok: r.ok, configured: desired, message: '计划任务已全部关闭并注销', powershell: r };
    }
    const action = taskActionScript();
    const { names: generated, results } = tasksMod.registerManagedTasks({
      sandbox: IS_SANDBOX,
      scriptDir: taskScriptDir(),
      actionFile: action,
      autostart: desired.autostart,
      watchdog: desired.watchdog,
      revive: desired.revive,
    });
    for (const item of results) {
      item.result = await tasksMod.runPowerShell(item.script);
    }
    const off = [];
    if (!desired.autostart) off.push(names.autostart);
    if (!desired.watchdog) off.push(names.watchdog);
    if (!desired.revive) off.push(names.revive);
    if (off.length) await unregisterManagedTasks(off);
    cfg.scheduledTasks = desired;
    writeTaskConfig(cfg);
    const verify = await tasksMod.runPowerShell((() => {
      const f = path.join(taskScriptDir(), 'verify-after-set.ps1');
      tasksMod.writeScript(f, tasksMod.makeVerifyScript([names.autostart, names.watchdog, names.revive]));
      return f;
    })());
    return { ok: results.every((r) => r.result && r.result.ok) && verify.ok, configured: desired, tasks: generated, results, verify, message: '按勾选状态真实注册/注销计划任务' };
  });
  h('tasks:sandbox-test', async () => {
    if (!IS_SANDBOX) return { ok: false, message: '只能在沙盒模式跑计划任务自检' };
    const name = tasksMod.taskNames(true).test;
    const scriptDir = taskScriptDir();
    const heartbeat = path.join(state.paths.dataDir, 'sandbox-task-heartbeat.json');
    const action = path.join(scriptDir, 'sandbox-test-heartbeat.ps1');
    tasksMod.writeScript(action, tasksMod.makeHeartbeatScript(heartbeat, 'sandbox heartbeat'));
    const reg = path.join(scriptDir, 'sandbox-test-register.ps1');
    tasksMod.writeScript(reg, tasksMod.makeRegisterScript({
      name, trigger: 'interval', intervalMinutes: 1,
      description: 'QQ Bot installer sandbox self-test',
      execute: 'powershell.exe',
      arguments: '-NoProfile -ExecutionPolicy Bypass -NonInteractive -File "' + action + '"',
    }));
    const regResult = await tasksMod.runPowerShell(reg);
    const before = await tasksMod.runPowerShell((() => {
      const f = path.join(scriptDir, 'sandbox-test-verify.ps1');
      tasksMod.writeScript(f, tasksMod.makeVerifyScript(name));
      return f;
    })());
    const unregScript = path.join(scriptDir, 'sandbox-test-unregister.ps1');
    tasksMod.writeScript(unregScript, tasksMod.makeUnregisterScript(name));
    const unregResult = await tasksMod.runPowerShell(unregScript);
    const after = await tasksMod.runPowerShell((() => {
      const f = path.join(scriptDir, 'sandbox-test-verify-after.ps1');
      tasksMod.writeScript(f, tasksMod.makeVerifyScript(name));
      return f;
    })());
    return {
      ok: regResult.ok && before.stdout.includes('EXISTS=' + name) && unregResult.ok && after.stdout.includes('MISSING=' + name),
      name,
      registered: regResult,
      existsBefore: before,
      unregistered: unregResult,
      existsAfter: after,
    };
  });
  h('wiring:setup', (p) => {
    const payload = p || {};
    const profileDir = path.join(state.paths.installDir, 'dsh-profile');
    const pluginSource = path.join(defaultSettingsRoot(), 'server', 'dsh-plugins');
    const onebotTemplate = path.join(defaultSettingsRoot(), 'configs', 'onebot-sandbox.template.json');
    const tokenFile = path.join(state.paths.dataDir, 'onebot-token.json');
    const tokenConf = configMod.readJson(tokenFile, null);
    const accessToken = tokenConf && tokenConf.onebotToken ? tokenConf.onebotToken : tokenMod.makeTokenConfig().onebotToken;
    const wiringResult = wiring.wireDshProfile({
      profileDir, pluginSourceDir: pluginSource,
      forwardPort: Number(payload.forwardPort || 13103),
      apiKey: payload.apiKey || state.config.apiKey || '<YOUR_DEEPSEEK_API_KEY>',
      apiBaseUrl: 'https://api.deepseek.com',
      model: payload.model || 'deepseek-chat',
    });
    const bridgeFile = path.join(defaultSettingsRoot(), 'configs', 'qq-bridge.config.json');
    const aligned = wiring.alignBridgeAndOnebot({
      bridgeFile, onebotFile: onebotTemplate, accessToken,
      ownerQQ: payload.ownerQQ || state.config.ownerQq || '',
      httpUrl: 'http://127.0.0.1:13101', wsUrl: 'ws://127.0.0.1:13102',
      forwardPort: Number(payload.forwardPort || 13103),
      apiKey: payload.apiKey || state.config.apiKey || '<YOUR_DEEPSEEK_API_KEY>',
      profileDir,
    });
    return { ok: !!wiringResult.verified && aligned.tokenMatch, wiring: wiringResult, alignment: aligned, profileDir };
  });
  h('config:align', (p) => {
    const payload = p || {};
    const tokenFile = path.join(state.paths.dataDir, 'onebot-token.json');
    const tokenConf = configMod.readJson(tokenFile, null);
    return wiring.alignBridgeAndOnebot({
      bridgeFile: path.join(defaultSettingsRoot(), 'configs', 'qq-bridge.config.json'),
      onebotFile: path.join(defaultSettingsRoot(), 'configs', 'onebot-sandbox.template.json'),
      accessToken: tokenConf && tokenConf.onebotToken,
      ownerQQ: payload.ownerQQ || state.config.ownerQq || '',
      httpUrl: payload.httpUrl || 'http://127.0.0.1:13101',
      wsUrl: payload.wsUrl || 'ws://127.0.0.1:13102',
      forwardPort: Number(payload.forwardPort || 13103),
      apiKey: payload.apiKey || state.config.apiKey || '<YOUR_DEEPSEEK_API_KEY>',
      profileDir: path.join(state.paths.installDir, 'dsh-profile'),
    });
  });
  h('uninstall:component-preview', (p) => uninstallMod.previewComponent(Object.assign({}, p || {}, { installDir: state.paths.installDir })));
  h('uninstall:component-apply', (p) => uninstallMod.applyComponentUninstall(Object.assign({}, p || {}, { installDir: state.paths.installDir })));

  // ── v0.3.1: watchdog / crash-revive ──
  function ensureWatchdog() {
    if (!state.watchdog) {
      state.watchdog = new watchdogMod.Watchdog({
        cooldownMs: 60000,
        hourlyCap: 5,
        spawner: (id) => {
          if (!IS_SANDBOX) return { ok: false, message: '生产模式不自动拉活真实进程（红线）' };
          const o = ensureOrchestrator();
          const r = o.startOne(id);
          return r.ok ? { ok: true, pid: r.pid } : { ok: false, message: r.message };
        },
        log: (l) => sendLog('[watchdog] ' + l.message),
      });
    }
    return state.watchdog;
  }
  h('watchdog:patrol', () => {
    if (!IS_SANDBOX) return { ok: false, message: '看门狗巡逻只在沙盒模式自动拉活；生产模式只读状态。' };
    const wd = ensureWatchdog();
    const st = ensureOrchestrator().statusAll();
    return wd.patrol(st);
  });
  h('watchdog:events', () => state.watchdog ? state.watchdog.events.slice(-200) : []);

  // ── v0.3.1: feature selection / secondary load ──
  h('features:catalog', () => ({
    core: featuresMod.CORE,
    features: Object.values(featuresMod.FEATURES).map((f) => Object.assign({}, f)),
  }));
  h('features:resolve', (ids) => featuresMod.resolveSelection(ids));
  h('features:cascade', (p) => featuresMod.cascadeRemoval((p && p.kept) || [], (p && p.removedId) || ''));
  h('features:manifest-write', (p) => featuresMod.writeManifest(state.paths.dataDir, (p && p.selected) || [], p && p.extra));
  h('features:manifest-read', () => featuresMod.readManifest(state.paths.dataDir));
  h('features:status', () => featuresMod.featureStatus(state.paths.installDir, state.paths.dataDir));
  h('features:load', (p) => {
    const id = p && p.id;
    if (!id) return { ok: false, message: '缺功能 id' };
    const r = featuresMod.loadFeature(state.paths.installDir, id, { dataDir: state.paths.dataDir });
    if (id === 'watchdog' && r.ok) {
      // watchdog feature load = register real scheduled task (default OFF elsewhere)
      sendLog('[features] watchdog 需在总览页勾选「看门狗」后才注册计划任务');
    }
    sendLog('[features] load ' + id + ' => ' + (r.ok ? 'ok' : r.message));
    return r;
  });
  h('features:uninstall', (p) => {
    const id = p && p.id;
    const keepData = !!(p && p.keepData);
    if (!id) return { ok: false, message: '缺功能 id' };
    const map = {
      voice: { component: null, remove: ['qqbot-share-pack/configs/voice-backend.json'], keepWeights: 'qqbot-share-pack/configs/voice-weights' },
      singing: { component: null, remove: ['qqbot-share-pack/configs/songkit.config.json'], keepWeights: 'qqbot-share-pack/configs/rvc-weights' },
    };
    if (!map[id]) {
      // generic: use loadFeature-generated artifacts; keep state files when keepData
      return uninstallFeatureGeneric(id, keepData);
    }
    const root = path.resolve(state.paths.installDir);
    const removed = [];
    for (const rel of map[id].remove) {
      const target = path.join(root, rel);
      if (fs.existsSync(target)) { fs.rmSync(target, { force: true }); removed.push({ path: target, removed: true }); }
      else removed.push({ path: target, removed: false });
    }
    if (!keepData) {
      const w = path.join(root, map[id].keepWeights);
      if (fs.existsSync(w)) fs.rmSync(w, { recursive: true, force: true });
    }
    return { ok: removed.every((r) => !r.removed || !fs.existsSync(r.path)), removed, keepData };
  });
  function uninstallFeatureGeneric(id, keepData) {
    const pack = path.join(state.paths.installDir, 'qqbot-share-pack');
    const configs = path.join(pack, 'configs');
    const stateDir = path.join(configs, 'state');
    const targets = {
      points: path.join(stateDir, 'points.json'),
      sharedPool: path.join(stateDir, 'shared-pool.json'),
      qzone: path.join(stateDir, 'qzone-ledgers.md'),
      stickers: path.join(stateDir, 'stickers.json'),
    };
    const touched = [];
    const cfgFile = path.join(configs, 'qq-bridge.config.json');
    const cfg = configMod.readJson(cfgFile, null);
    if (cfg) {
      let dirty = false;
      const clear = (path_) => {
        let node = cfg;
        for (let i = 0; i < path_.length - 1; i++) {
          if (!node[path_[i]]) return;
          node = node[path_[i]];
        }
        const last = path_[path_.length - 1];
        if (node[last] !== undefined) { delete node[last]; dirty = true; }
      };
      if (id === 'webSearch') { clear(['webSearch']); }
      if (id === 'slang') { clear(['slang']); }
      if (id === 'mind') { clear(['socialV2', 'mind']); clear(['socialV2', 'diary']); }
      if (dirty) configMod.writeJson(cfgFile, cfg);
      touched.push({ file: cfgFile, updated: dirty });
    }
    if (targets[id] && fs.existsSync(targets[id]) && !keepData) {
      fs.rmSync(targets[id], { force: true });
      touched.push({ file: targets[id], removed: true });
    }
    if (id === 'bilibili') {
      const dir = path.join(pack, 'server', 'bilinote');
      if (fs.existsSync(dir)) { fs.rmSync(dir, { recursive: true, force: true }); touched.push({ file: dir, removed: true }); }
    }
    return { ok: true, feature: id, keepData, touched };
  }

  // ── v0.3.1: voice model market ──
  h('market:catalog', () => marketMod.loadCatalog(state.paths.dataDir));
  h('market:update', (p) => marketMod.updateCatalog(state.paths.dataDir, (p && p.url) || '', p && p.timeoutMs));
  h('market:filter', (p) => {
    const l = marketMod.loadCatalog(state.paths.dataDir);
    return { ok: true, entries: marketMod.filterCatalog(l.catalog, (p && p.filter) || {}) };
  });
  h('market:probe-routes', async (p) => {
    const l = marketMod.loadCatalog(state.paths.dataDir);
    const entry = l.catalog.entries.find((e) => e.id === (p && p.id));
    if (!entry) return { ok: false, message: '目录里没有该模型' };
    return marketMod.autoPickRoute(entry, ['domestic', 'overseas']);
  });
  h('market:download', async (p, src) => {
    const payload = p || {};
    const l = marketMod.loadCatalog(state.paths.dataDir);
    const entry = l.catalog.entries.find((e) => e.id === payload.id);
    if (!entry) return { ok: false, message: '目录里没有该模型' };
    if (entry.infoOnly) return { ok: false, message: '该条目仅信息展示（许可/来源不明），不可下载' };
    const dest = path.join(state.paths.dataDir, 'downloads', entry.id + path.extname(payload.url || '.bin') || '.bin');
    const routes = payload.routes || ['domestic', 'overseas'];
    const r = await marketMod.downloadWithRoutes(entry, routes, dest, (prog) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send('market:progress', { id: entry.id, ...prog });
      }
    }, payload.timeoutMs || 300000);
    sendLog('[market] ' + entry.id + ' download => ' + (r.ok ? r.route + ' ' + r.bytes + 'B verified=' + r.sha256Verified : r.message));
    return r;
  });
  h('market:load', (p) => {
    const payload = p || {};
    return marketMod.loadModel(state.paths.dataDir, payload.id, {
      installDir: state.paths.installDir,
      downloadedFile: payload.file,
    });
  });
  h('market:switch', (p) => {
    const payload = p || {};
    const configFile = path.join(state.paths.installDir, 'qqbot-share-pack', 'configs', 'voice-backend.json');
    const cfg = configMod.readJson(configFile, null);
    if (!cfg) return { ok: false, message: 'voice-backend.json 不存在，先加载语音功能' };
    cfg.voice = String(payload.id || '');
    configMod.writeJson(configFile, cfg);
    const back = configMod.readJson(configFile, null);
    return { ok: back.voice === payload.id, voiceAfter: back.voice };
  });
  h('market:uninstall', (p) => marketMod.uninstallModel(state.paths.dataDir, p && p.id, {
    installDir: state.paths.installDir, keepConfig: !!(p && p.keepConfig),
  }));
  h('market:installed', () => marketMod.installedModels(state.paths.dataDir, state.paths.installDir));

  // ── v0.5.0: persona / feature-plugin / sticker-pack market ──
  h('pmarket:catalog', () => pmarketMod.loadCatalog(state.paths.dataDir));
  h('pmarket:update', (p) => pmarketMod.updateCatalog(state.paths.dataDir, (p && p.url) || '', p && p.timeoutMs));
  h('pmarket:filter', (p) => {
    const l = pmarketMod.loadCatalog(state.paths.dataDir);
    return { ok: true, entries: pmarketMod.filterCatalog(l.catalog, (p && p.filter) || {}) };
  });
  h('pmarket:installed', () => pmarketMod.installedEntries(
    state.paths.dataDir, state.paths.installDir, path.join(state.paths.installDir, 'dsh-profile')));
  h('pmarket:load', (p) => {
    const payload = p || {};
    if (!payload.id) return { ok: false, message: '缺条目 id' };
    const r = pmarketMod.loadEntry(state.paths.dataDir, state.paths.installDir, payload.id, {
      profileDir: path.join(state.paths.installDir, 'dsh-profile'),
    });
    sendLog('[pmarket] load ' + payload.id + ' => ' + (r.ok ? 'ok' : (r.message || 'refused')));
    return r;
  });
  h('pmarket:disable', (p) => {
    const payload = p || {};
    if (!payload.id) return { ok: false, message: '缺条目 id' };
    const r = pmarketMod.disableEntry(state.paths.dataDir, state.paths.installDir, payload.id, {
      profileDir: path.join(state.paths.installDir, 'dsh-profile'),
    });
    sendLog('[pmarket] disable ' + payload.id + ' => ' + (r.ok ? 'ok' : (r.message || 'failed')));
    return r;
  });
  h('pmarket:uninstall', (p) => {
    const payload = p || {};
    if (!payload.id) return { ok: false, message: '缺条目 id' };
    const r = pmarketMod.uninstallEntry(state.paths.dataDir, state.paths.installDir, payload.id, {
      profileDir: path.join(state.paths.installDir, 'dsh-profile'),
    });
    sendLog('[pmarket] uninstall ' + payload.id + ' => ' + (r.ok ? 'ok residueFree=' + r.residueFree : (r.message || 'failed')));
    return r;
  });

  // ── v0.4.0: in-installer update check + one-click upgrade ──
  // currentVersion source of truth = package.json version (the shipped app);
  // sandbox acceptance fakes an old version via options.currentVersion.
  function updateCurrentVersion() {
    return buildInfoMod.readPkgVersion() || '0.0.0';
  }
  // production selfcheck hook for a staged upgrade: artifact must still re-hash
  // clean where it was staged, and the dir must contain every manifest file.
  function stagedSelfcheck(verDir, manifest) {
    try {
      for (const f of manifest.files) {
        const p = path.join(verDir, f.name);
        if (!fs.existsSync(p)) return { ok: false, detail: 'staged file missing: ' + f.name };
        const actual = download.sha256File(p);
        if (actual.toLowerCase() !== String(f.sha256).toLowerCase()) return { ok: false, detail: 'staged hash mismatch: ' + f.name };
      }
      return { ok: true, detail: 'staged files present + hash clean' };
    } catch (e) { return { ok: false, detail: e.message }; }
  }
  h('update:config', () => updateMod.readUpdateConfig(state.paths.dataDir));
  h('update:config-set', (p) => {
    if (!IS_SANDBOX && p && p.routes && String(p.routes.domestic || '').startsWith('file://')) {
      return { ok: false, message: '生产模式不允许把国内源设为 file:// 本地路径' };
    }
    return updateMod.writeUpdateConfig(state.paths.dataDir, p || {});
  });
  h('update:check', (p) => {
    const payload = p || {};
    return updateMod.checkUpdate(state.paths.dataDir, payload.currentVersion || updateCurrentVersion(), {
      manifestUrls: payload.manifestUrls,
      timeoutMs: payload.timeoutMs,
      minUpdater: payload.minUpdater || updateCurrentVersion(),
    });
  });
  h('update:download', async (p) => {
    const payload = p || {};
    if (!payload.manifestFile) return { ok: false, message: '缺 manifestFile（来自 update:check）' };
    const r = await updateMod.downloadArtifact(state.paths.dataDir, payload.manifestFile, { routeOrder: payload.routeOrder, timeoutMs: payload.timeoutMs });
    sendLog('[update] download ' + payload.manifestFile.name + ' => ' + (r.ok ? r.route + ' ' + r.bytes + 'B verified' : r.message));
    return r;
  });
  h('update:apply', (p) => {
    const payload = p || {};
    return updateMod.upgradeApply(state.paths.dataDir, {
      manifest: payload.manifest,
      selfcheck: payload.skipSelfcheck ? undefined : stagedSelfcheck,
    });
  });
  h('update:current', () => ({ current: updateMod.readCurrent(state.paths.dataDir), appVersion: updateCurrentVersion(), build: buildInfoMod.buildInfo() }));
  h('update:rollback', () => updateMod.rollback(state.paths.dataDir));
  h('update:sandbox-selftest', async () => {
    if (!IS_SANDBOX) return { ok: false, message: '该自检只在沙盒模式运行（不触碰生产安装）' };
    const dataDir = state.paths.dataDir;
    const fsx = require('node:fs');
    const osMod = require('node:os');
    const stage = fsx.mkdtempSync(path.join(osMod.tmpdir(), 'qqbot-upd-e2e-'));
    const result = { steps: {} };
    try {
      const crypto = require('node:crypto');
      const artifact = Buffer.from('SANDBOX-E2E-UPGRADE-PAYLOAD');
      const manifest = {
        version: '9.9.9-e2e', channel: 'stable', minUpdater: '0.4.0',
        notes: 'sandbox e2e',
        files: [{ name: 'setup-e2e.exe', size: artifact.length, sha256: crypto.createHash('sha256').update(artifact).digest('hex') }],
      };
      const mFile = path.join(stage, 'update-manifest.json');
      fsx.writeFileSync(mFile, JSON.stringify(manifest), 'utf8');
      // case A: corrupted artifact served -> verify must reject
      fsx.writeFileSync(path.join(stage, 'setup-e2e.exe'), 'CORRUPTED!');
      const cfgA = updateMod.writeUpdateConfig(dataDir, { routes: { domestic: 'file:///' + mFile.replace(/\\/g, '/'), overseas: '' }, routeOrder: ['domestic', 'overseas'] });
      const dlBad = await updateMod.downloadArtifact(dataDir, manifest.files[0]);
      result.steps.corruptRejected = { ok: dlBad.ok === false, message: dlBad.message };
      // case B: real artifact -> check -> download -> fake old version -> upgrade
      fsx.writeFileSync(path.join(stage, 'setup-e2e.exe'), artifact);
      const chk = await updateMod.checkUpdate(dataDir, '0.3.1-fake', {});
      result.steps.checkFoundNew = { ok: chk.ok && chk.updateAvailable, version: chk.manifestVersion };
      const dlOk = await updateMod.downloadArtifact(dataDir, chk.manifest.files[0]);
      result.steps.downloadVerified = { ok: dlOk.ok, bytes: dlOk.bytes, route: dlOk.route };
      const versionsDir = path.join(dataDir, 'versions');
      fsx.mkdirSync(path.join(versionsDir, '0.3.1-fake'), { recursive: true });
      configMod.writeJson(path.join(versionsDir, 'current.json'), { version: '0.3.1-fake', installedAt: 'e2e-fake' });
      const applied = updateMod.upgradeApply(dataDir, { manifest: chk.manifest, selfcheck: (dir, m) => stagedSelfcheck(dir, m) });
      result.steps.upgradeApplied = { ok: applied.ok, version: applied.version, previousVersion: applied.previousVersion };
      result.steps.currentFlipped = { ok: updateMod.readCurrent(dataDir).version === '9.9.9-e2e' };
      // case C: failing selfcheck -> rollback proof
      const appliedFail = updateMod.upgradeApply(dataDir, { manifest: chk.manifest, selfcheck: () => ({ ok: false, detail: 'injected-fail' }) });
      result.steps.rollbackProof = {
        ok: appliedFail.ok === false && appliedFail.rolledBack === true && updateMod.readCurrent(dataDir).version === '9.9.9-e2e',
        newDirGone: !fsx.existsSync(path.join(versionsDir, '9.9.9-e2e-2')) && updateMod.readCurrent(dataDir).version === '9.9.9-e2e',
      };
      // case D: mirror config switch readback (switch then restore original)
      const savedCfg = updateMod.readUpdateConfig(dataDir).config;
      const switchA = updateMod.writeUpdateConfig(dataDir, { routeOrder: ['overseas', 'domestic'] });
      const readA = updateMod.readUpdateConfig(dataDir).config.routeOrder;
      result.steps.mirrorSwitchReadback = { ok: switchA.ok && readA[0] === 'overseas' };
      updateMod.writeUpdateConfig(dataDir, { routes: savedCfg.routes, routeOrder: savedCfg.routeOrder, notes: savedCfg.notes, channel: savedCfg.channel });
      result.steps.configRestored = { ok: JSON.stringify(updateMod.readUpdateConfig(dataDir).config) === JSON.stringify(savedCfg) };
      result.ok = Object.values(result.steps).every((s) => s.ok);
      result.message = result.ok ? '沙盒更新链路自检 PASS（假旧版→发现新版→下载校验→升级→翻转 current；损坏包拒绝；自检失败回滚；镜像切换回读）' : '沙盒更新链路自检有失败项，见 steps';
    } catch (e) {
      result.ok = false;
      result.error = e.message;
    } finally {
      try { fsx.rmSync(stage, { recursive: true, force: true }); } catch (_) {}
    }
    sendLog('[update] sandbox-selftest => ' + (result.ok ? 'PASS' : 'FAIL: ' + (result.error || JSON.stringify(result.steps))));
    return result;
  });

  // ── v0.6.0: migration export / import + one-click diagnostic package ──
  // migration.js takes installDir (it derives qqbot-share-pack / dsh-profile
  // itself) plus dataDir (install-manifest.json lives there).
  h('migration:preview-export', () => {
    try { return migrationMod.previewExport(state.paths.installDir, state.paths.dataDir); }
    catch (e) { return { ok: false, message: '收集导出清单失败：' + e.message }; }
  });
  h('migration:export', (p) => {
    const payload = p || {};
    const dest = payload.file ? path.resolve(payload.file)
      : path.join(state.paths.dataDir, 'migrations', 'qqbot-migration-' + Date.now() + '.zip');
    if (payload.password && String(payload.password).length < 4) {
      return { ok: false, message: '加密口令至少要 4 个字符；留空则导出不加密的包' };
    }
    const r = migrationMod.exportPackage(state.paths.installDir, state.paths.dataDir, dest, { password: payload.password || '' });
    if (r.ok) sendLog('[migration] 导出 ' + r.manifest.entries.length + ' 项 -> ' + dest + (r.encrypted ? '（加密）' : '（未加密，密钥未导出）'));
    return r;
  });
  h('migration:preview-import', (p) => {
    const payload = p || {};
    if (!payload.file) return { ok: false, message: '请选择迁移包文件' };
    return migrationMod.previewImport(path.resolve(payload.file), payload.password || '');
  });
  h('migration:import', (p) => {
    const payload = p || {};
    if (!payload.file) return { ok: false, message: '请选择迁移包文件' };
    const target = payload.targetDir ? path.resolve(payload.targetDir) : state.paths.installDir;
    const dataDir = payload.dataDir ? path.resolve(payload.dataDir) : undefined;
    const r = migrationMod.importPackage(target, path.resolve(payload.file), { password: payload.password || '', dataDir });
    sendLog('[migration] 导入 => ' + (r.ok ? 'ok ' + r.restoredCount + ' 项' : (r.message || 'failed')));
    return r;
  });
  h('migration:selfcheck', (p) => {
    const payload = p || {};
    if (!payload.file) return { ok: false, message: '请选择迁移包文件' };
    const target = payload.targetDir ? path.resolve(payload.targetDir) : state.paths.installDir;
    const dataDir = payload.dataDir ? path.resolve(payload.dataDir) : undefined;
    return migrationMod.postImportCheck(target, path.resolve(payload.file), payload.password || '', { dataDir });
  });
  h('diag:preview', () => {
    try {
      return diagnosticMod.previewDiagnostic({
        sandbox: IS_SANDBOX,
        config: state.config,
        tokenConfig: state.tokenConfig,
        installDir: state.paths.installDir,
        dataDir: state.paths.dataDir,
        installLog: state.installLog,
        listComponents,
      });
    } catch (e) { return { ok: false, message: '生成诊断预览失败：' + e.message }; }
  });
  h('diag:generate', (p) => {
    const payload = p || {};
    const dest = payload.file ? path.resolve(payload.file)
      : path.join(state.paths.dataDir, 'diagnostics', 'qqbot-diagnostic-' + Date.now() + '.zip');
    const r = diagnosticMod.generateDiagnostic(dest, {
      sandbox: IS_SANDBOX,
      config: state.config,
      tokenConfig: state.tokenConfig,
      installDir: state.paths.installDir,
      dataDir: state.paths.dataDir,
      installLog: state.installLog,
      listComponents,
    });
    if (r.ok) sendLog('[diag] 诊断包已生成 ' + r.size + 'B -> ' + dest + '（敏感字段已打码）');
    return r;
  });

  h('tokens:rotate', () => regenerateToken());
  h('log:export', (targetFile) => {
    const requested = targetFile ? path.resolve(targetFile) : path.join(state.paths.dataDir, 'diagnostic.json');
    const allowedRoot = path.resolve(state.paths.dataDir) + path.sep;
    if (!requested.startsWith(allowedRoot)) return { ok: false, message: '诊断包只能导出到用户数据目录内' };
    diagExport(requested);
    return { ok: true, file: requested };
  });
  h('uninstall:preview', () => uninstallPreview());
  h('uninstall:apply', () => uninstallApply());
  h('backup:create', () => {
    const backupDir = path.join(state.paths.dataDir, 'backups');
    paths.ensureDir(backupDir);
    const f = path.join(backupDir, 'config-' + Date.now() + '.json');
    configMod.writeJson(f, configMod.redact(state.config));
    return { ok: true, file: f };
  });
  h('backup:restore', (file) => {
    const abs = path.resolve(file || '');
    const backupRoot = path.resolve(state.paths.dataDir, 'backups') + path.sep;
    if (!abs.startsWith(backupRoot)) return { ok: false, message: '只能从用户数据目录的 backups 恢复' };
    const c = configMod.readJson(abs, null);
    if (!c) return { ok: false, message: '备份文件读不出来' };
    state.config = configMod.mergeConfig(configMod.defaultConfig(), c);
    configMod.writeJson(path.join(state.paths.dataDir, 'config.json'), state.config);
    return { ok: true };
  });
  h('autostart:set', (enabled) => {
    try { app.setLoginItemSettings({ openAtLogin: !!enabled }); return { ok: true }; }
    catch (e) { return { ok: false, message: e.message }; }
  });
  h('autostart:get', () => {
    try { return { ok: true, ...app.getLoginItemSettings() }; }
    catch (e) { return { ok: false, message: e.message }; }
  });
  h('dialog:open', async (opts) => {
    if (!state.mainWindow) return { canceled: true };
    const r = await dialog.showOpenDialog(state.mainWindow, opts || { properties: ['openFile'] });
    return r;
  });
  h('shell:open', (target) => {
    try {
      const u = new URL(String(target));
      if (!['https:', 'http:'].includes(u.protocol)) return { ok: false, message: '只打开 http/https 链接' };
      return shell.openExternal(u.toString());
    } catch (e) { return { ok: false, message: '链接格式不对' }; }
  });
  h('shot:capture', async (name) => {
    if (!state.mainWindow) return { ok: false };
    const img = await state.mainWindow.webContents.capturePage();
    const dir = name && name.indexOf('shots-v03') >= 0 ? path.join(ROOT, 'shots-v03')
      : name && name.indexOf('shots-v02') >= 0 ? path.join(ROOT, 'shots-v02') : path.join(ROOT, 'shots');
    paths.ensureDir(dir);
    const f = path.join(dir, (name || 'shot') + '.png');
    fs.writeFileSync(f, img.toPNG());
    return { ok: true, file: f };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (state.mainWindow) {
      if (state.mainWindow.isMinimized()) state.mainWindow.restore();
      state.mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    layout();
    registerIpc();
    createWindow();
    createTray();
    if (IS_SANDBOX) {
      try { state.mainWindow.webContents.openDevTools({ mode: 'detach' }); } catch (_) {}
      const cdpPort = Number(process.env.QQBOT_CDP_PORT || 13378);
      try { state.mainWindow.webContents.debugger.sendCommand('Network.enable'); } catch (_) {}
    }
    sendLog('安装器启动' + (IS_SANDBOX ? '（沙盒测试模式）' : ''));
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !app.isQuitting) {
      // 托盘常驻
    }
  });
  app.on('before-quit', () => { app.isQuitting = true; });
}
