import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '@game/shared';
import { MONTAGE_ORDER, planMontage, type Plan } from './montagePlan';
import { findMoments, recordMatch, type Tape } from './trailerMatch';

describe('the montage cut', () => {
  let tape: Tape;
  let plan: Plan;
  beforeAll(async () => {
    await initPhysics();
    tape = recordMatch(19, 60 * 240);
    plan = planMontage(tape, findMoments(tape));
  });

  it('runs between one and one and a half minutes', () => {
    const seconds = plan.shots.reduce((s, x) => s + x.ticks, 0) / 60;
    expect(seconds).toBeGreaterThanOrEqual(60);
    expect(seconds).toBeLessThanOrEqual(90);
  });

  it('shows every hero using every ability, and says so only where it is true', () => {
    expect(plan.missing).toEqual([]);
    for (const hero of MONTAGE_ORDER) expect([...plan.shown[hero]!].sort()).toEqual([0, 1, 2]);
    // Every label for an ability is at a tick on which the followed hero really cast it.
    for (const shot of plan.shots) {
      for (const note of shot.notes.filter((n) => n.key)) {
        expect(tape.events[note.tick]!.some((e) => e.kind === 'cast' && e.player === shot.follow)).toBe(true);
      }
    }
  });

  it('has two uncut close fights, two slow stretches and a knock-out with its respawn', () => {
    const fights = plan.shots.filter((s) => s.kind === 'fight');
    expect(fights.length).toBeGreaterThanOrEqual(2);
    for (const f of fights) {
      expect(f.ticks / 60).toBeGreaterThanOrEqual(6);
      expect(f.ticks / 60).toBeLessThanOrEqual(10);
    }
    const death = plan.shots.find((s) => s.kind === 'death')!;
    expect(death).toBeDefined();
    const alive = (t: number): boolean => tape.players[t]![death.follow]!.alive;
    expect(alive(death.tick0)).toBe(true);
    expect(alive(death.tick0 + death.ticks - 1)).toBe(true);
    let down = 0;
    for (let t = death.tick0; t < death.tick0 + death.ticks; t++) if (!alive(t)) down++;
    expect(down).toBeGreaterThan(60);
    // The walk out at the start is one slow stretch; the walk back after the respawn is the other.
    expect(plan.shots.filter((s) => s.kind === 'slow').length).toBeGreaterThanOrEqual(1);
    expect(death.notes.some((n) => n.text.startsWith('Slow time'))).toBe(true);
  });

  it('keeps every shot inside the tape', () => {
    for (const s of plan.shots) {
      expect(s.tick0).toBeGreaterThanOrEqual(0);
      expect(s.tick0 + s.ticks).toBeLessThan(tape.ticks);
    }
  });
});
