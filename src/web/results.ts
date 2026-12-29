import { t } from '../shared/i18n';
import { LETTERS } from '../shared/quiz';
import { dateOf, placesByRound, questionsOf, ranked, statsOf, summary, type PlayerStats, type Report, type ReportQuestion, type ResultInfo } from '../shared/report';
import { $, h } from './dom';
import { icon } from './icons';
import { resultsPdf, type Raster } from '../shared/pdf';
import { block, busy, drawTabs, dropdown, reason, sure, toast } from './ui';

const VIEWS = ['players', 'questions', 'grid'] as const;
const SORTS = ['order', 'hardest', 'easiest', 'slowest', 'fastest'] as const;
const SHOWS = ['answer', 'time', 'points'] as const;
type Column = 'rank' | 'name' | 'points' | 'right' | 'wrong' | 'none' | 'success' | 'average' | 'best';

let list: ResultInfo[] = [];
let report: Report | null = null;
/** The report as it came, to tell whether anything has changed. */
let received = '';
const state = {
  round: '', view: 'players' as (typeof VIEWS)[number], find: '',
  sort: 'order' as (typeof SORTS)[number], show: 'answer' as (typeof SHOWS)[number],
  by: 'rank' as Column, down: false,
};
/** Unfolded players and questions. */
const open = new Set<string>();

async function get<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as T;
}

// ---------- pieces ----------
const x = t.results;
const time = (ms: number | null): string => (ms === null ? '–' : x.seconds(ms));
const number = (n: number): string => n.toLocaleString(t.locale);
const matches = (text: string): boolean => {
  const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(t.locale);
  return plain(text).includes(plain(state.find.trim()));
};
const letter = (i: number): Node => h('span', { class: `pick c${i}` }, LETTERS[i]);
const meter = (share: number): Node => h('span', { class: 'meter' }, h('i', { style: `width:${100 * share}%` }));

function toggle(key: string): void {
  if (!open.delete(key)) open.add(key);
  draw();
}
const unfold = (key: string, label: string, controls: string): Node => h('button', {
  type: 'button', class: 'fold', id: `f-${key}`, 'aria-label': label, 'aria-expanded': String(open.has(key)), 'aria-controls': controls, onclick: () => toggle(key),
}, icon('chevron'));

/** Shows a player or a question unfolded, from anywhere on the page. */
function goTo(view: 'players' | 'questions', key: string): void {
  state.view = view;
  state.find = '';
  open.add(key);
  draw();
  $(`f-${key}`)?.scrollIntoView({ block: 'center' });
  $(`f-${key}`)?.focus({ preventScroll: true });
}

function tiles(r: Report, questions: ReportQuestion[]): Node {
  const s = summary(r, questions);
  const tile = (label: string, value: string, more: string | Node = ''): Node => h('div', { class: 'tile' }, h('span', {}, label), h('b', {}, value), more && h('small', {}, more));
  const link = (q: ReportQuestion): Node => h('button', { type: 'button', class: 'link', onclick: () => goTo('questions', `q-${q.id}`) }, `${q.no}. ${q.text}`);
  return h('div', { class: 'tiles' },
    tile(x.success, x.percent(s.success)), tile(x.average, time(s.average)),
    s.hardest && tile(x.hardest, x.rightOf(s.hardest.stats.right, r.players.length), link(s.hardest.q)),
    s.fastest && tile(x.fastest, time(s.fastest.ms), h('span', {}, `${s.fastest.name}, `, link(s.fastest.q))),
    s.streak && tile(x.streak, x.streakOf(s.streak.length), t.list(s.streak.names)));
}

