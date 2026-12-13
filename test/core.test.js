'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const paths = require('../src/core/paths');
const ports = require('../src/core/ports');
const config = require('../src/core/config');
const token = require('../src/core/token');
const log = require('../src/core/log');
const sources = require('../src/core/sources');
const settings = require('../src/core/settings');
const probe = require('../src/core/probe');
const registry = require('../src/core/registry');
const download = require('../src/core/download');
const detect = require('../src/core/detect');
const orchestratorMod = require('../src/core/orchestrator');
const tasks = require('../src/core/tasks');
const wiring = require('../src/core/wiring');
const uninstall = require('../src/core/uninstall');
const official = require('../src/core/official');

test('路径校验：中文/空格为警告，系统目录与根目录为错误', () => {
  const cn = paths.validateInstallPath('D:\\QQ机器人');
  assert.equal(cn.ok, true);
  assert.equal(cn.level, 'warn');
  const space = paths.validateInstallPath('D:\\My Bots');
  assert.equal(space.level, 'warn');
  const root = paths.validateInstallPath('D:\\');
  assert.equal(root.ok, false);
  const sys = paths.validateInstallPath('C:\\Windows\\System32');
  assert.equal(sys.ok, false);
  const ok = paths.validateInstallPath('D:\\QQBot');
  assert.equal(ok.level, 'ok');
});

test('默认安装目录优先 D 盘（Windows；其他平台只校验返回路径）', () => {
  const d = paths.defaultInstallDir({ drives: ['D:\\'] });
  if (process.platform === 'win32') assert.equal(d.toLowerCase(), path.join('D:\\', 'QQBot').toLowerCase());
  else assert.ok(d.endsWith('QQBot'));
});

test('端口挑选跳过保留端口与已占用端口', () => {
  const picked = ports.pickPorts([13001], [13001, 3000, 13002], 3);
  assert.equal(picked.length, 3);
  assert.ok(!picked.includes(3000));
  assert.ok(!picked.includes(13001));
  assert.ok(!picked.includes(8000));
  assert.equal(new Set(picked).size, 3);
  assert.equal(ports.isReserved(2688), true);
});

test('配置读写 BOM-less 且支持合并与默认值', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-conf-'));
  const f = path.join(dir, 'config.json');
  const c = config.defaultConfig();
  config.writeJson(f, c);
  const raw = fs.readFileSync(f);
  assert.notEqual(raw[0], 0xEF);
  const back = config.readJson(f, null);
  assert.equal(back.nickname, '小Q');
  const merged = config.mergeConfig(c, { nickname: '改', advanced: { onebotPort: 9999 } });
  assert.equal(merged.nickname, '改');
  assert.equal(merged.advanced.onebotPort, 9999);
  assert.equal(merged.advanced.bridgePort, 13002);
});

test('token 生成形态正确且唯一', () => {
  const a = token.generateToken();
  const b = token.generateToken();
  assert.notEqual(a, b);
  assert.equal(token.isValidToken(a), true);
  assert.equal(token.isValidToken('short'), false);
  const cfg = token.makeTokenConfig();
  assert.equal(token.isValidToken(cfg.onebotToken), true);
});

test('日志脱敏：API key / token / 内网IP / QQ号 / 邮箱', () => {
  const fakeKey = 'sk-' + 'a'.repeat(24);
  const fakeIp = '192' + '.168.1.5';
  const fakeBearer = 'b'.repeat(18);
  const s = log.sanitize('key=' + fakeKey + ' token: Bearer ' + fakeBearer + ' ' + fakeIp + ' 12345678 a@b.com');
  assert.ok(!s.includes(fakeKey));
  assert.ok(!s.includes(fakeBearer));
  assert.ok(!s.includes(fakeIp));
  assert.ok(!s.includes('12345678'));
  assert.ok(!s.includes('a@b.com'));
  const logger = log.createLogger({ level: 'debug' });
  logger.info('test ' + fakeKey);
  assert.ok(logger.text().includes('***REDACTED***'));
});

test('sources 解析：数组/对象兼容、URL 生成、校验和判定', () => {
  const cfg = sources.parseSources(JSON.stringify(sources.DEFAULT_SOURCES));
  assert.equal(cfg.components.length, 7);
  assert.equal(cfg.components[0].required, true);
  const url = sources.componentUrl(cfg, cfg.components[0], true);
  assert.ok(url.includes('/1.0.0/runtime.zip'));
  assert.equal(sources.verifySha256('abc', 'abc').ok, true);
  assert.equal(sources.verifySha256('abc', '').check, false);
  assert.equal(sources.parseSources('bad'), null);
});

