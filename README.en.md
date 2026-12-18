# vscode-opencode-bridge

This is a local bridge between VS Code and opencode. It lets file references, selections, and workspace state flow directly into the opencode TUI.

## Quick Start

```bash
npm install
npm run install-extension
```

- Extension: `npm run install-extension` builds and copies the runtime files into `~/.vscode/extensions/` (no links)
- TUI plugin: use `mklink /J` on Windows or `ln -sfn` on macOS / Linux to mount it
- For full details, see [README.md](README.md)

## Highlights

- Generate file references through a keyboard shortcut
- Inject references into the opencode TUI composer
- Read the current VS Code editor state
- Use local lock files and HTTP for local communication
