/**
 * Embedded Node.js entry point for the Android host app.
 *
 * The very same TypeScript server from `src/server` (Express-less http + ws,
 * RoomManager, games, locales) is bundled into this file by
 * `scripts/build-mobile.mjs` and runs inside the nodejs-mobile runtime shipped
 * in the APK. Nothing in `src/server` or `src/games` is modified for mobile.
 *
 * The Capacitor launcher page talks to this process through the plugin's
 * `bridge` builtin:
 *   app -> node : party:start { lanIp, port } / party:ping / party:stop
 *   node -> app : party:status { status, port, lanIp, lanUrl, message? }
 *
 * Native Java code (HostService) stops the server when the host ends hosting
 * by writing a unique token into `party-host-command` inside the app's files
 * directory (which is what `app.datadir()` returns on Android).
 */
import fs from 'node:fs';
import path from 'node:path';
import { startServer, type StartedServer } from '../src/server/index';

interface BridgeChannel {
  on(event: string, listener: (...args: unknown[]) => void): void;
  post(event: string, ...args: unknown[]): void;
}

interface BridgeApp {
  datadir(): string;
  on(event: string, listener: (...args: any[]) => void): void;
}

// The `bridge` builtin only exists inside the nodejs-mobile runtime.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const bridge = require('bridge') as { channel: BridgeChannel; app: BridgeApp };
const { channel, app } = bridge;

const DEFAULT_PORT = 3000;
const dataDir = app.datadir();
const stopCommandFile = path.join(dataDir, 'party-host-command');
const statusFile = path.join(dataDir, 'party-host-status.json');

let server: StartedServer | null = null;
let starting: Promise<void> | null = null;
let lastStopToken = readText(stopCommandFile);
// Incremented on every stop request. A start that was waiting for the port
// when a stop arrived closes its server instead of publishing it.
let stopGeneration = 0;

// Keep the Node.js event loop alive for the lifetime of the app process. The
// runtime can only be started once per app launch, so it must stay available
// even while hosting is stopped between sessions.
const keepAlive = setInterval(() => undefined, 60_000);
void keepAlive;

function readText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function writeStatusFile(payload: Record<string, unknown>): void {
  try {
    fs.writeFileSync(statusFile, JSON.stringify({ ...payload, at: Date.now() }));
  } catch {
    // Status file is only a debugging aid.
  }
}

function postStatus(payload: Record<string, unknown>): void {
  try {
    channel.post('party:status', payload);
  } catch (error) {
    console.error('[party-host] failed to post status', error);
  }
}

function sanitizeLanIp(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ip = value.trim();
  if (!ip) return undefined;
  // The QR code and join URLs must never point at loopback or the wildcard.
  if (ip === '127.0.0.1' || ip === 'localhost' || ip === '::1' || ip === '0.0.0.0') return undefined;
  return ip;
}

async function startRequested(rawOptions: unknown): Promise<void> {
  const options = (rawOptions && typeof rawOptions === 'object' ? rawOptions : {}) as {
    lanIp?: unknown;
    port?: unknown;
  };

  // Apply a pending "Stop hosting" command first. Without this, stopping and
  // immediately starting again could reuse a server that is about to close.
  await processStopCommand();

  if (server) {
    postStatus({
      status: 'listening',
      port: server.port,
      lanIp: server.lanIp,
      lanUrl: server.lanUrl,
      reused: true,
    });
    return;
  }
  if (starting) {
    await starting;
    return;
  }

  const lanIp = sanitizeLanIp(options.lanIp);
  const requestedPort =
    typeof options.port === 'number' &&
    Number.isInteger(options.port) &&
    options.port > 0 &&
    options.port < 65536
      ? options.port
      : DEFAULT_PORT;

  if (!lanIp) {
    postStatus({
      status: 'error',
      code: 'NO_LAN_IP',
      message: 'No usable Wi-Fi or hotspot address was provided.',
    });
    return;
  }

  const generation = stopGeneration;
  starting = (async () => {
    try {
      const started = await startServer({
        port: requestedPort,
        lanIp,
        clientDir: path.join(__dirname, 'client'),
        quiet: false,
      });
      if (generation !== stopGeneration) {
        // Hosting was stopped while the server was starting up. Close it
        // straight away instead of leaving an orphaned server running.
        try {
          await started.close();
        } catch {
          // Already closing.
        }
        return;
      }
      server = started;
      writeStatusFile({
        status: 'listening',
        port: started.port,
        lanIp: started.lanIp,
        lanUrl: started.lanUrl,
        pid: process.pid,
      });
      console.log(`[party-host] listening at ${started.lanUrl} (host UI: http://127.0.0.1:${started.port})`);
      postStatus({
        status: 'listening',
        port: started.port,
        lanIp: started.lanIp,
        lanUrl: started.lanUrl,
      });
    } catch (error) {
      if (generation !== stopGeneration) {
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error('[party-host] failed to start server', error);
      writeStatusFile({ status: 'error', message });
      postStatus({ status: 'error', code: 'START_FAILED', message });
    } finally {
      starting = null;
    }
  })();
  await starting;
}

async function stopRequested(): Promise<void> {
  stopGeneration += 1;
  const pending = starting;
  const current = server;
  server = null;
  if (current) {
    try {
      await current.close();
      console.log('[party-host] server stopped');
    } catch (error) {
      console.error('[party-host] error while stopping server', error);
    }
  }
  if (pending) {
    // Let an in-flight start observe the new generation and close its server
    // (or finish failing) before reporting the stop as complete.
    try {
      await pending;
    } catch {
      // Start errors are reported by startRequested itself.
    }
  }
  writeStatusFile({ status: 'stopped' });
  postStatus({ status: 'stopped' });
}

async function processStopCommand(): Promise<void> {
  const token = readText(stopCommandFile);
  if (token && token !== lastStopToken) {
    lastStopToken = token;
    await stopRequested();
  }
}

function checkStopCommand(): void {
  void processStopCommand();
}

function currentStatus(): Record<string, unknown> {
  if (server) {
    return {
      status: 'listening',
      port: server.port,
      lanIp: server.lanIp,
      lanUrl: server.lanUrl,
    };
  }
  return { status: 'stopped' };
}

channel.on('party:start', (options) => {
  void startRequested(options);
});

channel.on('party:ping', () => {
  postStatus(currentStatus());
});

channel.on('party:stop', () => {
  void stopRequested();
});

// The Android foreground service keeps Node alive in the background; release
// the pause lock immediately so nothing waits on us.
app.on('pause', (lock: { release(): void }) => {
  try {
    lock.release();
  } catch {
    // ignore
  }
});

try {
  fs.watchFile(stopCommandFile, { interval: 250 }, checkStopCommand);
} catch (error) {
  console.warn('[party-host] stop-command watcher unavailable', error);
}
