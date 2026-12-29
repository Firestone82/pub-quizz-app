import type { Question, Quiz, QuizFile, Round, RoundKind, Source } from '../shared/types';
import { cleanRules, LETTERS, MAX_OPTIONS, MAX_POINTS, MIN_OPTIONS, problems, sortRounds } from '../shared/quiz';
import { t } from '../shared/i18n';
import type { Mode, Theme } from '../shared/look';
import { $, glide, h, paint } from './dom';
import { icon, type IconName } from './icons';
import { rulesForm } from './rules';
import { block, blocked, busy, drawTabs, dropdown, reason, send, sure, toast, type Toast } from './ui';

const newId = (): string => crypto.randomUUID().slice(0, 8);

let quiz: Quiz = { title: '', rev: 0, rounds: [] };
/** File the quiz is saved in, empty when there is none yet. */
let file = '';
let files: QuizFile[] = [];
/** Stands in `selected` for the settings of the whole quiz. */
const QUIZ = '#quiz';
/** Id of the selected round or question, or QUIZ. */
let selected = '';
interface Step { quiz: string; selected: string }
const past: Step[] = [];
const future: Step[] = [];
let burst = '';
/** The toast that offers to take the last step back; the next step makes it pointless. */
let offer: Toast | null = null;
let dirty = false;
let saving = false;
let stuck = false;
let timer = 0;

// ---------- model ----------
const findRound = (id: string): Round | undefined => quiz.rounds.find((r) => r.id === id);
const roundOf = (qid: string): Round | undefined => quiz.rounds.find((r) => r.questions.some((q) => q.id === qid));
const findQuestion = (id: string): Question | undefined => roundOf(id)?.questions.find((q) => q.id === id);
const blank = (): Question => ({ id: newId(), text: '', options: ['', '', '', ''], correct: 0 });

const now = (): Step => ({ quiz: JSON.stringify(quiz), selected });

/**
 * Changes the quiz and remembers the state before it. Typing into one field is one step:
 * `field` names it, so the letters that follow do not add more steps.
 */
function change(edit: () => void, field = ''): void {
  offer?.close();
  if (!field || field !== burst) {
    past.push(now());
    if (past.length > 200) past.shift();
  }
  future.length = 0;
  burst = field;
  edit();
  changed();
}

function drawHistory(): void {
  block($<HTMLButtonElement>('undo'), past.length ? '' : t.editor.nothingToUndo);
  block($<HTMLButtonElement>('redo'), future.length ? '' : t.editor.nothingToRedo);
}

function changed(): void {
  dirty = true;
  drawHistory();
  status();
  drawTree();
  drawFiles();
  drawProblems();
  clearTimeout(timer);
  timer = window.setTimeout(() => void save(), 500);
}

// ---------- saving ----------
function status(): void {
  $('saved').textContent = !file ? '' : stuck ? t.editor.unsaved : dirty || saving ? t.editor.saving : t.editor.saved;
}
function alertBar(text: string, action?: Node): void {
  $('alert').hidden = !text;
  $('alert').replaceChildren(text, ...(action ? [action] : []));
}

async function save(): Promise<void> {
  if (saving || !dirty || !file) return;
  saving = true;
  dirty = false;
  status();
  try {
    const r = await fetch(`/api/quizzes/${file}`, { method: 'PUT', body: JSON.stringify(quiz) });
    if (r.status === 409) {
      stuck = true;
      alertBar(await r.text(), h('button', { type: 'button', onclick: () => { dirty = false; location.reload(); } }, t.editor.reload));
      dirty = true;
    } else if (!r.ok) throw new Error(await r.text());
    else {
      quiz.rev = ((await r.json()) as { rev: number }).rev;
      if (stuck) alertBar('');
      stuck = false;
    }
  } catch (e) {
    dirty = true;
    stuck = true;
    alertBar(e instanceof TypeError ? t.editor.notRunning : t.editor.saveFailed((e as Error).message));
    clearTimeout(timer);
    timer = window.setTimeout(() => void save(), 2500);
  }
  saving = false;
  status();
  if (dirty && !stuck) void save();
}
addEventListener('beforeunload', (e) => { if (dirty || saving) e.preventDefault(); });

