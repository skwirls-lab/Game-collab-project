import * as THREE from 'three';
import type { HeroLook } from '@game/shared';
import { Assembler, BONES, proportions, type Proportions } from './rig';

/**
 * Builds a hero's body from its `look` data: a shared humanoid, then the named accessory pieces
 * and the weapon. A piece the builder does not know is skipped, so new hero data never breaks it.
 */
const E = (x: number, y = 0, z = 0): THREE.Euler => new THREE.Euler(x, y, z);
const shade = (c: THREE.ColorRepresentation, f: number): THREE.Color => new THREE.Color(c).multiplyScalar(f);
const DARK = 0x1c2030;
const STEEL = 0x8b95a3;
const LUMEN = 0x9ff5ff;

export interface BuildCtx {
  a: Assembler;
  p: Proportions;
  look: HeroLook;
  has: (part: string) => boolean;
}
type Piece = (c: BuildCtx) => void;

const body: Piece = ({ a, p, look, has }) => {
  const B = p.bulk;
  const w = 0.6 + 0.4 * B; // width multiplier, gentler than bulk
  const j = p.joints;
  const cloth = look.primary, pants = has('longCoat') || has('robes') ? shade(look.primary, 0.7) : look.secondary === '#F2F2F2' || look.secondary === '#F4EBD6' ? shade(look.primary, 0.75) : look.secondary;
  // Trunk: hips, waist, ribcage, shoulders.
  a.ball('pelvis', { x: 0, y: p.hipY + 0.02, z: 0 }, { x: 0.165 * w, y: 0.12, z: 0.125 * w }, pants);
  a.limb('spine', { x: 0, y: p.hipY + 0.06, z: 0 }, { x: 0, y: p.chestY, z: -0.005 }, 0.135 * w, 0.15 * w, cloth);
  a.ball('chest', { x: 0, y: p.chestY + (p.shoulderY - p.chestY) * 0.45, z: -0.01 }, { x: 0.21 * w + 0.03 * (B - 1), y: (p.shoulderY - p.chestY) * 0.72 + 0.05, z: 0.145 * w }, cloth);
  a.ring('pelvis', { x: 0, y: p.hipY + 0.1, z: 0 }, 0.145 * w, 0.022, DARK);
  a.box('pelvis', { x: 0, y: p.hipY + 0.1, z: -0.14 * w }, { x: 0.06, y: 0.05, z: 0.02 }, look.accent, { round: 0.01 });
  // Neck and head.
  a.limb('chest', { x: 0, y: p.shoulderY + 0.01, z: 0 }, { x: 0, y: p.neckY + 0.04, z: -0.005 }, 0.05 * w, 0.045, look.skin);
  a.ball('head', { x: 0, y: p.headY, z: 0 }, { x: 0.118, y: 0.135, z: 0.125 }, look.skin);
  a.ball('head', { x: 0, y: p.headY - 0.07, z: -0.02 }, { x: 0.095, y: 0.075, z: 0.1 }, look.skin);
  // Face: eyes with brows, a nose, a mouth line. Drawn bold so they read at a distance.
  for (const s of [-1, 1]) {
    a.ball('head', { x: 0.045 * s, y: p.headY + 0.005, z: -0.112 }, { x: 0.026, y: 0.03, z: 0.012 }, 0xffffff);
    a.ball('head', { x: 0.047 * s, y: p.headY + 0.002, z: -0.121 }, { x: 0.013, y: 0.019, z: 0.008 }, DARK);
    a.box('head', { x: 0.046 * s, y: p.headY + 0.047, z: -0.115 }, { x: 0.05, y: 0.014, z: 0.014 }, shade(look.skin, 0.35), { rot: E(0, 0, -0.18 * s), round: 0.005 });
    a.ball('head', { x: 0.118 * s, y: p.headY - 0.01, z: 0.005 }, { x: 0.018, y: 0.032, z: 0.024 }, look.skin);
  }
  a.ball('head', { x: 0, y: p.headY - 0.03, z: -0.128 }, { x: 0.016, y: 0.022, z: 0.02 }, shade(look.skin, 0.9));
  a.box('head', { x: 0, y: p.headY - 0.075, z: -0.108 }, { x: 0.045, y: 0.008, z: 0.012 }, shade(look.skin, 0.4), { round: 0.003 });
  if (!has('hardHat') && !has('hood') && !has('brimmedHat')) {
    // Hair: a cap with a swept fringe.
    const hair = has('goggles') ? 0x6b3f22 : shade(look.primary, 0.5);
    a.ball('head', { x: 0, y: p.headY + 0.035, z: 0.02 }, { x: 0.126, y: 0.12, z: 0.132 }, hair);
    a.ball('head', { x: 0.03, y: p.headY + 0.095, z: -0.07 }, { x: 0.09, y: 0.045, z: 0.07 }, hair, 0, E(0.3, 0, -0.2));
    a.ball('head', { x: 0, y: p.headY - 0.02, z: 0.09 }, { x: 0.1, y: 0.09, z: 0.06 }, hair);
  }
  // Arms.
  const sleeve = cloth, lower = has('bandedForearms') ? look.skin : cloth;
  for (const [side, s] of [['L', -1], ['R', 1]] as const) {
    const sh = j[`arm${side}`], el = j[`fore${side}`], wr = j[`hand${side}`];
    a.ball('chest', sh, { x: 0.078 * w, y: 0.075 * w, z: 0.078 * w }, sleeve);
    a.limb(`arm${side}`, { x: sh.x, y: sh.y - 0.02, z: 0 }, el, 0.06 * w, 0.05 * w, sleeve);
    a.limb(`fore${side}`, el, { x: wr.x, y: wr.y + 0.01, z: 0 }, 0.05 * w, 0.04 * w, lower);
    a.ball(`fore${side}`, el, 0.052 * w, sleeve);
    if (!has('gauntlets')) {
      a.ball(`hand${side}`, { x: wr.x, y: p.handY - 0.005, z: -0.005 }, { x: 0.036 * w, y: 0.055, z: 0.048 * w }, DARK);
      a.ball(`hand${side}`, { x: wr.x - 0.03 * s * w, y: p.handY + 0.01, z: -0.03 }, { x: 0.016, y: 0.03, z: 0.018 }, DARK);
      a.ring(`fore${side}`, { x: wr.x, y: wr.y + 0.03, z: 0 }, 0.043 * w, 0.012, look.accent);
    }
    // Legs.
    const hip = j[`thigh${side}`], knee = j[`shin${side}`], ankle = j[`foot${side}`];
    a.limb(`thigh${side}`, { x: hip.x, y: hip.y - 0.02, z: 0 }, knee, 0.088 * w, 0.064 * w, pants);
    a.limb(`shin${side}`, knee, { x: ankle.x, y: ankle.y + 0.02, z: 0 }, 0.062 * w, 0.048 * w, pants);
    a.ball(`shin${side}`, { x: knee.x, y: knee.y, z: -0.015 }, { x: 0.062 * w, y: 0.06, z: 0.066 * w }, pants);
  }
};

