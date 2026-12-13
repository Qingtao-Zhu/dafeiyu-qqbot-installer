'use strict';
// v0.6.2 single source of truth for the public version + build identifier.
// The value is intentionally plain and public (no hidden watermark, no backdoor):
// UI and update-manifest both read from here, so they can never disagree.
const BUILD_ID = '0.6.2+build.20261214.1';

function readPkgVersion() {
  try { return require('../../package.json').version || ''; } catch (_) { return ''; }
}

function buildInfo() {
  const version = readPkgVersion();
  return {
    version,
    buildId: BUILD_ID,
    display: 'v' + version + ' · 构建号 ' + BUILD_ID,
    consistent: BUILD_ID.startsWith(version + '+build.'),
  };
}

module.exports = { BUILD_ID, buildInfo, readPkgVersion };
