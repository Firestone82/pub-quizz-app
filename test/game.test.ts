import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question, Quiz, Settings } from '../src/shared/types';
import { cleanQuiz } from '../src/shared/quiz';
import { LANGUAGES } from '../src/shared/i18n';
import * as g from '../src/server/game';

const q = (id: string, correct = 0): Question => ({ id, text: `Q ${id}`, options: ['a', 'b', 'c', 'd'], correct });
const quiz: Quiz = {
  title: 'T', rev: 0, rounds: [
    { id: 'r1', title: 'One', kind: 'main', questions: [{ ...q('q1'), note: 'secret note', image: 'answer.png' }, q('q2', 1)] },
    { id: 'r2', title: 'Two', kind: 'main', questions: [q('q3', 2), { ...q('broken'), options: ['a', '', 'c', 'd'] }] },
    { id: 'rt', title: 'Tie', kind: 'tiebreak', questions: [q('t1', 3), q('t2', 0)] },
    { id: 'rx', title: 'Extra', kind: 'extra', questions: [q('x1', 1)] },
  ],
};
const settings: Settings = { reveal: 'end', auto: 0, readyCheck: false, ready: 0, lead: 0, scoring: 'correct', timed: false, limit: 20, change: true, letters: false, shuffle: false, standings: true, board: 'side', lang: '', roundIds: ['r1', 'r2'] };
const look = { qr: true, motion: true, lang: 'en', theme: 'forest', mode: 'dark' } as const;
const all = (): boolean => true;
const none = (): boolean => false;

function begin(over: Partial<Settings> = {}, names = ['Ann', 'Bob']): g.Game {
  const game = g.newGame();
  for (const n of names) g.join(game, n, n, none);
  assert.ok(g.start(game, quiz, { ...settings, ...over }));
  return game;
}
const view = (game: g.Game): ReturnType<typeof g.adminView> => g.adminView(game, quiz, all, () => 12);
const step = (game: g.Game, n = 1, now = 0): void => { for (let i = 0; i < n; i++) g.next(game, quiz, now); };
const finish = (game: g.Game): void => { for (let i = 0; i < 99 && game.phase !== 'final'; i++) step(game); };

test('a phone gets the name of the quiz before the game, and nobody else\'s name', () => {
  const game = g.newGame();
  for (const n of ['Ann', 'Bob']) g.join(game, n, n, none);
  const phone = g.phoneView(game, 'Ann', 'T');
  assert.equal(phone.title, 'T');
  assert.ok(!JSON.stringify(phone).includes('Bob'));
  assert.ok(g.start(game, quiz, settings));
  assert.equal(g.phoneView(game, 'Ann', 'T').title, undefined);
});

test('plays through and reveals answers only in the final walkthrough', () => {
  const game = begin();
  assert.equal(game.items.length, 3, 'the unfinished question is skipped');
  const seen: string[] = [];
  for (let i = 0; i < 40 && game.phase !== 'final'; i++) {
    seen.push(game.phase);
    const shown = game.phase === 'review' && game.review.shown;
    const phone = JSON.stringify(g.phoneView(game, 'Ann'));
    assert.equal(phone.includes('"correct"'), shown, `phone leak in ${game.phase}`);
    const tv = JSON.stringify(g.tvView(game, quiz, settings, all, look));
    assert.equal(tv.includes('"correct":'), shown, `presentation leak in ${game.phase}`);
    assert.ok(!tv.includes('secret note') && !phone.includes('secret note'));
    if (game.phase === 'question') {
      const item = g.current(game);
      assert.ok(item);
      assert.equal(g.phoneView(game, 'Ann').points, 0, 'the points wait for the answers');
      g.answer(game, 'Ann', item.q.id, item.q.correct, 5);
      g.answer(game, 'Bob', item.q.id, 0, 5);
    }
    step(game);
  }
  assert.deepEqual(seen, ['round', 'question', 'question', 'round', 'question', 'reviewIntro', ...Array<string>(6).fill('review')]);
  assert.deepEqual(g.ranking(game).map((r) => [r.name, r.points, r.rank]), [['Ann', 3, 1], ['Bob', 1, 2]]);
});

test('an answer may be changed until the question closes', () => {
  const game = begin();
  step(game);
  assert.ok(g.answer(game, 'Ann', 'q1', 2, 1));
  assert.ok(g.answer(game, 'Ann', 'q1', 0, 2));
  assert.equal(game.answers.q1?.Ann?.i, 0);
  step(game);
  assert.equal(g.answer(game, 'Ann', 'q1', 1, 3), false, 'late answer to the previous question');
  assert.equal(g.answer(game, 'nobody', 'q2', 1, 3), false);
  assert.equal(g.answer(game, 'Ann', 'q2', 7, 3), false);
});

test('back reopens the previous question and keeps its answers', () => {
  const game = begin();
  step(game);
  g.answer(game, 'Ann', 'q1', 0, 1);
  step(game);
  assert.ok(g.canBack(game));
  g.back(game, 9);
  assert.equal(g.current(game)?.q.id, 'q1');
  assert.equal(g.phoneView(game, 'Ann').mine, 0);
  assert.equal(g.canBack(game), false);
});

test('immediate reveal shows the answer after each question', () => {
  const game = begin({ reveal: 'now' });
  step(game);
  g.answer(game, 'Ann', 'q1', 0, 1);
  step(game);
  assert.equal(game.phase, 'reveal');
  const v = g.phoneView(game, 'Ann');
  assert.equal(v.question?.correct, 0);
  assert.equal(v.points, 1);
  assert.equal(g.canBack(game), false, 'a question whose answer was shown must not reopen');
  finish(game);
});

test('speed scoring needs a limit, locks answers and rewards speed', () => {
  const game = begin({ scoring: 'speed', change: false, roundIds: ['r1'] });
  assert.equal(game.settings.limit, 20);
  step(game, 1, 1000);
  assert.ok(g.answer(game, 'Ann', 'q1', 0, 1000));
  assert.equal(g.answer(game, 'Ann', 'q1', 1, 2000), false);
  assert.equal(g.tick(game, all, 2000), false, 'Bob is still thinking');
  assert.ok(g.answer(game, 'Bob', 'q1', 0, 11000));
  assert.ok(g.tick(game, all, 11000));
  assert.equal(game.phase, 'locked');
  assert.deepEqual(g.ranking(game).map((r) => r.points), [1000, 750]);
});

test('time limit closes the question', () => {
  const game = begin({ timed: true, limit: 10 });
  step(game, 1, 1000);
  assert.equal(g.deadline(game), 11000);
  assert.equal(g.tick(game, none, 10999), false);
  assert.ok(g.tick(game, none, 11000));
  assert.equal(g.answer(game, 'Ann', 'q1', 0, 11001), false);
});

test('with a time limit answers lock first and only then the game moves on', () => {
  for (const reveal of ['end', 'now'] as const) {
    const game = begin({ timed: true, limit: 10, reveal });
    step(game, 1, 1000);
    assert.deepEqual(g.phoneView(game, 'Ann').clock, { end: 11000, span: 10000 });
    assert.ok(g.extend(game, 5));
    assert.deepEqual(view(game).clock, { end: 16000, span: 15000 });
    assert.equal(g.tick(game, all, 15999), false);
    step(game, 1, 12000);
    assert.equal(game.phase, 'locked');
    assert.equal(g.answer(game, 'Ann', 'q1', 0, 12001), false);
    assert.equal(g.extend(game, 5), false);
    g.back(game, 13000);
    assert.equal(game.phase, 'question', 'an accidental lock can be taken back');
    assert.equal(g.deadline(game), 23000);
    step(game, 2, 14000);
    assert.equal(game.phase, reveal === 'now' ? 'reveal' : 'question');
  }
});

test('a skipped round takes its unanswered questions out of the score', () => {
  const game = begin();
  step(game);
  g.answer(game, 'Ann', 'q1', 0, 1);
  step(game);
  g.answer(game, 'Ann', 'q2', 1, 1);
  assert.ok(g.skipRound(game));
  assert.equal(game.phase, 'round');
  assert.deepEqual(game.items.map((it) => [it.q.id, it.no, it.of]), [['q1', 1, 1], ['q3', 1, 1]]);
  assert.deepEqual(g.phoneView(game, 'Ann').place, { round: 'Two', no: 1, of: 1, total: 2, totalOf: 2, roundNo: 2, roundOf: 2 });
  assert.ok(g.skipRound(game));
  assert.equal(game.phase, 'reviewIntro');
  finish(game);
  assert.equal(view(game).maxPoints, 1);
  assert.equal(g.skipRound(game), false);
});

