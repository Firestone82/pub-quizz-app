import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import * as g from '../src/server/game';
import { resultsCsv, resultsXlsx, separatorFor } from '../src/server/results';
import { Store } from '../src/server/store';
import { resultsPdf } from '../src/shared/pdf';
import { placesByRound, questionsOf, ranked, statsOf, summary } from '../src/shared/report';
import type { Question, Quiz, Rules } from '../src/shared/types';

const q = (id: string, correct = 0): Question => ({ id, text: `Q ${id}`, options: ['a', 'b', 'c', 'd'], correct });
const quiz: Quiz = { title: 'T', rev: 0, rounds: [
  { id: 'r1', title: 'One', kind: 'main', questions: [q('q1'), q('q2', 1)] },
  { id: 'r2', title: 'Two', kind: 'main', questions: [q('q3', 2)] },
  { id: 'rt', title: 'Tie', kind: 'tiebreak', questions: [q('t1', 3), q('t2', 0)] },
] };

function begin(names: string[], over: Partial<Rules> = {}): g.Game {
  const game = g.newGame();
  for (const n of names) g.join(game, n, n, () => false);
  assert.ok(g.start(game, quiz, { ...g.DEFAULT_SETTINGS, ...over, roundIds: ['r1', 'r2'] }, Math.random, 1000));
  return game;
}
const openNext = (game: g.Game, now: number): void => { do g.next(game, quiz, now); while (game.phase !== 'question'); };
const report = (game: g.Game): ReturnType<typeof g.report> => g.report(game, 'T', 5000);

/** Ann 3 points, Bob 1, the third one answers nothing. */
function played(names = ['Ann', 'Bob', 'Cid'], over: Partial<Rules> = {}): g.Game {
  const [ann = '', bob = ''] = names;
  const game = begin(names, over);
  openNext(game, 0);
  g.answer(game, ann, 'q1', 1, 1000);
  g.answer(game, ann, 'q1', 0, 2500);
  g.answer(game, bob, 'q1', 1, 4000);
  openNext(game, 10_000);
  g.answer(game, ann, 'q2', 1, 11_000);
  g.answer(game, bob, 'q2', 1, 10_500);
  openNext(game, 20_000);
  g.answer(game, ann, 'q3', 2, 26_000);
  g.finish(game, 'answers');
  return game;
}
function whole(): g.Game {
  const game = begin(['Ann', 'Bob']);
  for (let i = 0; i < 3; i++) {
    openNext(game, i * 10_000);
    const id = g.current(game)?.q;
    for (const n of ['Ann', 'Bob']) g.answer(game, n, id?.id ?? '', id?.correct ?? 0, i * 10_000 + 1000);
  }
  while (game.phase !== 'final') g.next(game, quiz, 40_000);
  return game;
}

test('the report has the answers with their times, changes and points', () => {
  const game = played();
  const r = report(game);
  // The last question was still open when the game was ended.
  assert.deepEqual(r.questions.map((x) => [x.no, x.id, x.roundId]), [[1, 'q1', 'r1'], [2, 'q2', 'r1']]);
  assert.deepEqual(r.questions[0]?.answers, { Ann: { i: 0, ms: 2500, was: [1], points: 1 }, Bob: { i: 1, ms: 4000, points: 0 } });
  assert.deepEqual(ranked(r).map((p) => [p.rank, p.name, p.points, p.right, p.wrong, p.none, p.average, p.best]),
    [[1, 'Ann', 2, 2, 0, 0, 1750, 1000], [2, 'Bob', 1, 1, 1, 0, 2250, 500], [3, 'Cid', 0, 0, 0, 2, null, null]]);
  const [first, second] = r.questions;
  assert.ok(first && second);
  assert.deepEqual(statsOf(r, first), { right: 1, wrong: 1, none: 1, success: 1 / 3, average: 3250, fastest: { name: 'Ann', ms: 2500 } });
  assert.deepEqual(statsOf(r, second).fastest, { name: 'Bob', ms: 500 });
  const s = summary(r);
  assert.deepEqual([s.hardest?.q.id, s.fastest?.name, s.streak], ['q1', 'Bob', { names: ['Ann'], length: 2 }]);
});

test('the ranking is the same as on the presentation', () => {
  for (const scoring of ['correct', 'question', 'speed', 'difficulty'] as const) {
    const game = played(undefined, { scoring, change: true });
    assert.deepEqual(ranked(report(game)).map(({ id, name, points, rank }) => ({ id, name, points, rank })), g.ranking(game), scoring);
  }
});

test('during the game only closed questions are in the report', () => {
  const game = begin(['Ann']);
  assert.equal(report(game).questions.length, 0);
  openNext(game, 0);
  g.answer(game, 'Ann', 'q1', 0, 1);
  assert.equal(report(game).questions.length, 0, 'the question is still open');
  g.next(game, quiz, 5);
  assert.deepEqual([report(game).questions.length, report(game).total], [1, 3]);
});

test('places after rounds and results of one round', () => {
  const r = report(whole());
  assert.deepEqual(questionsOf(r, 'r2').map((x) => x.id), ['q3']);
  assert.deepEqual(placesByRound(r).map((m) => [...m.values()]), [[1, 1], [1, 1]]);
});

