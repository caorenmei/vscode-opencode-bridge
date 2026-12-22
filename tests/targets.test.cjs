const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDshReference,
  formatClipboardReferences,
  formatDshReference,
  formatOpencodeReference,
  matchesDirectory,
  normalizePath,
  parseAgentTarget,
  targetAfterClick
} = require('../extension/targets.js');

test('opencode references keep the existing relative path and line format', () => {
  assert.equal(formatOpencodeReference('src/app.ts'), '@src/app.ts');
  assert.equal(formatOpencodeReference('src\\app.ts', { startLine: 12, endLine: 12 }), '@src/app.ts#L12');
  assert.equal(formatOpencodeReference('src\\app.ts', { startLine: 12, endLine: 20 }), '@src/app.ts#L12-20');
});

test('clipboard references always use the standard relative format', () => {
  const single = formatOpencodeReference('src/app.ts', { startLine: 7, endLine: 7 });
  const range = formatOpencodeReference('src/app.ts', { startLine: 7, endLine: 12 });
  const plain = formatOpencodeReference('README.md');
  assert.equal(formatClipboardReferences([single]), '@src/app.ts#L7 ');
  assert.equal(formatClipboardReferences([range, plain]), '@src/app.ts#L7-12 @README.md ');
  assert.equal(formatClipboardReferences([]), '');
});

test('DSH references use a native absolute mention plus separate line text', () => {
  assert.equal(formatDshReference('D:\\repo\\src\\app.ts', 'src/app.ts'), '@D:\\repo\\src\\app.ts');
  assert.equal(
    formatDshReference('D:\\repo\\src\\app.ts', 'src/app.ts', { startLine: 7, endLine: 7 }),
    '@D:\\repo\\src\\app.ts (line 7)'
  );
  assert.equal(
    formatDshReference('D:\\repo\\src\\app.ts', 'src/app.ts', { startLine: 7, endLine: 12 }),
    '@D:\\repo\\src\\app.ts (lines 7-12)'
  );
});

test('DSH native reference parts keep a short label and a separate line suffix', () => {
  assert.deepEqual(
    buildDshReference('d:/repo/src/app.ts', 'src/app.ts', { startLine: 7, endLine: 12 }),
    {
      text: '@D:\\repo\\src\\app.ts (lines 7-12)',
      mention: '@D:\\repo\\src\\app.ts',
      label: 'app.ts',
      lineText: '(lines 7-12)'
    }
  );
  assert.deepEqual(
    buildDshReference('D:\\repo\\README.md', 'README.md'),
    {
      text: '@D:\\repo\\README.md',
      mention: '@D:\\repo\\README.md',
      label: 'README.md',
      lineText: ''
    }
  );
});

test('DSH references quote whitespace and fall back when the mention grammar cannot carry a path', () => {
  assert.equal(
    formatDshReference('D:\\repo\\my file.ts', 'my file.ts', { startLine: 3, endLine: 4 }),
    '@"D:\\repo\\my file.ts" (lines 3-4)'
  );
  assert.equal(
    formatDshReference('D:\\repo\\bad"name.ts', 'bad"name.ts', { startLine: 3, endLine: 3 }),
    '`bad"name.ts` (line 3)'
  );
  assert.equal(
    formatDshReference('D:\\repo\\tick`name.ts', 'tick`name.ts'),
    '@D:\\repo\\tick`name.ts'
  );
});

test('path matching uses normalized segment boundaries', () => {
  assert.equal(normalizePath('D:\\Repo\\Folder\\'), 'd:/repo/folder');
  assert.equal(matchesDirectory('D:\\Repo\\src\\a.ts', 'd:/repo'), true);
  assert.equal(matchesDirectory('/repo/src/a.ts', '/repo/'), true);
  assert.equal(matchesDirectory('/repo2/a.ts', '/repo'), false);
  assert.equal(matchesDirectory('/repo/a.ts', '/repo/a.ts'), true);
  assert.equal(matchesDirectory('/repo/a.ts', ''), false);
});

test('agent selection is a single toggleable value with none as a real state', () => {
  assert.equal(parseAgentTarget('dsh'), 'dsh');
  assert.equal(parseAgentTarget('none'), 'none');
  assert.equal(parseAgentTarget('unexpected'), 'opencode');
  assert.equal(targetAfterClick('opencode', 'dsh'), 'dsh');
  assert.equal(targetAfterClick('dsh', 'dsh'), 'none');
  assert.equal(targetAfterClick('none', 'opencode'), 'opencode');
});
