'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sha512File(file) {
  const hash = crypto.createHash('sha512');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
  try {
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      hash.update(buf.slice(0, n));
      pos += n;
    }
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function verifySha256(file, expected) {
  if (!expected) return { ok: false, check: false, reason: 'missing-expected-checksum' };
  const actual = sha256File(file);
  return { ok: actual.toLowerCase() === String(expected).toLowerCase(), check: true, actual, expected };
}

function fetchStream(url, onProgress, timeoutMs, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, value) => { if (!done) { done = true; err ? reject(err) : resolve(value); } };
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const req = impl.get(u, { timeout: timeoutMs || 30000, headers: { 'User-Agent': 'QQBotInstaller/0.3' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          const left = redirectsLeft === undefined ? 5 : redirectsLeft;
          if (left <= 0) return finish(new Error('重定向次数过多'));
          return fetchStream(new URL(res.headers.location, u).toString(), onProgress, timeoutMs, left - 1).then((v) => finish(null, v), finish);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return finish(new Error('下载失败：HTTP ' + res.statusCode));
        }
        const total = Number(res.headers['content-length'] || 0);
        let received = 0;
        const chunks = [];
        res.on('data', (d) => {
          received += d.length;
          chunks.push(d);
          if (onProgress) onProgress({ received, total, percent: total ? Math.min(99, Math.floor(received * 100 / total)) : 0 });
        });
        res.on('end', () => finish(null, Buffer.concat(chunks)));
        res.on('error', finish);
      });
      req.on('timeout', () => { req.destroy(); finish(new Error('下载超时')); });
      req.on('error', finish);
    } catch (e) { finish(e); }
  });
}

async function downloadVerified(url, expectedSha, destFile, onProgress) {
  const buf = await fetchStream(url, onProgress);
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (!expectedSha) throw new Error('该组件没有可信 SHA-256，拒绝执行');
  if (actual.toLowerCase() !== String(expectedSha).toLowerCase()) {
    throw new Error('校验失败：下载文件的 SHA-256 与官方源公布值不一致，已拒绝执行');
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, buf);
  return { ok: true, file: destFile, bytes: buf.length, sha256: actual };
}

// Stream to disk (not into RAM) and verify SHA-512 against the official feed value.
// The official desktop artifact is ~300 MB, so buffering it whole would be wasteful;
// the file is written to `<dest>.part` and only renamed after the hash matches.
async function downloadVerifiedSha512(url, expectedSha512Base64, destFile, onProgress) {
  if (!expectedSha512Base64) throw new Error('官方 feed 没有 SHA-512，拒绝下载安装');
  const expectedHex = Buffer.from(String(expectedSha512Base64), 'base64').toString('hex').toUpperCase();
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const part = destFile + '.part';
  const hash = crypto.createHash('sha512');
  const out = fs.createWriteStream(part);
  let received = 0;
  try {
    await new Promise((resolve, reject) => {
      let done = false;
      const finish = (err) => { if (!done) { done = true; err ? reject(err) : resolve(); } };
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const req = impl.get(u, { timeout: 60000, headers: { 'User-Agent': 'QQBotInstaller/0.6.1' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          out.close();
          try { fs.rmSync(part, { force: true }); } catch (_) {}
          return downloadVerifiedSha512(new URL(res.headers.location, u).toString(), expectedSha512Base64, destFile, onProgress).then(resolve, reject);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return finish(new Error('下载失败：HTTP ' + res.statusCode));
        }
        const total = Number(res.headers['content-length'] || 0);
        res.on('data', (d) => {
          received += d.length;
          hash.update(d);
          out.write(d);
          if (onProgress) onProgress({ received, total, percent: total ? Math.min(99, Math.floor(received * 100 / total)) : 0 });
        });
        res.on('end', () => { out.end(() => finish(null)); });
        res.on('error', finish);
      });
      req.on('timeout', () => { req.destroy(); finish(new Error('下载超时')); });
      req.on('error', finish);
    });
  } catch (e) {
    try { out.close(); } catch (_) {}
    try { fs.rmSync(part, { force: true }); } catch (_) {}
    throw e;
  }
  const actualHex = hash.digest('hex').toUpperCase();
  if (actualHex !== expectedHex) {
    try { fs.rmSync(part, { force: true }); } catch (_) {}
    throw new Error('校验失败：下载文件的 SHA-512 与官方 feed 不一致，已拒绝执行');
  }
  fs.renameSync(part, destFile);
  return { ok: true, file: destFile, bytes: received, sha512: actualHex };
}

module.exports = { sha256File, sha512File, verifySha256, fetchStream, downloadVerified, downloadVerifiedSha512 };