// ---------- actions ----------
function select(id: string, focus = false): void {
  selected = id;
  burst = '';
  drawTree();
  drawForm();
  // Restarts the entrance animation even when one form follows another.
  $('form').classList.remove('fresh');
  void $('form').offsetWidth;
  $('form').classList.add('fresh');
  $('form').scrollTop = 0;
  remember();
  document.querySelector('nav [aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  if (focus) ($('text') ?? $('roundTitle'))?.focus();
}

function addQuestion(round: Round, after?: string): void {
  const q = blank();
  change(() => {
    const at = after ? round.questions.findIndex((x) => x.id === after) + 1 : round.questions.length;
    round.questions.splice(at, 0, q);
  });
  select(q.id, true);
}

/** Moves a question in front of another one, or to the end of a round. */
function moveQuestion(id: string, to: Round, before?: string): void {
  const from = roundOf(id);
  const q = findQuestion(id);
  if (!from || !q || id === before) return;
  change(() => {
    from.questions.splice(from.questions.indexOf(q), 1);
    const at = before ? to.questions.findIndex((x) => x.id === before) : to.questions.length;
    to.questions.splice(at < 0 ? to.questions.length : at, 0, q);
  });
  select(id);
}

function shift<T>(list: T[], item: T, by: number): void {
  const i = list.indexOf(item);
  if (i + by < 0 || i + by >= list.length) return;
  change(() => { list.splice(i, 1); list.splice(i + by, 0, item); });
  drawForm();
}

/** Rounds move only among their own kind. */
function shiftRound(r: Round, by: number): void {
  if (quiz.rounds[quiz.rounds.indexOf(r) + by]?.kind === r.kind) shift(quiz.rounds, r, by);
}

async function upload(q: Question, kind: 'image' | 'audio', source: File): Promise<void> {
  if (!source.type.startsWith(`${kind}/`)) {
    toast(kind === 'image' ? t.editor.notImage : t.editor.notAudio, { kind: 'bad' });
    return;
  }
  const note = toast(t.editor.uploading(source.name), { kind: 'info', stay: true });
  try {
    const { name } = JSON.parse(await send(`/api/media?name=${encodeURIComponent(source.name || 'picture.png')}`, source, note.progress)) as { name: string };
    note.close();
    change(() => { q[kind] = name; if (kind === 'audio') delete q.audioStart; });
    if (selected === q.id) drawForm();
    toast(kind === 'image' ? t.editor.imageUploaded : t.editor.audioUploaded);
  } catch (e) {
    note.close();
    toast(t.editor.uploadFailed(reason(e)), { kind: 'bad' });
  }
}
const offerUndo = (done: string): void => { offer = toast(done, { action: { label: t.ui.undo, run: undoLast } }); };

/** Asks, deletes and offers a way back. */
async function removeItem(title: string, text: string, edit: () => void, then: () => string, done: string): Promise<void> {
  if (!await sure(title, text, t.editor.delete)) return;
  change(edit);
  select(then());
  offerUndo(done);
}

// ---------- tree ----------
/** `row` is what moves in the list: one question, or a whole round. */
interface Drag { id: string; row: HTMLElement; isRound: boolean; ghost: HTMLElement; dx: number; dy: number; x: number; y: number; frame: number }
let drag: Drag | null = null;
const nav = document.querySelector('nav') as HTMLElement;

const movable = (): HTMLElement[] => [...nav.querySelectorAll<HTMLElement>('.item, .round > button, .empty')];

/** Puts the gap where the dragged row would land. Positions ignore the running animations. */
function moveGap(): void {
  if (!drag) return;
  const y = drag.y - nav.getBoundingClientRect().top + nav.scrollTop;
  if (drag.isRound) {
    // Rounds stay among their own kind, so only those in the same group make room.
    const { row } = drag;
    const others = [...(row.parentElement?.querySelectorAll<HTMLElement>('.round') ?? [])].filter((el) => el !== row);
    const place = row.offsetTop;
    // A round below gives way as soon as its heading is reached, but never so early that it would jump back.
    const line = (el: HTMLElement): number => (el.offsetTop < place ? el.offsetHeight / 2 : Math.max(20, el.offsetHeight / 2 - row.offsetHeight));
    const above = others.filter((el) => el.offsetTop + line(el) < y).pop();
    const next = above ? above.nextElementSibling : others[0];
    if (next && next !== row && next !== row.nextElementSibling) glide(movable, () => next.before(row));
    else if (!next && above) glide(movable, () => above.after(row));
    return;
  }
  const stops = [...nav.querySelectorAll<HTMLElement>('.round > button:first-child, .item:not(.gap)')];
  const above = stops.filter((el) => el.offsetTop + el.offsetHeight / 2 < y).pop() ?? stops[0];
  if (above && above.nextElementSibling !== drag.row) glide(movable, () => { if (drag) above.after(drag.row); });
  for (const r of nav.querySelectorAll('.round')) r.classList.toggle('target', r.contains(drag.row));
}

function dragFrame(): void {
  if (!drag) return;
  const box = nav.getBoundingClientRect();
  const edge = 56;
  const pull = drag.y < box.top + edge ? drag.y - box.top - edge : drag.y > box.bottom - edge ? drag.y - box.bottom + edge : 0;
  if (pull) { nav.scrollTop += pull / 5; moveGap(); }
  drag.frame = requestAnimationFrame(dragFrame);
}

function lift(handle: HTMLElement, row: HTMLElement, id: string, e: PointerEvent): void {
  const box = handle.getBoundingClientRect();
  const ghost = handle.cloneNode(true) as HTMLElement;
  ghost.classList.add('ghost');
  ghost.style.width = `${box.width}px`;
  document.body.append(ghost);
  row.classList.add('gap');
  document.body.classList.add('dragging');
  drag = { id, row, isRound: row !== handle, ghost, dx: e.clientX - box.left, dy: e.clientY - box.top, x: e.clientX, y: e.clientY, frame: 0 };
  dragFrame();
}

function endDrag(drop: boolean): void {
  if (!drag) return;
  const { id, row, isRound, ghost, frame } = drag;
  cancelAnimationFrame(frame);
  ghost.remove();
  document.body.classList.remove('dragging');
  drag = null;
  if (isRound) {
    const order = [...(row.parentElement?.querySelectorAll<HTMLElement>('.round') ?? [])].map((el) => el.dataset.id);
    const kind = findRound(id)?.kind;
    const old = quiz.rounds.filter((r) => r.kind === kind);
    const moved = [...old].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    if (drop && moved.some((r, i) => r !== old[i])) {
      change(() => { quiz.rounds = sortRounds([...quiz.rounds.filter((r) => r.kind !== kind), ...moved]); });
      select(id);
    } else drawTree();
    return;
  }
  const to = findRound(row.closest<HTMLElement>('.round')?.dataset.id ?? '');
  const before = (row.nextElementSibling as HTMLElement | null)?.dataset.id;
  const list = roundOf(id)?.questions ?? [];
  const stays = to?.questions === list && list[list.findIndex((q) => q.id === id) + 1]?.id === before;
  if (drop && to && !stays) moveQuestion(id, to, before);
  else drawTree();
}

/** The mouse drags the whole handle; a finger only the grip, so that the list can still be scrolled. */
function draggable(handle: HTMLElement, id: string, row = handle): void {
  handle.addEventListener('pointerdown', (down) => {
    const onGrip = (down.target as HTMLElement).classList.contains('grip');
    if (down.button !== 0 || drag || (down.pointerType !== 'mouse' && !onGrip)) return;
    const stop = new AbortController();
    const { signal } = stop;
    addEventListener('pointermove', (e) => {
      if (e.pointerId !== down.pointerId) return;
      if (!drag) {
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
        lift(handle, row, id, down);
      }
      if (!drag) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.ghost.style.left = `${drag.x - drag.dx}px`;
      drag.ghost.style.top = `${drag.y - drag.dy}px`;
      moveGap();
    }, { signal });
    addEventListener('pointerup', () => {
      stop.abort();
      if (!drag) return;
      // The click that follows a drop must not select whatever lies under the pointer.
      const eat = (e: Event): void => { e.stopPropagation(); e.preventDefault(); };
      addEventListener('click', eat, { capture: true });
      setTimeout(() => removeEventListener('click', eat, { capture: true }), 0);
      endDrag(true);
    }, { signal });
    addEventListener('pointercancel', () => { stop.abort(); endDrag(false); }, { signal });
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) { e.preventDefault(); stop.abort(); endDrag(false); } }, { signal });
  });
}

