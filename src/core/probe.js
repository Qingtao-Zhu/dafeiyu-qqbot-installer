'use strict';
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');

function row(id, name, ok, level, detail) {
  return { id, name, ok: !!ok, level, detail };
}

function detectQQ() {
  const candidates = [
    'C:\\Program Files (x86)\\Tencent\\QQ\\QQ.exe',
    'C:\\Program Files\\Tencent\\QQ\\QQ.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Tencent\\QQ\\QQ.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Tencent\\QQ\\QQ.exe'),
  ];
  return candidates.some((p) => p && fs.existsSync(p));
}

// 旧口径把任何 HTTP 响应（含 500/HTML/空 body）算健康，必须修掉。
// 成功判据：2xx + 可选 body 校验函数通过；超时/挂起/非 2xx/结构不对一律 unhealthy。
function httpHealthy(port, timeoutMs, validateBody, impl) {
  return new Promise((resolve) => {
    const lib = impl || http;
    let settled = false;
    const finish = (ok, detail) => { if (!settled) { settled = true; resolve({ ok, detail }); } };
    let raw = '';
    let status = 0;
    let bodyDone = false;
    const evaluate = () => {
      if (!bodyDone || !status) return;
      if (status < 200 || status >= 300) return finish(false, 'HTTP ' + status + ' 不是 2xx');
      if (validateBody) {
        let parsed = raw;
        try { parsed = JSON.parse(raw); } catch (_) { return finish(false, '返回体不是合法 JSON'); }
        const r = validateBody(parsed);
        if (r && r.ok === false) return finish(false, r.message || '返回体结构不符合预期');
      }
      return finish(true, 'HTTP ' + status + ' 且返回体结构有效');
    };
    try {
      const req = lib.request({ hostname: '127.0.0.1', port, path: '/', method: 'GET', timeout: timeoutMs || 1200 }, (res) => {
        status = res.statusCode;
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
        res.on('data', (d) => { raw += d; });
        res.on('end', () => { bodyDone = true; evaluate(); });
        res.on('error', (e) => finish(false, e.message));
      });
      req.on('timeout', () => { req.destroy(); finish(false, '连接超时'); });
      req.on('error', (e) => finish(false, e.message));
      req.end();
    } catch (e) { finish(false, e.message); }
  });
}

// OneBot v11 get_login_info 真探：2xx + retcode/status + data.user_id + data.nickname。
// token 只用于请求头，不作为登录证据；token 存在但接口不返回有效登录信息 = 未登录。
function onebotLogin(port, token, timeoutMs, impl, pathOverride) {
  return new Promise((resolve) => {
    const lib = impl || http;
    const body = JSON.stringify({ action: 'get_login_info', params: {}, echo: 'qqbot-installer-probe' });
    let settled = false;
    const finish = (ok, detail, info) => { if (!settled) { settled = true; resolve({ ok, detail, info }); } };
    try {
      const req = lib.request({
        hostname: '127.0.0.1', port,
        path: pathOverride || '/', method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, token ? { Authorization: 'Bearer ' + token } : {}),
        timeout: timeoutMs || 2500,
      }, (res) => {
        let raw = '';
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
        res.on('data', (d) => { raw += d; });
        res.on('end', () => {
          const status = res.statusCode;
          if (status < 200 || status >= 300) return finish(false, 'OneBot HTTP ' + status + '，不能证明已登录');
          let j = null;
          try { j = JSON.parse(raw); } catch (_) { return finish(false, 'OneBot 返回体不是 JSON'); }
          if (!j || typeof j !== 'object') return finish(false, 'OneBot 返回体结构不对');
          const data = j.data || j.result;
          const okRet = j.retcode === 0 || j.retcode === undefined;
          const userId = data && (data.user_id !== undefined ? data.user_id : data.userId);
          const nickname = data && (data.nickname || data.nick);
          if (!okRet || !userId || typeof nickname !== 'string' || !nickname.trim()) {
            return finish(false, 'OneBot 没有返回有效的 get_login_info 登录数据');
          }
          return finish(true, '已登录：' + nickname + '（' + String(userId).slice(0, 4) + '***）', { userId, nickname });
        });
        res.on('error', (e) => finish(false, e.message));
      });
      req.on('timeout', () => { req.destroy(); finish(false, 'OneBot 探测超时'); });
      req.on('error', (e) => finish(false, e.message));
      req.write(body);
      req.end();
    } catch (e) { finish(false, e.message); }
  });
}

function isChatCompletionShape(json) {
  return !!(json && typeof json === 'object' && Array.isArray(json.choices) && json.choices.length > 0 && json.choices[0] && typeof json.choices[0] === 'object');
}

