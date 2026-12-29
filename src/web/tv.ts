import type { Check, FromTv, RankRow, Sound, ToTv, TvView } from '../shared/types';
import { LETTERS, limitOf } from '../shared/quiz';
import { lang, t } from '../shared/i18n';
import { $, Countdown, calm, dial, fadeDial, glide, h, paint, pop, showDial, useLang } from './dom';

let ws: WebSocket;
let view: TvView | null = null;
let sound: Sound = { playing: false, start: 0, seq: 0, volume: 100 };
let stageKey = '';
const send = (m: FromTv): void => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

let url = '';
const showUrl = (): void => { $('url').textContent = url || t.tv.offline; };

// ---------- connection ----------
let lastSeen = 0;
function connect(): void {
  const sock = new WebSocket(`ws://${location.host}/ws-tv`);
  ws = sock;
  lastSeen = Date.now();
  ws.onopen = () => { $('lost').hidden = true; blocked = null; checkSound(); };
  ws.onmessage = (e: MessageEvent<string>) => {
    if (sock !== ws) return;
    lastSeen = Date.now();
    const m = JSON.parse(e.data) as ToTv;
    if (m.t === 'ping') send({ t: 'pong' });
    if (m.t === 'view') {
      view = m.view;
      if (view.lang !== lang) { useLang(view.lang); stageKey = rankKey = ''; showUrl(); }
      draw(view);
      clock.set(view.clock, m.now);
    }
    if (m.t === 'sound') follow(m.sound);
    if (m.t === 'cheers') cheer(m.name);
    if (m.t === 'qr') {
      // The markup comes from our own server, which draws it from the laptop's address.
      $('qr').innerHTML = m.svg;
      url = m.url.replace(/^http:\/\/|\/$/g, '');
      showUrl();
    }
  };
  ws.onclose = () => { if (sock === ws) { $('lost').hidden = false; setTimeout(() => { if (sock === ws) connect(); }, 1200); } };
}
// On another device the Wi-Fi may drop without the socket ever closing.
setInterval(() => {
  if (Date.now() - lastSeen < 7000) return;
  const old = ws;
  $('lost').hidden = false;
  connect();
  old.close();
}, 1000);

const clock = new Countdown((left, share, paused) => {
  if (view?.phase === 'ready') {
    $('timer').hidden = $('clock').hidden = true;
    drawReady(left, paused);
    return;
  }
  if (view?.phase === 'preview') {
    $('timer').hidden = $('clock').hidden = true;
    showDial(left, share, paused);
    return;
  }
  const stopped = left === null && view?.phase === 'locked';
  const low = left !== null && left <= 5 && !paused;
  $('timer').hidden = left === null && !stopped;
  $('timer').textContent = stopped ? t.tv.locked : String(left ?? '');
  $('timer').classList.toggle('low', low);
  $('timer').classList.toggle('held', paused);
  $('clock').classList.toggle('held', paused);
  $('timer').classList.toggle('stop', stopped);
  $('clock').hidden = left === null;
  $('clock').classList.toggle('low', low);
  ($('clock').firstElementChild as HTMLElement).style.transform = `scaleX(${share})`;
});

/** The number on the screen before a question; every new one pops in. */
function drawReady(left: number | null, paused: boolean): void {
  const el = document.getElementById('ready');
  if (!el) return;
  const text = String(Math.max(1, left ?? 1));
  if (el.textContent !== text) { el.textContent = text; pop(el); }
  $('readyText').textContent = paused ? t.tv.paused : t.tv.ready;
}

// ---------- sound ----------
const audio = $<HTMLAudioElement>('audio');
const context = new AudioContext();
let blocked: boolean | null = null;
let loaded = '';

/** Browsers stay silent until somebody clicks into the page, so the panel has to know. */
function checkSound(): void {
  const now = context.state !== 'running';
  if (now !== blocked) { blocked = now; send({ t: 'sound', blocked }); }
  showWake();
}
context.onstatechange = checkSound;

