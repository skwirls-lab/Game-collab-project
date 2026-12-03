import type { HeroDef } from './types';

/** A plain test hero used by engine tests and the netcode harness. Not selectable in matches. */
export const trainee: HeroDef = {
  id: 'trainee',
  role: 'damage',
  display: {
    name: 'Trainee',
    tagline: 'Engine test dummy',
    look: { bulk: 1, height: 1, legLength: 1, primary: '#8a8f98', secondary: '#c9ced6', accent: '#ffc83d', skin: '#d9a07a', parts: [], weapon: 'carbine' },
  },
  stats: { health: 200, speed: 5.5, hitboxScale: 1 },
  primary: {
    name: 'Test Rifle',
    mode: 'auto',
    fireInterval: 0.1,
    ammo: 30,
    ammoPerShot: 1,
    reloadTime: 1.5,
    primitive: { kind: 'hitscan', rays: 1, spreadDeg: 0, range: 100, critMult: 2, onHit: [{ kind: 'damage', amount: 20 }] },
  },
  ability1: { name: 'Test Dash', description: 'Dash forward.', cooldown: 6, primitives: [{ kind: 'dash', distance: 7, duration: 0.2, direction: 'move' }] },
  ability2: { name: 'Test Vault', description: 'Jump high.', cooldown: 8, primitives: [{ kind: 'leap', mode: 'up', upSpeed: 11 }] },
  ultimate: {
    name: 'Test Overdrive',
    description: 'Move faster.',
    cooldown: 0,
    chargeCost: 1000,
    activeTime: 8,
    primitives: [{ kind: 'selfBuff', effects: [{ kind: 'status', status: 'haste', mag: 0.25, duration: 8 }] }],
  },
};
