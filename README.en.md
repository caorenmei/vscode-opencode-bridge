# Agent Bridge

A local bridge between VS Code and local agent tools. Send the current editor file and line reference to the composer of **Opencode** or **DSH**.

## Quick Start

```bash
npm install
npm run install-extension
```

- VS Code extension: the install script builds and copies it to `~/.vscode/extensions/local.my-vscode-agent-bridge-0.0.1`
- DSH: install `github:caorenmei/vscode-opencode-bridge#main&path:/dsh-plugin` through Plugins
- Opencode: run `opencode plugin add "github:caorenmei/vscode-opencode-bridge#main::path:tui-plugin"` and configure MCP as described in the root README
- For full details, see [README.md](README.md)

## Highlights

- `Ctrl+Alt+K` generates a file reference and only inserts it, without submitting
- Pick Opencode or DSH with a radio option; at most one is active, and none is allowed
- The dot after each option shows connection state: green when connected, grey otherwise
- Only the selected Agent receives a reference; the clipboard is the fallback and the other Agent is never tried automatically
- History panel with selection, copying, deletion, and ordering
- Local lock files, HTTP delivery, and the editor-state MCP tools remain available
