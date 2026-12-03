import type { HeroDef } from './types';

/** Damage. Fast and direct: an accurate carbine, a dash, a grenade and a burst of speed. */
export const skirmisher: HeroDef = {
  id: 'skirmisher',
  role: 'damage',
  display: {
    name: 'Pip Quickwater',
    tagline: 'The fastest courier in Brightwater, now running jobs with a carbine',
    look: {
      bulk: 0.88, height: 1.0, legLength: 1.12,
      primary: '#22305C', secondary: '#F2F2F2', accent: '#E8423B', skin: '#E0AC88',
      parts: ['scarf', 'satchel', 'goggles', 'runnerBoots'],
      weapon: 'carbine',
    },
  },
  stats: { health: 200, speed: 5.5, hitboxScale: 1 },
  primary: {
    name: 'Courier Carbine',
    mode: 'auto',
    // 7 ticks: 8.6 shots a second, the nearest whole-tick rate to the design's 9.
    fireInterval: 7 / 60,
    ammo: 30,
    ammoPerShot: 1,
    reloadTime: 1.5,
    primitive: { kind: 'hitscan', rays: 1, spreadDeg: 0.5, range: 80, critMult: 2, falloff: { start: 25, end: 45, minMult: 0.5 }, onHit: [{ kind: 'damage', amount: 18 }] },
  },
  ability1: {
    name: 'Shortcut',
    description: 'Dash a short way in the direction you are moving.',
    cooldown: 6,
    primitives: [{ kind: 'dash', distance: 7, duration: 0.2, direction: 'move' }],
  },
  ability2: {
    name: 'Special Delivery',
    description: 'Lob a parcel that bursts on an enemy or after a moment. Mind your own toes.',
    cooldown: 10,
    primitives: [
      {
        kind: 'projectile', speed: 18, gravity: 14, radius: 0.22, lifetime: 1.2, loftDeg: 8, bounce: 0.4, explodeOnExpire: true,
        onHitEnemy: [],
        splash: { radius: 4, effects: [{ kind: 'damage', amount: 90 }], selfMult: 0.5 },
      },
    ],
  },
  ultimate: {
    name: 'Rush Hour',
    description: 'For a few seconds: fire faster, run faster and never reload.',
    cooldown: 0,
    chargeCost: 2600,
    activeTime: 8,
    primitives: [
      {
        kind: 'selfBuff',
        effects: [
          { kind: 'status', status: 'rapidFire', mag: 0.4, duration: 8 },
          { kind: 'status', status: 'haste', mag: 0.25, duration: 8 },
          { kind: 'status', status: 'freeAmmo', mag: 1, duration: 8 },
        ],
      },
    ],
  },
};
