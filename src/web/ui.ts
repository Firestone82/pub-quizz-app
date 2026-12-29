// Pieces shared by the control panel and the editor: tabs, dialogs, toasts and buttons that show progress.
import { glide, h } from './dom';
import { t } from '../shared/i18n';
import { icon } from './icons';

export type Tab = 'admin' | 'editor' | 'results' | 'settings';

const TABS: [Tab, 'game' | 'editor' | 'results' | 'settings', string][] = [
  ['admin', 'game', '/admin#game'], ['editor', 'editor', '/editor'], ['results', 'results', '/results'], ['settings', 'settings', '/admin#settings'],
];

/** Tabs switch within the same window. `leave` may first finish what is in progress. */
export function drawTabs(active: Tab, leave: (to: Tab) => Promise<boolean> = () => Promise.resolve(true)): void {
  const nav = document.getElementById('tabs');
  nav?.replaceChildren(...TABS.map(([id, label, href]) => h('a', {
    href, 'aria-current': id === active ? 'page' : undefined,
    onclick: (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      if (id !== active) void leave(id).then((ok) => { if (ok) location.assign(href); });
    },
  }, t.ui[label])));
}

// ---------- toasts ----------
interface ToastOptions { kind?: 'ok' | 'bad' | 'info'; action?: { label: string; run: () => void }; stay?: boolean }
export interface Toast { text: (text: string) => void; progress: (share: number) => void; close: () => void }

let shelf: HTMLElement | null = null;

export function toast(text: string, { kind = 'ok', action, stay = false }: ToastOptions = {}): Toast {
  if (!shelf) document.body.append(shelf = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }));
  // A toast behind an open dialog would be invisible, so it moves along to the topmost layer.
  // Moving it only when needed matters: an element put into the page again starts its animations over.
  const layer = document.querySelector('dialog[open]') ?? document.body;
  if (shelf.parentElement !== layer) layer.append(shelf);
  const label = h('span', {}, text);
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': t.ui.progress });
  const el = h('div', { class: `toast new is-${kind}`, onanimationend: () => el.classList.remove('new') },
    h('i', {}, stay ? '' : icon(kind === 'ok' ? 'check' : kind === 'bad' ? 'warning' : 'info')), label,
    action && h('button', { type: 'button', class: 'act', onclick: () => { close(); action.run(); } }, action.label),
    h('button', { type: 'button', class: 'x', 'aria-label': t.ui.closeMessage, onclick: () => close() }, icon('close')), bar);
  const close = (): void => {
    if (!el.isConnected || el.classList.contains('gone')) return;
    el.classList.add('gone');
    // The ones below move up smoothly instead of jumping.
    setTimeout(() => glide(() => [...document.querySelectorAll<HTMLElement>('.toast:not(.gone)')], () => el.remove(), undefined, 200), 220);
  };
  // The same message again replaces the old one instead of piling up.
  const last = shelf.lastElementChild;
  if (last && !last.classList.contains('gone') && last.querySelector('span')?.textContent === text) {
    el.classList.remove('new');
    last.replaceWith(el);
  } else shelf.append(el);
  while (shelf.childElementCount > 4) shelf.firstElementChild?.remove();
  if (!stay) {
    // A message being read, or about to be clicked, does not run away.
    const wait = action || kind === 'bad' ? 7000 : 3200;
    let timer = setTimeout(close, wait);
    el.addEventListener('pointerenter', () => clearTimeout(timer));
    el.addEventListener('pointerleave', () => { timer = setTimeout(close, 1500); });
  }
  return {
    text: (next) => { label.textContent = next; },
    progress: (share) => { bar.hidden = false; bar.value = share; },
    close,
  };
}

// ---------- dialogs ----------
interface Choice<T extends string> { value: T; label: string; kind?: 'red' | 'gold' | ''; hint?: string }

/** Asks before something that cannot be taken back. Resolves to `null` when the answer is no. */
export function ask<T extends string>(title: string, text: string, choices: Choice<T>[], no = t.ui.cancel): Promise<T | null> {
  return new Promise((done) => {
    const stacked = choices.some((c) => c.hint);
    const d = h('dialog', { class: 'ask', 'aria-labelledby': 'askTitle' },
      h('h2', { id: 'askTitle' }, title), h('p', {}, text),
      h('form', { method: 'dialog', class: stacked ? 'stacked' : '' },
        choices.map((c) => h('button', { value: c.value, class: `btn ${c.kind ?? 'red'}` }, c.label, c.hint && h('small', {}, c.hint))),
        h('button', { class: 'btn dismiss', value: '', autofocus: true }, no)));
    d.addEventListener('close', () => {
      if (shelf && d.contains(shelf)) document.body.append(shelf);
      d.remove();
      done((d.returnValue || null) as T | null);
    });
    d.addEventListener('click', (e) => { if (e.target === d) d.close(''); });
    document.body.append(d);
    d.showModal();
  });
}
export const sure = async (title: string, text: string, yes: string): Promise<boolean> =>
  (await ask(title, text, [{ value: 'yes', label: yes }])) === 'yes';