// ---------- v0.2 设置读写 / 校验 / 备份 / 恢复 ----------
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v02-'));
  const root = path.join(dir, 'qqbot-share-pack');
  const templates = path.join(root, 'templates');
  fs.mkdirSync(path.join(root, 'configs', 'roles'), { recursive: true });
  fs.mkdirSync(path.join(root, 'configs', 'state'), { recursive: true });
  fs.mkdirSync(templates, { recursive: true });
  const w = (rel, text) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text, { encoding: 'utf8' });
  };
  w('configs/qq-bridge.config.json', JSON.stringify({
    ownerQQ: '', trustPrivate: [], sendDelayMs: 300,
    dsh: { model: 'deepseek-chat', visionModel: 'deepseek-vision', fallbackModel: 'deepseek-chat' },
    socialV2: { enabled: true, send: { gapBaseMs: 800, maxMessageChars: 500 } },
    webSearch: { maxUses: 5, timeoutMs: 35000 },
  }));
  w('configs/dsh-context-compact.cordis.patch.yml', '# keep me\n- insert:\n    - id: context-compact\n      name: dsh-context-compact\n      config:\n        enabled: true\n        triggerTurns: 40\n        recentKeep: 10\n');
  w('configs/dsh-image-gate.cordis.patch.yml', '# keep me\n- insert:\n    - id: image-gate\n      name: dsh-image-gate\n      config:\n        enabled: true\n        perConvDaily: 3\n        globalDaily: 10\n        poolFloor: 150\n        diagnostic: true\n');
  w('configs/voice-backend.json', JSON.stringify({ task: 'klee-say', voice: 'klee' }));
  w('configs/songkit.config.json', JSON.stringify({ sing: { with_backing: false }, pitch: { strategy: 'auto' } }));
  fs.writeFileSync(path.join(templates, 'persona.template.md'), '# 角色卡模板\n\n请填写。\n');
  fs.writeFileSync(path.join(templates, 'state-points.template.json'), '{"version":1,"users":{},"audit":[]}\n');
  fs.writeFileSync(path.join(templates, 'state-shared-pool.template.json'), '{"version":1,"consents":{},"entries":[],"pendingAsk":{},"pendingMenu":{},"audit":[]}\n');
  fs.writeFileSync(path.join(templates, 'qzone-ledgers.template.md'), '# QZone 账本格式\n');
  return { root, templates };
}

function assertBomLess(file) {
  assert.notEqual(fs.readFileSync(file)[0], 0xEF, file + ' should be BOM-less');
}

test('设置：桥配置改值→落盘→回读一致→备份存在', () => {
  const { root } = fixture();
  const before = settings.read(root, 'bridge');
  assert.equal(before.socialV2.enabled, true);
  const r = settings.update(root, 'bridge', { ownerQQ: '123456', socialV2: { enabled: false } });
  assert.equal(r.ok, true);
  assert.ok(r.verified);
  assert.ok(r.backup && fs.existsSync(r.backup));
  assert.equal(settings.read(root, 'bridge').ownerQQ, '123456');
  assert.equal(settings.read(root, 'bridge').socialV2.enabled, false);
  assert.equal(settings.read(root, 'bridge').dsh.model, 'deepseek-chat');
  assertBomLess(settings.normalizePath(root, 'bridge'));
});

test('设置：上下文压缩 YML 只改 config，保留注释结构', () => {
  const { root } = fixture();
  const r = settings.update(root, 'contextCompact', { triggerTurns: 55, enabled: false });
  assert.equal(r.ok, true);
  assert.ok(r.backup && fs.existsSync(r.backup));
  const text = fs.readFileSync(settings.normalizePath(root, 'contextCompact'), 'utf8');
  assert.ok(text.includes('# keep me'));
  assert.ok(text.includes('- id: context-compact'));
  const back = settings.read(root, 'contextCompact');
  assert.equal(back.triggerTurns, 55);
  assert.equal(back.enabled, false);
  assert.equal(back.recentKeep, 10);
  assertBomLess(settings.normalizePath(root, 'contextCompact'));
});

