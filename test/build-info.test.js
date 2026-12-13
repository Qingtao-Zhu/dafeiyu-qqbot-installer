'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
const { BUILD_ID, buildInfo } = require('../src/core/build-info');
const upd = require('../src/core/update');

test('build-info: package version and BUILD_ID are consistent (single source of truth)', () => {
  assert.equal(pkg.version, '0.6.2');
  assert.match(BUILD_ID, /^0\.6\.2\+build\.20261214\.1$/);
  const info = buildInfo();
  assert.equal(info.version, pkg.version);
  assert.equal(info.buildId, BUILD_ID);
  assert.equal(info.consistent, true);
  assert.ok(info.display.includes(pkg.version));
  assert.ok(info.display.includes(BUILD_ID));
});

test('build-info: update-manifest schema accepts the shared BUILD_ID and rejects a drifted one', () => {
  const good = {
    version: pkg.version, buildId: BUILD_ID,
    files: [{ name: 'a.exe', size: 1, sha256: 'a'.repeat(64) }],
  };
  assert.equal(upd.validateManifest(good).ok, true);
  assert.equal(upd.validateManifest(Object.assign({}, good, { buildId: pkg.version })).ok, false);
});
