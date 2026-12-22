# opencode-bridge

**VS Code ↔ opencode 桥接**：一键把当前文件引用送进 opencode，并让 opencode 主动读取 VS Code 的编辑器状态。

---

## 功能

### 1. 插入文件引用 — `Ctrl+Alt+K`（macOS `Cmd+Alt+K`）

按当前选区自动生成引用并送到 opencode：

| 当前选区 | 插入内容 |
| --- | --- |
| 无选中 | `@相对路径` |
| 单行选中 | `@相对路径#L12` |
| 多行选中 | `@相对路径#L12-30` |

### 2. 发送优先级链

1. **直连 opencode TUI**（首选）——若选中文件位于某个运行中的 TUI 会话打开目录**或其子目录**内，经本地 HTTP 直接把引用注入该 TUI 的输入框，并提示 `sent to opencode TUI`。
   - 需安装配套的 **TUI 插件**（本仓库 `tui-plugin/`）。
   - 采用**严格目录匹配**：文件不在任何 TUI 会话目录内时不会误注入，直接进入下一级。
   - 可在设置中关闭 `opencodeBridge.sendToTui` 跳过这一步。
2. **剪贴板兜底** —— 未连接 opencode（没有可匹配/可达的 TUI 实例）时不输出到终端，直接写入剪贴板。

设置项 `opencodeBridge.copyToClipboard`（默认开启）控制每次 `Ctrl+Alt+K` 时是否同时把引用写入剪贴板。

### 历史面板

每次 `Ctrl+Alt+K` 成功后，底部状态栏左侧会弹出仅显示本次引用的小气泡，3 秒后自动消失，点击气泡即可展开底部面板的 `Opencode Bridge` 标签页。

历史面板是底部面板（与 Terminal / Output 等并列）的 `opencode` 容器下 `Opencode Bridge` 标签页；命令面板执行 `opencode: Show Insert History`（`opencodeBridge.showHistory`）也可展开该标签页。它列出本次 VS Code 会话内所有 `Ctrl+Alt+K` 产生的引用（`Reload Window` 后仍保留，完全重启后清空）。支持复选框、全选 / 清除选择、`Shift+点击` 区间全选、复制所选、删除所选、清空全部，以及 `Reverse Order` 逆序（再点一次恢复）和拖拽条目调整顺序。面板工具栏还显示 opencode 连接状态（Connected / Disconnected，每 3 秒探测一次）；未连接时无效的 `Ctrl+Alt+K` 触发会静默忽略，不弹提示。

### 3. 本地 HTTP 服务 + MCP 工具

扩展激活后在 `127.0.0.1` 随机端口启动一个**仅监听本机**的 HTTP 服务（`POST /rpc`，Bearer 令牌鉴权），并把连接信息写入 `%USERPROFILE%\.opencode\ide\<pid>.json`。

配套的 stdio MCP 服务器（`mcp-shim.js`）据此向 opencode 暴露三个工具，让 opencode 能主动读取编辑器状态：

| 工具 | 作用 |
| --- | --- |
| `getCurrentSelection` | 当前选区：文件、行号范围、选中文本 |
| `getOpenEditors` | 当前打开过的编辑器文件列表 |
| `getWorkspaceFolders` | 工作区根目录列表 |

---

## 环境要求

- **opencode CLI ≥ 2.0**
- **VS Code ≥ 1.85.0**
- Node.js 18+（构建时需要；扩展宿主已自带运行时）

## 安装

**① 安装扩展** —— 在仓库根目录执行 `npm run install-extension`，会构建并把运行时文件复制到 `%USERPROFILE%\.vscode\extensions\local.opencode-bridge-0.0.1`（不使用链接）。

**② 安装配套 TUI 插件**（可选；直连注入需要它）——同样用 junction 暴露给 opencode 全局配置目录（命令在仓库根目录执行）：

```cmd
mklink /J "%USERPROFILE%\.config\opencode\plugins\tui-append-http" "%CD%\tui-plugin"
```

并在 `%USERPROFILE%\.config\opencode\cli.json` 中登记（该相对路径以 `cli.json` 所在目录为基准）：

```json
"plugins": ["oh-my-opencode-slim", "./plugins/tui-append-http"]
```

**③ 注册 MCP 服务器** —— 在 opencode 全局配置 `%USERPROFILE%\.config\opencode\opencode.json` 中添加（命令路径指向 junction）：

```json
{
  "mcp": {
    "servers": {
      "vscode": {
        "type": "local",
        "command": ["node", "%USERPROFILE%\\.vscode\\extensions\\local.opencode-bridge-0.0.1\\mcp-shim.js"],
        "enabled": true
      }
    }
  }
}
```

> `opencode.json` 不会展开环境变量，上面的 `%USERPROFILE%` 只是占位；实际写入时需替换为真实绝对路径。

**④ 生效** —— 重启 VS Code（或执行 `Developer: Reload Window`），并重新打开 opencode 会话以拉起 MCP 服务器。

## 从源码构建

扩展只加载 JavaScript，TypeScript 源码（`src/`）需先编译出 `extension.js` / `mcp-shim.js`：

```bash
npm install
npm run build   # extension/src/ -> extension/extension.js + extension/mcp-shim.js
npm run check   # 类型检查（extension/ 与 tui-plugin/，strict）
```

## 许可证

本项目以 **MIT** 许可证发布，全文见仓库中的 `LICENSE` 文件。