test('skipping everything returns to the lobby', () => {
  const game = begin();
  g.skipRound(game);
  g.skipRound(game);
  assert.equal(game.phase, 'lobby');
  assert.equal(game.players.length, 2);
});

test('the game can end early with the answers or straight with the ranking', () => {
  for (const to of ['answers', 'results'] as const) {
    const game = begin();
    step(game);
    g.answer(game, 'Ann', 'q1', 0, 1);
    step(game);
    assert.ok(g.finish(game, to));
    assert.equal(game.phase, to === 'answers' ? 'reviewIntro' : 'final');
    assert.equal(game.items.length, 1);
    if (to === 'answers') { step(game); assert.ok(g.finish(game, 'results')); assert.equal(game.phase, 'final'); }
    assert.equal(g.finish(game, 'results'), false);
  }
});

test('questions may have two to six options', () => {
  const rounds: Quiz['rounds'] = [{ id: 'r', title: '', kind: 'main', questions: [
    { id: 'two', text: 'Q', options: ['yes', 'no'], correct: 1 }, { id: 'six', text: 'Q', options: ['1', '2', '3', '4', '5', '6'], correct: 5 },
  ] }];
  const game = g.newGame();
  g.join(game, 'Ann', 'Ann', none);
  assert.ok(g.start(game, { ...quiz, rounds }, { ...settings, shuffle: true, roundIds: ['r'] }));
  step(game);
  assert.equal(game.items[0]?.q.options[game.items[0].q.correct], 'no');
  assert.equal(g.answer(game, 'Ann', 'two', 2, 1), false);
  assert.ok(g.answer(game, 'Ann', 'two', 1, 1));
  step(game);
  assert.ok(g.answer(game, 'Ann', 'six', 5, 1));
  assert.equal(g.answer(game, 'Ann', 'six', 6, 1), false);
  assert.equal(g.answer(game, 'Ann', 'six', 1.5, 1), false);
});

test('running standings can be hidden from the presentation', () => {
  const game = begin({ reveal: 'now' });
  step(game, 2);
  assert.ok(g.tvView(game, quiz, settings, all, look).ranking);
  g.setRules(game, { ...game.settings, standings: false }, 0);
  assert.equal(g.tvView(game, quiz, settings, all, look).ranking, undefined);
});

test('tie for the first place is settled by the fastest correct answer', () => {
  const game = begin({ roundIds: ['r1'] }, ['Ann', 'Bob', 'Cid']);
  step(game);
  for (const n of ['Ann', 'Bob']) g.answer(game, n, 'q1', 0, 1);
  finish(game);
  assert.deepEqual(g.ranking(game).map((r) => r.rank), [1, 1, 3]);
  assert.deepEqual(view(game).tie?.names, ['Ann', 'Bob']);
  assert.ok(g.startTie(game, quiz, 0));
  assert.equal(g.answer(game, 'Cid', 't1', 3, 1), false, 'only tied players take part');
  g.answer(game, 'Ann', 't1', 0, 1);
  g.answer(game, 'Bob', 't1', 1, 2);
  assert.ok(g.tick(game, all, 3));
  assert.equal(game.tie?.winner, null);
  step(game);
  assert.equal(game.tie?.item.q.id, 't2');
  g.answer(game, 'Ann', 't2', 0, 500);
  g.answer(game, 'Bob', 't2', 0, 400);
  g.tick(game, all, 500);
  step(game);
  assert.equal(game.phase, 'final');
  assert.deepEqual(g.ranking(game).map((r) => [r.name, r.rank]), [['Bob', 1], ['Ann', 2], ['Cid', 3]]);
  assert.equal(view(game).tie, undefined);
});

test('a round added after the final keeps the points and reviews only new questions', () => {
  const game = begin({ roundIds: ['r1'] });
  step(game);
  g.answer(game, 'Ann', 'q1', 0, 1);
  finish(game);
  assert.ok(g.addRounds(game, quiz, ['rx']));
  assert.equal(g.addRounds(game, quiz, ['r1']), false);
  step(game);
  g.answer(game, 'Ann', 'x1', 1, 1);
  step(game, 2);
  assert.equal(game.phase, 'review');
  assert.equal(game.review.index, 2);
  step(game, 2);
  assert.equal(game.phase, 'final');
  assert.equal(g.ranking(game)[0]?.points, 2);
});

test('seats: names are unique and a lost phone gets its seat back by name', () => {
  const game = begin();
  step(game);
  g.answer(game, 'Ann', 'q1', 0, 1);
  const refused = g.join(game, 'new', 'ann', all);
  const inCzech = g.join(game, 'new', 'ann', all, false, LANGUAGES.cs?.server);
  assert.ok('error' in inCzech && 'error' in refused && inCzech.error !== refused.error, 'phones are refused in the language of the quiz');
  assert.ok('error' in refused && refused.taken);
  assert.ok('player' in g.join(game, 'new', 'ann', none));
  assert.equal(game.players.length, 2);
  assert.equal(game.answers.q1?.new?.i, 0);
  g.removePlayer(game, 'new');
  assert.deepEqual(game.players.map((p) => p.name), ['Bob']);
  assert.equal(game.answers.q1?.new, undefined);
});

test('a seat in use can be taken over on purpose', () => {
  const game = begin();
  const result = g.join(game, 'new', 'Ann', all, true);
  assert.ok('player' in result);
  assert.equal(result.replaced, 'Ann');
  assert.deepEqual(game.players.map((p) => p.id), ['new', 'Bob']);
});

test('the control panel sees notes, picks and points at once, the presentation no file names', () => {
  const game = begin();
  step(game);
  g.answer(game, 'Bob', 'q1', 0, 1);
  const v = view(game);
  assert.equal(v.question?.note, 'secret note');
  assert.deepEqual(v.players.map((p) => [p.name, p.answer, p.points, p.rank, p.ping]), [['Bob', 0, 1, 1, 12], ['Ann', undefined, 0, 2, 12]]);
  assert.equal(v.upcoming, 'Q q2');
  const tv = g.tvView(game, quiz, settings, all, look);
  assert.deepEqual([tv.question?.image, tv.answered, tv.answering], [true, 1, 2]);
  assert.ok(!JSON.stringify(tv).includes('answer.png'));
});

test('shuffling moves the correct answer along and respects questions that opt out', () => {
  const fixed: Quiz = { ...quiz, rounds: [{ id: 'r', title: '', kind: 'main', questions: [{ ...q('s1', 2), options: ['1', '2', '3', '4'] }, { ...q('s2', 2), keepOrder: true }] }] };
  const game = g.newGame();
  assert.ok(g.start(game, fixed, { ...settings, shuffle: true, roundIds: ['r'] }, () => 0));
  const [one, two] = game.items;
  assert.notDeepEqual(one?.q.options, ['1', '2', '3', '4']);
  assert.deepEqual([...(one?.q.options ?? [])].sort(), ['1', '2', '3', '4']);
  assert.equal(one?.q.options[one.q.correct], '3');
  assert.deepEqual(two?.q.options, ['a', 'b', 'c', 'd']);
  assert.equal(two?.q.correct, 2);
  assert.equal(fixed.rounds[0]?.questions[0]?.correct, 2, 'the quiz itself stays as it was');
});

test('edits during the game do not touch running questions', () => {
  const live = structuredClone(quiz);
  const game = g.newGame();
  g.join(game, 'Ann', 'Ann', none);
  g.start(game, live, settings);
  const first = live.rounds[0]?.questions[0];
  assert.ok(first);
  first.correct = 3;
  assert.equal(game.items[0]?.q.correct, 0);
});

test('cleanQuiz repairs broken data and drops unsafe values', () => {
  let n = 0;
  const out = cleanQuiz({
    rounds: [{ id: 'a', kind: 'odd', questions: [
      { id: 'a', text: 5, options: ['x'], correct: 9, image: '../secret.png', audio: 'song.mp3', audioStart: 12.34, sources: [{ label: 'l', url: 'javascript:alert(1)' }] },
    ] }, null],
  }, () => `new${n++}`);
  const got = out.rounds[0]?.questions[0];
  assert.deepEqual(got, { id: 'new0', text: '', options: ['x', ''], correct: 0, audio: 'song.mp3', audioStart: 12.3 });
  assert.equal(out.rounds[0]?.kind, 'main');
  assert.equal(out.title, 'Quiz');
  assert.equal(out.rounds.length, 2);
});

