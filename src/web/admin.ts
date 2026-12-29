import type { AdminCommand, AdminPlayer, AdminView, Config, RoundInfo, Rules, ToAdmin } from '../shared/types';
import { cleanName, LETTERS, limitOf, MAX_NAME } from '../shared/quiz';
import { LANGUAGES, lang, t } from '../shared/i18n';
import { THEMES, type Mode } from '../shared/look';
import { $, Countdown, glide, h, paint } from './dom';
import { icon } from './icons';
import { changedCount, rulesForm } from './rules';
import { ask, block, blocked, busy, drawTabs, reason, send as upload, sure, toast } from './ui';

let ws: WebSocket;
let view: AdminView | null = null;
let stageKey = '';
let settingsKey = '';
let lastNext = 0;

// ---------- commands ----------
let sent = 0;
const waiting = new Map<number, (ok: boolean) => void>();

/** Sends a command and waits until the game confirms it; `button` shows that it is being done. */
async function send(m: AdminCommand, button?: HTMLElement | null, done = ''): Promise<boolean> {
  if (ws.readyState !== 1) { toast(t.admin.notRunning, { kind: 'bad' }); return false; }
  const n = ++sent;
  const reply = new Promise<boolean>((resolve) => {
    waiting.set(n, resolve);
    setTimeout(() => resolve(false), 5000);
    ws.send(JSON.stringify({ ...m, n }));
  });
  const ok = await busy(button, reply);
  waiting.delete(n);
  if (!ok) toast(t.admin.notNow, { kind: 'bad' });
  else if (done) toast(done);
  return ok;
}
const config = (patch: Partial<Omit<Config, 'rounds' | 'rules'>>, done = t.admin.settingsSaved): void => void send({ t: 'config', patch }, null, done);
const setRules = (patch: Partial<Rules>, done = view?.phase === 'lobby' ? t.admin.settingsSaved : t.admin.changeApplied): void => void send({ t: 'rules', patch }, null, done);

function connect(): void {
  ws = new WebSocket(`ws://${location.host}/ws-admin`);
  ws.onopen = () => { $('lost').hidden = true; };
  ws.onmessage = (e: MessageEvent<string>) => {
    const m = JSON.parse(e.data) as ToAdmin;
    if (m.t === 'done') { waiting.get(m.n)?.(m.ok); return; }
    view = m.view;
    // The whole page is in one language, so it starts over in the new one.
    if (view.config.lang !== lang) { location.reload(); return; }
    draw(view);
    clock.set(view.clock ?? view.auto, m.now);
  };
  ws.onclose = () => {
    for (const giveUp of waiting.values()) giveUp(false);
    $('lost').hidden = false;
    setTimeout(connect, 1200);
  };
}

const clock = new Countdown((left, share, paused) => {
  const ready = view?.phase === 'ready' || view?.phase === 'preview';
  const low = left !== null && left <= 5 && !paused && !view?.auto && !ready;
  $('clock').hidden = left === null;
  $('timer').textContent = t.admin.secondsLeft(left ?? 0, paused, view?.phase === 'preview' ? 'options' : ready ? 'question' : view?.auto ? 'answer' : '');
  $('timer').classList.toggle('words', ready || !!view?.auto);
  $('timer').classList.toggle('low', low);
  $('clock').classList.toggle('low', low);
  (document.querySelector('.bar i') as HTMLElement).style.transform = `scaleX(${share})`;
});

// ---------- before the game ----------
const inSettings = (): boolean => location.hash === '#settings';

/** Rounds whose questions are unfolded. */
const unfolded = new Set<string>();

/** Rounds to pick from. Each unfolds into its questions with their correct answers. */
function roundList(rounds: RoundInfo[], prefix: string, chosen: (r: RoundInfo) => boolean, pick: (r: RoundInfo, on: boolean) => void): Node[] {
  return rounds.map((r) => {
    const title = r.title || t.untitledRound;
    const inside = h('ol', { class: 'inside', id: `${prefix}q-${r.id}`, hidden: !unfolded.has(r.id) }, r.questions?.map((q) => h('li', { class: q.broken ? 'broken' : '' },
      h('span', {}, q.text || t.editor.noText), h('b', {}, q.broken ? t.editor.unfinished : q.answer))));
    const fold = h('button', {
      type: 'button', class: 'fold', id: `${prefix}f-${r.id}`, hidden: !r.questions?.length, 'aria-label': t.admin.showQuestions(title), 'aria-controls': inside.id, 'aria-expanded': String(unfolded.has(r.id)),
      onclick: () => {
        if (!unfolded.delete(r.id)) unfolded.add(r.id);
        inside.hidden = !unfolded.has(r.id);
        fold.setAttribute('aria-expanded', String(!inside.hidden));
      },
    }, icon('chevron'));
    return h('div', { class: 'round' }, h('div', { class: 'top' },
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', id: `${prefix}-${r.id}`, disabled: !r.count, checked: chosen(r), onchange: (e: Event) => pick(r, (e.target as HTMLInputElement).checked) }),
        h('span', {}, title),
        h('small', {}, [t.questions(r.count), t.admin.kinds[r.kind], r.broken ? t.admin.broken(r.broken) : ''].filter(Boolean).join(', '))), fold), inside);
  });
}