// ---------- menus ----------
/** Opens `menu` from `button`; closes it after a choice, a click elsewhere or Escape. */
export function dropdown(button: HTMLElement, menu: HTMLElement): void {
  const items = (): HTMLButtonElement[] => [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const toggle = (open: boolean, back = false): void => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) items()[0]?.focus({ preventScroll: true }); else if (back) button.focus();
  };
  button.addEventListener('click', () => toggle(menu.hidden));
  menu.addEventListener('click', () => toggle(false, true));
  document.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node) && !button.contains(e.target as Node)) toggle(false);
  });
  menu.addEventListener('focusout', (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !menu.contains(to) && to !== button) toggle(false);
  });
  menu.addEventListener('keydown', (e) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') toggle(false, true);
    else if (e.key === 'ArrowDown') list[(at + 1) % list.length]?.focus();
    else if (e.key === 'ArrowUp') list[(at - 1 + list.length) % list.length]?.focus();
    else return;
    e.preventDefault();
  });
}

// ---------- tips ----------
const tip = h('div', { id: 'tip', role: 'tooltip', popover: 'manual' });
let tipFor: HTMLElement | null = null;

function showTip(el: HTMLElement | null): void {
  tipFor = el;
  if (!el) { if (tip.isConnected) tip.hidePopover(); return; }
  tip.textContent = el.dataset.tip ?? '';
  if (!tip.isConnected) document.body.append(tip);
  // Shown again it gets on top of a dialog opened meanwhile.
  tip.hidePopover();
  tip.showPopover();
  const at = el.getBoundingClientRect();
  const own = tip.getBoundingClientRect();
  const above = at.top - own.height - 8;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - own.width - 8, at.left + (at.width - own.width) / 2))}px`;
  tip.style.top = `${above >= 8 ? above : at.bottom + 8}px`;
}

/** A disabled control gets no mouse events, so its reason is looked up from what lies under it. */
document.addEventListener('pointermove', (e) => {
  const under = e.target as Element;
  const hit = [...under.querySelectorAll<HTMLElement>('[data-tip]:disabled')].find((el) => {
    const r = el.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
  });
  const el = hit ?? under.closest<HTMLElement>('[data-tip]:not(:disabled)');
  if (el !== tipFor) showTip(el);
});
document.documentElement.addEventListener('pointerleave', () => showTip(null));
document.addEventListener('scroll', () => { if (tipFor) showTip(null); }, true);
// The control may be redrawn or switched on while the mouse rests on it.
setInterval(() => { if (tipFor && (!tipFor.isConnected || !tipFor.dataset.tip)) showTip(null); }, 250);

/** Switches a control off and says why when the mouse is over it; without a reason it is on. */
export function block(el: HTMLButtonElement, reason: string): void {
  el.disabled = !!reason;
  if (el.dataset.tip === (reason || undefined)) return;
  if (reason) { el.dataset.tip = reason; el.setAttribute('aria-description', reason); }
  else { delete el.dataset.tip; el.removeAttribute('aria-description'); }
  if (el === tipFor) showTip(reason ? el : null);
}
/** The same for a control that is just being created. */
export const blocked = (reason: string): Record<string, unknown> => ({ disabled: !!reason, 'data-tip': reason || undefined, 'aria-description': reason || undefined });

// ---------- progress ----------
/** Why a request to the server failed, in words. */
export const reason = (e: unknown): string => (e instanceof TypeError ? t.editor.checkRunning : (e as Error).message);

/** Keeps a button spinning and out of reach until the work is done. */
export async function busy<T>(button: HTMLElement | null | undefined, work: Promise<T>): Promise<T> {
  if (!button) return work;
  // `inert` and not `disabled`, which the page itself may be switching in the meantime.
  button.inert = true;
  // Most work is done in a few milliseconds, where a spinner would only flicker.
  let since = 0;
  const wait = setTimeout(() => {
    since = Date.now();
    button.classList.add('busy');
    button.setAttribute('aria-busy', 'true');
  }, 100);
  try {
    return await work;
  } finally {
    clearTimeout(wait);
    const clear = (): void => { button.classList.remove('busy'); button.removeAttribute('aria-busy'); };
    if (since) setTimeout(clear, Math.max(0, since + 350 - Date.now()));
    button.inert = false;
  }
}

/** Sends a file and reports how much of it is through, which `fetch` cannot do. */
export function send(url: string, body: Blob, progress: (share: number) => void): Promise<string> {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
    x.onload = () => (x.status < 300 ? done(x.responseText) : fail(new Error(x.responseText)));
    x.onerror = () => fail(new TypeError('offline'));
    x.send(body);
  });
}