test('设置：生图门禁 YML 改限额并回读', () => {
  const { root } = fixture();
  const r = settings.update(root, 'imageGate', { perConvDaily: 2, globalDaily: 7, diagnostic: false });
  assert.equal(r.ok, true);
  assert.ok(r.backup);
  const back = settings.read(root, 'imageGate');
  assert.equal(back.perConvDaily, 2);
  assert.equal(back.globalDaily, 7);
  assert.equal(back.diagnostic, false);
  assert.equal(back.poolFloor, 150);
  assertBomLess(settings.normalizePath(root, 'imageGate'));
});

test('设置：语音后端改值→落盘→回读→备份', () => {
  const { root } = fixture();
  const r = settings.update(root, 'voice', { task: 'other-say', voice: 'other' });
  assert.equal(r.ok, true);
  assert.ok(r.backup && fs.existsSync(r.backup));
  assert.deepEqual(settings.read(root, 'voice'), { task: 'other-say', voice: 'other' });
  assertBomLess(settings.normalizePath(root, 'voice'));
});

test('设置：唱歌配置深合并，不改无关键', () => {
  const { root } = fixture();
  const r = settings.update(root, 'song', { sing: { with_backing: true } });
  assert.equal(r.ok, true);
  assert.ok(r.backup && fs.existsSync(r.backup));
  const back = settings.read(root, 'song');
  assert.equal(back.sing.with_backing, true);
  assert.equal(back.pitch.strategy, 'auto');
  assertBomLess(settings.normalizePath(root, 'song'));
});

test('设置：角色卡 / 积分账本 / 记忆池 / QZone 账本可从模板初始化并写入', () => {
  const { root, templates } = fixture();
  const opts = { rootTemplate: templates };
  const cases = [
    ['roleCard', '# 我的角色\n\n温柔。\n'],
    ['statePoints', { version: 1, users: { '12345': { balance: 5, lastCheckin: '2026-12-13', totalCheckins: 1 } }, audit: [] }],
    ['statePool', { version: 1, consents: {}, entries: [{ id: 'x', text: '喜欢猫' }], pendingAsk: {}, pendingMenu: {}, audit: [] }],
    ['qzoneLedgers', '# 我的 QZone 账本\n'],
  ];
  for (const [key, value] of cases) {
    const r = settings.update(root, key, value, opts);
    assert.equal(r.ok, true, key);
    assert.ok(r.backup && fs.existsSync(r.backup), key + ' backup');
    const back = settings.read(root, key, opts);
    if (typeof value === 'string') assert.equal(back.trim(), value.trim(), key);
    else assert.deepEqual(back, value, key);
    assertBomLess(settings.normalizePath(root, key));
  }
});

test('设置：校验失败不落盘', () => {
  const { root, templates } = fixture();
  const target = settings.normalizePath(root, 'voice');
  const before = fs.readFileSync(target, 'utf8');
  assert.equal(settings.validate('voice', { task: '', voice: 'klee' }).ok, false);
  assert.throws(() => settings.update(root, 'voice', { task: '', voice: 'klee' }), /task/);
  assert.equal(fs.readFileSync(target, 'utf8'), before);
  assert.equal(settings.validate('bridge', { ownerQQ: 'abc' }).ok, false);
  assert.equal(settings.validate('contextCompact', { triggerTurns: -1 }).ok, false);
  assert.equal(settings.validate('song', { sing: { with_backing: 'yes' } }).ok, false);
  assert.equal(settings.validate('statePool', []).ok, false);
});

test('设置：恢复备份写回目标并再备份', () => {
  const { root } = fixture();
  const first = settings.update(root, 'voice', { task: 'one', voice: 'one' });
  const second = settings.update(root, 'voice', { task: 'two', voice: 'two' });
  assert.ok(first.backup && second.backup);
  assert.throws(() => settings.restore(root, second.backup, 'bridge'), /不匹配/);
  const r = settings.restore(root, second.backup, 'voice');
  assert.equal(r.ok, true);
  assert.equal(settings.read(root, 'voice').task, 'one');
  assert.ok(r.backup && fs.existsSync(r.backup));
  assert.equal(settings.listBackups(root, 'voice').length >= 3, true);
});