/** Rounds ticked by hand for going on after the main part. Extra ones are ticked to begin with. */
const ticked = new Map<string, boolean>();
const isTicked = (r: RoundInfo): boolean => ticked.get(r.id) ?? r.kind === 'extra';

/** After the main part: more rounds to go on with, all of them or only some. */
function extension(v: AdminView): Node[] {
  const free = v.canExtend ? v.rounds.filter((r) => r.count && !r.played && r.kind !== 'tiebreak') : [];
  if (!free.length) return [];
  const picked = free.filter(isTicked);
  const redraw = (): void => { stageKey = ''; if (view) draw(view); };
  const all = (on: boolean, id: string, label: string): Node => h('button', {
    type: 'button', class: 'btn', id, ...blocked(!free.every((r) => isTicked(r) === on) ? '' : on ? t.admin.why.allPicked : t.admin.why.nonePicked),
    onclick: () => { for (const r of free) ticked.set(r.id, on); redraw(); },
  }, label);
  const go = h('button', {
    type: 'button', class: 'btn gold', id: 'extend', ...blocked(picked.length ? '' : t.admin.needRound),
    onclick: async () => { if (await send({ t: 'addRounds', ids: picked.map((r) => r.id) }, go, t.admin.roundsAdded(picked.length))) ticked.clear(); },
  }, t.admin.extendYes(picked.length));
  return [h('div', { class: 'set rounds extend', role: 'group', 'aria-labelledby': 'extendTitle' },
    h('div', { class: 'bulk' }, h('span', { class: 'label', id: 'extendTitle' }, t.admin.extend), all(true, 'extendAll', t.admin.pickRounds), all(false, 'extendNone', t.admin.dropRounds)),
    roundList(free, 'x', isTicked, (r, on) => { ticked.set(r.id, on); redraw(); }),
    h('div', { class: 'row' }, go))];
}

function lobby(v: AdminView): Node {
  const c = v.config;
  const count = v.rounds.filter((r) => r.chosen).reduce((n, r) => n + r.count, 0);
  const playable = v.rounds.filter((r) => r.count);
  const load = h('button', { type: 'button', class: 'btn', id: 'import', onclick: () => $('importFile').click() }, t.admin.importQuiz);
  const all = (on: boolean, id: string, label: string): Node => h('button', {
    type: 'button', class: 'btn', id,
    ...blocked(!playable.length ? t.admin.why.nothingToPlay : !playable.every((r) => r.chosen === on) ? '' : on ? t.admin.why.allPicked : t.admin.why.nonePicked),
    onclick: () => void send({ t: 'rounds', on }),
  }, label);
  if (!v.quizzes.length) {
    return h('div', { class: 'warn' }, t.admin.noQuiz, h('a', { href: '/editor' }, t.admin.createOne), h('div', { class: 'row' }, load));
  }
  return h('form', { class: 'set', onsubmit: (e: Event) => e.preventDefault() },
    h('div', {}, h('label', { class: 'label', htmlFor: 'file' }, t.quiz),
      h('div', { class: 'file' }, h('select', { id: 'file', onchange: (e: Event) => config({ file: (e.target as HTMLSelectElement).value }, t.admin.quizChosen) },
        v.quizzes.map((q) => h('option', { value: q.file, selected: q.file === c.file }, `${q.title} (${t.questions(q.questions)}, ${q.file})`))), load)),
    h('div', { class: 'rounds', role: 'group', 'aria-labelledby': 'roundsTitle' },
      h('div', { class: 'bulk' }, h('span', { class: 'label', id: 'roundsTitle' }, t.admin.rounds(count)),
        all(true, 'roundsAll', t.admin.pickRounds), all(false, 'roundsNone', t.admin.dropRounds)),
      v.rounds.length ? roundList(v.rounds, 'r', (r) => r.chosen, (r, on) => void send({ t: 'round', id: r.id, on }))
        : h('p', {}, t.admin.noRounds)));
}

$('importFile').addEventListener('change', () => {
  const input = $<HTMLInputElement>('importFile');
  const chosen = input.files?.[0];
  input.value = '';
  if (chosen) void importQuiz(chosen);
});
/** Adds a quiz from a file and chooses it for the game. */
async function importQuiz(source: File): Promise<void> {
  const note = toast(t.editor.importing(source.name), { kind: 'info', stay: true });
  try {
    const { file } = JSON.parse(await upload('/api/import', source, note.progress)) as { file: string };
    await send({ t: 'config', patch: { file } }, null, t.editor.imported);
  } catch (e) {
    toast(`${t.editor.importFailed} ${reason(e)}`, { kind: 'bad' });
  } finally {
    note.close();
  }
}

