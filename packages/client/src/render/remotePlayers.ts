import * as THREE from 'three';
import { STATUS_TYPES, TUNING, type HeroDef, type PlayerView } from '@game/shared';
import { CharacterView, TEAM_MAIN, type AnimState } from '../characters/character';

const STUN_BIT = 1 << Math.max(0, (STATUS_TYPES as readonly string[]).indexOf('stun'));

const GHOST_ALLY = 0x8fd4ff, GHOST_ENEMY = 0xff5a4d;

interface Body {
  view: CharacterView;
  hero: number;
  team: number;
  state: AnimState;
  bar: THREE.Sprite;
  barMat: THREE.SpriteMaterial;
  barTex: THREE.CanvasTexture;
  shownHealth: number;
  wasAlive: boolean;
  lastHealth: number;
}

/** Other players, drawn as animated characters with a health bar overhead. */
export class RemotePlayers {
  readonly group = new THREE.Group();
  private readonly bodies = new Map<number, Body>();
  /** The local player's team, so bars can be coloured friend or foe. */
  localTeam = -1;
  /** Draw a health bar over each character. Off in the arena view, where the interface draws them. */
  showBars = true;
  /** Arena view: show a flat silhouette, blue for allies and red for enemies, where scenery hides a character. */
  ghosts = false;

  constructor(private heroes: readonly HeroDef[]) {}

  setHeroes(heroes: readonly HeroDef[]): void {
    this.heroes = heroes;
  }

  private make(p: PlayerView): Body | null {
    const hero = this.heroes[p.hero];
    if (!hero) return null;
    const view = new CharacterView(hero, p.team, false, this.ghosts);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 20;
    const barTex = new THREE.CanvasTexture(canvas);
    barTex.colorSpace = THREE.SRGBColorSpace;
    const barMat = new THREE.SpriteMaterial({ map: barTex, depthTest: true, depthWrite: false, transparent: true, fog: false });
    const bar = new THREE.Sprite(barMat);
    bar.scale.set(0.95, 0.15, 1);
    bar.position.y = TUNING.capsuleHeight * hero.stats.hitboxScale + 0.32;
    const holder = new THREE.Group();
    holder.add(view.group, bar);
    this.group.add(holder);
    return { view, hero: p.hero, team: p.team, state: { right: 0, forward: 0, up: 0, pitch: 0, grounded: true, alive: true, reloading: false, dashing: false, leaping: false, stunned: false, ultActive: false }, bar, barMat, barTex, shownHealth: -1, wasAlive: true, lastHealth: p.health };
  }

  private drawBar(b: Body, p: PlayerView, max: number): void {
    const key = Math.round(p.health) * 1000 + Math.round(p.bonusHealth);
    if (key === b.shownHealth) return;
    b.shownHealth = key;
    const c = b.barTex.image as HTMLCanvasElement;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#141826';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#3a3f55';
    g.fillRect(3, 3, c.width - 6, c.height - 6);
    const total = Math.max(max, p.health + p.bonusHealth);
    const w = c.width - 6;
    g.fillStyle = `#${(TEAM_MAIN[p.team] ?? 0xffffff).toString(16).padStart(6, '0')}`;
    g.fillRect(3, 3, (w * p.health) / total, c.height - 6);
    g.fillStyle = '#fff2b0';
    g.fillRect(3 + (w * p.health) / total, 3, (w * p.bonusHealth) / total, c.height - 6);
    // Tick marks every 50 health, the comic way of showing how tough someone is.
    g.fillStyle = '#141826';
    for (let h = 50; h < total; h += 50) g.fillRect(3 + (w * h) / total - 1, 3, 2, c.height - 6);
    b.barTex.needsUpdate = true;
  }

  get(id: number): CharacterView | undefined {
    return this.bodies.get(id)?.view;
  }

  update(players: PlayerView[], dt: number): void {
    const seen = new Set<number>();
    for (const p of players) {
      seen.add(p.id);
      let b = this.bodies.get(p.id);
      if (b && (b.hero !== p.hero || b.team !== p.team)) {
        this.remove(p.id, b);
        b = undefined;
      }
      if (!b) {
        const made = this.make(p);
        if (!made) continue;
        b = made;
        this.bodies.set(p.id, b);
      }
      const holder = b.view.group.parent!;
      holder.position.set(p.pos.x, p.pos.y, p.pos.z);
      b.view.group.rotation.y = p.yaw;
      const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
      const s = b.state;
      // Velocity in the character's frame: forward is -Z turned by yaw.
      s.forward = -p.vel.x * sin - p.vel.z * cos;
      s.right = p.vel.x * cos - p.vel.z * sin;
      s.up = p.vel.y;
      s.pitch = p.pitch;
      s.grounded = p.grounded;
      s.alive = p.alive;
      s.reloading = p.reloading;
      s.dashing = p.dashing;
      s.leaping = p.leaping;
      s.stunned = (p.statusMask & STUN_BIT) !== 0;
      s.ultActive = p.ultActive;
      if (p.alive && !b.wasAlive) b.view.revive();
      if (p.alive && p.health < b.lastHealth - 0.5) b.view.flinch(Math.min(1, (b.lastHealth - p.health) / 40));
      b.wasAlive = p.alive;
      b.lastHealth = p.health;
      if (this.ghosts) b.view.setGhostColor(p.team === this.localTeam ? GHOST_ALLY : GHOST_ENEMY);
      b.view.update(s, dt);
      b.bar.visible = p.alive && this.showBars;
      if (b.bar.visible) this.drawBar(b, p, this.heroes[p.hero]!.stats.health);
    }
    for (const [id, b] of this.bodies) if (!seen.has(id)) this.remove(id, b);
  }

  private remove(id: number, b: Body): void {
    this.group.remove(b.view.group.parent!);
    b.view.dispose();
    b.barTex.dispose();
    b.barMat.dispose();
    this.bodies.delete(id);
  }
}
