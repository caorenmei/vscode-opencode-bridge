// Copies the built extension into the local VS Code extensions directory
// (~/.vscode/extensions/<publisher>.<name>-<version>) as a real directory.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = path.join(repoRoot, 'extension');

const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'package.json'), 'utf8'));
if (typeof manifest.publisher !== 'string' || typeof manifest.name !== 'string' || typeof manifest.version !== 'string') {
  console.error('extension/package.json must define publisher, name and version');
  process.exit(1);
}
const extensionId = `${manifest.publisher}.${manifest.name}`;
const extensionsDir = path.join(os.homedir(), '.vscode', 'extensions');
const targetDir = path.join(extensionsDir, `${extensionId}-${manifest.version}`);

function removeExisting(target) {
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) {
    // Remove only the link itself, never the directory it points to.
    try {
      fs.unlinkSync(target);
    } catch {
      fs.rmdirSync(target);
    }
  } else {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function copyRecursive(source, destination) {
  const stat = fs.statSync(source);
  if (stat.isDirectory()) {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source)) {
      copyRecursive(path.join(source, entry), path.join(destination, entry));
    }
  } else {
    fs.copyFileSync(source, destination);
  }
}

const entries = ['package.json', 'README.md', 'LICENSE', 'images'];
const requiredFiles = ['extension.js', 'mcp-shim.js'];
for (const name of fs.readdirSync(extensionDir)) {
  if (name.endsWith('.js') && !entries.includes(name)) entries.push(name);
}
for (const name of requiredFiles) {
  if (!entries.includes(name)) {
    console.error(`Missing build output extension/${name}; run "npm run build" first.`);
    process.exit(1);
  }
}

removeExisting(targetDir);
// The product was previously installed under these IDs. Remove those copies
// so old and new extensions do not all claim Ctrl+Alt+K.
fs.mkdirSync(extensionsDir, { recursive: true });
for (const entry of fs.readdirSync(extensionsDir)) {
  if (entry.startsWith('local.opencode-bridge-') || entry.startsWith('local.cao-agent-bridge-')) {
    removeExisting(path.join(extensionsDir, entry));
  }
}
fs.mkdirSync(targetDir, { recursive: true });
for (const name of entries) {
  const source = path.join(extensionDir, name);
  if (!fs.existsSync(source)) continue;
  copyRecursive(source, path.join(targetDir, name));
}

console.log(`Installed ${extensionId}@${manifest.version} to ${targetDir}`);
console.log('Reload VS Code windows (Developer: Reload Window) to pick up the new version.');
