import writeExcel, { type Cell, type CellObject, type Row, type Sheet } from 'write-excel-file/universal-single-thread';
import { t } from '../shared/i18n';
import { LETTERS } from '../shared/quiz';
import { dateOf, questionsOf, ranked, statsOf, type Report, type ReportAnswer, type ReportQuestion } from '../shared/report';

type Value = string | number | null;
const seconds = (ms: number | null): number | null => (ms === null ? null : Math.round(ms / 100) / 10);
const share = (v: number): number => Math.round(v * 1000) / 1000;
const roundOf = (r: Report, q: ReportQuestion): string => r.rounds.find((x) => x.id === q.roundId)?.title ?? '';
const optionOf = (q: { options: string[] }, i: number | undefined): string => (i === undefined ? '' : q.options[i] ?? '');
const verdict = (q: ReportQuestion, a: ReportAnswer | undefined): string => (!a ? t.results.none : a.i === q.correct ? t.results.right : t.results.wrong);
const before = (q: ReportQuestion, a: ReportAnswer | undefined): string => (a?.was ?? []).map((i) => optionOf(q, i)).join(' → ');

// ---------- the tables, a header first ----------
function rankingTable(r: Report): Value[][] {
  const x = t.results;
  return [
    [x.place, x.player, x.points, x.right, x.wrong, x.none, x.success, x.averageS, x.bestS, ...r.rounds.map((round) => round.title)],
    ...ranked(r).map((p) => [p.rank, p.name, p.points, p.right, p.wrong, p.none, share(p.success), seconds(p.average), seconds(p.best),
      ...r.rounds.map((round) => questionsOf(r, round.id).reduce((n, q) => n + (q.answers[p.id]?.points ?? 0), 0))]),
  ];
}

function questionTable(r: Report): Value[][] {
  const x = t.results;
  const most = Math.max(0, ...r.questions.map((q) => q.options.length));
  return [
    [x.no, x.round, x.question, x.correctAnswer, x.right, x.wrong, x.none, x.success, x.averageS, x.bestS, x.bestPlayer, ...[...LETTERS].slice(0, most).map(x.option)],
    ...r.questions.map((q) => {
      const s = statsOf(r, q);
      const votes = q.options.map((o, i) => `${o} (${r.players.filter((p) => q.answers[p.id]?.i === i).length})`);
      return [q.no, roundOf(r, q), q.text, optionOf(q, q.correct), s.right, s.wrong, s.none, share(s.success), seconds(s.average), seconds(s.fastest?.ms ?? null), s.fastest?.name ?? '',
        ...Array.from({ length: most }, (_, i) => votes[i] ?? '')];
    }),
  ];
}

function answerTable(r: Report): Value[][] {
  const x = t.results;
  const players = ranked(r);
  return [
    [x.round, x.no, x.question, x.player, x.answer, x.correctAnswer, x.result, x.timeS, x.points, x.before],
    ...r.questions.flatMap((q) => players.map((p) => {
      const a = q.answers[p.id];
      return [roundOf(r, q), q.no, q.text, p.name, optionOf(q, a?.i), optionOf(q, q.correct), verdict(q, a), seconds(a?.ms ?? null), a?.points ?? 0, before(q, a)];
    })),
  ];
}

// ---------- CSV ----------
export type CsvKind = 'ranking' | 'questions' | 'answers';

