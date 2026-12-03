import {
  Cmd, DRAW, MATCH_RULES, MODES, NO_WINNER, PLAYABLE_HEROES, TEAMS, TICK_RATE, WORLD, secToTicks,
  type GameEvent, type HeroDef, type MatchView, type PlayerState, type Role, type RosterEntry,
} from '@game/shared';

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, cls = '', testid = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (testid) e.dataset.testid = testid;
  if (text) e.textContent = text;
  parent.appendChild(e);
  return e;
};

const ROLE_LABEL: Record<Role, string> = { tank: 'Tank', damage: 'Damage', support: 'Support' };
const MODE_LABEL: Record<string, string> = { control: 'Control', tdm: 'Team Deathmatch', range: 'Practice Range', free: 'Free Play' };
const BOT_LEVELS = ['Easy', 'Medium', 'Hard'];
const ANNOUNCE_MS = 2600;

export interface MatchUiDeps {
  heroes: readonly HeroDef[];
  command: (cmd: number, arg?: number) => void;
  selfId: () => number;
  /** Whether the hero panel may be opened right now (in the spawn room or waiting to respawn). */
  canSwap: () => boolean;
}

const clock = (ticks: number): string => {
  const s = Math.max(0, Math.ceil(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Everything on screen that is about the match rather than the hero in hand: lobby, hero select,
 * countdown, objective bar, ability timers, scoreboard, results and announcements.
 * Functional styling only; the presentation phase restyles it.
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
  private readonly pointEl: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly abilities: HTMLDivElement;
  private readonly cdEls: [HTMLDivElement, HTMLDivElement];
  private readonly ultEl: HTMLDivElement;
  private readonly board: HTMLDivElement;
  private readonly boardBody: HTMLDivElement;
  private readonly results: HTMLDivElement;
  private readonly resultTitle: HTMLDivElement;
  private readonly resultNext: HTMLDivElement;
  private readonly announce: HTMLDivElement;
  private announceUntil = 0;
  private rosterKey = '';
  private roster: RosterEntry[] = [];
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
    h('div', this.lobby, 'panel-title', '', WORLD.title);
    this.lobbyCode = h('div', this.lobby, 'lobby-code', 'lobby-code');
    const teams = h('div', this.lobby, 'lobby-teams');
    this.lobbyTeams = [h('div', teams, 'lobby-team team-a', 'lobby-team-0'), h('div', teams, 'lobby-team team-b', 'lobby-team-1')];
    const row = h('div', this.lobby, 'panel-row');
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
    const start = h('button', this.lobby, 'btn btn-go', 'start-button', 'Start');
    start.onclick = () => deps.command(Cmd.Start);
    h('div', this.lobby, 'panel-note', '', 'Empty seats are filled by bots. Share the room code to play together.');

    // Hero select (also the in-match hero swap)
    this.heroPanel = h('div', this.root, 'panel hero-select', 'hero-select');
    const head = h('div', this.heroPanel, 'panel-row spread');
    this.heroTitle = h('div', head, 'panel-title', '', 'Choose your hero');
    this.heroTimer = h('div', head, 'hero-timer', 'hero-timer');
    const grid = h('div', this.heroPanel, 'hero-grid');
    for (const role of ['tank', 'damage', 'support'] as const) {
      const col = h('div', grid, 'hero-col');
      h('div', col, 'hero-role', '', ROLE_LABEL[role]);
      for (const hero of PLAYABLE_HEROES.filter((x) => x.role === role)) {
        const index = deps.heroes.indexOf(hero);
        const card = h('button', col, 'hero-card', `hero-card-${hero.id}`);
        card.style.setProperty('--hero', hero.display.look.primary);
        card.style.setProperty('--hero-accent', hero.display.look.accent);
        h('div', card, 'hero-name', '', hero.display.name);
        h('div', card, 'hero-tagline', '', hero.display.tagline);
        const kit = h('ul', card, 'hero-kit');
        h('li', kit, '', '', `LMB  ${hero.primary.name}`);
        h('li', kit, '', '', `Shift  ${hero.ability1.name}: ${hero.ability1.description}`);
        h('li', kit, '', '', `E  ${hero.ability2.name}: ${hero.ability2.description}`);
        h('li', kit, '', '', `Q  ${hero.ultimate.name}: ${hero.ultimate.description}`);
        card.onclick = () => {
          deps.command(Cmd.Hero, index);
          if (this.swapOpen) this.swapOpen = false;
        };
        this.heroCards.set(index, card);
      }
    }
    this.readyBtn = h('button', this.heroPanel, 'btn btn-go', 'ready-button', 'Ready');
    this.readyBtn.onclick = () => deps.command(Cmd.Ready, this.readyBtn.classList.contains('on') ? 0 : 1);

    this.countdown = h('div', this.root, 'countdown', 'countdown');

    // Objective bar
    this.objective = h('div', this.root, 'objective', 'objective');
    this.scoreEls = [h('div', this.objective, 'score team-a', 'score-0'), h('div', this.objective, 'score team-b', 'score-1')];
    this.pointEl = h('div', this.objective, 'point-state', 'point-state');
    this.objective.insertBefore(this.pointEl, this.scoreEls[1]);
    this.timerEl = h('div', this.objective, 'match-timer', 'match-timer');

    // Ability timers
    this.abilities = h('div', this.root, 'abilities');
    this.cdEls = [h('div', this.abilities, 'ability', 'hud-cd1'), h('div', this.abilities, 'ability', 'hud-cd2')];
    this.ultEl = h('div', this.abilities, 'ability ult', 'hud-ult');

    // Scoreboard and results
    this.board = h('div', this.root, 'panel scoreboard', 'scoreboard');
    this.boardBody = h('div', this.board, 'board-body');
    this.results = h('div', this.root, 'results', 'results');
    this.resultTitle = h('div', this.results, 'result-title', 'result-title');
    this.resultNext = h('div', this.results, 'result-next');

    this.announce = h('div', this.root, 'announce', 'announce');
    this.announce.hidden = true;
  }

  /** True when a panel that needs the mouse is showing. */
  get wantsPointer(): boolean {
    return !this.lobby.hidden || !this.heroPanel.hidden;
  }

  nameOf(id: number): string {
    return this.roster.find((e) => e.id === id)?.name ?? `Player ${id + 1}`;
  }

  setRoster(entries: RosterEntry[], botLevel: number): void {
    this.roster = entries;
    this.botBtn.dataset.level = String(botLevel);
    this.botBtn.textContent = `Bots: ${BOT_LEVELS[botLevel] ?? 'Medium'}`;
    const key = JSON.stringify(entries);
    if (key === this.rosterKey) return;
    this.rosterKey = key;
    const heroName = (i: number): string => this.deps.heroes[i]?.display.name ?? '—';
    for (const team of [0, 1] as const) {
      const box = this.lobbyTeams[team];
      box.textContent = '';
      h('div', box, 'lobby-team-name', '', TEAMS[team].name);
      for (const e of entries.filter((x) => x.team === team)) h('div', box, 'lobby-player', '', e.id === this.deps.selfId() ? `${e.name} (you)` : e.name);
    }
    // Scoreboard rows.
    this.boardBody.textContent = '';
    for (const team of [0, 1] as const) {
      const t = h('div', this.boardBody, `board-team ${team === 0 ? 'team-a' : 'team-b'}`);
      h('div', t, 'board-team-name', '', TEAMS[team].name);
      const headRow = h('div', t, 'board-row board-head');
      for (const c of ['Player', 'Hero', 'Elims', 'Deaths', 'Damage', 'Healing']) h('span', headRow, '', '', c);
      for (const e of entries.filter((x) => x.team === team)) {
        const r = h('div', t, `board-row${e.id === this.deps.selfId() ? ' me' : ''}`, `board-row-${e.id}`);
        for (const c of [e.connected || e.bot ? e.name : `${e.name} (away)`, heroName(e.hero), e.kills, e.deaths, e.damage, e.healing]) h('span', r, '', '', String(c));
      }
    }
  }

  onEvent(e: GameEvent, now: number): void {
    if (e.kind !== 'announce') return;
    const team = e.team === 0 || e.team === 1 ? TEAMS[e.team].name : '';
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
    this.announce.hidden = false;
    this.announceUntil = now + ANNOUNCE_MS;
  }

  update(match: MatchView | null, self: PlayerState | null, roomCode: string, now: number): void {
    const phase = match?.phase ?? 'lobby';
    const open = match ? match.mode === 'range' || match.mode === 'free' : true;
    const hero = self ? this.deps.heroes[self.hero] : undefined;
    if (this.swapOpen && !this.deps.canSwap()) this.swapOpen = false;

    this.lobby.hidden = !match || open || phase !== 'lobby';
    if (!this.lobby.hidden && match) {
      this.lobbyCode.textContent = `Room ${roomCode}`;
      this.modeBtn.dataset.mode = match.mode;
      this.modeBtn.textContent = `Mode: ${MODE_LABEL[match.mode]}`;
      this.lengthBtn.dataset.short = match.short ? '1' : '0';
      this.lengthBtn.textContent = `Length: ${match.short ? 'Short' : 'Standard'}`;
    }

    const selecting = !!match && !open && phase === 'heroSelect';
    this.heroPanel.hidden = !(selecting || this.swapOpen);
    if (!this.heroPanel.hidden) {
      const me = this.roster.find((e) => e.id === this.deps.selfId());
      const taken = new Set(open ? [] : this.roster.filter((e) => me && e.team === me.team && e.id !== me.id && e.hero >= 0).map((e) => e.hero));
      const mine = selecting ? (me?.hero ?? -1) : (self?.hero ?? -1);
      for (const [index, card] of this.heroCards) {
        card.classList.toggle('picked', index === mine);
        card.disabled = taken.has(index);
      }
      this.heroTitle.textContent = selecting ? 'Choose your hero' : 'Change hero';
      this.heroTimer.textContent = selecting && match ? clock(match.phaseTicks) : 'H to close';
      this.readyBtn.hidden = !selecting;
      this.readyBtn.classList.toggle('on', !!me?.ready);
      this.readyBtn.textContent = me?.ready ? 'Ready ✓' : 'Ready';
    }

    this.countdown.hidden = phase !== 'countdown' || !match;
    if (!this.countdown.hidden && match) this.countdown.textContent = String(Math.max(1, Math.ceil(match.phaseTicks / TICK_RATE)));

    const inMatch = !!match && !open && (phase === 'countdown' || phase === 'playing' || phase === 'results');
    this.objective.hidden = !inMatch;
    if (inMatch && match) {
      const control = match.mode === 'control';
      for (const t of [0, 1] as const) {
        this.scoreEls[t].textContent = control ? `${Math.floor(match.score[t] + 1e-6)}%` : String(match.score[t]);
        this.scoreEls[t].classList.toggle('owner', control && match.owner === t);
      }
      this.objective.dataset.owner = String(match.owner);
      this.objective.dataset.mode = match.mode;
      this.pointEl.hidden = !control;
      if (control) {
        const owner = match.owner >= 0 ? TEAMS[match.owner as 0 | 1].name : 'Unclaimed';
        const state = match.overtime ? 'OVERTIME' : match.contested ? 'CONTESTED' : match.capTeam >= 0 ? `${TEAMS[match.capTeam as 0 | 1].name} capturing ${Math.round(match.capProgress * 100)}%` : owner;
        this.pointEl.textContent = state;
        this.pointEl.dataset.state = match.overtime ? 'overtime' : match.contested ? 'contested' : match.capTeam >= 0 ? 'capturing' : match.owner >= 0 ? 'held' : 'neutral';
      }
      const cap = secToTicks(control ? MATCH_RULES.control.timeCapSec : MATCH_RULES.tdm.timeCapSec);
      this.timerEl.textContent = phase === 'playing' ? clock(cap - match.playTicks) : phase === 'countdown' ? clock(cap) : '';
    }

    // Ability timers are useful wherever a hero is in play, the range included.
    const showKit = !!self && !!hero && self.alive && phase !== 'lobby' && phase !== 'heroSelect';
    this.abilities.hidden = !showKit;
    if (showKit && self && hero) {
      const defs = [hero.ability1, hero.ability2];
      const keys = ['Shift', 'E'];
      for (const i of [0, 1] as const) {
        const left = self.cd[i];
        this.cdEls[i].textContent = `${keys[i]}  ${defs[i]!.name}  ${left > 0 ? (left / TICK_RATE).toFixed(1) : 'READY'}`;
        this.cdEls[i].classList.toggle('ready', left === 0);
        this.cdEls[i].dataset.ready = left === 0 ? '1' : '0';
      }
      const cost = hero.ultimate.chargeCost;
      const pct = cost > 0 ? Math.min(100, Math.floor((self.ult / cost) * 100)) : 0;
      const active = self.ultActiveTicks > 0;
      this.ultEl.textContent = `Q  ${hero.ultimate.name}  ${active ? 'ACTIVE' : pct >= 100 ? 'READY' : `${pct}%`}`;
      this.ultEl.classList.toggle('ready', pct >= 100 && !active);
      this.ultEl.dataset.pct = String(pct);
    }

    const over = !!match && phase === 'results';
    this.results.hidden = !over;
    if (over && match) {
      const myTeam = self?.team ?? -1;
      this.resultTitle.textContent = match.winner === DRAW || match.winner === NO_WINNER ? 'DRAW' : match.winner === myTeam ? 'VICTORY' : 'DEFEAT';
      this.resultTitle.dataset.winner = String(match.winner);
      this.resultNext.textContent = `${match.winner === 0 || match.winner === 1 ? `${TEAMS[match.winner].name} win. ` : ''}Next match in ${Math.ceil(match.phaseTicks / TICK_RATE)}`;
    }
    this.board.hidden = !(over || (this.boardHeld && !!match && phase !== 'lobby'));
    this.board.classList.toggle('with-results', over);

    if (!this.announce.hidden && now > this.announceUntil) this.announce.hidden = true;
  }
}
