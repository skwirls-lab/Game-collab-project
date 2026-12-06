import { describe, expect, it } from 'vitest';
import { beaconYard, practiceRange } from '@game/shared';
import { KERB_HEIGHT, arenaViewBoxes } from './arenaTrim';

describe('what the arena view leaves out of the picture', () => {
  it('takes the roofs off both spawn rooms and nothing else', () => {
    const before = structuredClone(beaconYard.boxes);
    const drawn = arenaViewBoxes(beaconYard);
    expect(beaconYard.boxes.length - drawn.length).toBe(2);
    const gone = beaconYard.boxes.filter((b) => !drawn.some((d) => d.c[0] === b.c[0] && d.c[2] === b.c[2] && d.s[0] === b.s[0] && d.s[2] === b.s[2] && d.tag === b.tag));
    expect(gone.map((b) => b.tag).sort()).toEqual(['spawnA', 'spawnB']);
    for (const b of gone) expect(b.c[1] - b.s[1] / 2).toBeGreaterThanOrEqual(4);
    // The gantry deck is overhead too, but it is ground to stand on: it stays.
    expect(drawn.some((b) => b.tag === 'metal' && b.s[1] < 0.3 && b.c[1] > 3)).toBe(true);
    // The map itself, which collision is built from, is untouched.
    expect(beaconYard.boxes).toEqual(before);
  });
  it('lowers the boundary wall on the camera side to a kerb, on both maps', () => {
    for (const map of [beaconYard, practiceRange]) {
      const drawn = arenaViewBoxes(map);
      const south = drawn.filter((b) => b.tag === 'wall' && b.c[2] > 0 && b.s[0] > 20);
      expect(south, map.id).toHaveLength(1);
      expect(south[0]!.s[1]).toBe(KERB_HEIGHT);
      expect(south[0]!.c[1] - south[0]!.s[1] / 2).toBe(0);
      // The far wall keeps its height.
      const north = drawn.filter((b) => b.tag === 'wall' && b.c[2] < 0 && b.s[0] > 20 && b.s[2] <= 1);
      expect(north[0]!.s[1]).toBeGreaterThan(5);
    }
  });
});