// ---------- players ----------
function details(r: Report, p: PlayerStats, questions: ReportQuestion[], places: Map<string, number>[]): Node {
  return h('div', { class: 'inside', id: `d-p-${p.id}` },
    !state.round && r.rounds.length > 1 && h('button', { type: 'button', class: 'btn', id: `places-${p.id}`, onclick: () => showPlaces(r, p, places) }, x.afterRound),
    h('table', { 'aria-label': x.details(p.name) },
      h('thead', {}, h('tr', {}, h('th', { class: 'num' }, x.no), h('th', {}, x.question), h('th', {}, x.answer), h('th', {}, x.correctAnswer), h('th', { class: 'num' }, x.time), h('th', { class: 'num' }, x.points))),
      h('tbody', {}, questions.map((q) => {
        const a = q.answers[p.id];
        const right = a?.i === q.correct;
        return h('tr', {}, h('td', { class: 'num' }, `${q.no}.`), h('td', {}, q.text),
          h('td', { class: !a ? 'missed' : right ? 'ok' : 'no' }, a ? [letter(a.i), q.options[a.i], a.was && h('small', {}, x.changed(a.was.map((i) => LETTERS[i]).join(', ')))] : x.none),
          h('td', {}, right ? h('span', { class: 'ok', title: x.right }, icon('check'), h('span', { class: 'sr' }, x.right)) : [letter(q.correct), q.options[q.correct]]),
          h('td', { class: 'num' }, time(a?.ms ?? null)), h('td', { class: 'num' }, a ? number(a.points) : '–'));
      }))));
}

/** How a player went up and down, a round per row. */
function showPlaces(r: Report, p: PlayerStats, places: Map<string, number>[]): void {
  let total = 0;
  const d = h('dialog', { class: 'places', 'aria-labelledby': 'placesTitle' }, h('h2', { id: 'placesTitle' }, p.name), h('p', { class: 'muted' }, x.afterRound),
    h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, x.round), h('th', { class: 'num' }, x.points), h('th', { class: 'num' }, x.total), h('th', { class: 'num' }, x.place))),
      h('tbody', {}, r.rounds.map((round, i) => {
        const points = questionsOf(r, round.id).reduce((n, q) => n + (q.answers[p.id]?.points ?? 0), 0);
        total += points;
        return h('tr', {}, h('td', {}, round.title), h('td', { class: 'num' }, number(points)), h('td', { class: 'num' }, number(total)), h('td', { class: 'num' }, h('b', {}, `${places[i]?.get(p.id) ?? ''}.`)));
      })))),
    h('form', { method: 'dialog' }, h('button', { class: 'btn' }, t.ui.close)));
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
}

function playersView(r: Report, questions: ReportQuestion[]): Node[] {
  const places = placesByRound(r);
  const columns: [Column, string][] = [['rank', x.place], ['name', x.player], ['points', x.points], ['right', x.right], ['wrong', x.wrong], ['none', x.none], ['success', x.success], ['average', x.average], ['best', x.best]];
  const rows = ranked(r, questions).filter((p) => matches(p.name));
  if (state.by !== 'rank' || state.down) {
    rows.sort((a, b) => {
      const [p, q] = [a[state.by], b[state.by]];
      // Players without a time stay at the end either way.
      if (p === null || q === null) return Number(p === null) - Number(q === null);
      const order = typeof p === 'string' ? p.localeCompare(String(q), t.locale) : p - Number(q);
      return (state.down ? -order : order) || a.rank - b.rank;
    });
  }
  if (!rows.length) return [h('p', { class: 'nothing' }, r.players.length ? x.notFound : x.noPlayers)];
  const head = ([key, label]: [Column, string]): Node => h('th', { class: key === 'name' ? '' : 'num', 'aria-sort': state.by === key ? (state.down ? 'descending' : 'ascending') : undefined },
    h('button', { type: 'button', id: `by-${key}`, onclick: () => {
      // Places, names and times are best read from the lowest, everything else from the highest.
      const down = !['rank', 'name', 'average', 'best'].includes(key);
      state.down = state.by === key ? !state.down : down;
      state.by = key;
      draw();
    } }, label, state.by === key && icon(state.down ? 'down' : 'up')));
  return [h('div', { class: 'scroll' }, h('table', { class: 'main' },
    h('thead', {}, h('tr', {}, columns.map(head), h('th', {}, h('span', { class: 'sr' }, x.answer)))),
    h('tbody', {}, rows.flatMap((p) => {
      const key = `p-${p.id}`;
      return [h('tr', { class: 'person', onclick: (e: Event) => { if (!(e.target as Element).closest('button')) toggle(key); } },
        h('td', { class: 'num' }, `${p.rank}.`), h('td', {}, h('b', {}, p.name)), h('td', { class: 'num' }, h('b', {}, number(p.points))),
        h('td', { class: 'num' }, p.right), h('td', { class: 'num' }, p.wrong), h('td', { class: 'num' }, p.none),
        h('td', { class: 'num' }, x.percent(p.success)), h('td', { class: 'num' }, time(p.average)), h('td', { class: 'num' }, time(p.best)), h('td', {}, unfold(key, x.details(p.name), `d-${key}`))),
      ...(open.has(key) ? [h('tr', { class: 'more' }, h('td', { colSpan: columns.length + 1 }, details(r, p, questions, places)))] : [])];
    })))), ...(state.round ? [] : ties(r))];
}

