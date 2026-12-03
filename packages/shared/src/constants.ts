/** Fixed simulation rate shared by client and server. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const TICK_MS = 1000 / TICK_RATE;
/** The server sends a snapshot every SNAPSHOT_INTERVAL ticks (30 Hz). */
export const SNAPSHOT_INTERVAL = 2;
/** Remote entities are rendered this far in the past. */
export const INTERP_DELAY_TICKS = 6; // 100 ms
/** Hitbox history kept by the server, and the maximum rewind allowed. */
export const LAGCOMP_HISTORY_TICKS = 60; // 1 s
/**
 * A shot is judged against where its target was drawn on the shooter's screen. That is behind the
 * server by the interpolation delay (100 ms) plus the round trip plus the input lead, so the limit
 * has to cover all three: 400 ms allows a 200 ms round trip with room to spare.
 */
export const LAGCOMP_MAX_REWIND_TICKS = 24; // 400 ms
/** Each input packet carries the newest input plus this many previous ones. */
export const INPUT_REDUNDANCY = 3;
/** The server keeps inputs for at most this many future ticks. */
export const INPUT_BUFFER_MAX_AHEAD = 8;
/** Input arrival margin (ticks) the client's clock controller aims for. */
export const INPUT_MARGIN_TARGET = 2;
export const RECONNECT_GRACE_TICKS = 30 * TICK_RATE;
export const MAX_PLAYERS = 6;
export const TEAM_SIZE = 3;
export const MAX_ROOMS = 20;
export const PROTOCOL_VERSION = 1;

/** Convert seconds of design data to whole simulation ticks. */
export const secToTicks = (s: number): number => Math.round(s * TICK_RATE);
