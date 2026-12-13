'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const configMod = require('./config');

// v0.6.1 voice model market. Catalog ships as local JSON + optional remote update.
//
// Every entry below was verified on its own source on 2026-12-13:
//   * license  = the HuggingFace model-card `license:` tag, or (for piper voices) the
//                voice's own MODEL_CARD "Dataset License" line;
//   * sha256   = the file's HuggingFace LFS oid read from the tree API (the real file hash);
//   * routes   = both the overseas (huggingface.co) and domestic (hf-mirror.com) URLs were
//                HEAD-checked with redirects followed and returned 200.
// Entries whose weights are non-commercial are kept and flagged (commercial:false +
// nonCommercial:true) so the UI must warn before download; nothing unclear is downloadable.
// No character/celebrity voice models, no reuploads, no login/paywall bypass.

const CATALOG_VERSION = '2026-12-13';
// Catalog revision: bumped whenever the BUNDLED entry set or any license/hash changes.
// The date alone is not enough — v0.3.1 and v0.6.1 both stamp 2026-12-13, so a date
// compare would leave the old 2-entry cache in place forever.
const CATALOG_REVISION = 2;
const CATALOG_FILENAME = 'voice-model-catalog.json';

function defaultCatalog() {
  return {
    version: CATALOG_VERSION,
    revision: CATALOG_REVISION,
    updatedAt: CATALOG_VERSION,
    source: 'local-bundled',
    verifiedAt: '2026-12-13',
    verificationNote: '许可读自 HuggingFace 模型卡 license 标签或 piper voice MODEL_CARD；sha256 读自 HF tree API 的 LFS oid；国内(hf-mirror)+海外(huggingface.co)两条路由均 HEAD 实查可达。',
    entries: [
      {
        "id": "piper-zh-chaowen-medium",
        "name": "Piper 中文 超文 chaowen medium（TTS）",
        "type": "TTS",
        "language": "zh",
        "sizeMB": 61,
        "author": "rhasspy / OHF-Voice (piper-voices)",
        "source": "https://huggingface.co/rhasspy/piper-voices/tree/main/zh/zh_CN/chaowen/medium",
        "license": "MIT（piper-voices 仓库）；训练数据集 CC0（voice MODEL_CARD 实读）",
        "licenseKind": "MIT",
        "datasetLicense": "CC0",
        "commercialUse": "允许（MIT 仓库 + CC0 数据集，两处都无附加限制）",
        "commercial": true,
        "backend": "piper-onnx",
        "routes": {
          "domestic": "https://hf-mirror.com/rhasspy/piper-voices/resolve/main/zh/zh_CN/chaowen/medium/zh_CN-chaowen-medium.onnx",
          "overseas": "https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/chaowen/medium/zh_CN-chaowen-medium.onnx"
        },
        "sha256": "83a5268616ad0aa2d3e2b67158824b5e23b24e0973473ce28859c059457b824e",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（63221984 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "note": "中文女声，许可最干净的中文 piper 音色：仓库 MIT + 数据集 CC0，商用无障碍。",
        "bytes": 63221984
      },
      {
        "id": "piper-zh-huayan-medium",
        "name": "Piper 中文 huayan medium（TTS）",
        "type": "TTS",
        "language": "zh",
        "sizeMB": 61,
        "author": "rhasspy / PlayVoice (piper-voices)",
        "source": "https://huggingface.co/rhasspy/piper-voices/tree/main/zh/zh_CN/huayan/medium",
        "license": "MIT（piper-voices 仓库）；**训练数据集许可 Unknown**（voice MODEL_CARD 实读，来源 github.com/PlayVoice/HuaYan_TTS）",
        "licenseKind": "MIT",
        "datasetLicense": "Unknown",
        "commercialUse": "仓库 MIT 允许，但训练数据集许可未声明 → 商用有不确定性，UI 必须显示该提示",
        "commercial": true,
        "commercialCaveat": true,
        "backend": "piper-onnx",
        "routes": {
          "domestic": "https://hf-mirror.com/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx",
          "overseas": "https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx"
        },
        "sha256": "9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（63201294 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "note": "修正：此前把许可写成「MIT，无附加限制」不准确。仓库是 MIT，但音色卡明写数据集 License: Unknown，因此按「可用但商用待确认」标注。",
        "bytes": 63201294
      },
      {
        "id": "kokoro-82m-onnx-q8",
        "name": "Kokoro-82M v1.0 ONNX（量化 TTS）",
        "type": "TTS",
        "language": "multi",
        "sizeMB": 88,
        "author": "hexgrad → onnx-community",
        "source": "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX",
        "license": "Apache-2.0（HF 模型卡 license 标签实读）",
        "licenseKind": "Apache-2.0",
        "commercialUse": "允许（Apache-2.0，保留版权与许可声明）",
        "commercial": true,
        "backend": "onnx-runtime",
        "routes": {
          "domestic": "https://hf-mirror.com/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_quantized.onnx",
          "overseas": "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_quantized.onnx"
        },
        "sha256": "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（92361116 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "note": "82M 小模型，量化 onnx 约 88MB，多语种（含中文）；Apache-2.0 商用最省心。",
        "bytes": 92361116
      },
      {
        "id": "cosyvoice2-0.5b",
        "name": "CosyVoice2-0.5B（TTS / 声音克隆）",
        "type": "clone",
        "language": "zh",
        "sizeMB": 1200,
        "author": "FunAudioLLM (阿里通义)",
        "source": "https://huggingface.co/FunAudioLLM/CosyVoice2-0.5B",
        "license": "Apache-2.0（HF 模型卡 license 标签实读）",
        "licenseKind": "Apache-2.0",
        "commercialUse": "允许（Apache-2.0）",
        "commercial": true,
        "backend": "cosyvoice",
        "routes": {
          "domestic": "https://hf-mirror.com/FunAudioLLM/CosyVoice2-0.5B/resolve/main/CosyVoice2-0.5B.pt",
          "overseas": "https://huggingface.co/FunAudioLLM/CosyVoice2-0.5B/resolve/main/CosyVoice2-0.5B.pt"
        },
        "sha256": "ff4c2f867674411e0a08cee702996df13fa67c1cd864c06108da88d16d088541",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（450575567 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "note": "0.5B 中文 TTS + 零样本克隆，Apache-2.0；体积大，国内走 hf-mirror。克隆他人音色需自备授权，不提供任何角色音色。",
        "bytes": 450575567
      },
      {
        "id": "melotts-chinese",
        "name": "MeloTTS 中文（TTS）",
        "type": "TTS",
        "language": "zh",
        "sizeMB": 198,
        "author": "myshell-ai",
        "source": "https://huggingface.co/myshell-ai/MeloTTS-Chinese",
        "license": "MIT（HF 模型卡 license 标签实读）",
        "licenseKind": "MIT",
        "commercialUse": "允许（MIT）",
        "commercial": true,
        "backend": "melotts",
        "routes": {
          "domestic": "https://hf-mirror.com/myshell-ai/MeloTTS-Chinese/resolve/main/checkpoint.pth",
          "overseas": "https://huggingface.co/myshell-ai/MeloTTS-Chinese/resolve/main/checkpoint.pth"
        },
        "sha256": "a74e9eadffff065c75eb6dfa040efa72cad23e72cfea70d39190bc174fb97093",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（207770124 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "note": "中英混读友好，CPU 可跑；MIT 许可。",
        "bytes": 207770124
      },
      {
        "id": "melotts-english",
        "name": "MeloTTS 英文（TTS）",
        "type": "TTS",
        "language": "en",
        "sizeMB": 198,
        "author": "myshell-ai",
        "source": "https://huggingface.co/myshell-ai/MeloTTS-English",
        "license": "MIT（HF 模型卡 license 标签实读）",
        "licenseKind": "MIT",
        "commercialUse": "允许（MIT）",
        "commercial": true,
        "backend": "melotts",
        "routes": {
          "domestic": "https://hf-mirror.com/myshell-ai/MeloTTS-English/resolve/main/checkpoint.pth",
          "overseas": "https://huggingface.co/myshell-ai/MeloTTS-English/resolve/main/checkpoint.pth"
        },
        "sha256": "acd278040eaf9536908e2b965273df5a731c44d8f0da66cc5fed7972772ed23c",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（207860748 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "note": "英文音色，与中文同一后端。",
        "bytes": 207860748
      },
      {
        "id": "gpt-sovits-base",
        "name": "GPT-SoVITS 预训练底模（克隆底模）",
        "type": "clone",
        "language": "zh",
        "sizeMB": 148,
        "author": "lj1995 (RVC-Boss)",
        "source": "https://huggingface.co/lj1995/GPT-SoVITS",
        "license": "MIT（HF 模型卡 license 标签实读）",
        "licenseKind": "MIT",
        "commercialUse": "允许（MIT）；但用他人音色训练出的模型需自备授权",
        "commercial": true,
        "backend": "gpt-sovits",
        "routes": {
          "domestic": "https://hf-mirror.com/lj1995/GPT-SoVITS/resolve/main/s1bert25hz-2kh-longer-epoch=68e-step=50232.ckpt",
          "overseas": "https://huggingface.co/lj1995/GPT-SoVITS/resolve/main/s1bert25hz-2kh-longer-epoch=68e-step=50232.ckpt"
        },
        "sha256": "b1c1e17e9c99547a89388f72048cd6e1b41b5a18b170e86a46dfde0324d63eb1",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（155093966 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "selectiveFiles": true,
        "note": "只取底模文件，不打包任何人声/角色权重。",
        "bytes": 155093966
      },
      {
        "id": "chatterbox-multilingual",
        "name": "Chatterbox Multilingual（TTS / 克隆）",
        "type": "clone",
        "language": "multi",
        "sizeMB": 5,
        "author": "ResembleAI",
        "source": "https://huggingface.co/ResembleAI/chatterbox",
        "license": "MIT（HF 模型卡 license 标签实读）",
        "licenseKind": "MIT",
        "commercialUse": "允许（MIT）；输出带水印（作者设计）",
        "commercial": true,
        "backend": "chatterbox",
        "routes": {
          "domestic": "https://hf-mirror.com/ResembleAI/chatterbox/resolve/main/ve.pt",
          "overseas": "https://huggingface.co/ResembleAI/chatterbox/resolve/main/ve.pt"
        },
        "sha256": "4b16d836bc598509860f6fa068165a8bb5e9ac84f05582dfcf278a5a372879f1",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（5698626 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "selectiveFiles": true,
        "note": "多语种含中文；作者在输出里嵌入水印（PerTh），用于溯源，商用前请读其说明。",
        "bytes": 5698626
      },
      {
        "id": "f5-tts-base",
        "name": "F5-TTS v1 Base（TTS / 克隆）",
        "type": "clone",
        "language": "multi",
        "sizeMB": 1286,
        "author": "SWivid (F5-TTS)",
        "source": "https://huggingface.co/SWivid/F5-TTS",
        "license": "CC-BY-NC-4.0（HF 模型卡 license 标签实读）→ **仅限非商业**",
        "licenseKind": "CC-BY-NC-4.0",
        "commercialUse": "禁止商用（CC-BY-NC-4.0）",
        "commercial": false,
        "backend": "f5-tts",
        "routes": {
          "domestic": "https://hf-mirror.com/SWivid/F5-TTS/resolve/main/F5TTS_v1_Base/model_1250000.safetensors",
          "overseas": "https://huggingface.co/SWivid/F5-TTS/resolve/main/F5TTS_v1_Base/model_1250000.safetensors"
        },
        "sha256": "670900fd14e6c458b95da6e9ed317cdb20dbaf7a1c02ac06a05475a9d32b6a38",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（1348435761 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "nonCommercial": true,
        "note": "权重是 CC-BY-NC-4.0：只允许非商业使用。UI 在下载前必须红字提示，商用请勿选。",
        "bytes": 1348435761
      },
      {
        "id": "spark-tts-0.5b",
        "name": "Spark-TTS-0.5B（TTS / 克隆）",
        "type": "clone",
        "language": "zh",
        "sizeMB": 1932,
        "author": "SparkAudio",
        "source": "https://huggingface.co/SparkAudio/Spark-TTS-0.5B",
        "license": "CC-BY-NC-SA-4.0（HF 模型卡 license 标签实读）→ **仅限非商业**",
        "licenseKind": "CC-BY-NC-SA-4.0",
        "commercialUse": "禁止商用（CC-BY-NC-SA-4.0，且要求相同方式共享）",
        "commercial": false,
        "backend": "spark-tts",
        "routes": {
          "domestic": "https://hf-mirror.com/SparkAudio/Spark-TTS-0.5B/resolve/main/LLM/model.safetensors",
          "overseas": "https://huggingface.co/SparkAudio/Spark-TTS-0.5B/resolve/main/LLM/model.safetensors"
        },
        "sha256": "54825baf0a2f6076eb3c78fa1d22a95aee225f59070a8b295f8169db860eb109",
        "sha256Note": "HF LFS oid (sha256)，tree API 实读（2026568968 B）",
        "verifiedAt": "2026-12-13",
        "routesVerified": true,
        "nonCommercial": true,
        "note": "权重 CC-BY-NC-SA-4.0：非商业 + 相同方式共享。UI 下载前红字提示。",
        "bytes": 2026568968
      },
    ],
  };
}

