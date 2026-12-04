import type { HeroDef } from './types';

/** Damage. A sniper: a charged rifle, a jump to high ground, a trap and a lance through everything. */
export const longshot: HeroDef = {
  id: 'longshot',
  role: 'damage',
  display: {
    name: 'Sable Finch',
    tagline: 'The harbour lookout who never misses what she watches',
    look: {
      bulk: 0.85, height: 1.06, legLength: 1.15,
      primary: '#5B2A6E', secondary: '#2B1A36', accent: '#C9A24B', skin: '#F0CDB0',
      parts: ['capedCoat', 'brimmedHat', 'tallBoots'],
      weapon: 'spyglassRifle',
    },
  },
  stats: { health: 200, speed: 5.5, hitboxScale: 1 },
  primary: {
    name: 'Longglass',
    mode: 'charge',
    fireInterval: 0.4,
    ammo: 5,
    ammoPerShot: 1,
    reloadTime: 2,
    // 20 damage on a tap, 120 after a full hold of 0.7 s.
    charge: { maxTime: 0.7, minMult: 20 / 120 },
    primitive: { kind: 'hitscan', rays: 1, spreadDeg: 0, range: 100, critMult: 2, onHit: [{ kind: 'damage', amount: 120 }] },
  },
  ability1: {
    name: 'Updraft',
    description: 'Launch yourself straight up to reach high ground or leave a fight.',
    cooldown: 8,
    primitives: [{ kind: 'leap', mode: 'up', upSpeed: 11 }],
  },
  ability2: {
    name: 'Snag Buoy',
    description: 'Drop a trap that arms in a moment, then hurts and slows the first enemy to come near.',
    cooldown: 12,
    primitives: [
      {
        kind: 'mine', range: 10, armTime: 0.5, triggerRadius: 2.5, lifetime: 20, maxActive: 1,
        effects: [{ kind: 'damage', amount: 40 }, { kind: 'status', status: 'slow', mag: 0.5, duration: 2.5 }],
      },
    ],
  },
  ultimate: {
    name: 'Horizon Line',
    description: 'Take aim for a second, then fire a wide lance that passes through every hero and barrier in its way.',
    cooldown: 0,
    chargeCost: 2200,
    castTime: 1,
    castSlow: 0.5,
    primitives: [{ kind: 'hitscan', rays: 1, spreadDeg: 0, range: 60, radius: 0.6, pierce: true, critMult: 1, onHit: [{ kind: 'damage', amount: 250 }] }],
  },
};
