'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// v0.2 白名单：渲染进程只能调用这些 IPC 通道
const CHANNELS = [
  'app:meta', 'env:check', 'path:validate', 'path:default', 'ports:probe',
  'install:components', 'install:log', 'qq:detect', 'qq:launch', 'qq:token',
  'api:models', 'api:test', 'config:get', 'config:set',
  'start:run', 'start:stop', 'start:restart', 'start:selfcheck', 'probe:all',
  'log:export', 'uninstall:preview', 'uninstall:apply', 'backup:create', 'backup:restore',
  'autostart:set', 'autostart:get', 'dialog:open', 'shell:open', 'sandbox:paths', 'shot:capture',
  'settings:list', 'settings:read', 'settings:update', 'settings:validate',
  'settings:backups', 'settings:restore', 'ledgers:read', 'roles:list',
  'tasks:status', 'tokens:rotate',
  'components:list', 'components:detect', 'orchestration:status', 'orchestration:logs',
  'tasks:set', 'tasks:sandbox-test', 'wiring:setup', 'config:align',
  'uninstall:component-preview', 'uninstall:component-apply',
  'watchdog:patrol', 'watchdog:events',
  'features:catalog', 'features:resolve', 'features:cascade',
  'features:manifest-write', 'features:manifest-read', 'features:status', 'features:load', 'features:uninstall',
  'market:catalog', 'market:update', 'market:filter', 'market:probe-routes',
  'market:download', 'market:load', 'market:switch', 'market:uninstall', 'market:installed',
  'update:config', 'update:config-set', 'update:check', 'update:download',
  'update:apply', 'update:current', 'update:rollback', 'update:sandbox-selftest',
  'pmarket:catalog', 'pmarket:update', 'pmarket:filter', 'pmarket:installed',
  'pmarket:load', 'pmarket:disable', 'pmarket:uninstall',
  'migration:preview-export', 'migration:export', 'migration:preview-import',
  'migration:import', 'migration:selfcheck',
  'diag:preview', 'diag:generate',
];

function invoke(channel, payload) {
  if (!CHANNELS.includes(channel)) return Promise.reject(new Error('通道未授权: ' + channel));
  return ipcRenderer.invoke(channel, payload);
}

contextBridge.exposeInMainWorld('api', {
  invoke,
  onLog: (cb) => ipcRenderer.on('log:line', (_e, line) => cb(line)),
  onState: (cb) => ipcRenderer.on('app:state', (_e, s) => cb(s)),
  onInstallProgress: (cb) => ipcRenderer.on('install:progress', (_e, p) => cb(p)),
  onMarketProgress: (cb) => ipcRenderer.on('market:progress', (_e, p) => cb(p)),
  capture: (name) => invoke('shot:capture', name),
});

contextBridge.exposeInMainWorld('_captureChannel', 'shot:capture');
