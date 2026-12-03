import type { HeroDef } from './types';

/** Support. Weakens enemies and lifts allies: a short beam, a healing hum, a field of discord and a rally. */
export const hexer: HeroDef = {
  id: 'hexer',
  role: 'support',
  display: {
    name: 'Thistle Marrow',
    tagline: 'A shard-singer who tunes Lumen with her voice',
    look: {
      bulk: 0.8, height: 0.94, legLength: 0.95,
      primary: '#D63FA6', secondary: '#12494F', accent: '#9CF2FF', skin: '#8D5B45',
      parts: ['robes', 'chimes', 'tuningFork', 'slippers'],
      weapon: 'shardFocus',
    },
  },
  stats: { health: 200, speed: 5.5, hitboxScale: 1 },
  primary: {
    name: 'Shard Song',
    mode: 'beam',
    fireInterval: 0,
    ammo: 100,
    ammoPerShot: 20,
    reloadTime: 1.5,
    primitive: { kind: 'beam', range: 16, radius: 0.15, onHit: [{ kind: 'damage', amount: 90 }] },
  },
  ability1: {
    name: 'Hum',
    description: 'Set a healing note on the ally you are looking at for a few seconds. With nobody in view, it settles on you.',
    cooldown: 8,
    primitives: [{ kind: 'allyBuff', range: 20, effects: [{ kind: 'status', status: 'regen', mag: 55, duration: 5 }] }],
  },
  ability2: {
    name: 'Discord',
    description: 'Sour the ground at the spot you are looking at: enemies inside are slowed and take more damage.',
    cooldown: 10,
    primitives: [
      {
        kind: 'zone', radius: 5, duration: 6, placement: 'groundPoint', range: 20, affects: 'enemies',
        effects: [{ kind: 'status', status: 'slow', mag: 0.3, duration: 0 }, { kind: 'status', status: 'vulnerable', mag: 0.35, duration: 0 }],
      },
    ],
  },
  ultimate: {
    name: 'Crescendo',
    description: 'You and every ally close by hit harder and run faster for a while.',
    cooldown: 0,
    chargeCost: 2600,
    activeTime: 8,
    primitives: [
      {
        kind: 'areaBuff', radius: 10, affects: 'allies', includeSelf: true,
        effects: [{ kind: 'status', status: 'damageBoost', mag: 0.3, duration: 8 }, { kind: 'status', status: 'haste', mag: 0.25, duration: 8 }],
      },
    ],
  },
};
