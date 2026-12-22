# Agent Bridge for DSH

This directory is the DSH half of the Agent Bridge VS Code extension. It is a standard DSH bundle (`my-vscode-agent-bridge`) with no third-party dependencies and no build step.

The Host registers a small authenticated route set on DSH's existing HTTP server and writes a per-process discovery file to `~/.dsh/ide/dsh-<pid>.json`. The browser half attaches only to the active main conversation composer and inserts incoming references as native file chips through DSH's draft API. Chip labels are relative to the receiving session's working directory, use `~/...` for files elsewhere under the user's home directory, and otherwise show the full absolute path. Files from any VS Code workspace are accepted; with several DSH windows open, the most recently focused composer is chosen. References are acknowledged only after insertion; nothing is queued or replayed.

## Install

Install the package from GitHub through DSH's plugin manager (**Plugins → Add plugin**):

```text
github:caorenmei/vscode-opencode-bridge#main&path:/dsh-plugin
```

This is the pnpm Git-spec form with a repository subdirectory. Replace `main` with a commit SHA to pin the version. For local development, an absolute path to this directory remains supported by `install_bundle`.

The package requires DSH `^0.3.0-rc.4`. It replaces the old local bundle `cao-agent-bridge-dsh`; remove the old bundle before enabling this one because both register the bridge HTTP routes. Restart or reload the DSH page after updating the browser half.

See [docs/DETAIL.md](docs/DETAIL.md) for behavior and requirements. The repository root README describes the VS Code side, reference format, target selection, and the HTTP contract.
