// Minimal OpenCode server part. Agent Bridge only needs its local TUI part;
// keeping a standard server entry lets OpenCode's normal package installer
// register and load the package's ./tui export as one plugin.
import { Plugin } from "@opencode/plugin";

export default Plugin.define({
  id: "my-vscode-agent-bridge.opencode",
  setup() {},
});
