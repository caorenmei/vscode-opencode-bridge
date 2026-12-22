# Agent Bridge

**VS Code ↔ Opencode / DSH 本地桥接**：用 `Ctrl+Alt+K` 把当前文件、行号或行范围送进所选 Agent 的输入框，并保留原有的编辑器状态 MCP 工具。

## 功能

### 插入引用

按 `Ctrl+Alt+K`（macOS 为 `Cmd+Alt+K`）后，用当前活动编辑器的主选区生成引用：

| 当前选区 | Opencode | DSH |
| --- | --- | --- |
| 无选中 | `@相对路径` | `@绝对路径` |
| 单行选中 | `@相对路径#L12` | `@绝对路径 (line 12)` |
| 多行选中 | `@相对路径#L12-30` | `@绝对路径 (lines 12-30)` |

DSH 原生文件提及不带行号，因此文件用 `@` 提及、行号作为紧随其后的文字。含空格的 DSH 路径使用带引号的提及。插入不会自动发送消息，也不会清空已有草稿或抢走 VS Code 焦点。

### 选择目标 Agent

底部面板的 Agent Bridge 工具栏包含两个单选项：`Opencode` 和 `DSH`。单选框后面的圆点只表示连接状态——绿色为已连接，灰色为未连接，不显示连接文字。

- 最多选择一个 Agent；也可以两个都不选。
- 点击已选中的项会取消选择。
- 选择保存在 `opencodeBridge.agentTarget`，取值为 `opencode`、`dsh` 或 `none`，跨重载保留。默认 `opencode`；旧设置 `sendToTui=false` 会迁移为 `none`。
- 发送只尝试选中的 Agent。未选、所选未连接或发送失败时，不会自动改用另一个 Agent；引用会进入剪贴板兜底（除非关闭 `copyToClipboard` 且本次已经成功写入 Agent）。

### 历史面板

每次触发都会记录一条历史，底部状态栏气泡短暂显示本次引用。点击气泡或执行 `Agent Bridge: Show Insert History` 展开面板。

历史保留在当前 VS Code 会话中（重载窗口后仍在，完全退出后清空）。支持多选、复制、删除、清空、逆序和拖拽排序。面板每 3 秒检查一次两个 Agent 的连接状态。

### 编辑器状态 MCP

扩展在本机 `127.0.0.1` 随机端口提供带令牌的 HTTP `/rpc`，并写入原来的 `%USERPROFILE%\.opencode\ide\<pid>.json` 供 opencode 的 `mcp-shim.js` 发现。MCP 工具继续提供：

| 工具 | 返回内容 |
| --- | --- |
| `getCurrentSelection` | 当前选区的文件、绝对路径、起止行号、是否为空、选中文本 |
| `getOpenEditors` | 当前可见的编辑器文件列表及活跃项 |
| `getWorkspaceFolders` | 工作区根目录列表 |

这些 MCP 工具仍由 opencode 使用；DSH 的文件与行号投递走新的 DSH 插件。

## 安装

要求 VS Code ≥ 1.85.0、Node.js 18+，以及按所选目标安装的 Opencode TUI 插件或 DSH 插件。

1. 在仓库根目录执行 `npm run install-extension`。它构建并将运行时文件复制到 `%USERPROFILE%\.vscode\extensions\local.cao-agent-bridge-0.0.1`，同时移除旧的 `local.opencode-bridge-*` 安装副本。若 VS Code 仍列出旧标识，请执行 `code --uninstall-extension local.opencode-bridge`。
2. 在 DSH 的 **Plugins → Add plugin** 添加本仓库的 `dsh-plugin` 目录，或使用 DSH 的 `plugin_manager` 安装本地 bundle。DSH 的 Web GUI 需通过本机 HTTP 提供（当前 DSH 桌面环境即如此）；通过 `file://` 加载的独立 Electron 窗口不支持此桥接。
3. 若使用 Opencode，继续按仓库根 README 安装 `tui-plugin/`，并在 `opencode.json` 注册 `mcp-shim.js`。MCP 服务器路径使用新的扩展目录：

```json
"command": [
  "node",
  "C:\\Users\\<you>\\.vscode\\extensions\\local.cao-agent-bridge-0.0.1\\mcp-shim.js"
]
```

修改源码后执行 `npm run install-extension` 并执行 `Developer: Reload Window`。DSH 页面刷新后加载最新的浏览器端模块。

## 开发

```bash
npm install
npm run check
npm test
npm run build
```

源码在 `extension/src/`。扩展仍使用历史命令、视图、配置和存储键 `opencodeBridge.*`，避免破坏已有配置；产品名称和新 manifest 名称为 `Agent Bridge` / `cao-agent-bridge`。

本项目以 MIT 许可证发布，全文见 `LICENSE`。