/** Tells how the rules differ from those in the quiz file, and offers to keep them there or to go back. */
function origin(v: AdminView): Node {
  const n = changedCount(v.rules, v.defaults);
  const save = h('button', { type: 'button', class: 'btn gold', id: 'saveRules', ...blocked(n ? '' : t.admin.rulesDiffer(0)), onclick: () => void send({ t: 'saveRules' }, save, t.admin.rulesSaved) }, t.admin.saveRules);
  const reset = h('button', {
    type: 'button', class: 'btn', id: 'resetRules', ...blocked(n ? '' : t.admin.rulesDiffer(0)),
    onclick: async () => {
      const before = v.rules;
      if (await send({ t: 'resetRules' }, reset)) toast(t.admin.rulesReset, { action: { label: t.ui.undo, run: () => setRules(before, t.admin.rulesBack) } });
    },
  }, t.admin.resetRules);
  return h('div', { class: `origin${n ? ' differs' : ''}` },
    h('p', {}, t.admin.rulesDiffer(n)),
    h('div', { class: 'row' }, save, reset));
}

// ---------- settings ----------
function settings(v: AdminView): Node {
  const c = v.config;
  const check = (key: 'motion' | 'waiting', label: string, help: string): Node => h('label', { class: 'check' },
    h('input', { type: 'checkbox', id: `set-${key}`, checked: c[key], onchange: (e: Event) => config({ [key]: (e.target as HTMLInputElement).checked }) }),
    h('span', {}, label, h('small', {}, help)));
  const qrMode = (value: Config['qr'], label: string, help: string): Node => h('label', { class: 'check' },
    h('input', { type: 'radio', id: `qr-${value}`, name: 'qr', checked: c.qr === value, onchange: () => config({ qr: value }) }),
    h('span', {}, label, h('small', {}, help)));
  const mode = (key: 'show' | 'panel', label: string): Node => h('div', {}, h('label', { htmlFor: `set-${key}` }, label),
    h('select', { id: `set-${key}`, onchange: (e: Event) => config({ [key]: (e.target as HTMLSelectElement).value as Mode }) },
      (['light', 'dark'] as const).map((m) => h('option', { value: m, selected: m === c[key] }, t.admin.modes[m]))));
  const volume = h('output', {}, `${c.volume} %`);
  return h('form', { onsubmit: (e: Event) => e.preventDefault() },
    v.quizzes.length || v.phase !== 'lobby' ? h('section', { class: 'gameRules' }, h('h2', {}, t.admin.gameRules(v.title)),
      v.phase !== 'lobby' && h('p', { class: 'warn' }, t.admin.running),
      origin(v), rulesForm(v.rules, setRules, v.defaults, v.frozen)) : '',
    h('section', {}, h('h2', {}, t.admin.app), h('div', { class: 'rules' },
      h('fieldset', {}, h('legend', {}, t.admin.joining),
        h('label', { class: 'sub', htmlFor: 'net' }, t.admin.address),
        h('select', { id: 'net', disabled: !v.addresses.length, onchange: (e: Event) => config({ url: (e.target as HTMLSelectElement).value }) },
          v.addresses.length ? v.addresses.map((n) => h('option', { value: n.url, selected: n.url === v.url }, `${n.name}: ${n.url}`))
            : h('option', {}, t.admin.noNetwork)),
        h('p', { class: 'help' }, t.admin.addressHelp),
        h('fieldset', {}, h('legend', { class: 'sub' }, t.admin.qrDuring),
          qrMode('button', t.admin.qrButton, t.admin.qrButtonHelp),
          qrMode('toggle', t.admin.qrToggle, t.admin.qrToggleHelp),
          qrMode('always', t.admin.qrAlways, t.admin.qrAlwaysHelp))),
      h('fieldset', {}, h('legend', {}, t.admin.look),
        h('fieldset', {}, h('legend', { class: 'sub' }, t.admin.theme), h('div', { class: 'themes' }, THEMES.map((name) => h('label', {},
          h('input', { type: 'radio', id: `theme-${name}`, name: 'theme', checked: c.theme === name, onchange: () => config({ theme: name }) }),
          h('span', { class: 'swatch', 'data-theme': name, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), t.admin.themes[name])))),
        h('fieldset', {}, h('legend', { class: 'sub' }, t.admin.mode), h('div', { class: 'modes' }, mode('show', t.admin.modeShow), mode('panel', t.admin.modePanel))),
        check('motion', t.admin.motion, t.admin.motionHelp)),
      h('fieldset', {}, h('legend', {}, t.admin.onTv),
        check('waiting', t.admin.showWaiting, t.admin.showWaitingHelp),
        h('label', { class: 'sub', htmlFor: 'volume' }, t.admin.volume),
        h('div', { class: 'inline' }, h('input', {
          type: 'range', id: 'volume', min: 0, max: 100, step: 5, value: c.volume,
          oninput: (e: Event) => { volume.value = `${(e.target as HTMLInputElement).value} %`; },
          onchange: (e: Event) => config({ volume: Number((e.target as HTMLInputElement).value) }),
        }), volume)),
      h('fieldset', {}, h('legend', {}, t.admin.language),
        h('select', { id: 'lang', 'aria-label': t.admin.language, onchange: (e: Event) => config({ lang: (e.target as HTMLSelectElement).value }) },
          Object.entries(LANGUAGES).map(([code, l]) => h('option', { value: code, selected: code === c.lang }, l.name))),
        h('p', { class: 'help' }, t.admin.languageHelp)))));
}

function showPart(): void {
  const on = inSettings();
  $('settings').hidden = !on;
  $('cols').hidden = on;
  drawTabs(on ? 'settings' : 'admin');
  if (view) draw(view);
}

// ---------- running game ----------
function soundBar(v: AdminView): Node {
  const btn = (label: string, what: 'play' | 'pause' | 'restart'): Node => h('button', { type: 'button', class: 'btn', onclick: (e: Event) => void send({ t: 'sound', do: what }, e.currentTarget as HTMLElement) }, label);
  return h('div', { class: 'row' }, v.playing ? btn(t.admin.stopClip, 'pause') : btn(t.admin.playClip, 'play'), btn(t.admin.fromStart, 'restart'),
    h('span', { class: v.tv.count && !v.tv.blocked ? 'muted' : 'no' }, !v.tv.count ? t.admin.soundNoTv
      : v.tv.blocked ? t.admin.soundBlocked : v.playing ? t.admin.soundOn : ''));
}

/** The picture is kept between redraws, otherwise it would blink with every answer. */
let thumb: HTMLImageElement | null = null;
function picture(name: string): HTMLImageElement {
  const src = `/media/${encodeURIComponent(name)}`;
  if (thumb?.getAttribute('src') !== src) thumb = h('img', { class: 'thumb', src, alt: t.admin.picture });
  return thumb as HTMLImageElement;
}

function question(v: AdminView): Node[] {
  const q = v.question;
  if (!q) return [];
  const counts = q.options.map((_, i) => v.players.filter((p) => p.answer === i).length);
  const all = Math.max(1, v.players.length);
  return [
    h('div', { class: 'about' }, h('p', { class: 'muted' }, v.tie ? t.admin.tieFor(t.list(v.tie?.names ?? []))
      : v.place ? [t.admin.placeOf(v.place.round, v.place.no, v.place.of, v.place.total, v.place.totalOf), v.place.worth ? `, ${t.points(v.place.worth)}` : ''] : ''),
      v.canWithdraw && !v.results && !v.check && h('button', { type: 'button', class: 'btn', id: 'withdraw', onclick: () => void withdraw(q.id) }, icon('undo'), t.admin.withdraw)),
    h('h2', {}, q.text),
    h('div', { class: 'opts' }, q.options.map((o, i) => h('div', { class: `opt c${i}${q.correct === i ? ' right' : ''}` },
      h('i', { style: `width:${(100 * (counts[i] ?? 0)) / all}%` }), h('b', {}, LETTERS[i]), h('span', { 'data-text': t.admin.correct }, o), h('strong', {}, counts[i])))),
    ...(q.note ? [h('p', { class: 'note' }, h('b', {}, t.admin.note), q.note)] : []),
    ...(q.audio ? [soundBar(v)] : []),
    ...(v.tie?.done ? [h('p', { class: 'ok' }, v.tie.winner ? t.tieWinner(v.tie.winner) : t.nobodyRight)] : []),
    ...(q.explain || q.sources?.length ? [h('p', {}, q.explain ?? '', ' ', q.sources?.map((s, i) => [i ? ', ' : '', h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.label || t.admin.source)]).flat() ?? [])] : []),
    ...(q.image ? [picture(q.image)] : []),
  ];
}