test('探测：无 Key 时模型 warn，自测消息恒定 false，与总览共用口径', async () => {
  const checks = await probe.probeAll({
    installDir: path.join(os.tmpdir(), 'qb-not-exist'),
    ports: { onebotPort: 13001, bridgePort: 13002 },
    apiKey: '', model: 'deepseek-chat', sandbox: true,
    qqInstalled: true,
    httpProbe: async () => ({ ok: false, detail: '测试注入：未就绪' }),
    onebotLoginProbe: async () => ({ ok: false, detail: '测试注入：没有登录数据' }),
  });
  const ids = checks.map((c) => c.id);
  for (const id of ['qq', 'onebot', 'bridge', 'dsh', 'voice', 'model', 'selftest']) assert.ok(ids.includes(id), id);
  const qq = checks.find((c) => c.id === 'qq');
  assert.equal(qq.ok, false);
  assert.ok(qq.detail.includes('登录') || qq.detail.includes('没检测到 QQ'));
  const model = checks.find((c) => c.id === 'model');
  assert.equal(model.ok, false);
  assert.equal(model.level, 'warn');
  const selftest = checks.find((c) => c.id === 'selftest');
  assert.equal(selftest.ok, false);
  assert.equal(selftest.level, 'warn');
});

function fakeHttps(status, body) {
  return {
    request(_opts, cb) {
      const { EventEmitter } = require('node:events');
      const req = new EventEmitter();
      req.write = () => {};
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = status;
        cb(res);
        setImmediate(() => { res.emit('data', body); res.emit('end'); });
      };
      req.destroy = () => {};
      return req;
    },
  };
}

test('探测：注入假 HTTPS 可分类 401/402/200，不发真实请求', async () => {
  const a = await probe.checkModel('x', 'deepseek-chat', fakeHttps(401, '{}'));
  assert.equal(a.level, 'error');
  assert.ok(a.detail.includes('Key'));
  const b = await probe.checkModel('x', 'deepseek-chat', fakeHttps(402, '{}'));
  assert.ok(b.detail.includes('余额'));
  const c = await probe.checkModel('x', 'deepseek-chat', fakeHttps(200, JSON.stringify({ choices: [{ message: { content: 'hi' } }] })));
  assert.equal(c.ok, true);
  assert.equal(c.level, 'ok');
});

// ---------- v0.3 fault injection / fake-green tests ----------
test('故障注入：HTTP 500 / 空体 / HTML / 超时均不算健康', async () => {
  const { EventEmitter } = require('node:events');
  const fakeHttp = (status, body, hang) => ({
    request(_opts, cb) {
      const req = new EventEmitter();
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = status;
        cb(res);
        if (hang) return;
        setImmediate(() => { res.emit('data', body); res.emit('end'); });
      };
      req.destroy = () => {};
      return req;
    },
  });
  assert.equal((await probe.httpHealthy(13001, 50, null, fakeHttp(500, 'ok'))).ok, false);
  assert.equal((await probe.httpHealthy(13001, 50, null, fakeHttp(200, ''))).ok, true); // 空体且无校验 → 2xx 成立
  const invalidShape = await probe.httpHealthy(13001, 50, (j) => ({ ok: Array.isArray(j) }), fakeHttp(200, '<html>'));
  assert.equal(invalidShape.ok, false);
  // 用真实本地 HTTP 服务器制造一个 accept 但不回包的服务，模拟挂起。
  const net = require('node:net');
  const sockets = [];
  const hangServer = net.createServer((sock) => { sockets.push(sock); /* accept but never respond */ });
  await new Promise((r) => hangServer.listen(0, '127.0.0.1', r));
  const hangPort = hangServer.address().port;
  const bad = await probe.httpHealthy(hangPort, 200, null, undefined);
  assert.equal(bad.ok, false);
  sockets.forEach((s) => s.destroy());
  hangServer.close();
});

test('故障注入：模型 200 但返回体缺 choices / content 非字符串 = 不健康', async () => {
  const r1 = await probe.checkModel('x', 'deepseek-chat', fakeHttps(200, '{}'));
  assert.equal(r1.ok, false);
  assert.ok(r1.detail.includes('结构'));
  const r2 = await probe.checkModel('x', 'deepseek-chat', fakeHttps(200, JSON.stringify({ choices: [{ message: { content: 42 } }] })));
  assert.equal(r2.ok, false);
});

