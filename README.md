# Agent Bridge

**Agent Bridge** 是 VS Code 与本地 Agent 工具之间的轻量桥接。在编辑器里按 `Ctrl+Alt+K`，即可把当前文件、行号或行范围送到所选 Agent 的输入框。

当前支持两个目标：

- **Opencode**：通过本仓库的 TUI 插件注入 opencode composer。
- **DSH**：通过本仓库的 DSH bundle 注入当前主对话输入框。

扩展 manifest 名称是 `my-vscode-agent-bridge`（publisher 为 `local`，完整标识 `local.my-vscode-agent-bridge`），显示名和面板名是 **Agent Bridge**。命令、配置和存储键保留 `opencodeBridge.*` 历史命名，避免已有配置和历史记录失效。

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
| 无选中 | `@src/a.ts` | `@D:\repo\src\a.ts` |
| 单行 | `@src/a.ts#L12` | `@D:\repo\src\a.ts (line 12)` |
| 多行 | `@src/a.ts#L12-30` | `@D:\repo\src\a.ts (lines 12-30)` |

剪贴板始终使用 Opencode 标准格式（上表的 `@相对路径`，有选区时带 `#L` 行号），与当前目标无关；历史面板的 Copy Selected 也使用该格式。

DSH 使用原生结构化文件引用，chip 标签按当前 DSH 会话工作目录分层显示：文件在工作目录内时显示相对路径（如 `src/app.ts`）；在工作目录外但在用户主目录内时显示 `~/` 开头的路径（如 `~/source/repos/app.ts`）；其他情况显示完整绝对路径（如 `D:\other\project\app.ts`）。chip 的底层引用始终保留完整 `@D:\repo\README.md`，发送到 DSH 的文本也使用完整路径。DSH 原生 chip 的悬停提示只显示 chip 标签本身，完整路径在发送给 DSH 的内容中。DSH 的原生引用没有行号字段，因此行号作为 chip 后的普通文字，例如显示 `src/app.ts` chip，后接 `(lines 12-30)`。含空格路径使用 `@"D:\repo\my file.ts" (line 12)`；无法安全表达为提及的路径退回带行号的普通文本。OpenCode 输入框格式保持不变。

DSH 端不再要求所选文件位于当前 DSH 会话的工作目录内；任何 VS Code 工作区里的文件都可以发到当前主输入框。插入使用 DSH 自己的引用插入 API，保留已有文本与引用 chip，不调用 `submit()`，也不改变焦点。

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
├── dsh-plugin/                # 标准 DSH bundle（npm 包名 my-vscode-agent-bridge），无构建步骤
│   ├── index.js               # Host：路由、发现文件、生命周期
│   ├── client.js              # Client：主对话订阅与草稿追加
│   ├── bridge.js              # 令牌鉴权、SSE 投递与确认
│   └── cordis.patch.yml
├── tui-plugin/                # 标准 OpenCode 插件包（包名 my-vscode-agent-bridge-opencode）
│   ├── index.ts               #   最小无操作 server part，供标准安装器加载
│   └── tui.ts                 #   TUI part，实际监听本地注入端点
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

脚本构建并复制运行时文件到 `%USERPROFILE%\.vscode\extensions\local.my-vscode-agent-bridge-0.0.1`，并移除旧的 `local.cao-agent-bridge-*`、`local.opencode-bridge-*` 副本。第一次从旧名称升级时，如果 `code --list-extensions` 仍显示旧标识，执行：

```bash
code --uninstall-extension local.opencode-bridge
code --uninstall-extension local.cao-agent-bridge
```

随后执行 `Developer: Reload Window`。扩展的 manifest `name` 是 `my-vscode-agent-bridge`，publisher 仍是 `local`，所以 VS Code 完整标识为 `local.my-vscode-agent-bridge`。目标选择、历史和各 `opencodeBridge.*` 配置保持原键名。

### 2. DSH 插件

在 DSH 的 **Plugins → Add plugin** 输入 GitHub 子目录地址：

```text
github:caorenmei/vscode-opencode-bridge#main&path:/dsh-plugin
```

DSH 用 pnpm 拉取这个 Git spec，并把 `dsh-plugin/` 作为包名 `my-vscode-agent-bridge` 安装，不需要先克隆仓库或建立 junction。要固定到某个提交，把 `main` 换成 commit SHA。需要本地开发时也可以继续用 Add plugin 的本地目录方式添加绝对路径。

如果以前装过本地链接包 `cao-agent-bridge-dsh`，请先停用/移除旧 bundle，再安装并启用新包；否则两个 bundle 会争用同一路由。

要求：

- DSH Web GUI 通过本机 HTTP 提供，并且当前有一个打开的主对话；
- DSH 浏览器已正常登录该 Host；
- 需要 hot reload 后仍可重新连接时，刷新 DSH 页面加载最终版本的 Client 模块。

DSH 的独立 `file://` Electron 加载方式不在本次桥接范围内。

### 3. Opencode TUI 与 MCP（可选）

安装标准 OpenCode 插件包（`tui-plugin/`）：

```bash
opencode plugin add "github:caorenmei/vscode-opencode-bridge#main::path:tui-plugin"
```

