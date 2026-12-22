import { randomUUID, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

export const ROUTE_PREFIX = '/my-vscode-agent-bridge';
export const ROUTES = {
  health: `${ROUTE_PREFIX}/health`,
  notify: `${ROUTE_PREFIX}/notify`,
  events: `${ROUTE_PREFIX}/events`,
  ack: `${ROUTE_PREFIX}/ack`,
  presence: `${ROUTE_PREFIX}/presence`
};

const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_LENGTH = 32 * 1024;
const MAX_ID_LENGTH = 200;
const MAX_NATIVE_LABEL_LENGTH = 4096;
const DEFAULT_ACK_TIMEOUT_MS = 1500;
const DEFAULT_TOTAL_TIMEOUT_MS = 2500;
const DEFAULT_HEARTBEAT_MS = 15000;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function writeJson(res, status, body) {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store'
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function bearerMatches(header, token) {
  if (typeof header !== 'string') return false;
  const actual = Buffer.from(header, 'utf8');
  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function isLoopbackRoot(root) {
  if (typeof root !== 'string' || root.length === 0) return false;
  return path.isAbsolute(root) || /^[a-zA-Z]:[\\/]/.test(root);
}

function validIdentifier(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

function relativeInside(root, filePath) {
  if (typeof root !== 'string' || root.length === 0) return undefined;
  const relative = path.relative(path.resolve(root), path.resolve(filePath));
  if (!relative
    || relative === '.'
    || relative === '..'
    || relative.startsWith(`..${path.sep}`)
    || path.isAbsolute(relative)) {
    return undefined;
  }
  return relative;
}

function nativeLabelFor(root, filePath, fallback) {
  const inWorkingDirectory = relativeInside(root, filePath);
  let label;
  if (inWorkingDirectory !== undefined) {
    label = inWorkingDirectory.split(path.sep).join('/');
  } else {
    const inHome = relativeInside(homedir(), filePath);
    label = inHome !== undefined
      ? `~/${inHome.split(path.sep).join('/')}`
      : path.normalize(filePath);
  }
  if (label.length > MAX_NATIVE_LABEL_LENGTH || /[\r\n]/.test(label)) return fallback;
  return label;
}

function sseFrame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * In-process delivery hub used by the DSH Host plugin. It owns only transient
 * browser subscriptions and waits for a concrete insertion acknowledgement;
 * nothing is persisted or replayed after a failed delivery.
 */
export function createBridge(options = {}) {
  const token = options.token;
  if (typeof token !== 'string' || token.length < 16) {
    throw new Error('A strong bridge token is required');
  }
  const ackTimeoutMs = options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
  const totalTimeoutMs = options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const subscribers = new Map();
  const pending = new Map();
  const inFlightRequests = new Set();
  let disposed = false;
  let sequence = 0;

  function sendEvent(subscriber, event, data) {
    if (subscriber.closed || subscriber.res.writableEnded) return false;
    try {
      subscriber.res.write(sseFrame(event, data));
      return true;
    } catch {
      return false;
    }
  }

  function settle(entry, outcome) {
    if (entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    pending.delete(entry.deliveryId);
    entry.resolve(outcome);
  }

  function closeSubscriber(subscriber) {
    if (subscriber.closed) return;
    subscriber.closed = true;
    clearInterval(subscriber.heartbeat);
    subscribers.delete(subscriber.id);
    for (const entry of [...pending.values()]) {
      if (entry.subscriberId !== subscriber.id) continue;
      // The client may have inserted just before the connection dropped.
      // Treat this as ambiguous so no second client is asked to insert.
      settle(entry, { ok: false, reason: 'connection-lost', ambiguous: true });
    }
    if (!subscriber.res.writableEnded) {
      try {
        subscriber.res.end();
      } catch {
        // The socket is already gone.
      }
    }
  }

  function deliveryCandidates() {
    return [...subscribers.values()]
      .filter((subscriber) => !subscriber.closed)
      .sort((left, right) => right.lastFocusedAt - left.lastFocusedAt
        || right.lastActivityAt - left.lastActivityAt
        || right.sequence - left.sequence);
  }

  function deliverTo(subscriber, payload, timeoutMs) {
    return new Promise((resolve) => {
      if (subscriber.closed) {
        resolve({ ok: false, reason: 'closed' });
        return;
      }
      if (timeoutMs <= 0) {
        resolve({ ok: false, reason: 'timeout', ambiguous: true });
        return;
      }
      const deliveryId = randomUUID();
      const entry = {
        deliveryId,
        requestId: payload.requestId,
        subscriberId: subscriber.id,
        settled: false,
        resolve,
        timer: undefined
      };
      pending.set(deliveryId, entry);
      entry.timer = setTimeout(() => {
        settle(entry, { ok: false, reason: 'timeout', ambiguous: true });
      }, timeoutMs);
      entry.timer.unref?.();
      subscriber.lastActivityAt = Date.now();
      const sent = sendEvent(subscriber, 'insert', { ...payload, deliveryId });
      if (!sent) {
        settle(entry, { ok: false, reason: 'connection-lost', ambiguous: true });
        closeSubscriber(subscriber);
      }
    });
  }

  async function notify(payload, optionsForCall = {}) {
    if (disposed) return { ok: false, reason: 'disposed' };
    if (!isRecord(payload)
      || !validIdentifier(payload.requestId, MAX_ID_LENGTH)
      || !validIdentifier(payload.filePath, 4096)
      || !isLoopbackRoot(payload.filePath)
      || typeof payload.text !== 'string'
      || payload.text.trim().length === 0
      || payload.text.length > MAX_TEXT_LENGTH) {
      return { ok: false, reason: 'invalid' };
    }
    let nativeReference;
    if (payload.nativeReference !== undefined) {
      const candidate = payload.nativeReference;
      if (!isRecord(candidate)
        || !validIdentifier(candidate.mention, 4096)
        || !candidate.mention.startsWith('@')
        || /[\r\n]/.test(candidate.mention)
        || !validIdentifier(candidate.label, MAX_NATIVE_LABEL_LENGTH)
        || /[\r\n]/.test(candidate.label)
        || typeof candidate.lineText !== 'string'
        || candidate.lineText.length > 200
        || /[\r\n]/.test(candidate.lineText)) {
        return { ok: false, reason: 'invalid' };
      }
      nativeReference = {
        mention: candidate.mention,
        label: candidate.label,
        lineText: candidate.lineText
      };
    }
    if (inFlightRequests.has(payload.requestId)) {
      return { ok: false, reason: 'busy' };
    }
    const candidates = deliveryCandidates();
    if (candidates.length === 0) return { ok: false, reason: 'no-subscriber' };

    const startedAt = Date.now();
    const totalBudget = optionsForCall.timeoutMs ?? totalTimeoutMs;
    inFlightRequests.add(payload.requestId);
    let lastReason = 'busy';
    try {
      for (const candidate of candidates) {
        const remaining = totalBudget - (Date.now() - startedAt);
        if (remaining <= 0) return { ok: false, reason: 'timeout' };
        const outcome = await deliverTo(
          candidate,
          {
            requestId: payload.requestId,
            filePath: payload.filePath,
            text: payload.text,
            ...(nativeReference
              ? {
                  nativeReference: {
                    ...nativeReference,
                    label: nativeLabelFor(candidate.root, payload.filePath, nativeReference.label)
                  }
                }
              : {})
          },
          Math.min(ackTimeoutMs, remaining)
        );
        if (outcome.ok) return { ok: true };
        if (outcome.ambiguous) return { ok: false, reason: outcome.reason };
        lastReason = outcome.reason;
      }
      return { ok: false, reason: lastReason };
    } finally {
      inFlightRequests.delete(payload.requestId);
    }
  }

  function acceptSubscriber(req, res, url) {
    if (disposed) {
      writeJson(res, 503, { ok: false, reason: 'disposed' });
      return;
    }
    const sessionId = url.searchParams.get('sessionId') ?? '';
    const root = url.searchParams.get('root') ?? '';
    if (!validIdentifier(sessionId, MAX_ID_LENGTH) || !isLoopbackRoot(root)) {
      writeJson(res, 400, { ok: false, reason: 'invalid-subscriber' });
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    res.flushHeaders?.();
    res.write('retry: 1000\n\n');
    const subscriber = {
      id: randomUUID(),
      sessionId,
      root,
      res,
      connectedAt: Date.now(),
      lastActivityAt: Date.now(),
      lastFocusedAt: 0,
      sequence: ++sequence,
      closed: false,
      heartbeat: undefined
    };
    subscribers.set(subscriber.id, subscriber);
    subscriber.heartbeat = setInterval(() => {
      if (subscriber.closed || subscriber.res.writableEnded) {
        closeSubscriber(subscriber);
        return;
      }
      try {
        subscriber.res.write(': keepalive\n\n');
      } catch {
        closeSubscriber(subscriber);
      }
    }, heartbeatMs);
    subscriber.heartbeat.unref?.();
    sendEvent(subscriber, 'hello', { subscriberId: subscriber.id, sessionId, root });
    const cleanup = () => closeSubscriber(subscriber);
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  function acceptAck(payload) {
    if (!isRecord(payload)
      || !validIdentifier(payload.deliveryId, MAX_ID_LENGTH)
      || !validIdentifier(payload.requestId, MAX_ID_LENGTH)
      || typeof payload.ok !== 'boolean') {
      return { status: 400, body: { ok: false, reason: 'invalid-ack' } };
    }
    const entry = pending.get(payload.deliveryId);
    if (!entry || entry.requestId !== payload.requestId) {
      return { status: 404, body: { ok: false, reason: 'unknown-delivery' } };
    }
    if (payload.ok) {
      settle(entry, { ok: true });
    } else {
      const reason = validIdentifier(payload.reason, MAX_ID_LENGTH) ? payload.reason : 'refused';
      settle(entry, {
        ok: false,
        reason,
        ...(reason.startsWith('partial-') ? { ambiguous: true } : {})
      });
    }
    return { status: 200, body: { ok: true } };
  }

  function acceptPresence(payload) {
    if (!isRecord(payload) || !validIdentifier(payload.subscriberId, MAX_ID_LENGTH)) {
      return { status: 400, body: { ok: false, reason: 'invalid-presence' } };
    }
    const subscriber = subscribers.get(payload.subscriberId);
    if (!subscriber || subscriber.closed) {
      return { status: 404, body: { ok: false, reason: 'unknown-subscriber' } };
    }
    const now = Date.now();
    subscriber.lastFocusedAt = now;
    subscriber.lastActivityAt = now;
    return { status: 200, body: { ok: true } };
  }

  function health() {
    const sessions = new Set([...subscribers.values()].map((subscriber) => subscriber.sessionId));
    return {
      ok: !disposed,
      clients: subscribers.size,
      sessions: sessions.size
    };
  }

  async function handleHealthRequest(req, res) {
    if (req.method !== 'GET') {
      res.setHeader?.('allow', 'GET');
      writeJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      return;
    }
    if (!bearerMatches(req.headers.authorization, token)) {
      writeJson(res, 401, { ok: false, reason: 'unauthorized' });
      return;
    }
    writeJson(res, 200, health());
  }

  async function handleNotifyRequest(req, res) {
    if (req.method !== 'POST') {
      res.setHeader?.('allow', 'POST');
      writeJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      return;
    }
    if (!bearerMatches(req.headers.authorization, token)) {
      writeJson(res, 401, { ok: false, reason: 'unauthorized' });
      return;
    }
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (error) {
      writeJson(res, error?.status ?? 400, { ok: false, reason: 'invalid-body' });
      return;
    }
    const result = await notify(payload);
    if (result.ok) {
      writeJson(res, 200, { ok: true });
      return;
    }
    if (result.reason === 'invalid') {
      writeJson(res, 400, { ok: false, reason: result.reason });
    } else if (result.reason === 'no-subscriber' || result.reason === 'busy' || result.reason === 'refused' || result.reason === 'disposed') {
      writeJson(res, 409, { ok: false, reason: result.reason });
    } else if (result.reason === 'timeout' || result.reason === 'connection-lost') {
      writeJson(res, 504, { ok: false, reason: result.reason });
    } else {
      writeJson(res, 502, { ok: false, reason: result.reason });
    }
  }

  function handleEventsRequest(req, res) {
    if (req.method !== 'GET') {
      res.setHeader?.('allow', 'GET');
      writeJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      return;
    }
    const url = new URL(req.url ?? ROUTES.events, 'http://localhost');
    acceptSubscriber(req, res, url);
  }

  async function handleAckRequest(req, res) {
    if (req.method !== 'POST') {
      res.setHeader?.('allow', 'POST');
      writeJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      return;
    }
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (error) {
      writeJson(res, error?.status ?? 400, { ok: false, reason: 'invalid-body' });
      return;
    }
    const result = acceptAck(payload);
    writeJson(res, result.status, result.body);
  }

  async function handlePresenceRequest(req, res) {
    if (req.method !== 'POST') {
      res.setHeader?.('allow', 'POST');
      writeJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      return;
    }
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (error) {
      writeJson(res, error?.status ?? 400, { ok: false, reason: 'invalid-body' });
      return;
    }
    const result = acceptPresence(payload);
    writeJson(res, result.status, result.body);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of [...pending.values()]) {
      settle(entry, { ok: false, reason: 'disposed', ambiguous: true });
    }
    for (const subscriber of [...subscribers.values()]) closeSubscriber(subscriber);
    subscribers.clear();
  }

  return {
    notify,
    health,
    dispose,
    handleHealthRequest,
    handleNotifyRequest,
    handleEventsRequest,
    handleAckRequest,
    handlePresenceRequest
  };
}
