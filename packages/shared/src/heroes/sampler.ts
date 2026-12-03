import type { HeroDef } from './types';

/**
 * A fixture hero that uses one primitive of every kind. It exists to prove that a hero is data
 * only: nothing outside this file knows about it except its line in the registry. Engine tests and
 * the browser test for presentation hooks use it; it is never offered in hero select.
 */
export const sampler: HeroDef = {
  id: 'sampler',
  role: 'support',
  display: {
    name: 'Sampler',
    tagline: 'One of everything',
    look: { bulk: 1, height: 1, legLength: 1, primary: '#5b6b7a', secondary: '#d9c7a0', accent: '#5ce1ff', skin: '#d9a07a', parts: [], weapon: 'carbine' },
  },
  stats: { health: 250, speed: 5.5, hitboxScale: 1 },
  primary: {
    name: 'Sample Beam',
    mode: 'beam',
    fireInterval: 0,
    ammo: 100,
    ammoPerShot: 25,
    reloadTime: 1,
    primitive: { kind: 'beam', range: 12, radius: 0.15, onHit: [{ kind: 'damage', amount: 60 }] },
  },
  ability1: {
    name: 'Lunge',
    description: 'Dash forward, strike what is in reach and brace.',
    cooldown: 3,
    primitives: [
      { kind: 'dash', distance: 5, duration: 0.2, direction: 'aim' },
      { kind: 'melee', range: 3, coneDeg: 90, onHit: [{ kind: 'damage', amount: 30 }] },
      { kind: 'selfBuff', effects: [{ kind: 'status', status: 'damageReduction', mag: 0.4, duration: 2 }] },
    ],
  },
  ability2: {
    name: 'Volley',
    description: 'A shot, a bolt and a trap at once.',
    cooldown: 4,
    primitives: [
      { kind: 'hitscan', rays: 3, spreadDeg: 2, range: 40, critMult: 2, falloff: { start: 10, end: 30, minMult: 0.5 }, onHit: [{ kind: 'damage', amount: 10 }] },
      { kind: 'projectile', speed: 25, gravity: 6, radius: 0.2, lifetime: 2, onHitEnemy: [{ kind: 'damage', amount: 20 }], splash: { radius: 3, effects: [{ kind: 'damage', amount: 30 }], selfMult: 0 } },
      { kind: 'mine', range: 8, armTime: 0.5, triggerRadius: 2, lifetime: 10, maxActive: 2, effects: [{ kind: 'damage', amount: 25 }, { kind: 'status', status: 'slow', mag: 0.4, duration: 2 }] },
    ],
  },
  ultimate: {
    name: 'Everything',
    description: 'Leap up behind a wall and rally everyone nearby.',
    cooldown: 0,
    chargeCost: 20,
    activeTime: 4,
    castTime: 0.25,
    primitives: [
      { kind: 'leap', mode: 'up', upSpeed: 8, landing: { radius: 3, effects: [{ kind: 'damage', amount: 15 }, { kind: 'knockback', speed: 6, up: 4 }] } },
      { kind: 'barrier', shape: 'wall', width: 4, height: 3, health: 200, duration: 4, distance: 3 },
      { kind: 'zone', radius: 4, duration: 4, placement: 'self', affects: 'allies', effects: [{ kind: 'heal', amount: 20 }] },
      { kind: 'areaBuff', radius: 6, affects: 'allies', includeSelf: true, effects: [{ kind: 'status', status: 'haste', mag: 0.2, duration: 4 }] },
      { kind: 'allyBuff', range: 15, effects: [{ kind: 'bonusHealth', amount: 50, duration: 4 }] },
    ],
  },
};