// --- Footwear (every hero has exactly one) ----------------------------------------------------
const boots = (c: BuildCtx, color: THREE.ColorRepresentation, size: number, cuff: THREE.ColorRepresentation, toe?: THREE.ColorRepresentation): void => {
  const { a, p } = c;
  for (const side of ['L', 'R'] as const) {
    const an = p.joints[`foot${side}`];
    a.ball(`foot${side}`, { x: an.x, y: 0.05 * size, z: -0.055 * size }, { x: 0.062 * size, y: 0.052 * size, z: 0.135 * size }, color);
    a.box(`foot${side}`, { x: an.x, y: 0.016, z: -0.05 * size }, { x: 0.125 * size, y: 0.032, z: 0.27 * size }, DARK, { round: 0.014 });
    a.limb(`shin${side}`, { x: an.x, y: an.y - 0.01, z: 0 }, { x: an.x, y: an.y + 0.13 * size, z: 0 }, 0.062 * size, 0.07 * size, color);
    a.ring(`shin${side}`, { x: an.x, y: an.y + 0.15 * size, z: 0 }, 0.07 * size, 0.014, cuff);
    if (toe) a.ball(`foot${side}`, { x: an.x, y: 0.055 * size, z: -0.15 * size }, { x: 0.058 * size, y: 0.045 * size, z: 0.06 * size }, toe);
  }
};

