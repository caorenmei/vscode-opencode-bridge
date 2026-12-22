const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {
  getDshConnectionStatus,
  listDshInstances,
  parseDshDescriptor,
  sendDshReference
} = require('../extension/dshClient.js');

const TOKEN = '0123456789abcdef0123456789abcdef';

async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
  throw new Error('condition did not become true');
}

function startBridgeServer(bridge) {
  return new Promise(async (resolve) => {
    const { ROUTES } = await import('../dsh-plugin/bridge.js');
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

function subscribe(port, sessionId, root, onInsert) {
  return new Promise((resolve, reject) => {
    const request = http.get({
      host: '127.0.0.1',
      port,
      path: `/my-vscode-agent-bridge/events?sessionId=${encodeURIComponent(sessionId)}&root=${encodeURIComponent(root)}`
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
      resolve(request);
    });
    request.on('error', reject);
  });
}

function descriptorFor(server) {
  return {
    version: 1,
    pid: process.pid,
    origin: `http://127.0.0.1:${server.address().port}`,
    token: TOKEN,
    startedAt: Date.now()
  };
}

test('descriptor parsing accepts only versioned loopback endpoints with a strong token', () => {
  const valid = {
    version: 1,
    pid: process.pid,
    origin: 'http://127.0.0.1:52510',
    token: TOKEN,
    startedAt: 42
  };
  assert.deepEqual(parseDshDescriptor(JSON.stringify(valid)), valid);
  assert.equal(parseDshDescriptor(JSON.stringify({ ...valid, origin: 'http://example.com:52510' })), undefined);
  assert.equal(parseDshDescriptor(JSON.stringify({ ...valid, origin: 'file:///tmp/x' })), undefined);
  assert.equal(parseDshDescriptor(JSON.stringify({ ...valid, token: 'short' })), undefined);
  assert.equal(parseDshDescriptor(JSON.stringify({ ...valid, version: 2 })), undefined);
  assert.equal(parseDshDescriptor('not json'), undefined);
});

test('discovery reads live descriptors newest first and ignores unrelated files', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-client-test-'));
  try {
    const base = {
      version: 1,
      pid: process.pid,
      token: TOKEN,
      startedAt: 1
    };
    fs.writeFileSync(path.join(temp, 'dsh-old.json'), JSON.stringify({ ...base, origin: 'http://127.0.0.1:1111', startedAt: 10 }));
    fs.writeFileSync(path.join(temp, 'dsh-new.json'), JSON.stringify({ ...base, origin: 'http://127.0.0.1:2222', startedAt: 20 }));
    fs.writeFileSync(path.join(temp, 'dsh-older-duplicate.json'), JSON.stringify({ ...base, origin: 'http://127.0.0.1:1111', startedAt: 5 }));
    fs.writeFileSync(path.join(temp, 'dsh-remote.json'), JSON.stringify({ ...base, origin: 'http://192.168.1.10:3333', startedAt: 30 }));
    fs.writeFileSync(path.join(temp, 'other.json'), JSON.stringify({ ...base, origin: 'http://127.0.0.1:4444', startedAt: 40 }));
    const instances = listDshInstances(temp);
    assert.deepEqual(instances.map((item) => item.origin), ['http://127.0.0.1:2222', 'http://127.0.0.1:1111']);
    assert.equal(instances[1].startedAt, 10);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('status turns connected only for an acknowledged subscriber and delivery returns its result', async (t) => {
  const { createBridge } = await import('../dsh-plugin/bridge.js');
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 200, totalTimeoutMs: 300, heartbeatMs: 1000 });
  const server = await startBridgeServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const descriptor = descriptorFor(server);

  assert.deepEqual(await getDshConnectionStatus([descriptor]), { connected: false, count: 0 });

  let mode = 'ok';
  const received = [];
  const subscriber = await subscribe(server.address().port, 'session-1', 'D:/repo', async (message) => {
    received.push(message);
    await fetch(`${descriptor.origin}/my-vscode-agent-bridge/ack`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deliveryId: message.deliveryId,
        requestId: message.requestId,
        ok: mode === 'ok',
        reason: mode === 'busy' ? 'busy' : undefined
      })
    });
  });
  t.after(() => subscriber.destroy());
  await waitFor(async () => (await getDshConnectionStatus([descriptor])).connected);
  assert.deepEqual(await getDshConnectionStatus([descriptor]), { connected: true, count: 1 });

  const delivered = await sendDshReference([descriptor], 'req-1', 'D:/repo/src/a.ts', '@D:/repo/src/a.ts (line 2)');
  assert.deepEqual(delivered, { status: 'delivered' });
  await waitFor(() => received.length === 1);
  assert.equal(received[0].text, '@D:/repo/src/a.ts (line 2)');

  const nativeReference = {
    mention: '@C:\\other\\project\\app.ts',
    label: 'app.ts',
    lineText: 'line 3'
  };
  const outsideWorkspace = await sendDshReference(
    [descriptor],
    'req-other-workspace',
    'C:/other/project/app.ts',
    '@C:\\other\\project\\app.ts (line 3)',
    nativeReference
  );
  assert.deepEqual(outsideWorkspace, { status: 'delivered' });
  await waitFor(() => received.length === 2);
  assert.equal(received[1].text, '@C:\\other\\project\\app.ts (line 3)');
  assert.deepEqual(received[1].nativeReference, {
    ...nativeReference,
    label: path.normalize('C:/other/project/app.ts')
  });

  mode = 'busy';
  const busy = await sendDshReference([descriptor], 'req-busy', 'D:/repo/a.ts', '@a');
  assert.equal(busy.status, 'busy');
  assert.equal(busy.reason, 'busy');

  subscriber.destroy();
  await waitFor(async () => !(await getDshConnectionStatus([descriptor])).connected);
});

test('a silent subscriber produces an explicit timeout instead of a queued delivery', async (t) => {
  const { createBridge } = await import('../dsh-plugin/bridge.js');
  const bridge = createBridge({ token: TOKEN, ackTimeoutMs: 40, totalTimeoutMs: 80, heartbeatMs: 1000 });
  const server = await startBridgeServer(bridge);
  t.after(() => {
    bridge.dispose();
    server.close();
  });
  const descriptor = descriptorFor(server);
  const subscriber = await subscribe(server.address().port, 'session-silent', 'D:/repo', () => {});
  t.after(() => subscriber.destroy());
  await waitFor(async () => (await getDshConnectionStatus([descriptor])).connected);
  const result = await sendDshReference([descriptor], 'req-silent', 'D:/repo/a.ts', '@a');
  assert.equal(result.status, 'timeout');
  assert.equal(result.reason, 'timeout');
});
