import type { FromPhone, PhoneView, ToPhone } from '../shared/types';
import { LETTERS } from '../shared/quiz';
import { lang, t } from '../shared/i18n';
import { $, calm, Countdown, dial, fadeDial, h, paint, pop, showDial, useLang } from './dom';
import { icon } from './icons';

const store = {
  get(key: string): string { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } },
  set(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};
/** crypto.randomUUID does not exist on plain http pages, so the id is put together by hand. */
const makeId = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

const id = store.get('quiz-id') || makeId();
store.set('quiz-id', id);
let name = store.get('quiz-name');
let joining = !name;
let refused = '';
/** The name is in use on another phone and this one may take the seat over. */
let taken = false;
let takeOver = false;
let view: PhoneView | null = null;
/** Shown at once after a tap, until the server confirms it. */
let pending: { key: string; i: number } | null = null;
let ws: WebSocket | null = null;
let timer = 0;
let wait = 300;
let lastSeen = 0;
let qr = { url: '', svg: '' };

const send = (m: FromPhone): void => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };

let lineTimer = 0;
/** The line below the bar: it stays while the phone is cut off, and says for a moment that it is back. */
function offline(off: boolean): void {
  const was = document.body.classList.contains('off');
  if (off === was) return;
  document.body.classList.toggle('off', off);
  clearTimeout(lineTimer);
  $('line').hidden = false;
  $('line').textContent = off ? t.phone.lost : t.phone.back;
  if (!off) lineTimer = window.setTimeout(() => { $('line').hidden = true; }, 2500);
}

/** The points on the screen. They run up or down to a new total instead of jumping to it. */
let points: number | null = null;
let running = 0;
function showPoints(n: number): void {
  $('state').textContent = t.points(n);
  const total = document.getElementById('total');
  if (total) total.textContent = n.toLocaleString(t.locale);
}
function setPoints(next: number | null): void {
  const from = points;
  if (next === from) {
    if (next !== null && !running) showPoints(next);
    return;
  }
  points = next;
  cancelAnimationFrame(running);
  running = 0;
  if (next === null) return;
  if (from === null || calm()) { showPoints(next); return; }
  const began = performance.now();
  const frame = (now: number): void => {
    const share = Math.min(1, Math.max(0, (now - began - 350) / 900));
    showPoints(Math.round(from + (next - from) * (1 - (1 - share) ** 3)));
    running = share < 1 ? requestAnimationFrame(frame) : 0;
    if (share === 1) for (const el of [$('state'), document.getElementById('total')]) if (el) pop(el);
  };
  showPoints(from);
  running = requestAnimationFrame(frame);
}
/** The last number of the countdown, because the screen is redrawn with every message. */
let readyShown = '';
const clock = new Countdown((left, share, paused) => {
  const box = $('clock');
  const ready = view?.phase === 'ready' ? document.getElementById('ready') : null;
  box.hidden = left === null || joining || !!ready;
  if (view?.phase === 'preview' && !joining) {
    // Its place is kept free, so that the boxes do not move when the time for answering starts.
    box.hidden = !view.timed;
    box.classList.remove('low', 'held');
    (box.firstElementChild as HTMLElement).style.transform = 'scaleX(0)';
    (box.lastElementChild as HTMLElement).textContent = '';
    showDial(left, share, paused);
    return;
  }
  if (ready) {
    const text = String(Math.max(1, left ?? 1));
    if (ready.textContent !== text) { ready.textContent = text; if (text !== readyShown) pop(ready); }
    readyShown = text;
    $('readyText').textContent = paused ? t.phone.readyPaused : t.phone.ready;
    return;
  }
  box.classList.toggle('low', left !== null && left <= 5 && !paused);
  box.classList.toggle('held', paused);
  (box.firstElementChild as HTMLElement).style.transform = `scaleX(${share})`;
  (box.lastElementChild as HTMLElement).textContent = `${t.phone.secondsLeft(left ?? 0)}${paused ? t.phone.paused : ''}`;
});

