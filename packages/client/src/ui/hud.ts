import type { GameEvent, HeroDef, PlayerState } from '@game/shared';
import { SLOT_PRIMARY, TICK_RATE } from '@game/shared';

const el = (parent: HTMLElement, cls: string, testid?: string): HTMLDivElement => {
  const d = document.createElement('div');
  d.className = cls;
  if (testid) d.dataset.testid = testid;
  parent.appendChild(d);
  return d;
};

export interface HudCounts {
  hitsDealt: number;
  hitsTaken: number;
  kills: number;
  deaths: number;
  respawns: number;
}

/** Functional heads-up display: health, ammo, hit marker, elimination feed, respawn timer. Restyled in the presentation phase. */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly health: HTMLDivElement;
  private readonly ammo: HTMLDivElement;
  private readonly marker: HTMLDivElement;
  private readonly feedEl: HTMLDivElement;
  private readonly respawn: HTMLDivElement;
  private readonly hurt: HTMLDivElement;
  private markerUntil = 0;
  private hurtUntil = 0;
  /** Text of every feed line so far, newest last. */
  readonly feed: string[] = [];
  readonly counts: HudCounts = { hitsDealt: 0, hitsTaken: 0, kills: 0, deaths: 0, respawns: 0 };
  /** How a player is named in the feed. */
  nameOf: (id: number) => string = (id) => `Player ${id + 1}`;

  constructor(parent: HTMLElement) {
    this.root = el(parent, 'hud');
    this.hurt = el(this.root, 'hud-hurt');
    this.health = el(this.root, 'hud-health', 'hud-health');
    this.ammo = el(this.root, 'hud-ammo', 'hud-ammo');
    this.marker = el(this.root, 'hud-marker', 'hit-marker');
    this.feedEl = el(this.root, 'hud-feed', 'kill-feed');
    this.respawn = el(this.root, 'hud-respawn', 'respawn');
    this.marker.hidden = true;
    this.respawn.hidden = true;
  }

  /** React to one server event. `selfId` is the local player. */
  onEvent(e: GameEvent, selfId: number, now: number, abilityName: (hero: number, slot: number) => string, heroOf: (id: number) => number): void {
    switch (e.kind) {
      case 'hit':
        if (e.attacker === selfId && e.victim !== selfId) {
          this.counts.hitsDealt++;
          this.marker.hidden = false;
          this.marker.classList.toggle('crit', e.crit);
          this.marker.classList.toggle('kill', e.killed);
          this.markerUntil = now + (e.killed ? 400 : 140);
        }
        if (e.victim === selfId) {
          this.counts.hitsTaken++;
          this.hurtUntil = now + 250;
        }
        break;
      case 'kill': {
        if (e.killer === selfId && e.victim !== selfId) this.counts.kills++;
        if (e.victim === selfId) this.counts.deaths++;
        const how = e.slot === SLOT_PRIMARY ? '' : ` (${abilityName(heroOf(e.killer), e.slot)})`;
        const line = e.killer === e.victim ? `${this.nameOf(e.victim)} fell` : `${this.nameOf(e.killer)} ▸ ${this.nameOf(e.victim)}${how}`;
        this.feed.push(line);
        const row = el(this.feedEl, 'hud-feed-row');
        row.textContent = line;
        window.setTimeout(() => row.remove(), 6000);
        while (this.feedEl.childElementCount > 5) this.feedEl.firstElementChild!.remove();
        break;
      }
      case 'respawn':
        if (e.player === selfId) this.counts.respawns++;
        break;
      default:
        break;
    }
  }

  update(self: PlayerState | null, hero: HeroDef | null, now: number): void {
    this.root.hidden = !self;
    if (!self || !hero) return;
    this.health.textContent = `${Math.ceil(self.health)}${self.bonusHealth > 0 ? ` +${Math.ceil(self.bonusHealth)}` : ''} / ${hero.stats.health}`;
    this.health.classList.toggle('low', self.health < hero.stats.health * 0.3);
    this.ammo.textContent = hero.primary.ammo > 0 ? (self.reloadTicks > 0 ? 'RELOADING' : `${Math.floor(self.ammo + 1e-6)} / ${hero.primary.ammo}`) : '∞';
    if (now > this.markerUntil) this.marker.hidden = true;
    this.hurt.style.opacity = now < this.hurtUntil ? '1' : '0';
    this.respawn.hidden = self.alive;
    if (!self.alive) this.respawn.textContent = `Back in ${Math.ceil(self.respawnTicks / TICK_RATE)}`;
  }
}
