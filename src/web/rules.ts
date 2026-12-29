// The form with the rules of a game: in the settings for one game, in the editor for the defaults of a quiz.
import type { Rules } from '../shared/types';
import { LANGUAGES, lang, t } from '../shared/i18n';
import { boardOf, cleanRules, limitOf } from '../shared/quiz';
import { h } from './dom';
import { blocked } from './ui';

/** Zero switches these off, so the time to switch them on with is kept here. It can be chosen beforehand. */
type Wait = 'auto' | 'ready' | 'lead';
const waits: Record<Wait, number> = { auto: 5, ready: 5, lead: 5 };
/** Those chosen by hand, which the value saved in the quiz does not replace. */
const picked = new Set<string>();
try {
  const kept = JSON.parse(localStorage.getItem('quiz-waits') ?? '{}') as Partial<Record<Wait, unknown>>;
  for (const key of ['auto', 'ready', 'lead'] as const) {
    const value = kept[key];
    if (typeof value === 'number' && value) { waits[key] = cleanRules({ [key]: value })[key] || waits[key]; picked.add(key); }
  }
} catch { /* storage is off */ }
function keepWait(key: Wait, value: number): void {
  waits[key] = value;
  picked.add(key);
  try { localStorage.setItem('quiz-waits', JSON.stringify(Object.fromEntries([...picked].map((k) => [k, waits[k as Wait]])))); } catch { /* storage is off */ }
}
const langName = (code: string): string => (code ? LANGUAGES[code]?.name ?? code : t.rules.sameLanguage(LANGUAGES[lang]?.name ?? ''));

/** One line of the form, the rules it changes and their value in words. */
interface Line { keys: (keyof Rules)[]; say: (r: Rules) => string }
const LINES = {
  scoring: { keys: ['scoring'], say: (r) => (t.rules.say[r.scoring]) },
  time: { keys: ['timed', 'limit'], say: (r) => `${r.timed ? t.rules.say.timed : t.rules.say.untimed}, ${t.seconds(r.limit)}` },
  readyCheck: { keys: ['readyCheck'], say: (r) => (r.readyCheck ? t.rules.say.on : t.rules.say.off) },
  ready: { keys: ['ready'], say: (r) => (r.ready ? t.seconds(r.ready) : t.rules.say.off) },
  lead: { keys: ['lead'], say: (r) => (!r.lead ? t.rules.say.off : r.lead < 0 ? t.rules.leadClick : t.seconds(r.lead)) },
  change: { keys: ['change'], say: (r) => (r.change ? t.rules.say.allowed : t.rules.say.forbidden) },
  letters: { keys: ['letters'], say: (r) => (r.letters ? t.rules.say.on : t.rules.say.off) },
  shuffle: { keys: ['shuffle'], say: (r) => (r.shuffle ? t.rules.say.on : t.rules.say.off) },
  reveal: { keys: ['reveal'], say: (r) => t.rules.say.reveal[r.reveal] },
  auto: { keys: ['auto'], say: (r) => t.rules.say.auto(r.auto) },
  standings: { keys: ['standings', 'board'], say: (r) => (r.standings ? t.rules.board[boardOf(r)].toLocaleLowerCase(t.locale) : t.rules.say.off) },
  lang: { keys: ['lang'], say: (r) => langName(r.lang) },
} satisfies Record<string, Line>;

const differs = (line: Line, a: Rules, b: Rules): boolean => line.keys.some((k) => a[k] !== b[k]);
/** How many settings differ from the quiz file. */
export const changedCount = (r: Rules, saved: Rules): number => Object.values(LINES).filter((l) => differs(l, r, saved)).length;

