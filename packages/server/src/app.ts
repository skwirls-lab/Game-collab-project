import { createServer, type IncomingMessage, type Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';

export interface AppOptions {
  /** Origins allowed to open a WebSocket. Empty list allows any origin (local development and tests). */
  allowedOrigins?: string[];
  onConnection?: (socket: WebSocket, request: IncomingMessage) => void;
}

export interface App {
  http: Server;
  wss: WebSocketServer;
  listen(port: number): Promise<number>;
  close(): Promise<void>;
}

export const isOriginAllowed = (origin: string | undefined, allowed: string[]): boolean => {
  if (allowed.length === 0) return true;
  // Non-browser clients (tests, the headless client, health probes) send no Origin header.
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
  } catch {
    return false;
  }
  return allowed.includes(origin);
};

/** HTTP server with a health endpoint and a WebSocket endpoint at /ws. */
export const createApp = (options: AppOptions = {}): App => {
  const allowed = options.allowedOrigins ?? [];
  const http = createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin, allowed)) res.setHeader('Access-Control-Allow-Origin', origin);
    if (req.url === '/healthz' || req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  http.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/ws' || !isOriginAllowed(req.headers.origin, allowed)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.binaryType = 'arraybuffer';
      options.onConnection?.(ws, req);
    });
  });

  return {
    http,
    wss,
    listen: (port) =>
      new Promise((resolve) => {
        http.listen(port, () => {
          const addr = http.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => http.close(() => resolve()));
      }),
  };
};
