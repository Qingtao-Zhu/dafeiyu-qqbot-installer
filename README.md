# dafeiyu-qqbot-installer（v0.6.2）

## 这是什么

给完全不懂电脑的 AI 小白用的 QQ Bot 一键安装与控制中心（Windows）：向导式安装 Node.js、DeepSeek 官方桌面版、消息桥与配置；SnowLuma / QQ 为手动步；控制中心提供模型连接、功能管理、插件市场、诊断包、软件更新等页面。

- 版本：`0.6.2`
- 公开构建号：`0.6.2+build.20261214.1`（单一源码 `src/core/build-info.js`，UI 与 update-manifest 共用；公开透明，非隐蔽水印）

## 快速开始

```bash
npm install
npm test          # 单测全绿才可用于发布
npm start         # 启动 Electron 安装器（开发模式）
npm run dist      # 构建 Setup exe + portable exe
```

三产物（见 Releases 下载）：

| 文件 | 用途 |
|---|---|
| `QQBotInstaller Setup 0.6.2.exe` | NSIS 安装版 |
| `QQBotInstaller 0.6.2.exe` | 便携 exe |
| `QQBotInstaller-0.6.2-portable.zip` | 便携 zip |

## 文档

- [README.md](README.md) — 主文档（使用条件与举报、组件来源、向导、控制中心、沙盒测试、已知限制）
- [docs/snowluma-bridge.md](docs/snowluma-bridge.md) — SnowLuma 能力边界（仅 QQ、四种适配器、多账号、WebUI/SDK/MCP、手动步与许可原因）
- [docs/UPDATE-MANIFEST.md](docs/UPDATE-MANIFEST.md) — 更新清单 schema
- [docs/UPDATE-VERIFY.md](docs/UPDATE-VERIFY.md) — 更新源校验说明（只信任官方公开仓库 Release、SHA256SUMS、现有校验与后续项）
- [LICENSE](LICENSE) — PolyForm Noncommercial 1.0.0
- [SHA256SUMS.txt](SHA256SUMS.txt) — v0.6.2 三产物 + update-manifest 的 SHA-256 清单（可与 `dist/` 同名录一致）

## 使用条件

本软件**免费使用**；禁止盗用收费、倒卖、冒充官方；保留署名。举报盗用收费请走本仓库 [Issues](https://github.com/Qingtao-Zhu/dafeiyu-qqbot-installer/issues)。许可为 [PolyForm Noncommercial 1.0.0](LICENSE)：仅限非商业用途。

## 第三方组件

SnowLuma（源码可见非商业、EULA 须书面授权、手动步不捆绑）、DSH 官方版（DeepSeek 条款）、Node/Electron 及依赖、语音模型目录各条目许可独立——本安装器许可不覆盖第三方组件。
