'use strict';

// Component catalog: official/original-author source + pinned SHA-256, or manual guidance.
// Every URL below was confirmed on 2026-12-13. Sources without a verifiable public URL are
// marked manual=true; the UI must show manual guidance instead of pretending auto-install.
const COMPONENTS = {
  node: {
    id: 'node', name: 'Node.js 运行时', version: '24.20.0 LTS', required: true,
    file: 'node-v24.20.0-win-x64.zip',
    url: 'https://nodejs.org/dist/v24.20.0/node-v24.20.0-win-x64.zip',
    sha256: '6cac9ffbca8f6a47091e4b5c772e0606049c3871cb67d900c0cedde630e545ba',
    source: 'https://nodejs.org/dist/v24.20.0/SHASUMS256.txt',
    kind: 'zip', executable: 'node-v24.20.0-win-x64/node.exe',
  },
  dsh: {
    id: 'dsh', name: 'DeepSeek Harness 桌面版（DeepSeek 官方）', version: '0.3.0-rc.1', required: true,
    file: '', url: '', sha256: '', source: 'https://download.deepseek.com/dsh-desk/feeds/win-x64/',
    kind: 'nsis',
    silentArgs: ['/S'],
    official: true,
    feedChannel: 'nightly',
    feedUrl: 'https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml',
    signer: 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.',
    resolvedAtInstall: true,
    note: 'DeepSeek 官方桌面版，发行方 Hangzhou DeepSeek Artificial Intelligence Co., Ltd.。'
      + '安装时实时解析官方 feed（nightly.yml）取得版本/大小/SHA-512，校验哈希并核对 Authenticode 签名后才静默安装；'
      + '官方 feed 不可达时如实报错，不会自动换成社区包。',
  },
  dshCommunity: {
    id: 'dshCommunity', name: 'DSH Desktop 社区发行版（web-casa，回退选项）', version: '0.2.18', required: false,
    file: 'DSH.Desktop_0.2.18_x64-setup.exe',
    url: 'https://github.com/web-casa/DeepSeek-Harness-Desktop/releases/download/v0.2.18/DSH.Desktop_0.2.18_x64-setup.exe',
    sha256: 'e09592f44c3a223421243969e99dd81441893b3660dc0b99ebf25ab7afdf2b36',
    source: 'https://github.com/web-casa/DeepSeek-Harness-Desktop/releases/expanded_assets/v0.2.18',
    kind: 'nsis',
    silentArgs: ['/S'],
    official: false,
    fallback: true,
    label: '社区回退',
    note: '社区仓库 web-casa/DeepSeek-Harness-Desktop 的 Release，不是 DeepSeek 官方桌面版。'
      + '只在官方 feed 不可用、且你明确选择时使用；默认不勾选。',
  },
  snowluma: {
    id: 'snowluma', name: 'SnowLuma 协议端', version: '2.x（本机检测）', required: true,
    file: '', url: '', sha256: '', source: 'https://github.com/SnowLuma/SnowLuma',
    kind: 'manual', manual: true,
    note: '原 GitHub Release 已不可用（实查 404）；不编造下载地址。原作者 npm 发布的是 @snowluma/sdk（SDK，不是协议端运行时），不能替代 SnowLuma 本体，见 snowluma-sdk 条目。',
  },
  snowlumaSdk: {
    id: 'snowlumaSdk', name: 'SnowLuma SDK（原作者 npm 官方包）', version: '2.4.2', required: false,
    file: 'snowluma-sdk-2.4.2.tgz',
    url: 'https://registry.npmjs.org/@snowluma/sdk/-/sdk-2.4.2.tgz',
    sha256: '07b25b9fed90a18e3506a223cd9aa529c776073555fb785799b60ea1a10d9ce5',
    integrity: 'sha512-57rNH/FwyDpkbDLyjwsrQwNCZu2a5QXQC78fVqxY4o/qOVVqLlW+T9yOzk1nz4RSDiuk2lr57sq38EMHOom0FA==',
    source: 'https://registry.npmjs.org/@snowluma/sdk',
    kind: 'npm-tarball', manual: false,
    note: '原作者 MotricSeven 发布、repository 指向 SnowLuma/SnowLuma/packages/sdk；这是 SDK，不是 SnowLuma 协议端安装包。仅沙盒 npm pack 校验，不自动替换本体。',
  },
  qq: {
    id: 'qq', name: 'QQ NT（Windows）', version: '9.9.38.55173', required: true,
    file: '', url: '', sha256: '', source: 'https://pc.qq.com/detail/14/detail_35094.html',
    kind: 'manual', manual: true,
    note: '腾讯官方页面手动下载安装；安装器不伪造静默安装，不自动运行来源不明的包。',
  },
  bridge: {
    id: 'bridge', name: 'QQ 消息桥 + 4 插件', version: '0.3.0', required: true,
    file: 'qqbot-share-pack.zip', url: '', sha256: '',
    source: '随包离线载荷（resources/payload/qqbot-share-pack.zip）',
    kind: 'offline',
    note: '随安装器提供，离线解压，不访问外部源。',
  },
  voice: {
    id: 'voice', name: '语音 TTS', version: '', required: false,
    file: '', url: '', sha256: '', source: '', kind: 'manual', manual: true,
    note: '默认不装。模型权重只给下载指引与目录配置，不捆绑、不虚构接口。',
  },
  singing: {
    id: 'singing', name: '唱歌管线', version: '', required: false,
    file: '', url: '', sha256: '', source: '', kind: 'manual', manual: true,
    note: '默认不装。只给目录配置，不捆绑权重。',
  },
  imagegen: {
    id: 'imagegen', name: '生图供应商', version: '', required: false,
    file: '', url: '', sha256: '', source: '', kind: 'manual', manual: true,
    note: '默认不装。DeepSeek 官方 API 不提供生图；只配置第三方门禁。',
  },
};

function list() {
  return Object.values(COMPONENTS).map((c) => Object.assign({}, c));
}

function get(id) {
  return COMPONENTS[id] ? Object.assign({}, COMPONENTS[id]) : null;
}

function parseVersion(text) {
  if (typeof text === 'number') return String(text);
  if (typeof text !== 'string') return '';
  const m = text.match(/(\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.-]+)?)/);
  return m ? m[1] : '';
}

function compareVersions(a, b) {
  const pa = parseVersion(a).split(/[-+]/)[0].split('.').map(Number);
  const pb = parseVersion(b).split(/[-+]/)[0].split('.').map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function installState(comp, detected) {
  const d = detected || {};
  if (!comp || !comp.id) return 'manual';
  if (comp.manual) return 'manual';
  // Official DSH resolves its version from the live feed at install time, so the
  // catalog version is only a hint: presence wins, and a detected newer build is
  // never downgraded.
  if (comp.official && comp.resolvedAtInstall) return d.installed ? 'installed' : 'missing';
  if (!d.installed) return 'missing';
  const expected = parseVersion(comp.version);
  const actual = parseVersion(d.version || '');
  if (expected && actual && compareVersions(actual, expected) < 0) return 'upgrade';
  return 'installed';
}

module.exports = { COMPONENTS, list, get, parseVersion, compareVersions, installState };
