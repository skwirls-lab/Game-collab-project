import { initPhysics } from '@game/shared';
import { parseParams } from './app/params';
import { Game } from './game';

const boot = async (): Promise<void> => {
  await initPhysics();
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const ui = document.getElementById('ui') as HTMLDivElement;
  new Game(canvas, ui, parseParams(location.search));
};

boot().catch((e) => {
  console.error(e);
  const el = document.createElement('pre');
  el.style.cssText = 'position:fixed;inset:0;margin:0;padding:24px;background:#200;color:#fdd;white-space:pre-wrap';
  el.textContent = `The game failed to start.\n\n${e?.stack ?? e}`;
  document.body.appendChild(el);
});
