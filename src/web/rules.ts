// The form with the rules of a game: in the settings for one game, in the editor for the defaults of a quiz.
import type { Rules } from '../shared/types';
import { t } from '../shared/i18n';
import { limitOf } from '../shared/quiz';
import { h } from './dom';


/** One line of the form, the rules it changes and their value in words. */
interface Line { keys: (keyof Rules)[]; say: (r: Rules) => string }
const LINES = {
  scoring: { keys: ['scoring'], say: (r) => (t.rules.say[r.scoring]) },
  time: { keys: ['timed', 'limit'], say: (r) => `${r.timed ? t.rules.say.timed : t.rules.say.untimed}, ${t.seconds(r.limit)}` },
  change: { keys: ['change'], say: (r) => (r.change ? t.rules.say.allowed : t.rules.say.forbidden) },
  shuffle: { keys: ['shuffle'], say: (r) => (r.shuffle ? t.rules.say.on : t.rules.say.off) },
  reveal: { keys: ['reveal'], say: (r) => t.rules.say.reveal[r.reveal] },
  auto: { keys: ['auto'], say: (r) => t.rules.say.auto(r.auto) },
  standings: { keys: ['standings'], say: (r) => t.rules.standings[r.standings].toLocaleLowerCase(t.locale) },
  average: { keys: ['average'], say: (r) => t.rules.average[r.average].toLocaleLowerCase(t.locale) },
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
  const check = (key: 'timed' | 'change' | 'shuffle', text: string, help: string): Node => h('label', { class: 'check' },
    h('input', { type: 'checkbox', id: `set-${key}`, disabled: off(key), checked: r[key], onchange: (e: Event) => set({ [key]: (e.target as HTMLInputElement).checked }) }),
    h('span', {}, text, h('small', {}, help)));
  const pick = <K extends 'standings' | 'average'>(key: K, text: string, options: Record<string, string>): Node => h('div', { class: 'pick-one' },
    h('label', { htmlFor: `set-${key}` }, text),
    h('select', { id: `set-${key}`, disabled: off(key), onchange: (e: Event) => set({ [key]: (e.target as HTMLSelectElement).value }) },
      Object.entries(options).map(([value, name]) => h('option', { value, selected: r[key] === value }, name))));
  const speed = r.scoring === 'speed';
  const limits = [...new Set([10, 15, 20, 30, 45, 60, 90, 120, r.limit])].sort((a, b) => a - b);
  const waits = [...new Set([0, 2, 3, 5, 10, 15, 20, 30, r.auto])].sort((a, b) => a - b);
  return h('div', { class: 'rules' },
    h('fieldset', {}, h('legend', {}, t.rules.points), line('scoring',
      radio('scoring', 'correct', t.rules.correct, t.rules.correctHelp),
      radio('scoring', 'speed', t.rules.speed, t.rules.speedHelp))),
    h('fieldset', {}, h('legend', {}, t.rules.time), line('time',
      speed ? h('p', {}, t.rules.speedNeedsTime)
        : check('timed', t.rules.timed, t.rules.timedHelp),
      (speed || r.timed) && h('div', { class: 'inline' }, h('label', { htmlFor: 'limit' }, t.rules.lockAfter),
        h('select', { id: 'limit', disabled: off('limit'), onchange: (e: Event) => set({ limit: Number((e.target as HTMLSelectElement).value) }) },
          limits.map((s) => h('option', { value: String(s), selected: r.limit === s }, t.forSeconds(s))))))),
    h('fieldset', {}, h('legend', {}, t.rules.answers),
      line('change', check('change', t.rules.change, speed ? t.rules.changeSpeedHelp : t.rules.changeHelp)),
      line('shuffle', check('shuffle', t.rules.shuffle, t.rules.shuffleHelp))),
    h('fieldset', {}, h('legend', {}, t.rules.reveal), line('reveal',
      radio('reveal', 'end', t.rules.end, t.rules.endHelp),
      radio('reveal', 'round', t.rules.round, t.rules.roundHelp),
      radio('reveal', 'now', t.rules.now, t.rules.nowHelp)),
      line('auto', h('div', { class: 'pick-one' }, h('label', { htmlFor: 'set-auto' }, t.rules.auto),
        h('select', { id: 'set-auto', disabled: off('auto'), onchange: (e: Event) => set({ auto: Number((e.target as HTMLSelectElement).value) }) },
          waits.map((s) => h('option', { value: String(s), selected: r.auto === s }, s ? t.rules.autoAfter(s) : t.rules.onClick)))),
      !!r.auto && h('p', { class: 'why' }, r.reveal !== 'now' ? t.rules.autoReview
        : limitOf(r) ? t.rules.autoLocked : t.rules.autoUntimed))),
    h('fieldset', { class: 'wide' }, h('legend', {}, t.rules.score),
      h('p', { class: 'muted' }, t.rules.scoreHelp),
      h('div', { class: 'two-lines' }, line('standings', pick('standings', t.rules.ranking, t.rules.standings)), line('average', pick('average', t.rules.averageScore, t.rules.average)))));
}
