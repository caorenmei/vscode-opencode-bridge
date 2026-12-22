# Agent Bridge for DSH

This directory is the DSH half of the Agent Bridge VS Code extension. It is a local DSH bundle with no third-party dependencies and no build step.

The Host registers a small authenticated route set on DSH's existing HTTP server and writes a per-process discovery file to `~/.dsh/ide/dsh-<pid>.json`. The browser half attaches only to the active main conversation composer and appends an incoming reference through DSH's draft API. References are acknowledged only after insertion; nothing is queued or replayed.

## Install

Install this directory through DSH's plugin manager (**Plugins → Add plugin**) or with `plugin_manager` `install_bundle`. Restart or reload the DSH page after updating the browser half.

See [docs/DETAIL.md](docs/DETAIL.md) for behavior and requirements. The repository root README describes the VS Code side, reference format, target selection, and the HTTP contract.