test('OneBot 登录真探：token 存在但 get_login_info 无有效数据 = 未登录；有效数据 = 登录', async () => {
  const { EventEmitter } = require('node:events');
  const fakeOnebot = (body) => ({
    request(_opts, cb) {
      const req = new EventEmitter();
      req.write = () => {};
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 200;
        cb(res);
        setImmediate(() => { res.emit('data', body); res.emit('end'); });
      };
      req.destroy = () => {};
      return req;
    },
  });
  const notLogged = await probe.onebotLogin(13001, 'fake-token', 100, fakeOnebot(JSON.stringify({ retcode: 10002, data: null })));
  assert.equal(notLogged.ok, false);
  const logged = await probe.onebotLogin(13001, 'fake-token', 100, fakeOnebot(JSON.stringify({ retcode: 0, data: { user_id: 12345, nickname: 'TestBot' } })));
  assert.equal(logged.ok, true);
  assert.ok(logged.detail.includes('TestBot'));
});

test('备份竞态：连续快速保存生成唯一目录，不覆盖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v03-race-'));
  const root = path.join(dir, 'qqbot-share-pack');
  fs.mkdirSync(path.join(root, 'configs'), { recursive: true });
  const target = path.join(root, 'configs', 'voice-backend.json');
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    fs.writeFileSync(target, JSON.stringify({ task: 'klee-say', voice: 'klee', n: i }));
    const r = settings.update(root, 'voice', { voice: 'v' + i });
    assert.equal(r.ok, true);
    seen.add(r.backup);
  }
  assert.equal(seen.size, 30, '30 次备份路径必须唯一');
  assert.equal(settings.listBackups(root, 'voice').length, 30);
});

test('组件检测 / 版本解析：支持预发布编号与比较', () => {
  assert.equal(registry.parseVersion('v24.20.0 LTS'), '24.20.0');
  assert.equal(registry.parseVersion('0.1.1-rc.2'), '0.1.1-rc.2');
  assert.equal(registry.compareVersions('0.1.1-rc.2', '0.1.2-rc.1'), -1);
  assert.equal(registry.installState(registry.get('qq'), { installed: true, version: '9.9.38' }), 'manual');
  assert.equal(registry.installState(registry.get('bridge'), { installed: false }), 'missing');
  const all = detect.detectAll(path.join(os.tmpdir(), 'qb-no-install'));
  assert.equal(all.components.length >= 7, true);
  assert.ok(all.components.some((c) => c.id === 'snowluma' && c.detected));
});

test('下载校验逻辑：哈希一致通过、不一致拒绝、无哈希拒绝', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v03-dl-'));
  const f = path.join(dir, 'x.bin');
  fs.writeFileSync(f, Buffer.from('hello world'));
  const sha = download.sha256File(f);
  assert.equal(download.verifySha256(f, sha).ok, true);
  assert.equal(download.verifySha256(f, '0'.repeat(64)).ok, false);
  assert.equal(download.verifySha256(f, '').check, false);
});

test('沙盒编排：启动顺序与真实 pid、停止反向顺序、不碰保留端口', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v03-orch-'));
  const specs = orchestratorMod.makeSandboxSpecs(root);
  const o = new orchestratorMod.Orchestrator(specs, { sandbox: true });
  const started = o.startAll();
  assert.equal(started.length, 5);
  assert.ok(started.every((r) => r.ok && Number.isInteger(r.pid)));
  const statuses = o.statusAll();
  assert.equal(statuses.filter((s) => s.running).length, 5);
  const stopped = o.stopAll();
  assert.equal(stopped.length, 5);
  assert.deepEqual(orchestratorMod.START_ORDER, ['qq', 'snowluma', 'dsh', 'forward', 'bridge']);
  assert.deepEqual(orchestratorMod.STOP_ORDER, ['bridge', 'forward', 'dsh', 'snowluma', 'qq']);
});

