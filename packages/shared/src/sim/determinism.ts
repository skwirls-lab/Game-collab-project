import { hash32, Prng } from '../math/prng';
import type { MapDef } from '../maps/types';
import { stepWorld } from './step';
import { Btn, newPlayerState, type InputCmd } from './types';
import { createEnv, newWorld } from './world';

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
const mix = (h: number, v: number): number => {
  f64[0] = v;
  return hash32((hash32(h ^ u32[0]!) + u32[1]!) | 0);
};

/**
 * Run a scripted session with pseudo-random inputs and return a hash of the final state bits.
 * The same hash must come out in Node and in every browser; a difference means the simulation
 * is not deterministic across platforms and prediction would drift.
 */
export const runDeterminismScript = (map: MapDef, seed: number, ticks: number, playerCount = 4): string => {
  const env = createEnv(map);
  const w = newWorld();
  const rng = new Prng(seed);
  const cmds: InputCmd[] = [];
  for (let i = 0; i < playerCount; i++) {
    const p = newPlayerState(i, i % 2);
    const s = map.spawns[i % map.spawns.length]!;
    p.pos = { ...s.pos };
    p.yaw = s.yaw;
    w.players.push(p);
    cmds.push({ tick: 0, moveX: 0, moveZ: 1, yaw: s.yaw, pitch: 0, buttons: 0, viewTick: 0 });
  }
  let h = 0x12345678;
  for (let t = 0; t < ticks; t++) {
    for (const c of cmds) {
      if (rng.next() < 0.05) {
        c.moveX = Math.round(rng.range(-1, 1) * 127) / 127;
        c.moveZ = Math.round(rng.range(-1, 1) * 127) / 127;
      }
      if (rng.next() < 0.1) c.yaw += rng.range(-0.6, 0.6);
      c.pitch = rng.range(-1, 1);
      c.buttons = rng.next() < 0.03 ? Btn.Jump : 0;
    }
    stepWorld(w, env, (id) => cmds[id]!);
    if (t % 30 === 0 || t === ticks - 1) {
      for (const p of w.players) {
        h = mix(h, p.pos.x);
        h = mix(h, p.pos.y);
        h = mix(h, p.pos.z);
        h = mix(h, p.vel.x);
        h = mix(h, p.vel.y);
        h = mix(h, p.vel.z);
        h = mix(h, p.grounded ? 1 : 0);
      }
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
};
