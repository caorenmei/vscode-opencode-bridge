# Agent Bridge

这是连接 VS Code 与本机 Agent 工具的轻量桥接，支持把当前编辑器的文件与行号引用送进 **Opencode** 或 **DSH** 的输入框。

## 快速开始

```bash
npm install
npm run install-extension
```

- VS Code 扩展：安装脚本会构建并复制到 `~/.vscode/extensions/local.my-vscode-agent-bridge-0.0.1`
- DSH：在 Plugins 中安装 `github:caorenmei/vscode-opencode-bridge#main&path:/dsh-plugin`
- Opencode：执行 `opencode plugin add "github:caorenmei/vscode-opencode-bridge#main::path:tui-plugin"`，并按根 README 配置 MCP
- 更多详情请见 [README.md](README.md)

## 功能概览

- 按 `Ctrl+Alt+K` 生成文件引用，只插入、不自动发送
- 面板用单选框选择 Opencode 或 DSH，最多选一个，也可都不选
- 单选框后的圆点显示连接状态：绿色已连接，灰色未连接
- 只向所选 Agent 发送；未选或失败时用剪贴板兜底，不切换到另一个 Agent
- 历史面板：查看本次会话的引用记录，支持多选复制、删除、清空与排序
- 保留编辑器状态 MCP 工具和本地锁文件/HTTP 协议
