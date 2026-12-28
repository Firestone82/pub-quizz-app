import { t } from '../shared/i18n';
import { ranking, type Game } from './game';

/**
 * The results as a table for Excel: a player per row, what each of them answered per column.
 * `separator` is the one Excel expects on this computer.
 */
export function resultsCsv(g: Game, title: string, separator: string): string {
  const text = t.admin.export;
  const cell = (value: string | number): string => {
    // Excel would run a name that starts like a formula.
    const s = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /["\r\n;,\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const answers = g.items.map((it) => g.answers[it.q.id] ?? {});
  const rows = ranking(g).map((r) => {
    const given = g.items.map((it, i) => ({ i: answers[i]?.[r.id]?.i, q: it.q }));
    return [r.rank, r.name, r.points, given.filter((a) => a.i === a.q.correct).length,
      ...given.map(({ i, q }) => (i === undefined ? '' : `${i === q.correct ? '✓' : '✗'} ${q.options[i] ?? ''}`))];
  });
  return [
    [title],
    [t.admin.export.place, t.admin.player, t.admin.points, text.right, ...g.items.map((it, i) => `${i + 1}. ${it.q.text}`)],
    ...rows,
    ['', text.answer, '', '', ...g.items.map((it) => it.q.options[it.q.correct] ?? '')],
  ].map((row) => row.map(cell).join(separator)).join('\r\n') + '\r\n';
}

/** Excel splits by semicolons where the decimal sign is a comma. The browser knows the language of the computer. */
export function separatorFor(languages = ''): string {
  try {
    return new Intl.NumberFormat(languages.split(/[,;]/)[0] || 'en').format(1.5).includes(',') ? ';' : ',';
  } catch {
    return ',';
  }
}