const PIECES: Record<string, Piece> = {
  heavyBoots: (c) => boots(c, 0x3a424c, 1.3, c.look.accent, STEEL),
  runnerBoots: (c) => boots(c, c.look.secondary, 0.98, c.look.accent),
  softBoots: (c) => boots(c, shade(c.look.secondary, 0.75), 0.95, 0xc9a24b),
  ironBoots: (c) => boots(c, 0x4a3530, 1.2, c.look.secondary, STEEL),
  tallBoots: (c) => boots(c, 0x2a1d33, 1.0, 0xc9a24b),
  slippers: (c) => boots(c, c.look.secondary, 0.9, c.look.primary),

  // --- Bulwark ---------------------------------------------------------------------------------
  gatePauldrons: ({ a, p, look }) => {
    // Shoulder plates cut from a harbour gate: slabs with a hazard edge and rivets.
    for (const s of [-1, 1]) {
      const x = (p.shoulderX + 0.05) * s, y = p.shoulderY + 0.09;
      a.box('chest', { x, y, z: 0 }, { x: 0.24, y: 0.08, z: 0.3 }, look.primary, { rot: E(0, 0, -0.42 * s), round: 0.025 });
      a.box('chest', { x: x + 0.1 * s, y: y - 0.1, z: 0 }, { x: 0.07, y: 0.17, z: 0.3 }, look.primary, { rot: E(0, 0, -0.14 * s), round: 0.022 });
      a.box('chest', { x: x + 0.112 * s, y: y - 0.175, z: 0 }, { x: 0.08, y: 0.045, z: 0.31 }, look.accent, { rot: E(0, 0, -0.14 * s), round: 0.015 });
      for (const z of [-0.1, 0, 0.1]) a.ball('chest', { x: x - 0.04 * s, y: y + 0.045 + 0.012, z }, 0.022, STEEL);
      a.tube('chest', { x: x - 0.11 * s, y: y - 0.02, z: 0 }, 0.03, 0.03, 0.25, look.secondary, { rot: E(Math.PI / 2) });
    }
  },
  rivetChest: ({ a, p, look }) => {
    const y = p.chestY + (p.shoulderY - p.chestY) * 0.45;
    a.box('chest', { x: 0, y, z: -0.13 * (0.6 + 0.4 * p.bulk) }, { x: 0.38, y: 0.3, z: 0.1 }, look.secondary, { round: 0.04 });
    a.box('chest', { x: 0, y: y + 0.02, z: -0.19 * (0.6 + 0.4 * p.bulk) }, { x: 0.2, y: 0.045, z: 0.03 }, look.accent, { rot: E(0, 0, 0.5), round: 0.01 });
    a.box('chest', { x: 0, y: y + 0.02, z: -0.19 * (0.6 + 0.4 * p.bulk) }, { x: 0.2, y: 0.045, z: 0.03 }, look.accent, { rot: E(0, 0, -0.5), round: 0.01 });
    for (const s of [-1, 1]) for (const dy of [-0.11, 0.11]) a.ball('chest', { x: 0.16 * s, y: y + dy, z: -0.185 * (0.6 + 0.4 * p.bulk) }, 0.02, STEEL);
    a.box('chest', { x: 0, y: y - 0.02, z: 0.15 * (0.6 + 0.4 * p.bulk) }, { x: 0.34, y: 0.34, z: 0.09 }, look.primary, { round: 0.04 });
    a.box('spine', { x: 0, y: p.hipY + 0.17, z: -0.12 * (0.6 + 0.4 * p.bulk) }, { x: 0.3, y: 0.12, z: 0.07 }, look.primary, { round: 0.03 });
  },
  hardHat: ({ a, p, look }) => {
    a.lathe('head', { x: 0, y: p.headY + 0.02, z: 0.005 }, [[0.15, 0], [0.148, 0.05], [0.125, 0.105], [0.07, 0.14], [0, 0.15]], look.accent);
    a.lathe('head', { x: 0, y: p.headY + 0.02, z: -0.01 }, [[0.15, 0.012], [0.195, 0], [0.195, -0.012], [0.15, -0.006]], look.accent, { scale: { x: 1, y: 1, z: 1.12 } });
    a.box('head', { x: 0, y: p.headY + 0.1, z: 0 }, { x: 0.04, y: 0.07, z: 0.27 }, shade(look.accent, 0.8), { round: 0.015 });
    a.tube('head', { x: 0, y: p.headY + 0.085, z: -0.15 }, 0.034, 0.03, 0.04, DARK, { rot: E(Math.PI / 2) });
    a.ball('head', { x: 0, y: p.headY + 0.085, z: -0.172 }, { x: 0.026, y: 0.026, z: 0.01 }, LUMEN, 1);
    // A heavy jaw guard.
    a.box('head', { x: 0, y: p.headY - 0.095, z: -0.06 }, { x: 0.2, y: 0.07, z: 0.14 }, look.primary, { round: 0.03 });
  },
  wristCannon: ({ a, p, look }) => {
    // A brace on the left forearm to steady the cannon.
    const el = p.joints.foreL, wr = p.joints.handL;
    a.limb('foreL', { x: el.x, y: el.y - 0.05, z: 0 }, { x: wr.x, y: wr.y + 0.02, z: 0 }, 0.075, 0.07, look.primary);
    a.ring('foreL', { x: wr.x, y: wr.y + 0.05, z: 0 }, 0.075, 0.016, look.accent);
  },

  // --- Skirmisher ------------------------------------------------------------------------------
  scarf: ({ a, p, look }) => {
    a.ring('chest', { x: 0, y: p.shoulderY + 0.045, z: 0 }, 0.085, 0.045, look.accent);
    a.box('chest', { x: -0.05, y: p.shoulderY - 0.03, z: -0.12 }, { x: 0.09, y: 0.16, z: 0.035 }, look.accent, { rot: E(0.15, 0, 0.1), round: 0.015 });
    // Two tails that stream behind on their own bones.
    a.box('tail', { x: 0.03, y: p.shoulderY - 0.1, z: 0.2 }, { x: 0.1, y: 0.3, z: 0.03 }, look.accent, { rot: E(-0.6, 0, 0), round: 0.012 });
    a.box('tail2', { x: 0.03, y: p.shoulderY - 0.36, z: 0.36 }, { x: 0.09, y: 0.3, z: 0.028 }, look.accent, { rot: E(-0.5, 0, 0.1), round: 0.012 });
    a.box('tail2', { x: 0.02, y: p.shoulderY - 0.5, z: 0.43 }, { x: 0.1, y: 0.05, z: 0.03 }, shade(look.accent, 0.7), { rot: E(-0.5, 0, 0.1), round: 0.01 });
  },
  satchel: ({ a, p, look }) => {
    a.box('pelvis', { x: -0.2, y: p.hipY + 0.0, z: 0.03 }, { x: 0.1, y: 0.2, z: 0.24 }, 0x8a5a2b, { round: 0.03 });
    a.box('pelvis', { x: -0.255, y: p.hipY + 0.05, z: 0.03 }, { x: 0.02, y: 0.11, z: 0.25 }, 0x6e4520, { round: 0.008 });
    a.ball('pelvis', { x: -0.27, y: p.hipY + 0.01, z: 0.03 }, 0.018, 0xe0c060);
    // The strap, shoulder to hip, across the chest and the back.
    for (const z of [-1, 1]) a.box('chest', { x: 0.0, y: p.chestY + 0.1, z: 0.135 * z * (0.6 + 0.4 * p.bulk) }, { x: 0.05, y: 0.52, z: 0.02 }, 0x6e4520, { rot: E(0, 0, 0.62), round: 0.008 });
    a.box('chest', { x: 0, y: p.chestY + 0.02, z: -0.15 }, { x: 0.13, y: 0.1, z: 0.03 }, look.secondary, { round: 0.02 });
  },
  goggles: ({ a, p, look }) => {
    a.ring('head', { x: 0, y: p.headY + 0.075, z: 0 }, 0.127, 0.016, DARK, { rot: E(-0.15) });
    for (const s of [-1, 1]) {
      a.tube('head', { x: 0.048 * s, y: p.headY + 0.095, z: -0.108 }, 0.04, 0.042, 0.035, look.accent, { rot: E(Math.PI / 2 - 0.3) });
      a.ball('head', { x: 0.048 * s, y: p.headY + 0.101, z: -0.126 }, { x: 0.03, y: 0.03, z: 0.008 }, LUMEN, 0.8, E(-0.3));
    }
  },

  // --- Mender ----------------------------------------------------------------------------------
  longCoat: ({ a, p, look }) => {
    // A coat skirt open at the front, a high collar and cuffs.
    const top = p.hipY + 0.14;
    a.lathe('pelvis', { x: 0, y: top, z: 0.01 }, [[0.17, 0], [0.2, -0.2], [0.25, -0.45], [0.275, -0.62], [0.265, -0.62], [0.16, 0]], look.primary, { start: 0.42, arc: Math.PI * 2 - 0.84, scale: { x: 1, y: 1, z: 0.85 } });
    a.lathe('pelvis', { x: 0, y: top - 0.6, z: 0.01 }, [[0.268, 0.03], [0.282, 0], [0.268, -0.03]], look.secondary, { start: 0.42, arc: Math.PI * 2 - 0.84, scale: { x: 1, y: 1, z: 0.85 } });
    a.lathe('chest', { x: 0, y: p.shoulderY + 0.0, z: 0.01 }, [[0.1, 0], [0.115, 0.07], [0.105, 0.11]], look.secondary, { start: Math.PI + 0.7, arc: Math.PI * 2 - 1.4 });
    for (const s of [-1, 1]) {
      a.box('chest', { x: 0.055 * s, y: p.chestY + 0.14, z: -0.135 }, { x: 0.08, y: 0.3, z: 0.03 }, look.secondary, { rot: E(0, 0, 0.12 * s), round: 0.012 });
      for (const dy of [0.2, 0.08, -0.04]) a.ball('chest', { x: 0.03 * s, y: p.chestY + dy, z: -0.152 }, 0.014, 0xc9a24b);
    }
    a.box('pelvis', { x: 0, y: p.hipY + 0.1, z: -0.13 }, { x: 0.3, y: 0.05, z: 0.04 }, 0xc9a24b, { round: 0.014 });
  },
  lanternPack: ({ a, p, look }) => {
    const y = p.chestY + 0.1, z = 0.2;
    a.box('chest', { x: 0, y, z }, { x: 0.26, y: 0.32, z: 0.14 }, 0x8a6a3a, { round: 0.03 });
    for (const s of [-1, 1]) a.box('chest', { x: 0.1 * s, y: y + 0.08, z: 0.0 }, { x: 0.04, y: 0.34, z: 0.3 }, 0x6b4f28, { round: 0.012 });
    // The lantern: a glowing jar in a brass cage, on a short mast.
    a.tube('chest', { x: 0, y: y + 0.26, z: z + 0.02 }, 0.02, 0.02, 0.22, 0xc9a24b);
    a.tube('chest', { x: 0, y: y + 0.4, z: z + 0.02 }, 0.07, 0.07, 0.15, LUMEN, { glow: 1 });
    a.lathe('chest', { x: 0, y: y + 0.475, z: z + 0.02 }, [[0.085, 0], [0.06, 0.04], [0.02, 0.07], [0, 0.075]], 0xc9a24b);
    a.tube('chest', { x: 0, y: y + 0.32, z: z + 0.02 }, 0.085, 0.085, 0.02, 0xc9a24b);
    for (let i = 0; i < 4; i++) {
      const t = (i / 4) * Math.PI * 2 + 0.4;
      a.tube('chest', { x: Math.cos(t) * 0.078, y: y + 0.4, z: z + 0.02 + Math.sin(t) * 0.078 }, 0.008, 0.008, 0.16, 0xc9a24b, { segments: 5 });
    }
    a.ball('chest', { x: -0.1, y: y - 0.08, z: z + 0.08 }, { x: 0.045, y: 0.06, z: 0.045 }, look.primary, 0.7);
    a.ball('chest', { x: 0.1, y: y - 0.08, z: z + 0.08 }, { x: 0.045, y: 0.06, z: 0.045 }, look.primary, 0.7);
  },
  hood: ({ a, p, look }) => {
    a.lathe('head', { x: 0, y: p.headY - 0.13, z: 0.02 }, [[0.11, 0], [0.15, 0.09], [0.158, 0.19], [0.135, 0.275], [0.07, 0.315], [0, 0.325]], look.primary, { start: Math.PI + 0.75, arc: Math.PI * 2 - 1.5 });
    a.lathe('head', { x: 0, y: p.headY - 0.13, z: 0.02 }, [[0.1, 0], [0.14, 0.09], [0.148, 0.19], [0.125, 0.27]], look.secondary, { start: Math.PI + 0.7, arc: Math.PI * 2 - 1.4 });
    a.ball('head', { x: 0, y: p.headY + 0.06, z: -0.085 }, { x: 0.105, y: 0.05, z: 0.06 }, shade(look.skin, 0.55));
    a.ball('head', { x: 0, y: p.headY + 0.2, z: 0.08 }, { x: 0.03, y: 0.05, z: 0.06 }, look.primary, 0, E(-0.8));
  },

  // --- Ravager ---------------------------------------------------------------------------------
  gauntlets: ({ a, p, look }) => {
    for (const [side, s] of [['L', -1], ['R', 1]] as const) {
      const wr = p.joints[`hand${side}`];
      a.limb(`fore${side}`, { x: wr.x, y: wr.y + 0.16, z: 0 }, { x: wr.x, y: wr.y + 0.02, z: 0 }, 0.085, 0.11, look.primary);
      a.ball(`hand${side}`, { x: wr.x, y: p.handY - 0.03, z: -0.01 }, { x: 0.125, y: 0.13, z: 0.135 }, look.primary);
      a.box(`hand${side}`, { x: wr.x, y: p.handY - 0.1, z: -0.03 }, { x: 0.2, y: 0.07, z: 0.2 }, look.secondary, { round: 0.03 });
      for (const k of [-1, 0, 1]) a.ball(`hand${side}`, { x: wr.x + k * 0.06, y: p.handY - 0.145, z: -0.05 }, { x: 0.03, y: 0.035, z: 0.04 }, STEEL);
      a.ring(`fore${side}`, { x: wr.x, y: wr.y + 0.16, z: 0 }, 0.088, 0.018, look.secondary);
      a.ball(`hand${side}`, { x: wr.x + 0.1 * s, y: p.handY - 0.02, z: 0 }, { x: 0.04, y: 0.07, z: 0.07 }, STEEL);
    }
  },
  bandedForearms: ({ a, p }) => {
    for (const side of ['L', 'R'] as const) {
      const el = p.joints[`fore${side}`];
      for (const dy of [-0.03, -0.09]) a.ring(`fore${side}`, { x: el.x, y: el.y + dy, z: 0 }, 0.058 * (0.6 + 0.4 * p.bulk), 0.014, 0x55585f);
      a.ring(`arm${side}`, { x: el.x, y: el.y + 0.12, z: 0 }, 0.066 * (0.6 + 0.4 * p.bulk), 0.014, 0x55585f);
    }
  },
  sharkPauldron: ({ a, p, look }) => {
    // One shoulder guard shaped like a shark's jaw, with a row of teeth.
    const x = p.shoulderX + 0.07, y = p.shoulderY + 0.07;
    a.lathe('chest', { x, y: y - 0.06, z: 0 }, [[0.2, 0], [0.19, 0.07], [0.14, 0.14], [0.06, 0.18], [0, 0.19]], look.secondary, { scale: { x: 1, y: 1, z: 1.05 } });
    for (let i = 0; i < 7; i++) {
      const t = -0.2 + (i / 6) * (Math.PI + 0.4);
      a.tube('chest', { x: x + Math.cos(t) * 0.185, y: y - 0.085, z: -Math.sin(t) * 0.19 }, 0.022, 0.001, 0.07, 0xfffbea, { rot: E(Math.PI), segments: 5 });
    }
    a.ball('chest', { x: x + 0.05, y: y + 0.06, z: -0.13 }, 0.022, DARK);
    a.box('chest', { x: -p.shoulderX - 0.02, y: p.shoulderY + 0.05, z: 0 }, { x: 0.16, y: 0.06, z: 0.22 }, look.primary, { rot: E(0, 0, 0.3), round: 0.02 });
    // Hunched: a slab of muscle and a strap across the back.
    a.ball('chest', { x: 0, y: p.shoulderY + 0.03, z: 0.1 }, { x: 0.24, y: 0.13, z: 0.14 }, look.skin);
    a.box('chest', { x: 0, y: p.chestY + 0.12, z: -0.15 }, { x: 0.07, y: 0.5, z: 0.03 }, look.primary, { rot: E(0, 0, -0.7), round: 0.01 });
  },

  // --- Longshot --------------------------------------------------------------------------------
  capedCoat: ({ a, p, look }) => {
    const top = p.hipY + 0.14;
    a.lathe('pelvis', { x: 0, y: top, z: 0.01 }, [[0.15, 0], [0.17, -0.25], [0.2, -0.55], [0.19, -0.55], [0.14, 0]], look.primary, { start: 0.5, arc: Math.PI * 2 - 1.0, scale: { x: 1, y: 1, z: 0.85 } });
    // A short cape from the shoulders, hanging on the tail bones.
    a.lathe('tail', { x: 0, y: p.shoulderY + 0.04, z: 0.0 }, [[0.2, 0], [0.26, -0.2], [0.3, -0.42], [0.29, -0.42], [0.19, 0]], shade(look.primary, 0.8), { start: Math.PI * 0.5 + 0.5, arc: Math.PI - 1.0, scale: { x: 1, y: 1, z: 0.8 } });
    a.lathe('tail2', { x: 0, y: p.shoulderY - 0.38, z: 0.0 }, [[0.3, 0], [0.33, -0.3], [0.32, -0.3], [0.29, 0]], shade(look.primary, 0.8), { start: Math.PI * 0.5 + 0.5, arc: Math.PI - 1.0, scale: { x: 1, y: 1, z: 0.8 } });
    a.ring('chest', { x: 0, y: p.shoulderY + 0.03, z: 0 }, 0.1, 0.03, look.accent);
    for (const dy of [0.2, 0.08, -0.04]) a.ball('chest', { x: 0.03, y: p.chestY + dy, z: -0.15 }, 0.014, look.accent);
  },
  brimmedHat: ({ a, p, look }) => {
    a.lathe('head', { x: 0, y: p.headY + 0.06, z: 0 }, [[0.27, 0], [0.275, 0.01], [0.13, 0.03], [0.12, 0.13], [0.09, 0.16], [0, 0.165]], look.primary, { rot: E(-0.12, 0, 0.06) });
    a.ring('head', { x: 0, y: p.headY + 0.1, z: 0 }, 0.128, 0.016, look.accent, { rot: E(-0.12, 0, 0.06) });
    a.ball('head', { x: 0, y: p.headY - 0.02, z: 0.07 }, { x: 0.11, y: 0.12, z: 0.08 }, 0x2a1d33);
    a.limb('head', { x: -0.02, y: p.headY - 0.08, z: 0.1 }, { x: -0.05, y: p.headY - 0.34, z: 0.16 }, 0.035, 0.02, 0x2a1d33);
  },

  // --- Hexer -----------------------------------------------------------------------------------
  robes: ({ a, p, look }) => {
    const top = p.hipY + 0.12;
    a.lathe('pelvis', { x: 0, y: top, z: 0 }, [[0.15, 0], [0.2, -0.25], [0.27, -0.55], [0.3, -0.72], [0.29, -0.72], [0.14, 0]], look.secondary, { scale: { x: 1, y: 1, z: 0.9 } });
    a.lathe('pelvis', { x: 0, y: top + 0.02, z: 0 }, [[0.16, 0], [0.22, -0.2], [0.26, -0.4], [0.25, -0.4], [0.15, 0]], look.primary, { start: 0.6, arc: Math.PI * 2 - 1.2, scale: { x: 1, y: 1, z: 0.92 } });
    for (const s of [-1, 1]) a.lathe(`fore${s < 0 ? 'L' : 'R'}`, { x: p.joints.handL.x * -s, y: p.wristY + 0.2, z: 0 }, [[0.05, 0], [0.11, -0.2], [0.1, -0.2], [0.04, 0]], look.primary);
    a.lathe('chest', { x: 0, y: p.shoulderY - 0.02, z: 0 }, [[0.2, 0], [0.24, -0.07], [0.23, -0.12], [0.12, 0.04]], look.primary);
    a.ring('pelvis', { x: 0, y: p.hipY + 0.11, z: 0 }, 0.16, 0.028, 0xe9c46a);
    // Long hair gathered in a tail.
    a.ball('head', { x: 0, y: p.headY + 0.04, z: 0.025 }, { x: 0.128, y: 0.125, z: 0.135 }, 0x2f1f4a);
    a.limb('head', { x: 0, y: p.headY, z: 0.12 }, { x: 0, y: p.headY - 0.36, z: 0.2 }, 0.06, 0.02, 0x2f1f4a);
    a.ring('head', { x: 0, y: p.headY + 0.075, z: 0 }, 0.127, 0.012, 0xe9c46a, { rot: E(-0.2) });
    a.ball('head', { x: 0, y: p.headY + 0.085, z: -0.125 }, 0.02, look.primary, 1);
  },
  chimes: ({ a, p, look }) => {
    for (const s of [-1, 1]) for (const k of [0, 1, 2]) {
      a.tube('pelvis', { x: (0.13 + k * 0.035) * s, y: p.hipY - 0.04 - k * 0.03, z: -0.13 + k * 0.02 }, 0.012, 0.012, 0.12 + k * 0.03, 0xe9c46a, { segments: 6 });
    }
    a.ball('chest', { x: 0, y: p.shoulderY - 0.1, z: -0.16 }, { x: 0.035, y: 0.045, z: 0.02 }, look.primary, 1);
  },
  tuningFork: ({ a, p, look }) => {
    // A crystal tuning fork that floats beside the left hand.
    const o = p.joints.offhand;
    const y = o.y + 0.12;
    a.tube('offhand', { x: o.x, y, z: -0.1 }, 0.014, 0.018, 0.2, 0xe9c46a, { segments: 6 });
    a.tube('offhand', { x: o.x, y: y + 0.12, z: -0.1 }, 0.014, 0.014, 0.09, 0xe9c46a, { rot: E(0, 0, Math.PI / 2), segments: 6 });
    for (const s of [-1, 1]) {
      a.tube('offhand', { x: o.x + 0.04 * s, y: y + 0.24, z: -0.1 }, 0.006, 0.016, 0.26, look.primary, { glow: 0.9, segments: 5 });
    }
    a.ball('offhand', { x: o.x, y: y - 0.12, z: -0.1 }, 0.026, look.primary, 1);
  },
};

