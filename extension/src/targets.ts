export type AgentTarget = 'opencode' | 'dsh' | 'none';

export const AGENT_TARGETS: readonly AgentTarget[] = ['opencode', 'dsh', 'none'];

export interface ReferenceRange {
  startLine: number;
  endLine: number;
}

export interface TargetConnectionStatus {
  connected: boolean;
  count: number;
}

export interface ConnectionStatus {
  opencode: TargetConnectionStatus;
  dsh: TargetConnectionStatus;
}

export const EMPTY_CONNECTION_STATUS: ConnectionStatus = {
  opencode: { connected: false, count: 0 },
  dsh: { connected: false, count: 0 }
};

export function isAgentTarget(value: unknown): value is AgentTarget {
  return value === 'opencode' || value === 'dsh' || value === 'none';
}

export function parseAgentTarget(value: unknown): AgentTarget {
  return isAgentTarget(value) ? value : 'opencode';
}

/** Clicking an already-selected radio clears the selection. */
export function targetAfterClick(current: AgentTarget, clicked: 'opencode' | 'dsh'): AgentTarget {
  return current === clicked ? 'none' : clicked;
}

export function toPosix(value: string): string {
  return value.replace(/\\/g, '/');
}

export function normalizePath(value: string): string {
  if (value.length === 0) return '';
  let normalized = toPosix(value).toLowerCase();
  while (normalized.length > 1 && normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  return normalized;
}

/** Strict segment-boundary check: `/foo/bar` is not inside `/foo/bar2`. */
export function matchesDirectory(filePath: string, directory: string): boolean {
  const file = normalizePath(filePath);
  const dir = normalizePath(directory);
  if (file.length === 0 || dir.length === 0) return false;
  return file === dir || file.startsWith(dir + '/');
}

function rangeSuffix(range: ReferenceRange | undefined): string {
  if (!range) return '';
  if (range.startLine === range.endLine) return `#L${range.startLine}`;
  return `#L${range.startLine}-${range.endLine}`;
}

/** The reference format already used by the opencode integration. */
export function formatOpencodeReference(relativePath: string, range?: ReferenceRange): string {
  return `@${toPosix(relativePath)}${rangeSuffix(range)}`;
}

function dshLineSuffix(range: ReferenceRange | undefined): string {
  if (!range) return '';
  if (range.startLine === range.endLine) return ` (line ${range.startLine})`;
  return ` (lines ${range.startLine}-${range.endLine})`;
}

function dshMention(absolutePath: string, relativePath: string): string {
  const absolute = toPosix(absolutePath);
  const unsafe = /[\u0000-\u001f\u007f"]/.test(absolute);
  if (unsafe) {
    return '`' + toPosix(relativePath).replace(/`/g, '\\`') + '`';
  }
  if (/\s/.test(absolute)) return `@"${absolute}"`;
  return `@${absolute}`;
}

/**
 * DSH's native @file mention has no line component. Use the native mention for
 * the file and append the selected lines as ordinary text beside it.
 */
export function formatDshReference(
  absolutePath: string,
  relativePath: string,
  range?: ReferenceRange
): string {
  return `${dshMention(absolutePath, relativePath)}${dshLineSuffix(range)}`;
}