function catalogFile(dataDir) {
  return path.join(dataDir, CATALOG_FILENAME);
}

// Load local catalog; on missing/corrupt local file regenerate bundled default.
//
// The cached file must never shadow a newer bundled catalog: an install that already
// carries the v0.3.1 two-entry cache would otherwise keep showing the OLD licenses
// forever (found in the v0.6.1 sandbox: the UI still listed huayan as "MIT, no extra
// restrictions" after the license note had been corrected). So when the bundled
// catalog is newer than the cache, the bundled one wins and the cache is rewritten.
// A remote-updated catalog that is NEWER than the bundle is still respected.
function loadCatalog(dataDir) {
  const file = catalogFile(dataDir);
  const bundled = defaultCatalog();
  let cat = configMod.readJson(file, null);
  let fromCache = true;
  let replacedStaleCache = false;

  const bundledVersion = String(bundled.version || '');
  const cachedVersion = cat && cat.version ? String(cat.version) : '';
  const cachedRevision = cat && Number.isFinite(Number(cat.revision)) ? Number(cat.revision) : 0;

  if (!cat || !Array.isArray(cat.entries)) {
    cat = bundled;
    fromCache = false;
    configMod.writeJson(file, cat);
  } else if (cat.source !== 'remote' && (cachedRevision < CATALOG_REVISION || cachedVersion < bundledVersion)) {
    // stale bundled-era cache (old 2-entry catalog, or any pre-revision file)
    replacedStaleCache = true;
    const staleEntries = cat.entries.length;
    cat = bundled;
    cat.staleCacheReplaced = { from: cachedVersion || '(none)', fromRevision: cachedRevision, entries: staleEntries, to: bundledVersion, toRevision: CATALOG_REVISION };
    fromCache = false;
    configMod.writeJson(file, cat);
  }

  const bad = cat.entries.filter((e) => !e || typeof e !== 'object' || !e.id || !e.type);
  return {
    ok: bad.length === 0, file, catalog: cat, fromCache,
    entryCount: cat.entries.length, invalid: bad.length,
    version: cat.version, revision: cat.revision || 0, replacedStaleCache,
  };
}