/** `separator` is the one Excel expects on this computer. */
export function resultsCsv(r: Report, kind: CsvKind, separator: string): string {
  const cell = (value: Value): string => {
    // Where columns are split by semicolons, the decimal sign is a comma.
    if (typeof value === 'number') return separator === ';' ? String(value).replace('.', ',') : String(value);
    // Excel would run a name that starts like a formula.
    const s = value === null ? '' : /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /["\r\n;,\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const table = kind === 'questions' ? questionTable(r) : kind === 'answers' ? answerTable(r) : rankingTable(r);
  if (kind === 'ranking') {
    // Everything about a player on one row, so the answers follow.
    ranked(r).forEach((p, at) => table[at + 1]?.push(...r.questions.map((q) => {
      const a = q.answers[p.id];
      return a ? `${a.i === q.correct ? '✓' : '✗'} ${optionOf(q, a.i)}` : '';
    })));
    table[0]?.push(...r.questions.map((q) => `${q.no}. ${q.text}`));
  }
  return table.map((row) => row.map(cell).join(separator)).join('\r\n') + '\r\n';
}

/** Excel splits by semicolons where the decimal sign is a comma. The browser knows the language of the computer. */
export function separatorFor(languages = ''): string {
  try {
    return new Intl.NumberFormat(languages.split(/[,;]/)[0] || 'en').format(1.5).includes(',') ? ';' : ',';
  } catch {
    return ',';
  }
}

// ---------- Excel ----------
const HEAD = { fontWeight: 'bold', backgroundColor: '#0F4A30', textColor: '#FFFFFF', wrap: true, alignVertical: 'center' } as const;
const ROUND = { fontWeight: 'bold', fontSize: 14 } as const;
const RIGHT = '#D3F0DF';
const WRONG = '#F9D9DD';
const NONE = '#FDE3BD';
const LINE = { bottomBorderStyle: 'thin', bottomBorderColor: '#D5DDD9' } as const;
/** Excel takes at most this much in a cell. */
const text = (v: string): string => v.slice(0, 32_000);

/** An empty cell keeps its look, but the library allows a format only next to a value. */
const cellOf = (value: Value, { format, ...look }: { format?: string } & Record<string, unknown> = {}): Cell => (value === null || value === '' ? look as CellObject
  : { value: typeof value === 'string' ? text(value) : value, ...look, ...(format && { format }) } as CellObject);
const TIME = { format: '0.0' };
const SHARE = { format: '0%' };

/** Gives a table its header and the formats of its columns. */
const styled = (table: Value[][], formats: Record<number, Record<string, unknown>>): Row[] => table.map((row, y) => row.map((v, i) => cellOf(v, y ? { ...LINE, ...formats[i] }
  // A header stands over its numbers.
  : { ...HEAD, ...(table.some((r) => typeof r[i] === 'number') && { align: 'right' }) })));

/** Columns of the ranking before those of the rounds. */
const GAME_COLUMNS = 9;
const EDGE = { leftBorderStyle: 'thin', leftBorderColor: '#0F4A30' } as const;

function overallSheet(r: Report): Sheet<Blob | ArrayBuffer> {
  const x = t.results;
  // The whole game first, then the same few numbers under the name of every round.
  const game = rankingTable(r).map((row) => row.slice(0, GAME_COLUMNS));
  const [head = [], ...rows] = styled(game, { 1: { fontWeight: 'bold' }, 2: { fontWeight: 'bold' }, 6: SHARE, 7: TIME, 8: TIME });
  const centered = { ...HEAD, align: 'center' };
  const byRound = r.rounds.map((round) => new Map(ranked(r, questionsOf(r, round.id)).map((p) => [p.id, p])));
  const table: Row[] = [
    [cellOf('', HEAD), cellOf('', HEAD), cellOf(x.wholeGame, { ...centered, columnSpan: GAME_COLUMNS - 2 }), ...Array<null>(GAME_COLUMNS - 3).fill(null), ...r.rounds.flatMap((round) => [cellOf(round.title, { ...centered, ...EDGE, leftBorderColor: '#FFFFFF', columnSpan: 3 }), null, null])],
    [...head, ...r.rounds.flatMap(() => [x.points, x.right, x.averageS].map((v, i) => cellOf(v, { ...HEAD, align: 'right', ...(!i && { ...EDGE, leftBorderColor: '#FFFFFF' }) })))],
    ...ranked(r).map((p, at): Row => [...(rows[at] ?? []), ...byRound.flatMap((round) => {
      const s = round.get(p.id);
      return [cellOf(s?.points ?? null, { ...LINE, ...EDGE, fontWeight: 'bold' }), cellOf(s?.right ?? null, LINE), cellOf(seconds(s?.average ?? null), { ...LINE, ...TIME })];
    })]),
  ];
  const names = new Map(r.players.map((p) => [p.id, p.name]));
  const ties: Row[] = r.ties.flatMap((tie) => [[], [cellOf(x.tiebreak, ROUND)], [cellOf(tie.text, { fontWeight: 'bold' })],
    [x.place, x.player, x.answer, x.result, x.timeS].map((v) => cellOf(v, HEAD)),
    ...tie.ids.map((id): Row => {
      const a = tie.answers[id];
      const right = a?.i === tie.correct;
      return [cellOf(tie.winner === id ? 1 : null, LINE), cellOf(names.get(id) ?? '', { ...LINE, fontWeight: 'bold' }), cellOf(optionOf(tie, a?.i), { ...LINE, backgroundColor: !a ? NONE : right ? RIGHT : WRONG }),
        cellOf(!a ? x.none : right ? x.right : x.wrong, LINE), cellOf(seconds(a?.ms ?? null), { ...LINE, ...TIME })];
    })]);
  return {
    sheet: x.sheets.overall, orientation: 'landscape', stickyRowsCount: 5, stickyColumnsCount: 2,
    data: [[cellOf(r.title, { fontWeight: 'bold', fontSize: 18 })], [cellOf(`${dateOf(r.startedAt)}, ${t.players(r.players.length)}, ${t.questions(r.questions.length)}`)], [], ...table, ...ties],
    columns: [{ width: 9 }, { width: 26 }, ...Array.from({ length: 5 }, () => ({ width: 13 })), { width: 16 }, { width: 18 }, ...r.rounds.flatMap(() => [{ width: 10 }, { width: 10 }, { width: 14 }])],
  };
}

/** Every round under the one before it: a player per row, what they answered, when and for how many points per question. */
function roundsSheet(r: Report): Sheet<Blob | ArrayBuffer> {
  const x = t.results;
  const most = Math.max(0, ...r.rounds.map((round) => questionsOf(r, round.id).length));
  const span = (v: string, more: Record<string, unknown>): Cell[] => [cellOf(v, { ...more, columnSpan: 3 }), null, null];
  const data = r.rounds.flatMap((round, at): Row[] => {
    const questions = questionsOf(r, round.id);
    return [
      ...(at ? [[], []] : []),
      [cellOf(round.title, ROUND)],
      [...['', '', ''].map((v) => cellOf(v, HEAD)), ...questions.flatMap((q) => span(`${q.no}. ${q.text}`, { ...HEAD, height: 48 }))],
      [cellOf(null), cellOf(x.correctAnswer, { fontWeight: 'bold' }), cellOf(null), ...questions.flatMap((q) => span(optionOf(q, q.correct), { fontWeight: 'bold', wrap: true }))],
      [x.place, x.player, x.points, ...questions.flatMap(() => [x.answer, x.timeS, x.points])].map((v) => cellOf(v, { ...HEAD, ...(![x.player, x.answer].includes(v) && { align: 'right' }) })),
      ...ranked(r, questions).map((p): Row => [cellOf(p.rank, LINE), cellOf(p.name, { ...LINE, fontWeight: 'bold' }), cellOf(p.points, { ...LINE, fontWeight: 'bold' }),
        ...questions.flatMap((q) => {
          const a = q.answers[p.id];
          const look = { ...LINE, backgroundColor: !a ? NONE : a.i === q.correct ? RIGHT : WRONG };
          return [cellOf(optionOf(q, a?.i), look), cellOf(seconds(a?.ms ?? null), { ...look, ...TIME }), cellOf(a ? a.points : null, look)];
        })]),
    ];
  });
  return {
    sheet: x.sheets.rounds, orientation: 'landscape', stickyColumnsCount: 3, data,
    columns: [{ width: 9 }, { width: 26 }, { width: 9 }, ...Array.from({ length: most }, () => [{ width: 24 }, { width: 9 }, { width: 9 }]).flat()],
  };
}

export async function resultsXlsx(r: Report): Promise<ArrayBuffer> {
  const x = t.results.sheets;
  const questions = questionTable(r);
  const answers = answerTable(r);
  const wrap = { wrap: true };
  const sheets: Sheet<Blob | ArrayBuffer>[] = [
    overallSheet(r), roundsSheet(r),
    { sheet: x.questions, orientation: 'landscape', stickyRowsCount: 1, data: styled(questions, { 2: wrap, 7: SHARE, 8: TIME, 9: TIME }),
      columns: [6, 22, 60, 26, 10, 10, 13, 11, 16, 18, 22, 26, 26, 26, 26, 26, 26].map((width) => ({ width })) },
    { sheet: x.answers, orientation: 'landscape', stickyRowsCount: 1, data: styled(answers, { 7: TIME }),
      columns: [22, 6, 60, 24, 26, 26, 14, 10, 9, 26].map((width) => ({ width })) },
  ];
  // The two plain tables can be filtered right away.
  const filters: Record<number, string> = { 2: refOf(questions), 3: refOf(answers) };
  return writeExcel(sheets, { fontFamily: 'Calibri', fontSize: 11, features: [{ files: { transform: { 'xl/worksheets/sheet{id}.xml': {
    transform: (xml, _options, { sheetIndex }) => (filters[sheetIndex] ? xml.replace('</sheetData>', `</sheetData><autoFilter ref="${filters[sheetIndex]}"/>`) : xml),
  } } } }] }).toArrayBuffer();
}
/** Both tables have at most 26 columns. */
const refOf = (table: Value[][]): string => `A1:${String.fromCharCode(64 + (table[0]?.length ?? 1))}${table.length}`;