test('rules can change while the game is running', () => {
  const game = begin({ roundIds: ['r1', 'r2'] });
  const change = (over: Partial<Settings>, now = 0): void => g.setRules(game, { ...game.settings, ...over }, now);
  const total = game.items.length;
  g.next(game, quiz, 0);
  const first = g.current(game)?.q;
  assert.ok(first);
  g.answer(game, 'Ann', first.id, first.correct, 5000);

  // The whole new time runs from the moment of the change.
  change({ timed: true, limit: 10 }, 60_000);
  assert.equal(g.tick(game, all, 69_000), false);
  assert.equal(g.tick(game, all, 70_001), true);
  assert.equal(game.phase, 'locked');

  // From the second question on answers are shown at once, so the walkthrough has only the first one.
  change({ timed: false });
  g.next(game, quiz, 71_000);
  change({ reveal: 'now' });
  while ((game.phase as string) !== 'reviewIntro') {
    if ((game.phase as string) === 'reveal') assert.equal(g.canBack(game), false);
    g.next(game, quiz, 80_000);
  }
  assert.equal(game.items.filter((it) => it.seen).length, total - 1);
  g.next(game, quiz, 0);
  assert.equal(game.review.index, 0);
  g.next(game, quiz, 0);
  assert.equal(g.adminView(game, quiz, all, () => 1).last, true);
  g.next(game, quiz, 0);
  assert.equal(game.phase, 'final');

  // Points follow the scoring in force; time added later does not matter for them.
  assert.equal(g.ranking(game)[0]?.points, 1);
  change({ scoring: 'speed' });
  assert.equal(g.ranking(game)[0]?.points, 750);
});

test('an answered question is never opened again once its answer has been seen', () => {
  const game = begin({ reveal: 'now' });
  step(game, 3);
  assert.equal(game.phase, 'question');
  g.setRules(game, { ...game.settings, reveal: 'end' }, 0);
  assert.equal(g.canBack(game), false);
});

test('shuffling switched during the game leaves answered questions alone', () => {
  const game = begin();
  step(game);
  const order = (): string[] => game.items.map((it) => it.q.options.join(''));
  const before = order();
  g.setRules(game, { ...game.settings, shuffle: true }, 0, () => 0);
  assert.equal(order()[0], before[0]);
  assert.ok(order().slice(1).every((o, i) => o !== before[i + 1]));
  for (const it of game.items) assert.equal(it.q.options[it.q.correct], it.plain?.options[it.plain.correct]);
  g.setRules(game, { ...game.settings, shuffle: false }, 0);
  assert.deepEqual(order(), before);
});

test('an answer changed in a game for speed counts from the change', () => {
  const game = begin({ scoring: 'speed', change: true, roundIds: ['r1'] });
  step(game, 1, 0);
  assert.ok(g.answer(game, 'Ann', 'q1', 0, 0));
  assert.ok(g.answer(game, 'Ann', 'q1', 0, 10_000), 'the same option again is no change');
  assert.ok(g.answer(game, 'Bob', 'q1', 1, 0));
  assert.ok(g.answer(game, 'Bob', 'q1', 0, 10_000));
  assert.deepEqual(g.ranking(game).map((r) => [r.name, r.points]), [['Ann', 1000], ['Bob', 750]]);
  assert.equal(g.tick(game, all, 11_000), false, 'answers can still change, so the clock runs on');
  const strict = begin({ change: false });
  step(strict, 1, 0);
  assert.ok(g.answer(strict, 'Ann', 'q1', 1, 0));
  assert.equal(g.answer(strict, 'Ann', 'q1', 0, 1), false);
});

test('a paused countdown stands still, for the answers too', () => {
  const game = begin({ scoring: 'speed', change: false, roundIds: ['r1'] });
  assert.equal(g.pause(game, 0), false);
  step(game, 1, 0);
  assert.ok(g.pause(game, 5000));
  assert.deepEqual(view(game).clock, { end: 20_000, span: 20_000, left: 15_000 });
  assert.equal(g.tick(game, all, 99_000), false);
  assert.ok(g.answer(game, 'Ann', 'q1', 0, 90_000));
  assert.ok(g.extend(game, 10));
  assert.ok(g.pause(game, 100_000));
  assert.deepEqual(view(game).clock, { end: 125_000, span: 30_000 });
  assert.equal(g.tick(game, all, 124_999), false);
  assert.ok(g.tick(game, all, 125_000));
  assert.equal(g.ranking(game)[0]?.points, 875);
  const free = begin({ timed: true, limit: 10 });
  step(free, 1, 0);
  g.pause(free, 1000);
  g.setRules(free, { ...free.settings, timed: false }, 5000);
  assert.equal(free.pausedAt, null);
});

test('the score of a round is shown after its last answer', () => {
  for (const reveal of ['round'] as const) {
    const game = begin({ reveal });
    const tv = (): ReturnType<typeof g.tvView> => g.tvView(game, quiz, settings, all, look);
    const scores: string[] = [];
    for (let i = 0; i < 99 && game.phase !== 'final'; i++) {
      const item = game.phase === 'question' ? g.current(game) : undefined;
      if (item) g.answer(game, 'Ann', item.q.id, item.q.correct, 0);
      if (game.phase === 'reveal' || game.phase === 'review') { assert.equal(tv().ranking, undefined); }
      if ((game.phase as string) === 'score') {
        const v = tv();
        scores.push(v.place?.round ?? '');
        assert.ok(v.ranking);
        const phone = g.phoneView(game, 'Ann');
        assert.deepEqual([phone.place?.round, phone.points], [v.place?.round, v.ranking.find((r) => r.id === 'Ann')?.points], 'phones know the points of the round');
        // Back returns to the answer and forward to the score again.
        g.back(game, 0);
        assert.ok(['reveal', 'review'].includes(game.phase));
        step(game);
        assert.equal(game.phase, 'score');
      }
      step(game);
    }
    assert.equal(scores.length, 1, `${reveal}: the last round goes straight to the results`);
  }
  for (const over of [{ reveal: 'now' }, { reveal: 'end', board: 'full' }, { reveal: 'now', standings: false, board: 'full' }] as const) {
    const quietly = begin(over);
    while (quietly.phase !== 'final') { assert.notEqual(quietly.phase, 'score'); step(quietly); }
  }
});

test('the game can be ended from the score of a round', () => {
  const game = begin({ reveal: 'round' });
  while (game.phase !== 'score') step(game);
  const played = g.adminView(game, quiz, all, () => 1).place?.of;
  assert.ok(g.finish(game, 'results'));
  assert.equal(game.phase, 'final');
  assert.equal(game.summary, null);
  assert.equal(game.items.length, played);
});

test('rules that cannot matter any more are reported as frozen', () => {
  const game = begin({ timed: true });
  const list = (): string => g.frozen(game).join();
  step(game);
  assert.equal(list(), '');
  while (game.index + 1 < game.items.length) step(game);
  step(game);
  assert.equal(game.phase, 'question');
  assert.equal(list(), 'shuffle,readyCheck');
  step(game);
  assert.equal(list(), 'timed,limit,change,shuffle,readyCheck');
  step(game);
  assert.equal(game.phase, 'reviewIntro');
  assert.equal(list(), 'timed,limit,change,shuffle,readyCheck,reveal');
  finish(game);
  assert.equal(list(), 'timed,limit,change,shuffle,readyCheck,reveal,auto,standings,board,ready,lead,letters');
  assert.deepEqual(g.frozen(g.newGame()), []);
});

test('extra and tie-break rounds follow the ordinary ones', () => {
  const kinds = ['tiebreak', 'main', 'extra', 'main'];
  const out = cleanQuiz({ rounds: kinds.map((kind, i) => ({ id: `k${i}`, title: '', kind, questions: [] })) }, () => 'x');
  assert.deepEqual(out.rounds.map((r) => r.id), ['k1', 'k3', 'k2', 'k0']);
});