// Remote update: fetch JSON from a configured URL; on failure keep local cache.
function updateCatalog(dataDir, url, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const req = impl.get(u, { timeout: timeoutMs || 15000, headers: { 'User-Agent': 'QQBotInstaller/0.3.1' } }, (res) => {
        let data = '';
        res.on('data', (d) => { data += d; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return finish({ ok: false, message: 'HTTP ' + res.statusCode, fallback: 'local-cache' });
          let json = null;
          try { json = JSON.parse(data); } catch (_) { return finish({ ok: false, message: '响应不是 JSON', fallback: 'local-cache' }); }
          if (!json || !Array.isArray(json.entries)) return finish({ ok: false, message: '目录结构不对', fallback: 'local-cache' });
          configMod.writeJson(catalogFile(dataDir), json);
          finish({ ok: true, file: catalogFile(dataDir), entryCount: json.entries.length, updatedAt: json.updatedAt || '' });
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, message: '超时', fallback: 'local-cache' }); });
      req.on('error', (e) => finish({ ok: false, message: e.message, fallback: 'local-cache' }));
    } catch (e) { finish({ ok: false, message: e.message, fallback: 'local-cache' }); }
  });
}

function filterCatalog(catalog, filter) {
  const f = filter || {};
  return catalog.entries.filter((e) => {
    if (f.type && e.type !== f.type) return false;
    if (f.language && e.language !== f.language) return false;
    if (f.maxSizeMB && Number(e.sizeMB) > Number(f.maxSizeMB)) return false;
    if (f.commercialOnly && (e.commercial === false || e.nonCommercial === true)) return false;
    if (f.query && !String(e.name + ' ' + (e.note || '')).toLowerCase().includes(String(f.query).toLowerCase())) return false;
    return true;
  });
}