function final(v: AdminView): Node[] {
  const best = v.players.filter((p) => p.rank === 1 && p.points > 0);
  return [
    h('p', { class: 'muted' }, best.length > 1 ? t.admin.sharedWin : t.admin.winner),
    h('h2', {}, best.length ? t.list(best.map((p) => p.name)) : t.admin.noPoints),
    ...(v.tie ? [h('div', { class: 'row' }, v.tie.left ? h('button', { type: 'button', class: 'btn gold', onclick: (e: Event) => void send({ t: 'tiebreak' }, e.currentTarget as HTMLElement) }, t.admin.playTie) : t.admin.noTie)] : []),
    h('div', { class: 'row' }, h('a', { class: 'btn', id: 'seeResults', href: '/results' }, t.admin.seeResults), h('span', { class: 'muted' }, t.admin.seeResultsHelp)),
  ];
}

function stage(v: AdminView): Node[] {
  switch (v.phase) {
    case 'lobby': return [lobby(v)];
    case 'round': return [h('p', { class: 'muted' }, t.admin.titleOnTv(v.place?.roundNo ?? 1, v.place?.roundOf ?? 1)),
      h('h2', {}, v.place?.round ?? ''), h('p', {}, t.questions(v.place?.of ?? 0))];
    case 'ready': return [h('p', { class: 'muted' }, t.admin.readyOnTv),
      h('h2', {}, v.place ? t.admin.placeOf(v.place.round, v.place.no, v.place.of, v.place.total, v.place.totalOf) : t.admin.tieFor(t.list(v.tie?.names ?? [])))];
    case 'score': return [h('p', { class: 'muted' }, v.place && v.place.no < v.place.of ? t.admin.standingsOnTv : t.admin.scoreOnTv(v.place?.roundNo ?? 1, v.place?.roundOf ?? 1)), h('h2', {}, v.place?.round ?? '')];
    case 'reviewIntro': return v.place ? [h('p', { class: 'muted' }, t.admin.roundEnd(v.place.roundNo, v.place.roundOf)), h('h2', {}, v.place.round), h('p', {}, t.admin.roundReview)] : [h('h2', {}, t.admin.allDone), h('p', {}, t.admin.review)];
    case 'final': return final(v);
    default: return question(v);
  }
}