function follow(next: Sound): void {
  const restart = next.seq !== sound.seq;
  sound = next;
  audio.volume = sound.volume / 100;
  const key = view?.question?.audio ? view.question.key : '';
  if (!key) { audio.pause(); loaded = ''; return; }
  if (key !== loaded) {
    loaded = key;
    audio.src = `/now/audio?${encodeURIComponent(key)}`;
  }
  if (restart) audio.currentTime = sound.start;
  if (sound.playing) audio.play().catch(() => { /* the wake button asks for the click */ });
  else audio.pause();
}
audio.onended = () => send({ t: 'sound', ended: true });

function showWake(): void {
  const quiet = blocked && (view?.phase === 'lobby' || !!view?.question?.audio);
  $('wake').hidden = !quiet && !(view?.phase === 'lobby' && !document.fullscreenElement);
  $('wake').textContent = blocked ? t.tv.wake : t.tv.fullscreen;
}
async function wake(): Promise<void> {
  await context.resume().catch(() => {});
  if (sound.playing) audio.play().catch(() => {});
  checkSound();
}
$('wake').onclick = () => {
  void wake();
  if (!document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => {});
};
document.addEventListener('pointerdown', () => void wake());
document.addEventListener('fullscreenchange', showWake);
document.addEventListener('dblclick', () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); });

// ---------- stages ----------
/** With `before`, players who have moved are marked with the number of places. */
const rankList = (rows: RankRow[], limit: number, before?: RankRow[]): HTMLElement => h('ol', {}, rows.slice(0, limit).map((r) => {
  const up = (before?.find((b) => b.id === r.id)?.rank ?? r.rank) - r.rank;
  return h('li', { class: `${r.rank === 1 && r.points ? 'top' : ''}${up > 0 ? ' up' : ''}`, 'data-name': r.name, style: `--i:${Math.min(rows.length, limit) - rows.indexOf(r) - 1}` }, h('span', {}, `${r.rank}.`), h('span', {}, r.name), 
    h('span', {}, up !== 0 && h('em', { class: up > 0 ? 'rose' : 'fell' }, `${up > 0 ? '▲' : '▼'} ${Math.abs(up)}`), r.points.toLocaleString(t.locale)));
}));

let replaying = 0;
/** Shows the ranking as it was, and after a while lets the players move to their new places. */
function replay(host: HTMLElement, rows: RankRow[], before: RankRow[], limit: number, delay: number): void {
  host.querySelector('ol')?.replaceWith(rankList(before, limit));
  replaying = window.setTimeout(() => {
    host.classList.remove('fresh');
    const old = new Set(before.slice(0, limit).map((r) => r.name));
    glide(() => [...host.querySelectorAll<HTMLElement>('li')], () => host.querySelector('ol')?.replaceWith(rankList(rows, limit, before)), (el) => el.dataset.name, 1100);
    host.querySelectorAll<HTMLElement>('li').forEach((el) => el.classList.toggle('in', !old.has(el.dataset.name ?? '')));
  }, delay);
}

function summary(v: TvView): string {
  if (!v.counts.questions) return '';
  return [
    t.tv.summary(v.counts.rounds, v.counts.questions),
    t.tv.scoring[v.settings.scoring],
    t.tv.reveal[v.settings.reveal],
  ].join(' ');
}

/** Kept between redraws, so the picture does not blink when the answer is revealed. */
let shownPicture: HTMLImageElement | null = null;
function picture(key: string): HTMLImageElement {
  const src = `/now/image?${encodeURIComponent(key)}`;
  if (shownPicture?.getAttribute('src') !== src) shownPicture = h('img', { src, alt: t.tv.picture, onload: fit });
  return shownPicture as HTMLImageElement;
}