function sha256File(file) {
  const buf = fs.readFileSync(file);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// Dual-route download with resume + fallback. Routes tried in order;
// resume uses Range header against a .part file. Returns route actually used.
async function downloadWithRoutes(entry, routesOrder, destFile, onProgress, timeoutMs) {
  // Non-commercial weights must not be silently pulled in a commercial deployment; the
  // caller has to pass allowNonCommercial explicitly after the user acknowledged the flag.
  if (entry && entry.commercial === false && !(arguments[5] && arguments[5].allowNonCommercial)) {
    return { ok: false, blocked: true, message: '该模型权重是非商业许可（' + (entry.licenseKind || 'non-commercial') + '），需先确认用途才能下载' };
  }
  const routes = (routesOrder || ['domestic', 'overseas']).map((k) => ({ key: k, url: (entry.routes || {})[k] }))
    .filter((r) => r.url);
  if (!routes.length) return { ok: false, message: '该条目没有可下载路由' };
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const errors = [];
  for (const route of routes) {
    try {
      const part = destFile + '.part';
      let resumeFrom = 0;
      if (fs.existsSync(part)) resumeFrom = fs.statSync(part).size;
      const buf = await fetchRange(route.url, resumeFrom, onProgress, timeoutMs || 30000);
      const finalBuf = resumeFrom > 0 ? Buffer.concat([fs.readFileSync(part), buf]) : buf;
      fs.writeFileSync(destFile, finalBuf);
      try { fs.rmSync(part, { force: true }); } catch (_) {}
      const result = {
        ok: true, route: route.key, url: route.url, file: destFile,
        bytes: finalBuf.length, resumed: resumeFrom > 0,
        sha256: sha256File(destFile),
        sha256Verified: entry.sha256 ? sha256File(destFile).toLowerCase() === String(entry.sha256).toLowerCase() : null,
      };
      return result;
    } catch (e) {
      errors.push({ route: route.key, message: e.message });
    }
  }
  return { ok: false, message: '两条路由都失败：' + errors.map((e) => e.route + '=' + e.message).join('；'), errors };
}

function fetchRange(url, resumeFrom, onProgress, timeoutMs, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, value) => { if (!done) { done = true; err ? reject(err) : resolve(value); } };
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const headers = { 'User-Agent': 'QQBotInstaller/0.3.1' };
      if (resumeFrom > 0) headers.Range = 'bytes=' + resumeFrom + '-';
      const req = impl.get(u, { timeout: timeoutMs || 30000, headers }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          const left = redirectsLeft === undefined ? 5 : redirectsLeft;
          if (left <= 0) return finish(new Error('重定向次数过多'));
          return fetchRange(new URL(res.headers.location, u).toString(), resumeFrom, onProgress, timeoutMs, left - 1).then((v) => finish(null, v), finish);
        }
        if (res.statusCode === 416) return finish(new Error('断点越界（HTTP 416），已删缓存重试'));
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return finish(new Error('下载失败：HTTP ' + res.statusCode));
        }
        const total = Number(res.headers['content-length'] || 0) + resumeFrom;
        let received = 0;
        const chunks = [];
        res.on('data', (d) => {
          received += d.length;
          chunks.push(d);
          if (onProgress) onProgress({ received: received + resumeFrom, total, percent: total ? Math.min(99, Math.floor((received + resumeFrom) * 100 / total)) : 0 });
        });
        res.on('end', () => finish(null, Buffer.concat(chunks)));
        res.on('error', finish);
      });
      req.on('timeout', () => { req.destroy(); finish(new Error('下载超时')); });
      req.on('error', finish);
    } catch (e) { finish(e); }
  });
}