function ties(r: Report): Node[] {
  const names = new Map(r.players.map((p) => [p.id, p.name]));
  return r.ties.map((tie) => h('section', { class: 'tie' }, h('h2', {}, x.tiebreak), h('p', {}, h('b', {}, tie.text)),
    h('table', {}, h('tbody', {}, tie.ids.map((id) => {
      const a = tie.answers[id];
      return h('tr', {}, h('td', {}, h('b', {}, names.get(id) ?? '')), h('td', { class: !a ? 'missed' : a.i === tie.correct ? 'ok' : 'no' }, a ? [letter(a.i), tie.options[a.i]] : x.none), h('td', { class: 'num' }, time(a?.ms ?? null)));
    }))), h('p', {}, tie.winner ? t.tieWinner(names.get(tie.winner) ?? '') : t.nobodyRight)));
}

// ---------- questions ----------
function questionsView(r: Report, questions: ReportQuestion[]): Node[] {
  const all = questions.filter((q) => matches(q.text)).map((q) => ({ q, s: statsOf(r, q) }));
  const by = { order: () => 0, hardest: (a: number, b: number) => a - b, easiest: (a: number, b: number) => b - a, slowest: (a: number, b: number) => b - a, fastest: (a: number, b: number) => a - b }[state.sort];
  const timed = state.sort === 'slowest' || state.sort === 'fastest';
  all.sort((a, b) => {
    if (timed && (a.s.average === null || b.s.average === null)) return Number(a.s.average === null) - Number(b.s.average === null);
    return by(timed ? a.s.average ?? 0 : a.s.success, timed ? b.s.average ?? 0 : b.s.success) || a.q.no - b.q.no;
  });
  if (!all.length) return [h('p', { class: 'nothing' }, x.notFound)];
  let round = '';
  return [h('div', { class: 'list' }, all.flatMap(({ q, s }) => {
    const key = `q-${q.id}`;
    // In the order of the game the questions stay under their rounds.
    const title = state.sort === 'order' && !state.round && q.roundId !== round && r.rounds.find((v) => v.id === q.roundId)?.title;
    round = q.roundId;
    return [title && h('h2', {}, title), h('div', { class: 'question' },
      h('div', { class: 'top', onclick: (e: Event) => { if (!(e.target as Element).closest('button')) toggle(key); } },
        h('span', { class: 'no' }, `${q.no}.`), h('b', {}, q.text),
        h('span', { class: 'share' }, meter(s.success), x.rightOf(s.right, r.players.length)),
        h('span', { class: 'num avg', title: x.average }, time(s.average)), unfold(key, q.text, `d-${key}`)),
      open.has(key) && questionDetails(r, q))];
  }))];
}

