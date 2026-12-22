import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ROUTES, createBridge } from './bridge.js';

export const inject = ['webServer'];

const LOCK_DIR = path.join(os.homedir(), '.dsh', 'ide');
const DESCRIPTOR_VERSION = 1;

function descriptorPath(pid) {
  return path.join(LOCK_DIR, `dsh-${pid}.json`);
}

function writeDescriptor(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, filePath);
}

function removeOwnDescriptor(filePath, token) {
  try {
    const current = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (current?.token !== token) return;
    fs.unlinkSync(filePath);
  } catch {
    // Already removed, replaced, or unreadable. Never remove another activation's file.
  }
}

/**
 * Host half of Agent Bridge for DSH. It registers a small authenticated HTTP
 * surface on DSH's own web server, advertises it to the VS Code extension, and
 * waits for a concrete browser-side insertion acknowledgement.
 */
export function apply(ctx) {
  const token = randomBytes(32).toString('hex');
  const activeBridge = createBridge({ token });
  const startedAt = Date.now();

  ctx.effect(() => {
    const disposers = [];
    let descriptorFile;
    const onExit = () => {
      if (descriptorFile) removeOwnDescriptor(descriptorFile, token);
    };

    try {
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTES.health,
        auth: 'anonymous',
        handler: (req, res) => activeBridge.handleHealthRequest(req, res)
      }));
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTES.notify,
        auth: 'anonymous',
        handler: (req, res) => activeBridge.handleNotifyRequest(req, res)
      }));
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTES.events,
        auth: 'required',
        handler: (req, res) => activeBridge.handleEventsRequest(req, res)
      }));
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTES.ack,
        auth: 'required',
        handler: (req, res) => activeBridge.handleAckRequest(req, res)
      }));
      disposers.push(ctx.webServer.register({
        kind: 'exact',
        path: ROUTES.presence,
        auth: 'required',
        handler: (req, res) => activeBridge.handlePresenceRequest(req, res)
      }));

      const origin = ctx.webServer.getOrigin();
      descriptorFile = descriptorPath(process.pid);
      writeDescriptor(descriptorFile, {
        version: DESCRIPTOR_VERSION,
        pid: process.pid,
        origin,
        token,
        startedAt
      });
      process.once('exit', onExit);
    } catch (error) {
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          // Continue releasing the other registrations.
        }
      }
      activeBridge.dispose();
      throw error;
    }

    return () => {
      process.off('exit', onExit);
      activeBridge.dispose();
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          // Keep releasing the remaining routes and the discovery file.
        }
      }
      if (descriptorFile) removeOwnDescriptor(descriptorFile, token);
    };
  });
}