test('answers can be gone through after every round', () => {
  const game = begin({ reveal: 'round', standings: false });
  const tv = (): ReturnType<typeof g.tvView> => g.tvView(game, quiz, settings, all, look);
  const seen: string[] = [];
  for (let i = 0; i < 40 && game.phase !== 'final'; i++) {
    seen.push(game.phase);
    const shown = game.phase === 'review' && game.review.shown;
    assert.equal(JSON.stringify(g.phoneView(game, 'Ann')).includes('"correct"'), shown, `phone leak in ${game.phase}`);
    assert.equal(JSON.stringify(tv()).includes('"correct":'), shown, `presentation leak in ${game.phase}`);
    if (game.phase === 'question') {
      const item = g.current(game) as g.Item;
      if (item.q.id === 'q2') assert.equal(view(game).after, 'answers');
      g.answer(game, 'Ann', item.q.id, item.q.correct, 5);
    }
    if (game.phase === 'reviewIntro') assert.equal(tv().place?.round, seen.filter((p) => p === 'reviewIntro').length === 1 ? 'One' : 'Two');
    step(game);
  }
  assert.deepEqual(seen, ['round', 'question', 'question', 'reviewIntro', ...Array<string>(4).fill('review'), 'round', 'question', 'reviewIntro', 'review', 'review']);
  assert.equal(g.ranking(game)[0]?.points, 3);
});

test('a walkthrough of a round can be undone, scored, skipped into and ended early', () => {
  // An accidental click at the end of the round opens its last question again.
  const undo = begin({ reveal: 'round', standings: false });
  step(undo, 3);
  assert.equal(undo.phase, 'reviewIntro');
  g.back(undo, 0);
  assert.deepEqual([undo.phase, g.current(undo)?.q.id], ['question', 'q2']);
  // Once the answers are out, nothing leads back to the round.
  step(undo, 6);
  assert.equal(undo.phase, 'round');
  assert.equal(g.canBack(undo), false);
  step(undo);
  assert.equal(g.canBack(undo), false);

  const scored = begin({ reveal: 'round' });
  while (scored.phase !== 'score') step(scored);
  assert.equal(scored.index, 1);
  assert.equal(view(scored).after, 'round');
  step(scored);
  assert.equal(scored.phase, 'round');

  // Answers given before the round was skipped are still gone through.
  const skipped = begin({ reveal: 'round', standings: false });
  step(skipped);
  g.answer(skipped, 'Ann', 'q1', 0, 1);
  step(skipped);
  g.skipRound(skipped);
  assert.equal(skipped.phase, 'reviewIntro');
  step(skipped, 3);
  assert.deepEqual([skipped.phase, g.current(skipped)?.q.id], ['round', 'q3']);

  const ended = begin({ reveal: 'round' });
  step(ended, 4);
  assert.ok(!g.frozen(ended).includes('reveal'), 'more rounds follow');
  assert.ok(g.finish(ended, 'results'));
  assert.equal(ended.phase, 'final');
  assert.equal(ended.items.length, 2, 'questions nobody was asked do not count');
});

test('a round walked through after a change leaves the earlier answers for the end', () => {
  const game = begin();
  while (game.index < 2) step(game);
  g.setRules(game, { ...settings, reveal: 'round', standings: false }, 0);
  step(game, 2);
  assert.deepEqual([game.phase, game.review.roundId], ['reviewIntro', 'r2']);
  step(game, 2);
  assert.equal(view(game).after, 'rest');
  assert.equal(view(game).last, false);
  step(game);
  assert.deepEqual([game.phase, game.review.roundId], ['reviewIntro', undefined]);
  step(game);
  assert.equal(game.items[game.review.index]?.q.id, 'q1');
  finish(game);
});

test('the presentation gets the ranking before the last answer to show the change', () => {
  const game = begin({ reveal: 'now' });
  const tv = (): ReturnType<typeof g.tvView> => g.tvView(game, quiz, settings, all, look);
  step(game);
  g.answer(game, 'Bob', 'q1', 0, 1);
  step(game);
  assert.equal(tv().previous, undefined, 'nothing to compare the first answer with');
  step(game);
  g.answer(game, 'Ann', 'q2', 1, 1);
  step(game);
  assert.deepEqual(tv().previous?.map((r) => [r.name, r.points]), [['Bob', 1], ['Ann', 0]]);
  assert.deepEqual(tv().ranking?.map((r) => [r.name, r.points]), [['Ann', 1], ['Bob', 1]]);
});

test('a locked answer shows by itself after the set time', () => {
  const game = begin({ reveal: 'now', timed: true, limit: 10, auto: 5 });
  const tick = (now: number): boolean => g.tick(game, all, now);
  step(game);
  assert.ok(tick(10_000));
  assert.equal(game.phase, 'locked');
  assert.ok(tick(10_200), 'the wait starts');
  assert.deepEqual(view(game).auto, { end: 15_200, span: 5000 });
  assert.ok(!tick(15_100));
  assert.ok(g.pause(game, 15_100));
  assert.ok(!tick(60_000), 'a paused wait stands still');
  assert.equal(view(game).auto?.left, 100);
  assert.ok(g.pause(game, 60_000));
  assert.ok(g.extend(game, 10));
  assert.ok(!tick(70_000));
  assert.ok(tick(70_100));
  assert.equal(game.phase, 'reveal');
  assert.ok(!tick(200_000), 'the next question waits for the quizmaster');
  assert.equal(view(game).auto, undefined);
});

test('answers in the walkthrough show by themselves too, unless it is off', () => {
  const game = begin({ auto: 3 });
  while (game.phase !== 'review') step(game);
  g.tick(game, all, 0);
  assert.ok(!game.review.shown);
  g.tick(game, all, 3000);
  assert.ok(game.review.shown);
  step(game);
  assert.ok(!game.review.shown);
  g.tick(game, all, 9000);
  g.tick(game, all, 11_900);
  assert.ok(!game.review.shown, 'every answer waits from its own start');
  g.setRules(game, { ...game.settings, auto: 0 }, 12_000);
  g.tick(game, all, 12_000);
  g.tick(game, all, 99_000);
  assert.ok(!game.review.shown);
});

test('the quizmaster can rename a player, even one whose phone is away', () => {
  const game = g.newGame();
  for (const n of ['Ann', 'Bob']) g.join(game, n, n, none);
  assert.equal(g.renamePlayer(game, 'Ann', 'bob', all), false, 'names stay unique');
  assert.equal(g.renamePlayer(game, 'Ann', '', all), false);
  assert.ok(g.renamePlayer(game, 'Ann', 'Anna', none));
  g.join(game, 'Ann', 'Ann', none);
  assert.equal(game.players[0]?.name, 'Anna', 'the phone comes back with the old name');
  g.join(game, 'Ann', 'Ann', none);
  assert.equal(game.players[0]?.name, 'Ann', 'later the player may change it back');
});

test('the phone ends with the place, not with the whole table', () => {
  for (const board of ['side', 'full'] as const) {
    const game = begin({ reveal: 'now', board });
    while (game.phase !== 'final') {
      const item = game.phase === 'question' ? g.current(game) : undefined;
      // Bob knows only the very first question, Ann all the others.
      if (item) g.answer(game, item === game.items[0] ? 'Bob' : 'Ann', item.q.id, item.q.correct, 0);
      step(game);
    }
    const [ann, bob] = ['Ann', 'Bob'].map((id) => g.phoneView(game, id));
    assert.equal(ann?.rank, 1);
    assert.equal(bob?.rank, 2);
    assert.equal(ann && 'ranking' in ann, false, 'the whole table is only on the presentation');
  }
});

test('a countdown hides the question until it ends', () => {
  const game = begin({ ready: 5, timed: true, limit: 10 });
  step(game, 1, 1000);
  assert.equal(game.phase, 'ready');
  const texts = JSON.stringify([g.phoneView(game, 'Ann'), g.tvView(game, quiz, settings, all, look)]);
  assert.ok(!texts.includes('Q q1') && !texts.includes('"options"') && !texts.includes('"q1"'), 'nothing of the question leaves the laptop');
  assert.equal(g.phoneView(game, 'Ann').clock?.end, 6000);
  assert.equal(view(game).upcoming, 'Q q1');
  assert.equal(g.answer(game, 'Ann', 'q1', 0, 2000), false);
  assert.equal(g.tick(game, all, 5999), false);
  assert.ok(g.tick(game, all, 6000));
  assert.equal(game.phase, 'question');
  assert.equal(view(game).clock?.end, 16_000, 'the time for the answer starts with the question');
  step(game, 2, 7000);
  assert.equal(game.phase, 'ready', 'every question has its own countdown');
  step(game, 1, 7500);
  assert.equal(game.phase, 'question', 'a click skips the rest');
  assert.equal(game.openedAt, 7500);
});