function questionDetails(r: Report, q: ReportQuestion): Node {
  const given = r.players.flatMap((p) => { const a = q.answers[p.id]; return a ? [{ ...a, name: p.name }] : []; }).sort((a, b) => a.ms - b.ms);
  const missing = r.players.filter((p) => !q.answers[p.id]).map((p) => p.name);
  return h('div', { class: 'inside', id: `d-q-${q.id}` },
    q.options.map((o, i) => {
      const votes = given.filter((a) => a.i === i);
      return h('div', { class: `option${i === q.correct ? ' right' : ''}` }, letter(i),
        h('div', {}, h('p', {}, i === q.correct ? h('b', {}, o) : o, i === q.correct && h('span', { class: 'ok' }, icon('check'), t.admin.correct)),
          h('div', { class: 'votes' }, votes.map((a) => h('span', {}, a.name, h('i', {}, time(a.ms)), a.was && h('small', {}, x.changed(a.was.map((v) => LETTERS[v]).join(', '))))))),
        h('strong', {}, votes.length), meter(votes.length / Math.max(1, r.players.length)));
    }),
    missing.length > 0 && h('p', { class: 'muted' }, `${x.none}: ${t.list(missing)}`),
    q.explain && h('p', {}, q.explain),
    q.image && h('img', { src: `/media/${encodeURIComponent(q.image)}`, alt: '', loading: 'lazy' }));
}

// ---------- everybody's answers ----------
function gridView(r: Report, questions: ReportQuestion[]): Node[] {
  const rows = ranked(r, questions).filter((p) => matches(p.name));
  if (!rows.length) return [h('p', { class: 'nothing' }, r.players.length ? x.notFound : x.noPlayers)];
  const rounds = r.rounds.map((round) => ({ ...round, count: questionsOf(r, round.id).length })).filter((v) => !state.round || v.id === state.round);
  const starts = new Set(rounds.map((round) => questions.find((q) => q.roundId === round.id)?.id));
  const edge = (q: ReportQuestion): string => (starts.has(q.id) ? ' first' : '');
  return [h('div', { class: 'scroll' }, h('table', { class: 'grid' },
    h('thead', {},
      h('tr', {}, h('th', { class: 'who' }), h('th'), rounds.map((round) => h('th', { class: 'first', colSpan: round.count, title: round.title }, h('span', {}, round.title)))),
      h('tr', {}, h('th', { class: 'who' }, x.player), h('th', { class: 'num' }, x.points),
        questions.map((q) => h('th', { class: `cell${edge(q)}` }, h('button', { type: 'button', 'data-tip': q.text, 'aria-label': `${q.no}. ${q.text}`, onclick: () => goTo('questions', `q-${q.id}`) }, q.no))))),
    h('tbody', {}, rows.map((p) => h('tr', {},
      h('th', { class: 'who', scope: 'row' }, h('button', { type: 'button', onclick: () => goTo('players', `p-${p.id}`) }, `${p.rank}. ${p.name}`)),
      h('td', { class: 'num' }, h('b', {}, number(p.points))),
      questions.map((q) => {
        const a = q.answers[p.id];
        if (!a) return h('td', { class: `cell is-none${edge(q)}`, 'data-tip': x.none }, '–');
        const right = a.i === q.correct;
        const value = state.show === 'time' ? time(a.ms) : state.show === 'points' ? number(a.points) : LETTERS[a.i];
        return h('td', { class: `cell ${right ? 'is-right' : 'is-wrong'}${edge(q)}`, 'data-tip': `${q.options[a.i]} (${right ? x.right : x.wrong}), ${time(a.ms)}, ${t.points(a.points)}` }, value);
      })))),
    h('tfoot', {}, h('tr', {}, h('th', { class: 'who', scope: 'row' }, state.show === 'time' ? x.average : x.success), h('td'),
      questions.map((q) => { const s = statsOf(r, q); return h('td', { class: `cell${edge(q)}` }, state.show === 'time' ? time(s.average) : x.percent(s.success)); })))))];
}

// ---------- the page ----------
function select<T extends string>(id: string, label: string, options: readonly T[], names: Record<T, string>, value: T, pick: (v: T) => void): Node {
  return h('label', { class: 'choice' }, label, h('select', { id, onchange: (e: Event) => { pick((e.target as HTMLSelectElement).value as T); draw(); } },
    options.map((o) => h('option', { value: o, selected: o === value }, names[o]))));
}

