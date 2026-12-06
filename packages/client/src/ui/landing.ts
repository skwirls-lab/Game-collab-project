import { TEAMS, WORLD } from '@game/shared';
import type { Device } from '../input/gamepad';
import { art, emblemUrl, h } from './dom';
import { emblemGlyph, gearGlyph } from './icons';

/** The controls, as shown on the landing page and nowhere else: one place to keep them true. */
/** Each row: keyboard and mouse, controller (empty when there is no equivalent), what it does. Separate keys with ' '. */
export const CONTROLS: readonly (readonly [string, string, string])[] = [
  ['W A S D', 'L-stick', 'Move'],
  ['Mouse', 'R-stick', 'Aim'],
  ['LMB', 'RT', 'Fire'],
  ['Shift', 'LT LB', 'First ability'],
  ['E', 'RB', 'Second ability'],
  ['Q', 'Y', 'Ultimate, when charged'],
  ['R', 'X', 'Reload'],
  ['Space', 'A', 'Jump'],
  ['H', 'D-pad↑', 'Change hero (in your boathouse)'],
  ['Tab', 'View', 'Scoreboard'],
  ['F3', '', 'Network stats'],
  ['Esc', 'B Start', 'Settings'],
];

/** The controls for a view: the arena view has no jump. */
export const controlsFor = (view: 'arena' | 'fp'): typeof CONTROLS => (view === 'arena' ? CONTROLS.filter(([, , what]) => what !== 'Jump') : CONTROLS);

export type LandingChoice = { kind: 'play'; name: string } | { kind: 'join'; name: string; room: string } | { kind: 'range'; name: string };

export interface LandingDeps {
  initialName: string;
  view?: 'arena' | 'fp';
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
  private readonly keysEl: HTMLDListElement;
  private readonly padNote: HTMLDivElement;

  private readonly view: 'arena' | 'fp';

  constructor(parent: HTMLElement, deps: LandingDeps) {
    this.view = deps.view ?? 'fp';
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
    play.dataset.default = '';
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
    this.keysEl = h('dl', how, 'keys', 'landing-controls');
    this.padNote = h('div', how, 'panel-note', 'how-to-pad', 'Controllers work too: press any button on yours and these hints switch over.');
    this.setDevice('kbm');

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

  /** Show the controls for the device in use. */
  setDevice(device: Device): void {
    this.keysEl.textContent = '';
    this.keysEl.dataset.device = device;
    for (const [keys, pad, what] of controlsFor(this.view)) {
      const label = device === 'gamepad' ? pad : keys;
      if (!label) continue;
      const dt = h('dt', this.keysEl);
      for (const part of label.split(' ')) h('kbd', dt, '', '', part);
      h('dd', this.keysEl, '', '', what);
    }
    this.padNote.textContent =
      device === 'gamepad'
        ? 'In menus: D-pad or left stick moves, A chooses, B goes back, Start presses the big button. Keyboard and mouse still work.'
        : 'Controllers work too: press any button on yours and these hints switch over.';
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
    this.retryBtn.dataset.default = '';
    const backBtn = h('button', row, 'btn', 'net-error-back', 'Back to title');
    backBtn.dataset.cue = 'ui.back';
    backBtn.dataset.back = '';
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
