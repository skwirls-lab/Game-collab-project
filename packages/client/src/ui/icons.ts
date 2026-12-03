import type { HeroDef } from '@game/shared';

/**
 * Drawn fallbacks for the art slots: one inked glyph per ability primitive, and one crosshair per
 * weapon type. All are inline SVG so they need no files and take the colour of their container.
 */

const svg = (body: string, viewBox = '0 0 32 32'): string => `<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

const INK = 'stroke="#111" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"';

const GLYPHS: Record<string, string> = {
  // A bullet with speed lines.
  hitscan: `<path d="M12 12h9l6 4-6 4h-9z" fill="currentColor" ${INK}/><path d="M3 12h5M2 16h7M3 20h5" ${INK} fill="none"/>`,
  // A lobbed ball and its arc.
  projectile: `<path d="M4 25C8 10 17 7 22 12" fill="none" ${INK} stroke-dasharray="1 4"/><circle cx="23" cy="14" r="6" fill="currentColor" ${INK}/>`,
  // A fist.
  melee: `<path d="M7 13h4v-3h4v3h1v-4h4v4h1v-2h4v9c0 4-3 7-8 7h-4c-4 0-6-3-6-6z" fill="currentColor" ${INK}/><path d="M11 13v4M16 13v4M21 13v4" ${INK} fill="none"/>`,
  // A wide ray.
  beam: `<path d="M4 16l22-9v18z" fill="currentColor" ${INK}/><circle cx="6" cy="16" r="3.5" fill="#fff" ${INK}/>`,
  // Chevrons running forward.
  dash: `<path d="M4 6l9 10-9 10h7l9-10-9-10z" fill="currentColor" ${INK}/><path d="M17 6l9 10-9 10h3l9-10-9-10z" fill="currentColor" ${INK}/>`,
  // An arrow up and over.
  leap: `<path d="M16 3l9 10h-5v8h-8v-8H7z" fill="currentColor" ${INK}/><path d="M6 28h20M10 24h12" ${INK} fill="none"/>`,
  // A shield.
  barrier: `<path d="M16 3l11 4v8c0 7-5 12-11 14C10 27 5 22 5 15V7z" fill="currentColor" ${INK}/><path d="M16 8v16M10 13h12" ${INK} fill="none"/>`,
  // A ring on the ground.
  zone: `<ellipse cx="16" cy="20" rx="13" ry="7" fill="currentColor" ${INK}/><ellipse cx="16" cy="20" rx="7" ry="3.5" fill="#fff" ${INK}/><path d="M16 4v8M10 6l2 6M22 6l-2 6" ${INK} fill="none"/>`,
  // A mine with prongs.
  mine: `<circle cx="16" cy="18" r="9" fill="currentColor" ${INK}/><path d="M16 4v5M5 10l4 3M27 10l-4 3" ${INK} fill="none"/><circle cx="16" cy="18" r="3" fill="#fff" ${INK}/>`,
  // A star burst: power up.
  selfBuff: `<path d="M16 2l4 9 10 1-8 7 3 10-9-5-9 5 3-10-8-7 10-1z" fill="currentColor" ${INK}/>`,
  // A cross: help for one friend.
  allyBuff: `<path d="M12 4h8v8h8v8h-8v8h-8v-8H4v-8h8z" fill="currentColor" ${INK}/>`,
  // A cross inside a ring: help for everyone near.
  areaBuff: `<circle cx="16" cy="16" r="13" fill="none" ${INK} stroke-dasharray="5 4"/><path d="M13 8h6v5h5v6h-5v5h-6v-5H8v-6h5z" fill="currentColor" ${INK}/>`,
  unknown: `<path d="M16 3l13 13-13 13L3 16z" fill="currentColor" ${INK}/>`,
};

/** The glyph for an ability primitive kind (`hero.ability1.primitives[0].kind`). */
export const glyphFor = (kind: string | undefined): string => svg(GLYPHS[kind ?? ''] ?? GLYPHS.unknown!);

export const gearGlyph = (): string =>
  svg(`<path d="M13 2h6l1 4 3 1 3-2 4 4-2 3 1 3 4 1v6l-4 1-1 3 2 3-4 4-3-2-3 1-1 4h-6l-1-4-3-1-3 2-4-4 2-3-1-3-4-1v-6l4-1 1-3-2-3 4-4 3 2 3-1z" fill="currentColor" ${INK}/><circle cx="16" cy="16" r="4.5" fill="#111"/>`);

/** A team's drawn emblem: a wave for the Tidewardens, a flame for the Emberjacks. */
export const emblemGlyph = (team: number): string =>
  team === 0
    ? svg(`<path d="M16 2l12 5v9c0 7-5 12-12 14C9 28 4 23 4 16V7z" fill="currentColor" ${INK}/><path d="M7 17c3-4 6-4 9 0s6 4 9 0M9 22c2-3 5-3 7 0s5 3 7 0" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="16" cy="10" r="2.6" fill="#fff"/>`)
    : svg(`<path d="M16 2l12 5v9c0 7-5 12-12 14C9 28 4 23 4 16V7z" fill="currentColor" ${INK}/><path d="M16 6c1 5 7 7 6 13a6 6 0 0 1-12 0c0-3 2-4 3-6 1 2 2 2 3 2-1-3-1-6 0-9z" fill="#fff"/>`);

export type CrosshairKind = 'auto' | 'charge' | 'projectile' | 'melee' | 'beam';

/** Which crosshair a hero's weapon gets. */
export const crosshairKind = (hero: HeroDef): CrosshairKind => {
  const kind = hero.primary.primitive.kind;
  if (hero.primary.mode === 'charge') return 'charge';
  if (kind === 'melee') return 'melee';
  if (kind === 'projectile') return 'projectile';
  if (kind === 'beam' || hero.primary.mode === 'beam') return 'beam';
  return 'auto';
};

// Each shape is drawn twice: a thick dark line under a thin light one, so it reads on any background.
const twice = (d: string, extra = ''): string =>
  `<g fill="none" stroke-linecap="round" stroke-linejoin="round" ${extra}><path d="${d}" stroke="#111" stroke-width="5"/><path d="${d}" stroke="currentColor" stroke-width="2.2"/></g>`;
const DOT = `<circle cx="32" cy="32" r="2.6" fill="currentColor" stroke="#111" stroke-width="1.6"/>`;

const CROSSHAIRS: Record<CrosshairKind, string> = {
  // Dot and ring with four ticks: automatic hitscan.
  auto: `${twice('M32 20a12 12 0 1 0 0 24a12 12 0 1 0 0-24M32 10v6M32 48v6M10 32h6M48 32h6')}${DOT}`,
  // Corner brackets and a fine cross: charged and sniper weapons.
  charge: `${twice('M14 22v-8h8M42 14h8v8M50 42v8h-8M22 50h-8v-8M32 24v-6M32 40v6M24 32h-6M40 32h6')}${DOT}`,
  // A circle with a drop line: projectiles that arc.
  projectile: `${twice('M32 16a16 16 0 1 0 0 32a16 16 0 1 0 0-32M32 48v8M27 56h10')}${DOT}`,
  // Chevrons closing in: melee.
  melee: `${twice('M14 20l8 12-8 12M50 20l-8 12 8 12M24 12l8 6 8-6')}${DOT}`,
  // A diamond: continuous beams.
  beam: `${twice('M32 14l18 18-18 18-18-18zM32 6v4M32 54v4')}${DOT}`,
};

export const crosshairSvg = (kind: CrosshairKind): string => svg(CROSSHAIRS[kind], '0 0 64 64');

/** The hit marker: four strokes around the centre. */
export const hitMarkerSvg = (): string => svg(twice('M16 16l10 10M48 16l-10 10M16 48l10-10M48 48l-10-10'), '0 0 64 64');

/** A damage arc: a thick inked curve with a point toward the attacker, drawn at the top and rotated into place. */
export const damageArcSvg = (): string =>
  svg(
    `<path d="M14 50Q100 4 186 50" fill="none" stroke="#111" stroke-width="20" stroke-linecap="round"/>` +
      `<path d="M14 50Q100 4 186 50" fill="none" stroke="#e5352b" stroke-width="12" stroke-linecap="round"/>` +
      `<path d="M86 20l14-16 14 16z" fill="#e5352b" stroke="#111" stroke-width="4" stroke-linejoin="round"/>` +
      `<path d="M30 46Q100 12 170 46" fill="none" stroke="#ff9a8f" stroke-width="3" stroke-linecap="round"/>`,
    '0 0 200 60',
  );
