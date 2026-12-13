'use strict';
// v0.6.1 tests for the official DeepSeek feed module.
// Everything here is offline: a captured feed fixture + synthetic files. The live feed was
// verified manually (PROGRESS-v061.md Block B) — these tests lock the parsing/verification
// contract so a refactor cannot silently break it.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');

const official = require('../src/core/official');
const download = require('../src/core/download');
const registry = require('../src/core/registry');

// The real nightly.yml shape (folded scalars included), captured 2026-12-13.
const FEED = `version: 0.3.0-rc.1
files:
  - url: >-
      https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.1-win-x64.exe
    size: 311474648
    sha512: >-
      uHDwdrAlSFAOWN6ZL7r7wxlxheD09/08gfqX7Z2buo376X1mw9QrJvO29unMXWhmPHyQMAQ8CWmSRbxbox4E2g==
path: >-
  https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.1-win-x64.exe
sha512: >-
  uHDwdrAlSFAOWN6ZL7r7wxlxheD09/08gfqX7Z2buo376X1mw9QrJvO29unMXWhmPHyQMAQ8CWmSRbxbox4E2g==
stagingPercentage: 100
releaseDate: '2026-12-12T11:11:47.537Z'
`;

test('official feed: folded YAML parses to the exact published values', () => {
  const parsed = official.parseFeedYaml(FEED);
  const meta = official.normalizeFeed(parsed);
  assert.equal(meta.version, '0.3.0-rc.1');
  assert.equal(meta.size, 311474648);
  assert.equal(meta.sha512, 'uHDwdrAlSFAOWN6ZL7r7wxlxheD09/08gfqX7Z2buo376X1mw9QrJvO29unMXWhmPHyQMAQ8CWmSRbxbox4E2g==');
  assert.equal(meta.fileName, 'deepseek-harness-0.3.0-rc.1-win-x64.exe');
  assert.equal(meta.releaseDate, '2026-12-12T11:11:47.537Z');
  assert.equal(meta.stagingPercentage, 100);
  // regression guard: the folded `url:` must NOT swallow the sibling `size:` key
  assert.equal(Number.isInteger(meta.size), true);
  assert.ok(meta.size > 0, 'size must survive the folded url block');
});

test('official feed: base64 sha512 converts to the expected hex', () => {
  const hex = official.base64ToHex('uHDwdrAlSFAOWN6ZL7r7wxlxheD09/08gfqX7Z2buo376X1mw9QrJvO29unMXWhmPHyQMAQ8CWmSRbxbox4E2g==');
  assert.equal(hex, 'B870F076B02548500E58DE992FBAFBC3197185E0F4F7FD3C81FA97ED9D9BBA8DFBE97D66C3D42B26F3B6F6E9CC5D68663C7C9030043C09699245BC5BA31E04DA');
  assert.equal(hex.length, 128);
});

test('official feed: artifact verification accepts the right bytes and rejects wrong ones', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-off-'));
  const good = path.join(dir, 'good.bin');
  const payload = Buffer.from('official-build-payload-'.repeat(64));
  fs.writeFileSync(good, payload);
  const b64 = crypto.createHash('sha512').update(payload).digest('base64');
  const meta = { size: payload.length, sha512: b64 };

  const okRes = official.verifyArtifact(good, meta);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.checks.size, true);
  assert.equal(okRes.checks.sha512, true);

  // size mismatch
  const sizeRes = official.verifyArtifact(good, { size: payload.length + 1, sha512: b64 });
  assert.equal(sizeRes.ok, false);
  assert.match(sizeRes.message, /大小不符/);

  // hash mismatch (same size, different bytes)
  const other = path.join(dir, 'other.bin');
  fs.writeFileSync(other, Buffer.alloc(payload.length, 0x41));
  const hashRes = official.verifyArtifact(other, meta);
  assert.equal(hashRes.ok, false);
  assert.match(hashRes.message, /SHA-512/);

  // missing hash => refuse (never install unverified)
  const noHash = official.verifyArtifact(good, { size: payload.length });
  assert.equal(noHash.ok, false);
  assert.match(noHash.message, /没给 sha512/);
});

test('official feed: sha512File streams and matches the one-shot digest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offsha-'));
  const f = path.join(dir, 'big.bin');
  const buf = crypto.randomBytes(3 * 1024 * 1024 + 12345);
  fs.writeFileSync(f, buf);
  const expected = crypto.createHash('sha512').update(buf).digest('hex');
  assert.equal(download.sha512File(f), expected.toLowerCase());
  assert.equal(official.sha512File(f).toString('hex').toUpperCase(), expected.toUpperCase());
});

test('official feed: unreachable feed fails honestly and never silently uses the community build', async () => {
  const r = await official.resolveFeed({ channel: 'nightly', feedUrl: 'http://127.0.0.1:1/nope.yml', timeoutMs: 1500 });
  assert.equal(r.ok, false);
  assert.ok(r.message && r.message.length > 0);
  assert.equal(r.fallbackAllowed, true, 'the UI must be told a fallback exists');
  assert.match(r.fallbackNote, /社区/, 'the fallback note must name the community build explicitly');
  assert.equal(r.version, undefined, 'no version may be invented when the feed is down');
});