/** Questions are numbered through the whole quiz, so no two share a number. */
const numbers = (): Map<string, number> => new Map(sortRounds(quiz.rounds).flatMap((r) => r.questions).map((q, i) => [q.id, i + 1]));

function drawTree(): void {
  if (drag) return;
  const find = $<HTMLInputElement>('search').value.trim().toLocaleLowerCase(t.locale);
  const hit = (q: Question): boolean => !find || [q.text, ...q.options].some((s) => s.toLocaleLowerCase(t.locale).includes(find));
  $('quizRules').setAttribute('aria-current', String(selected === QUIZ));
  const no = numbers();
  const drawRound = (r: Round): Node => {
    const head = h('button', { type: 'button', class: 'head-row', title: r.title, 'aria-current': String(selected === r.id), onclick: () => select(r.id) },
      h('span', { class: 'grip', 'aria-hidden': 'true' }), h('span', { class: 't' }, r.title || t.untitledRound), h('small', {}, r.questions.length));
    const box = h('div', { class: 'round', 'data-id': r.id }, head, r.questions.map((q) => {
      if (!hit(q)) return null;
      const bad = problems(q);
      const marks = [q.image && t.editor.markImage, q.audio && t.editor.markAudio].filter(Boolean).join(', ');
      const row = h('button', { type: 'button', class: 'item', title: q.text, 'data-id': q.id, 'aria-current': String(selected === q.id), onclick: () => select(q.id) },
        h('span', { class: 'grip', 'aria-hidden': 'true' }), h('b', {}, no.get(q.id)), h('span', { class: 't' }, q.text || t.editor.newQuestion),
        marks && h('em', {}, marks), bad.length > 0 && h('em', { class: 'bad' }, t.editor.unfinished));
      if (!find) draggable(row, q.id);
      return row;
    }), !r.questions.length && h('p', { class: 'empty' }, t.editor.emptyRound));
    if (!find) draggable(head, r.id, box);
    return box;
  };
  const shown = quiz.rounds.filter((r) => !find || r.questions.some(hit));
  const group = (kind: RoundKind, title: string, help: string): Node | null => {
    const rounds = shown.filter((r) => r.kind === kind);
    if (!rounds.length) return null;
    return h('section', { class: `group ${kind}` }, title && h('h2', { class: 'divider' }, title), help && h('p', { class: 'help' }, help), rounds.map(drawRound));
  };
  $('tree').replaceChildren(...[
    group('main', '', ''), group('extra', t.editor.extraRounds, t.editor.extraHelp), group('tiebreak', t.editor.tiebreak, t.editor.tiebreakHelp),
  ].filter((n) => n !== null));
}

