import type { GameEvent, HeroDef, PlayerState, Vec3 } from '@game/shared';
import { SLOT_PRIMARY, TICK_RATE, secToTicks } from '@game/shared';
import { art, h, portraitUrl, setData, setText } from './dom';
import { crosshairKind, crosshairSvg, damageArcSvg, hitMarkerSvg } from './icons';

export interface HudCounts {
  hitsDealt: number;
  hitsTaken: number;
  kills: number;
  deaths: number;
  respawns: number;
}

/** What the HUD needs to know about other players to word and colour an event. */
export interface HudLookups {
  abilityName: (hero: number, slot: number) => string;
  heroOf: (id: number) => number;
  /** Where a player is right now, if known. */
  posOf: (id: number) => Vec3 | undefined;
  teamOf: (id: number) => number;
}

const HP_PER_SEGMENT = 25;
const ARC_MS = 1100;
const ARC_COUNT = 6;
const FEED_MS = 6000;

interface Arc {
  el: HTMLDivElement;
  from: Vec3;
  until: number;
  strength: number;
}

/** The hero's own instruments: health, ammo, crosshair, hit markers, damage arcs, the elimination feed and the respawn timer. */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly vitals: HTMLDivElement;
  private readonly portrait: HTMLDivElement;
  private readonly portraitImg: HTMLImageElement;
  private readonly heroName: HTMLDivElement;
  private readonly health: HTMLDivElement;
  private readonly hpNow: HTMLSpanElement;
  private readonly hpBonus: HTMLSpanElement;
  private readonly hpMax: HTMLSpanElement;
  private readonly hpBar: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly hpBonusFill: HTMLDivElement;
  private readonly ammo: HTMLDivElement;
  private readonly ammoNow: HTMLSpanElement;
  private readonly ammoMax: HTMLSpanElement;
  private readonly ammoBar: HTMLDivElement;
  private readonly weaponName: HTMLDivElement;
  private readonly crosshair: HTMLDivElement;
  private readonly marker: HTMLDivElement;
  private readonly killMarker: HTMLDivElement;
  private readonly feedEl: HTMLDivElement;
  private readonly respawn: HTMLDivElement;
  private readonly respawnNum: HTMLSpanElement;
  private readonly hurt: HTMLDivElement;
  private readonly low: HTMLDivElement;
  private readonly arcs: Arc[] = [];
  private markerUntil = 0;
  private killUntil = 0;
  private hurtUntil = 0;
  private heroId = '';
  /** Text of every feed line so far, newest last. */
  readonly feed: string[] = [];
  readonly counts: HudCounts = { hitsDealt: 0, hitsTaken: 0, kills: 0, deaths: 0, respawns: 0 };
  /** How a player is named in the feed. */
  nameOf: (id: number) => string = (id) => `Player ${id + 1}`;
  /** Hide the crosshair while a panel has the mouse. */
  panelOpen = false;
  /** Arena view: damage arcs point across the screen (up is -Z), not around the way the hero faces. */
  screenRelative = false;

  constructor(parent: HTMLElement) {
    this.root = h('div', parent, 'hud');
    this.hurt = h('div', this.root, 'hud-hurt');
    this.low = h('div', this.root, 'hud-low');
    const arcBox = h('div', this.root, 'hud-arcs', 'damage-arcs');
    for (let i = 0; i < ARC_COUNT; i++) {
      const el = h('div', arcBox, 'dmg-arc');
      h('div', el, 'dmg-arc-shape').innerHTML = damageArcSvg();
      el.hidden = true;
      this.arcs.push({ el, from: { x: 0, y: 0, z: 0 }, until: 0, strength: 0 });
    }

    this.crosshair = h('div', this.root, 'crosshair', 'crosshair');
    this.marker = h('div', this.root, 'hud-marker', 'hit-marker');
    this.marker.innerHTML = hitMarkerSvg();
    this.marker.hidden = true;
    this.killMarker = h('div', this.root, 'kill-marker', 'kill-marker');
    this.killMarker.hidden = true;

    this.vitals = h('div', this.root, 'hud-vitals');
    this.portrait = h('div', this.vitals, 'hud-portrait');
    this.portraitImg = art(this.portrait, '', 'hero-portrait');
    const vit = h('div', this.vitals, 'hud-vitals-body');
    this.heroName = h('div', vit, 'hud-hero-name', 'hud-hero');
    this.health = h('div', vit, 'hud-health', 'hud-health');
    this.hpNow = h('span', this.health, 'hp-now');
    this.hpBonus = h('span', this.health, 'hp-bonus');
    this.hpMax = h('span', this.health, 'hp-max');
    this.hpBar = h('div', vit, 'hp-bar', 'hud-health-bar');
    this.hpFill = h('div', this.hpBar, 'hp-fill');
    this.hpBonusFill = h('div', this.hpBar, 'hp-fill-bonus');

    const gun = h('div', this.root, 'hud-gun');
    this.ammo = h('div', gun, 'hud-ammo', 'hud-ammo');
    this.ammoNow = h('span', this.ammo, 'ammo-now');
    this.ammoMax = h('span', this.ammo, 'ammo-max');
    this.ammoBar = h('div', gun, 'ammo-bar');
    h('div', this.ammoBar, 'ammo-fill');
    this.weaponName = h('div', gun, 'hud-weapon');

    this.feedEl = h('div', this.root, 'hud-feed', 'kill-feed');
    this.respawn = h('div', this.root, 'hud-respawn', 'respawn');
    h('span', this.respawn, 'respawn-ko', '', 'KO!');
    this.respawnNum = h('span', this.respawn, 'respawn-text');
    this.respawn.hidden = true;
  }

  /** React to one server event. `selfId` is the local player. */
  onEvent(e: GameEvent, selfId: number, now: number, look: HudLookups): void {
    switch (e.kind) {
      case 'hit':
        if (e.attacker === selfId && e.victim !== selfId) {
          this.counts.hitsDealt++;
          this.marker.hidden = false;
          this.marker.classList.toggle('crit', e.crit);
          this.marker.classList.toggle('kill', e.killed);
          // Restart the pop animation for every hit.
          this.marker.style.animation = 'none';
          void this.marker.offsetWidth;
          this.marker.style.animation = '';
          this.markerUntil = now + (e.killed ? 450 : e.crit ? 220 : 150);
        }
        if (e.victim === selfId) {
          this.counts.hitsTaken++;
          this.hurtUntil = now + 250;
          const from = e.attacker !== selfId ? look.posOf(e.attacker) : undefined;
          if (from) this.addArc(from, e.amount, now);
        }
        break;
      case 'kill': {
        if (e.killer === selfId && e.victim !== selfId) {
          this.counts.kills++;
          this.killMarker.textContent = `KO! ${this.nameOf(e.victim)}`;
          this.killMarker.hidden = false;
          this.killUntil = now + 1600;
        }
        if (e.victim === selfId) this.counts.deaths++;
        const how = e.slot === SLOT_PRIMARY ? '' : ` (${look.abilityName(look.heroOf(e.killer), e.slot)})`;
        const fell = e.killer === e.victim;
        const line = fell ? `${this.nameOf(e.victim)} fell` : `${this.nameOf(e.killer)} ▸ ${this.nameOf(e.victim)}${how}`;
        this.feed.push(line);
        // A caption box whose text reads exactly as the line above.
        const row = h('div', this.feedEl, `hud-feed-row${e.killer === selfId || e.victim === selfId ? ' me' : ''}`);
        const who = (id: number): void => void h('span', row, `feed-name ${look.teamOf(id) === 0 ? 'team-a' : look.teamOf(id) === 1 ? 'team-b' : ''}`, '', this.nameOf(id));
        if (fell) {
          who(e.victim);
          row.appendChild(document.createTextNode(' fell'));
        } else {
          who(e.killer);
          row.appendChild(document.createTextNode(' ▸ '));
          who(e.victim);
          if (how) h('span', row, 'feed-how', '', how);
        }
        window.setTimeout(() => row.remove(), FEED_MS);
        while (this.feedEl.childElementCount > 5) this.feedEl.firstElementChild!.remove();
        break;
      }
      case 'respawn':
        if (e.player === selfId) {
          this.counts.respawns++;
          for (const a of this.arcs) a.until = 0;
        }
        break;
      default:
        break;
    }
  }

  private addArc(from: Vec3, amount: number, now: number): void {
    this.arcsSeen++;
    // Reuse the arc that is closest to finishing.
    let arc = this.arcs[0]!;
    for (const a of this.arcs) if (a.until < arc.until) arc = a;
    arc.from = { x: from.x, y: from.y, z: from.z };
    arc.until = now + ARC_MS;
    arc.strength = Math.min(1, 0.7 + amount / 80);
  }

  /** Damage arcs started so far. */
  arcsSeen = 0;

  /** Number of damage arcs on screen (for tests). */
  get arcsShown(): number {
    return this.arcs.filter((a) => !a.el.hidden).length;
  }

  update(self: PlayerState | null, hero: HeroDef | null, now: number): void {
    this.root.hidden = !self;
    if (!self || !hero) return;

    if (this.heroId !== hero.id) {
      this.heroId = hero.id;
      this.crosshair.innerHTML = crosshairSvg(crosshairKind(hero));
      this.crosshair.dataset.kind = crosshairKind(hero);
      this.portrait.style.setProperty('--hero', hero.display.look.primary);
      this.portrait.style.setProperty('--hero-accent', hero.display.look.accent);
      this.portrait.dataset.initial = hero.display.name.charAt(0);
      this.portraitImg.hidden = false;
      this.portraitImg.src = portraitUrl(hero.id);
      this.heroName.textContent = hero.display.name;
      this.weaponName.textContent = hero.primary.name;
    }
    setData(this.vitals, 'team', String(self.team));

    // Health: the number, then one chunk of bar per 25 points, with bonus health tacked on in cyan.
    const max = hero.stats.health;
    const hp = Math.ceil(self.health);
    const bonus = self.bonusHealth > 0 ? Math.ceil(self.bonusHealth) : 0;
    setText(this.hpNow, String(hp));
    setText(this.hpBonus, bonus > 0 ? ` +${bonus}` : '');
    setText(this.hpMax, ` / ${max}`);
    const total = Math.max(max, 1) + bonus;
    this.hpFill.style.width = `${(Math.max(0, self.health) / total) * 100}%`;
    this.hpBonusFill.style.width = `${(bonus / total) * 100}%`;
    this.hpBar.style.setProperty('--segments', String(total / HP_PER_SEGMENT));
    const low = self.alive && self.health < max * 0.3;
    this.health.classList.toggle('low', low);
    this.vitals.classList.toggle('low', low);
    this.low.classList.toggle('on', low);

    // Ammo, or the reload as a filling bar.
    const mag = hero.primary.ammo;
    const reloading = self.reloadTicks > 0;
    if (mag > 0) {
      const have = Math.floor(self.ammo + 1e-6);
      setText(this.ammoNow, reloading ? 'RELOADING' : String(have));
      setText(this.ammoMax, reloading ? '' : ` / ${mag}`);
      const reloadTicks = Math.max(1, secToTicks(hero.primary.reloadTime));
      const frac = reloading ? 1 - Math.min(1, self.reloadTicks / reloadTicks) : have / mag;
      this.ammoBar.style.setProperty('--fill', `${Math.round(frac * 100)}%`);
      this.ammo.classList.toggle('empty', !reloading && have <= Math.max(1, mag * 0.2));
    } else {
      setText(this.ammoNow, '∞');
      setText(this.ammoMax, '');
      this.ammoBar.style.setProperty('--fill', '100%');
      this.ammo.classList.remove('empty');
    }
    this.ammo.classList.toggle('reloading', reloading);
    this.ammoBar.classList.toggle('reloading', reloading);
    setData(this.ammo, 'state', reloading ? 'reloading' : 'ready');

    this.crosshair.hidden = !self.alive || this.panelOpen;
    if (now > this.markerUntil) this.marker.hidden = true;
    if (now > this.killUntil) this.killMarker.hidden = true;
    this.hurt.style.opacity = now < this.hurtUntil ? '1' : '0';

    // Damage arcs point at where the damage came from, and keep pointing there as we turn.
    for (const a of this.arcs) {
      const left = a.until - now;
      if (left <= 0 || !self.alive) {
        if (!a.el.hidden) a.el.hidden = true;
        continue;
      }
      const dx = a.from.x - self.pos.x;
      const dz = a.from.z - self.pos.z;
      // Yaw 0 faces -Z and positive yaw turns left: forward is (-sin, -cos), right is (cos, -sin).
      const s = this.screenRelative ? 0 : Math.sin(self.yaw);
      const c = this.screenRelative ? 1 : Math.cos(self.yaw);
      const ahead = -dx * s - dz * c;
      const right = dx * c - dz * s;
      const angle = Math.atan2(right, ahead);
      a.el.hidden = false;
      a.el.style.transform = `rotate(${angle.toFixed(3)}rad)`;
      a.el.style.opacity = (a.strength * Math.min(1, left / (ARC_MS * 0.6))).toFixed(2);
    }

    this.respawn.hidden = self.alive;
    if (!self.alive) setText(this.respawnNum, `Back in ${Math.ceil(self.respawnTicks / TICK_RATE)}`);
  }
}