function connect(): void {
  clearTimeout(timer);
  if (joining) return;
  const sock = new WebSocket(`ws://${location.host}/ws`);
  ws = sock;
  lastSeen = Date.now();
  sock.onopen = () => { wait = 300; send({ t: 'hello', id, name, takeOver }); };
  sock.onmessage = (e: MessageEvent<string>) => {
    if (sock !== ws) return;
    lastSeen = Date.now();
    const m = JSON.parse(e.data) as ToPhone;
    if (m.t === 'ping') send({ t: 'pong', at: m.at });
    if (m.t === 'view') {
      takeOver = false;
      view = m.view;
      if (view.lang && view.lang !== lang) useLang(view.lang);
      offline(false);
      document.body.classList.toggle('still', view.motion === false);
      if (view.theme && view.mode) paint(view.theme, view.mode);
      tint();
      if (view.name) { name = view.name; store.set('quiz-name', name); }
      if (pending && (pending.key !== view.key || view.mine === pending.i || !view.open)) pending = null;
      draw();
      clock.set(view.clock, m.now);
    }
    if (m.t === 'qr') {
      qr = { url: m.url, svg: m.svg };
      if (invitation) invite();
      draw();
    }
    if (m.t === 'refused') leave(m.reason, m.taken);
    if (m.t === 'removed') leave(t.phone.removed);
  };
  sock.onclose = (e) => {
    if (sock !== ws || joining) return;
    if (e.code === 4000) { leave(t.phone.elsewhere(name)); return; }
    offline(true);
    timer = window.setTimeout(connect, wait);
    wait = Math.min(wait * 1.6, 3000);
  };
}

let invitation: HTMLDialogElement | null = null;
/** The code over the whole screen, so that the player can pass the game on to others. */
function invite(): void {
  invitation?.close();
  if (!qr.svg) return;
  const code = h('div', { class: 'code' });
  // The markup comes from our own server, which draws it from the laptop's address.
  code.innerHTML = qr.svg;
  const d = h('dialog', { 'aria-labelledby': 'inviteTitle' },
    h('h1', { id: 'inviteTitle' }, t.phone.inviteTitle), code,
    h('b', {}, qr.url.replace(/^http:\/\/|\/$/g, '')),
    h('button', { type: 'button', class: 'go', onclick: () => d.close() }, t.ui.close));
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => { d.remove(); if (invitation === d) invitation = null; });
  invitation = d;
  document.body.append(d);
  d.showModal();
}
$('invite').append(icon('qr'));
$('invite').onclick = invite;

function leave(reason: string, isTaken = false): void {
  const old = ws;
  ws = null;
  joining = true;
  refused = reason;
  taken = isTaken;
  takeOver = false;
  view = null;
  old?.close();
  draw();
}

function reconnect(): void {
  const old = ws;
  ws = null;
  old?.close();
  wait = 300;
  connect();
}

// After the display wakes up the socket may look open although the connection is long dead.
const wake = (): void => {
  if (document.visibilityState === 'visible' && !joining && Date.now() - lastSeen > 3000) reconnect();
};
document.addEventListener('visibilitychange', wake);
addEventListener('pageshow', wake);
addEventListener('online', wake);
setInterval(() => {
  if (!joining && ws && document.visibilityState === 'visible' && Date.now() - lastSeen > 7000) {
    offline(true);
    reconnect();
  }
}, 1000);

function enter(value: string, force: boolean): void {
  name = value;
  refused = '';
  taken = false;
  takeOver = force;
  joining = false;
  store.set('quiz-name', name);
  draw();
  connect();
}

function joinForm(): Node {
  const input = h('input', { id: 'name', maxLength: 24, autocomplete: 'off', value: name, 'aria-label': t.phone.nameLabel, required: true });
  return h('form', {
    class: 'mid',
    onsubmit: (e: Event) => { e.preventDefault(); const value = input.value.trim(); if (value) enter(value, false); },
  },
  h('h1', {}, t.phone.nameTitle),
  h('p', {}, t.phone.nameHelp),
  refused && h('p', { class: 'error', role: 'alert' }, refused),
  taken && h('button', { type: 'button', class: 'take', onclick: () => enter(name, true) }, t.phone.takeOver),
  input,
  h('button', { class: 'go' }, t.phone.enter));
}

const wrong = (q: NonNullable<PhoneView['question']>, i: number, mine?: number): boolean => q.correct !== undefined && mine === i && q.correct !== i;

function placeLine(v: PhoneView): Node | false {
  return !!v.place && h('p', { class: 'place' }, h('span', {}, v.place.round), h('span', {}, t.phone.questionOf(v.place.no, v.place.of)));
}

