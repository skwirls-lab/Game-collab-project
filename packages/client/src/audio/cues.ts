/**
 * Named sound cues. Presentation code asks for a cue by name; what it sounds like is decided here.
 * Every cue is counted, so tests can see it fired. `sound` picks a more specific sound for the same
 * cue (a hero's own weapon for the generic hitscan cue, say).
 */
export class Cues {
  readonly played = new Map<string, number>();
  /** Set by the audio library to actually make sound. */
  sink: ((name: string, at: { x: number; y: number; z: number } | null, own: boolean) => void) | null = null;

  play(name: string, at: { x: number; y: number; z: number } | null = null, own = false, sound = name): void {
    this.played.set(name, (this.played.get(name) ?? 0) + 1);
    this.sink?.(sound, at, own);
  }
}
