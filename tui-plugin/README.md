# Agent Bridge for OpenCode

This directory is a standard OpenCode plugin package (`my-vscode-agent-bridge-opencode`) that exposes a loopback-only HTTP endpoint for the Agent Bridge VS Code extension.

## Install

From a checkout, register the package in OpenCode's global configuration:

```bash
opencode plugin add "github:caorenmei/vscode-opencode-bridge#main::path:tui-plugin"
```

OpenCode resolves the Git package at `tui-plugin/` and installs it through its normal package-plugin flow. The package has two standard parts:

- `./` is a no-op server part that lets `opencode plugin add` register the package.
- `./tui` starts the local HTTP endpoint used by the VS Code extension. It writes `~/.opencode/ide/tui-<pid>.json` with the port and workspace for the extension to discover.

Restart the OpenCode TUI after installing. Do not also keep the legacy `./plugins/tui-append-http` directory entry or its junction; that would start a second HTTP listener.

## Compatibility

The package format and package-plugin installation are standard OpenCode APIs. OpenCode currently has no public API for appending text to the composer, so `tui.ts` uses the editor renderer's compatibility path as a best-effort fallback. This part may need adjustment when OpenCode changes its renderer internals.

Requires OpenCode 2.6.x and its runtime `@opencode/plugin` package, which this package declares as a dependency. The MCP server is a separate stdio process provided by the VS Code extension; configure it as described in the repository root README.
