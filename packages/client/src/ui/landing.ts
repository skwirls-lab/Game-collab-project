import { TEAMS, WORLD } from '@game/shared';
import { art, emblemUrl, h } from './dom';
import { emblemGlyph, gearGlyph } from './icons';

/** The controls, as shown on the landing page and nowhere else: one place to keep them true. */
export const CONTROLS: readonly (readonly [string, string])[] = [
  ['W A S D', 'Move'],
  ['Mouse', 'Aim'],
  ['LMB', 'Fire'],
  ['Shift', 'First ability'],
  ['E', 'Second ability'],
  ['Q', 'Ultimate, when charged'],
  ['R', 'Reload'],
  ['Space', 'Jump'],
  ['H', 'Change hero (in your boathouse)'],
  ['Tab', 'Scoreboard'],
  ['F3', 'Network stats'],
  ['Esc', 'Settings'],
];

export type LandingChoice = { kind: 'play'; name: string } | { kind: 'join'; name: string; room: string } | { kind: 'range'; name: string };

export interface LandingDeps {
  initialName: string;
  choose: (c: LandingChoice) => void;
  openSettings: () => void;
}

const cleanRoom = (v: string): string => v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

/** First screen: the title, a name, three ways in, and how to play. */
export class Landing {
  readonly el: HTMLDivElement;
  private readonly nameInput: HTMLInputElement;
  private readonly roomInput: HTMLInputElement;
  private readonly errorEl: HTMLDivElement;

  constructor(parent: HTMLElement, deps: LandingDeps) {
    this.el = h('div', parent, 'landing', 'landing');

    const gear = h('button', this.el, 'btn btn-icon landing-gear', 'settings-button');
    gear.innerHTML = gearGlyph();
    gear.title = 'Settings';
    gear.setAttribute('aria-label', 'Settings');
    gear.onclick = () => deps.openSettings();

    const left = h('div', this.el, 'landing-left');
    const logo = h('div', left, 'logo');
    h('div', logo, 'logo-kicker', '', '3 v 3 hero shooter');
    h('h1', logo, 'logo-title', 'landing-title', WORLD.title);
    h('div', left, 'caption landing-blurb', '', WORLD.blurb);
    const crews = h('div', left, 'landing-crews');
    for (const team of [0, 1] as const) {
      const c = h('div', crews, `crew ${team === 0 ? 'team-a' : 'team-b'}`);
      const slot = h('span', c, 'emblem');
      slot.innerHTML = emblemGlyph(team);
      art(slot, emblemUrl(team), 'emblem-img');
      const words = h('div', c, 'crew-words');
      h('div', words, 'crew-name', '', TEAMS[team].name);
      h('div', words, 'crew-motto', '', TEAMS[team].motto);
      if (team === 0) h('div', crews, 'crew-vs', '', 'VS');
    }

    const mid = h('form', this.el, 'panel landing-panel', 'landing-form');
    h('div', mid, 'panel-title', '', 'Join the fight');
    const nameRow = h('label', mid, 'field');
    h('span', nameRow, 'field-label', '', 'Your name');
    this.nameInput = h('input', nameRow, 'input', 'landing-name');
    this.nameInput.maxLength = 16;
    this.nameInput.placeholder = 'Player';
    this.nameInput.value = deps.initialName;
    this.nameInput.autocomplete = 'off';
    this.nameInput.spellcheck = false;

    const play = h('button', mid, 'btn btn-go btn-big', 'landing-play', 'Play');
    play.type = 'submit';
    h('div', mid, 'panel-note', '', 'Opens a new room. Empty seats are filled by bots.');

    h('div', mid, 'divider', '', 'or join a friend');
    const joinRow = h('div', mid, 'panel-row');
    this.roomInput = h('input', joinRow, 'input input-code', 'landing-room');
    this.roomInput.maxLength = 4;
    this.roomInput.placeholder = 'CODE';
    this.roomInput.autocomplete = 'off';
    this.roomInput.spellcheck = false;
    this.roomInput.setAttribute('aria-label', 'Room code');
    const join = h('button', joinRow, 'btn', 'landing-join', 'Join room');
    join.type = 'button';
    this.errorEl = h('div', mid, 'form-error', 'landing-error');
    this.errorEl.hidden = true;

    h('div', mid, 'divider', '', 'or warm up');
    const range = h('button', mid, 'btn', 'landing-range', 'Practice range');
    range.type = 'button';

    const how = h('div', this.el, 'panel how-to', 'how-to-play');
    h('div', how, 'panel-title', '', 'How to play');
    h('p', how, 'how-goal', '', `Two crews of three fight over the ${WORLD.resource} shard in ${WORLD.arena}. Stand on the point to claim it, hold it to 100% and your crew wins.`);
    const keys = h('dl', how, 'keys');
    for (const [key, what] of CONTROLS) {
      const dt = h('dt', keys);
      for (const part of key.split(' ')) h('kbd', dt, '', '', part);
      h('dd', keys, '', '', what);
    }

    const name = (): string => this.nameInput.value.trim().slice(0, 16);
    this.roomInput.addEventListener('input', () => {
      this.roomInput.value = cleanRoom(this.roomInput.value);
      this.errorEl.hidden = true;
    });
    const tryJoin = (): void => {
      const room = cleanRoom(this.roomInput.value);
      if (room.length !== 4) {
        this.showError('A room code is four letters, like the one on your friend\'s lobby screen.');
        this.roomInput.focus();
        return;
      }
      deps.choose({ kind: 'join', name: name(), room });
    };
    mid.addEventListener('submit', (e) => {
      e.preventDefault();
      // Enter in the code field joins; anywhere else it plays.
      if (document.activeElement === this.roomInput && this.roomInput.value) tryJoin();
      else deps.choose({ kind: 'play', name: name() });
    });
    join.onclick = tryJoin;
    range.onclick = () => deps.choose({ kind: 'range', name: name() });
    // Typing a name must not steer the game or open panels.
    for (const input of [this.nameInput, this.roomInput]) input.addEventListener('keydown', (e) => e.stopPropagation());
  }