function drawBar(): void {
  $('bar').hidden = !list.length;
  $('game').replaceChildren(...list.map((r) => h('option', { value: r.id, selected: r.id === report?.id }, `${x.gameLabel(r.title, dateOf(r.startedAt), r.players)}${r.live ? ` (${x.running})` : r.winners.length ? ` (${t.list(r.winners)})` : ''}`)));
  const rounds = report?.rounds ?? [];
  if (!rounds.some((r) => r.id === state.round)) state.round = '';
  $('round').replaceChildren(h('option', { value: '' }, x.wholeGame), ...rounds.map((r) => h('option', { value: r.id, selected: r.id === state.round }, r.title)));
  block($<HTMLButtonElement>('export'), report?.questions.length ? '' : x.noQuestions);
  block($<HTMLButtonElement>('delete'), report && report.endedAt === null ? x.deleteRunning : '');
}

function body(r: Report): Node[] {
  const live = r.endedAt === null && h('p', { class: 'live' }, r.questions.length ? x.soFar(r.questions.length, r.total) : x.noQuestions);
  if (!r.questions.length) return live ? [live] : [];
  const questions = questionsOf(r, state.round);
  const names = { players: x.players, questions: x.questions, grid: x.grid };
  const find = state.view === 'questions' ? x.findQuestion : x.findPlayer;
  return [
    ...(live ? [live] : []), tiles(r, questions),
    h('div', { class: 'tools' },
      h('div', { class: 'views', role: 'group', 'aria-label': x.views }, VIEWS.map((v) => h('button', { type: 'button', id: `v-${v}`, 'aria-pressed': String(state.view === v), onclick: () => {
        // The search is for something else on each side.
        if ((state.view === 'questions') !== (v === 'questions')) state.find = '';
        state.view = v;
        draw();
      } }, names[v]))),
      state.view === 'questions' && select('sort', x.sortBy, SORTS, x.sorts, state.sort, (v) => { state.sort = v; }),
      state.view === 'grid' && select('show', x.show, SHOWS, x.shows, state.show, (v) => { state.show = v; }),
      h('input', { type: 'search', id: 'find', value: state.find, placeholder: find, 'aria-label': find, oninput: (e: Event) => { state.find = (e.target as HTMLInputElement).value; draw(); } })),
    ...(state.view === 'players' ? playersView(r, questions) : state.view === 'questions' ? questionsView(r, questions) : gridView(r, questions)),
  ];
}

function draw(): void {
  drawBar();
  const focus = document.activeElement?.id;
  const cursor = focus === 'find' ? $<HTMLInputElement>('find').selectionStart : null;
  const aside = document.querySelector('.scroll')?.scrollLeft ?? 0;
  $('body').replaceChildren(...(report ? body(report) : list.length ? [] : [h('div', { class: 'blank' }, icon('people'), h('h2', {}, x.empty), h('p', {}, x.emptyHelp))]));
  const scroll = document.querySelector('.scroll');
  if (scroll) scroll.scrollLeft = aside;
  if (focus && $('body').contains($(focus))) $(focus).focus({ preventScroll: true });
  if (cursor !== null) $<HTMLInputElement>('find').setSelectionRange(cursor, cursor);
}

/** Loads the list and the chosen game, the latest one when nothing else is chosen. */
async function load(id = location.hash.slice(1)): Promise<void> {
  const data = await get<{ results: ResultInfo[]; motion: boolean }>('/api/results');
  document.body.classList.toggle('still', !data.motion);
  list = data.results;
  const chosen = list.find((r) => r.id === id) ?? list[0];
  report = null;
  received = '';
  if (chosen) await refresh(chosen.id);
  else draw();
}

async function refresh(id: string): Promise<void> {
  const next = await get<Report>(`/api/results/${id}`);
  const text = JSON.stringify(next);
  if (text === received) return;
  received = text;
  report = next;
  draw();
}

const failed = (e: unknown): void => { toast(`${x.loadFailed} ${reason(e)}`, { kind: 'bad' }); };