function nextLabel(v: AdminView): string {
  const text = t.admin.next;
  const p = v.place;
  if (v.check && v.phase !== 'lobby') return text.anyway;
  if (v.results) return t.admin.hideResults;
  if (v.scoreNext) return p && p.no < p.of ? text.standings : text.score;
  const lastInRound = !!p && p.no === p.of;
  const lastAll = !!p && p.total === p.totalOf;
  const onward = v.after === 'answers' ? text.roundAnswers : lastAll ? (v.walk ? text.endQuestions : text.results) : lastInRound ? text.round : text.question;
  switch (v.phase) {
    case 'lobby': return text.start;
    case 'round': return text.first;
    case 'ready': return text.now;
    case 'preview': return text.options;
    case 'question': return limitOf(v.settings) && !(v.settings.auto < 0 && v.settings.reveal === 'now') ? text.lock : v.settings.reveal === 'now' ? text.reveal : onward;
    case 'locked': return v.settings.reveal === 'now' ? text.reveal : onward;
    case 'reveal': return onward;
    case 'score': return p && !lastInRound ? text.question : v.last ? text.results : v.after === 'rest' ? text.rest : v.reviewing || !lastAll ? text.round : onward;
    case 'reviewIntro': return text.walk;
    case 'review': return !v.shown ? text.reveal : v.last ? text.results : v.after === 'round' ? text.round : v.after === 'rest' ? text.rest : text.question;
    case 'tiebreak': return !v.tie?.done ? text.closeTie : v.tie.winner || !v.tie.left ? text.results : text.tie;
    case 'final': return text.newGame;
  }
}

// ---------- players ----------
interface Row { tr: HTMLTableRowElement; cells: HTMLTableCellElement[]; name: HTMLButtonElement; bin: HTMLButtonElement; shown: string }
const rows = new Map<string, Row>();

/** Rows are updated in place, so a click on a button never lands on a row that was just redrawn. */
function drawPlayers(v: AdminView): void {
  const list = v.players;
  for (const [id, row] of rows) if (!list.some((p) => p.id === id)) {
    if (editing === id) editing = null;
    row.tr.remove();
    rows.delete(id);
  }
  const known = list.filter((p) => rows.has(p.id)).map((p) => rows.get(p.id)?.tr);
  const moved = [...$('rows').children].some((tr, i) => tr !== known[i]);
  if (moved) glide(() => [...$('rows').children] as HTMLElement[], () => fillRows(list, v), undefined, 350);
  else fillRows(list, v);
  block($<HTMLButtonElement>('removeAll'), v.players.length ? '' : t.admin.nobody);
  $('nobody').hidden = list.length > 0;
}

function fillRows(list: AdminPlayer[], v: AdminView): void {
  list.forEach((p, at) => {
    let row = rows.get(p.id);
    if (!row) {
      const name = h('button', { type: 'button', class: 'name', title: t.admin.rename, onclick: () => editName(p.id) });
      const bin = h('button', { type: 'button', class: 'btn', title: t.admin.remove, onclick: () => void removePlayers([p.id]) }, icon('trash'));
      const cells = [h('td'), h('td', {}, name), h('td'), h('td'), h('td')];
      row = { tr: h('tr', {}, cells, h('td', {}, bin)), cells, name, bin, shown: '' };
      rows.set(p.id, row);
    }
    const body = $('rows');
    // Moving the row would take the cursor out of the name being written.
    if (body.children[at] !== row.tr && !(editing && row.tr.isConnected)) body.insertBefore(row.tr, body.children[at] ?? null);
    const shown = JSON.stringify([p, v.question?.correct, v.question?.id, v.phase, !v.check]);
    if (shown !== row.shown) { row.shown = shown; fillRow(row, p, v); }
  });
}

