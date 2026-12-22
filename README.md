# Agent Bridge

**Agent Bridge** 是 VS Code 与本地 Agent 工具之间的轻量桥接。在编辑器里按 `Ctrl+Alt+K`，即可把当前文件、行号或行范围送到所选 Agent 的输入框。

当前支持两个目标：

- **Opencode**：通过本仓库的 TUI 插件注入 opencode composer。
- **DSH**：通过本仓库的 DSH bundle 注入当前主对话输入框。

扩展 manifest 名称是 `cao-agent-bridge`，显示名和面板名是 **Agent Bridge**。命令、配置和存储键保留 `opencodeBridge.*` 历史命名，避免已有配置和历史记录失效。

## 主要能力

- `Ctrl+Alt+K`（macOS 为 `Cmd+Alt+K`）发送当前编辑器的文件引用，只插入，不提交。
- 面板用两个单选项选择目标：`Opencode` 和 `DSH`，最多选一个，可以都不选；选择持久化在配置 `opencodeBridge.agentTarget`。
- 每个单选项后面的圆点独立显示连接状态：绿色已连接、灰色未连接，不显示 `Connected/Disconnected` 文字。
- 发送只尝试所选 Agent；未选、未连接或失败时不切换到另一个 Agent，使用剪贴板兜底。
- 保留历史、多选、排序、拖拽和 `opencodeBridge.copyToClipboard`。
- 保留供 opencode 使用的本地 HTTP `/rpc` 和 MCP 编辑器状态工具。

## 引用格式

| 选区 | Opencode | DSH |
| --- | --- | --- |
| 无选中 | `@src/a.ts` | `@D:/repo/src/a.ts` |
| 单行 | `@src/a.ts#L12` | `@D:/repo/src/a.ts (line 12)` |
| 多行 | `@src/a.ts#L12-30` | `@D:/repo/src/a.ts (lines 12-30)` |

DSH 的原生 `@file` 提及不携带行号，因此文件使用原生绝对路径提及，行号作为旁边的普通文字。含空格路径使用 `@"D:/repo/my file.ts" (line 12)`；无法安全表达为提及的路径退回带行号的普通文本。opencode 格式保持不变。

插入时客户端会在 DSH 草稿末尾使用当前 `draftRev` 构造零宽插入 span，保留已有文本与引用 chip，不调用 `submit()`，也不改变焦点。

## 目录结构

```text
vscode-opencode-bridge/
├── extension/                 # VS Code 扩展（构建产物在扩展根目录，已被 gitignore）
│   └── src/
│       ├── extension.ts       # 激活、HTTP/RPC、快捷键、发送编排
│       ├── targets.ts         # 目标与状态类型、路径匹配、引用格式
│       ├── dshClient.ts       # DSH 描述文件发现、健康检查、投递
│       ├── history.ts         # 会话级历史
│       ├── historyPanel.ts    # 底部面板 Webview
│       └── mcp-shim.ts        # opencode 的 stdio MCP 服务器
├── dsh-plugin/                # 可直接安装的 DSH bundle，无构建步骤
│   ├── index.js               # Host：路由、发现文件、生命周期
│   ├── client.js              # Client：主对话订阅与草稿追加
│   ├── bridge.js              # 令牌鉴权、SSE 投递与确认
│   └── cordis.patch.yml
├── tui-plugin/                # opencode TUI 插件
├── scripts/install-extension.mjs
└── tests/                     # Node 内置测试运行器
```

## 安装

要求 Node.js 18+、VS Code ≥ 1.85。

### 1. VS Code 扩展

```bash
npm install
npm run install-extension
```

脚本构建并复制运行时文件到 `%USERPROFILE%\.vscode\extensions\local.cao-agent-bridge-0.0.1`，并移除旧的 `local.opencode-bridge-*` 副本。第一次从旧名称升级时，如果 `code --list-extensions` 仍显示旧标识，执行：

```bash
code --uninstall-extension local.opencode-bridge
```

随后执行 `Developer: Reload Window`。扩展的 manifest `name` 是 `cao-agent-bridge`，publisher 仍是 `local`，所以 VS Code 完整标识为 `local.cao-agent-bridge`。

### 2. DSH 插件

在 DSH 的 **Plugins → Add plugin** 添加本仓库的 `dsh-plugin` 目录，或调用 DSH 的 `plugin_manager` 安装本地 bundle。该目录是 junction 安装时也会直接读取本仓库改动。

要求：

- DSH Web GUI 通过本机 HTTP 提供，并且当前有一个打开的主对话；
- DSH 浏览器已正常登录该 Host；
- 需要 hot reload 后仍可重新连接时，刷新 DSH 页面加载最终版本的 Client 模块。

DSH 的独立 `file://` Electron 加载方式不在本次桥接范围内。

### 3. Opencode TUI 与 MCP（可选）

TUI 插件继续挂载到 `%USERPROFILE%\.config\opencode\plugins\tui-append-http`，并在 `cli.json` 的 `plugins` 数组登记：

```cmd
mklink /J "%USERPROFILE%\.config\opencode\plugins\tui-append-http" "%CD%\tui-plugin"
```

```json
"plugins": ["oh-my-opencode-slim", "./plugins/tui-append-http"]
```

在 `opencode.json` 注册 MCP 时，使用新的扩展目录：

```json
{
  "mcp": {
    "servers": {
      "vscode": {
        "type": "local",
        "command": [
          "node",
          "C:\\Users\\<you>\\.vscode\\extensions\\local.cao-agent-bridge-0.0.1\\mcp-shim.js"
        ],
        "enabled": true
      }
    }
  }
}
```

## 使用与目标选择