// ---------- forms ----------
const field = (id: string, label: string, control: Node, help?: string): Node =>
  h('div', { class: 'f' }, h('label', { htmlFor: id }, label), control, help && h('small', {}, help));
const button = (label: string, onclick: () => void, cls = '', symbol?: IconName): HTMLButtonElement =>
  h('button', { type: 'button', class: `btn ${cls}`, onclick }, symbol && icon(symbol), label);

function area(id: string, value: string, max: number, rows: number, set: (v: string) => void): HTMLTextAreaElement {
  const el = h('textarea', { id, rows, maxLength: max, value });
  el.addEventListener('input', () => change(() => set(el.value), `${selected}.${id}`));
  return el;
}
function line(id: string, value: string, max: number, set: (v: string) => void, props: Record<string, unknown> = {}): HTMLInputElement {
  const el = h('input', { id, type: 'text', maxLength: max, value, autocomplete: 'off', ...props });
  el.addEventListener('input', () => change(() => set(el.value), `${selected}.${id}`));
  return el;
}

function mediaField(q: Question, kind: 'image' | 'audio'): Node {
  const isImage = kind === 'image';
  const name = q[kind];
  const input = h('input', { type: 'file', accept: `${kind}/*`, hidden: true });
  input.addEventListener('change', () => { const f = input.files?.[0]; if (f) void upload(q, kind, f); });
  const url = name && `/media/${encodeURIComponent(name)}`;
  let player: HTMLAudioElement | null = null;
  if (url && !isImage) {
    player = h('audio', { src: `${url}#t=${q.audioStart ?? 0}`, controls: true, preload: 'metadata' });
  }
  const start = !isImage && name ? line('audioStart', (q.audioStart ?? 0).toLocaleString(t.locale, { useGrouping: false }), 7, (v) => {
    const n = Number(v.replace(',', '.'));
    if (n > 0) q.audioStart = n; else delete q.audioStart;
  }, { class: 'short', inputMode: 'decimal' }) : null;
  const box = h('div', { class: 'drop' },
    h('span', { class: 'label' }, h('b', {}, isImage ? t.editor.imageField : t.editor.audioField)),
    isImage && url && h('img', { src: url, alt: t.editor.imageAlt }),
    player,
    start && h('div', { class: 'row' }, h('label', { htmlFor: 'audioStart' }, t.editor.startAt), start, h('span', {}, t.editor.startUnit)),
    !name && h('small', {}, isImage ? t.editor.imageHelp : t.editor.audioHelp),
    h('div', { class: 'row' }, button(name ? t.editor.replace : t.editor.choose, () => input.click()),
      name && button(t.editor.remove, () => { change(() => { delete q[kind]; if (!isImage) delete q.audioStart; }); drawForm(); })),
    input);
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('over');
    const f = e.dataTransfer?.files[0];
    if (f) void upload(q, kind, f);
  });
  return box;
}