function fillRow({ tr, cells, name, bin }: Row, p: AdminPlayer, v: AdminView): void {
  const [rank, , answer, score, ping] = cells as [HTMLTableCellElement, HTMLTableCellElement, HTMLTableCellElement, HTMLTableCellElement, HTMLTableCellElement];
  const right = p.answer === v.question?.correct;
  tr.className = p.online ? '' : 'away';
  rank.textContent = v.phase === 'lobby' ? '' : `${p.rank}.`;
  name.textContent = p.name;
  name.setAttribute('aria-label', t.admin.renameTitle(p.name));
  bin.setAttribute('aria-label', t.admin.removeTitle(p.name));
  if (p.ready !== undefined) answer.replaceChildren(h('span', { class: p.ready ? 'ok' : 'muted' }, p.ready ? t.admin.isReady : t.admin.notReady));
  else answer.replaceChildren(...(p.answer === undefined ? [v.question ? h('span', { class: 'muted' }, t.admin.noneYet) : '']
    : [h('span', { class: `pick c${p.answer}` }, LETTERS[p.answer]), h('span', { class: right ? 'ok' : 'no' }, right ? t.admin.right : t.admin.wrong)]));
  score.className = 'num';
  score.textContent = p.points.toLocaleString(t.locale);
  ping.className = `num ping${!p.online ? ' off' : (p.ping ?? 0) > 250 ? ' slow' : ''}`;
  ping.textContent = !p.online ? t.admin.offline : p.ping === null ? t.admin.measuring : `${p.ping} ms`;
}

$('removeAll').onclick = () => void removePlayers((view?.players ?? []).map((p) => p.id));

async function removePlayers(ids: string[]): Promise<void> {
  const names = (view?.players ?? []).filter((p) => ids.includes(p.id)).map((p) => p.name);
  const [one] = names;
  if (one === undefined) return;
  const many = names.length > 1;
  if (!await sure(many ? t.admin.removeManyTitle(names.length) : t.admin.removeTitle(one), many ? `${t.list(names)}. ${t.admin.removeManyText}` : t.admin.removeText, t.admin.remove)) return;
  await send({ t: 'remove', ids }, null, many ? t.admin.removedMany(names.length) : t.admin.removed(one));
}

/** Id of the player whose name is being written. */
let editing: string | null = null;

/** Turns the name in the table into a field. Enter or a click elsewhere keeps the new name, Escape the old one. */
function editName(id: string): void {
  const row = rows.get(id);
  const old = view?.players.find((p) => p.id === id)?.name;
  const cell = row?.cells[1];
  if (!row || !cell || old === undefined) return;
  const finish = (save: boolean, stay = false): void => {
    if (editing !== id || !input.isConnected) return;
    const name = cleanName(input.value);
    const wanted = save && !!name && name !== old;
    if (wanted && view?.players.some((p) => p.id !== id && p.name.localeCompare(name, t.locale, { sensitivity: 'accent' }) === 0)) {
      toast(t.admin.nameTaken, { kind: 'bad' });
      if (stay) { input.select(); return; }
    } else if (wanted) {
      row.name.textContent = name;
      void send({ t: 'rename', id, name }, null, t.admin.renamed(name)).then((ok) => { if (!ok) { row.shown = ''; if (view) drawPlayers(view); } });
    }
    editing = null;
    cell.replaceChildren(row.name);
    if (view) drawPlayers(view);
  };
  const input = h('input', {
    class: 'rename', value: old, maxLength: MAX_NAME, autocomplete: 'off', 'aria-label': t.admin.renameTitle(old),
    onblur: () => finish(true),
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') finish(true, true); else if (e.key === 'Escape') finish(false); },
  });
  editing = id;
  cell.replaceChildren(input);
  input.focus();
  input.select();
}

// ---------- drawing ----------
function drawSettings(v: AdminView): void {
  const key = JSON.stringify([v.config, v.rules, v.defaults, v.frozen, v.title, v.addresses, v.url, v.phase === 'lobby', v.quizzes.length > 0]);
  if (key === settingsKey) return;
  settingsKey = key;
  const focus = document.activeElement?.id;
  $('settings').replaceChildren(settings(v));
  if (focus && $('settings').contains($(focus))) $(focus).focus();
}

