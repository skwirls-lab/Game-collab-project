import type { Vec3 } from '../math/vec';

/** Codes for one-off announcements (mode changes, match flow). */
export type AnnounceCode =
  | 'pointCaptured'
  | 'pointContested'
  | 'overtime'
  | 'matchStart'
  | 'matchEnd'
  | 'ultReady';

export const ANNOUNCE_CODES: readonly AnnounceCode[] = ['pointCaptured', 'pointContested', 'overtime', 'matchStart', 'matchEnd', 'ultReady'];

/**
 * Things that happened this tick that clients need to hear about once.
 * `to` lists the player ids who receive it; absent means everyone.
 */
export type GameEvent = { to?: number[] } & (
  | { kind: 'hit'; attacker: number; victim: number; amount: number; crit: boolean; killed: boolean; pos: Vec3 }
  | { kind: 'heal'; healer: number; target: number; amount: number }
  | { kind: 'kill'; killer: number; victim: number; slot: number }
  | { kind: 'cast'; player: number; slot: number }
  | { kind: 'explode'; pos: Vec3; hero: number; slot: number; team: number }
  | { kind: 'land'; player: number; slot: number }
  | { kind: 'respawn'; player: number }
  | { kind: 'pickup'; player: number; pack: number }
  | { kind: 'announce'; code: AnnounceCode; team: number }
  | { kind: 'barrierHit'; entity: number; pos: Vec3; broke: boolean }
);

export type GameEventKind = GameEvent['kind'];

/** Slot value used in events for the primary weapon. */
export const SLOT_PRIMARY = 3;

export const EVENT_KINDS: readonly GameEventKind[] = ['hit', 'heal', 'kill', 'cast', 'explode', 'land', 'respawn', 'pickup', 'announce', 'barrierHit'];
