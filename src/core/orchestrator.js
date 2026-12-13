'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const log = require('./log');

const START_ORDER = ['qq', 'snowluma', 'dsh', 'forward', 'bridge'];
const STOP_ORDER = START_ORDER.slice().reverse();

function makeSandboxSpecs(root) {
  const dir = path.join(root, 'sandbox-v03', 'orchestration');
  return {
    qq: { name: 'QQ（沙盒替身）', command: process.execPath, args: ['-e', 'setInterval(function(){},1000)'], cwd: dir, port: 13101, probe: '/', log: path.join(dir, 'qq.log') },
    snowluma: { name: 'SnowLuma（沙盒替身）', command: process.execPath, args: ['-e', 'setInterval(function(){},1000)'], cwd: dir, port: 13102, probe: '/', log: path.join(dir, 'snowluma.log') },
    dsh: { name: 'DSH（沙盒替身）', command: process.execPath, args: ['-e', 'setInterval(function(){},1000)'], cwd: dir, port: 13103, probe: '/', log: path.join(dir, 'dsh.log') },
    forward: { name: '转发桥（沙盒替身）', command: process.execPath, args: ['-e', 'setInterval(function(){},1000)'], cwd: dir, port: 13104, probe: '/', log: path.join(dir, 'forward.log') },
    bridge: { name: '消息桥（沙盒替身）', command: process.execPath, args: ['-e', 'setInterval(function(){},1000)'], cwd: dir, port: 13105, probe: '/', log: path.join(dir, 'bridge.log') },
  };
}

class Orchestrator {
  constructor(specs, options) {
    this.specs = specs || {};
    this.options = options || {};
    this.processes = {};
    this.logs = log.createLogger({ level: 'debug' });
    this.sandbox = this.options.sandbox !== false;
  }

  status(id) {
    const p = this.processes[id];
    return { id, running: !!(p && p.exitCode === null && !p.killed), pid: p ? p.pid : null, exitCode: p ? p.exitCode : null };
  }

  statusAll() { return START_ORDER.map((id) => this.status(id)); }

  startOne(id) {
    const spec = this.specs[id];
    if (!spec) return { ok: false, message: '未知组件：' + id };
    if (this.status(id).running) return { ok: true, already: true, id, pid: this.processes[id].pid };
    if (!this.sandbox && spec.sandboxOnly) return { ok: false, message: '生产模式没有该组件的可信启动命令' };
    fs.mkdirSync(spec.cwd || path.dirname(spec.log || 'log'), { recursive: true });
    const child = spawn(spec.command, spec.args || [], {
      cwd: spec.cwd || process.cwd(),
      env: Object.assign({}, process.env, spec.env || {}),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stream = (buf) => { const s = log.sanitize(buf.toString()); this.logs.info(id + ': ' + s.trim()); if (spec.log) fs.appendFileSync(spec.log, s); };
    if (child.stdout) child.stdout.on('data', stream);
    if (child.stderr) child.stderr.on('data', stream);
    child.on('error', (e) => this.logs.error(id + ' start error: ' + e.message));
    child.on('exit', (code) => this.logs.info(id + ' exit ' + code));
    this.processes[id] = child;
    return { ok: true, id, pid: child.pid };
  }

  stopOne(id) {
    const p = this.processes[id];
    if (!p || p.exitCode !== null) return { ok: true, id, stopped: false, message: '本来就没在运行' };
    try { p.kill(); } catch (e) { return { ok: false, message: e.message }; }
    return { ok: true, id, stopped: true, pid: p.pid };
  }

  startAll() {
    return START_ORDER.filter((id) => this.specs[id]).map((id) => this.startOne(id));
  }

  stopAll() {
    return STOP_ORDER.filter((id) => this.processes[id]).map((id) => this.stopOne(id));
  }

  restartAll() {
    const stopped = this.stopAll();
    const started = this.startAll();
    return { stopped, started };
  }

  aggregatedLogs() { return this.logs.lines(); }
}

module.exports = { Orchestrator, makeSandboxSpecs, START_ORDER, STOP_ORDER };
