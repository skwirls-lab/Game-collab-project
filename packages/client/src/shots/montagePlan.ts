import { abilityOf, type HeroDef } from '@game/shared';
import type { Moments, Tape } from './trailerMatch';

/**
 * The cut of the gameplay montage, chosen from a recorded match's events. No DOM and no renderer, so it can be
 * printed and tested in Node. Every shot follows one hero, in real time, with no cuts inside it.
 */

const TPS = 60;
/** Roughly how far from the followed hero another hero is still in the picture (m). */
const ON_SCREEN = 6.5;
/** The montage's heroes, in the order their clips are shown. */
export const MONTAGE_ORDER = ['bulwark', 'skirmisher', 'mender', 'ravager', 'longshot', 'hexer'];

export type PlanKind = 'title' | 'slow' | 'fight' | 'hero' | 'ability' | 'death' | 'end';

/** A label that comes up at a moment of the tape: an ability being used, a knock-out, a respawn. */
export interface PlanNote { tick: number; text: string; sub: string; key?: string }

export interface PlanShot {
  name: string;
  kind: PlanKind;
  /** The player followed. */
  follow: number;
  /** First tick shown, and how many. */
  tick0: number;
  ticks: number;
  /** The lower-third label held through the shot, and a second line under it. */
  caption: string;
  sub: string;
  notes: PlanNote[];
}

export interface Plan {
  shots: PlanShot[];
  /** Ability slots (0, 1, 2) each hero is seen using, by hero id. */
  shown: Record<string, number[]>;
  /** `hero slot` for every ability the match has no clean use of. */
  missing: string[];
}

const KEYS = ['Shift', 'E', 'Q'];
const sec = (ticks: number): number => Math.round(ticks / TPS);