// The running game goes on, and when it ends or another one starts, the list changes too.
let asking = false;
setInterval(() => {
  if (document.hidden || asking || (report && report.endedAt !== null)) return;
  asking = true;
  const was = report;
  void (was ? refresh(was.id).then(() => (report?.endedAt !== null ? load(was.id) : undefined)) : load())
    .then(() => { $('lost').hidden = true; })
    .catch((e: unknown) => {
      // A cancelled game leaves nothing behind.
      if (!(e instanceof TypeError)) return load().catch(() => undefined);
      $('lost').textContent = t.admin.lost;
      $('lost').hidden = false;
      return undefined;
    })
    .finally(() => { asking = false; });
}, 2000);

$('game').onchange = () => {
  const id = $<HTMLSelectElement>('game').value;
  history.replaceState(null, '', `#${id}`);
  open.clear();
  state.round = '';
  state.find = '';
  refresh(id).catch(failed);
};
$('round').onchange = () => { state.round = $<HTMLSelectElement>('round').value; draw(); };

$('delete').append(icon('trash'));
$('delete').onclick = async () => {
  const id = report?.id;
  if (!id || !await sure(x.deleteTitle, x.deleteText, t.editor.delete)) return;
  try {
    await get(`/api/results/${id}`, { method: 'DELETE' });
    history.replaceState(null, '', location.pathname);
    open.clear();
    await load('');
    toast(x.deleted);
  } catch (e) { failed(e); }
};

// ---------- export ----------
/** Letters the fonts of the PDF do not have are drawn by the browser, which knows them all. */
const pictures = new Map<string, ReturnType<Raster>>();
const raster: Raster = (text, bold, color) => {
  const key = `${bold}|${color}|${text}`;
  const known = pictures.get(key);
  if (known !== undefined) return known;
  const size = 64;
  const canvas = h('canvas');
  const pen = canvas.getContext('2d');
  if (!pen) return null;
  const font = `${bold ? 700 : 500} ${size}px Barlow, system-ui, sans-serif`;
  pen.font = font;
  canvas.width = Math.max(1, Math.ceil(pen.measureText(text).width));
  canvas.height = size * 1.4;
  // Resizing the canvas has cleared the pen.
  pen.font = font;
  pen.fillStyle = color;
  pen.fillText(text, 0, size * 1.1);
  const picture = { data: canvas.toDataURL('image/png'), width: canvas.width / size };
  pictures.set(key, picture);
  return picture;
};

async function save(make: () => Promise<{ file: Blob; name: string }>): Promise<void> {
  try {
    const { file, name } = await busy($('export'), make());
    const link = h('a', { href: URL.createObjectURL(file), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    toast(x.exported);
  } catch (e) {
    toast(`${x.exportFailed} ${reason(e)}`, { kind: 'bad' });
  }
}

const savePdf = (r: Report): Promise<void> => save(async () => ({
  file: new Blob([await resultsPdf(r, raster) as BlobPart], { type: 'application/pdf' }),
  name: `${r.title} ${new Date(r.startedAt).toLocaleDateString('sv')}.pdf`.replace(/[\\/:*?"<>|]/g, ''),
}));

/** The server makes these files and names them. */
const saveFrom = (url: string): Promise<void> => save(async () => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await res.text());
  const name = /filename\*=UTF-8''(.+)$/.exec(res.headers.get('content-disposition') ?? '')?.[1];
  return { file: await res.blob(), name: decodeURIComponent(name ?? 'results') };
});

$('export').append(icon('download'), x.export);
const item = (label: string, help: string, run: (r: Report) => Promise<void>): Node => h('button', { type: 'button', role: 'menuitem', onclick: () => { if (report) void run(report); } }, h('b', {}, label), h('small', {}, help));
$('formats').append(
  item(x.pdf, x.pdfHelp, savePdf), item(x.excel, x.excelHelp, (r) => saveFrom(`/api/results/${r.id}.xlsx`)),
  ...(['ranking', 'questions', 'answers'] as const).map((kind) => item(x.csv[kind], x.csvHelp[kind], (r) => saveFrom(`/api/results/${r.id}.csv?kind=${kind}`))));
dropdown($('export'), $('formats'));

drawTabs('results');
addEventListener('hashchange', () => { load().catch(failed); });
load().catch(failed);
