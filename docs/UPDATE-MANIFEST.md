# 更新清单（update-manifest.json）Schema — v0.4.0

发布管线 `node tools/release.cjs` 每次构建后自动生成 `dist/update-manifest.json`，
放在 3 个安装产物旁边，由安装器「软件更新」页拉取、校验后驱动一键升级。

## 文件示例

```json
{
  "version": "0.4.0",
  "releasedAt": "2026-12-13 17:30",
  "channel": "stable",
  "minUpdater": "0.4.0",
  "notes": "v0.4.0：新增应用内更新检查与一键升级…",
  "files": [
    {
      "name": "QQBotInstaller Setup 0.4.0.exe",
      "size": 78192459,
      "sha256": "CCD4ABC6…64 位大写十六进制…",
      "kind": "nsis-installer",
      "label": "NSIS 安装版"
    }
  ]
}
```

## 字段说明

| 字段 | 必填 | 类型 / 格式 | 说明 |
|---|---|---|---|
| `version` | ✅ | `x.y.z`（可带 `-prerelease` 后缀） | 新版本号；安装器与当前版本做数值段比较，只升不降 |
| `releasedAt` | 建议 | `YYYY-MM-DD HH:mm` | 发布时间，仅展示 |
| `channel` | 建议 | `stable` \| `beta` | 更新通道，当前安装器只消费 `stable` |
| `minUpdater` | 建议 | 版本号 | 支持本清单所需的最低安装器版本；低于它提示先手动升级 |
| `notes` | 建议 | 字符串 | 本版更新说明（人话，展示在更新页） |
| `files` | ✅ | 数组，≥1 项 | 安装产物清单，每项见下 |
| `files[].name` | ✅ | 字符串 | 产物文件名；下载 URL = 清单 URL 所在目录 + 该文件名 |
| `files[].size` | ✅ | 正整数（字节） | 与实际文件字节数严格一致，不符即拒绝 |
| `files[].sha256` | ✅ | 64 位十六进制 | 文件 SHA-256；不一致即丢弃下载、不碰已装版本 |
| `files[].kind` | 可选 | `nsis-installer` / `portable-exe` / `portable-zip` | 产物类型标注 |
| `files[].label` | 可选 | 字符串 | 中文展示名 |

## 校验与回滚语义（安装器侧）

1. **检查**：按更新源 `routeOrder` 逐路拉清单；任一路成功即用该清单，全部失败给人话错误。
2. **下载**：产物 URL = 清单地址同目录 + `files[].name`；SHA-256 与 size 双重校验，失败自动换路，双路都败保留缓存不动。
3. **升级**：产物先落到 `versions/<新版本>/`，再跑 selfcheck 钩子，**通过才翻转 `versions/current.json`**。
4. **回滚**：任一步（写目录 / selfcheck / 回读）失败 → 新版本目录删除、`current.json` 指回旧版本；旧版本目录始终保留在 `versions/` 下。
5. **显式回退**：`rollback()` 读 `versions/backup/previous.json` 指针回到上一版。

## 更新源配置

`<dataDir>/update-source.json`（软件更新页可改、保存即回读验证）：

```json
{
  "version": 1,
  "routes": { "domestic": "https:// domestic mirror /…/update-manifest.json", "overseas": "https://…/update-manifest.json" },
  "routeOrder": ["domestic", "overseas"],
  "channel": "stable",
  "notes": "国内加速镜像优先，海外兜底"
}
```

沙盒验收可用 `file:///D:/.../update-manifest.json` 或本地 HTTP 源（13000 段端口）。
