import { randomInt } from 'node:crypto';
import { initPhysics } from '@game/shared';
import type { WebSocket } from 'ws';
import { createApp } from './app';
import { RoomManager } from './room/manager';

const port = Number(process.env.PORT ?? 8080);
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const main = async (): Promise<void> => {
  await initPhysics();
  const manager = new RoomManager({
    defaultMode: 'control',
    now: () => performance.now(),
    random: () => randomInt(0, 2 ** 31) / 2 ** 31,
  });

  const app = createApp({
    allowedOrigins,
    onConnection: (socket: WebSocket) => {
      const handlers = manager.connect({
        send: (data) => {
          if (socket.readyState === socket.OPEN) socket.send(data, { binary: true });
        },
        close: (reason) => socket.close(1000, reason?.slice(0, 100)),
      });
      socket.on('message', (data) => {
        if (data instanceof ArrayBuffer) handlers.onMessage(new Uint8Array(data));
        else if (Buffer.isBuffer(data)) handlers.onMessage(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      });
      socket.on('close', handlers.onClose);
      socket.on('error', () => socket.terminate());
    },
  });

  manager.start();
  const p = await app.listen(port);
  console.log(`[server] listening on :${p}`);

  const shutdown = (): void => {
    // Tell every client why it is being disconnected before the sockets go away.
    manager.shutdown('server restarting');
    app.close().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
