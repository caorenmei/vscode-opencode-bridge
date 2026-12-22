const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const json = (relative) => JSON.parse(read(relative));

test('VS Code extension uses the new ID while preserving command and settings compatibility', () => {
  const manifest = json('extension/package.json');
  assert.equal(manifest.name, 'my-vscode-agent-bridge');
  assert.equal(manifest.displayName, 'Agent Bridge');
  assert.equal(manifest.publisher, 'local');
  assert.equal(manifest.main, './extension.js');
  assert.ok(manifest.contributes.commands.some((command) => command.command === 'opencodeBridge.insertFileReference'));
  assert.ok(manifest.contributes.keybindings.some((binding) => binding.key === 'ctrl+alt+k'));
  assert.ok(manifest.contributes.configuration.properties['opencodeBridge.agentTarget']);
});

test('DSH bundle is a URL-installable standard package with the new ID and route namespace', () => {
  const manifest = json('dsh-plugin/package.json');
  assert.equal(manifest.name, 'my-vscode-agent-bridge');
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.4');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.deepEqual(manifest.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-conversation']);
  assert.equal(manifest.dsh.client.platform, 'web');
  for (const exported of ['.', './client', './icon', './locale/*.json']) {
    assert.ok(manifest.exports[exported], `missing export ${exported}`);
  }
  for (const file of ['index.js', 'client.js', 'bridge.js', 'cordis.patch.yml', 'icon.svg', 'LICENSE']) {
    assert.ok(manifest.files.includes(file), `missing packed file ${file}`);
    assert.ok(fs.existsSync(path.join(root, 'dsh-plugin', file)), `missing file ${file}`);
  }
  const patch = read('dsh-plugin/cordis.patch.yml');
  assert.match(patch, /id:\s*my-vscode-agent-bridge\b/);
  assert.match(patch, /name:\s*my-vscode-agent-bridge\b/);
  const client = read('dsh-plugin/client.js');
  assert.match(client, /id:\s*'my-vscode-agent-bridge'/);
  assert.match(client, /const EVENT_PATH = '\/my-vscode-agent-bridge\/events'/);
  assert.doesNotMatch(client, /\/cao-agent-bridge/);
  assert.doesNotMatch(client, /cao-agent-bridge-dsh/);
});

test('OpenCode plugin is a standard two-part package with published entrypoints', () => {
  const manifest = json('tui-plugin/package.json');
  assert.equal(manifest.name, 'my-vscode-agent-bridge-opencode');
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.exports['.'], './index.ts');
  assert.equal(manifest.exports['./tui'], './tui.ts');
  assert.match(manifest.dependencies['@opencode/plugin'], /^\^2\.6\./);
  for (const file of ['index.ts', 'tui.ts', 'README.md', 'LICENSE']) {
    assert.ok(manifest.files.includes(file), `missing packed file ${file}`);
    assert.ok(fs.existsSync(path.join(root, 'tui-plugin', file)), `missing file ${file}`);
  }
  const server = read('tui-plugin/index.ts');
  assert.match(server, /import \{ Plugin \} from "@opencode\/plugin"/);
  assert.match(server, /id:\s*"my-vscode-agent-bridge\.opencode"/);
  const tui = read('tui-plugin/tui.ts');
  assert.match(tui, /import \{ Plugin \} from "@opencode\/plugin\/tui"/);
  assert.match(tui, /id:\s*"my-vscode-agent-bridge\.opencode\.tui"/);
  assert.doesNotMatch(tui, /local\.tui-append-http/);
});
