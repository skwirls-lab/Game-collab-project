import { describe, expect, it } from 'vitest';
import { parseParams } from './params';

describe('parseParams', () => {
  it('reads and sanitises options', () => {
    const p = parseParams('?room=ab1cd&name=Pip&lag=100&jitter=20&loss=2&debug=1&autoplay=1&quality=low&team=b');
    expect(p).toMatchObject({ room: 'ABCD', name: 'Pip', lag: 100, jitter: 20, loss: 2, debug: true, autoplay: 'wander', quality: 'low', team: 1 });
  });
  it('has safe defaults', () => {
    const p = parseParams('?lag=abc&loss=-5&quality=ultra');
    expect(p).toMatchObject({ room: '', lag: 0, loss: 0, quality: 'medium', debug: false, team: null });
  });
  it('defaults to the arena view for people and to first person under automation, unless the address says', () => {
    expect(parseParams('').view).toBe('arena');
    expect(parseParams('', true).view).toBe('fp');
    expect(parseParams('?view=arena', true).view).toBe('arena');
    expect(parseParams('?view=fp').view).toBe('fp');
    expect(parseParams('?view=sideways').view).toBe('arena');
    expect(parseParams('?at=1,2,-3.5').at).toEqual({ x: 1, y: 2, z: -3.5 });
    expect(parseParams('?at=1,2').at).toBeNull();
  });
  it('shows the landing screen only when the address does not already say where to go', () => {
    expect(parseParams('').landing).toBe(true);
    expect(parseParams('?name=Pip&quality=low&debug=1').landing).toBe(true);
    for (const direct of ['?room=ABCD', '?autoplay=bot', '?range=1', '?shot=hero', '?mode=control', '?play=1']) expect(parseParams(direct).landing, direct).toBe(false);
  });
});