function optionRow(q: Question, i: number): Node {
  const letter = LETTERS[i] ?? '';
  const radio = h('input', { type: 'radio', name: 'correct', checked: q.correct === i, 'aria-label': t.editor.optionRight(letter) });
  radio.addEventListener('change', () => { change(() => { q.correct = i; }); drawForm(); $(`opt${i}`).closest('.opt')?.querySelector<HTMLInputElement>('[type=radio]')?.focus(); });
  return h('div', { class: `opt c${i}${q.correct === i ? ' right' : ''}` }, h('b', {}, LETTERS[i]),
    line(`opt${i}`, q.options[i] ?? '', 200, (v) => { q.options[i] = v; }, { 'aria-label': t.editor.option(letter) }),
    h('label', {}, radio, h('span', {}, q.correct === i ? t.editor.right : t.editor.mark)),
    h('button', {
      type: 'button', class: 'btn', title: t.editor.removeOption(letter), 'aria-label': t.editor.removeOption(letter), ...blocked(q.options.length <= MIN_OPTIONS ? t.editor.fewOptions(MIN_OPTIONS) : ''),
      onclick: () => {
        const text = q.options[i];
        change(() => {
          q.options.splice(i, 1);
          if (q.correct === i) q.correct = 0; else if (q.correct > i) q.correct--;
        });
        drawForm();
        if (text) offerUndo(t.editor.optionRemoved(letter));
      },
    }, '×'));
}

function shuffle(q: Question): void {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  change(() => {
    const old = [...q.options];
    const right = q.correct;
    q.options = order.map((k) => old[k] ?? '');
    q.correct = order.indexOf(right);
  });
  drawForm();
}

function questionForm(q: Question, r: Round): Node[] {
  const at = r.questions.indexOf(q);
  const sources = q.sources ?? [];
  /** One source. The button follows the address as it is typed. */
  const sourceRow = (s: Source, i: number): Node => {
    const open = button(t.editor.open, () => window.open(s.url, '_blank', 'noopener'), '', 'open');
    open.setAttribute('aria-label', t.editor.openSource(i + 1));
    const check = (): void => block(open, /^https?:\/\/[^\s/]/.test(s.url) ? '' : t.editor.needLink);
    check();
    return h('div', { class: 'src' },
      line(`sl${i}`, s.label, 200, (v) => setSource(i, 'label', v), { placeholder: t.editor.sourceName, 'aria-label': t.editor.sourceNameNo(i + 1) }),
      line(`su${i}`, s.url, 1000, (v) => { setSource(i, 'url', v); check(); }, { placeholder: 'https://', 'aria-label': t.editor.sourceLinkNo(i + 1) }),
      open,
      button(t.editor.remove, () => { change(() => { sources.splice(i, 1); q.sources = sources; }); drawForm(); }, '', 'trash'));
  };
  const setSource = (i: number, key: 'label' | 'url', v: string): void => {
    q.sources = sources;
    const s = sources[i];
    if (s) s[key] = v;
  };
  return [
    h('div', { class: 'head' }, h('h2', {}, t.editor.questionNo(numbers().get(q.id) ?? at + 1)),
      button(t.editor.up, () => shift(r.questions, q, -1), '', 'up'), button(t.editor.down, () => shift(r.questions, q, 1), '', 'down'),
      button(t.editor.copy, () => {
        const copy = { ...structuredClone(q), id: newId() };
        change(() => r.questions.splice(at + 1, 0, copy));
        select(copy.id, true);
      }, '', 'copy'),
      button(t.editor.delete, () => void removeItem(t.editor.deleteQuestion, q.text || t.editor.noText, () => r.questions.splice(r.questions.indexOf(q), 1),
        () => (r.questions[at] ?? r.questions[at - 1] ?? r).id, t.editor.questionDeleted), 'red', 'trash'),
      button(t.editor.newQuestion, () => addQuestion(r, q.id), 'gold', 'plus')),
    h('ul', { class: 'bad', id: 'bad' }),
    field('inRound', t.editor.round, h('select', { id: 'inRound', onchange: (e: Event) => { const to = findRound((e.target as HTMLSelectElement).value); if (to) moveQuestion(q.id, to); } },
      quiz.rounds.map((x) => h('option', { value: x.id, selected: x === r }, x.title || t.untitledRound)))),
    field('text', t.editor.question, area('text', q.text, 600, 2, (v) => { q.text = v; })),
    h('div', { class: 'f' }, h('span', { class: 'label' }, t.editor.options), q.options.map((_, i) => optionRow(q, i)),
      h('div', { class: 'row' },
        q.options.length < MAX_OPTIONS && button(t.editor.addOption, () => {
          change(() => q.options.push(''));
          drawForm();
          $(`opt${q.options.length - 1}`).focus();
        }),
        button(t.editor.shuffleNow, () => shuffle(q)),
        h('label', { class: 'check' }, h('input', {
          type: 'checkbox', id: 'keep', checked: !!q.keepOrder,
          onchange: (e: Event) => change(() => { if ((e.target as HTMLInputElement).checked) q.keepOrder = true; else delete q.keepOrder; }),
        }), h('span', {}, t.editor.keepOrder)))),
    ...(r.kind === 'tiebreak' ? [] : [field('points', t.editor.points, line('points', String(q.points ?? ''), 4, (v) => {
      const n = Math.round(Number(v));
      if (n > 0) q.points = Math.min(MAX_POINTS, n); else delete q.points;
    }, { type: 'number', min: 1, max: MAX_POINTS, step: 1, placeholder: t.editor.pointsUnset, onchange: (e: Event) => { (e.target as HTMLInputElement).value = String(q.points ?? ''); } }), t.editor.pointsHelp)]),
    h('div', { class: 'two' }, mediaField(q, 'image'), mediaField(q, 'audio')),
    field('explain', t.editor.explain, area('explain', q.explain ?? '', 1000, 2, (v) => { if (v) q.explain = v; else delete q.explain; }), t.editor.explainHelp),
    field('note', t.editor.note, area('note', q.note ?? '', 2000, 2, (v) => { if (v) q.note = v; else delete q.note; }), t.editor.noteHelp),
    h('div', { class: 'f' }, h('span', { class: 'label' }, t.editor.sources),
      sources.map(sourceRow),
      h('div', { class: 'row' }, button(t.editor.addSource, () => { change(() => { q.sources = [...sources, { label: '', url: 'https://' }]; }); drawForm(); $(`sl${sources.length}`)?.focus(); }, '', 'plus'))),
  ];
}

