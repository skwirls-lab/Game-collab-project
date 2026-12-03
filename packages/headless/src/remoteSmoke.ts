/**
 * Smoke test against a deployed build.
 *   npx tsx packages/headless/src/remoteSmoke.ts <client url> <server url>
 * Checks that the hosted page is served, then joins a room over a real WebSocket with the real
 * client core and holds the connection for ten seconds of snapshots.
 */
import { WebSocket } from 'ws';
import { NetClient } from '@game/client/core/netClient';
import { createEnv, initPhysics, testArena } from '@game/shared';

const [clientUrl, serverUrl] = process.argv.slice(2);
if (!clientUrl || !serverUrl) {
  console.error('usage: remoteSmoke <client url> <server url>');
  process.exit(2);
}

const fail = (message: string): never => {
  console.error(`SMOKE FAILED: ${message}`);
  process.exit(1);
};

const main = async (): Promise<void> => {
  const page = await fetch(clientUrl);
  if (!page.ok) fail(`client page returned ${page.status}`);
  const html = await page.text();
  if (!html.includes('id="game"')) fail('client page does not look like the game');
  console.log(`client ok (${html.length} bytes)`);

  const health = await fetch(`${serverUrl.replace(/\/+$/, '')}/health`);
  if (!health.ok) fail(`server health check returned ${health.status}`);
  console.log('server health ok');

  await initPhysics();
  const env = createEnv(testArena);
  const wsUrl = `${serverUrl.replace(/\/+$/, '').replace(/^http/, 'ws')}/ws`;
  const origin = new URL(clientUrl).origin;
  const ws = new WebSocket(wsUrl, { origin });
  ws.binaryType = 'arraybuffer';
  const net = new NetClient({
    env,
    name: 'smoke',
    room: '',
    mode: 'free',
    send: (data) => ws.readyState === WebSocket.OPEN && ws.send(data),
    sampleInput: (tick) => ({ moveX: 0, moveZ: 1, yaw: tick * 0.01, pitch: 0, buttons: 0 }),
  });
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve());
    ws.on('error', reject);
    ws.on('unexpected-response', (_req, res) => reject(new Error(`websocket upgrade refused: ${res.statusCode}`)));
  }).catch((e) => fail(String(e)));
  ws.on('message', (data) => net.receive(new Uint8Array(data as ArrayBuffer), performance.now()));
  let closed = false;
  ws.on('close', () => (closed = true));

  net.start(performance.now());
  const timer = setInterval(() => net.update(performance.now()), 5);
  const started = performance.now();
  await new Promise((r) => setTimeout(r, 10_000));
  clearInterval(timer);
  const seconds = (performance.now() - started) / 1000;
  ws.close();

  const m = net.metrics;
  console.log(`state ${net.state}, room ${net.roomCode}, ping ${m.rttMs.toFixed(0)} ms, snapshots ${m.snapshots} (${(m.snapshots / seconds).toFixed(1)}/s), last prediction error ${(m.lastError * 100).toFixed(2)} cm, input margin ${m.inputMargin}`);
  if (net.state !== 'joined') fail(`did not join (state ${net.state} ${net.rejectReason})`);
  if (closed) fail('connection closed during the test');
  if (m.snapshots < 240) fail(`too few snapshots: ${m.snapshots}`);
  if (!net.predicted) fail('never received own state');
  const moved = Math.hypot(net.predicted!.pos.x + 20, net.predicted!.pos.z);
  if (moved < 0.5 && Math.hypot(net.predicted!.pos.x - 20, net.predicted!.pos.z) < 0.5) fail('player did not move');
  console.log('SMOKE OK');
  process.exit(0);
};

main().catch((e) => fail(String(e?.stack ?? e)));