包名是 `my-vscode-agent-bridge-opencode`，同时导出 `./`（无操作的 server part，使标准安装器可以登记它）和 `./tui`（实际本地注入端点）；依赖为当前 OpenCode 的 `@opencode/plugin`。安装后重启 OpenCode TUI。旧的 cli.json 路径条目 `./plugins/tui-append-http` 与 `%USERPROFILE%\.config\opencode\plugins\tui-append-http` junction 应移除，避免启动重复的 HTTP 监听器。

> OpenCode 有标准的插件包/安装方式，但目前没有公开的“向 composer 追加文本”API。`tui.ts` 仍通过编辑器 renderer 的兼容路径写入输入框；这是尽力而为的行为，不是官方插入 API。

在 `opencode.json` 注册 MCP 时，使用新的扩展目录：

```json
{
  "mcp": {
    "servers": {
      "vscode": {
        "type": "local",
        "command": [
          "node",
          "C:\\Users\\<you>\\.vscode\\extensions\\local.my-vscode-agent-bridge-0.0.1\\mcp-shim.js"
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

路由注册在 DSH 已有的 `webServer` 上，命名空间为 `/my-vscode-agent-bridge`：

| 路径 | 调用方 | 鉴权 | 作用 |
| --- | --- | --- | --- |
| `GET /health` | VS Code | bridge token | 返回 `{ ok, clients, sessions }` |
| `POST /notify` | VS Code | bridge token | `{ requestId, filePath, text, nativeReference? }`，等待接收方确认 |
| `GET /events?sessionId=&root=` | DSH Client | DSH 登录态 | SSE：`hello`、`insert`，带心跳 |
| `POST /ack` | DSH Client | DSH 登录态 | `{ deliveryId, requestId, ok, reason? }` |
| `POST /presence` | DSH Client | DSH 登录态 | `{ subscriberId }`，记录最近聚焦的主输入框用于多窗口选择 |

Host 不按工作目录过滤 DSH 投递。所有已连接的主对话都可以接收引用，多个输入框并存时优先最近获得焦点的输入框，其次取最近活动或最近连接的订阅；没有订阅时立即返回 `no-subscriber`，不排队、不广播到多个窗口。接收方在引用写入成功后才确认；忙碌或无法插入会 nack。超时不重发给另一个订阅者，避免重复。

Client 的不可见订阅组件只挂在当前主对话：已有会话用 `conversation.session.header.actions`，空白新会话用 `conversation.hero.options`；同一 `sessionId` 在页面内只保留一条连接。EventSource 自带重连在 Host 插件重载期间可能因非 event-stream 响应放弃，因此 Client 自己管理重试并重新打开路由。

### DSH Client 插入

- 订阅登记携带当前会话 `cwd`，但它只用于诊断/展示，不作为 DSH 投递准入条件。
- 带结构化引用的投递通过 `ctx.conversation.input.for(binding.ctx).addReferences` 写入 DSH 原生文件 chip：`source` 为 `reference`，`ref`/`clipboardText` 为完整 Windows 提及；Host 按接收订阅者的工作目录计算 `label`（工作目录内相对路径、用户目录内 `~/` 路径、否则完整路径），计算失败时才使用扩展传入的短文件名。
- 原生 chip 写入后，Client 通过 `inputActions.captureInsertion()` 取得位于 chip 后的当前选区，再用 `inputActions.insertText` 插入行号文字。`insertNativeReference` 或新 Host/Client 协议不可用时保留普通文本回退。
- 仅当引用已完成或不可用时才确认；若 chip 已写入但行号文字写入失败，会返回不可重试的部分失败，Host 不再切换订阅者。
- 不调用 `setDraft`（会丢失引用 chip），不调用 `submit()`，不开关任何会改变焦点的 UI。
- 浏览器窗口获得焦点或重新可见时上报 `subscriberId`；SSE 重连会产生新标识并重新上报。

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

- 两种引用格式、DSH 原生引用片段（完整提及、按工作目录分层的标签、行号文本）、路径匹配、目标点击/取消与迁移值；
- DSH 描述文件校验、发现排序、状态聚合；
- 令牌校验、SSE 订阅/确认、跨工作区投递、最近聚焦选择、忙碌后尝试下一个订阅、超时不重试、dispose 清理；
- DSH 客户端实际调用桥接的健康检查、投递、超时和断开状态。

真实 DSH/VS Code 验收至少应覆盖：新空白会话和已有会话、面板选择持久化与取消、行号单行/多行/无选区、含空格路径、跨 VS Code 工作区投递、工作目录内相对路径 chip、用户目录内 `~/` chip、其他位置完整路径 chip、不自动提交、断开时不切换目标、剪贴板兜底。

## 已知限制

- DSH 原生引用本身没有行号，因此行号是文件提及旁边的普通文本。
- 仅支持通过本机 HTTP 服务的 DSH Web GUI；`file://` Electron 壳不在范围内。
- 插件热重载期间订阅会短暂断开；Client 会重连，若仍显示灰点请刷新 DSH 页面。
- 本机多窗口同时运行多个 DSH 时，描述文件按 origin 去重；同一 Host 的多个输入框按最近聚焦选择，若尚未有焦点记录则退化为最近连接。
