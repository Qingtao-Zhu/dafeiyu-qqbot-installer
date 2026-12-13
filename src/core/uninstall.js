'use strict';
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const COMPONENTS = {
  bridge: {
    id: 'bridge', label: 'QQ 消息桥程序',
    remove: ['qqbot-share-pack/server/qq-bridge', 'qqbot-share-pack/server/qq-bridge-copy'],
    keep: ['qqbot-share-pack/configs', 'qqbot-share-pack/backups'],
    backup: ['qqbot-share-pack/configs/qq-bridge.config.json', 'qqbot-share-pack/configs/state'],
  },
  bridgeFull: {
    id: 'bridgeFull', label: 'QQ 消息桥（含数据，整机删除用）',
    remove: ['qqbot-share-pack/server/qq-bridge', 'qqbot-share-pack/server/qq-bridge-copy', 'qqbot-share-pack/configs', 'qqbot-share-pack/backups'],
    keep: [],
    backup: ['qqbot-share-pack/configs/qq-bridge.config.json', 'qqbot-share-pack/configs/state'],
  },
  node: {
    id: 'node', label: 'Node.js 运行时',
    remove: ['node'],
    keep: [],
    backup: [],
  },
  dsh: {
    id: 'dsh', label: 'DSH Desktop',
    remove: ['dsh'],
    keep: ['dsh-profile'],
    backup: ['dsh-profile/cordis.patch.yml', 'dsh-profile/forward-bridge.config.json'],
  },
  dshProfile: {
    id: 'dshProfile', label: 'DSH 独立 profile',
    remove: ['dsh-profile/plugins'],
    keep: ['dsh-profile/cordis.patch.yml', 'dsh-profile/forward-bridge.config.json'],
    backup: ['dsh-profile/cordis.patch.yml', 'dsh-profile/forward-bridge.config.json'],
  },
  forward: {
    id: 'forward', label: '转发桥配置',
    remove: ['dsh-profile/forward-bridge.config.json'],
    keep: [],
    backup: ['dsh-profile/forward-bridge.config.json'],
  },
};

function listComponents() {
  return Object.keys(COMPONENTS).map((id) => ({ id, label: COMPONENTS[id].label }));
}

function resolveUnder(root, rel) {
  const base = path.resolve(root);
  const target = path.resolve(base, rel);
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('路径越界，拒绝操作');
  return target;
}

function exists(p) { return fs.existsSync(p); }

function previewComponent(options) {
  const opts = options || {};
  const spec = COMPONENTS[opts.component];
  if (!spec) throw new Error('未知组件：' + opts.component);
  const root = path.resolve(opts.installDir);
  if (!path.isAbsolute(opts.installDir)) throw new Error('installDir 必须是绝对路径');
  const remove = spec.remove.map((rel) => resolveUnder(root, rel));
  const keep = spec.keep.map((rel) => resolveUnder(root, rel));
  const backup = spec.backup.map((rel) => resolveUnder(root, rel));
  return {
    component: spec.id, label: spec.label, keepData: !!opts.keepData,
    installDir: root,
    remove: remove.map((p) => ({ path: p, exists: exists(p) })),
    keep: keep.map((p) => ({ path: p, exists: exists(p), willKeep: !!opts.keepData })),
    backup: backup.map((p) => ({ path: p, exists: exists(p) })),
    safe: remove.every((p) => p.startsWith(root + path.sep)),
  };
}

function uniqueBackupDir(backupRoot, component) {
  fs.mkdirSync(backupRoot, { recursive: true });
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const base = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
  for (let n = 0; ; n++) {
    const candidate = path.join(backupRoot, component + '-' + base + '-' + String(n).padStart(3, '0'));
    if (!exists(candidate)) return candidate;
  }
}

function copyInto(src, destRoot) {
  if (!exists(src)) return { source: src, backup: null, copied: false };
  const st = fs.statSync(src);
  const dest = path.join(destRoot, path.basename(src));
  fs.mkdirSync(destRoot, { recursive: true });
  if (st.isDirectory()) {
    fs.cpSync(src, dest, { recursive: true, force: true });
    return { source: src, backup: dest, copied: true, kind: 'dir' };
  }
  fs.copyFileSync(src, dest);
  return { source: src, backup: dest, copied: true, kind: 'file' };
}

function applyComponentUninstall(options) {
  const opts = options || {};
  const preview = previewComponent(opts);
  if (!preview.safe) return { ok: false, message: '检测到越界路径，已停止' };
  const backupRoot = path.resolve(opts.backupRoot || path.join(path.resolve(opts.installDir), 'backups'));
  const dir = uniqueBackupDir(backupRoot, preview.component);
  const backups = [];
  for (const item of preview.backup) {
    if (item.exists) backups.push(copyInto(item.path, dir));
  }
  const removed = [];
  for (const item of preview.remove) {
    if (!item.exists) { removed.push({ path: item.path, removed: false, existsAfter: false, message: '本来就不存在' }); continue; }
    fs.rmSync(item.path, { recursive: true, force: true });
    removed.push({ path: item.path, removed: true, existsAfter: exists(item.path) });
  }
  const kept = preview.keep.map((item) => ({ path: item.path, exists: exists(item.path), kept: !!opts.keepData && exists(item.path), willKeep: !!opts.keepData && exists(item.path) }));
  const verified = removed.every((r) => !r.existsAfter) && kept.every((k) => !k.willKeep || k.exists) &&
    backups.every((b) => !b.copied || exists(b.backup));
  return {
    ok: verified, verified, component: preview.component, keepData: !!opts.keepData,
    backupDir: dir, backups, removed, kept,
    message: verified ? '组件已卸载；数据按选择保留/删除，配置已先备份' : '卸载后核验失败，请检查',
  };
}

module.exports = { COMPONENTS, listComponents, previewComponent, applyComponentUninstall };