function draw(v: AdminView): void {
  document.body.classList.toggle('still', !v.config.motion);
  paint(v.config.theme, v.config.panel);
  if (inSettings()) drawSettings(v);
  const { players, tv, qrShown, check, ...rest } = v;
  const key = JSON.stringify(v.phase === 'lobby'
    ? [v.config, v.quizzes, v.rounds]
    : [{ ...rest, check: !!check, clock: 0, auto: 0, addresses: 0 }, tv, players.map((p) => [p.name, p.answer, p.rank])]);
  if (key !== stageKey) {
    const focus = document.activeElement?.id;
    const step = `${v.phase}|${v.place?.total}|${v.question?.id}`;
    $('stage').replaceChildren(...stage(v), ...extension(v), ...(v.upcoming ? [h('p', { class: 'next' }, h('b', {}, t.admin.upcoming), v.upcoming)] : []));
    const fresh = step !== $('stage').dataset.step;
    if (fresh) $('stage').scrollTop = 0;
    $('stage').classList.toggle('fresh', fresh);
    $('stage').dataset.step = step;
    if (focus && $('stage').contains($(focus))) $(focus).focus();
    stageKey = key;
  }
  $('title').textContent = v.title;
  $('title').hidden = v.phase === 'lobby' && !v.quizzes.length;
  drawPause((v.clock ?? v.auto)?.left !== undefined);
  // The code is there all the time anyway.
  block($<HTMLButtonElement>('showQr'), v.phase === 'lobby' ? t.admin.why.qrLobby : v.config.qr === 'always' ? t.admin.why.qrAlways : '');
  $('showQr').textContent = qrShown ? t.admin.hideQr : t.admin.showQr;
  const why = t.admin.why;
  block($<HTMLButtonElement>('showResults'), v.results || !v.noResults ? '' : v.phase === 'lobby' ? why.resultsLobby : v.phase === 'final' ? why.resultsFinal : v.noResults === 'asking' ? why.resultsAsking : why.resultsEarly);
  $('showResults').textContent = v.results ? t.admin.hideResults : t.admin.showResults;
  block($<HTMLButtonElement>('check'), v.noCheck ? why.check[v.noCheck] : '');
  $('check').textContent = check && !v.noCheck ? t.admin.stopCheck : t.admin.check;
  $('tvState').textContent = v.tv.blocked ? t.admin.tvMuted : '';
  drawFar?.();
  $('tvState').className = v.tv.blocked ? 'alarm' : '';
  $('openTv').className = v.tv.count ? '' : 'gold';

  drawPlayers(v);
  const asked = v.question && v.tie ? v.tie.names.length : players.length;
  const done = players.filter((p) => p.answer !== undefined).length;
  $('answered').textContent = check ? t.tv.readyCount(check.ready, check.of) : v.question ? t.admin.answered(done, asked) : players.length ? t.players(players.length) : '';

  const canStart = players.length > 0 && v.rounds.some((r) => r.chosen);
  $('next').textContent = nextLabel(v);
  const missing = v.phase !== 'lobby' || canStart ? '' : !v.quizzes.length ? t.admin.noQuiz.trim() : !players.length ? t.admin.needPlayers : t.admin.needRound;
  block($<HTMLButtonElement>('next'), missing);
  const idle = v.phase === 'lobby' || v.phase === 'final';
  $('back').hidden = $('finish').hidden = idle;
  $('skip').hidden = !v.canSkip || v.results || !!check?.over;
  block($<HTMLButtonElement>('back'), idle || v.canBack ? '' : whyNoBack(v));
  $('skipAnswers').hidden = !v.skipTo || v.results || !!check;
  $('hint').textContent = check && !v.noCheck ? t.admin.checking : v.results ? t.admin.resultsOn : v.phase === 'locked' ? t.admin.locked : v.phase === 'preview' ? t.admin.onlyQuestion
    : missing;
  $('hint').hidden = !$('hint').textContent;
}

/** Follows canBack() on the server. */
function whyNoBack(v: AdminView): string {
  const why = t.admin.why;
  if (v.results) return why.backResults;
  if (v.tie) return why.backTie;
  const first = v.place?.total === 1 && ['round', 'ready', 'preview', 'question'].includes(v.phase);
  if (first || v.phase === 'review') return why.backFirst;
  return v.settings.scoring === 'speed' ? why.backSpeed : why.backSeen;
}

let pauseShown: boolean | null = null;
function drawPause(paused: boolean): void {
  if (paused === pauseShown) return;
  pauseShown = paused;
  $('pause').replaceChildren(icon(paused ? 'play' : 'pause'), paused ? t.admin.resume : t.admin.pause);
  $('clock').classList.toggle('held', paused);
}

const newGame = (): Promise<boolean> => send({ t: 'newGame' }, null, t.admin.ready);

async function next(): Promise<void> {
  if (!view || $<HTMLButtonElement>('next').disabled) return;
  // A double click or a bouncing presenter must not skip a question.
  if (Date.now() - lastNext < 400) return;
  lastNext = Date.now();
  if (view.phase === 'lobby') await send({ t: 'start' }, $('next'), t.admin.started);
  else if (view.phase !== 'final') await send({ t: 'next' }, $('next'));
  else if (await sure(t.admin.newTitle, t.admin.newText, t.admin.newYes)) await newGame();
}

async function skipRound(): Promise<void> {
  const place = view?.place;
  if (!place) return;
  if (await sure(t.admin.skipTitle(place.round), t.admin.skipText, t.admin.skip)) await send({ t: 'skipRound' }, $('skip'), t.admin.skipped(place.round));
}