export const planMontage = (tape: Tape, m: Moments): Plan => {
  const heroes = tape.env.heroes;
  const first = tape.players[0]!;
  const heroOf = (id: number): HeroDef => heroes[first[id]!.hero]!;
  const playerOf = (heroId: string): number => first.findIndex((p) => heroes[p.hero]?.id === heroId);
  const C = tape.env.map.point.center;
  const R = tape.env.map.point.radius;
  const at = (t: number, id: number) => tape.players[Math.max(0, Math.min(tape.ticks - 1, t))]![id]!;
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);
  const aliveThrough = (id: number, a: number, b: number): boolean => {
    for (let t = Math.max(0, a); t <= Math.min(tape.ticks - 1, b); t += 2) if (!at(t, id).alive) return false;
    return true;
  };
  const role = (h: HeroDef): string => (h.role === 'tank' ? 'Tank' : h.role === 'support' ? 'Support' : 'Damage');

  const used: [number, number][] = [];
  const free = (a: number, b: number): boolean => a >= m.start - 60 && b < m.end - 30 && used.every(([x, y]) => b < x || a > y);
  const claim = (a: number, b: number): void => void used.push([a, b]);

  const allCasts = [...m.casts, ...m.ults];
  /** What the followed hero does in a stretch, as labels. */
  const notesFor = (id: number, a: number, b: number): PlanNote[] => {
    const out: PlanNote[] = [];
    const hero = heroOf(id);
    for (const c of allCasts) {
      if (c.player !== id || c.tick < a || c.tick > b) continue;
      const ab = abilityOf(hero, c.slot);
      out.push({ tick: c.tick, text: c.slot === 2 ? `Ultimate: ${ab.name}` : ab.name, sub: ab.description, key: KEYS[c.slot] });
    }
    for (const k of m.kills) {
      if (k.tick < a || k.tick > b) continue;
      if (k.killer === id && k.victim !== id) out.push({ tick: k.tick, text: `Knock-out: ${heroOf(k.victim).display.name.split(' ')[0]}`, sub: '' });
      if (k.victim === id) out.push({ tick: k.tick, text: 'Knocked out', sub: `by ${heroOf(k.killer).display.name.split(' ')[0]}` });
    }
    return out.sort((x, y) => x.tick - y.tick);
  };
  /** Hits the hero gives or takes at a range where both fit on screen. */
  const action = (id: number, a: number, b: number): number => m.hits.reduce((s, h) => {
    if (h.tick < a || h.tick > b || (h.attacker !== id && h.victim !== id)) return s;
    const me = at(h.tick, id).pos, other = at(h.tick, h.attacker === id ? h.victim : h.attacker).pos;
    return s + (dist(me, other) < ON_SCREEN ? h.amount : h.amount * 0.3);
  }, 0);
  /** How many other heroes are close to this one, on average over a stretch. */
  const crowd = (id: number, a: number, b: number, within = ON_SCREEN): number => {
    let sum = 0, n = 0;
    for (let t = a; t <= b; t += 12) {
      const me = at(t, id);
      sum += tape.players[t]!.filter((p) => p.id !== id && p.alive && dist(p.pos, me.pos) < within).length;
      n++;
    }
    return sum / Math.max(1, n);
  };
  const slotsIn = (id: number, a: number, b: number): number[] => [...new Set(allCasts.filter((c) => c.player === id && c.tick >= a && c.tick <= b).map((c) => c.slot))];

  const shots: PlanShot[] = [];
  const shown: Record<string, number[]> = Object.fromEntries(MONTAGE_ORDER.map((h) => [h, []]));
  const see = (id: number, a: number, b: number): void => {
    const list = shown[heroOf(id).id];
    if (list) for (const s of slotsIn(id, a, b)) if (!list.includes(s)) list.push(s);
  };
  const heroCaption = (id: number): string => `${heroOf(id).display.name} · ${role(heroOf(id))}`;

  // --- Slow time 1: the walk from the spawn room to the point at the start of the match ---------------
  const arrive = (id: number, from: number): number => {
    for (let t = from; t < tape.ticks; t++) {
      const p = at(t, id);
      if (!p.alive) return -1;
      if (dist(p.pos, C) < R + 1.5) return t;
      if (m.hits.some((h) => h.tick === t && (h.attacker === id || h.victim === id))) return t;
    }
    return -1;
  };
  const walker = playerOf('skirmisher');
  const walkEnd = arrive(walker, m.start);
  const walkLen = Math.min(walkEnd - m.start, 12 * TPS);
  const title: PlanShot = { name: 'title', kind: 'title', follow: walker, tick0: m.start - 190, ticks: 150, caption: '', sub: '', notes: [] };
  const walk: PlanShot = {
    name: 'slow-walk-out', kind: 'slow', follow: walker, tick0: m.start - 40, ticks: 40 + walkLen + 45,
    caption: `Slow time: the walk from spawn to the point takes ${sec(walkLen)} seconds`, sub: `Every match starts like this. Following ${heroOf(walker).display.name}`, notes: [],
  };
  claim(0, walk.tick0 + walk.ticks);

  // --- Two close fights, uncut ---------------------------------------------------------------------
  const FIGHT = 8 * TPS;
  interface Pick { id: number; t0: number; score: number }
  const fightPick = (taken: number[], avoid: [number, number][]): Pick | null => {
    let top: Pick | null = null;
    for (const heroId of MONTAGE_ORDER) {
      const id = playerOf(heroId);
      if (taken.includes(id)) continue;
      for (let t0 = m.start + 300; t0 + FIGHT < m.end; t0 += 20) {
        if (!free(t0, t0 + FIGHT) || avoid.some(([x, y]) => t0 < y + 600 && t0 + FIGHT > x - 600) || !aliveThrough(id, t0, t0 + FIGHT)) continue;
        const near = crowd(id, t0, t0 + FIGHT);
        if (near < 1.8) continue;
        const slots = slotsIn(id, t0 + 50, t0 + FIGHT - 90).length;
        const onPoint = dist(at(t0 + FIGHT / 2, id).pos, C) < R + 4 ? 1.25 : 1;
        const score = (near * 260 + Math.min(900, action(id, t0, t0 + FIGHT)) + slots * 350) * onPoint;
        if (!top || score > top.score) top = { id, t0, score };
      }
    }
    return top;
  };
  const fights: Pick[] = [];
  for (let i = 0; i < 2; i++) {
    const f = fightPick(fights.map((x) => x.id), fights.map((x) => [x.t0, x.t0 + FIGHT]));
    if (!f) break;
    fights.push(f);
    claim(f.t0, f.t0 + FIGHT);
  }

  // --- A clip for each hero ---------------------------------------------------------------------------
  const HERO = 6 * TPS;
  const heroPick = (id: number): Pick | null => {
    let top: Pick | null = null;
    for (let t0 = m.start + 300; t0 + HERO < m.end; t0 += 15) {
      if (!free(t0, t0 + HERO) || !aliveThrough(id, t0, t0 + HERO)) continue;
      const slots = slotsIn(id, t0 + 50, t0 + HERO - 100);
      if (slots.length === 0) continue;
      const score = slots.length * 1000 + (slots.includes(2) ? 500 : 0) + Math.min(700, action(id, t0, t0 + HERO)) + crowd(id, t0, t0 + HERO) * 80;
      if (!top || score > top.score) top = { id, t0, score };
    }
    return top;
  };
  const heroShots = new Map<string, PlanShot[]>();
  for (const heroId of MONTAGE_ORDER) {
    const id = playerOf(heroId);
    const list: PlanShot[] = [];
    const fight = fights.find((f) => f.id === id);
    if (fight) {
      list.push({
        name: `fight-${heroId}`, kind: 'fight', follow: id, tick0: fight.t0, ticks: FIGHT,
        caption: heroCaption(id), sub: `Close fight, ${sec(FIGHT)} seconds uncut, normal speed`, notes: notesFor(id, fight.t0, fight.t0 + FIGHT),
      });
      see(id, fight.t0 + 20, fight.t0 + FIGHT - 45);
    } else {
      const pick = heroPick(id);
      if (pick) {
        claim(pick.t0, pick.t0 + HERO);
        list.push({ name: `hero-${heroId}`, kind: 'hero', follow: id, tick0: pick.t0, ticks: HERO, caption: heroCaption(id), sub: heroOf(id).primary.name, notes: notesFor(id, pick.t0, pick.t0 + HERO) });
        see(id, pick.t0 + 20, pick.t0 + HERO - 45);
      }
    }
    heroShots.set(heroId, list);
  }
  // Whatever each hero has not been seen using yet gets a short clip of its own.
  const missing: string[] = [];
  const LEAD = 70, TAIL = 150;
  for (const heroId of MONTAGE_ORDER) {
    const id = playerOf(heroId);
    for (const slot of [0, 1, 2]) {
      if (shown[heroId]!.includes(slot)) continue;
      const mine = allCasts.filter((c) => c.player === id && c.slot === slot && c.tick - LEAD > m.start && c.tick + TAIL + 60 < m.end && aliveThrough(id, c.tick - LEAD, c.tick + 50));
      const worth = (c: { tick: number; damage: number; kills: number }): number => c.damage + c.kills * 150 + action(id, c.tick - LEAD, c.tick + TAIL);
      // Best: a stretch nothing else shows, with the hero standing to the end of it. Failing that, any use at all.
      const best = [
        mine.filter((c) => free(c.tick - LEAD, c.tick + TAIL) && aliveThrough(id, c.tick, c.tick + TAIL)),
        mine.filter((c) => aliveThrough(id, c.tick, c.tick + TAIL)),
        mine,
      ].find((l) => l.length > 0)?.sort((a, b) => worth(b) - worth(a))[0];
      if (!best) {
        missing.push(`${heroId} ${abilityOf(heroOf(id), slot).name}`);
        continue;
      }
      // An ultimate that lasts is watched a little longer.
      const tail = slot === 2 ? TAIL + 60 : TAIL;
      claim(best.tick - LEAD, best.tick + tail);
      heroShots.get(heroId)!.push({
        name: `${slot === 2 ? 'ult' : 'ability'}-${heroId}-${slot}`, kind: 'ability', follow: id, tick0: best.tick - LEAD, ticks: LEAD + tail,
        caption: heroCaption(id), sub: heroOf(id).primary.name, notes: notesFor(id, best.tick - LEAD, best.tick + tail),
      });
      see(id, best.tick - LEAD, best.tick + tail);
    }
  }

  // --- Knocked out, the wait, and the walk back -------------------------------------------------------
  let death: PlanShot | null = null;
  let deathScore = Infinity;
  for (const k of m.kills) {
    const t0 = k.tick - 150;
    let back = -1;
    for (let t = k.tick + 1; t < tape.ticks; t++) if (at(t, k.victim).alive) { back = t; break; }
    if (back < 0 || !aliveThrough(k.victim, t0, k.tick - 1)) continue;
    const there = arrive(k.victim, back + 1);
    if (there < 0 || there >= m.end) continue;
    const end = there + 50;
    // The shortest honest one: the montage is short, and the wait is the same length every time.
    const overlap = used.some(([x, y]) => t0 < y && end > x) ? 600 : 0;
    const len = end - t0 + overlap;
    if (len < deathScore) {
      deathScore = len;
      const v = heroOf(k.victim);
      death = {
        name: `ko-respawn-${v.id}`, kind: 'death', follow: k.victim, tick0: t0, ticks: end - t0,
        caption: `${v.display.name} · knocked out, then back`, sub: `Uncut: ${sec(back - k.tick)} seconds waiting, ${sec(there - back)} seconds walking back`,
        notes: [
          ...notesFor(k.victim, t0, end),
          { tick: back, text: `Slow time: walking back from spawn, ${sec(there - back)} seconds`, sub: '' },
        ].sort((x, y) => x.tick - y.tick),
      };
    }
  }

  // --- Slow time: holding the point with nobody to fight -------------------------------------------------
  let hold: PlanShot | null = null;
  const HOLD = 6 * TPS;
  for (let t0 = m.start + 600; t0 + HOLD < m.end && !hold; t0 += 30) {
    if (!free(t0, t0 + HOLD)) continue;
    if (m.hits.some((h) => h.tick >= t0 - 30 && h.tick <= t0 + HOLD)) continue;
    for (const heroId of MONTAGE_ORDER) {
      const id = playerOf(heroId);
      let on = true;
      for (let t = t0; t <= t0 + HOLD; t += 10) if (!at(t, id).alive || dist(at(t, id).pos, C) > R + 0.5) on = false;
      if (!on) continue;
      // How long the quiet really lasts around this stretch.
      let a = t0, b = t0 + HOLD;
      while (a > m.start && !m.hits.some((h) => h.tick === a - 1)) a--;
      while (b < m.end && !m.hits.some((h) => h.tick === b + 1)) b++;
      hold = {
        name: `slow-hold-${heroId}`, kind: 'slow', follow: id, tick0: t0, ticks: HOLD,
        caption: `Slow time: holding the point, nobody to fight`, sub: `${sec(HOLD)} seconds shown of ${sec(b - a)} without a shot landing. Following ${heroOf(id).display.name}`, notes: notesFor(id, t0, t0 + HOLD),
      };
      break;
    }
  }

  // --- The order: start of the match, heroes with the fights among them, the quiet parts between --------
  shots.push(title, walk);
  MONTAGE_ORDER.forEach((heroId, i) => {
    shots.push(...heroShots.get(heroId)!);
    if (i === 1 && hold) shots.push(hold);
    if (i === 3 && death) shots.push(death);
  });
  const last = shots[shots.length - 1]!;
  shots.push({ name: 'end', kind: 'end', follow: last.follow, tick0: Math.min(m.end - 200, last.tick0 + last.ticks), ticks: 120, caption: '', sub: '', notes: [] });
  return { shots, shown, missing };
};
