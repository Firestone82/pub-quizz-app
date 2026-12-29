import { setLang, t, textAt } from '../shared/i18n';
import type { Mode, Theme } from '../shared/look';
import type { Clock } from '../shared/types';

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

type Child = Node | string | number | false | null | undefined;
type Props = Record<string, unknown>;

/** Creates an element. Strings always become text nodes, never markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener);
    else if (key === 'class') el.className = String(value);
    else if (key in el && !key.startsWith('aria')) (el as unknown as Props)[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  el.append(...children.flat().filter((c): c is Node | string | number => c !== false && c !== null && c !== undefined).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}

/** Switches the texts and fills them into the page: `data-t` names the text of an element, `data-t-title` that of its title and so on. */
export function useLang(code: string): void {
  setLang(code);
  document.documentElement.lang = code;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = textAt(el.getAttribute('data-t') ?? '') ?? '';
  for (const name of ['title', 'aria-label', 'placeholder', 'data-text']) {
    for (const el of document.querySelectorAll(`[data-t-${name}]`)) el.setAttribute(name, textAt(el.getAttribute(`data-t-${name}`) ?? '') ?? '');
  }
}
// The server puts the chosen language into the page.
useLang(document.documentElement.lang);

/** Counts down to a server time, using the clock difference measured on the last message. */
export class Countdown {
  private skew = 0;
  private clock: Clock | undefined;
  /** `left` is in whole seconds, `share` is the part of the time that remains, from 1 to 0. */
  constructor(private readonly show: (left: number | null, share: number, paused: boolean) => void) {
    setInterval(() => this.draw(), 100);
  }
  set(clock: Clock | undefined, serverNow: number): void {
    this.skew = serverNow - Date.now();
    this.clock = clock;
    this.draw();
  }
  private draw(): void {
    if (!this.clock) return this.show(null, 0, false);
    const ms = Math.max(0, this.clock.left ?? this.clock.end - Date.now() - this.skew);
    this.show(Math.ceil(ms / 1000), Math.min(1, ms / this.clock.span), this.clock.left !== undefined);
  }
}

/** A short bounce for a number that has just changed. */
export function pop(el: HTMLElement): void {
  if (!calm()) el.animate([{ transform: 'scale(1.18)' }, { transform: 'none' }], { duration: 350, easing: 'ease-out' });
}

const SVG = 'http://www.w3.org/2000/svg';
function shape(tag: string, props: Record<string, string | number>, ...children: Node[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

/** The small clock over the empty boxes that runs down until the options appear. Without `timed` it only says they are coming. */
export function dial(timed: boolean): HTMLElement {
  if (!timed) return h('div', { class: 'dial', id: 'dial' }, h('p', {}, t.optionsSoon));
  const ticks = Array.from({ length: 12 }, (_, i) => shape('line', { x1: 50, y1: 13, x2: 50, y2: i % 3 ? 17 : 20, class: 'tick', transform: `rotate(${i * 30} 50 50)` }));
  return h('div', { class: 'dial', id: 'dial', role: 'timer' }, h('p', {}, t.optionsIn),
    shape('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
      shape('circle', { cx: 50, cy: 50, r: 45, class: 'rim' }),
      shape('circle', { cx: 50, cy: 50, r: 45, class: 'rest', pathLength: 1, transform: 'rotate(-90 50 50)' }),
      ...ticks, shape('line', { x1: 50, y1: 54, x2: 50, y2: 22, class: 'hand' }), shape('circle', { cx: 50, cy: 50, r: 4, class: 'hub' })),
    h('b', {}), h('p', { class: 'held' }, t.tv.paused));
}

/** Moves the hand of the clock, if there is one on the page. */
export function showDial(left: number | null, share: number, paused: boolean): void {
  const el = document.getElementById('dial');
  const number = el?.querySelector('b');
  if (!el || !number) return;
  el.querySelector('.rest')?.setAttribute('stroke-dasharray', `${share} 2`);
  // Both the hand and the ring go round clockwise and meet at the top.
  el.querySelector('.rest')?.setAttribute('transform', `rotate(${270 - 360 * share} 50 50)`);
  el.querySelector('.hand')?.setAttribute('transform', `rotate(${360 * (1 - share)} 50 50)`);
  number.textContent = t.phone.secondsLeft(Math.max(1, left ?? 1));
  el.classList.toggle('stopped', paused);
}

/** Lets the clock vanish over the options that have just appeared in the boxes. `old` is taken from the page before the redraw. */
export function fadeDial(old: HTMLElement | null, host: Element | null): void {
  if (!old || !host || calm()) return;
  old.removeAttribute('id');
  old.setAttribute('aria-hidden', 'true');
  host.append(old);
  old.animate([{ opacity: 1 }, { opacity: 0, scale: '.7' }], { duration: 320, easing: 'ease-in', fill: 'forwards' }).onfinish = () => old.remove();
}

/** Puts the colours chosen in the settings on the page. */
export function paint(theme: Theme, mode: Mode): void {
  const { dataset } = document.documentElement;
  if (dataset.theme === theme && dataset.mode === mode) return;
  dataset.theme = theme;
  dataset.mode = mode;
}

export const calm = (): boolean => document.body.classList.contains('still') || matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Slides elements from where they were to where they are after `edit` has rearranged them.
 * `find` lists them before and after; `key` pairs them up when the edit creates new elements.
 */
export function glide(find: () => HTMLElement[], edit: () => void, key: (el: HTMLElement) => unknown = (el) => el, duration = 160): void {
  const before = new Map(find().map((el) => [key(el), el.getBoundingClientRect()]));
  edit();
  if (calm()) return;
  for (const el of find()) {
    const from = before.get(key(el));
    if (from === undefined) continue;
    for (const a of el.getAnimations()) if (!(a instanceof CSSAnimation)) a.cancel();
    const to = el.getBoundingClientRect();
    const [x, y] = [from.left - to.left, from.top - to.top];
    if (x || y) el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration, easing: 'ease-out' });
  }
}
