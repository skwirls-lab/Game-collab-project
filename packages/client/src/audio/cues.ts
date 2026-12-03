/**
 * Named sound cues. Presentation code asks for a cue by name; what it sounds like is decided here.
 * Until the audio library exists (presentation phase) a cue is only counted, so tests can see it fired.
 */
export class Cues {
  readonly played = new Map<string, number>();
  /** Set by the audio library to actually make sound. */
  sink: ((name: string, at: { x: number; y: number; z: number } | null, own: boolean) => void) | null = null;

  play(name: string, at: { x: number; y: number; z: number } | null = null, own = false): void {
    this.played.set(name, (this.played.get(name) ?? 0) + 1);
    this.sink?.(name, at, own);
  }
}