function questionStage(v: TvView): Node {
  const q = v.question;
  if (!q) return h('div');
  const shown = q.correct !== undefined;
  const winner = v.phase === 'tiebreak' && v.tie?.done ? (v.tie.winner ? t.tieWinner(v.tie.winner) : t.nobodyRight) : '';
  return h('div', { class: `play${q.image ? ' pic' : ''}${shown ? ' shown' : ''}${v.phase === 'locked' ? ' shut' : ''}` },
    h('h1', { class: `q${q.text.length > 110 ? ' long' : ''}` }, q.text, q.worth ? [' ', h('span', { class: 'worth' }, t.points(q.worth))] : ''),
    q.image && picture(q.key),
    v.phase === 'preview' ? h('div', { class: `opts n${q.slots}` }, Array.from({ length: q.slots }, (_, i) => h('div', { class: `opt empty c${i}`, style: `--i:${i}` })), dial(!!v.clock)) : h('div', { class: `opts n${q.options.length}` }, q.options.map((o, i) => h('div', { class: `opt c${i}${q.correct === i ? ' right' : ''}`, style: `--i:${i}` },
      h('b', {}, LETTERS[i]), h('span', {}, o), shown && h('small', {}, q.votes?.[i]?.join(', ') || t.tv.nobody)))),
    shown && (q.explain || q.missing?.length || winner) && h('div', { class: 'foot' },
      winner && h('p', {}, winner), q.explain && h('p', {}, q.explain),
      q.missing?.length ? h('small', {}, t.tv.unanswered(q.missing.join(', '))) : null));
}

/** The whole ranking. More players than fit comfortably under each other go into two columns. */
function board(kind: string, sub: string, title: string, rows: RankRow[], before?: RankRow[]): HTMLElement {
  const columns = rows.length > 8 ? 2 : 1;
  return h('div', { class: `board ${kind}`, style: `--columns:${columns};--rows:${Math.max(1, Math.ceil(rows.length / columns))}` },
    sub && h('p', {}, sub), h('h1', {}, title), rankList(rows, 200, before));
}

/** After a round or an answer: the standings, or only the name of the round when they are in the side panel. */
function scoreStage(v: TvView): Node {
  if (v.results) return board('score', '', t.tv.soFar, v.ranking ?? []);
  const { round = '', no = 1, of = 1, roundNo = 1, roundOf = 1 } = v.place ?? {};
  if (v.wide && v.ranking && no < of) return board('score', `${round}${t.tv.questionOf(no, of)}`, t.tv.standings, v.ranking, v.previous);
  const sub = roundOf > 1 ? t.tv.roundEndOf(roundNo, roundOf) : t.tv.roundEnd;
  return v.wide && v.ranking ? board('score', sub, round, v.ranking, v.previous) : h('div', { class: 'title score' }, h('p', {}, sub), h('h1', {}, round));
}

/** The winner, beside the final table and above the QR code. */
function verdict(v: TvView): (Node | string | undefined | false)[] {
  if (v.phase !== 'final') return [];
  const rows = v.ranking ?? [];
  const best = rows.filter((r) => r.rank === 1 && r.points > 0);
  const who = !best.length ? t.tv.noPoints : best.length > 4 ? t.players(best.length) : t.list(best.map((r) => r.name));
  // A long word gets smaller letters instead of being broken in the middle.
  const longest = Math.max(...who.split(' ').map((s) => s.length));
  return [
    h('p', {}, best.length > 1 ? t.tv.sharedWin : t.tv.winner),
    h('h2', { style: `--size:${Math.min(4.6, 38 / longest).toFixed(2)}` }, who),
    best[0] && h('p', {}, v.maxPoints ? t.pointsOf(best[0].points, v.maxPoints) : t.points(best[0].points)),
  ];
}

const readyText = (c: Check): string => (c.ready === c.of ? t.tv.allReady : t.tv.readyCount(c.ready, c.of));

