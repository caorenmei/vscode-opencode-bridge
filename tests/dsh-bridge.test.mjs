import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createBridge, ROUTES } from '../dsh-plugin/bridge.js';

const TOKEN = '0123456789abcdef0123456789abcdef';

function startServer(bridge) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === ROUTES.health) await bridge.handleHealthRequest(req, res);
      else if (pathname === ROUTES.notify) await bridge.handleNotifyRequest(req, res);
      else if (pathname === ROUTES.events) bridge.handleEventsRequest(req, res);
      else if (pathname === ROUTES.ack) await bridge.handleAckRequest(req, res);
      else if (pathname === ROUTES.presence) await bridge.handlePresenceRequest(req, res);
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
    let resolveHello;
    const hello = new Promise((ready) => { resolveHello = ready; });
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
          if (event === 'hello' && data.length > 0) {
            resolveHello(JSON.parse(data.join('\n')));
          }
          boundary = buffer.indexOf('\n\n');
        }
      });
      resolve({ request, response, hello });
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

function reportPresence(port, subscriberId) {
  return jsonRequest(port, ROUTES.presence, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subscriberId })
  });
}

test('health and notify reject a missing bridge token, while a reference from another workspace is delivered', async (t) => {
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

  const outsideWorkspace = await jsonRequest(port, ROUTES.notify, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'r-1',
      filePath: 'C:/other/project/app.ts',
      text: '@C:\\other\\project\\app.ts (line 2)',
      nativeReference: {
        mention: '@C:\\other\\project\\app.ts',
        label: 'app.ts',
        lineText: 'line 2'
      }
    })
  });
  assert.equal(outsideWorkspace.status, 200);
  await waitFor(() => delivered !== undefined);
  assert.equal(delivered.requestId, 'r-1');
  assert.equal(delivered.text, '@C:\\other\\project\\app.ts (line 2)');
  assert.deepEqual(delivered.nativeReference, {
    mention: '@C:\\other\\project\\app.ts',
    label: path.normalize('C:/other/project/app.ts'),
    lineText: 'line 2'
  });
  assert.equal(bridge.health().clients, 1);

  subscriber.request.destroy();
  await waitFor(() => bridge.health().clients === 0);
  const unavailable = await bridge.notify({ requestId: 'r-2', filePath: 'C:/other/project/app.ts', text: '@app.ts' });
  assert.deepEqual(unavailable, { ok: false, reason: 'no-subscriber' });
});

test('native chip labels use cwd-relative, home-relative, or full paths', async (t) => {
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 100, totalTimeoutMs: 200, heartbeatMs: 1000 });
  const server = await startServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const port = server.address().port;
  const auth = { authorization: `Bearer ${TOKEN}` };
  const home = os.homedir();
  const cwd = path.join(home, 'agent-bridge-cwd');
  const inside = path.join(cwd, 'src', 'app.ts');
  const inHome = path.join(home, 'agent-bridge-home', 'other.ts');
  const siblingCwd = path.join(`${cwd}-other`, 'app.ts');
  const siblingHome = path.join(`${home}-other`, 'other.ts');
  const outsideHome = path.join(path.parse(home).root, 'agent-bridge-outside-home', 'other.ts');
  const received = [];
  const subscriber = await connectSubscriber(port, 'session-labels', cwd, async (message) => {
    received.push(message);
    const response = await ack(port, message, true);
    assert.equal(response.status, 200);
  });
  t.after(() => subscriber.request.destroy());
  await waitFor(() => bridge.health().clients === 1);

  const cases = [
    { filePath: inside, label: 'src/app.ts' },
    { filePath: inHome, label: '~/agent-bridge-home/other.ts' },
    { filePath: siblingCwd, label: '~/agent-bridge-cwd-other/app.ts' },
    { filePath: siblingHome, label: path.normalize(siblingHome) },
    { filePath: outsideHome, label: path.normalize(outsideHome) }
  ];
  for (const [index, item] of cases.entries()) {
    const response = await jsonRequest(port, ROUTES.notify, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: `label-${index}`,
        filePath: item.filePath,
        text: `@${item.filePath} (line 1)`,
        nativeReference: {
          mention: `@${item.filePath}`,
          label: 'fallback.ts',
          lineText: 'line 1'
        }
      })
    });
    assert.equal(response.status, 200);
  }
  await waitFor(() => received.length === cases.length);
  for (const [index, item] of cases.entries()) {
    assert.equal(received[index].nativeReference.label, item.label);
    assert.equal(received[index].nativeReference.mention, `@${item.filePath}`);
    assert.equal(received[index].nativeReference.lineText, 'line 1');
  }
});

