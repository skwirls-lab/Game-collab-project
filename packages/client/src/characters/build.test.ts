import { describe, expect, it } from 'vitest';
import { HEROES } from '@game/shared';
import { buildCharacter, KNOWN_PIECES, KNOWN_WEAPONS } from './build';
import { BONES } from './rig';

describe('character builder', () => {
  for (const hero of HEROES) {
    it(`builds ${hero.id} with every part it names`, () => {
      const built = buildCharacter(hero.display.look);
      expect(built.unknown).toEqual([]);
      const pos = built.geometry.getAttribute('position');
      expect(pos.count).toBeGreaterThan(500);
      // Six heroes drawn twice each (body and outline) at 12,000 triangles is 144,000, which leaves
      // over 100,000 of the 250,000 budget for the arena and effects.
      expect(pos.count / 3).toBeLessThan(12000);
      for (const name of ['normal', 'aHullN', 'aCol', 'skinIndex', 'skinWeight']) expect(built.geometry.getAttribute(name).count).toBe(pos.count);
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
        expect(built.geometry.getAttribute('skinIndex').getX(i)).toBeLessThan(BONES.length);
      }
      // Feet on the ground, head near the hitbox's head, nothing wildly outside the capsule.
      built.geometry.computeBoundingBox();
      const box = built.geometry.boundingBox!;
      expect(box.min.y).toBeGreaterThan(-0.05);
      expect(box.max.y).toBeGreaterThan(1.6);
      expect(box.max.y).toBeLessThan(2.3);
    });
    it(`builds first-person arms for ${hero.id}`, () => {
      const fp = buildCharacter(hero.display.look, true);
      const full = buildCharacter(hero.display.look);
      expect(fp.geometry.getAttribute('position').count).toBeGreaterThan(100);
      expect(fp.geometry.getAttribute('position').count).toBeLessThan(full.geometry.getAttribute('position').count);
    });
  }

  it('reports parts it does not know instead of failing', () => {
    const look = { ...HEROES[2]!.display.look, parts: ['noSuchPart'], weapon: 'noSuchWeapon' };
    expect(buildCharacter(look).unknown).toEqual(['noSuchPart', 'noSuchWeapon']);
  });

  it('has a piece for every part and weapon named by a hero', () => {
    for (const hero of HEROES) {
      for (const part of hero.display.look.parts) expect(KNOWN_PIECES).toContain(part);
      expect(KNOWN_WEAPONS).toContain(hero.display.look.weapon);
    }
  });
});