function stage(v: TvView): Node {
  switch (v.phase) {
    case 'lobby': return h('div', { class: 'crowd' }, h('h1', {}, v.title),
      h('div', { class: 'names' }, h('div', { class: 'roll' }, h('div', { class: 'chips' }, v.players.map((p) => h('span', { class: `${p.online ? '' : 'away'}${p.ready ? ' ready' : ''}` }, p.ready !== undefined && h('i'), p.name))))),
      h('p', {}, !v.players.length ? t.tv.waiting : v.check ? readyText(v.check) : t.tv.inGame(v.players.length)),
      h('p', {}, summary(v)));
    case 'round': {
      const { round = '', of = 0, roundNo = 1, roundOf = 1 } = v.place ?? {};
      return h('div', { class: 'title' }, h('p', {}, roundOf > 1 ? t.tv.roundOf(roundNo, roundOf) : t.tv.starting),
        h('div', { class: 'badge', 'aria-hidden': 'true' }, roundNo),
        h('h1', {}, round), h('p', {}, t.questions(of)), v.check && h('p', { class: 'ask' }, t.tv.checkHelp),
        roundOf > 1 && h('div', { class: 'steps', 'aria-hidden': 'true' }, Array.from({ length: roundOf }, (_, i) => h('i', { class: i + 1 < roundNo ? 'done' : i + 1 === roundNo ? 'now' : '' }))));
    }
    case 'check': return h('div', { class: 'title check' }, h('h1', {}, t.tv.check), h('p', { class: 'ask' }, t.tv.checkHelp));
    case 'ready': return h('div', { class: 'title' }, h('p', {}, v.tie ? t.list(v.tie.names) : v.place?.round),
      h('h1', {}, v.tie ? t.tv.tiebreak : t.tv.questionNo(v.place?.no ?? 1, v.place?.of ?? 1)),
      h('div', { class: 'badge', id: 'ready', role: 'timer' }), h('p', { id: 'readyText' }, t.tv.ready));
    case 'reviewIntro': return v.place ? h('div', { class: 'title' }, h('p', {}, v.place.roundOf > 1 ? t.tv.roundEndOf(v.place.roundNo, v.place.roundOf) : t.tv.roundEnd), h('h1', {}, v.place.round), h('p', {}, t.tv.review)) : h('div', { class: 'title' }, h('h1', {}, t.tv.allDone), h('p', {}, t.tv.review));
    case 'score': return scoreStage(v);
    case 'final': return board('final', '', t.tv.results, v.ranking ?? []);
    default: return questionStage(v);
  }
}

/** Makes everything on the stage smaller until it fits, but not below `least` percent. */
function shrink(from: number, least: number): boolean {
  const el = $('stage');
  for (let scale = from; scale >= least; scale -= 5) {
    el.style.setProperty('--fit', (scale / 100).toFixed(2));
    if (el.scrollHeight <= el.clientHeight) return true;
  }
  return false;
}

/** Many players or a long question must not push anything off the screen. */
function fit(): void {
  const crowd = document.querySelector<HTMLElement>('.crowd');
  if (!crowd) { shrink(100, 50); return; }
  crowd.classList.remove('many');
  crowd.querySelector('.copy')?.remove();
  // The names have to be readable from the last table, so from here on they roll instead of getting smaller.
  if (!shrink(100, LEAST)) {
    crowd.classList.add('many');
    shrink(LEAST, 50);
  }
  measureRoll(crowd);
}

// ---------- names rolling in the lobby ----------
/** The smallest size of the lobby in percent. */
const LEAST = 85;
const SECONDS_PER_ROW = 1.8;
/** How long the names stand still after a new one has come, and between the pages when animations are off. */
const HOLD_MS = 3000;
/** `at` is how far the names have moved up, `to` where they hurry to show a new one. It outlives the redraws, so they do not jump. */
const roll = { on: false, at: 0, to: null as number | null, held: 0, loop: 0, end: 0, row: 1, view: 0, edge: 0, last: 0 };

