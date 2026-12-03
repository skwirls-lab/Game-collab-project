import type { HeroDef } from './types';

/** Tank. A brawler: fists, a leap onto the enemy, a breather and a ground slam. */
export const ravager: HeroDef = {
  id: 'ravager',
  role: 'tank',
  display: {
    name: 'Korrin Maul',
    tagline: 'A shipbreaker who fights with the gauntlets he used to tear hulls apart',
    look: {
      bulk: 1.3, height: 0.98, legLength: 0.9,
      primary: '#B3262E', secondary: '#E9DFC9', accent: '#3B4048', skin: '#A9714F',
      parts: ['gauntlets', 'bandedForearms', 'sharkPauldron', 'ironBoots'],
      weapon: 'breakerFists',
    },
  },
  stats: { health: 400, speed: 5.5, hitboxScale: 1.2 },
  primary: {
    name: 'Breaker Fists',
    mode: 'auto',
    fireInterval: 0.5,
    ammo: 0,
    ammoPerShot: 0,
    reloadTime: 0,
    primitive: { kind: 'melee', range: 3, coneDeg: 60, onHit: [{ kind: 'damage', amount: 40 }] },
  },
  ability1: {
    name: 'Cannonball',
    description: 'Leap to the spot you are looking at and hurt every enemy where you land.',
    cooldown: 7,
    primitives: [{ kind: 'leap', mode: 'toPoint', maxRange: 14, flightTime: 0.7, landing: { radius: 3, effects: [{ kind: 'damage', amount: 50 }] } }],
  },
  ability2: {
    name: 'Catch Breath',
    description: 'Steady yourself and win back a good share of your health over a few seconds.',
    cooldown: 11,
    primitives: [{ kind: 'selfBuff', effects: [{ kind: 'status', status: 'regen', mag: 50, duration: 3 }] }],
  },
  ultimate: {
    name: 'Hull Breaker',
    description: 'Slam the ground: enemies around you are hurt, thrown back and stunned.',
    cooldown: 0,
    chargeCost: 1700,
    // As long as the stun: the slam's own damage does not start paying for the next one.
    activeTime: 1.5,
    primitives: [
      {
        kind: 'areaBuff', radius: 7, affects: 'enemies', includeSelf: false,
        effects: [{ kind: 'damage', amount: 60 }, { kind: 'knockback', speed: 9, up: 5 }, { kind: 'status', status: 'stun', mag: 1, duration: 1.5 }],
      },
    ],
  },
};