  showError(text: string): void {
    this.errorEl.textContent = text;
    this.errorEl.hidden = false;
  }
}

export interface NetProblem {
  title: string;
  body: string;
  /** Offer "Try again" (reload) as well as the way back. */
  retry: boolean;
}

/** A friendly reading of why the server turned us away. */
export const explainReject = (reason: string, room: string): NetProblem => {
  const r = reason.toLowerCase();
  if (r.includes('room full')) return { title: 'Room full!', body: `Room ${room || 'you asked for'} already has all six seats taken. Ask your friend to open a new room, or start your own.`, retry: true };
  if (r.includes('server full')) return { title: 'Harbour\'s packed!', body: 'Every room on the server is in use. Give it a minute and try again.', retry: true };
  if (r.includes('bad room code')) return { title: 'No such room', body: 'A room code is four letters. Check it with your friend and try again.', retry: false };
  if (r.includes('version')) return { title: 'New edition out!', body: 'The game has been updated since this page loaded. Reload to get the new version.', retry: true };
  return { title: 'Could not join', body: `The server said: ${reason || 'no reason given'}.`, retry: true };
};

export const explainClose = (wasJoined: boolean): NetProblem =>
  wasJoined
    ? { title: 'Connection lost', body: 'The line to the server dropped. Your seat is kept for a short while: try again to get back in.', retry: true }
    : { title: 'Can\'t reach the server', body: 'The game server is not answering. Check your connection and try again in a moment.', retry: true };

/** The panel shown when the server refuses us or the connection drops. */
export class NetErrorPanel {
  readonly el: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly retryBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, retry: () => void, back: () => void) {
    this.el = h('div', parent, 'modal net-error', 'net-error');
    this.el.hidden = true;
    const panel = h('div', this.el, 'panel net-error-panel');
    this.title = h('div', panel, 'splash-title', 'net-error-title');
    this.body = h('div', panel, 'caption', 'net-error-body');
    const row = h('div', panel, 'panel-row center');
    this.retryBtn = h('button', row, 'btn btn-go', 'net-error-retry', 'Try again');
    this.retryBtn.onclick = retry;
    const backBtn = h('button', row, 'btn', 'net-error-back', 'Back to title');
    backBtn.dataset.cue = 'ui.back';
    backBtn.onclick = back;
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  show(p: NetProblem): void {
    if (this.open) return;
    this.title.textContent = p.title;
    this.body.textContent = p.body;
    this.retryBtn.hidden = !p.retry;
    this.el.hidden = false;
  }
}
