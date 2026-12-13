'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// v0.3.1 watchdog/revive engine (pure logic, testable without real processes).
// Patrols component pids; when a core component is down it revives in dependency
// order, with per-component cooldown and an hourly cap against restart storms.

const REVIVE_ORDER = ['qq', 'snowluma', 'dsh', 'forward', 'bridge'];

class Watchdog {
  constructor(options) {
    const opts = options || {};
    this.cooldownMs = Number(opts.cooldownMs || 60000);        // per-component min gap between revives
    this.hourlyCap = Number(opts.hourlyCap || 5);               // max revives per component per hour
    this.now = opts.now || (() => Date.now());
    this.spawner = opts.spawner || null;                        // async (id) => { ok, pid }
    this.log = opts.log || (() => {});
    this.lastRevive = {};                                       // id -> ts
    this.reviveTimes = {};                                      // id -> [ts,...]
    this.events = [];
  }

  _log(level, message) {
    const line = { at: new Date(this.now()).toISOString(), level, message };
    this.events.push(line);
    this.log(line);
    return line;
  }

  _withinCap(id, ts) {
    const window = this.reviveTimes[id] || [];
    const recent = window.filter((t) => ts - t < 3600000);
    return recent.length < this.hourlyCap;
  }

  _record(id, ts) {
    const window = (this.reviveTimes[id] || []).filter((t) => ts - t < 3600000);
    window.push(ts);
    this.reviveTimes[id] = window;
    this.lastRevive[id] = ts;
  }

  // statuses: [{ id, running, pid }]
  patrol(statuses) {
    const ts = this.now();
    const down = REVIVE_ORDER.filter((id) => statuses.some((s) => s.id === id && !s.running));
    if (down.length === 0) {
      this._log('info', 'patrol: all core components running');
      return { ok: true, revived: [], skipped: [], down: [] };
    }
    const revived = [];
    const skipped = [];
    for (const id of down) { // dependency order guaranteed by REVIVE_ORDER
      const last = this.lastRevive[id] || 0;
      if (ts - last < this.cooldownMs) {
        skipped.push({ id, reason: 'cooldown', remainingMs: this.cooldownMs - (ts - last) });
        this._log('warn', 'patrol: ' + id + ' down but in cooldown, skip this round');
        continue;
      }
      if (!this._withinCap(id, ts)) {
        skipped.push({ id, reason: 'hourly-cap', count: (this.reviveTimes[id] || []).length });
        this._log('error', 'patrol: ' + id + ' exceeded hourly revive cap (' + this.hourlyCap + '/h), skip to avoid restart storm');
        continue;
      }
      if (this.spawner) {
        const r = this.spawner(id);
        if (r && r.ok) {
          this._record(id, ts);
          revived.push({ id, pid: r.pid });
          this._log('info', 'patrol: revived ' + id + ' pid=' + r.pid);
        } else {
          skipped.push({ id, reason: 'spawn-failed', message: r && r.message });
          this._log('error', 'patrol: revive ' + id + ' failed: ' + ((r && r.message) || 'unknown'));
        }
      } else {
        skipped.push({ id, reason: 'no-spawner' });
      }
    }
    return { ok: true, revived, skipped, down };
  }
}

// Stand-in process manager for sandbox proof: spawn a long-lived node process
// per component, record pid, kill to simulate crash.
class SandboxProcs {
  constructor(rootDir) {
    this.dir = rootDir;
    this.procs = {};
  }
  spawn(id, scriptFile) {
    const child = spawn(process.execPath, ['-e', 'setInterval(function(){},1000)'], {
      cwd: this.dir, windowsHide: true, stdio: 'ignore',
    });
    this.procs[id] = child;
    return { id, pid: child.pid };
  }
  status(id) {
    const p = this.procs[id];
    return { id, running: !!(p && p.exitCode === null && !p.killed), pid: p ? p.pid : null };
  }
  statusAll() { return Object.keys(this.procs).map((id) => this.status(id)); }
  kill(id) {
    const p = this.procs[id];
    if (!p || p.exitCode !== null) return { ok: false };
    try { p.kill(); } catch (_) { return { ok: false }; }
    return { ok: true, pid: p.pid };
  }
  stopAll() { return Object.keys(this.procs).map((id) => this.kill(id)); }
}

module.exports = { Watchdog, SandboxProcs, REVIVE_ORDER };