test('the most recently focused subscriber wins across workspaces, and an invalid presence id is rejected', async (t) => {
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 100, totalTimeoutMs: 200, heartbeatMs: 1000 });
  const server = await startServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const port = server.address().port;
  const seen = [];
  const first = await connectSubscriber(port, 's-first', 'D:/first', async (message) => {
    seen.push('first');
    await ack(port, message, true);
  });
  const second = await connectSubscriber(port, 's-second', 'D:/second', async (message) => {
    seen.push('second');
    await ack(port, message, true);
  });
  t.after(() => {
    first.request.destroy();
    second.request.destroy();
  });
  const firstHello = await first.hello;
  const secondHello = await second.hello;
  await waitFor(() => bridge.health().clients === 2);

  assert.equal((await reportPresence(port, 'missing-subscriber')).status, 404);
  assert.equal((await reportPresence(port, firstHello.subscriberId)).status, 200);
  const result = await bridge.notify({ requestId: 'r-focus', filePath: 'D:/second/file.ts', text: '@second/file.ts' });
  assert.deepEqual(result, { ok: true });
  await waitFor(() => seen.length === 1);
  assert.deepEqual(seen, ['first']);
  assert.notEqual(firstHello.subscriberId, secondHello.subscriberId);
});

test('native chip labels follow the receiving subscriber working directory', async (t) => {
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 100, totalTimeoutMs: 200, heartbeatMs: 1000 });
  const server = await startServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const port = server.address().port;
  const home = os.homedir();
  const firstRoot = path.join(home, 'agent-bridge-first');
  const secondRoot = path.join(home, 'agent-bridge-second');
  const firstMessages = [];
  const secondMessages = [];
  const first = await connectSubscriber(port, 's-first', firstRoot, async (message) => {
    firstMessages.push(message);
    await ack(port, message, true);
  });
  const second = await connectSubscriber(port, 's-second', secondRoot, async (message) => {
    secondMessages.push(message);
    await ack(port, message, true);
  });
  t.after(() => {
    first.request.destroy();
    second.request.destroy();
  });
  const firstHello = await first.hello;
  const secondHello = await second.hello;
  await waitFor(() => bridge.health().clients === 2);

  await reportPresence(port, secondHello.subscriberId);
  const secondFile = path.join(secondRoot, 'src', 'second.ts');
  const secondResult = await bridge.notify({
    requestId: 'r-second-root',
    filePath: secondFile,
    text: `@${secondFile}`,
    nativeReference: { mention: `@${secondFile}`, label: 'second.ts', lineText: '' }
  });
  assert.deepEqual(secondResult, { ok: true });
  await waitFor(() => secondMessages.length === 1);
  assert.equal(secondMessages[0].nativeReference.label, 'src/second.ts');
  assert.equal(firstMessages.length, 0);

  await reportPresence(port, firstHello.subscriberId);
  const firstFile = path.join(firstRoot, 'src', 'first.ts');
  const firstResult = await bridge.notify({
    requestId: 'r-first-root',
    filePath: firstFile,
    text: `@${firstFile}`,
    nativeReference: { mention: `@${firstFile}`, label: 'first.ts', lineText: '' }
  });
  assert.deepEqual(firstResult, { ok: true });
  await waitFor(() => firstMessages.length === 1);
  assert.equal(firstMessages[0].nativeReference.label, 'src/first.ts');
  assert.equal(secondMessages.length, 1);
});

test('an explicit busy acknowledgement lets the next subscriber try, while a timeout does not retry', async (t) => {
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