// --- Weapons: modelled at the right hand, pointing forward (-Z), bound to the `prop` bone -------
const WEAPONS: Record<string, Piece> = {
  rivetCannon: ({ a, p, look }) => {
    const o = p.joints.prop;
    const X = E(Math.PI / 2);
    a.tube('prop', { x: o.x, y: o.y, z: -0.08 }, 0.125, 0.135, 0.5, look.primary, { rot: X });
    a.tube('prop', { x: o.x, y: o.y, z: 0.2 }, 0.1, 0.07, 0.1, look.secondary, { rot: X });
    a.ring('prop', { x: o.x, y: o.y, z: -0.26 }, 0.132, 0.022, look.accent, { rot: X });
    a.ring('prop', { x: o.x, y: o.y, z: 0.06 }, 0.138, 0.018, look.accent, { rot: X });
    for (let i = 0; i < 4; i++) {
      const t = (i / 4) * Math.PI * 2 + Math.PI / 4;
      a.tube('prop', { x: o.x + Math.cos(t) * 0.058, y: o.y + Math.sin(t) * 0.058, z: -0.4 }, 0.036, 0.036, 0.2, 0x2c333b, { rot: X, segments: 8 });
    }
    a.tube('prop', { x: o.x, y: o.y, z: -0.34 }, 0.118, 0.118, 0.04, 0x2c333b, { rot: X });
    a.tube('prop', { x: o.x, y: o.y - 0.16, z: -0.05 }, 0.095, 0.095, 0.11, look.secondary, { rot: E(0, 0, Math.PI / 2) });
    a.box('prop', { x: o.x, y: o.y + 0.14, z: -0.1 }, { x: 0.05, y: 0.05, z: 0.22 }, look.secondary, { round: 0.015 });
    for (const z of [-0.18, -0.08, 0.02]) a.ball('prop', { x: o.x + 0.125, y: o.y + 0.03, z }, 0.018, STEEL);
  },
  carbine: ({ a, p, look }) => {
    const o = p.joints.prop;
    const X = E(Math.PI / 2);
    a.box('prop', { x: o.x, y: o.y + 0.03, z: -0.16 }, { x: 0.055, y: 0.1, z: 0.42 }, look.primary, { round: 0.02 });
    a.tube('prop', { x: o.x, y: o.y + 0.045, z: -0.5 }, 0.018, 0.02, 0.3, 0x2c333b, { rot: X, segments: 8 });
    a.tube('prop', { x: o.x, y: o.y + 0.045, z: -0.67 }, 0.028, 0.028, 0.07, look.accent, { rot: X, segments: 8 });
    a.box('prop', { x: o.x, y: o.y - 0.01, z: -0.37 }, { x: 0.05, y: 0.06, z: 0.2 }, look.secondary, { round: 0.02 });
    a.box('prop', { x: o.x, y: o.y - 0.09, z: -0.14 }, { x: 0.04, y: 0.17, z: 0.07 }, 0x2c333b, { rot: E(0.25), round: 0.012 });
    a.box('prop', { x: o.x, y: o.y - 0.06, z: 0.0 }, { x: 0.04, y: 0.13, z: 0.055 }, 0x2c333b, { rot: E(-0.3), round: 0.012 });
    a.box('prop', { x: o.x, y: o.y + 0.02, z: 0.17 }, { x: 0.045, y: 0.1, z: 0.26 }, look.secondary, { round: 0.02 });
    a.box('prop', { x: o.x, y: o.y + 0.11, z: -0.15 }, { x: 0.03, y: 0.045, z: 0.16 }, 0x2c333b, { round: 0.01 });
    a.ball('prop', { x: o.x, y: o.y + 0.115, z: -0.235 }, { x: 0.016, y: 0.016, z: 0.008 }, look.accent, 1);
  },
  lanternLauncher: ({ a, p, look }) => {
    const o = p.joints.prop;
    const X = E(Math.PI / 2);
    a.tube('prop', { x: o.x, y: o.y + 0.03, z: -0.2 }, 0.045, 0.05, 0.5, look.secondary, { rot: X });
    a.ring('prop', { x: o.x, y: o.y + 0.03, z: -0.05 }, 0.052, 0.014, 0xc9a24b, { rot: X });
    a.ring('prop', { x: o.x, y: o.y + 0.03, z: -0.3 }, 0.05, 0.014, 0xc9a24b, { rot: X });
    // The lantern head: a glowing bulb in a brass cage.
    a.ball('prop', { x: o.x, y: o.y + 0.03, z: -0.53 }, { x: 0.085, y: 0.085, z: 0.1 }, LUMEN, 1);
    a.lathe('prop', { x: o.x, y: o.y + 0.03, z: -0.44 }, [[0.05, 0], [0.095, -0.03], [0.1, -0.05]], 0xc9a24b, { rot: X });
    for (let i = 0; i < 4; i++) {
      const t = (i / 4) * Math.PI * 2;
      a.tube('prop', { x: o.x + Math.cos(t) * 0.092, y: o.y + 0.03 + Math.sin(t) * 0.092, z: -0.54 }, 0.008, 0.008, 0.16, 0xc9a24b, { rot: X, segments: 5 });
    }
    a.ring('prop', { x: o.x, y: o.y + 0.03, z: -0.63 }, 0.07, 0.012, 0xc9a24b, { rot: X });
    a.box('prop', { x: o.x, y: o.y - 0.06, z: 0.0 }, { x: 0.04, y: 0.13, z: 0.05 }, 0x6b4f28, { rot: E(-0.3), round: 0.012 });
    a.box('prop', { x: o.x, y: o.y + 0.0, z: 0.16 }, { x: 0.04, y: 0.09, z: 0.2 }, 0x6b4f28, { round: 0.02 });
    a.ball('prop', { x: o.x, y: o.y + 0.1, z: -0.1 }, { x: 0.03, y: 0.04, z: 0.05 }, look.primary, 0.8);
  },
  breakerFists: () => {
    // The gauntlets are the weapon.
  },
  spyglassRifle: ({ a, p, look }) => {
    const o = p.joints.prop;
    const X = E(Math.PI / 2);
    a.box('prop', { x: o.x, y: o.y + 0.02, z: -0.1 }, { x: 0.045, y: 0.08, z: 0.5 }, 0x4a2f1c, { round: 0.02 });
    a.tube('prop', { x: o.x, y: o.y + 0.04, z: -0.72 }, 0.016, 0.02, 0.8, 0x2c333b, { rot: X, segments: 8 });
    // The spyglass: three telescoping brass tubes with a glowing lens.
    a.tube('prop', { x: o.x, y: o.y + 0.125, z: -0.02 }, 0.03, 0.03, 0.18, look.accent, { rot: X });
    a.tube('prop', { x: o.x, y: o.y + 0.125, z: -0.2 }, 0.038, 0.038, 0.2, look.accent, { rot: X });
    a.tube('prop', { x: o.x, y: o.y + 0.125, z: -0.4 }, 0.048, 0.048, 0.22, look.accent, { rot: X });
    a.ball('prop', { x: o.x, y: o.y + 0.125, z: -0.515 }, { x: 0.042, y: 0.042, z: 0.012 }, LUMEN, 1);
    a.box('prop', { x: o.x, y: o.y + 0.08, z: -0.2 }, { x: 0.02, y: 0.05, z: 0.04 }, 0x2c333b);
    a.box('prop', { x: o.x, y: o.y + 0.0, z: 0.25 }, { x: 0.04, y: 0.12, z: 0.28 }, 0x4a2f1c, { round: 0.02 });
    a.box('prop', { x: o.x, y: o.y - 0.07, z: 0.02 }, { x: 0.035, y: 0.12, z: 0.05 }, 0x4a2f1c, { rot: E(-0.3), round: 0.012 });
    a.ring('prop', { x: o.x, y: o.y + 0.04, z: -1.1 }, 0.024, 0.008, look.accent, { rot: X });
  },
  shardFocus: ({ a, p, look }) => {
    // A Lumen shard held in the right hand; the beam comes from it.
    const o = p.joints.prop;
    a.lathe('prop', { x: o.x, y: o.y + 0.02, z: -0.12 }, [[0, -0.16], [0.045, -0.05], [0.035, 0.08], [0, 0.2]], look.primary, { rot: E(Math.PI / 2), glow: 0.9 });
    a.ring('prop', { x: o.x, y: o.y + 0.02, z: -0.08 }, 0.05, 0.012, 0xe9c46a, { rot: E(Math.PI / 2) });
    a.ring('prop', { x: o.x, y: o.y + 0.02, z: -0.16 }, 0.075, 0.008, 0xe9c46a, { rot: E(Math.PI / 2, 0, 0.5) });
  },
};

