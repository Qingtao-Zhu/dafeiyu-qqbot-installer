'use strict';

// 日志脱敏：把 API key / token / QQ 号 / 内网 IP / 邮箱 统一打码
function sanitize(text) {
  if (typeof text !== 'string') return text;
  let s = text;
  // sk-xxx 形态的 API key
  s = s.replace(/\bsk-[A-Za-z0-9._-]{12,}/g, 'sk-***REDACTED***');
  // Bearer / token= / apiKey= 后跟的值
  s = s.replace(/\b(Bearer\s+|(?:api[_-]?key|token|access[_-]?token|secret)\s*[:=]\s*)([A-Za-z0-9._-]{12,})/gi, (m, p, v) => p + '***REDACTED***');
  // 内网 IP
  s = s.replace(/\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g, '<INTERNAL-IP>');
  // QQ 号（5-12 位），只打码明显独立的长号
  s = s.replace(/\b[1-9]\d{7,11}\b/g, '<QQ>');
  // 邮箱
  s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<EMAIL>');
  return s;
}

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
function createLogger(opts) {
  opts = opts || {};
  const lines = [];
  const min = LEVELS[opts.level || 'info'];
  function log(level, msg) {
    if (LEVELS[level] < min) return;
    const line = '[' + new Date().toISOString() + '] [' + level.toUpperCase() + '] ' + sanitize(String(msg));
    lines.push(line);
    if (opts.console) console.log(line);
    if (lines.length > 2000) lines.shift();
  }
  return {
    debug: (m) => log('debug', m),
    info: (m) => log('info', m),
    warn: (m) => log('warn', m),
    error: (m) => log('error', m),
    lines: () => lines.slice(),
    text: () => lines.join('\n'),
    clear: () => { lines.length = 0; },
  };
}

module.exports = { sanitize, createLogger };
