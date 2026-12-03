import { createApp } from './app';

const port = Number(process.env.PORT ?? 8080);
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const app = createApp({
  allowedOrigins,
  onConnection: (socket) => {
    socket.on('message', (data) => socket.send(data, { binary: true }));
  },
});

app.listen(port).then((p) => console.log(`[server] listening on :${p}`));

const shutdown = (): void => {
  app.close().then(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
