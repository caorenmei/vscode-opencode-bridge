import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBridge, pathWithinRoot, ROUTES } from '../dsh-plugin/bridge.js';

const TOKEN = '0123456789abcdef0123456789abcdef';

function startServer(bridge) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === ROUTES.health) await bridge.handleHealthRequest(req, res);
      else if (pathname === ROUTES.notify) await bridge.handleNotifyRequest(req, res);
      else if (pathname === ROUTES.events) bridge.handleEventsRequest(req, res);
      else if (pathname === ROUTES.ack) await bridge.handleAckRequest(req, res);
      else {
        res.writeHead(404);
        res.end();
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function connectSubscriber(port, sessionId, root, onInsert) {
  return new Promise((resolve, reject) => {
    const request = http.get({
      host: '127.0.0.1',
      port,
      path: `${ROUTES.events}?sessionId=${encodeURIComponent(sessionId)}&root=${encodeURIComponent(root)}`,
      headers: { accept: 'text/event-stream' }
    }, (response) => {
      let buffer = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        buffer += chunk;
        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          let event = 'message';
          const data = [];
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).trim());
          }
          if (event === 'insert' && data.length > 0) {
            void Promise.resolve(onInsert(JSON.parse(data.join('\n')))).catch(() => {});
          }
          boundary = buffer.indexOf('\n\n');
        }
      });
      resolve({ request, response });
    });
    request.on('error', reject);
  });
}

function jsonRequest(port, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: pathname,
      method: options.method ?? 'GET',
      headers: options.headers ?? {}
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        let json;
        try { json = JSON.parse(body); } catch { json = undefined; }
        resolve({ status: response.statusCode, body: json });
      });
    });
    request.on('error', reject);
    if (options.body) request.write(options.body);
    request.end();
  });
}

async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
  throw new Error('condition did not become true');
}

function ack(port, message, ok, reason) {
  return jsonRequest(port, ROUTES.ack, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deliveryId: message.deliveryId, requestId: message.requestId, ok, reason })
  });
}

test('bridge paths require a segment boundary', () => {
  assert.equal(pathWithinRoot('D:\\Repo\\src\\a.ts', 'd:/repo'), true);
  assert.equal(pathWithinRoot('D:\\Repo2\\a.ts', 'D:\\Repo'), false);
});

test('health and notify reject a missing bridge token, while SSE delivers and requires acknowledgement', async (t) => {
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 100, totalTimeoutMs: 200, heartbeatMs: 1000 });
  const server = await startServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const port = server.address().port;
  const unauthorized = await jsonRequest(port, ROUTES.health);
  assert.equal(unauthorized.status, 401);

  const auth = { authorization: `Bearer ${TOKEN}` };
  let delivered;
  const subscriber = await connectSubscriber(port, 'session-1', 'D:/repo', async (message) => {
    delivered = message;
    const response = await ack(port, message, true);
    assert.equal(response.status, 200);
  });
  t.after(() => subscriber.request.destroy());
  await waitFor(() => bridge.health().clients === 1);

  const health = await jsonRequest(port, ROUTES.health, { headers: auth });
  assert.deepEqual(health.body, { ok: true, clients: 1, sessions: 1 });

  const unmatched = await jsonRequest(port, ROUTES.notify, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'r-wrong', filePath: 'D:/repo2/a.ts', text: '@a' })
  });
  assert.equal(unmatched.status, 409);
  assert.equal(unmatched.body.reason, 'no-subscriber');

  const result = await bridge.notify({ requestId: 'r-1', filePath: 'D:/repo/src/a.ts', text: '@D:/repo/src/a.ts (line 2)' });
  assert.deepEqual(result, { ok: true });
  await waitFor(() => delivered !== undefined);
  assert.equal(delivered.requestId, 'r-1');
  assert.equal(delivered.text, '@D:/repo/src/a.ts (line 2)');
  assert.equal(bridge.health().clients, 1);

  subscriber.request.destroy();
  await waitFor(() => bridge.health().clients === 0);
});

test('an explicit busy acknowledgement lets the next matching subscriber try, while a timeout does not retry', async (t) => {
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 40, totalTimeoutMs: 120, heartbeatMs: 1000 });
  const server = await startServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const port = server.address().port;
  const seen = [];
  const accepting = await connectSubscriber(port, 's-ok', 'D:/repo', async (message) => {
    seen.push('ok');
    await ack(port, message, true);
  });
  const busy = await connectSubscriber(port, 's-busy', 'D:/repo', async (message) => {
    seen.push('busy');
    await ack(port, message, false, 'busy');
  });
  t.after(() => {
    accepting.request.destroy();
    busy.request.destroy();
  });
  await waitFor(() => bridge.health().clients === 2);

  const busyThenNext = await bridge.notify({ requestId: 'r-next', filePath: 'D:/repo/a.ts', text: '@a' });
  assert.deepEqual(busyThenNext, { ok: true });
  assert.deepEqual(seen, ['busy', 'ok']);

  const silent = await connectSubscriber(port, 's-silent', 'D:/other', () => {});
  t.after(() => silent.request.destroy());
  await waitFor(() => bridge.health().clients === 3);
  const timedOut = await bridge.notify({ requestId: 'r-timeout', filePath: 'D:/other/a.ts', text: '@b' });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.reason, 'timeout');
});

test('dispose closes subscribers and late acknowledgements are unknown', async (t) => {
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 1000, heartbeatMs: 1000 });
  const server = await startServer(bridge);
  t.after(() => server.close());
  const port = server.address().port;
  const subscriber = await connectSubscriber(port, 's-close', 'D:/repo', () => {});
  await waitFor(() => bridge.health().clients === 1);
  const pending = bridge.notify({ requestId: 'r-close', filePath: 'D:/repo/a.ts', text: '@a' });
  await waitFor(() => bridge.health().clients === 1);
  bridge.dispose();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'disposed');
  assert.equal(bridge.health().clients, 0);
  subscriber.request.destroy();
});
