'use strict';
const net = require('node:net');

const RESERVED_PORTS = [3000, 3001, 2688, 9900, 8000]; // 活 bot 栈占用，绝不能碰

// 纯逻辑：给定已占用端口集合，选一批空闲端口；跳过保留端口
function pickPorts(used, preferred, count) {
  const occupied = new Set((used || []).map(Number));
  const prefs = preferred || [];
  const chosen = [];
  const push = (p) => {
    if (!Number.isInteger(p) || p < 1 || p > 65535) return false;
    if (occupied.has(p) || RESERVED_PORTS.includes(p) || chosen.includes(p)) return false;
    chosen.push(p);
    occupied.add(p);
    return true;
  };
  for (const p of prefs) {
    if (chosen.length >= (count || prefs.length)) break;
    push(p);
  }
  let candidate = 13001;
  while (chosen.length < (count || prefs.length)) {
    if (!occupied.has(candidate) && !RESERVED_PORTS.includes(candidate)) {
      chosen.push(candidate);
      occupied.add(candidate);
    }
    candidate++;
    if (candidate > 65535) break;
  }
  return chosen;
}

function isReserved(port) {
  return RESERVED_PORTS.includes(Number(port));
}

// 真实探测：监听 127.0.0.1 判断端口是否可占用
function probePort(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen(port, host || '127.0.0.1', () => {
      server.close(() => resolve(true));
    });
  });
}

async function probeMany(ports, host) {
  const out = {};
  for (const p of ports) out[p] = await probePort(p, host);
  return out;
}

module.exports = { RESERVED_PORTS, pickPorts, isReserved, probePort, probeMany };