function roundForm(r: Round): Node[] {
  return [
    h('div', { class: 'head' }, h('h2', {}, t.editor.round),
      button(t.editor.up, () => shiftRound(r, -1), '', 'up'), button(t.editor.down, () => shiftRound(r, 1), '', 'down'),
      button(t.editor.deleteRound, () => {
        const at = quiz.rounds.indexOf(r);
        void removeItem(t.editor.deleteRoundTitle(r.title || t.untitledRound), t.editor.deleteRoundText(r.questions.length),
          () => quiz.rounds.splice(quiz.rounds.indexOf(r), 1), () => (quiz.rounds[at] ?? quiz.rounds[at - 1])?.id ?? '', t.editor.roundDeleted);
      }, 'red', 'trash')),
    field('roundTitle', t.editor.name, line('roundTitle', r.title, 120, (v) => { r.title = v; })),
    field('kind', t.editor.kind, h('select', { id: 'kind', onchange: (e: Event) => change(() => { r.kind = (e.target as HTMLSelectElement).value as RoundKind; quiz.rounds = sortRounds(quiz.rounds); }) },
      Object.entries(t.editor.kinds).map(([k, label]) => h('option', { value: k, selected: r.kind === k }, label)))),
    h('p', {}, t.editor.roundInfo(r.questions.length)),
    h('div', { class: 'row' }, button(t.editor.addQuestion, () => addQuestion(r), 'gold', 'plus')),
  ];
}

function quizForm(): Node[] {
  return [h('div', { class: 'quiz' },
    h('div', { class: 'head' }, h('h2', {}, t.editor.defaults)),
    h('p', {}, t.editor.defaultsHelp),
    rulesForm(cleanRules(quiz.defaults), (patch) => {
      const focus = document.activeElement?.id;
      change(() => { quiz.defaults = cleanRules({ ...cleanRules(quiz.defaults), ...patch }); });
      drawForm();
      if (focus) $(focus)?.focus();
    }),
  )];
}

function drawForm(): void {
  const q = findQuestion(selected);
  const r = q ? roundOf(q.id) : findRound(selected);
  $('form').replaceChildren(...(selected === QUIZ && file ? quizForm() : q && r ? questionForm(q, r) : r ? roundForm(r)
    : [h('h2', {}, t.editor.nothing), h('p', {}, file ? t.editor.firstRound : t.editor.firstQuiz)]));
  drawProblems();
}

/** What still keeps the open question out of the game. */
function drawProblems(): void {
  const q = findQuestion(selected);
  const bad = $('bad');
  if (!q || !bad) return;
  bad.replaceChildren(...problems(q).map((p) => h('li', {}, p)));
  bad.hidden = !bad.childElementCount;
}

