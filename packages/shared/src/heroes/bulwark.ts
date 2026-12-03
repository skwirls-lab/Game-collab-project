import type { HeroDef } from './types';

/** Tank. Holds ground: a deployable wall, a personal brace and a healing dome. */
export const bulwark: HeroDef = {
  id: 'bulwark',
  role: 'tank',
  display: {
    name: 'Brakka Stonehull',
    tagline: 'A dock foreman who welded a harbour gate into armour',
    look: {
      bulk: 1.45, height: 1.02, legLength: 0.82,
      primary: '#4A5560', secondary: '#2E363E', accent: '#FFC83D', skin: '#C98E6B',
      parts: ['gatePauldrons', 'rivetChest', 'hardHat', 'wristCannon', 'heavyBoots'],
      weapon: 'rivetCannon',
    },
  },
  stats: { health: 450, speed: 5.0, hitboxScale: 1.2 },
  primary: {
    name: 'Rivet Cannon',
    mode: 'auto',
    fireInterval: 1,
    ammo: 6,
    ammoPerShot: 1,
    reloadTime: 1.8,
    primitive: { kind: 'hitscan', rays: 8, spreadDeg: 6, range: 40, critMult: 1, falloff: { start: 8, end: 18, minMult: 0.3 }, onHit: [{ kind: 'damage', amount: 7 }] },
  },
  ability1: {
    name: 'Harbour Gate',
    description: 'Raise a wide wall ahead of you that blocks enemy fire. Your team shoots through it.',
    cooldown: 10,
    primitives: [{ kind: 'barrier', shape: 'wall', width: 5, height: 3, health: 500, duration: 6, distance: 3 }],
  },
  ability2: {
    name: 'Dig In',
    description: 'Brace yourself: take half damage for a few seconds.',
    cooldown: 9,
    primitives: [{ kind: 'selfBuff', effects: [{ kind: 'status', status: 'damageReduction', mag: 0.5, duration: 3 }] }],
  },
  ultimate: {
    name: 'Safe Harbour',
    description: 'A great dome that stops enemy shots at its edge and heals allies inside.',
    cooldown: 0,
    chargeCost: 1600,
    activeTime: 7,
    primitives: [{ kind: 'barrier', shape: 'dome', radius: 6, health: 0, duration: 7, healInside: 30 }],
  },
};