test('a tiebreak stays in the results and decides the first place', () => {
  const game = whole();
  assert.ok(g.startTie(game, quiz, 50_000));
  g.answer(game, 'Ann', 't1', 3, 53_000);
  g.answer(game, 'Bob', 't1', 3, 52_000);
  g.tick(game, () => true, 53_000);
  g.next(game, quiz, 54_000);
  assert.deepEqual([game.phase, game.tie], ['final', null]);
  // A phone that comes back under another id takes its answers along.
  g.join(game, 'new', 'Bob', () => false);
  const r = report(game);
  assert.deepEqual(r.ties.map((x) => [x.text, x.winner, x.answers]), [['Q t1', 'new', { Ann: { i: 3, ms: 3000 }, new: { i: 3, ms: 2000 } }]]);
  assert.deepEqual(ranked(r).map((p) => [p.rank, p.name]), [[1, 'Bob'], [2, 'Ann']]);
  assert.deepEqual(ranked(r, questionsOf(r, 'r1')).map((p) => p.rank), [1, 1], 'it says nothing about a round');
  g.removePlayer(game, 'new');
  assert.deepEqual(report(game).ties.map((x) => [x.ids, x.winner]), [[['Ann'], null]]);
});

test('finished games are kept and a new game does not touch them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-'));
  const store = new Store(dir);
  assert.deepEqual(store.results(), []);
  const game = whole();
  store.keepResult(game, 'T', 7000);
  g.renamePlayer(game, 'Ann', 'Anna', () => true);
  g.join(game, 'late', 'Late', () => false);
  store.keepResult(game, 'T', 9000);
  const r = store.result('1000');
  assert.deepEqual([r?.endedAt, r?.players.map((p) => p.name)], [7000, ['Anna', 'Bob']], 'who comes after the end waits for the next game');
  for (const id of ['Ann', 'Bob', 'late']) g.removePlayer(game, id);
  store.keepResult(game, 'T', 9500);
  assert.equal(new Store(dir).result('1000')?.players.length, 2);
  assert.deepEqual(store.results(), [{ id: '1000', title: 'T', startedAt: 1000, live: false, players: 2, winners: ['Anna', 'Bob'] }]);
  assert.equal(store.result('../config'), null);
  assert.ok(!store.removeResult('../config') && store.removeResult('1000') && !store.removeResult('1000'));
  assert.deepEqual(store.results(), []);
  assert.ok(fs.existsSync(path.join(dir, 'deleted', 'results-1000.json')));
});

test('CSV tables open in Excel and cannot run a formula', () => {
  const r = report(played(['Ann', '=1+1', 'Eve; "E"']));
  assert.deepEqual(resultsCsv(r, 'ranking', ';').split('\r\n'), [
    'Place;Player;Points;Correct;Wrong;No answer;Success;Average time (s);Fastest correct (s);One;1. Q q1;2. Q q2',
    '1;Ann;2;2;0;0;1;1,8;1;2;✓ a;✓ b',
    "2;'=1+1;1;1;1;0;0,5;2,3;0,5;1;✗ b;✓ b",
    '3;"Eve; ""E""";0;0;0;2;0;;;0;;',
    '',
  ]);
  assert.equal(resultsCsv(r, 'questions', ',').split('\r\n')[1], '1,One,Q q1,a,1,1,1,0.333,3.3,2.5,Ann,a (1),b (1),c (0),d (0)');
  const answers = resultsCsv(r, 'answers', ',').split('\r\n');
  assert.equal(answers.length, 1 + 2 * 3 + 1);
  assert.equal(answers[1], 'One,1,Q q1,Ann,a,a,Correct,2.5,1,b');
  assert.deepEqual([separatorFor('cs-CZ,cs;q=0.9'), separatorFor('en-US,en;q=0.9'), separatorFor(), separatorFor('*')], [';', ',', ',', ',']);
});

test('the Excel file has the overall results, rounds, questions and answers', async () => {
  const file = Buffer.from(await resultsXlsx(report(played())));
  const parts = new Map<string, string>();
  // Entries are read through the directory at the end of the zip.
  let at = file.readUInt32LE(file.lastIndexOf('PK\x05\x06') + 16);
  while (file.readUInt32LE(at) === 0x02014b50) {
    const [size, name, extra, note, from] = [file.readUInt32LE(at + 20), file.readUInt16LE(at + 28), file.readUInt16LE(at + 30), file.readUInt16LE(at + 32), file.readUInt32LE(at + 42)];
    const start = from + 30 + file.readUInt16LE(from + 26) + file.readUInt16LE(from + 28);
    const body = file.subarray(start, start + size);
    parts.set(file.toString('utf8', at + 46, at + 46 + name), (file.readUInt16LE(at + 10) ? zlib.inflateRawSync(body) : body).toString('utf8'));
    at += 46 + name + extra + note;
  }
  assert.deepEqual([...(parts.get('xl/workbook.xml') ?? '').matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]), ['Overall', 'Rounds', 'Questions', 'All answers']);
  const overall = parts.get('xl/worksheets/sheet1.xml') ?? '';
  assert.ok(overall.includes('<mergeCell ref="C4:I4"/>') && overall.includes('<mergeCell ref="J4:L4"/>'), 'the game and each round have a header over their columns');
  assert.ok([...parts.values()].some((xml) => xml.includes('<autoFilter ref="A1:J7"/>')), 'two questions, three players and a header');
});

test('the PDF holds any name', async () => {
  const drawn: string[] = [];
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const pdf = await resultsPdf(report(played(['Žluťoučký kůň', 'Pivaři 🍺', 'Команда А'])), (text) => { drawn.push(text); return { data: pixel, width: 1 }; });
  assert.equal(Buffer.from(pdf.subarray(0, 5)).toString(), '%PDF-');
  assert.ok(drawn.includes('Команда А') && drawn.includes('🍺'));
  assert.ok(drawn.every((x) => !/[a-zěščřžýáíéúůťďň]/i.test(x)), 'only what the fonts lack is a picture');
});