// ---------- header ----------
/** The quiz being edited, at the left end of the header as on the game page. */
function nameQuiz(): void {
  $('quizName').textContent = quiz.title;
  $('quizName').hidden = !quiz.title;
}

/** Moves one step along the history: `from` gives the state to go to, `to` takes the present one. */
function travel(from: Step[], to: Step[]): void {
  const step = from.pop();
  if (!step) return;
  offer?.close();
  to.push(now());
  quiz = { ...(JSON.parse(step.quiz) as Quiz), rev: quiz.rev };
  $<HTMLInputElement>('title').value = quiz.title;
  nameQuiz();
  burst = '';
  select(step.selected);
  changed();
}
function undoLast(): void { travel(past, future); }
$('undo').prepend(icon('undo'));
$('redo').prepend(icon('redo'));
$('redo').onclick = () => travel(future, past);
document.addEventListener('keydown', (e) => {
  // Text fields have a history of their own, which the browser handles.
  const el = e.target as HTMLElement;
  if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]') || el.matches('textarea, input:not([type=radio], [type=checkbox])')) return;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  e.preventDefault();
  if (key === 'y' || e.shiftKey) travel(future, past); else travel(past, future);
});
$('undo').onclick = undoLast;
$('title').addEventListener('input', () => change(() => { quiz.title = $<HTMLInputElement>('title').value; nameQuiz(); }, 'title'));
$('search').addEventListener('input', drawTree);
$('quizRules').onclick = () => select(QUIZ);
$('addRound').onclick = () => {
  const r: Round = { id: newId(), title: '', kind: 'main', questions: [] };
  change(() => { quiz.rounds = sortRounds([...quiz.rounds, r]); });
  select(r.id, true);
};
// ---------- quiz files ----------
function drawFiles(): void {
  const here = files.find((f) => f.file === file);
  if (here) here.title = quiz.title || t.quiz;
  $('file').replaceChildren(...(files.length ? files.map((f) => h('option', { value: f.file, selected: f.file === file }, `${f.title} (${f.file})`)) : [h('option', {}, t.editor.noQuiz)]));
  for (const id of ['copy', 'remove', 'export']) block($<HTMLButtonElement>(id), file ? '' : t.editor.needQuiz);
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()) as T;
}

/** Runs an action with a file and reports how it went in plain words. */
async function guarded(what: string, work: () => Promise<void>, by?: string, done = ''): Promise<boolean> {
  try {
    await busy(by ? $(by) : null, work());
    if (done) toast(done);
    return true;
  } catch (e) {
    toast(`${what} ${reason(e)}`, { kind: 'bad' });
    return false;
  }
}

/** Remembers the place in the editor, so switching to the game and back does not lose it. */
let active = '';
function remember(): void {
  try { sessionStorage.setItem('quiz-editor', JSON.stringify({ file, selected, active })); } catch { /* storage is off */ }
}
function recall(): { file: string; selected: string; active: string } | null {
  try { return JSON.parse(sessionStorage.getItem('quiz-editor') ?? 'null') as { file: string; selected: string; active: string } | null; } catch { return null; }
}

/** Nothing may stay unsaved when the open quiz changes. */
async function settle(): Promise<void> {
  clearTimeout(timer);
  while (saving) await new Promise((done) => setTimeout(done, 30));
  await save();
  if (dirty) throw new Error(t.editor.saveFirst);
}

async function open(wanted = ''): Promise<void> {
  const data = await api<{ quizzes: QuizFile[]; active: string; motion: boolean; theme: Theme; mode: Mode }>('/api/quizzes');
  document.body.classList.toggle('still', !data.motion);
  paint(data.theme, data.mode);
  files = data.quizzes;
  active = data.active;
  // Coming back opens the last quiz, unless another one has been chosen for the game since.
  const last = recall();
  if (!wanted && last?.active === active) wanted = last.file;
  file = [wanted, data.active].find((f) => files.some((x) => x.file === f)) ?? files[0]?.file ?? '';
  quiz = file ? await api<Quiz>(`/api/quizzes/${file}`) : { title: '', rev: 0, rounds: [] };
  past.length = future.length = 0;
  dirty = false;
  stuck = false;
  $<HTMLInputElement>('title').value = quiz.title;
  nameQuiz();
  $<HTMLInputElement>('title').disabled = !file;
  for (const id of ['addRound', 'quizRules']) block($<HTMLButtonElement>(id), file ? '' : t.editor.needQuiz);
  drawHistory();
  $<HTMLInputElement>('search').value = '';
  history.replaceState(null, '', file ? `?file=${encodeURIComponent(file)}` : location.pathname);
  alertBar('');
  drawFiles();
  const known = last?.file === file && (last.selected === QUIZ || findQuestion(last.selected) || findRound(last.selected));
  select(known ? last.selected : quiz.rounds[0]?.questions[0]?.id ?? quiz.rounds[0]?.id ?? '');
  status();
}

