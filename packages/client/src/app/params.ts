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
  /** '' (off), 'wander', 'duel', 'kit' or 'bot' (a bot brain plays, and clicks through the lobby). `autoplay=1` means wander. */
  autoplay: '' | 'wander' | 'duel' | 'kit' | 'bot';
  range: boolean;
  /** Ask for a short match when creating the room. */
  short: boolean;
  shot: string;
  determinism: boolean;
  /** Show the landing screen instead of joining: true unless the address already says where to go. */
  landing: boolean;
  /** `arena`: angled top-down camera with a mouse cursor. `fp`: first person. */
  view: 'arena' | 'fp';
  /** Review screenshots only (arena view): draw the hero and camera at this spot instead of where the hero is. */
  at: { x: number; y: number; z: number } | null;
}

/** Any of these in the address means "go straight in" (`play` is what the landing screen's Play button sets). */
const DIRECT_KEYS = ['room', 'autoplay', 'range', 'shot', 'mode', 'play'] as const;

/**
 * Parse the page's query string into game options (see INSTRUCTIONS 5.11).
 * `automated` is true in a browser driven by automation: there the view stays first person unless
 * the address asks for the arena view, so the browser tests written for first person keep testing it.
 */
export const parseParams = (search: string, automated = false): Params => {
  const q = new URLSearchParams(search);
  const num = (k: string): number => {
    const v = Number(q.get(k));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const quality = q.get('quality');
  const team = q.get('team');
  const view = q.get('view');
  const at = (q.get('at') ?? '').split(',').map(Number);
  return {
    room: (q.get('room') ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4),
    name: (q.get('name') ?? '').slice(0, 16),
    hero: q.get('hero') ?? '',
    team: team === '0' || team === 'a' ? 0 : team === '1' || team === 'b' ? 1 : null,
    mode: q.get('range') === '1' ? 'range' : (['control', 'tdm', 'range', 'free'].includes(q.get('mode') ?? '') ? q.get('mode')! : ''),
    bots: q.get('bots') ?? '',
    quality: quality === 'low' || quality === 'high' ? quality : 'medium',
    lag: num('lag'),
    jitter: num('jitter'),
    loss: Math.min(50, num('loss')),
    debug: q.get('debug') === '1',
    autoplay: q.get('autoplay') === 'bot' ? 'bot' : q.get('autoplay') === 'duel' ? 'duel' : q.get('autoplay') === 'kit' ? 'kit' : q.get('autoplay') === '1' || q.get('autoplay') === 'wander' ? 'wander' : '',
    range: q.get('range') === '1',
    short: q.get('short') === '1',
    shot: q.get('shot') ?? '',
    determinism: q.get('determinism') === '1',
    landing: !DIRECT_KEYS.some((k) => (q.get(k) ?? '') !== ''),
    view: view === 'arena' || view === 'fp' ? view : automated ? 'fp' : 'arena',
    at: at.length === 3 && at.every(Number.isFinite) ? { x: at[0]!, y: at[1]!, z: at[2]! } : null,
  };
};
