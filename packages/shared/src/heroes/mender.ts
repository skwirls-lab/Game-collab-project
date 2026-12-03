import type { HeroDef } from './types';

/** Support. Heals with the same bolts that harm, bursts healing nearby and shields one ally. */
export const mender: HeroDef = {
  id: 'mender',
  role: 'support',
  display: {
    name: 'Odalys Wren',
    tagline: 'A lighthouse medic who bottles Lumen light to heal',
    look: {
      bulk: 0.84, height: 0.97, legLength: 1.0,
      primary: '#7FE3C0', secondary: '#F4EBD6', accent: '#C9A24B', skin: '#B9805E',
      parts: ['longCoat', 'lanternPack', 'hood', 'softBoots'],
      weapon: 'lanternLauncher',
    },
  },
  stats: { health: 200, speed: 5.5, hitboxScale: 1 },
  primary: {
    name: 'Lantern Bolt',
    mode: 'auto',
    fireInterval: 0.5,
    ammo: 12,
    ammoPerShot: 1,
    reloadTime: 1.5,
    primitive: {
      kind: 'projectile', speed: 45, gravity: 0, radius: 0.25, lifetime: 2,
      onHitEnemy: [{ kind: 'damage', amount: 45 }],
      onHitAlly: [{ kind: 'heal', amount: 50 }],
    },
  },
  ability1: {
    name: 'Flare Up',
    description: 'A burst of light heals you and every ally close by.',
    cooldown: 10,
    primitives: [{ kind: 'areaBuff', radius: 7, affects: 'allies', includeSelf: true, effects: [{ kind: 'heal', amount: 70 }] }],
  },
  ability2: {
    name: 'Glass Coat',
    description: 'Wrap the ally you are looking at in extra health for a few seconds. With nobody in view, it wraps you.',
    cooldown: 9,
    primitives: [{ kind: 'allyBuff', range: 20, effects: [{ kind: 'bonusHealth', amount: 75, duration: 5 }] }],
  },
  ultimate: {
    name: 'Guiding Light',
    description: 'Flood the ground around you with light that rapidly heals allies standing in it.',
    cooldown: 0,
    chargeCost: 1700,
    activeTime: 6,
    primitives: [{ kind: 'zone', radius: 8, duration: 6, placement: 'self', affects: 'allies', effects: [{ kind: 'heal', amount: 90 }] }],
  },
};