function measureRoll(crowd: HTMLElement): void {
  const names = crowd.querySelector<HTMLElement>('.names');
  const chips = crowd.querySelector<HTMLElement>('.chips');
  const first = chips?.firstElementChild as HTMLElement | null;
  const wasOn = roll.on;
  roll.on = !!names && !!chips && !!first && crowd.classList.contains('many') && chips.offsetHeight > names.clientHeight;
  if (!roll.on || !names || !chips || !first) { roll.at = 0; roll.to = null; return; }
  const gap = parseFloat(getComputedStyle(chips).rowGap) || 0;
  // The second copy follows the first one, so the names go round without an end.
  const copy = chips.cloneNode(true) as HTMLElement;
  copy.classList.add('copy');
  copy.setAttribute('aria-hidden', 'true');
  chips.after(copy);
  roll.edge = parseFloat(getComputedStyle(names).getPropertyValue('--edge')) * first.offsetHeight;
  roll.row = first.offsetHeight + gap;
  roll.view = names.clientHeight;
  roll.loop = chips.offsetHeight + gap;
  roll.end = Math.max(0, chips.offsetHeight + 2 * roll.edge - roll.view);
  if (roll.at >= roll.loop + roll.edge) roll.at = 0;
  if (roll.to !== null) roll.to = roll.end;
  placeRoll();
  if (wasOn) return;
  roll.held = performance.now() + HOLD_MS;
  roll.last = performance.now();
  requestAnimationFrame(turnRoll);
}

function placeRoll(): void {
  const el = document.querySelector<HTMLElement>('.roll');
  if (el) el.style.transform = `translateY(${(roll.edge - roll.at).toFixed(2)}px)`;
}

function turnRoll(now: number): void {
  if (!roll.on) return;
  const seconds = Math.min(0.1, (now - roll.last) / 1000);
  roll.last = now;
  if (roll.to !== null) {
    roll.at = calm() ? roll.to : roll.at + (roll.to - roll.at) * Math.min(1, seconds * 6);
    if (Math.abs(roll.to - roll.at) < 1) { roll.at = roll.to; roll.to = null; roll.held = now + HOLD_MS; }
  } else if (now >= roll.held) {
    if (calm()) {
      roll.at += roll.row * Math.max(1, Math.floor((roll.view - 2 * roll.edge) / roll.row));
      roll.held = now + HOLD_MS;
    } else roll.at += (roll.row / SECONDS_PER_ROW) * seconds;
    if (roll.at >= roll.loop + roll.edge) roll.at -= roll.loop;
  }
  placeRoll();
  requestAnimationFrame(turnRoll);
}

addEventListener('resize', fit);
void document.fonts.ready.then(fit);

let lastShown = false;
let lastWaiting = false;
let rankKey = '';
let rankStep = '';
let known = new Set<string>();

/** Only the names that have just arrived pop up in the lobby. */
function greet(v: TvView): void {
  if (v.phase !== 'lobby') { roll.on = false; return; }
  document.querySelectorAll('.chips span').forEach((el) => el.classList.toggle('in', !known.has(el.textContent ?? '')));
  // New names are at the end, which may be out of sight. Everybody wants to see the own name arrive.
  if (known.size && v.players.some((p) => !known.has(p.name))) roll.to = roll.end;
  known = new Set(v.players.map((p) => p.name));
}

/** A player who clinks the glasses on the phone sees the own name jump here. */
function cheer(name: string): void {
  const els = [...document.querySelectorAll<HTMLElement>('.chips span')].filter((e) => e.textContent === name);
  if (!els[0]) return;
  els.forEach((el) => el.classList.remove('in', 'cheer'));
  void els[0].offsetWidth; // starts the animation again
  els.forEach((el) => el.classList.add('cheer'));
  clearTimeout(cheering.get(name));
  cheering.set(name, window.setTimeout(() => els.forEach((el) => el.classList.remove('cheer')), 900));
}
const cheering = new Map<string, number>();

