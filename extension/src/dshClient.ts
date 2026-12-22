import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { TargetConnectionStatus } from './targets';

export const DSH_LOCK_DIR = path.join(os.homedir(), '.dsh', 'ide');
export const DSH_ROUTES = {
  health: '/my-vscode-agent-bridge/health',
  notify: '/my-vscode-agent-bridge/notify'
} as const;

const DSH_DESCRIPTOR_VERSION = 1;
const HEALTH_TIMEOUT_MS = 1000;
const DELIVERY_TIMEOUT_MS = 4000;

export interface DshDescriptor {
  version: number;
  pid: number;
  origin: string;
  token: string;
  startedAt: number;
}

export type DshDeliveryStatus = 'delivered' | 'not-connected' | 'busy' | 'timeout' | 'failed';

export interface DshDeliveryResult {
  status: DshDeliveryStatus;
  reason?: string;
}

export interface DshNativeReference {
  mention: string;
  label: string;
  lineText: string;
}

interface DshHealthBody {
  ok?: unknown;
  clients?: unknown;
}

interface DshResponse {
  status: number;
  payload: unknown;
  aborted?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAlivePid(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isRecord(error) && error.code === 'EPERM';
  }
}

function isLoopbackHostname(hostname: string): boolean {
  let host = hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host === 'localhost' || host === '::1') return true;
  const parts = host.split('.');
  return parts.length === 4
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
    && parts[0] === '127';
}

function parseLoopbackOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (!isLoopbackHostname(url.hostname)) return undefined;
  return url.origin;
}

/** Parse one discovery file; PID liveness is checked separately by listDshInstances. */
export function parseDshDescriptor(text: string): DshDescriptor | undefined {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(payload)) return undefined;
  if (payload.version !== DSH_DESCRIPTOR_VERSION) return undefined;
  if (typeof payload.pid !== 'number' || !Number.isInteger(payload.pid) || payload.pid <= 0) return undefined;
  if (typeof payload.token !== 'string' || payload.token.length < 16) return undefined;
  if (typeof payload.startedAt !== 'number' || !Number.isFinite(payload.startedAt)) return undefined;
  const origin = parseLoopbackOrigin(payload.origin);
  if (!origin) return undefined;
  return {
    version: payload.version,
    pid: payload.pid,
    origin,
    token: payload.token,
    startedAt: payload.startedAt
  };
}

/** Discover live local DSH bridge hosts, newest first. */
export function listDshInstances(lockDir: string = DSH_LOCK_DIR): DshDescriptor[] {
  let names: string[];
  try {
    names = fs.readdirSync(lockDir);
  } catch {
    return [];
  }
  const byOrigin = new Map<string, DshDescriptor>();
  for (const name of names) {
    if (!name.startsWith('dsh-') || !name.endsWith('.json')) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(lockDir, name), 'utf8');
    } catch {
      continue;
    }
    const descriptor = parseDshDescriptor(text);
    if (!descriptor || !isAlivePid(descriptor.pid)) continue;
    const existing = byOrigin.get(descriptor.origin);
    if (!existing || descriptor.startedAt > existing.startedAt) {
      byOrigin.set(descriptor.origin, descriptor);
    }
  }
  return [...byOrigin.values()].sort((left, right) => right.startedAt - left.startedAt);
}

async function requestJson(url: string, init: RequestInit, timeoutMs: number): Promise<DshResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: 'error'
    });
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    return { status: response.status, payload };
  } catch {
    return { status: 0, payload: undefined, aborted: controller.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(token: string, json: boolean): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    ...(json ? { 'content-type': 'application/json' } : {})
  };
}

async function readDshHealth(descriptor: DshDescriptor): Promise<DshHealthBody | undefined> {
  const response = await requestJson(
    new URL(DSH_ROUTES.health, descriptor.origin).toString(),
    { method: 'GET', headers: authHeaders(descriptor.token, false) },
    HEALTH_TIMEOUT_MS
  );
  if (response.status !== 200 || !isRecord(response.payload)) return undefined;
  return response.payload;
}

/**
 * DSH is connected only while at least one authenticated main composer
 * subscription is live, not merely while the Host plugin exists.
 */
export async function getDshConnectionStatus(
  instances: readonly DshDescriptor[] = listDshInstances()
): Promise<TargetConnectionStatus> {
  if (instances.length === 0) return { connected: false, count: 0 };
  const health = await Promise.all(instances.map(async (instance) => {
    const body = await readDshHealth(instance);
    if (!body || body.ok !== true) return 0;
    return typeof body.clients === 'number' && Number.isInteger(body.clients) && body.clients >= 0
      ? body.clients
      : 0;
  }));
  const count = health.reduce((sum, value) => sum + value, 0);
  return { connected: count > 0, count };
}

async function notifyInstance(
  descriptor: DshDescriptor,
  payload: {
    requestId: string;
    filePath: string;
    text: string;
    nativeReference?: DshNativeReference;
  }
): Promise<DshDeliveryResult> {
  const response = await requestJson(
    new URL(DSH_ROUTES.notify, descriptor.origin).toString(),
    {
      method: 'POST',
      headers: authHeaders(descriptor.token, true),
      body: JSON.stringify(payload)
    },
    DELIVERY_TIMEOUT_MS
  );
  if (response.status === 200 && isRecord(response.payload) && response.payload.ok === true) {
    return { status: 'delivered' };
  }
  if (response.status === 0) {
    return response.aborted
      ? { status: 'timeout', reason: 'request-timed-out' }
      : { status: 'not-connected', reason: 'unreachable' };
  }
  const reason = isRecord(response.payload) && typeof response.payload.reason === 'string'
    ? response.payload.reason
    : `http-${response.status}`;
  if (response.status === 409 && reason === 'no-subscriber') {
    return { status: 'not-connected', reason };
  }
  if (response.status === 409) return { status: 'busy', reason };
  if (response.status === 504) return { status: 'timeout', reason };
  if (response.status === 401 || response.status === 404) {
    return { status: 'not-connected', reason };
  }
  return { status: 'failed', reason };
}

/**
 * Deliver to this selected Agent only. Explicit unavailable instances may be
 * skipped; once a Host accepts an attempt, busy/timeout is never retried on a
 * different subscriber or Agent.
 */
export async function sendDshReference(
  instances: readonly DshDescriptor[],
  requestId: string,
  filePath: string,
  text: string,
  nativeReference?: DshNativeReference
): Promise<DshDeliveryResult> {
  let lastResult: DshDeliveryResult = { status: 'not-connected', reason: 'no-instance' };
  for (const instance of instances) {
    const result = await notifyInstance(instance, {
      requestId,
      filePath,
      text,
      ...(nativeReference ? { nativeReference } : {})
    });
    if (result.status === 'delivered') return result;
    lastResult = result;
    if (result.status === 'not-connected') continue;
    return result;
  }
  return lastResult;
}
