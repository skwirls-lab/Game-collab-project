import {
  Cmd, DRAW, MATCH_RULES, MODES, NO_WINNER, PLAYABLE_HEROES, TEAMS, TICK_RATE, WORLD, secToTicks,
  type GameEvent, type HeroDef, type MatchView, type PlayerState, type Role, type RosterEntry,
} from '@game/shared';
import { KEY_LABELS, type Device } from '../input/gamepad';
import { art, emblemUrl, gap, h, iconUrl, portraitUrl, setData, setText } from './dom';
import { emblemGlyph, gearGlyph, glyphFor } from './icons';

const ROLE_LABEL: Record<Role, string> = { tank: 'Tank', damage: 'Damage', support: 'Support' };
const ROLE_NOTE: Record<Role, string> = { tank: 'Hold the line', damage: 'Win the duels', support: 'Keep the crew up' };
const MODE_LABEL: Record<string, string> = { control: 'Control', tdm: 'Team Deathmatch', range: 'Practice Range', free: 'Free Play' };
const BOT_LEVELS = ['Easy', 'Medium', 'Hard'];
const ANNOUNCE_MS = 2600;
const teamClass = (team: number): string => (team === 0 ? 'team-a' : team === 1 ? 'team-b' : '');

/** A team emblem: the owner's picture when there is one, a drawn crest otherwise. */
const emblem = (parent: HTMLElement, team: number, cls = ''): HTMLSpanElement => {
  const slot = h('span', parent, `emblem ${teamClass(team)} ${cls}`.trim());
  slot.innerHTML = emblemGlyph(team);
  art(slot, emblemUrl(team), 'emblem-img');
  return slot;
};

const abilityDef = (hero: HeroDef, slot: number) => (slot === 0 ? hero.ability1 : slot === 1 ? hero.ability2 : hero.ultimate);

/** An ability's picture: the owner's icon over a glyph drawn from what the ability does. */
const fillAbilityIcon = (box: HTMLElement, hero: HeroDef, slot: number): void => {
  box.classList.remove('has-art');
  box.innerHTML = glyphFor(abilityDef(hero, slot).primitives[0]?.kind);
  box.dataset.kind = abilityDef(hero, slot).primitives[0]?.kind ?? 'unknown';
  art(box, iconUrl(hero.id, slot), 'ability-img');
};

/** A hero's face: the owner's portrait over a colour swatch with the hero's initial. */
const portrait = (parent: HTMLElement, hero: HeroDef | undefined, cls: string): HTMLSpanElement => {
  const slot = h('span', parent, cls);
  if (!hero) return slot;
  slot.style.setProperty('--hero', hero.display.look.primary);
  slot.style.setProperty('--hero-accent', hero.display.look.accent);
  slot.dataset.initial = hero.display.name.charAt(0);
  art(slot, portraitUrl(hero.id), 'hero-portrait');
  return slot;
};

interface AbilityTile {
  el: HTMLDivElement;
  icon: HTMLSpanElement;
  name: HTMLSpanElement;
  value: HTMLSpanElement;
}

export interface MatchUiDeps {
  heroes: readonly HeroDef[];
  command: (cmd: number, arg?: number) => void;
  selfId: () => number;
  /** Whether the hero panel may be opened right now (in the spawn room or waiting to respawn). */
  canSwap: () => boolean;
  /** Play a named sound cue once. */
  cue: (name: string) => void;
  openSettings: () => void;
}

