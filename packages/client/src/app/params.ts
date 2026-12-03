export interface Params {
  room: string;
  name: string;
  hero: string;
  team: number | null;
  mode: string;
  bots: string;
  quality: 'low' | 'medium' | 'high';
  lag: number;
  jitter: number;
  loss: number;
  debug: boolean;
  /** '' (off), 'wander', 'duel' or 'kit'. `autoplay=1` means wander. */
  autoplay: '' | 'wander' | 'duel' | 'kit';
  range: boolean;
  shot: string;
  determinism: boolean;
}

/** Parse the page's query string into game options (see INSTRUCTIONS 5.11). */
export const parseParams = (search: string): Params => {
  const q = new URLSearchParams(search);
  const num = (k: string): number => {
    const v = Number(q.get(k));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const quality = q.get('quality');
  const team = q.get('team');
  return {
    room: (q.get('room') ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4),
    name: (q.get('name') ?? '').slice(0, 16),
    hero: q.get('hero') ?? '',
    team: team === '0' || team === 'a' ? 0 : team === '1' || team === 'b' ? 1 : null,
    mode: q.get('mode') ?? '',
    bots: q.get('bots') ?? '',
    quality: quality === 'low' || quality === 'high' ? quality : 'medium',
    lag: num('lag'),
    jitter: num('jitter'),
    loss: Math.min(50, num('loss')),
    debug: q.get('debug') === '1',
    autoplay: q.get('autoplay') === 'duel' ? 'duel' : q.get('autoplay') === 'kit' ? 'kit' : q.get('autoplay') === '1' || q.get('autoplay') === 'wander' ? 'wander' : '',
    range: q.get('range') === '1',
    shot: q.get('shot') ?? '',
    determinism: q.get('determinism') === '1',
  };
};