async function skipAnswers(): Promise<void> {
  if (!view?.skipTo) return;
  if (await sure(t.admin.skipAnswersTitle, t.admin.skipAnswersText[view.skipTo], t.admin.skipAnswers)) await send({ t: 'skipAnswers' }, $('skipAnswers'));
}

async function withdraw(id: string): Promise<void> {
  if (await sure(t.admin.withdrawTitle, t.admin.withdrawText, t.admin.withdraw)) await send({ t: 'withdraw', id }, null, t.admin.withdrawn);
}

async function finish(): Promise<void> {
  if (!view) return;
  const asking = view.canSkip || view.roundWalk;
  const to = await ask(t.admin.endTitle, asking ? t.admin.endAsking : t.admin.endWhat, [
    ...(view.canSkip && view.unseen ? [{ value: 'answers' as const, label: t.admin.endAnswers, kind: 'gold' as const, hint: t.admin.endAnswersHint }] : []),
    { value: 'results' as const, label: t.admin.endResults, kind: '' as const, hint: t.admin.endResultsHint },
    { value: 'cancel' as const, label: t.admin.endCancel, hint: t.admin.endCancelHint },
  ], t.admin.keepPlaying);
  if (to === 'cancel') await newGame();
  else if (to) await send({ t: 'finish', to }, $('finish'), t.admin.ended);
}

$('next').onclick = () => void next();
$('back').onclick = () => void send({ t: 'back' }, $('back'));
$('skip').onclick = () => void skipRound();
$('skipAnswers').onclick = () => void skipAnswers();
$('finish').append(icon('stop'), t.admin.finish);
$('finish').onclick = () => void finish();
$('pause').onclick = () => void send({ t: 'pause' }, $('pause'), (view?.clock ?? view?.auto)?.left === undefined ? t.admin.clockStopped : t.admin.clockRunning);
$('showResults').onclick = () => void send({ t: 'results', on: !view?.results }, $('showResults'));
$('check').onclick = () => void send({ t: 'check', on: !view?.check }, $('check'));
$('showQr').onclick = () => void send({ t: 'qr', on: !view?.qrShown }, $('showQr'));
$('more').onclick = () => void send({ t: 'extend', seconds: 10 }, $('more'), t.admin.added);
/** Redraws the open dialog about another device. */
let drawFar: (() => void) | null = null;
function farDialog(): void {
  const address = h('b', { class: 'address' });
  const state = h('p', { role: 'status' });
  const copy = h('button', { type: 'button', class: 'btn gold', onclick: async () => {
    try { await navigator.clipboard.writeText(address.textContent ?? ''); toast(t.admin.copied); } catch { getSelection()?.selectAllChildren(address); }
  } }, t.admin.copy);
  const d = h('dialog', { class: 'far', 'aria-labelledby': 'farTitle' }, h('h2', { id: 'farTitle' }, t.admin.farTitle),
    h('p', {}, t.admin.farText), address, state, h('p', { class: 'muted' }, t.admin.farHelp),
    h('form', { method: 'dialog' }, copy, h('button', { class: 'btn' }, t.ui.close)));
  drawFar = () => {
    address.textContent = view?.url ? `${view.url}tv` : t.admin.noNetwork;
    block(copy, view?.url ? '' : t.admin.noNetwork);
    const { count = 0, far = 0 } = view?.tv ?? {};
    state.className = far ? 'on' : 'muted';
    state.textContent = !far ? t.admin.farWaiting : count > far ? t.admin.farBoth : t.admin.farOn;
  };
  drawFar();
  d.addEventListener('close', () => {
    drawFar = null;
    const toasts = d.querySelector('#toasts');
    if (toasts) document.body.append(toasts);
    d.remove();
  });
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
}
$('openTv').onclick = async () => {
  const where = await ask(t.admin.openTitle, t.admin.openText, [
    { value: 'here', label: t.admin.openHere, kind: 'gold', hint: t.admin.openHereHint },
    { value: 'far', label: t.admin.far, kind: '', hint: t.admin.farHint },
  ]);
  if (where === 'here') window.open('/tv', 'quiz-tv', 'popup,width=1280,height=720');
  else if (where === 'far') farDialog();
};
$('nobody').prepend(icon('people'));
document.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (inSettings() || document.querySelector('dialog[open]') || el.closest('input, select, textarea') || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const forward = ['ArrowRight', 'PageDown'].includes(e.key) || ([' ', 'Enter'].includes(e.key) && !el.closest('button, a'));
  const backward = ['ArrowLeft', 'PageUp'].includes(e.key);
  if (!forward && !backward) return;
  e.preventDefault();
  if (forward) void next(); else if (view?.canBack) void send({ t: 'back' }, $('back'));
});

addEventListener('hashchange', showPart);
showPart();
connect();