面板工具栏显示 `○ Opencode ●`、`○ DSH ●`。单选框用于选择目标，圆点只表示连接状态：

- 点击未选中项：切换到该项。
- 再次点击已选中项：取消选择（保存为 `none`）。
- 用键盘时支持方向键移动选择；单选组 `role="radio"` 和 `aria-checked` 同步更新。
- 选择保存在 `opencodeBridge.agentTarget`，默认 `opencode`。旧 `sendToTui=false` 会一次性迁移为 `none`。

发送路径只有一条：

1. `opencode` → 只尝试 Opencode TUI；成功提示 `Sent to Opencode`。
2. `dsh` → 只尝试 DSH 主对话；成功提示 `Sent to DSH`。
3. `none` → 不调用任何 Agent，写剪贴板。

DSH 已接受投递但写入失败/超时，不会改发 opencode；两者都不可用时复制剪贴板。每 3 秒刷新连接圆点：opencode 用 TUI `/health`，DSH 用桥接 Host `/health` 的活跃订阅数。DSH 描述文件存在但主对话未连接时仍是灰色。

## DSH 桥接协议

### 发现

DSH Host 在插件激活时生成 32 字节随机令牌，把非敏感元数据写入 `~/.dsh/ide/dsh-<pid>.json`：

```json
{
  "version": 1,
  "pid": 1234,
  "origin": "http://127.0.0.1:52510",
  "token": "<random>",
  "startedAt": 1700000000000
}
```

VS Code 用 PID 探活、限制 loopback origin、忽略无效或残留文件；令牌不写日志。DSH 插件卸载时关闭 SSE、取消等待中的投递、移除路由并删除自己的描述文件。

### 路由

路由注册在 DSH 已有的 `webServer` 上，命名空间为 `/cao-agent-bridge`：

| 路径 | 调用方 | 鉴权 | 作用 |
| --- | --- | --- | --- |
| `GET /health` | VS Code | bridge token | 返回 `{ ok, clients, sessions }` |
| `POST /notify` | VS Code | bridge token | `{ requestId, filePath, text }`，等待接收方确认 |
| `GET /events?sessionId=&root=` | DSH Client | DSH 登录态 | SSE：`hello`、`insert`，带心跳 |
| `POST /ack` | DSH Client | DSH 登录态 | `{ deliveryId, requestId, ok, reason? }` |

Host 只把投递发给工作目录严格覆盖 `filePath` 的已连接主对话订阅者，按路径段边界比较并取最近活动的订阅；没有匹配时立即返回 `no-subscriber`，不排队、不广播给不相关会话。接收方在调用 `insertText` 成功后才确认；忙碌或无法插入会 nack。超时不重发给另一个订阅者，避免重复。

Client 的不可见订阅组件只挂在当前主对话：已有会话用 `conversation.session.header.actions`，空白新会话用 `conversation.hero.options`；同一 `sessionId` 在页面内只保留一条连接。EventSource 自带重连在 Host 插件重载期间可能因非 event-stream 响应放弃，因此 Client 自己管理重试并重新打开路由。

### DSH Client 插入

- 订阅登记取自 `useSessions` 的当前会话 `cwd`。
- 收到 `insert` 后先从 `useInput` 读取最新 `draft` / `draftRev`，再调用标准 `inputActions.insertText`。
- 插入位置是草稿末尾零宽 span，非空草稿前按需补一个空格，并在引用后补空格；保留已有引用 chip。
- 若 `draftRev` 已变，等待 React 发布最新草稿后在有限次数内重试；仍失败则 nack。
- 不调用 `setDraft`（会丢失引用 chip），不调用 `submit()`，不开关任何会改变焦点的 UI。

## Opencode 兼容约定

- 扩展仍写入 `%USERPROFILE%\.opencode\ide\<pid>.json` 供 `mcp-shim.js` 发现。
- opencode TUI 插件仍写入 `%USERPROFILE%\.opencode\ide\tui-<pid>.json`；扩展按严格目录匹配、最具体目录和最新启动时间排序，向 `/append` 投递。
- MCP 服务继续提供 `getCurrentSelection`、`getOpenEditors`、`getWorkspaceFolders`；`initialize` / `tools/list` 在没有可用编辑器时仍正常响应。
- 旧的 `sendToTui` 只用于迁移，不再控制发送。`mcp-shim.js` 与 TUI 插件代码未因本次接入改变。
- 源码仍是 TypeScript 构建到扩展根目录；新增 `targets.js` / `dshClient.js` 会被安装脚本自动复制。

## 开发与测试

```bash
npm run check          # extension 与 tui-plugin 严格类型检查
npm test               # 构建扩展后运行 targets / bridge / dshClient 测试
npm run install-extension
```

测试覆盖：

- 两种引用格式、严格路径匹配、目标点击/取消与迁移值；
- DSH 描述文件校验、发现排序、状态聚合；
- 令牌校验、SSE 订阅/确认、忙碌后尝试下一个匹配订阅、超时不重试、dispose 清理；
- DSH 客户端实际调用桥接的健康检查、投递、超时和断开状态。

真实 DSH/VS Code 验收至少应覆盖：新空白会话和已有会话、面板选择持久化与取消、行号单行/多行/无选区、含空格路径、不自动提交、不写无关副对话、断开时不切换目标、剪贴板兜底。

## 已知限制

- DSH 原生引用本身没有行号，因此行号是文件提及旁边的普通文本。
- 仅支持通过本机 HTTP 服务的 DSH Web GUI；`file://` Electron 壳不在范围内。
- 插件热重载期间订阅会短暂断开；Client 会重连，若仍显示灰点请刷新 DSH 页面。
- 本机多窗口同时运行多个 DSH 时，描述文件按 origin 去重并优先最新实例。
