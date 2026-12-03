import * as THREE from 'three';
import { PLAYABLE_HEROES, TEAMS, WORLD, abilityOf, type HeroDef, type PrimitiveKind } from '@game/shared';
import { CharacterView, idleAnim } from '../characters/character';
import { TOON } from '../render/toon';

/**
 * The placeholder pictures for the art slots, drawn by the game itself: hero portraits, ability
 * icons, team emblems and arena posters. `npm run art` opens each `?shot=art-...` page at the
 * slot's size and saves it as a PNG under `assets/art/`. A real drawing replaces a file of the
 * same name; nothing here needs to change.
 */

const INK = '#141826';
const PAPER = '#f4ebd6';

/** A comic backdrop: sunburst rays and halftone dots in two colours. */
const backdrop = (g: CanvasRenderingContext2D, w: number, h: number, a: string, b: string, cx = 0.5, cy = 0.55): void => {
  g.fillStyle = a;
  g.fillRect(0, 0, w, h);
  g.save();
  g.translate(w * cx, h * cy);
  g.fillStyle = b;
  g.globalAlpha = 0.55;
  const rays = 18, r = Math.hypot(w, h);
  for (let i = 0; i < rays; i++) {
    const t0 = (i / rays) * Math.PI * 2, t1 = ((i + 0.5) / rays) * Math.PI * 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(Math.cos(t0) * r, Math.sin(t0) * r);
    g.lineTo(Math.cos(t1) * r, Math.sin(t1) * r);
    g.fill();
  }
  g.restore();
  g.globalAlpha = 0.28;
  g.fillStyle = INK;
  const step = Math.max(8, w / 40);
  for (let y = 0, row = 0; y < h + step; y += step * 0.86, row++) {
    for (let x = row % 2 ? step / 2 : 0; x < w + step; x += step) {
      const d = Math.hypot(x - w * cx, y - h * cy) / r;
      g.beginPath();
      g.arc(x, y, step * 0.42 * Math.min(1, d * 1.9), 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;
};

const frame = (g: CanvasRenderingContext2D, w: number, h: number, t: number): void => {
  g.strokeStyle = INK;
  g.lineWidth = t;
  g.strokeRect(t / 2, t / 2, w - t, h - t);
};

const lettering = (g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, maxWidth?: number): void => {
  g.font = `900 ${size}px "Impact", "Haettenschweiler", "Arial Black", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.save();
  g.translate(x, y);
  g.transform(1, -0.06, -0.14, 1, 0, 0);
  g.fillStyle = INK;
  g.fillText(text, size * 0.06, size * 0.07, maxWidth);
  g.lineWidth = size * 0.2;
  g.strokeStyle = INK;
  g.strokeText(text, 0, 0, maxWidth);
  g.fillStyle = fill;
  g.fillText(text, 0, 0, maxWidth);
  g.restore();
};

type Glyph = (g: CanvasRenderingContext2D) => void;
const poly = (g: CanvasRenderingContext2D, pts: number[]): void => {
  g.beginPath();
  for (let i = 0; i < pts.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, pts[i]!, pts[i + 1]!);
  g.closePath();
};
const inked = (g: CanvasRenderingContext2D): void => {
  g.fill();
  g.stroke();
};
/** One glyph per ability primitive, drawn in a 100 by 100 box about the origin. */
const GLYPHS: Record<PrimitiveKind, Glyph> = {
  hitscan: (g) => {
    g.beginPath();
    g.arc(0, 0, 26, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate((i * Math.PI) / 2);
      g.fillRect(-4, -44, 8, 26);
      g.strokeRect(-4, -44, 8, 26);
      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, 6, 0, Math.PI * 2);
    inked(g);
  },
  beam: (g) => {
    poly(g, [-44, 10, -10, -8, 44, -30, 44, -6, -4, 14, -44, 32]);
    inked(g);
    g.beginPath();
    g.arc(-32, 20, 14, 0, Math.PI * 2);
    inked(g);
  },
  projectile: (g) => {
    poly(g, [-46, 30, -8, -2, 4, 22]);
    inked(g);
    poly(g, [-40, 6, 0, -12, -6, 12]);
    inked(g);
    g.beginPath();
    g.arc(16, -14, 24, 0, Math.PI * 2);
    inked(g);
  },
  melee: (g) => {
    const pts: number[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, r = i % 2 ? 22 : 46 - (i % 3) * 5;
      pts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    poly(g, pts);
    inked(g);
  },
  dash: (g) => {
    for (const x of [-30, -2, 26]) {
      poly(g, [x - 14, -34, x + 14, 0, x - 14, 34, x - 2, 0]);
      inked(g);
    }
  },
  leap: (g) => {
    g.beginPath();
    g.arc(-4, 26, 40, Math.PI * 1.05, Math.PI * 1.8);
    g.lineWidth *= 2.4;
    g.stroke();
    g.lineWidth /= 2.4;
    poly(g, [40, 4, 12, -20, 44, -36]);
    inked(g);
  },
  barrier: (g) => {
    poly(g, [0, -44, 36, -30, 34, 8, 0, 44, -34, 8, -36, -30]);
    inked(g);
    g.beginPath();
    g.moveTo(0, -30);
    g.lineTo(0, 28);
    g.moveTo(-22, -8);
    g.lineTo(22, -8);
    g.stroke();
  },
  zone: (g) => {
    for (const r of [44, 28, 12]) {
      g.beginPath();
      g.ellipse(0, 12, r, r * 0.55, 0, 0, Math.PI * 2);
      if (r === 12) inked(g);
      else g.stroke();
    }
    poly(g, [0, -44, 10, -14, -10, -14]);
    inked(g);
  },
  mine: (g) => {
    for (let i = 0; i < 8; i++) {
      g.save();
      g.rotate((i * Math.PI) / 4);
      poly(g, [-7, -24, 0, -46, 7, -24]);
      inked(g);
      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, 26, 0, Math.PI * 2);
    inked(g);
    g.beginPath();
    g.arc(0, 0, 8, 0, Math.PI * 2);
    g.stroke();
  },
  selfBuff: (g) => {
    poly(g, [0, -46, 34, -8, 14, -8, 14, 14, -14, 14, -14, -8, -34, -8]);
    inked(g);
    g.fillRect(-14, 24, 28, 10);
    g.strokeRect(-14, 24, 28, 10);
  },
  allyBuff: (g) => {
    poly(g, [-12, -42, 12, -42, 12, -12, 42, -12, 42, 12, 12, 12, 12, 42, -12, 42, -12, 12, -42, 12, -42, -12, -12, -12]);
    inked(g);
  },
  areaBuff: (g) => {
    g.beginPath();
    g.arc(0, 0, 44, 0, Math.PI * 2);
    g.stroke();
    poly(g, [-8, -28, 8, -28, 8, -8, 28, -8, 28, 8, 8, 8, 8, 28, -8, 28, -8, 8, -28, 8, -28, -8, -8, -8]);
    inked(g);
  },
};

const canvas2d = (): { g: CanvasRenderingContext2D; w: number; h: number } => {
  const c = document.createElement('canvas');
  c.width = window.innerWidth;
  c.height = window.innerHeight;
  c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:5';
  // Nothing but the picture: no page colour behind transparent corners.
  document.documentElement.style.background = document.body.style.background = 'transparent';
  document.body.appendChild(c);
  return { g: c.getContext('2d')!, w: c.width, h: c.height };
};

const done = (): void => {
  (window as unknown as { __shot?: object }).__shot = { ready: true, frame: 60 };
};

const drawIcon = (hero: HeroDef, slot: number): void => {
  const { g, w, h } = canvas2d();
  const look = hero.display.look;
  backdrop(g, w, h, slot === 2 ? look.accent : look.primary, slot === 2 ? PAPER : look.accent, 0.5, 0.5);
  const kind = abilityOf(hero, slot).primitives[0]!.kind;
  g.save();
  g.translate(w / 2, h / 2);
  g.scale(w / 128, h / 128);
  g.lineJoin = 'round';
  g.lineWidth = 7;
  g.strokeStyle = INK;
  g.fillStyle = slot === 2 ? look.primary : PAPER;
  if (slot === 2) {
    // An ultimate sits on a starburst.
    g.save();
    g.fillStyle = PAPER;
    GLYPHS.melee(g);
    g.restore();
    g.scale(0.62, 0.62);
  }
  GLYPHS[kind](g);
  g.restore();
  frame(g, w, h, w * 0.07);
  done();
};

const drawEmblem = (team: 0 | 1): void => {
  const { g, w, h } = canvas2d();
  const t = TEAMS[team];
  g.clearRect(0, 0, w, h);
  document.getElementById('game')?.remove();
  g.save();
  g.translate(w / 2, h / 2);
  g.scale(w / 256, h / 256);
  g.lineJoin = 'round';
  g.strokeStyle = INK;
  g.lineWidth = 12;
  // Shield.
  poly(g, [0, -112, 96, -82, 90, 20, 0, 114, -90, 20, -96, -82]);
  g.fillStyle = t.color;
  inked(g);
  g.save();
  g.clip();
  g.fillStyle = t.accent;
  g.globalAlpha = 0.5;
  for (let y = -110; y < 120; y += 16) for (let x = -100 + ((y / 16) % 2 ? 8 : 0); x < 100; x += 16) {
    g.beginPath();
    g.arc(x, y, Math.max(0, (y + 110) / 40), 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  g.fillStyle = PAPER;
  g.lineWidth = 9;
  if (team === 0) {
    // Tidewardens: a lighthouse over waves.
    poly(g, [-18, 40, -10, -50, 10, -50, 18, 40]);
    inked(g);
    poly(g, [-22, -50, 22, -50, 14, -72, -14, -72]);
    g.fillStyle = t.accent;
    inked(g);
    g.fillStyle = PAPER;
    for (const y of [52, 74]) {
      g.beginPath();
      g.moveTo(-62, y);
      g.bezierCurveTo(-40, y - 22, -24, y + 18, 0, y);
      g.bezierCurveTo(24, y - 18, 40, y + 22, 62, y);
      g.stroke();
    }
  } else {
    // Emberjacks: a pick-hammer in a flame.
    g.fillStyle = t.accent;
    g.beginPath();
    g.moveTo(0, -78);
    g.bezierCurveTo(60, -20, 56, 50, 0, 70);
    g.bezierCurveTo(-56, 50, -60, -20, -22, -40);
    g.bezierCurveTo(-18, -20, -4, -30, 0, -78);
    inked(g);
    g.fillStyle = PAPER;
    g.save();
    g.rotate(-0.6);
    g.fillRect(-7, -34, 14, 86);
    g.strokeRect(-7, -34, 14, 86);
    poly(g, [-40, -38, 40, -38, 30, -14, -30, -14]);
    inked(g);
    g.restore();
  }
  g.restore();
  done();
};

/** A hero rendered over a 2D backdrop, with optional lettering on top. */
const heroPicture = (canvas: HTMLCanvasElement, hero: HeroDef, team: number, o: { bust: boolean; yaw: number; caption?: string; title?: string; colors: [string, string] }): void => {
  const w = window.innerWidth, h = window.innerHeight;
  const back = document.createElement('canvas');
  back.width = w;
  back.height = h;
  backdrop(back.getContext('2d')!, w, h, o.colors[0], o.colors[1], 0.5, o.bust ? 0.5 : 0.42);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  const tex = new THREE.CanvasTexture(back);
  tex.colorSpace = THREE.SRGBColorSpace;
  scene.background = tex;
  const view = new CharacterView(hero, team);
  view.group.rotation.y = Math.PI + o.yaw;
  scene.add(view.group);
  const camera = new THREE.PerspectiveCamera(o.bust ? 24 : 30, w / h, 0.1, 50);
  const top = 1.8 * view.size;
  if (o.bust) {
    camera.position.set(0.25, top * 0.86, 2.6 * view.size);
    camera.lookAt(0, top * 0.8, 0);
  } else {
    camera.position.set(0.5, top * 0.62, 5.4 * view.size * Math.max(1, (h / w) * 0.62));
    camera.lookAt(0, top * (o.title ? 0.42 : 0.5), 0);
  }
  TOON.sunDir.value.set(0.55, 0.7, 0.75).normalize();
  const state = { ...idleAnim(), pitch: 0.08 };
  for (let i = 0; i < 60; i++) view.update(state, 1 / 60);
  renderer.render(scene, camera);
  const { g } = canvas2d();
  if (o.title) lettering(g, o.title, w / 2, h * 0.115, h * 0.105, '#ffe14d', w * 0.86);
  if (o.caption) {
    const bh = h * 0.1;
    g.fillStyle = '#ffe14d';
    g.fillRect(w * 0.06, h * 0.86, w * 0.88, bh);
    g.strokeStyle = INK;
    g.lineWidth = w * 0.014;
    g.strokeRect(w * 0.06, h * 0.86, w * 0.88, bh);
    g.fillStyle = INK;
    g.font = `800 ${bh * 0.42}px "Trebuchet MS", "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(o.caption, w / 2, h * 0.86 + bh / 2, w * 0.82);
  }
  frame(g, w, h, w * 0.035);
  done();
};

/** What each poster shows: a hero, a headline and a caption. Posters cycle through the playable heroes. */
const POSTERS: { title: string; caption: (h: HeroDef) => string; team: number }[] = [
  { title: 'WANTED!', caption: (h) => `${h.display.name}: last seen near ${WORLD.arena}`, team: 1 },
  { title: `HOLD THE YARD`, caption: () => `${TEAMS[0].name}: ${TEAMS[0].motto}`, team: 0 },
  { title: 'LUMEN PAYS', caption: () => `${TEAMS[1].name}: ${TEAMS[1].motto}`, team: 1 },
  { title: WORLD.city.toUpperCase(), caption: () => 'Shard-fall tonight. Bring a crew.', team: 0 },
];
export const POSTER_COUNT = POSTERS.length;

/** Every art slot: its file name and pixel size. The capture script and the art test read this. */
export const artSlots = (): { name: string; w: number; h: number }[] => [
  ...PLAYABLE_HEROES.map((h) => ({ name: `portrait-${h.id}`, w: 512, h: 512 })),
  ...PLAYABLE_HEROES.flatMap((h) => [0, 1, 2].map((s) => ({ name: `icon-${h.id}-${s}`, w: 128, h: 128 }))),
  { name: 'emblem-a', w: 256, h: 256 },
  { name: 'emblem-b', w: 256, h: 256 },
  ...POSTERS.map((_, i) => ({ name: `poster-${i + 1}`, w: 512, h: 768 })),
];

/** Draw one art slot. Returns false when `name` is not an art scene. */
export const runArtShot = (canvas: HTMLCanvasElement, name: string): boolean => {
  const [, kind, a, b] = name.split('-');
  if (!name.startsWith('art-')) return false;
  if (kind === 'list') {
    (window as unknown as { __art?: object }).__art = artSlots();
    done();
    return true;
  }
  const hero = PLAYABLE_HEROES.find((h) => h.id === a);
  if (kind === 'portrait' && hero) {
    heroPicture(canvas, hero, 0, { bust: true, yaw: -0.5, colors: [hero.display.look.accent, hero.display.look.secondary] });
  } else if (kind === 'icon' && hero) {
    drawIcon(hero, Number(b));
  } else if (kind === 'emblem') {
    drawEmblem(a === 'b' ? 1 : 0);
  } else if (kind === 'poster') {
    const i = Math.max(0, Math.min(POSTERS.length - 1, Number(a) - 1));
    const p = POSTERS[i]!;
    const h = PLAYABLE_HEROES[i % PLAYABLE_HEROES.length]!;
    heroPicture(canvas, h, p.team, { bust: false, yaw: i % 2 ? 0.45 : -0.45, title: p.title, caption: p.caption(h), colors: [TEAMS[p.team as 0 | 1].color, TEAMS[p.team as 0 | 1].accent] });
  } else {
    return false;
  }
  return true;
};
