import { hash32, Prng } from '../math/prng';
import type { MapDef } from '../maps/types';
import { spawnPlayer } from './combat';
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
 * Run a scripted session with pseudo-random inputs (movement, weapons and every ability of the
 * test heroes) and return a hash of the state bits.
 * The same hash must come out in Node and in every browser; a difference means the simulation
 * is not deterministic across platforms and prediction would drift.
 */
export const runDeterminismScript = (map: MapDef, seed: number, ticks: number, playerCount = 4): string => {
  const env = createEnv(map);
  const w = newWorld();
  const rng = new Prng(seed);
  const cmds: InputCmd[] = [];
  for (let i = 0; i < playerCount; i++) {
    // Alternate the two engine test heroes, which between them use every primitive.
    const p = newPlayerState(i, i % 2, (i >> 1) % 2);
    spawnPlayer({ w, env, rewind: null }, p);
    // Start in the open, close together, so abilities have targets.
    p.pos = { x: -6 + i * 4, y: 0, z: 20 + (i % 2) * 4 };
    p.statuses = [];
    p.ult = 15;
    w.players.push(p);
    cmds.push({ tick: 0, moveX: 0, moveZ: 1, yaw: p.yaw, pitch: 0, buttons: 0, viewTick: 0 });
  }
  let h = 0x12345678;
  for (let t = 0; t < ticks; t++) {
    for (const c of cmds) {
      if (rng.next() < 0.05) {
        c.moveX = Math.round(rng.range(-1, 1) * 127) / 127;
        c.moveZ = Math.round(rng.range(-1, 1) * 127) / 127;
      }
      if (rng.next() < 0.1) c.yaw += rng.range(-0.6, 0.6);
      c.pitch = rng.range(-0.6, 0.4);
      c.buttons = rng.next() < 0.03 ? Btn.Jump : 0;
      if (rng.next() < 0.6) c.buttons |= Btn.Primary;
      if (rng.next() < 0.02) c.buttons |= Btn.Ability1;
      if (rng.next() < 0.02) c.buttons |= Btn.Ability2;
      if (rng.next() < 0.02) c.buttons |= Btn.Ultimate;
      if (rng.next() < 0.01) c.buttons |= Btn.Reload;
    }
    stepWorld(w, env, (id) => cmds[id]!);
    w.events.length = 0;
    if (t % 30 === 0 || t === ticks - 1) {
      for (const p of w.players) {
        h = mix(h, p.pos.x);
        h = mix(h, p.pos.y);
        h = mix(h, p.pos.z);
        h = mix(h, p.vel.x);
        h = mix(h, p.vel.y);
        h = mix(h, p.vel.z);
        h = mix(h, p.grounded ? 1 : 0);
        h = mix(h, p.health);
        h = mix(h, p.bonusHealth);
        h = mix(h, p.ammo);
        h = mix(h, p.ult);
        h = mix(h, p.shotSeq);
        h = mix(h, p.statuses.length);
      }
      for (const e of w.entities) {
        h = mix(h, e.pos.x);
        h = mix(h, e.pos.y);
        h = mix(h, e.pos.z);
        h = mix(h, e.hp);
      }
      h = mix(h, w.entities.length);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
};