$('file').addEventListener('change', () => {
  const to = $<HTMLSelectElement>('file').value;
  void guarded(t.editor.openFailed, async () => { await settle(); await open(to); }).then(drawFiles);
});
const create = (body: { title: string; from?: string }, done: string): Promise<boolean> => guarded(t.editor.createFailed, async () => {
  await settle();
  await open((await api<{ file: string }>('/api/quizzes', { method: 'POST', body: JSON.stringify(body) })).file);
  $<HTMLInputElement>('title').select();
}, 'more', done);
dropdown($('more'), $('menu'));
$('new').onclick = () => void create({ title: t.newQuiz }, t.editor.created);
$('copy').onclick = () => void create({ title: t.editor.copyTitle(quiz.title), from: file }, t.editor.copied);
$('remove').onclick = async () => {
  if (!await sure(t.editor.deleteQuizTitle(quiz.title), t.editor.deleteQuizText, t.editor.deleteQuiz)) return;
  await guarded(t.editor.deleteFailed, async () => { await settle(); await api(`/api/quizzes/${file}`, { method: 'DELETE' }); await open(); }, 'more', t.editor.quizDeleted);
};
$('export').onclick = () => void guarded(t.editor.exportFailed, async () => {
  await settle();
  const r = await fetch(`/api/export/${file}`);
  if (!r.ok) throw new Error(await r.text());
  const url = URL.createObjectURL(await r.blob());
  h('a', { href: url, download: file }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}, 'more', t.editor.exported);
$('import').onclick = () => $('importFile').click();
$('importFile').addEventListener('change', () => {
  const input = $<HTMLInputElement>('importFile');
  const chosen = input.files?.[0];
  input.value = '';
  if (!chosen) return;
  const note = toast(t.editor.importing(chosen.name), { kind: 'info', stay: true });
  void guarded(t.editor.importFailed, async () => {
    await settle();
    await open((JSON.parse(await send('/api/import', chosen, note.progress)) as { file: string }).file);
  }, 'more', t.editor.imported).finally(note.close);
});
document.addEventListener('paste', (e) => {
  const picture = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
  const q = findQuestion(selected);
  if (picture && q) { e.preventDefault(); void upload(q, 'image', picture); }
});
// A file dropped beside the frame would otherwise replace the whole page.
for (const ev of ['dragover', 'drop'] as const) document.addEventListener(ev, (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });

// ---------- width of the list ----------
{
  const bar = $('split');
  const nav = document.querySelector('nav') as HTMLElement;
  const KEY = 'quiz-list-width';
  const set = (width: number | null, keep = true): void => {
    if (width === null) $('cols').style.removeProperty('--list');
    else $('cols').style.setProperty('--list', `${Math.round(width)}px`);
    // The style limits the width, so what is kept is what is seen.
    const seen = Math.round(nav.getBoundingClientRect().width);
    bar.setAttribute('aria-valuenow', String(seen));
    bar.setAttribute('aria-valuemax', String(Math.round(innerWidth * 0.6)));
    if (!keep) return;
    try { if (width === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, String(seen)); } catch { /* storage is off */ }
  };
  let kept: number | null = null;
  try { kept = Number(localStorage.getItem(KEY)) || null; } catch { /* storage is off */ }
  set(kept, false);
  bar.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault();
    bar.focus();
    bar.setPointerCapture(e.pointerId);
    const off = e.clientX - nav.getBoundingClientRect().right;
    let moved = false;
    bar.onpointermove = (m) => { if (moved || Math.abs(m.clientX - e.clientX) > 2) { moved = true; set(m.clientX - off - nav.getBoundingClientRect().left, false); } };
    bar.onlostpointercapture = () => { bar.onpointermove = null; if (moved) set(nav.getBoundingClientRect().width); };
  };
  bar.ondblclick = () => set(null);
  bar.onkeydown = (e) => {
    const by = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
    if (by) { e.preventDefault(); set(nav.getBoundingClientRect().width + by); }
    if (e.key === 'Home') { e.preventDefault(); set(null); }
  };
}

drawTabs('editor', () => guarded(t.editor.saveChangesFailed, settle));
void guarded(t.editor.loadFailed, () => open(new URLSearchParams(location.search).get('file') ?? ''));
