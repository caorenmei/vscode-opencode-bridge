// Minimal server-side type surface used by index.ts. OpenCode resolves
// "@opencode/plugin" at runtime; the package declares the real dependency.
declare module "@opencode/plugin" {
  export interface PluginConfig {
    id: string;
    setup(context?: unknown): (() => void) | void;
  }

  export const Plugin: {
    define(config: PluginConfig): PluginConfig;
  };
}