/** When the ready button was last tapped. A double tap must not take the confirmation back at once. */
let readyAt = 0;
/** Confirms that the player is ready, and takes it back. Its place and size stay the same. */
function readyButton(v: PhoneView): Node | false {
  if (v.ready === undefined) return false;
  return h('button', {
    type: 'button', class: `go ready${v.ready ? ' done' : ''}`, id: 'imReady',
    onclick: () => {
      if (Date.now() - readyAt < 600) return;
      readyAt = Date.now();
      send({ t: 'ready', on: !v.ready });
    },
  }, ...(v.ready ? [h('span', {}, icon('check'), t.phone.othersReady), h('small', {}, t.phone.undoReady)] : [t.phone.imReady]));
}

/** A picture for a moment with nothing to read or to pick. */
const cheers = (): Node => $<HTMLTemplateElement>('cheers').content.cloneNode(true);

/** Something to do before the game: the glasses clink here and the player's name jumps on the presentation. */
function cheersButton(): Node {
  const button = h('button', {
    type: 'button', class: 'clinker',
    onclick: () => {
      send({ t: 'cheers' });
      button.classList.remove('clink');
      void button.offsetWidth; // starts the animation again
      button.classList.add('clink');
    },
  }, cheers(), h('span', {}, t.phone.cheers));
  return button;
}

/** The number is filled in by showPoints(), which also lets it run to the new total. */
const tally = (): Node => h('div', { class: 'tally' }, h('span', {}, t.phone.total), h('b', { id: 'total' }));

function questionScreen(v: PhoneView): Node[] {
  const q = v.question;
  if (!q) return [];
  const mine = pending && v.open ? pending.i : v.mine;
  const shown = q.correct !== undefined;
  const right = shown && mine === q.correct;
  const watching = v.tie && !v.tie.playing;
  const early = v.phase === 'preview';
  const letters = q.letters ? ` letters n${q.slots}` : '';
  const fixed = !v.open || (mine !== undefined && !v.canChange);
  return [
    v.tie ? h('p', { class: 'place' }, h('span', {}, t.phone.tiebreak), h('span', {}, watching ? t.phone.tiePlayers(t.list(v.tie.names)) : t.phone.tieRule)) : placeLine(v) || h('span'),
    h('h2', { class: 'q' }, q.text, v.place?.worth ? [' ', h('span', { class: 'worth' }, t.points(v.place.worth))] : ''),
    ...(q.media && !shown ? [h('p', { class: 'media' }, t.phone.media[q.media])] : []),
    early ? h('div', { class: `opts${letters}` }, Array.from({ length: q.slots }, (_, i) => h('button', { type: 'button', disabled: true, class: `empty c${i}`, 'aria-label': LETTERS[i] })), dial(!!v.clock))
    : h('div', { class: `opts${letters}${fixed ? ' closed' : ''}${shown ? ' shown' : ''}` }, q.options.map((o, i) => h('button', {
      type: 'button', disabled: fixed, class: `c${i}${mine === i ? ' mine' : ''}${wrong(q, i, mine) ? ' wrong' : ''}${q.correct === i ? ' right' : ''}`, 'aria-pressed': String(mine === i),
      onclick: () => {
        if (!v.key) return;
        pending = { key: v.key, i };
        send({ t: 'answer', key: v.key, i });
        draw();
      },
    }, h('b', {}, LETTERS[i]), !q.letters && h('span', {}, o), h('small', {}, shown && q.correct === i ? t.phone.markRight : wrong(q, i, mine) ? t.phone.markWrong : mine === i ? t.phone.markMine : '')))),
    ...(shown && !watching ? [h('p', { class: `verdict ${right ? 'good' : mine === undefined ? '' : 'poor'}`, role: 'status' }, mine === undefined ? t.phone.noAnswer : right ? t.phone.right : t.phone.wrong)] : []),
    ...(shown && !v.tie ? [tally()] : []),
    ...(shown && q.explain ? [h('p', {}, q.explain)] : []),
    ...(v.tie?.done ? [h('p', {}, v.tie.winner ? t.tieWinner(v.tie.winner) : t.phone.tieAgain)] : []),
  ];
}

const mid = (...children: (Node | false)[]): Node[] => [h('div', { class: 'mid' }, ...children)];

