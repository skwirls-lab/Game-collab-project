/** Small DOM helpers shared by the HUD and the menus. */

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement | null, cls = '', testid = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (testid) e.dataset.testid = testid;
  if (text) e.textContent = text;
  parent?.appendChild(e);
  return e;
};

/** Write text only when it changed, so a per-frame update does not churn the layout. */
export const setText = (e: HTMLElement, text: string): void => {
  if (e.textContent !== text) e.textContent = text;
};

/** Set a data attribute only when it changed. */
export const setData = (e: HTMLElement, key: string, value: string): void => {
  if (e.dataset[key] !== value) e.dataset[key] = value;
};

/** A literal space between two inline children, so the element's text reads as separate words. */
export const gap = (parent: HTMLElement): void => {
  parent.appendChild(document.createTextNode(' '));
};

/**
 * An art slot: an owner-supplied picture over a drawn fallback. The picture hides itself when the
 * file is missing or is not an image, and the fallback (whatever else is in `slot`) stays.
 */
export const art = (slot: HTMLElement, src: string, cls: string): HTMLImageElement => {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.addEventListener('error', () => {
    img.hidden = true;
    slot.classList.remove('has-art');
  });
  img.addEventListener('load', () => {
    if (img.naturalWidth > 0) slot.classList.add('has-art');
  });
  if (src) img.src = src;
  else img.hidden = true;
  slot.appendChild(img);
  return img;
};

export const portraitUrl = (heroId: string): string => `/art/portrait-${heroId}.png`;
export const iconUrl = (heroId: string, slot: number): string => `/art/icon-${heroId}-${slot}.png`;
export const emblemUrl = (team: number): string => `/art/emblem-${team === 0 ? 'a' : 'b'}.png`;

/**
 * Menu sounds for every button under `root`: a tick on hover and a click on press.
 * A button can name its own press cue with `data-cue` (for example `ui.ready` or `ui.back`).
 */
export const wireUiSounds = (root: HTMLElement, play: (cue: string) => void): void => {
  const buttonOf = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>('button, [data-cue]') : null);
  root.addEventListener('click', (e) => {
    const b = buttonOf(e.target);
    if (b && !(b as HTMLButtonElement).disabled) play(b.dataset.cue || 'ui.click');
  });
  root.addEventListener('mouseover', (e) => {
    const b = buttonOf(e.target);
    if (!b || (b as HTMLButtonElement).disabled) return;
    // Moving between a button's own children is not a new hover.
    if (e.relatedTarget instanceof Node && b.contains(e.relatedTarget)) return;
    play('ui.hover');
  });
};