// Reachability/speed probe (used for auto route pick; no big downloads).
function probeRoute(url, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const u = new URL(url);
      const impl = u.protocol === 'https:' ? https : http;
      const start = Date.now();
      const req = impl.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'HEAD', timeout: timeoutMs || 6000, headers: { 'User-Agent': 'QQBotInstaller/0.3.1' } }, (res) => {
        res.resume();
        finish({ ok: res.statusCode < 500, status: res.statusCode, ms: Date.now() - start, url });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, message: '超时', url }); });
      req.on('error', (e) => finish({ ok: false, message: e.message, url }));
      req.end();
    } catch (e) { finish({ ok: false, message: e.message, url }); }
  });
}

async function autoPickRoute(entry, routesOrder) {
  const candidates = (routesOrder || ['domestic', 'overseas']).map((k) => ({ key: k, url: (entry.routes || {})[k] })).filter((r) => r.url);
  const results = [];
  for (const c of candidates) {
    const r = await probeRoute(c.url);
    results.push(Object.assign({ key: c.key }, r));
  }
  const okRoutes = results.filter((r) => r.ok).sort((a, b) => (a.ms || 99999) - (b.ms || 99999));
  return { picked: okRoutes.length ? okRoutes[0].key : null, probed: results };
}

// Load installed model into voice/singing backend dir + update config readback.
function loadModel(dataDir, entryId, options) {
  const opts = options || {};
  const cat = configMod.readJson(catalogFile(dataDir), null);
  const entry = cat && (cat.entries || []).find((e) => e.id === entryId);
  if (!entry) return { ok: false, message: '目录里没有该模型：' + entryId };
  if (entry.infoOnly) return { ok: false, message: '该条目仅信息展示（许可/来源不明），不可加载' };
  const backendDir = path.join(opts.installDir || '', 'qqbot-share-pack', 'configs', entry.backend === 'rvc' ? 'rvc-weights' : 'voice-weights');
  const modelDir = path.join(backendDir, entry.id);
  fs.mkdirSync(modelDir, { recursive: true });
  const srcFile = opts.downloadedFile;
  if (srcFile && fs.existsSync(srcFile)) fs.copyFileSync(srcFile, path.join(modelDir, path.basename(srcFile)));
  const configFile = path.join(opts.installDir || '', 'qqbot-share-pack', 'configs', 'voice-backend.json');
  const cfg = configMod.readJson(configFile, null) || { task: 'tts', voice: 'default' };
  cfg.voice = entry.id;
  cfg.backend = entry.backend;
  cfg.modelDir = modelDir;
  configMod.writeJson(configFile, cfg);
  const back = configMod.readJson(configFile, null);
  const voiceMatch = back.voice === entry.id;
  return {
    ok: voiceMatch, modelDir, configFile,
    voiceAfter: back.voice, backendAfter: back.backend,
    files: fs.existsSync(modelDir) ? fs.readdirSync(modelDir) : [],
    message: voiceMatch ? '已加载并切换当前音色（配置回读一致）' : '配置回读不一致，加载失败',
  };
}