test('the countdown can be paused, prolonged, switched off and gone back from', () => {
  const game = begin({ ready: 5 });
  step(game);
  assert.ok(g.pause(game, 2000));
  assert.equal(g.tick(game, all, 60_000), false);
  assert.ok(g.pause(game, 60_000));
  assert.ok(g.extend(game, 10));
  assert.equal(g.tick(game, all, 72_999), false);
  assert.ok(g.tick(game, all, 73_000));
  step(game, 1, 80_000);
  assert.equal(game.phase, 'ready');
  assert.ok(g.canBack(game));
  g.back(game, 81_000);
  assert.deepEqual([game.phase, g.current(game)?.q.id], ['question', 'q1']);
  step(game, 1, 82_000);
  g.setRules(game, { ...game.settings, ready: 0 }, 83_000);
  assert.deepEqual([game.phase, g.current(game)?.q.id, game.openedAt], ['question', 'q2', 83_000]);
  step(game, 2, 84_000);
  assert.equal(game.phase, 'question', 'no countdown any more');
});

test('a round can be skipped and the game ended during the countdown', () => {
  const skip = begin({ ready: 5 });
  step(skip);
  assert.ok(g.skipRound(skip));
  assert.deepEqual([skip.phase, g.current(skip)?.q.id], ['round', 'q3']);
  const end = begin({ ready: 5 });
  step(end);
  g.finish(end, 'results');
  assert.equal(end.phase, 'lobby', 'nothing has been asked');
});

test('a tiebreak has the countdown too and the speed counts from its end', () => {
  const game = begin({ ready: 5 });
  while (game.phase !== 'final') {
    const item = g.current(game);
    if (game.phase === 'question' && item) for (const n of ['Ann', 'Bob']) g.answer(game, n, item.q.id, item.q.correct, 5);
    step(game);
  }
  assert.ok(!g.frozen(game).includes('ready'));
  assert.ok(g.startTie(game, quiz, 1000));
  assert.equal(game.phase, 'ready');
  assert.ok(!g.canBack(game) && !g.canSkip(game));
  assert.ok(!JSON.stringify([g.phoneView(game, 'Ann'), g.tvView(game, quiz, settings, all, look)]).includes('Q t1'));
  assert.equal(g.phoneView(game, 'Ann').tie?.playing, true);
  assert.equal(view(game).upcoming, 'Q t1');
  assert.ok(g.tick(game, all, 6000));
  assert.equal(game.phase, 'tiebreak');
  g.answer(game, 'Ann', 't1', 3, 6400);
  assert.equal(game.tie?.answers.Ann?.ms, 400);
  const other = structuredClone(game);
  other.phase = 'ready';
  g.finish(other, 'answers');
  assert.deepEqual([other.phase, other.tie, other.items.length], ['final', null, 3]);
});

/** What the phones and the presentation get. */
const sent = (game: g.Game): string => JSON.stringify([g.phoneView(game, 'Ann'), g.tvView(game, quiz, settings, all, look)]);