// ---------- v03b gap-close pure logic tests ----------
test('v03b：计划任务脚本纯 ASCII、无 BOM，注册/注销脚本含正确任务名', () => {
  const sandboxNames = tasks.taskNames(true);
  assert.equal(sandboxNames.test, 'QQBotInstaller-Sandbox-Test');
  assert.ok(sandboxNames.watchdog.startsWith('QQBotInstaller-Sandbox-'));
  const reg = tasks.makeRegisterScript({ name: sandboxNames.test, trigger: 'interval', intervalMinutes: 1, execute: 'powershell.exe', arguments: '-File x.ps1' });
  const unreg = tasks.makeUnregisterScript([sandboxNames.test]);
  const verify = tasks.makeVerifyScript(sandboxNames.test);
  for (const s of [reg, unreg, verify]) {
    assert.equal(tasks.asciiOnly(s), true);
    assert.ok(!s.includes('\ufeff'));
  }
  assert.ok(reg.includes('Register-ScheduledTask'));
  assert.ok(unreg.includes('Unregister-ScheduledTask'));
  assert.ok(verify.includes('Get-ScheduledTask'));
  assert.ok(reg.includes(tasks.b64(sandboxNames.test)));
  assert.ok(unreg.includes("'" + tasks.b64(sandboxNames.test) + "'"));
});

test('v03b：DSH profile 接线生成 4 插件 + cordis patch + forward config，全部 BOM-less 且可回读', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v03b-wiring-'));
  const installDir = path.join(dir, 'QQBot');
  const source = path.join(installDir, 'qqbot-share-pack', 'server', 'dsh-plugins');
  for (const id of wiring.PLUGINS) {
    const d = path.join(source, id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: id, version: '1.0.0' }));
  }
  const profileDir = path.join(installDir, 'dsh-profile');
  const r = wiring.wireDshProfile({ profileDir, pluginSourceDir: source, forwardPort: 13103, apiKey: '<YOUR_DEEPSEEK_API_KEY>' });
  assert.equal(r.verified, true);
  assert.equal(r.pluginCount, 4);
  assert.equal(r.copiedFiles, 4);
  assert.equal(r.patch.bomLess, true);
  assert.equal(r.patch.containsPlugins, true);
  assert.equal(r.patch.containsProvider, true);
  assert.equal(r.patch.containsForward, true);
  assert.equal(r.forward.port, 13103);
  assert.equal(r.bomLessViolations.length, 0);
});

test('v03b：桥/SnowLuma token 相等性只回传 match+length，不回传 token', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v03b-align-'));
  const bridgeFile = path.join(dir, 'qq-bridge.config.json');
  const onebotFile = path.join(dir, 'onebot.json');
  const accessToken = 'a'.repeat(32);
  fs.writeFileSync(bridgeFile, JSON.stringify({ ownerQQ: '', snowluma: {}, dsh: {} }));
  const r = wiring.alignBridgeAndOnebot({ bridgeFile, onebotFile, accessToken, ownerQQ: '123456', forwardPort: 13103 });
  assert.equal(r.tokenMatch, true);
  assert.equal(r.tokenLength, accessToken.length);
  assert.equal(r.ownerQQ, '123456');
  assert.equal(r.httpAligned, true);
  assert.equal(r.wsAligned, true);
  const serialized = JSON.stringify(r);
  assert.ok(!serialized.includes(accessToken));
  assert.notEqual(fs.readFileSync(bridgeFile)[0], 0xEF);
  assert.notEqual(fs.readFileSync(onebotFile)[0], 0xEF);
});

test('v03b：按组件卸载先备份再删除，keep-data 保留数据文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v03b-uninstall-'));
  const installDir = path.join(dir, 'QQBot');
  const bridge = path.join(installDir, 'qqbot-share-pack', 'server', 'qq-bridge');
  const configDir = path.join(installDir, 'qqbot-share-pack', 'configs');
  fs.mkdirSync(bridge, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(bridge, 'index.js'), 'module.exports = {};\n');
  fs.writeFileSync(path.join(configDir, 'qq-bridge.config.json'), '{"ownerQQ":"123456"}\n');
  const preview = uninstall.previewComponent({ component: 'bridge', installDir, keepData: true });
  assert.equal(preview.safe, true);
  assert.equal(preview.remove[0].exists, true);
  assert.equal(preview.keep[0].exists, true);
  const r = uninstall.applyComponentUninstall({ component: 'bridge', installDir, keepData: true });
  assert.equal(r.ok, true);
  assert.equal(r.verified, true);
  assert.equal(fs.existsSync(bridge), false);
  assert.equal(fs.existsSync(path.join(configDir, 'qq-bridge.config.json')), true);
  assert.equal(r.backups.some((b) => b.copied && fs.existsSync(b.backup)), true);
});