const clock = (ticks: number): string => {
  const s = Math.max(0, Math.ceil(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Everything on screen that is about the match rather than the hero in hand: lobby, hero select,
 * countdown, objective bar, ability tiles, scoreboard, results and announcements.
 */
export class MatchUi {
  private readonly root: HTMLDivElement;
  private readonly lobby: HTMLDivElement;
  private readonly lobbyTeams: [HTMLDivElement, HTMLDivElement];
  private readonly lobbyCode: HTMLDivElement;
  private readonly modeBtn: HTMLButtonElement;
  private readonly botBtn: HTMLButtonElement;
  private readonly lengthBtn: HTMLButtonElement;
  private readonly heroPanel: HTMLDivElement;
  private readonly heroTitle: HTMLDivElement;
  private readonly heroTimer: HTMLDivElement;
  private readonly heroCards = new Map<number, HTMLButtonElement>();
  private readonly readyBtn: HTMLButtonElement;
  private readonly countdown: HTMLDivElement;
  private readonly objective: HTMLDivElement;
  private readonly scoreEls: [HTMLDivElement, HTMLDivElement];
  private readonly scoreBars: [HTMLDivElement, HTMLDivElement];
  private readonly pointEl: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly abilities: HTMLDivElement;
  private readonly cdTiles: [AbilityTile, AbilityTile];
  private readonly ultTile: AbilityTile;
  private readonly board: HTMLDivElement;
  private readonly boardBody: HTMLDivElement;
  private readonly results: HTMLDivElement;
  private readonly resultTitle: HTMLDivElement;
  private readonly resultNext: HTMLDivElement;
  private readonly announce: HTMLDivElement;
  private announceUntil = 0;
  private rosterKey = '';
  private roster: RosterEntry[] = [];
  private kitHero = '';
  private lastCount = 0;
  private lastUlt = { hero: '', pct: -1 };
  private device: Device = 'kbm';
  /** Every key hint on screen, with the action it stands for, so they can follow the device in use. */
  private readonly keyHints: [HTMLElement, keyof typeof KEY_LABELS][] = [];
  /** The hero panel was opened by the player during play (H). */
  swapOpen = false;
  /** Scoreboard held open (Tab). */
  boardHeld = false;
  /** Announcements shown so far, newest last. */
  readonly announced: string[] = [];

  constructor(
    parent: HTMLElement,
    private readonly deps: MatchUiDeps,
  ) {
    this.root = h('div', parent, 'match-ui');

    // Lobby
    this.lobby = h('div', this.root, 'panel lobby', 'lobby');
    const lobbyHead = h('div', this.lobby, 'panel-row spread');
    h('div', lobbyHead, 'panel-title', '', WORLD.title);
    const headRight = h('div', lobbyHead, 'panel-row');
    this.lobbyCode = h('div', headRight, 'lobby-code caption', 'lobby-code');
    const gear = h('button', headRight, 'btn btn-icon', 'lobby-settings');
    gear.innerHTML = gearGlyph();
    gear.title = 'Settings';
    gear.setAttribute('aria-label', 'Settings');
    gear.onclick = () => deps.openSettings();
    const teams = h('div', this.lobby, 'lobby-teams');
    this.lobbyTeams = [h('div', teams, 'lobby-team team-a', 'lobby-team-0'), h('div', teams, 'lobby-team team-b', 'lobby-team-1')];
    h('div', teams, 'lobby-vs', '', 'VS');
    const row = h('div', this.lobby, 'panel-row center wrap');
    const sw = h('button', row, 'btn', 'switch-team', 'Switch team');
    sw.onclick = () => {
      const me = this.roster.find((e) => e.id === deps.selfId());
      if (me) deps.command(Cmd.Team, 1 - me.team);
    };
    this.modeBtn = h('button', row, 'btn', 'mode-button');
    this.modeBtn.onclick = () => deps.command(Cmd.Mode, MODES.indexOf(this.modeBtn.dataset.mode === 'control' ? 'tdm' : 'control'));
    this.botBtn = h('button', row, 'btn', 'bots-button');
    this.botBtn.onclick = () => deps.command(Cmd.BotLevel, (Number(this.botBtn.dataset.level) + 1) % BOT_LEVELS.length);
    this.lengthBtn = h('button', row, 'btn', 'length-button');
    this.lengthBtn.onclick = () => deps.command(Cmd.Short, this.lengthBtn.dataset.short === '1' ? 0 : 1);
    const start = h('button', this.lobby, 'btn btn-go btn-big', 'start-button', 'Start');
    start.dataset.cue = 'ui.ready';
    start.dataset.default = '';
    start.onclick = () => deps.command(Cmd.Start);
    h('div', this.lobby, 'panel-note', '', 'Empty seats are filled by bots. Share the room code to play together.');

    // Hero select (also the in-match hero swap)
    this.heroPanel = h('div', this.root, 'panel hero-select', 'hero-select');
    const head = h('div', this.heroPanel, 'panel-row spread');
    this.heroTitle = h('div', head, 'panel-title', '', 'Choose your hero');
    const headEnd = h('div', head, 'panel-row');
    this.heroTimer = h('div', headEnd, 'hero-timer caption', 'hero-timer');
    this.readyBtn = h('button', headEnd, 'btn btn-go', 'ready-button', 'Ready');
    this.readyBtn.dataset.default = '';
    this.readyBtn.onclick = () => deps.command(Cmd.Ready, this.readyBtn.classList.contains('on') ? 0 : 1);
    const grid = h('div', this.heroPanel, 'hero-grid');
    for (const role of ['tank', 'damage', 'support'] as const) {
      const col = h('div', grid, `hero-col role-${role}`, `hero-role-${role}`);
      const roleHead = h('div', col, 'hero-role');
      h('span', roleHead, 'hero-role-name', '', ROLE_LABEL[role]);
      h('span', roleHead, 'hero-role-note', '', ROLE_NOTE[role]);
      for (const hero of PLAYABLE_HEROES.filter((x) => x.role === role)) {
        const index = deps.heroes.indexOf(hero);
        const card = h('button', col, 'hero-card', `hero-card-${hero.id}`);
        card.style.setProperty('--hero', hero.display.look.primary);
        card.style.setProperty('--hero-accent', hero.display.look.accent);
        const top = h('div', card, 'hero-card-top');
        portrait(top, hero, 'portrait');
        const id = h('div', top, 'hero-id');
        h('div', id, 'hero-name', '', hero.display.name);
        const meta = h('div', id, 'hero-meta');
        h('span', meta, 'hero-role-tag', '', ROLE_LABEL[role]);
        const swatch = h('span', meta, 'hero-swatch', `hero-swatch-${hero.id}`);
        for (const c of [hero.display.look.primary, hero.display.look.secondary, hero.display.look.accent]) h('i', swatch).style.background = c;
        h('span', meta, 'hero-hp', '', `${hero.stats.health} HP`);
        h('div', id, 'hero-tagline', '', hero.display.tagline);
        const kit = h('ul', card, 'hero-kit');
        const line = (key: keyof typeof KEY_LABELS, slot: number, name: string, text: string): void => {
          const li = h('li', kit);
          const icon = h('span', li, 'kit-icon');
          if (slot >= 0) fillAbilityIcon(icon, hero, slot);
          else icon.innerHTML = glyphFor(hero.primary.primitive.kind);
          this.keyHints.push([h('kbd', li, '', '', KEY_LABELS[key].kbm), key]);
          gap(li);
          h('b', li, '', '', name);
          if (text) h('span', li, 'kit-text', '', `: ${text}`);
        };
        line('primary', -1, hero.primary.name, '');
        line('ability1', 0, hero.ability1.name, hero.ability1.description);
        line('ability2', 1, hero.ability2.name, hero.ability2.description);
        line('ultimate', 2, hero.ultimate.name, hero.ultimate.description);
        card.onclick = () => {
          deps.command(Cmd.Hero, index);
          if (this.swapOpen) this.swapOpen = false;
        };
        this.heroCards.set(index, card);
      }
    }

    this.countdown = h('div', this.root, 'countdown', 'countdown');

    // Objective bar: team, score and progress either side of the timer and the point's state.
    this.objective = h('div', this.root, 'objective', 'objective');
    const side = (team: 0 | 1): [HTMLDivElement, HTMLDivElement] => {
      const box = h('div', this.objective, `obj-team ${teamClass(team)}`);
      emblem(box, team);
      const col = h('div', box, 'obj-col');
      h('div', col, 'obj-name', '', TEAMS[team].name);
      const bar = h('div', col, 'obj-bar', `score-bar-${team}`);
      h('div', bar, 'obj-bar-fill');
      return [h('div', box, `score ${teamClass(team)}`, `score-${team}`), bar];
    };
    const a = side(0);
    const mid = h('div', this.objective, 'obj-mid');
    this.timerEl = h('div', mid, 'match-timer', 'match-timer');
    this.pointEl = h('div', mid, 'point-state', 'point-state');
    const b = side(1);
    this.scoreEls = [a[0], b[0]];
    this.scoreBars = [a[1], b[1]];

    // Ability tiles
    this.abilities = h('div', this.root, 'abilities', 'hud-abilities');
    const tile = (cls: string, testid: string, key: keyof typeof KEY_LABELS): AbilityTile => {
      const el = h('div', this.abilities, cls, testid);
      h('div', el, 'ab-sweep');
      const icon = h('span', el, 'ab-icon');
      this.keyHints.push([h('kbd', el, 'ab-key', '', KEY_LABELS[key].kbm), key]);
      gap(el);
      const name = h('span', el, 'ab-name');
      gap(el);
      const value = h('span', el, 'ab-value');
      return { el, icon, name, value };
    };
    this.cdTiles = [tile('ability', 'hud-cd1', 'ability1'), tile('ability', 'hud-cd2', 'ability2')];
    this.ultTile = tile('ability ult', 'hud-ult', 'ultimate');

    // Scoreboard and results
    this.results = h('div', this.root, 'results', 'results');
    this.resultTitle = h('div', this.results, 'result-title', 'result-title');
    this.resultNext = h('div', this.results, 'result-next caption');
    this.board = h('div', this.root, 'panel scoreboard', 'scoreboard');
    this.boardBody = h('div', this.board, 'board-body');

    this.announce = h('div', this.root, 'announce', 'announce');
    this.announce.hidden = true;
  }

  /** True when a panel that needs the mouse is showing. */
  get wantsPointer(): boolean {
    return !this.lobby.hidden || !this.heroPanel.hidden;
  }

  /** Relabel every key hint for the device in use. */
  setDevice(device: Device): void {
    this.device = device;
    for (const [el, action] of this.keyHints) el.textContent = KEY_LABELS[action][device];
  }

  /** Close the hero panel if the player opened it (H or D-pad up). Returns whether it was open. */
  closeSwap(): boolean {
    const was = this.swapOpen;
    this.swapOpen = false;
    return was;
  }

  nameOf(id: number): string {
    return this.roster.find((e) => e.id === id)?.name ?? `Player ${id + 1}`;
  }

  teamOf(id: number): number {
    return this.roster.find((e) => e.id === id)?.team ?? -1;
  }

  setRoster(entries: RosterEntry[], botLevel: number): void {
    this.roster = entries;
    this.botBtn.dataset.level = String(botLevel);
    setText(this.botBtn, `Bots: ${BOT_LEVELS[botLevel] ?? 'Medium'}`);
    const key = JSON.stringify(entries);
    if (key === this.rosterKey) return;
    this.rosterKey = key;
    const self = this.deps.selfId();
    for (const team of [0, 1] as const) {
      const box = this.lobbyTeams[team];
      box.textContent = '';
      const head = h('div', box, 'lobby-team-head');
      emblem(head, team);
      const words = h('div', head, 'lobby-team-words');
      h('div', words, 'lobby-team-name', '', TEAMS[team].name);
      h('div', words, 'lobby-team-motto', '', TEAMS[team].motto);
      const mine = entries.filter((x) => x.team === team);
      for (const e of mine) h('div', box, `lobby-player${e.id === self ? ' me' : ''}${e.bot ? ' bot' : ''}`, '', e.id === self ? `${e.name} (you)` : e.name);
      for (let i = mine.length; i < 3; i++) h('div', box, 'lobby-player empty', '', 'Open seat: a bot fills in');
    }
    // Scoreboard rows.
    this.boardBody.textContent = '';
    for (const team of [0, 1] as const) {
      const t = h('div', this.boardBody, `board-team ${teamClass(team)}`, `board-team-${team}`);
      const name = h('div', t, 'board-team-name');
      emblem(name, team);
      h('span', name, '', '', TEAMS[team].name);
      const headRow = h('div', t, 'board-row board-head');
      for (const c of ['Player', 'Hero', 'Elims', 'Deaths', 'Damage', 'Healing']) h('span', headRow, '', '', c);
      for (const e of entries.filter((x) => x.team === team)) {
        const hero = this.deps.heroes[e.hero];
        const r = h('div', t, `board-row${e.id === self ? ' me' : ''}`, `board-row-${e.id}`);
        const who = h('span', r, 'board-who');
        portrait(who, hero, 'portrait portrait-mini');
        h('span', who, 'board-name', '', e.connected || e.bot ? e.name : `${e.name} (away)`);
        for (const c of [hero?.display.name ?? '—', e.kills, e.deaths, e.damage, e.healing]) h('span', r, '', '', String(c));
      }
    }
  }

  onEvent(e: GameEvent, now: number): void {
    if (e.kind !== 'announce') return;
    const myTeam = this.teamOf(this.deps.selfId());
    const team = e.team === 0 || e.team === 1 ? TEAMS[e.team].name : '';
    // Each announcement arrives once, so its sound plays once.
    switch (e.code) {
      case 'pointCaptured':
        this.deps.cue(e.team === myTeam ? 'point.captured' : 'point.lost');
        break;
      case 'pointContested':
        this.deps.cue('point.contested');
        break;
      case 'overtime':
        this.deps.cue('overtime');
        break;
      case 'matchStart':
        this.deps.cue('countdown.go');
        break;
      case 'matchEnd':
        if (e.team === 0 || e.team === 1) this.deps.cue(e.team === myTeam ? 'victory' : 'defeat');
        break;
      default:
        break;
    }
    const text: Record<string, string> = {
      pointCaptured: `${team} took the point!`,
      pointContested: 'Point contested!',
      overtime: 'OVERTIME!',
      matchStart: 'GO!',
      matchEnd: '',
      ultReady: 'Ultimate ready!',
    };
    const line = text[e.code] ?? '';
    if (!line) return;
    this.announced.push(line);
    this.announce.textContent = line;
    this.announce.dataset.code = e.code;
    this.announce.dataset.team = e.code === 'pointCaptured' ? String(e.team) : '';
    this.announce.hidden = false;
    // Restart the pop-in.
    this.announce.style.animation = 'none';
    void this.announce.offsetWidth;
    this.announce.style.animation = '';
    this.announceUntil = now + ANNOUNCE_MS;
  }

  private showKit(hero: HeroDef): void {
    if (this.kitHero === hero.id) return;
    this.kitHero = hero.id;
    const tiles = [...this.cdTiles, this.ultTile];
    tiles.forEach((t, slot) => {
      fillAbilityIcon(t.icon, hero, slot);
      t.name.textContent = abilityDef(hero, slot).name;
      t.el.style.setProperty('--hero-accent', hero.display.look.accent);
    });
  }

  update(match: MatchView | null, self: PlayerState | null, roomCode: string, now: number): void {
    const phase = match?.phase ?? 'lobby';
    const open = match ? match.mode === 'range' || match.mode === 'free' : true;
    const hero = self ? this.deps.heroes[self.hero] : undefined;
    if (this.swapOpen && !this.deps.canSwap()) this.swapOpen = false;

    this.lobby.hidden = !match || open || phase !== 'lobby';
    if (!this.lobby.hidden && match) {
      setText(this.lobbyCode, `Room ${roomCode}`);
      this.modeBtn.dataset.mode = match.mode;
      setText(this.modeBtn, `Mode: ${MODE_LABEL[match.mode]}`);
      this.lengthBtn.dataset.short = match.short ? '1' : '0';
      setText(this.lengthBtn, `Length: ${match.short ? 'Short' : 'Standard'}`);
    }

    const selecting = !!match && !open && phase === 'heroSelect';
    this.heroPanel.hidden = !(selecting || this.swapOpen);
    if (!this.heroPanel.hidden) {
      const me = this.roster.find((e) => e.id === this.deps.selfId());
      const taken = new Set(open ? [] : this.roster.filter((e) => me && e.team === me.team && e.id !== me.id && e.hero >= 0).map((e) => e.hero));
      const mine = selecting ? (me?.hero ?? -1) : (self?.hero ?? -1);
      for (const [index, card] of this.heroCards) {
        card.classList.toggle('picked', index === mine);
        if (card.disabled !== taken.has(index)) card.disabled = taken.has(index);
      }
      setText(this.heroTitle, selecting ? 'Choose your hero' : 'Change hero');
      setText(this.heroTimer, selecting && match ? clock(match.phaseTicks) : `${KEY_LABELS.hero[this.device]} to close`);
      this.readyBtn.hidden = !selecting;
      this.readyBtn.classList.toggle('on', !!me?.ready);
      setData(this.readyBtn, 'cue', me?.ready ? 'ui.back' : 'ui.ready');
      setText(this.readyBtn, me?.ready ? 'Ready ✓' : 'Ready');
    }

    this.countdown.hidden = phase !== 'countdown' || !match;
    if (!this.countdown.hidden && match) {
      const n = Math.max(1, Math.ceil(match.phaseTicks / TICK_RATE));
      if (n !== this.lastCount) {
        this.lastCount = n;
        this.countdown.textContent = String(n);
        // Pop the new number in, and tick once for it.
        this.countdown.style.animation = 'none';
        void this.countdown.offsetWidth;
        this.countdown.style.animation = '';
        this.deps.cue('countdown.tick');
      }
    } else {
      this.lastCount = 0;
    }

    const inMatch = !!match && !open && (phase === 'countdown' || phase === 'playing' || phase === 'results');
    this.objective.hidden = !inMatch;
    if (inMatch && match) {
      const control = match.mode === 'control';
      const target = control ? 100 : match.short ? MATCH_RULES.short.tdmTarget : MATCH_RULES.tdm.target;
      for (const t of [0, 1] as const) {
        setText(this.scoreEls[t], control ? `${Math.floor(match.score[t] + 1e-6)}%` : String(match.score[t]));
        this.scoreEls[t].classList.toggle('owner', control && match.owner === t);
        this.scoreBars[t].style.setProperty('--fill', `${Math.min(100, (match.score[t] / target) * 100).toFixed(1)}%`);
      }
      setData(this.objective, 'owner', String(match.owner));
      setData(this.objective, 'mode', match.mode);
      const myTeam = self?.team ?? this.teamOf(this.deps.selfId());
      setData(this.objective, 'mine', String(myTeam));
      this.pointEl.hidden = !control;
      if (control) {
        const owner = match.owner >= 0 ? TEAMS[match.owner as 0 | 1].name : 'Unclaimed';
        const state = match.overtime ? 'OVERTIME' : match.contested ? 'CONTESTED' : match.capTeam >= 0 ? `${TEAMS[match.capTeam as 0 | 1].name} capturing ${Math.round(match.capProgress * 100)}%` : owner;
        setText(this.pointEl, state);
        setData(this.pointEl, 'state', match.overtime ? 'overtime' : match.contested ? 'contested' : match.capTeam >= 0 ? 'capturing' : match.owner >= 0 ? 'held' : 'neutral');
        setData(this.pointEl, 'team', String(match.capTeam >= 0 ? match.capTeam : match.owner));
        this.pointEl.style.setProperty('--cap', `${Math.round((match.capTeam >= 0 ? match.capProgress : 0) * 100)}%`);
      }
      const cap = secToTicks(control ? MATCH_RULES.control.timeCapSec : MATCH_RULES.tdm.timeCapSec);
      setText(this.timerEl, phase === 'playing' ? clock(cap - match.playTicks) : phase === 'countdown' ? clock(cap) : '');
    }

    // Ability tiles are useful wherever a hero is in play, the range included.
    const showKit = !!self && !!hero && self.alive && phase !== 'lobby' && phase !== 'heroSelect';
    this.abilities.hidden = !showKit;
    if (showKit && self && hero) {
      this.showKit(hero);
      const defs = [hero.ability1, hero.ability2];
      for (const i of [0, 1] as const) {
        const left = self.cd[i];
        const t = this.cdTiles[i];
        setText(t.value, left > 0 ? (left / TICK_RATE).toFixed(1) : 'READY');
        t.el.classList.toggle('ready', left === 0);
        setData(t.el, 'ready', left === 0 ? '1' : '0');
        const total = Math.max(1, secToTicks(defs[i]!.cooldown));
        t.el.style.setProperty('--left', `${Math.round(Math.min(1, left / total) * 360)}deg`);
      }
      const cost = hero.ultimate.chargeCost;
      const pct = cost > 0 ? Math.min(100, Math.floor((self.ult / cost) * 100)) : 0;
      const active = self.ultActiveTicks > 0;
      const u = this.ultTile;
      setText(u.value, active ? 'ACTIVE' : pct >= 100 ? 'READY' : `${pct}%`);
      u.el.classList.toggle('ready', pct >= 100 && !active);
      u.el.classList.toggle('active', active);
      setData(u.el, 'pct', String(pct));
      u.el.style.setProperty('--pct', `${pct * 3.6}deg`);
      // The meter filling up is heard once, the moment it happens.
      if (this.lastUlt.hero === hero.id && this.lastUlt.pct >= 0 && this.lastUlt.pct < 100 && pct >= 100 && !active) this.deps.cue('ult.ready');
      this.lastUlt = { hero: hero.id, pct };
    } else if (!self || !hero) {
      this.lastUlt = { hero: '', pct: -1 };
    }

    const over = !!match && phase === 'results';
    this.results.hidden = !over;
    if (over && match) {
      const myTeam = self?.team ?? -1;
      const outcome = match.winner === DRAW || match.winner === NO_WINNER ? 'DRAW' : match.winner === myTeam ? 'VICTORY' : 'DEFEAT';
      setText(this.resultTitle, outcome);
      setData(this.resultTitle, 'winner', String(match.winner));
      setData(this.results, 'outcome', outcome.toLowerCase());
      setText(this.resultNext, `${match.winner === 0 || match.winner === 1 ? `${TEAMS[match.winner].name} win. ` : ''}Next match in ${Math.ceil(match.phaseTicks / TICK_RATE)}`);
    }
    this.board.hidden = !(over || (this.boardHeld && !!match && phase !== 'lobby'));
    this.board.classList.toggle('with-results', over);

    if (!this.announce.hidden && now > this.announceUntil) this.announce.hidden = true;
  }
}
