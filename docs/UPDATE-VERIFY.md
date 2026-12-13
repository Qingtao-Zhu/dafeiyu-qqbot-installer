# 更新源校验说明（v0.6.2）

只信任**官方公开仓库 Release**（https://github.com/Qingtao-Zhu/dafeiyu-qqbot-installer）。不要把从论坛、网盘、群文件拿到的安装包当官方更新。

## 下载后核对 SHA256SUMS

发布目录随三产物提供 `SHA256SUMS.txt`，每行是标准两列格式（可被 `sha256sum -c` 直接校验）：

```
<64 位 SHA-256>  <文件名>
```

在产物所在目录执行（Windows 可用 Git Bash / WSL / 任意带 coreutils 的 shell）：

```bash
sha256sum -c SHA256SUMS.txt
```

注意：`SHA256SUMS.txt` 同时包含 `update-manifest.json` 的哈希；校验时该文件必须在同目录。

## 应用内更新如何校验（现有实现，如实写）

实现见 `src/core/update.js`，schema 见 [UPDATE-MANIFEST.md](UPDATE-MANIFEST.md)：

1. 从更新源拉 `update-manifest.json`，逐字段校验 schema：`version`、`files[].name/size/sha256` 必填，哈希必须是 64 位十六进制。
2. 下载产物时按 `files[].name` 与清单所在目录拼 URL；下载后计算 SHA-256 并比对 `files[].sha256`，同时比对 `files[].size`；不一致就删除缓存、拒绝落盘。
3. 升级先落到 `versions/<新版本>/`，跑自检钩子，通过后才翻转 `versions/current.json`；任一步失败都保留旧版本不动，并可显式回退。
4. `minUpdater` 检查最低可用安装器版本，防止旧安装器误用新清单。

## 关于签名（不编造）

- 当前更新清单与产物**没有实现数字签名验签机制**（没有作者公钥签名文件、没有验签代码）。完整性校验只靠 SHA-256 + 大小比对；它依赖「你从官方公开仓库 Release 拿到清单」这一信任根。
- 后续项（未实现，不承诺时间）：为 `SHA256SUMS.txt` / `update-manifest.json` 增加 detached 签名并在安装器内验签；或改用官方渠道的签名机制。
- SnowLuma / DSH 官方版 / Node / Electron 等第三方组件各有自己的来源与校验方式，不属于本更新清单的签名范畴。
