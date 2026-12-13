# SnowLuma 服务器桥能力边界（v0.6.2 · 诚实标注）

本文只描述本安装器接入 SnowLuma 时的真实能力边界，不夸大、不承诺未实现的功能。

## 1. 它是什么

SnowLuma 是 **QQ 协议端**：通过 NTQQ hook 把 QQ 消息转换成 **OneBot v11** 协议，再交给消息桥 / DSH 使用。本安装器只做「配置连接信息 + 手动安装引导」，不修改 SnowLuma 本体、不替用户部署协议端。

## 2. 适配器形态（四种）

OneBot v11 侧支持四种连接器形态，按你的 SnowLuma 与实际网络选择其一：

| 形态 | 方向 | 说明 |
|---|---|---|
| WS Server | SnowLuma 作 WebSocket 服务端 | 桥主动连到 SnowLuma 的 WS 地址 |
| WS Client | SnowLuma 作 WebSocket 客户端 | SnowLuma 反向连到桥提供的 WS 地址 |
| HTTP Server | SnowLuma 作 HTTP 服务端 | 桥通过 HTTP 调用 SnowLuma 接口 |
| HTTP Post | SnowLuma 主动 POST 事件 | 事件回推到桥的 HTTP 接收地址 |

本安装器 UI 的「模型与连接 → SnowLuma 连接信息」只填写 WS / HTTP 地址与访问令牌；是否启用某一形态由你的 SnowLuma 与桥配置决定，安装器不假称四种都已自动接通。

## 3. 其他能力

- **多账号**：SnowLuma 本身支持多账号；本安装器不做账号编排，不承诺多账号自动配置。
- **WebUI**：SnowLuma 提供 WebUI；本安装器不内嵌、不代管其 WebUI。
- **SDK**：原作者 npm 上有 `@snowluma/sdk`（SDK，不是协议端本体）；安装器只把它作为可选校验对象，不替代 SnowLuma 本体。
- **MCP**：SnowLuma 生态提供 MCP 接入能力；本安装器未集成 MCP 自动配置。

## 4. 平台边界（必须诚实）

- **只支持 QQ**：SnowLuma 只接 QQ（NTQQ hook → OneBot v11）。
- **不支持微信 / Telegram / Discord**：没有对应协议端，也没有「顺手就能接」的开关。
- 其他平台如需接入，必须另接对应适配器（例如 Telegram Bot API、微信协议端等），那是**另一个项目**的工作；**本安装器未集成、无时间表承诺**。

## 5. 为什么不捆绑、为什么是手动步

- SnowLuma 的许可是**源码可见、非商业**；其 EULA 限制并入第三方安装包 / 自动化部署，须取得原作者**书面授权**。
- 因此本安装器保持 SnowLuma 为**手动步**：用户自备原作者安装包，在控制中心选择目录；不捆绑二进制、不自动下载、不自动部署。
- 这不是「安装器坏了」，是遵守上游许可与 EULA 的刻意设计。

## 6. 已知状态（截至 v0.6.2）

- 原 `SnowLuma/SnowLuma` Release 当前 404 / 仓库不可公开访问；安装器**不编造 URL**。
- 本机活栈曾显示 SnowLuma 2.4.2，但安装器不读取、不控制正在运行的 SnowLuma 进程（活栈零扰动红线）。
- 真机扫码 / 真实登录态未在沙盒验证；配置填写只代表「连接信息已记录」，不代表协议端已连通。