/** Confetti for the winner. */
function party(delay: number): void {
  if (calm()) return;
  const canvas = $<HTMLCanvasElement>('party');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  setTimeout(() => {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    canvas.hidden = false;
    const colors = [getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ffc83d', '#ffffff', '#e23b50', '#3f8be0', '#5fcf95'];
    const size = Math.max(7, innerWidth / 130);
    const bits = Array.from({ length: 170 }, (_, i) => ({
      x: Math.random() * innerWidth, y: -Math.random() * innerHeight * 0.9 - 20, vx: (Math.random() - 0.5) * 60, vy: innerHeight * (0.22 + Math.random() * 0.2),
      turn: Math.random() * 6, spin: (Math.random() - 0.5) * 9, color: colors[i % colors.length] ?? '#fff',
    }));
    let last = performance.now();
    const end = last + 9000;
    const frame = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const b of bits) {
        b.x += (b.vx + Math.sin(now / 500 + b.turn) * 30) * dt;
        b.y += b.vy * dt;
        b.turn += b.spin * dt;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.turn);
        ctx.scale(1, Math.cos(b.turn * 2));
        ctx.fillStyle = b.color;
        ctx.fillRect(-size / 2, -size / 4, size, size / 2);
        ctx.restore();
      }
      if (now < end && view?.phase === 'final') requestAnimationFrame(frame);
      else canvas.hidden = true;
    };
    requestAnimationFrame(frame);
  }, delay);
}

/** The QR code slides in from the right edge during the game, and out again. */
let sliding: Animation | null = null;
let joinOn: boolean | null = null;
function slideJoin(on: boolean, inLobby: boolean): void {
  const el = $('join');
  const wasLobby = document.body.classList.contains('lobby');
  if (on === joinOn && inLobby === wasLobby) return;
  const jump = joinOn === null || inLobby || wasLobby || calm();
  joinOn = on;
  sliding?.cancel();
  sliding = null;
  el.hidden = !on && jump;
  if (jump) return;
  const away = { transform: 'translateX(130%)' };
  const here = { transform: 'none' };
  sliding = el.animate(on ? [away, here] : [here, away], { duration: 550, easing: on ? 'cubic-bezier(.2, .8, .3, 1)' : 'cubic-bezier(.6, 0, .8, .3)', fill: 'forwards' });
  sliding.onfinish = () => { el.hidden = !joinOn; sliding?.cancel(); sliding = null; };
}

