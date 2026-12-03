import { beforeAll, describe, expect, it } from 'vitest';
import { testArena } from '../maps/testArena';
import { initPhysics } from './collision';
import { runDeterminismScript } from './determinism';

beforeAll(() => initPhysics());

describe('determinism', () => {
  it('gives the same hash on repeated runs', () => {
    const a = runDeterminismScript(testArena, 1234, 1800);
    const b = runDeterminismScript(testArena, 1234, 1800);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });
  it('gives different hashes for different seeds', () => {
    expect(runDeterminismScript(testArena, 1, 600)).not.toBe(runDeterminismScript(testArena, 2, 600));
  });
});