export const KNOWN_PIECES = Object.keys(PIECES);
export const KNOWN_WEAPONS = Object.keys(WEAPONS);

export interface BuiltCharacter {
  geometry: THREE.BufferGeometry;
  proportions: Proportions;
  /** Piece or weapon names in the look that the builder does not know. */
  unknown: string[];
}

/** Build the whole character (or only its arms and weapon, for the first-person view). */
export const buildCharacter = (look: HeroLook, firstPerson = false): BuiltCharacter => {
  const p = proportions(look.bulk, look.legLength);
  const a = new Assembler();
  const has = (part: string): boolean => look.parts.includes(part);
  const c: BuildCtx = { a, p, look, has };
  const unknown: string[] = [];
  body(c);
  for (const name of look.parts) {
    const piece = PIECES[name];
    if (piece) piece(c);
    else unknown.push(name);
  }
  const weapon = WEAPONS[look.weapon];
  if (weapon) weapon(c);
  else unknown.push(look.weapon);
  if (firstPerson) {
    // Keep what the player sees of themselves: both arms, hands, and whatever they hold.
    const keep = new Set(['armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'prop', 'offhand']);
    for (let i = a.parts.length - 1; i >= 0; i--) if (!keep.has(BONES[a.parts[i]!.bone]!)) a.parts.splice(i, 1);
  }
  return { geometry: a.build(), proportions: p, unknown };
};
