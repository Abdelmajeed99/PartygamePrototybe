import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomManager, type Peer } from './room';
import { getLanIp } from './lan';
import { createStaticHandler } from './static';

export interface StartedServer {
  port: number;
  lanIp: string;
  lanUrl: string;
  manager: RoomManager;
  server: http.Server;
  close(): Promise<void>;
}

export interface StartOptions {
  port?: number;
  /** Override the advertised LAN host/IP (useful for tests). */
  lanIp?: string;
  /** Directory containing the built client (index.html + assets). */
  clientDir?: string;
  quiet?: boolean;
}

const DEFAULT_CLIENT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/client',
);

export function startServer(options: StartOptions = {}): Promise<StartedServer> {
  const port = options.port ?? 3000;
  const lanIp = options.lanIp ?? getLanIp();
  const clientDir = options.clientDir ?? DEFAULT_CLIENT_DIR;
  let manager!: RoomManager;
  const serveStatic = createStaticHandler(clientDir);

  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok');
      return;
    }
    if (pathname === '/ws') {
      res.writeHead(426, { Upgrade: 'websocket', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upgrade Required');
      return;
    }
    serveStatic(req, res);
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
  const sockets = new Map<WebSocket, { alive: boolean }>();

  wss.on('connection', (ws: WebSocket) => {
    const peer: Peer = {
      send(message) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
      },
      close(code, reason) {
        try {
          ws.close(code, reason);
        } catch {
          // socket already closing
        }
      },
    };

    const state = { alive: true };
    sockets.set(ws, state);
    ws.on('pong', () => {
      state.alive = true;
    });

    ws.on('message', (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        peer.send({ type: 'error', code: 'BAD_MESSAGE', message: 'Malformed message.' });
        return;
      }
      manager.handleMessage(peer, parsed);
    });
    ws.on('close', () => {
      sockets.delete(ws);
      manager.onDisconnect(peer);
    });
    ws.on('error', () => {
      // 'close' follows; nothing else to do.
    });
  });

  // Drop dead phone sockets so seats show as disconnected instead of lingering.
  const interval = setInterval(() => {
    for (const [ws, state] of sockets) {
      if (!state.alive) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
  }, 30_000);
  interval.unref?.();

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      const lanUrl = `http://${lanIp}:${actualPort}`;
      manager = new RoomManager({ lanUrl });
      if (!options.quiet) {
        console.log('');
        console.log('  Party Platform is running');
        console.log(`  Local:  http://localhost:${actualPort}`);
        console.log(`  LAN:    ${lanUrl}`);
        console.log('  Host opens this page; phones scan the QR shown on the host screen.');
        console.log('  Press Ctrl+C to stop.');
        console.log('');
      }
      resolve({
        port: actualPort,
        lanIp,
        lanUrl,
        manager,
        server,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(interval);
            for (const ws of sockets.keys()) ws.terminate();
            wss.close(() => {
              server.close(() => {
                manager.dispose();
                done();
              });
              server.closeAllConnections();
            });
          }),
      });
    });
  });
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const envPort = Number(process.env.PORT);
  const port = Number.isInteger(envPort) && envPort > 0 ? envPort : 3000;
  startServer({ port }).catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
  });
}