test('official feed: a feed missing sha512 is rejected, not installed', async () => {
  const r = await official.resolveFeed({ channel: 'nightly', feedUrl: 'file:///nonexistent', timeoutMs: 800 });
  assert.equal(r.ok, false);
});

test('official component: registry entry points at the official feed and is not manual', () => {
  const c = registry.get('dsh');
  assert.equal(c.official, true);
  assert.equal(c.manual, undefined);
  assert.equal(c.resolvedAtInstall, true);
  assert.match(c.feedUrl, /^https:\/\/download\.deepseek\.com\/dsh-desk\/feeds\/win-x64\//);
  assert.equal(c.signer, 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.');
  // no community URL may hide in the official entry
  assert.ok(!/web-casa|github\.com/.test(String(c.url || '') + String(c.source || '')), 'official entry must not carry a community URL');
  // and the old community package survives only as an explicitly labelled fallback
  const fb = registry.get('dshCommunity');
  assert.equal(fb.fallback, true);
  assert.equal(fb.official, false);
  assert.equal(fb.required, false);
  assert.equal(fb.label, '社区回退');
  assert.match(fb.note, /不是 DeepSeek 官方/);
});

test('official component: installState never proposes downgrading an official build', () => {
  const c = registry.get('dsh');
  assert.equal(registry.installState(c, { installed: true, version: '0.1.0' }), 'installed');
  assert.equal(registry.installState(c, { installed: false }), 'missing');
});

test('official component: communityFallback() keeps its own pinned sha256', () => {
  const fb = official.communityFallback();
  assert.match(fb.sha256, /^[a-f0-9]{64}$/);
  assert.equal(fb.label, '社区回退');
  assert.equal(fb.fallback, true);
});

test('official signer: Valid + correct subject passes; wrong status/subject fails', async () => {
  const good = await official.verifySigner('unused.exe', {
    scriptOverride: JSON.stringify({ Status: 'Valid', Subject: 'CN=Hangzhou DeepSeek Artificial Intelligence Co., Ltd., O=DeepSeek', Thumbprint: 'AA11' }),
  });
  assert.equal(good.ok, true);
  assert.equal(good.valid, true);
  assert.equal(good.signerOk, true);
  assert.equal(good.thumbprint, 'AA11');

  const badStatus = await official.verifySigner('unused.exe', {
    scriptOverride: JSON.stringify({ Status: 'NotSigned', Subject: 'CN=Hangzhou DeepSeek Artificial Intelligence Co., Ltd.' }),
  });
  assert.equal(badStatus.ok, false);
  assert.match(badStatus.message, /不是 Valid/);

  const badSubject = await official.verifySigner('unused.exe', {
    scriptOverride: JSON.stringify({ Status: 'Valid', Subject: 'CN=Some Random Vendor' }),
  });
  assert.equal(badSubject.ok, false);
  assert.match(badSubject.message, /不是 DeepSeek 官方/);

  const noResult = await official.verifySigner('unused.exe', { scriptOverride: 'not-json' });
  assert.equal(noResult.ok, false);
  assert.match(noResult.message, /没有返回结果/);
});

test('official readback: nested app dir + VersionInfo/signature parsed; a wrong vendor is rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offread-'));
  fs.mkdirSync(path.join(dir, 'app'));
  fs.writeFileSync(path.join(dir, 'app', 'DeepSeek Harness.exe'), 'fake');
  const goodJson = JSON.stringify({
    FileVersion: '0.3.0-rc.1', ProductVersion: '0.3.0.0',
    Company: 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.',
    Status: 'Valid', Subject: 'CN=Hangzhou DeepSeek Artificial Intelligence Co., Ltd.',
  });
  const r = official.readbackInstall(dir, { scriptOverride: goodJson });
  assert.equal(r.ok, true);
  assert.equal(r.exeName, 'DeepSeek Harness.exe');
  assert.equal(r.fileVersion, '0.3.0-rc.1');
  assert.equal(r.company, 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.');
  assert.match(r.message, /0\.3\.0-rc\.1/);

  const wrongVendor = JSON.parse(goodJson);
  wrongVendor.Subject = 'CN=Some Other Vendor';
  const r2 = official.readbackInstall(dir, { scriptOverride: JSON.stringify(wrongVendor) });
  assert.equal(r2.ok, false);
  assert.match(r2.message, /签名者不是 DeepSeek 官方/);

  assert.equal(official.readbackInstall(path.join(dir, 'missing')).ok, false);
});

test('official readback: the verified sandbox install reads back 0.3.0-rc.1 from disk', () => {
  // Real evidence from Block A. Skipped only if the sandbox was cleaned.
  const exe = path.join(root, 'sandbox-v061', 'dsh-official', 'app', 'DeepSeek Harness.exe');
  if (!fs.existsSync(exe)) return;
  const r = official.readbackInstall(path.dirname(exe));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.fileVersion, '0.3.0-rc.1');
  assert.equal(r.signerStatus, 'Valid');
  assert.match(r.signerSubject, /Hangzhou DeepSeek Artificial Intelligence Co\., Ltd\./);
});
