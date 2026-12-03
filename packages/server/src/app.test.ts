import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp, isOriginAllowed, type App } from './app';

let app: App | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('server bootstrap', () => {
  it('answers the health check', async () => {
    app = createApp();
    const port = await app.listen(0);
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await fetch(`http://127.0.0.1:${port}/nope`)).status).toBe(404);
  });

  it('accepts a WebSocket on /ws and hands it to the connection handler', async () => {
    app = createApp({ onConnection: (s) => s.on('message', (d) => s.send(d, { binary: true })) });
    const port = await app.listen(0);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const echoed = await new Promise<Buffer>((resolve, reject) => {
      ws.on('open', () => ws.send(new Uint8Array([1, 2, 3])));
      ws.on('message', (d) => resolve(d as Buffer));
      ws.on('error', reject);
    });
    expect([...echoed]).toEqual([1, 2, 3]);
    ws.close();
  });

  it('rejects other paths and disallowed origins', async () => {
    app = createApp({ allowedOrigins: ['https://game.example'] });
    const port = await app.listen(0);
    const fails = (url: string, origin?: string) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(url, origin ? { origin } : {});
        ws.on('open', () => (ws.close(), resolve(false)));
        ws.on('error', () => resolve(true));
      });
    expect(await fails(`ws://127.0.0.1:${port}/other`)).toBe(true);
    expect(await fails(`ws://127.0.0.1:${port}/ws`, 'https://evil.example')).toBe(true);
    expect(await fails(`ws://127.0.0.1:${port}/ws`, 'https://game.example')).toBe(false);
  });

  it('origin rules', () => {
    expect(isOriginAllowed('https://a.example', [])).toBe(true);
    expect(isOriginAllowed(undefined, ['https://a.example'])).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', ['https://a.example'])).toBe(true);
    expect(isOriginAllowed('not a url', ['https://a.example'])).toBe(false);
  });
});