function screen(v: PhoneView): Node[] {
  switch (v.phase) {
    case 'lobby': return [
      h('div', { class: 'ticket' }, h('p', {}, t.phone.inGame), h('h1', {}, v.name),
        h('button', { type: 'button', 'aria-label': t.phone.rename, onclick: () => leave('') }, icon('pencil'))),
      cheersButton(),
      readyButton(v) || h('p', { class: 'soon' }, t.phone.lobby)];
    case 'round': return [h('div', { class: 'mid center' },
      h('p', {}, t.phone.roundOf(v.place?.roundNo ?? 1, v.place?.roundOf ?? 1)),
      h('div', { class: 'badge', 'aria-hidden': 'true' }, v.place?.roundNo),
      h('h1', {}, v.place?.round ?? ''),
      h('p', {}, t.questions(v.place?.of ?? 0)), readyButton(v))];
    case 'check': return [h('div', { class: 'mid center' }, h('h1', {}, t.tv.check), readyButton(v))];
    case 'ready': return [h('div', { class: 'mid center' },
      h('p', {}, v.tie ? v.tie.playing ? t.phone.tieRule : t.phone.tiePlayers(t.list(v.tie.names)) : v.place?.round),
      h('h1', {}, v.tie ? t.phone.tiebreak : t.phone.questionOf(v.place?.no ?? 1, v.place?.of ?? 1)),
      h('div', { class: 'badge', id: 'ready', role: 'timer' }),
      h('p', { id: 'readyText' }, t.phone.ready))];
    case 'score': if (!v.place || v.place.no < v.place.of) return [h('div', { class: 'mid center' }, h('h1', {}, t.phone.standings), cheers())];
      return [h('div', { class: 'mid center' },
      h('p', {}, t.phone.roundEnd),
      h('h1', {}, v.place?.round ?? ''),
      cheers())];
    case 'reviewIntro': return v.place ? [h('div', { class: 'mid center' }, h('p', {}, t.phone.roundEnd), h('h1', {}, v.place.round), cheers(), h('p', {}, t.phone.roundReview))] : mid(h('h1', {}, t.phone.done), h('p', {}, t.phone.review));
    case 'final': {
      return [h('div', { class: 'mid center' },
        h('p', {}, t.phone.yourPlace),
        v.rank !== undefined && h('b', { class: 'rank' }, t.phone.place(v.rank)),
        h('h1', {}, v.maxPoints ? t.pointsOf(v.points ?? 0, v.maxPoints) : t.points(v.points ?? 0)),
        v.rank === 1 && h('p', {}, t.phone.congratulations),
        v.near && h('ol', { class: 'near', 'aria-label': t.phone.near }, v.near.map((r) => h('li', { class: r.me ? 'me' : '', 'aria-current': r.me && 'true' },
          h('span', {}, t.phone.place(r.rank)), h('span', {}, r.name), h('span', {}, r.points.toLocaleString(t.locale))))))];
    }
    default: return questionScreen(v);
  }
}

/** The bar of the browser takes the colour of the bar of the page. */
function tint(): void {
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle($('bar')).backgroundColor);
}
tint();

let drawnKey = '';
let drawnShown = false;
let drawnEarly = false;
function draw(): void {
  $('who').textContent = joining ? t.quiz : view?.title || name;
  if (joining) { document.body.classList.remove('off'); $('line').hidden = true; }
  if (joining || !view) $('state').textContent = joining ? '' : t.phone.connecting;
  else if (view.points === undefined) $('state').textContent = t.phone.connected;
  const place = view?.phase === 'review' ? 'review' : view?.key ? 'question' : view?.phase;
  const key = joining ? 'join' : `${place}|${view?.key}`;
  const shown = view?.question?.correct !== undefined;
  const mood = key !== drawnKey ? ' fresh' : shown && !drawnShown ? ' revealed' : drawnEarly && view?.phase !== 'preview' ? ' opened' : '';
  const clockBefore = document.getElementById('dial');
  $('main').replaceChildren(h('div', { class: `screen${mood}` }, joining ? joinForm() : view ? screen(view) : mid(h('h1', {}, t.phone.connecting))));
  if (mood === ' opened') fadeDial(clockBefore, document.querySelector('.opts'));
  setPoints(joining ? null : view?.points ?? null);
  const canInvite = !joining && !!qr.svg && !!view?.qr;
  $('invite').hidden = !canInvite;
  document.body.classList.toggle('invites', canInvite);
  if (!canInvite) invitation?.close();
  $('invite').setAttribute('aria-label', t.phone.invite);
  if (key !== drawnKey) {
    scrollTo(0, 0);
    // Nobody may miss a question because of the code.
    invitation?.close();
  }
  drawnKey = key;
  drawnShown = shown;
  drawnEarly = view?.phase === 'preview';
}

draw();
connect();