test('the question may come first and the options after a while', () => {
  const game = begin({ ready: 5, lead: 5, timed: true, limit: 10, scoring: 'speed' });
  step(game, 1, 1000);
  assert.equal(game.phase, 'ready');
  assert.ok(g.tick(game, all, 6000));
  assert.equal(game.phase, 'preview');
  assert.ok(sent(game).includes('Q q1') && !/"options":\["/.test(sent(game)), 'the text without the options');
  assert.equal(g.phoneView(game, 'Ann').open, false);
  assert.deepEqual([g.onStage(game)?.q.id, g.onStage(game)?.asking], ['q1', true], 'the clip and the picture are on');
  assert.equal(g.answer(game, 'Ann', 'q1', 0, 7000), false);
  assert.equal(g.tick(game, all, 10_999), false);
  assert.ok(g.tick(game, all, 11_000));
  assert.equal(game.phase, 'question');
  assert.ok(/"options":\["/.test(sent(game)));
  assert.ok(g.answer(game, 'Ann', 'q1', 0, 11_000));
  assert.equal(g.ranking(game)[0]?.points, 1000, 'speed counts from the options');
});

test('the options may wait for a click', () => {
  const game = begin({ lead: -1 });
  step(game, 1, 1000);
  assert.equal(game.phase, 'preview');
  assert.equal(view(game).clock, undefined);
  assert.equal(g.tick(game, all, 900_000), false);
  assert.equal(g.pause(game, 900_000), false);
  step(game, 1, 900_000);
  assert.deepEqual([game.phase, game.openedAt], ['question', 900_000]);
  step(game, 1, 901_000);
  assert.deepEqual([game.phase, g.current(game)?.q.id, g.canBack(game)], ['preview', 'q2', true]);
  g.setRules(game, { ...game.settings, lead: 5 }, 950_000);
  assert.equal(game.phase, 'preview', 'the new wait starts over');
  assert.equal(view(game).clock?.end, 955_000);
  g.setRules(game, { ...game.settings, lead: 0 }, 951_000);
  assert.equal(game.phase, 'question');
  const skip = begin({ lead: -1 });
  step(skip);
  assert.ok(g.skipRound(skip));
  assert.deepEqual([skip.phase, g.current(skip)?.q.id], ['round', 'q3']);
});

test('a tiebreak shows its question first too', () => {
  const game = begin({ lead: -1 });
  while (game.phase !== 'final') {
    const item = g.current(game);
    if (game.phase === 'question' && item) for (const n of ['Ann', 'Bob']) g.answer(game, n, item.q.id, item.q.correct, 5);
    step(game);
  }
  assert.ok(g.startTie(game, quiz, 1000));
  assert.equal(game.phase, 'preview');
  assert.ok(sent(game).includes('Q t1') && !/"options":\["/.test(sent(game)));
  assert.equal(g.phoneView(game, 'Ann').open, false);
  assert.equal(g.answer(game, 'Ann', 't1', 3, 1500), false);
  step(game, 1, 2000);
  assert.equal(game.phase, 'tiebreak');
  assert.equal(g.phoneView(game, 'Ann').open, true);
  assert.ok(g.answer(game, 'Ann', 't1', 3, 2300));
  assert.equal(game.tie?.answers.Ann?.ms, 300);
});

test('answers may show by themselves without any delay', () => {
  const timed = begin({ reveal: 'now', timed: true, limit: 10, auto: -1, change: false });
  step(timed);
  assert.ok(g.tick(timed, all, 10_000));
  assert.equal(timed.phase, 'reveal', 'straight from the end of the time');
  step(timed, 1, 20_000);
  for (const n of ['Ann', 'Bob']) g.answer(timed, n, 'q2', 1, 21_000);
  assert.ok(g.tick(timed, all, 21_000));
  assert.equal(timed.phase, 'reveal', 'or from the last answer');
  const click = begin({ reveal: 'now', timed: true, limit: 10, auto: -1 });
  step(click, 2);
  assert.equal(click.phase, 'reveal', 'or from a click');

  const walk = begin({ auto: -1 });
  while (walk.phase !== 'reviewIntro') step(walk);
  step(walk);
  assert.deepEqual([walk.phase, walk.review.index, walk.review.shown], ['review', 0, true]);
  assert.equal(g.canBack(walk), false);
  step(walk);
  assert.deepEqual([walk.review.index, walk.review.shown], [1, true]);
  g.back(walk, 0);
  assert.deepEqual([walk.review.index, walk.review.shown], [0, true], 'back goes to the question before');
});

test('points by question use what the question has set, one when nothing is', () => {
  const valued = structuredClone(quiz);
  (valued.rounds[0]?.questions[0] as Question).points = 5;
  const game = g.newGame();
  for (const n of ['Ann', 'Bob']) g.join(game, n, n, none);
  assert.ok(g.start(game, valued, { ...settings, scoring: 'question', reveal: 'now', roundIds: ['r1'] }));
  step(game);
  assert.equal(g.phoneView(game, 'Ann').place?.worth, 5);
  g.answer(game, 'Ann', 'q1', 0, 1);
  step(game);
  assert.equal(g.phoneView(game, 'Ann').points, 5);
  step(game);
  assert.equal(g.tvView(game, valued, settings, all, look).place?.worth, 1);
  for (const n of ['Ann', 'Bob']) g.answer(game, n, 'q2', 1, 1);
  finish(game);
  assert.deepEqual(g.ranking(game).map((r) => [r.name, r.points]), [['Ann', 6], ['Bob', 1]]);
  assert.equal(g.phoneView(game, 'Ann').maxPoints, 6);
  assert.equal(begin().settings.scoring === 'correct' && g.phoneView(begin(), 'Ann').place?.worth, undefined, 'said only when questions differ');
});

test('points by difficulty grow when fewer players are right', () => {
  const game = begin({ scoring: 'difficulty', reveal: 'now' }, ['Ann', 'Bob', 'Cid', 'Dan']);
  const points = (): number[] => ['Ann', 'Bob', 'Cid', 'Dan'].map((n) => g.ranking(game).find((r) => r.name === n)?.points ?? -1);
  const ask = (id: string, picks: number[]): void => { ['Ann', 'Bob', 'Cid', 'Dan'].forEach((n, i) => { if (picks[i] !== undefined) g.answer(game, n, id, picks[i], 1); }); };
  step(game);
  ask('q1', [0, 1, 2, 3]);
  assert.deepEqual(points(), [1000, 0, 0, 0], 'the only one');
  step(game);
  assert.equal(g.phoneView(game, 'Ann').points, 1000);
  step(game);
  ask('q2', [1, 1, 1, 1]);
  assert.deepEqual(points(), [1100, 100, 100, 100], 'everybody');
  g.join(game, 'Eve', 'Eve', none);
  assert.deepEqual(points(), [1100, 100, 100, 100], 'a latecomer changes nothing');
  step(game, 3);
  assert.equal(game.phase, 'question');
  ask('q3', [2, 2, 0]);
  assert.deepEqual(points(), [1650, 650, 100, 100], 'two of the three who answered');
});

test('points of a question are kept only when they make sense', () => {
  const clean = (points: unknown): number | undefined => cleanQuiz({ rounds: [{ questions: [{ ...q('a'), points }] }] }, () => 'id').rounds[0]?.questions[0]?.points;
  assert.deepEqual([undefined, 0, -2, 'x', 3, 5000].map(clean), [undefined, undefined, undefined, undefined, 3, 1000]);
});

test('the results on a phone show who is just ahead and just behind', () => {
  const names = ['Ann', 'Bob', 'Cid', 'Dan'];
  const game = begin({}, names);
  step(game);
  names.slice(0, 3).forEach((n) => g.answer(game, n, 'q1', 0, 1));
  step(game);
  names.slice(0, 2).forEach((n) => g.answer(game, n, 'q2', 1, 1));
  step(game, 2);
  g.answer(game, 'Ann', 'q3', 2, 1);
  assert.equal(g.phoneView(game, 'Ann').near, undefined, 'not before the end');
  finish(game);
  const near = (n: string): string | undefined => g.phoneView(game, n).near?.map((r) => `${r.rank} ${r.name} ${r.points}${r.me ? ' me' : ''}`).join(', ');
  assert.equal(near('Ann'), '1 Ann 3 me, 2 Bob 2, 3 Cid 1, 4 Dan 0');
  assert.equal(near('Cid'), '1 Ann 3, 2 Bob 2, 3 Cid 1 me, 4 Dan 0');
  assert.equal(near('Dan'), '1 Ann 3, 2 Bob 2, 3 Cid 1, 4 Dan 0 me');
  assert.ok(g.phoneView(game, 'Bob').near?.every((r) => !('id' in r)), 'an id would let one play for another');
});

test('points on the phones change only when the answer is shown', () => {
  for (const reveal of ['now', 'round', 'end'] as const) {
    const game = begin({ reveal, timed: true });
    let before = 0;
    for (let i = 0; i < 60 && game.phase !== 'final'; i++) {
      const item = g.current(game);
      if (game.phase === 'question' && item) g.answer(game, 'Ann', item.q.id, item.q.correct, 0);
      const v = g.phoneView(game, 'Ann');
      const shown = v.question?.correct !== undefined;
      assert.equal(v.points, before + (shown ? 1 : 0), `${reveal}, ${game.phase}`);
      if (shown) before++;
      step(game);
    }
    assert.equal(g.phoneView(game, 'Ann').points, 3);
  }
});

test('the standings stay on the presentation and never tell the points in advance', () => {
  const game = begin({ reveal: 'now', timed: true });
  const tv = (): ReturnType<typeof g.tvView> => g.tvView(game, quiz, settings, all, look);
  step(game);
  g.answer(game, 'Bob', 'q1', 0, 1);
  assert.equal(tv().ranking, undefined, 'nobody knows any points yet');
  step(game, 3);
  assert.equal(game.phase, 'question');
  g.answer(game, 'Ann', 'q2', 1, 1);
  for (const phase of ['question', 'locked']) {
    assert.equal(game.phase, phase);
    assert.deepEqual(tv().ranking?.map((r) => [r.name, r.points]), [['Bob', 1], ['Ann', 0]]);
    step(game);
  }
  assert.deepEqual(tv().ranking?.map((r) => r.points), [1, 1]);
});

test('the standings can come over the whole screen after every answer', () => {
  for (const reveal of ['now'] as const) {
    const game = begin({ reveal, board: 'full' });
    const tv = (): ReturnType<typeof g.tvView> => g.tvView(game, quiz, settings, all, look);
    const scores: [number | undefined, number | undefined, number | undefined][] = [];
    for (let i = 0; i < 60 && game.phase !== 'final'; i++) {
      const item = game.phase === 'question' ? g.current(game) : undefined;
      if (item) g.answer(game, 'Ann', item.q.id, item.q.correct, 0);
      const v = tv();
      assert.equal(v.wide, game.phase === 'score');
      if ((game.phase as string) === 'score') {
        scores.push([v.place?.total, v.ranking?.[0]?.points, v.previous?.[0]?.points]);
        g.back(game, 0);
        assert.equal(tv().ranking, undefined, 'they are only on the whole screen');
        step(game);
      }
      step(game);
    }
    assert.deepEqual(scores, [[1, 1, undefined], [2, 2, 1]], `${reveal}: the last answer goes straight to the results`);
  }
});

test('the last players without an answer are named once most of the others have one', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];
  const game = begin({}, names);
  const waiting = (on = true): string[] | undefined => g.tvView(game, quiz, settings, all, { ...look, waiting: on }).waiting;
  step(game);
  g.answer(game, 'A', 'q1', 0, 1);
  g.answer(game, 'B', 'q1', 0, 1);
  assert.equal(waiting(), undefined);
  g.answer(game, 'C', 'q1', 0, 1);
  assert.deepEqual(waiting(), ['D', 'E', 'F']);
  assert.equal(waiting(false), undefined);
  for (const n of ['D', 'E', 'F']) g.answer(game, n, 'q1', 0, 1);
  assert.equal(waiting(), undefined);
});

test('a withdrawn question leaves with its points and the game goes on', () => {
  const asked = begin();
  step(asked);
  g.answer(asked, 'Ann', 'q1', 0, 1);
  assert.ok(g.withdraw(asked, quiz, 5));
  assert.deepEqual([asked.phase, g.current(asked)?.q.id, g.current(asked)?.no, g.current(asked)?.of], ['question', 'q2', 1, 1]);
  assert.equal(g.ranking(asked)[0]?.points, 0);
  assert.ok(g.withdraw(asked, quiz, 5));
  assert.deepEqual([asked.phase, g.current(asked)?.q.id], ['round', 'q3']);
  assert.equal(g.withdraw(asked, quiz, 5), false, 'nothing is on the screens');
  step(asked);
  assert.ok(g.withdraw(asked, quiz, 5));
  assert.equal(asked.phase, 'lobby', 'nothing is left to play');

  const shown = begin({ reveal: 'now', board: 'full' });
  step(shown);
  g.answer(shown, 'Ann', 'q1', 0, 1);
  step(shown, 3);
  g.answer(shown, 'Ann', 'q2', 1, 1);
  step(shown);
  assert.equal(shown.phase, 'reveal');
  assert.equal(g.phoneView(shown, 'Ann').points, 2);
  assert.ok(g.withdraw(shown, quiz, 5));
  assert.equal(shown.phase, 'score', 'the score of the round is not lost');
  assert.equal(g.phoneView(shown, 'Ann').points, 1);
  step(shown);
  assert.deepEqual([shown.phase, g.current(shown)?.q.id], ['round', 'q3']);
});

test('a question can be withdrawn from the walkthrough and from a tiebreak', () => {
  const game = begin();
  step(game, 5);
  assert.equal(game.phase, 'reviewIntro');
  step(game);
  assert.ok(g.withdraw(game, quiz, 0));
  assert.deepEqual([game.phase, g.onStage(game)?.q.id, game.review.shown], ['review', 'q2', false]);
  step(game, 2);
  assert.ok(g.withdraw(game, quiz, 0));
  assert.equal(game.phase, 'final');
  assert.deepEqual(game.items.map((it) => it.q.id), ['q2']);

  const round = begin({ reveal: 'round' });
  step(round, 4);
  assert.deepEqual([round.phase, g.onStage(round)?.q.id], ['review', 'q1']);
  g.withdraw(round, quiz, 0);
  g.withdraw(round, quiz, 0);
  assert.deepEqual([round.phase, g.current(round)?.q.id], ['round', 'q3']);
  finish(round);
  assert.equal(round.items.length, 1);

  const tie = begin({ roundIds: ['r1'] });
  step(tie);
  for (const n of ['Ann', 'Bob']) g.answer(tie, n, 'q1', 0, 1);
  finish(tie);
  assert.ok(g.startTie(tie, quiz, 0));
  assert.ok(g.withdraw(tie, quiz, 0));
  assert.deepEqual([tie.phase, tie.tie?.item.q.id], ['tiebreak', 't2']);
  assert.ok(g.withdraw(tie, quiz, 0));
  assert.deepEqual([tie.phase, tie.tie], ['final', null], 'no question for a tiebreak is left');
});

test('going through the answers can be skipped to the standings', () => {
  const end = begin();
  step(end);
  g.answer(end, 'Ann', 'q1', 0, 1);
  assert.equal(g.skipAnswers(end, 0), false);
  step(end, 4);
  assert.deepEqual([end.phase, view(end).skipTo], ['reviewIntro', 'results']);
  assert.ok(g.skipAnswers(end, 0));
  assert.equal(end.phase, 'final');
  assert.equal(g.ranking(end)[0]?.points, 1);

  const round = begin({ reveal: 'round' });
  step(round);
  g.answer(round, 'Ann', 'q1', 0, 1);
  step(round, 2);
  assert.deepEqual([round.phase, view(round).skipTo], ['reviewIntro', 'score']);
  assert.ok(g.skipAnswers(round, 0));
  assert.equal(round.phase, 'score');
  assert.equal(g.tvView(round, quiz, settings, all, look).ranking?.[0]?.points, 1);
  assert.equal(g.phoneView(round, 'Ann').points, 1);
  step(round);
  assert.deepEqual([round.phase, g.current(round)?.q.id], ['round', 'q3']);
  step(round, 2);
  assert.deepEqual([round.phase, view(round).skipTo], ['reviewIntro', 'results']);
  assert.ok(g.skipAnswers(round, 0));
  assert.equal(round.phase, 'final');

  const off = begin({ reveal: 'round', standings: false });
  step(off, 3);
  assert.equal(view(off).skipTo, 'on');
  assert.ok(g.skipAnswers(off, 0));
  assert.deepEqual([off.phase, g.current(off)?.q.id], ['round', 'q3']);
});

test('the right panel has the standings only when answers are shown right after every question', () => {
  for (const reveal of ['round', 'end'] as const) {
    const game = begin({ reveal, board: 'side' });
    for (let i = 0; i < 60 && game.phase !== 'final'; i++) {
      const item = game.phase === 'question' ? g.current(game) : undefined;
      if (item) g.answer(game, 'Ann', item.q.id, item.q.correct, 0);
      const v = g.tvView(game, quiz, settings, all, look);
      assert.deepEqual([!!v.ranking, !!v.wide], [game.phase === 'score', game.phase === 'score'], `${reveal} ${game.phase}`);
      step(game);
    }
    assert.equal(game.phase, 'final');
  }
});

test('the results so far can be shown for a break and the game waits', () => {
  const game = begin({ reveal: 'now', auto: 5, timed: true });
  const tv = (): ReturnType<typeof g.tvView> => g.tvView(game, quiz, settings, all, look);
  assert.equal(view(game).noResults, 'early');
  assert.equal(g.showResults(game, true, 0), false, 'nobody has any points yet');
  step(game);
  g.answer(game, 'Ann', 'q1', 0, 1);
  assert.equal(view(game).noResults, 'asking');
  step(game, 2);
  step(game);
  g.answer(game, 'Ann', 'q2', 1, 1);
  step(game);
  assert.equal(game.phase, 'locked');
  g.tick(game, all, 1000);
  assert.ok(g.showResults(game, true, 2000));
  assert.deepEqual([tv().phase, tv().wide, tv().results, tv().question, tv().ranking?.[0]?.points], ['score', true, true, undefined, 1], 'the answer still to come gives nothing away');
  assert.equal(g.phoneView(game, 'Ann').question, undefined);
  assert.equal(g.onStage(game), null);
  assert.equal(g.tick(game, all, 60_000), false);
  assert.equal(view(game).canBack, false);
  step(game, 1, 60_000);
  assert.deepEqual([game.results, game.phase], [false, 'locked'], 'the next step only hides them');
  assert.equal(g.tick(game, all, 64_000), false, 'the wait for the answer starts over');
  assert.ok(g.tick(game, all, 65_000));
  assert.equal(game.phase, 'reveal');
  assert.ok(g.showResults(game, true, 66_000));
  g.finish(game, 'results');
  assert.equal(game.results, false);
});

test('more rounds can follow as soon as the main part is over', () => {
  const after = (reveal: Settings['reveal'], steps: number): g.Game => {
    const game = begin({ reveal, roundIds: ['r1'] });
    step(game);
    g.answer(game, 'Ann', 'q1', 0, 1);
    assert.equal(g.addRounds(game, quiz, ['rx']), false, 'the main part is still on');
    step(game, steps);
    assert.ok(view(game).canExtend, reveal);
    assert.equal(g.addRounds(game, quiz, ['rt', 'r1']), false, 'neither a tiebreak nor a round already played');
    assert.ok(g.addRounds(game, quiz, ['r2', 'rx']));
    assert.equal(view(game).canExtend, false);
    return game;
  };
  const end = after('end', 2);
  assert.deepEqual([end.phase, g.current(end)?.q.id], ['round', 'q3']);
  finish(end);
  assert.ok(end.items.every((it) => it.roundId !== 'rt'));
  assert.equal(g.ranking(end)[0]?.points, 1);

  const now = after('now', 3);
  assert.equal(now.phase, 'reveal', 'the answer stays on the screens');
  step(now);
  assert.deepEqual([now.phase, g.current(now)?.q.id], ['round', 'q3']);

  const round = after('round', 6);
  assert.equal(round.phase, 'review');
  while ((round.phase as string) !== 'round') step(round);
  assert.equal(g.current(round)?.q.id, 'q3');
  finish(round);
  assert.deepEqual([...new Set(round.items.map((it) => it.roundId))], ['r1', 'r2', 'rx']);
});

test('a question shows its points when the game scores by question', () => {
  const worth = (scoring: Settings['scoring']): (number | undefined)[] => {
    const game = begin({ scoring });
    step(game);
    return [g.tvView(game, quiz, settings, all, look).question?.worth, g.phoneView(game, 'Ann').place?.worth];
  };
  assert.deepEqual([worth('question'), worth('correct')], [[1, 1], [undefined, undefined]]);
});

test('players who are not ready are at the top of the game page while the game waits', () => {
  const game = begin({ readyCheck: true }, ['Ann', 'Bob', 'Cid']);
  const names = (): string[] => view(game).players.map((p) => p.name);
  g.setReady(game, 'Ann', true);
  assert.deepEqual(names(), ['Bob', 'Cid', 'Ann']);
  g.setReady(game, 'Ann', false);
  assert.deepEqual(names(), ['Ann', 'Bob', 'Cid']);
  g.setReady(game, 'Ann', true);
  step(game);
  assert.deepEqual(names(), ['Ann', 'Bob', 'Cid'], 'by rank and name again');
});

test('a round waits until everybody is ready, or until the quizmaster goes on', () => {
  const game = begin({ readyCheck: true });
  assert.equal(game.phase, 'round');
  assert.equal(g.phoneView(game, 'Ann').ready, false);
  assert.ok(g.setReady(game, 'Ann', true));
  assert.equal(g.setReady(game, 'Ann', true), false, 'once is enough');
  assert.equal(g.setReady(game, 'stranger', true), false);
  assert.equal(g.phoneView(game, 'Ann').ready, true);
  assert.equal(g.tick(game, all, 1000), false, 'Bob is not ready');
  const tv = g.tvView(game, quiz, settings, all, { ...look, waiting: true });
  assert.deepEqual([tv.phase, tv.check, tv.waiting], ['round', { ready: 1, of: 2 }, ['Bob']]);
  assert.deepEqual(view(game).players.map((p) => [p.name, p.ready]), [['Bob', false], ['Ann', true]]);
  g.setReady(game, 'Bob', true);
  assert.ok(g.tick(game, all, 2000));
  assert.equal(game.phase, 'round', 'everybody sees for a while that all are ready');
  assert.equal(g.tick(game, all, 3000), false);
  assert.ok(g.tick(game, all, 3200));
  assert.deepEqual([game.phase, game.check, game.openedAt], ['question', null, 3200]);
  step(game, 2);
  assert.deepEqual([game.phase, view(game).check], ['round', { ready: 0, of: 2, over: false }], 'the next round asks again');
  step(game);
  assert.equal(game.phase, 'question', 'the quizmaster does not have to wait');
  assert.equal(g.phoneView(game, 'Ann').ready, undefined);
});

test('a player who joins or leaves changes whom the ready check waits for', () => {
  const game = begin({ readyCheck: true });
  g.setReady(game, 'Ann', true);
  g.setReady(game, 'Bob', true);
  g.tick(game, all, 0);
  g.join(game, 'Cid', 'Cid', none);
  assert.ok(g.tick(game, all, 5000));
  assert.equal(game.phase, 'round', 'Cid is not ready');
  assert.ok('player' in g.join(game, 'Ann2', 'Ann', none), 'Ann on another phone');
  assert.equal(g.phoneView(game, 'Ann2').ready, true);
  g.removePlayer(game, 'Cid');
  g.tick(game, all, 6000);
  g.tick(game, all, 7200);
  assert.equal(game.phase, 'question');
});

test('the ready check can interrupt a question, which then goes on with the time it had', () => {
  const game = begin({ timed: true, limit: 10, scoring: 'speed' });
  assert.ok(g.askReady(g.newGame(), true, 0) === false, 'not before the game');
  step(game, 1, 0);
  assert.ok(g.askReady(game, true, 4000));
  assert.equal(g.answer(game, 'Ann', 'q1', 0, 4500), false);
  assert.equal(g.tick(game, all, 60_000), false, 'the time stands still');
  assert.equal(g.pause(game, 60_000), false);
  assert.equal(g.withdraw(game, quiz, 60_000), false);
  const phone = g.phoneView(game, 'Ann');
  assert.deepEqual([phone.phase, phone.ready, phone.question, phone.key], ['check', false, undefined, undefined]);
  const tv = g.tvView(game, quiz, settings, all, look);
  assert.deepEqual([tv.phase, tv.question, tv.clock], ['check', undefined, undefined]);
  assert.equal(g.onStage(game), null, 'the clip stops');
  for (const id of ['Ann', 'Bob']) g.setReady(game, id, true);
  g.tick(game, all, 62_800);
  g.tick(game, all, 64_000);
  assert.deepEqual([game.phase, game.check, g.deadline(game)], ['question', null, 70_000]);
  // Taking an accidental check back leaves a countdown paused before it as it was.
  g.pause(game, 65_000);
  g.askReady(game, true, 66_000);
  assert.ok(g.canBack(game));
  g.back(game, 67_000);
  assert.deepEqual([game.check, game.pausedAt], [null, 65_000]);
  g.askReady(game, true, 68_000);
  step(game, 1, 69_000);
  assert.deepEqual([game.phase, game.pausedAt, g.deadline(game)], ['question', null, 74_000]);
});

test('rules changed during the ready check do not start the time', () => {
  const game = begin({ ready: 5 });
  step(game, 1, 0);
  g.askReady(game, true, 1000);
  g.setRules(game, { ...game.settings, ready: 0, lead: 5 }, 2000);
  assert.deepEqual([game.phase, g.deadline(game)], ['preview', undefined]);
  g.askReady(game, false, 10_000);
  assert.equal(g.deadline(game), 15_000);
});

test('after a break the ready check hides the results and goes on, without asking twice', () => {
  const game = begin({ readyCheck: true, reveal: 'now', board: 'full' });
  step(game, 6);
  assert.equal(game.phase, 'score');
  assert.ok(g.showResults(game, true, 0));
  assert.ok(g.askReady(game, true, 0));
  assert.equal(g.tvView(game, quiz, settings, all, look).phase, 'check');
  g.askReady(game, false, 0);
  assert.equal(g.tvView(game, quiz, settings, all, look).results, true, 'back to the results');
  g.askReady(game, true, 0);
  for (const id of ['Ann', 'Bob']) g.setReady(game, id, true);
  g.tick(game, all, 0);
  g.tick(game, all, 2000);
  assert.deepEqual([game.phase, game.results, game.check], ['round', false, null]);
});

test('switching the ready check applies to the round on the screens', () => {
  const game = begin();
  assert.equal(game.check, null);
  g.setRules(game, { ...game.settings, readyCheck: true }, 0);
  assert.ok(game.check);
  g.setRules(game, { ...game.settings, readyCheck: false }, 0);
  assert.equal(game.check, null);
});

test('with the texts only on the presentation, a phone never gets them', () => {
  const game = begin({ letters: true, reveal: 'now' });
  step(game);
  for (let i = 0; i < 2; i++) {
    const { question } = g.phoneView(game, 'Ann');
    assert.deepEqual([question?.options, question?.slots, question?.letters], [['', '', '', ''], 4, true]);
    assert.deepEqual(g.tvView(game, quiz, settings, all, look).question?.options, ['a', 'b', 'c', 'd']);
    if (!i) assert.ok(g.answer(game, 'Ann', 'q1', 3, 5));
    step(game);
  }
});

test('a player can take back being ready while the game still waits', () => {
  const game = begin({ readyCheck: true });
  assert.equal(g.setReady(game, 'Ann', false), false, 'nothing to take back');
  for (const id of ['Ann', 'Bob']) g.setReady(game, id, true);
  g.tick(game, all, 0);
  assert.ok(g.setReady(game, 'Ann', false), 'even in the moment before the game goes on');
  g.tick(game, all, 5000);
  assert.deepEqual([game.phase, g.phoneView(game, 'Ann').ready, view(game).check?.ready], ['round', false, 1]);
  g.setReady(game, 'Ann', true);
  g.tick(game, all, 6000);
  g.tick(game, all, 7200);
  assert.equal(game.phase, 'question');
  assert.equal(g.setReady(game, 'Ann', false), false, 'too late');
});

test('the final ranking on a phone has five places with the player among them', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const game = begin({}, names);
  finish(game);
  const near = (n: string): string | undefined => g.phoneView(game, n).near?.map((r) => (r.me ? `(${r.name})` : r.name)).join('');
  assert.deepEqual(names.map(near), ['(A)BCDE', 'A(B)CDE', 'AB(C)DE', 'BC(D)EF', 'CD(E)FG', 'DE(F)GH', 'DEF(G)H', 'DEFG(H)']);
});

test('players can be ready before the game, which only the quizmaster starts', () => {
  const lobby = (): g.Game => {
    const game = g.newGame();
    for (const n of ['Ann', 'Bob']) g.join(game, n, n, none);
    g.readyInLobby(game, true);
    return game;
  };
  const rules = { ...settings, readyCheck: true };
  let game = lobby();
  assert.equal(g.phoneView(game, 'Ann').ready, false);
  assert.ok(g.setReady(game, 'Ann', true));
  g.readyInLobby(game, true);
  const tv = g.tvView(game, quiz, rules, all, { ...look, waiting: true });
  assert.deepEqual([tv.phase, tv.check, tv.waiting, tv.players.map((p) => p.ready)], ['lobby', { ready: 1, of: 2 }, undefined, [true, false]]);
  assert.equal(g.askReady(game, false, 0), false);
  assert.ok(g.start(game, quiz, rules));
  assert.deepEqual(game.check?.ready, ['Ann'], 'only Bob has to confirm for the first round');

  game = lobby();
  for (const id of ['Ann', 'Bob']) g.setReady(game, id, true);
  g.tick(game, all, 0);
  step(game);
  assert.equal(g.tick(game, all, 9000), false);
  assert.equal(game.phase, 'lobby', 'more players may be on their way');
  assert.ok(g.start(game, quiz, rules));
  assert.deepEqual([game.phase, game.check], ['round', null], 'nobody confirms twice');

  game = lobby();
  g.readyInLobby(game, false);
  assert.equal(g.phoneView(game, 'Ann').ready, undefined);
});