/** With `saved`, the rules in the quiz file, the form marks what differs from them. `frozen` ones cannot be changed now. */
export function rulesForm(r: Rules, set: (patch: Partial<Rules>) => void, saved?: Rules, frozen: (keyof Rules)[] = []): Node {
  const off = (key: keyof Rules): boolean => frozen.includes(key);
  const line = (name: keyof typeof LINES, ...controls: (Node | false)[]): Node => {
    const changed = !!saved && differs(LINES[name], r, saved);
    const late = LINES[name].keys.some((k) => off(k));
    return h('div', { class: `line${changed ? ' changed' : ''}`, 'data-rule': name }, h('div', { class: late ? 'frozen' : '' }, ...controls),
      late && h('p', { class: 'why' }, t.rules.late),
      changed && h('p', { class: 'was' }, h('b', {}, t.rules.changed), t.rules.saved(LINES[name].say(saved))));
  };
  const radio = <K extends 'reveal' | 'scoring'>(key: K, value: Rules[K], text: string, help: string): Node => h('label', { class: 'check' },
    h('input', { type: 'radio', id: `${key}-${value}`, name: key, disabled: off(key), checked: r[key] === value, onchange: () => set({ [key]: value }) }),
    h('span', {}, text, h('small', {}, help)));
  const check = (key: 'change' | 'letters' | 'shuffle' | 'readyCheck', text: string, help: string): Node => h('label', { class: 'check' },
    h('input', { type: 'checkbox', id: `set-${key}`, disabled: off(key), checked: r[key], onchange: (e: Event) => set({ [key]: (e.target as HTMLInputElement).checked }) }),
    h('span', {}, text, h('small', {}, help)));
  const select = (id: string, label: string, disabled: boolean, values: [string, string][], now: string, use: (value: string) => void): Node =>
    h('select', { id, 'aria-label': label, disabled, onchange: (e: Event) => use((e.target as HTMLSelectElement).value) },
      values.map(([value, name]) => h('option', { value, selected: value === now }, name)));
  const speed = r.scoring === 'speed';
  const limits = [...new Set([10, 15, 20, 30, 45, 60, 90, 120, r.limit])].sort((a, b) => a - b);
  for (const key of ['auto', 'ready', 'lead'] as const) waits[key] = r[key] || (!picked.has(key) && saved?.[key]) || waits[key];
  /** The time next to a switch. It can be changed while the switch is off too, and then waits for it. */
  const wait = (key: Wait, label: string, values: number[], say: (s: number) => string): Node =>
    select(`set-${key}`, label, off(key), [...new Set([...values, waits[key]])].sort((a, b) => a - b).map((s) => [String(s), say(s)]), String(waits[key]),
      (v) => { keepWait(key, Number(v)); if (r[key]) set({ [key]: Number(v) }); });
  // In the order of a game: what comes before answering, answering, the correct answers and the points.
  return h('div', { class: 'rules' },
    h('fieldset', {}, h('legend', {}, t.rules.before),
      line('readyCheck', check('readyCheck', t.rules.readyCheck, t.rules.readyCheckHelp)),
      line('ready', h('div', { class: 'with' },
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', id: 'set-readyOn', disabled: off('ready'), checked: !!r.ready, onchange: (e: Event) => set({ ready: (e.target as HTMLInputElement).checked ? waits.ready : 0 }) }),
          h('span', {}, t.rules.ready, h('small', {}, t.rules.readyHelp))),
        wait('ready', t.rules.readyFor, [3, 5, 10, 15, 20, 30, 60], t.forSeconds))),
      line('lead', h('div', { class: 'with' },
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', id: 'set-leadOn', disabled: off('lead'), checked: !!r.lead, onchange: (e: Event) => set({ lead: (e.target as HTMLInputElement).checked ? waits.lead : 0 }) }),
          h('span', {}, t.rules.lead, h('small', {}, t.rules.leadHelp))),
        wait('lead', t.rules.leadWhen, [-1, 3, 5, 10, 15, 20, 30, 60], (s) => (s < 0 ? t.rules.leadClick : t.forSeconds(s)))))),
    h('fieldset', {}, h('legend', {}, t.rules.answering),
      line('time',
        h('div', { class: 'with' },
          h('label', { class: 'check', 'data-tip': speed ? t.rules.speedNeedsTime : undefined },
            h('input', { type: 'checkbox', id: 'set-timed', 'aria-description': speed ? t.rules.speedNeedsTime : undefined, disabled: speed || off('timed'), checked: speed || r.timed, onchange: (e: Event) => set({ timed: (e.target as HTMLInputElement).checked }) }),
            h('span', {}, t.rules.timed, h('small', {}, t.rules.timedHelp))),
          select('limit', t.rules.lockAfter, off('limit'), limits.map((s) => [String(s), t.forSeconds(s)]), String(r.limit), (v) => set({ limit: Number(v) })))),
      line('change', check('change', t.rules.change, speed ? t.rules.changeSpeedHelp : t.rules.changeHelp)),
      line('letters', check('letters', t.rules.letters, t.rules.lettersHelp)),
      line('shuffle', check('shuffle', t.rules.shuffle, t.rules.shuffleHelp))),
    h('fieldset', {}, h('legend', {}, t.rules.reveal),
      line('reveal',
        radio('reveal', 'end', t.rules.end, t.rules.endHelp),
        radio('reveal', 'round', t.rules.round, t.rules.roundHelp),
        radio('reveal', 'now', t.rules.now, t.rules.nowHelp)),
      line('auto', h('div', { class: 'with' },
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', id: 'set-autoOn', disabled: off('auto'), checked: !!r.auto, onchange: (e: Event) => set({ auto: (e.target as HTMLInputElement).checked ? waits.auto : 0 }) }),
          h('span', {}, t.rules.auto, h('small', {}, r.auto < 0 ? (r.reveal !== 'now' ? t.rules.autoNowReview : t.rules.autoNowHelp) : r.reveal !== 'now' ? t.rules.autoReview : limitOf(r) ? t.rules.autoLocked : t.rules.autoUntimed))),
        wait('auto', t.rules.autoWait, [-1, 2, 3, 5, 10, 15, 20, 30], (s) => (s < 0 ? t.rules.autoNow : t.rules.autoAfter(s)))))),
    h('fieldset', {}, h('legend', {}, t.rules.points),
      line('scoring',
        radio('scoring', 'correct', t.rules.correct, t.rules.correctHelp),
        radio('scoring', 'question', t.rules.question, t.rules.questionHelp),
        radio('scoring', 'speed', t.rules.speed, t.rules.speedHelp),
        radio('scoring', 'difficulty', t.rules.difficulty, t.rules.difficultyHelp)),
      line('standings',
        h('div', { class: 'with' },
          h('label', { class: 'check' },
            h('input', { type: 'checkbox', id: 'set-standings', disabled: off('standings'), checked: r.standings, onchange: (e: Event) => set({ standings: (e.target as HTMLInputElement).checked }) }),
            h('span', {}, t.rules.standings, h('small', {}, t.rules.standingsHelp[r.reveal]))),
          h('select', {
            id: 'set-board', 'aria-label': t.rules.standingsWhere, ...blocked(r.reveal === 'now' ? '' : t.rules.boardLocked), ...(off('board') && { disabled: true }),
            onchange: (e: Event) => set({ board: (e.target as HTMLSelectElement).value as Rules['board'] }),
          }, (['side', 'full'] as const).map((place) => h('option', { value: place, selected: place === boardOf(r) }, t.rules.board[place])))))),
    h('fieldset', {}, h('legend', {}, t.rules.language), line('lang',
      select('set-lang', t.rules.language, off('lang'), ['', ...Object.keys(LANGUAGES)].map((code) => [code, langName(code)]), r.lang, (v) => set({ lang: v })),
      h('p', { class: 'why' }, t.rules.languageHelp))));
}