// Uninstall installed model: delete weights, optionally keep config entry.
function uninstallModel(dataDir, entryId, options) {
  const opts = options || {};
  const keepConfig = !!opts.keepConfig;
  const cat = configMod.readJson(catalogFile(dataDir), null);
  const entry = cat && (cat.entries || []).find((e) => e.id === entryId);
  if (!entry) return { ok: false, message: '目录里没有该模型：' + entryId };
  const backendDir = path.join(opts.installDir || '', 'qqbot-share-pack', 'configs', entry.backend === 'rvc' ? 'rvc-weights' : 'voice-weights');
  const modelDir = path.join(backendDir, entry.id);
  let removedWeights = false;
  if (fs.existsSync(modelDir)) {
    fs.rmSync(modelDir, { recursive: true, force: true });
    removedWeights = !fs.existsSync(modelDir);
  }
  const configFile = path.join(opts.installDir || '', 'qqbot-share-pack', 'configs', 'voice-backend.json');
  let configAfter = null;
  if (!keepConfig && fs.existsSync(configFile)) {
    const cfg = configMod.readJson(configFile, null);
    if (cfg && cfg.voice === entry.id) {
      cfg.voice = 'default';
      cfg.modelDir = '';
      configMod.writeJson(configFile, cfg);
    }
    configAfter = configMod.readJson(configFile, null);
  } else if (fs.existsSync(configFile)) {
    configAfter = configMod.readJson(configFile, null);
  }
  return {
    ok: removedWeights, entryId, modelDir, removedWeights,
    configKept: keepConfig, voiceAfter: configAfter ? configAfter.voice : null,
    message: removedWeights ? (keepConfig ? '权重已删，配置保留' : '权重与配置都已清理') : '该模型本来就没安装',
  };
}

function installedModels(dataDir, installDir) {
  const cat = configMod.readJson(catalogFile(dataDir), null);
  if (!cat) return [];
  const out = [];
  for (const e of cat.entries) {
    if (e.infoOnly) continue;
    const dir = path.join(installDir || '', 'qqbot-share-pack', 'configs', e.backend === 'rvc' ? 'rvc-weights' : 'voice-weights', e.id);
    out.push({ id: e.id, name: e.name, installed: fs.existsSync(dir), dir });
  }
  return out;
}

module.exports = {
  CATALOG_VERSION, CATALOG_FILENAME, defaultCatalog, catalogFile, loadCatalog,
  updateCatalog, filterCatalog, downloadWithRoutes, fetchRange, probeRoute,
  autoPickRoute, loadModel, uninstallModel, installedModels, sha256File,
};