function draw(v: TvView): void {
  const { answered, answering, waiting, check, clock: _clock, ranking, previous, qr: _qr, motion: _motion, theme, mode, ...rest } = v;
  const key = JSON.stringify([rest, !!v.clock, !!check, ['final', 'score'].includes(v.phase) ? [ranking, previous] : 0]);
  document.body.classList.toggle('still', !v.motion);
  paint(theme, mode);
  // Only the standings over the whole screen take the place of the side panel.
  document.body.classList.toggle('wide', !!v.wide);
  slideJoin(v.qr || v.phase === 'lobby', v.phase === 'lobby');
  document.body.classList.toggle('lobby', v.phase === 'lobby');
  $('joinTitle').textContent = v.phase === 'lobby' ? t.tv.scan : t.tv.join;
  let mood = '';
  const changed = key !== stageKey;
  if (changed) {
    const shown = v.question?.correct !== undefined;
    const step = `${v.phase === 'review' ? 'review' : v.question ? 'ask' : v.phase}|${v.place?.roundNo}|${v.question?.key}`;
    const node = stage(v) as HTMLElement;
    if (v.phase === 'score' || v.phase === 'final') clearTimeout(replaying);
    if (v.wide && ranking && previous && !calm() && step !== $('stage').dataset.step) replay(node, ranking, previous, 200, ranking.length * 160 + 900);
    if (step !== $('stage').dataset.step) mood = 'fresh';
    else if (shown && !lastShown) mood = 'revealed';
    else if (lastWaiting && v.phase !== 'preview') mood = 'opened';
    lastWaiting = v.phase === 'preview';
    if (v.phase === 'final' && step !== $('stage').dataset.step && v.ranking?.some((r) => r.points > 0)) party(v.ranking.length * 160 + 300);
    lastShown = shown;
    $('stage').dataset.step = step;
    const clockBefore = document.getElementById('dial');
    $('stage').replaceChildren(node);
    if (mood === 'opened') fadeDial(clockBefore, node.querySelector('.opts'));
    const beside = verdict(v).filter((n): n is Node | string => !!n);
    $('verdict').hidden = !beside.length;
    $('verdict').className = v.phase;
    $('verdict').style.setProperty('--end', `${(Math.min(v.ranking?.length ?? 0, 200) * 0.16 + 0.2).toFixed(2)}s`);
    $('verdict').replaceChildren(...beside);
    greet(v);
    stageKey = key;
  }
  $('place').replaceChildren(...(v.question && v.tie ? [h('b', {}, t.tv.tiebreak), t.tv.forFirst(t.list(v.tie?.names ?? []))]
    : v.place && !['round', 'ready', 'score', 'reviewIntro', 'check'].includes(v.phase) ? [h('b', {}, v.place.round), t.tv.questionOf(v.place.no, v.place.of)] : v.phase === 'lobby' ? [] : [v.title]));

  const shown = v.question?.correct !== undefined;
  const aside = v.phase !== 'final' && !v.wide;
  const asking = !shown && ['question', 'locked', 'tiebreak'].includes(v.phase);
  // At the top of the panel all the time, so nothing in it moves between the question and its answer.
  const count = !!answering && !['lobby', 'final'].includes(v.phase);
  const answers = asking || shown || v.phase === 'review';
  $('count').hidden = !count;
  $('countText').textContent = check ? readyText(check) : !answers ? t.tv.inGame(answering) : answered === answering ? t.tv.everybody : t.tv.answered(answered, answering);
  $('beer').style.transform = `translateY(${106 * (1 - (check ? check.ready / Math.max(1, check.of) : !answers ? 0 : answering ? answered / answering : 0))}px)`;
  $('waiting').hidden = !waiting;
  $('waiting').textContent = waiting ? t.tv.waitingFor(t.list(waiting)) : '';

  // What is above the standings takes rows away from them. The room is kept for it even when it is not there, so their number does not change.
  const above = v.qr ? 8 + (v.clock || v.phase === 'locked' ? 4 : 0) + (waiting ? 2 : 0) : 2 + (limitOf(v.settings) ? 4 : 0);
  const limit = 12 - above;
  $('rank').hidden = !ranking || !aside || limit < 2;
  if (ranking && aside) {
    const now = JSON.stringify([ranking, previous, limit]);
    const at = `${v.phase}|${v.question?.key}|${shown}`;
    // Views come all the time, so the table is touched only when it changes and the animation can finish.
    if (now !== rankKey || at !== rankStep) {
      clearTimeout(replaying);
      const fresh = at !== rankStep;
      $('rank').replaceChildren(h('h2', {}, t.tv.standings), rankList(ranking, limit, previous));
      // Overtaking is worth seeing: rows slide to their new places.
      if (fresh && previous && !calm()) replay($('rank'), ranking, previous, limit, 1200);
      rankKey = now;
      rankStep = at;
    }
  } else if (rankStep) {
    if (aside) clearTimeout(replaying);
    rankKey = rankStep = '';
  }
  // Animations start only after measuring, because moved elements would count as an overflow.
  if (changed || v.phase !== 'lobby') fit();
  if (mood) $('stage').firstElementChild?.classList.add(mood);
  showWake();
}

// A slide clicker talks to the window in front, which is often this one.
document.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === 'f') { $('wake').click(); return; }
  const dir = ['ArrowRight', 'PageDown', ' '].includes(e.key) ? 'next' : ['ArrowLeft', 'PageUp'].includes(e.key) ? 'back' : null;
  if (!dir) return;
  e.preventDefault();
  send({ t: dir });
});

connect();