// 校验 DeepSeek /chat/completions：必须 2xx + choices[0].message.content 是字符串。
function checkModel(apiKey, model, httpsImpl) {
  return new Promise((resolve) => {
    if (!apiKey) {
      resolve(row('model', '模型可达', false, 'warn', '还没填 API Key'));
      return;
    }
    const impl = httpsImpl || https;
    const body = JSON.stringify({ model: model || 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }], max_tokens: 5, stream: false });
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = impl.request({
        hostname: 'api.deepseek.com', port: 443, path: '/chat/completions', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: 'Bearer ' + apiKey },
        timeout: 15000,
      }, (res) => {
        let raw = '';
        res.on('data', (d) => { raw += d; });
        res.on('end', () => {
          const status = res.statusCode;
          let json = null;
          try { json = JSON.parse(raw); } catch (_) {}
          if (status >= 200 && status < 300 && isChatCompletionShape(json) && typeof (json.choices[0].message || {}).content === 'string') {
            return finish(row('model', '模型可达', true, 'ok', '连接成功，返回体结构正确'));
          }
          if (status === 401) return finish(row('model', '模型可达', false, 'error', 'Key 无效：请确认复制完整'));
          if (status === 402) return finish(row('model', '模型可达', false, 'error', '余额不足：请到开放平台充值后再试'));
          if (status === 429) return finish(row('model', '模型可达', false, 'warn', '请求太频繁，稍等几秒再试'));
          if (json && json.error && json.error.message) return finish(row('model', '模型可达', false, 'error', '接口报错：' + String(json.error.message).slice(0, 120)));
          return finish(row('model', '模型可达', false, 'error', '接口返回异常（HTTP ' + status + '），未通过结构校验'));
        });
        res.on('error', (e) => finish(row('model', '模型可达', false, 'warn', '网络不通：' + e.message)));
      });
      req.on('timeout', () => { req.destroy(); finish(row('model', '模型可达', false, 'warn', '网络不通：连接超时')); });
      req.on('error', (e) => finish(row('model', '模型可达', false, 'warn', '网络不通：' + e.message)));
      req.write(body);
      req.end();
    } catch (e) {
      finish(row('model', '模型可达', false, 'warn', '网络不通：' + e.message));
    }
  });
}

async function probeAll(opts) {
  const o = opts || {};
  const checks = [];
  const qqInstalled = typeof o.qqInstalled === 'boolean' ? o.qqInstalled : detectQQ();
  const onebotPort = o.ports && o.ports.onebotPort ? o.ports.onebotPort : 13001;
  const bridgePort = o.ports && o.ports.bridgePort ? o.ports.bridgePort : 13002;

  const login = await (o.onebotLoginProbe || onebotLogin)(onebotPort, o.onebotToken || '', 2500, o.httpImpl, o.onebotPath);
  checks.push(row('qq', 'QQ 登录', login.ok, login.ok ? 'ok' : 'warn',
    login.ok ? login.detail : (qqInstalled ? ('已安装 QQ，但' + login.detail) : '没检测到 QQ；' + login.detail)));

  if (o.httpProbe) {
    const one = await o.httpProbe(onebotPort);
    const bri = await o.httpProbe(bridgePort);
    checks.push(row('onebot', 'OneBot 服务', one.ok, one.ok ? 'ok' : 'warn', '端口 ' + onebotPort + '：' + one.detail));
    checks.push(row('bridge', '消息桥', bri.ok, bri.ok ? 'ok' : 'warn', '端口 ' + bridgePort + '：' + bri.detail));
  } else {
    const one = await httpHealthy(onebotPort, 1800);
    const bri = await httpHealthy(bridgePort, 1800);
    checks.push(row('onebot', 'OneBot 服务', one.ok, one.ok ? 'ok' : 'warn', '端口 ' + onebotPort + '：' + one.detail));
    checks.push(row('bridge', '消息桥', bri.ok, bri.ok ? 'ok' : 'warn', '端口 ' + bridgePort + '：' + bri.detail));
  }

  const installDir = o.installDir || path.join(__dirname, '..', '..', 'sandbox', 'QQBot');
  const pluginsDir = path.join(installDir, 'qqbot-share-pack', 'server', 'dsh-plugins');
  const dshReady = fs.existsSync(pluginsDir);
  checks.push(row('dsh', 'DSH 插件', dshReady, dshReady ? 'ok' : 'warn', dshReady ? '插件文件已就位（文件存在不等于插件已加载）' : '未找到插件文件'));

  const voicePath = o.voicePath || path.join(installDir, 'qqbot-share-pack', 'configs', 'voice-backend.json');
  let voiceReady = false;
  let voiceDetail = '没有 voice-backend.json，语音后端未安装';
  try {
    if (fs.existsSync(voicePath)) {
      const v = JSON.parse(fs.readFileSync(voicePath, 'utf8').replace(/^\uFEFF/, ''));
      voiceReady = !!(v && v.task && v.voice);
      voiceDetail = voiceReady ? ('已配置后端：' + v.task + ' / ' + v.voice) : '后端配置不完整';
    }
  } catch (_) { voiceDetail = 'voice-backend.json 解析失败'; }
  checks.push(row('voice', '语音后端', voiceReady, voiceReady ? 'ok' : 'warn', voiceDetail));

  checks.push(await checkModel(o.apiKey, o.model));
  checks.push(row('selftest', '自测消息', false, 'warn', '需要你在 QQ 里给机器人发一条消息确认；程序不会假装发出真实消息'));
  return checks;
}

module.exports = { probeAll, checkModel, detectQQ, httpHealthy, onebotLogin, isChatCompletionShape };
