import type { Mode, Theme } from '../shared/look';
import type {
  AdminView, Check, Clock, Phase, PhoneView, Place, Question, Quiz, RankRow, Rules, Settings, TvView,
} from '../shared/types';
import { t, type Messages } from '../shared/i18n';
import type { Report } from '../shared/report';
import { boardOf, BASE_RULES, cleanRules, limitOf, problems } from '../shared/quiz';

export interface Player {
  id: string;
  name: string;
  /** Name the phone still has, when it was renamed while away. */
  was?: string;
}
export interface Answer { i: number; ms: number; /** Options picked before, when the answer was changed. */ was?: number[] }

/** One question in the running game. It is a copy, so edits made meanwhile cannot break the game. */
export interface Item {
  roundId: string;
  round: string;
  no: number;
  of: number;
  q: Question;
  /** Options as written in the quiz, for when shuffling is switched during the game. */
  plain?: Pick<Question, 'options' | 'correct'>;
  /** Time the question was opened with, so a later change does not touch its points. */
  limit?: number;
  /** The answer was shown right after the question, so the walkthrough leaves it out. */
  seen?: boolean;
}

export interface Tie {
  ids: string[];
  item: Item;
  answers: Record<string, Answer>;
  done: boolean;
  winner: string | null;
}

export interface Game {
  phase: Phase;
  settings: Settings;
  players: Player[];
  items: Item[];
  index: number;
  /** Answers by question id and player id. */
  answers: Record<string, Record<string, Answer>>;
  openedAt: number;
  /** Seconds the quizmaster has added to the current question. */
  extra: number;
  /** When the countdown was stopped, null while it runs. */
  pausedAt: number | null;
  /** The answer waiting to be shown by itself: what it waits for, and since when. */
  auto: { key: string; from: number; pausedAt: number | null } | null;
  /** What the score of a round interrupts, set only in the `score` phase. */
  summary: 'ask' | 'review' | null;
  /** `roundId` is set while only the answers of that round are gone through. */
  review: { from: number; index: number; shown: boolean; roundId?: string };
  tie: Tie | null;
  /** The presentation shows the results so far and the game waits until they are hidden. */
  results: boolean;
  /** Players are asked whether they are ready. `since`: when the last of them confirmed. `paused`: the countdown stood still even before. */
  check: { ready: string[]; since: number | null; paused: boolean } | null;
  /** Tiebreak questions already asked and questions that were withdrawn: none of them may come again. */
  usedTie: string[];
  champion: string | null;
  /** Tiebreaks already decided, for the results. */
  ties: Pick<Tie, 'ids' | 'item' | 'answers' | 'winner'>[];
  /** When the game started. The results are kept under it. */
  startedAt: number;
}

export const DEFAULT_SETTINGS: Settings = { ...BASE_RULES, roundIds: [] };

export function newGame(players: Player[] = [], settings: Settings = DEFAULT_SETTINGS): Game {
  return {
    phase: 'lobby', settings, players, items: [], index: 0, answers: {}, openedAt: 0, extra: 0, pausedAt: null, auto: null, summary: null,
    review: { from: 0, index: 0, shown: false }, tie: null, results: false, check: null, usedTie: [], champion: null, ties: [], startedAt: 0,
  };
}

export const cleanSettings = (raw: Partial<Settings> | undefined): Settings => ({
  ...cleanRules(raw), roundIds: Array.isArray(raw?.roundIds) ? raw.roundIds.map(String) : [],
});

export type Random = () => number;

/** Fisher-Yates over the options; the correct one is followed to its new place. */
export function shuffled(q: Question, random: Random): Question {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  return { ...q, options: order.map((k) => q.options[k] ?? ''), correct: order.indexOf(q.correct) };
}

/** Playable questions of a round, copied and with options in the order this game will use. */
function itemsOf(quiz: Quiz, roundId: string, shuffle: boolean, random: Random = Math.random): Item[] {
  const round = quiz.rounds.find((r) => r.id === roundId);
  if (!round) return [];
  const ready = round.questions.filter((q) => !problems(q).length);
  return ready.map((q, i) => ({
    roundId, round: round.title, no: i + 1, of: ready.length,
    q: shuffle && !q.keepOrder ? shuffled(structuredClone(q), random) : structuredClone(q),
    plain: { options: [...q.options], correct: q.correct },
  }));
}

const newCheck = (): NonNullable<Game['check']> => ({ ready: [], since: null, paused: false });

/** Comes to the title of a round, where the players may have to confirm that they are ready. */
function toRound(g: Game): void {
  g.phase = 'round';
  g.check = g.settings.readyCheck ? newCheck() : null;
}

/** Before the game the players can confirm too when the rules want it. Only the quizmaster starts the game, more people may be on their way. */
export function readyInLobby(g: Game, wanted: boolean): void {
  if (g.phase === 'lobby') g.check = wanted ? g.check ?? newCheck() : null;
}

export function start(g: Game, quiz: Quiz, raw: Settings, random: Random = Math.random, now = Date.now()): boolean {
  if (g.phase !== 'lobby') return false;
  const settings = cleanSettings(raw);
  const items = quiz.rounds.filter((r) => settings.roundIds.includes(r.id)).flatMap((r) => itemsOf(quiz, r.id, settings.shuffle, random));
  if (!items.length) return false;
  const ready = g.check?.ready ?? [];
  Object.assign(g, newGame(g.players, settings), { items, startedAt: now });
  toRound(g);
  // Whoever has confirmed before the game does not have to do it again.
  if (g.check) g.check = g.players.every((p) => ready.includes(p.id)) ? null : { ...g.check, ready };
  return true;
}

/** Whether the main part is over: at the final ranking, before the final walkthrough, or when nothing but the results is left. */
export function canExtend(g: Game): boolean {
  if (g.tie) return false;
  if (g.phase === 'final' || (g.phase === 'reviewIntro' && !g.review.roundId)) return true;
  return !!stage(g)?.shown && (g.phase === 'reveal' || !!g.review.roundId) && isLast(g, position(g));
}

/** Goes on with more rounds after the main part; the points carry over. */
export function addRounds(g: Game, quiz: Quiz, ids: string[]): boolean {
  if (!canExtend(g)) return false;
  const used = new Set([...g.items.map((it) => it.q.id), ...g.usedTie]);
  const played = new Set(g.items.map((it) => it.roundId));
  const extra = quiz.rounds.filter((r) => r.kind !== 'tiebreak' && ids.includes(r.id) && !played.has(r.id))
    .flatMap((r) => itemsOf(quiz, r.id, g.settings.shuffle)).filter((it) => !used.has(it.q.id));
  if (!extra.length) return false;
  const at = g.items.length;
  g.items.push(...extra);
  g.champion = null;
  g.results = false;
  g.check = null;
  // The answer on the screens stays there and the next step leads on. Answers not shown yet wait for the walkthrough at the end.
  if (g.phase === 'reveal' || g.phase === 'review') return true;
  if (g.phase === 'final') g.review = { from: at, index: at, shown: false };
  g.index = at;
  toRound(g);
  return true;
}

/** What keeps the results so far from being shown: a question is on, or everybody would have nothing. */
function noResults(g: Game): AdminView['noResults'] {
  if (g.tie || ['ready', 'preview', 'question'].includes(g.phase)) return 'asking';
  return ['lobby', 'final'].includes(g.phase) || !g.items.some(knownNow(g)) ? 'early' : undefined;
}

/** Puts the results so far on the presentation for a break, or takes them away. The game waits meanwhile. */
export function showResults(g: Game, on: boolean, now: number): boolean {
  if (on === g.results || (on && noResults(g))) return false;
  g.results = on;
  g.check = null;
  if (!on && g.phase === 'round') toRound(g);
  // The answer that shows by itself starts waiting again.
  if (!on && g.auto) g.auto = { ...g.auto, from: now, pausedAt: null };
  return true;
}

/** Phases in which time runs or answers are given, so the game goes on right where it stopped. */
const HELD: Phase[] = ['ready', 'preview', 'question'];
/** How long everybody can see that they are all ready before the game goes on. */
const GO_MS = 1200;

function noCheck(g: Game): AdminView['noCheck'] {
  return g.phase === 'lobby' || g.phase === 'final' ? g.phase : g.tie ? 'tie' : undefined;
}
/** On the title of a round the check is a part of it, anything else is covered by it. */
const covered = (g: Game): boolean => !!g.check && g.phase !== 'lobby' && (g.phase !== 'round' || g.results);

/** Asks the players whether they are ready, or stops asking and returns to where the game was. */
export function askReady(g: Game, on: boolean, now: number): boolean {
  if (on === !!g.check || noCheck(g)) return false;
  if (!on) { endCheck(g, now); return true; }
  g.check = { ...newCheck(), paused: g.pausedAt !== null };
  if (HELD.includes(g.phase)) g.pausedAt ??= now;
  return true;
}

/** Confirms that the player is ready, or takes it back while the game still waits. */
export function setReady(g: Game, playerId: string, on: boolean): boolean {
  if (!g.check || g.check.ready.includes(playerId) === on || !g.players.some((p) => p.id === playerId)) return false;
  if (on) g.check.ready.push(playerId);
  else g.check.ready = g.check.ready.filter((id) => id !== playerId);
  return true;
}

function endCheck(g: Game, now: number, resume = !g.check?.paused): void {
  g.check = null;
  if (!HELD.includes(g.phase)) {
    // The answer that shows by itself starts waiting again.
    if (g.auto) g.auto = { ...g.auto, from: now, pausedAt: null };
  } else if (resume && g.pausedAt !== null) {
    g.openedAt += now - g.pausedAt;
    g.pausedAt = null;
  }
}

/** Goes on after the check: with the question that was interrupted, or a step further. */
function pass(g: Game, now: number, quiz?: Quiz): void {
  const interrupted = HELD.includes(g.phase);
  endCheck(g, now, true);
  if (interrupted) return;
  g.results = false;
  forward(g, now, quiz);
  // Nobody has to confirm twice when this led to the next round.
  g.check = null;
  instant(g);
}

function checkTick(g: Game, check: NonNullable<Game['check']>, now: number): boolean {
  if (g.phase === 'lobby') return false;
  if (!g.players.length || g.players.some((p) => !check.ready.includes(p.id))) {
    if (check.since === null) return false;
    check.since = null;
  } else if (check.since === null) check.since = now;
  else if (now < check.since + GO_MS) return false;
  else pass(g, now);
  return true;
}

export const current = (g: Game): Item | undefined => g.items[g.index];
const canChange = (g: Game): boolean => g.settings.change;
/** While the countdown is paused, time stands still for the answers too. */
const time = (g: Game, now: number): number => g.pausedAt ?? now;
const endOf = (g: Game): number | undefined => {
  const seconds = g.phase === 'question' ? limitOf(g.settings) : g.phase === 'ready' ? g.settings.ready
    : g.phase === 'preview' ? Math.max(0, g.settings.lead) : 0;
  return seconds ? g.openedAt + (seconds + g.extra) * 1000 : undefined;
};
const clock = (g: Game): Clock | undefined => {
  const end = endOf(g);
  if (end === undefined) return undefined;
  return { end, span: end - g.openedAt, ...(g.pausedAt === null ? {} : { left: end - g.pausedAt }) };
};
export const deadline = (g: Game): number | undefined => (g.pausedAt === null ? endOf(g) : undefined);

/** Names the hidden answer the audience is waiting for, empty when none is to show by itself. */
function autoKey(g: Game): string {
  const { auto, reveal } = g.settings;
  if (auto <= 0) return '';
  if (g.phase === 'locked' && reveal === 'now') return `${auto}|locked|${g.index}`;
  return g.phase === 'review' && !g.review.shown ? `${auto}|review|${g.review.index}` : '';
}
const autoClock = (g: Game): Clock | undefined => {
  if (g.results || g.check || !g.auto || g.auto.key !== autoKey(g)) return undefined;
  const { from, pausedAt } = g.auto;
  const end = from + g.settings.auto * 1000;
  return { end, span: g.settings.auto * 1000, ...(pausedAt === null ? {} : { left: end - pausedAt }) };
};

/** Without any delay, a hidden answer the audience would be waiting for is shown right away. */
function instant(g: Game): boolean {
  if (g.settings.auto >= 0) return false;
  if (g.phase === 'locked' && g.settings.reveal === 'now') reveal(g);
  else if (g.phase === 'review' && !g.review.shown) g.review.shown = true;
  else return false;
  return true;
}

/** Starts the wait when an answer comes up for showing, and shows it when the wait is over. */
function autoTick(g: Game, now: number): boolean {
  if (instant(g)) return true;
  const key = autoKey(g);
  if (key !== (g.auto?.key ?? '')) {
    g.auto = key ? { key, from: now, pausedAt: null } : null;
    return true;
  }
  const end = autoClock(g)?.end;
  if (end === undefined || g.auto?.pausedAt !== null || now < end) return false;
  g.auto = null;
  if (g.phase === 'locked') reveal(g); else g.review.shown = true;
  return true;
}

/** Stops the countdown to the question, of the open one or of the waiting answer, or lets it go on. Answers are accepted meanwhile. */
export function pause(g: Game, now: number): boolean {
  if (g.check) return false;
  if (g.auto && autoClock(g)) {
    if (g.auto.pausedAt === null) g.auto.pausedAt = now;
    else { g.auto.from += now - g.auto.pausedAt; g.auto.pausedAt = null; }
    return true;
  }
  if (endOf(g) === undefined) return false;
  if (g.pausedAt === null) g.pausedAt = now;
  else { g.openedAt += now - g.pausedAt; g.pausedAt = null; }
  return true;
}

/** Counts down to the current question, or opens it at once when the quiz has no countdown. */
function prepare(g: Game, now: number): void {
  if (!g.settings.ready) return launch(g, now);
  g.phase = 'ready';
  g.openedAt = now;
  g.extra = 0;
  g.pausedAt = null;
}

/** Shows the question, without its options when they are to come later. */
function launch(g: Game, now: number): void {
  if (!g.settings.lead) return openUp(g, now);
  g.phase = 'preview';
  g.openedAt = now;
  g.extra = 0;
  g.pausedAt = null;
}

/** Lets the players answer: the tiebreak, or the current question. */
function openUp(g: Game, now: number): void {
  if (!g.tie) return open(g, now);
  g.phase = 'tiebreak';
  g.openedAt = now;
  g.pausedAt = null;
}

function open(g: Game, now: number): void {
  g.phase = 'question';
  g.openedAt = now;
  g.extra = 0;
  g.pausedAt = null;
  const item = current(g);
  if (item) item.limit = limitOf(g.settings);
}

/** Rules it is too late to change, because everything they decide about has already happened. */
export function frozen(g: Game): (keyof Rules)[] {
  if (g.phase === 'lobby') return [];
  const ahead = (asking(g) || !!g.review.roundId) && (['round', 'ready', 'preview'].includes(g.phase) || g.index + 1 < g.items.length);
  const answering = ahead || g.phase === 'question';
  return [
    ...(answering ? [] : ['timed', 'limit', 'change'] as const),
    ...(ahead ? [] : ['shuffle', 'readyCheck'] as const),
    ...(answering || g.phase === 'locked' ? [] : ['reveal'] as const),
    ...(g.tie || g.phase === 'final' ? ['auto', 'standings', 'board'] as const : []),
    // A tiebreak may still follow.
    ...(g.phase === 'final' && !tieIds(g).length ? ['ready', 'lead', 'letters'] as const : []),
  ];
}

/** Changes the rules of a running game. Points follow the new scoring in the whole game. */
export function setRules(g: Game, rules: Rules, now: number, random: Random = Math.random): void {
  const before = g.settings;
  g.settings = { ...cleanRules(rules), roundIds: before.roundIds };
  const limit = limitOf(g.settings);
  const item = current(g);
  if (g.phase === 'question' && item && limit !== limitOf(before)) {
    // The open question gets the whole new time, counted from now.
    item.limit = limit;
    g.extra = limit ? Math.ceil((time(g, now) - g.openedAt) / 1000) : 0;
    if (!limit && g.pausedAt !== null) { g.openedAt += now - g.pausedAt; g.pausedAt = null; }
  }
  const from = ['round', 'ready', 'preview'].includes(g.phase) ? g.index : g.index + 1;
  if (g.phase === 'ready' && !g.settings.ready) launch(g, now);
  // The wait for the options starts over.
  else if (g.phase === 'preview' && g.settings.lead !== before.lead) launch(g, now);
  if (g.phase === 'round' && !g.results && g.settings.readyCheck !== before.readyCheck) g.check = g.settings.readyCheck ? newCheck() : null;
  // Time stands still for as long as the players are asked whether they are ready.
  if (g.check && HELD.includes(g.phase)) g.pausedAt ??= now;
  if (g.settings.shuffle === before.shuffle || !(asking(g) || g.review.roundId)) return;
  for (const it of g.items.slice(from)) {
    // Answers are kept by position, so a question somebody has answered stays as it is.
    if (!it.plain || it.q.keepOrder || Object.keys(g.answers[it.q.id] ?? {}).length) continue;
    const q = { ...it.q, options: [...it.plain.options], correct: it.plain.correct };
    it.q = g.settings.shuffle ? shuffled(q, random) : q;
  }
}

/** Whether the current walkthrough covers the question. */
const inWalk = (g: Game, it: Item): boolean => !g.review.roundId || it.roundId === g.review.roundId;
/** First question of the walkthrough from `from` on whose answer has not been shown yet, -1 when there is none. */
const unseen = (g: Game, from: number): number => g.items.findIndex((it, i) => i >= Math.max(from, g.review.from) && !it.seen && inWalk(g, it));
const unseenBefore = (g: Game, index: number): number => {
  for (let i = index - 1; i >= g.review.from; i--) {
    const it = g.items[i];
    if (it && !it.seen && inWalk(g, it)) return i;
  }
  return -1;
};

function reveal(g: Game): void {
  g.phase = 'reveal';
  const item = current(g);
  if (item) item.seen = true;
}

/** Whether the current question closes a round whose answers are to be gone through before the next one. */
function walkNext(g: Game): boolean {
  const id = current(g)?.roundId;
  return g.settings.reveal === 'round' && !!id && asking(g) && g.items[g.index + 1]?.roundId !== id
    && g.items.some((it, i) => i >= g.review.from && it.roundId === id && !it.seen);
}

function walkRound(g: Game): void {
  g.review = { from: g.review.from, index: g.index, shown: false, roundId: current(g)?.roundId };
  g.review.index = Math.max(0, unseen(g, 0));
  g.phase = 'reviewIntro';
}

/** Where the game goes when there is nothing more to ask. */
function endQuestions(g: Game): void {
  delete g.review.roundId;
  if (!g.items.length) { Object.assign(g, newGame(g.players, g.settings)); return; }
  g.index = g.items.length - 1;
  g.phase = unseen(g, 0) >= 0 ? 'reviewIntro' : 'final';
}

/** Takes questions that were not finished out of the game, so nobody loses points for them. */
function dropUnasked(g: Game, unwanted: (it: Item) => boolean): number {
  const from = ['locked', 'reveal', 'score', 'reviewIntro', 'review'].includes(g.phase) ? g.index + 1 : g.index;
  const gone = g.items.filter((it, i) => i >= from && unwanted(it));
  g.items = g.items.filter((it) => !gone.includes(it));
  for (const it of gone) delete g.answers[it.q.id];
  for (const roundId of new Set(gone.map((it) => it.roundId))) {
    const left = g.items.filter((it) => it.roundId === roundId);
    for (const it of left) it.of = left.length;
  }
  return from;
}

export const canSkip = (g: Game): boolean => !g.tie && ['round', 'ready', 'preview', 'question', 'locked', 'reveal'].includes(g.phase);
const asking = (g: Game): boolean => canSkip(g) || g.summary === 'ask';
const reviewing = (g: Game): boolean => g.phase === 'review' || g.summary === 'review';
/** Index of the question the game is at. */
const position = (g: Game): number => (reviewing(g) ? g.review.index : g.index);

export function skipRound(g: Game): boolean {
  const roundId = current(g)?.roundId;
  if (!canSkip(g) || !roundId || covered(g)) return false;
  g.check = null;
  const from = dropUnasked(g, (it) => it.roundId === roundId);
  if (from > 0 && g.items[from - 1]?.roundId === roundId) {
    g.index = from - 1;
    if (walkNext(g)) { walkRound(g); return true; }
  }
  if (from >= g.items.length) endQuestions(g);
  else { g.index = from; toRound(g); }
  return true;
}

/** Where the game goes when the rest of the walkthrough is left out, nothing when there is none. */
function skipTarget(g: Game): AdminView['skipTo'] {
  if (g.phase !== 'reviewIntro' && g.phase !== 'review') return undefined;
  if (!g.review.roundId || (g.index + 1 === g.items.length && !restUnseen(g))) return 'results';
  return g.settings.standings ? 'score' : 'on';
}

/** Leaves the rest of the walkthrough out: straight to the score of the round, or to the final ranking. */
export function skipAnswers(g: Game, now: number): boolean {
  const to = skipTarget(g);
  if (!to || g.check) return false;
  if (g.review.roundId) closeRoundWalk(g);
  if (to === 'results') g.phase = 'final';
  else if (to === 'on') advance(g, now);
  else { g.phase = 'score'; g.summary = 'ask'; }
  return true;
}

/** Only a question that is on the screens can be withdrawn, not one still to come. */
export const canWithdraw = (g: Game): boolean => !!stage(g);

/** Takes the question on stage out of the game, with its answers and points, and goes on to the next one. */
export function withdraw(g: Game, quiz: Quiz, now: number): boolean {
  const s = stage(g);
  if (!s || g.check) return false;
  const { id } = s.item.q;
  g.auto = null;
  g.pausedAt = null;
  if (g.tie) {
    // It is among the used ones already, so another one takes its place while there is any.
    g.ties = g.ties.filter((x) => x.item.q.id !== id);
    g.tie = null;
    g.champion = null;
    g.phase = 'final';
    startTie(g, quiz, now);
    return true;
  }
  const { roundId } = s.item;
  g.usedTie.push(id);
  g.items.splice(s.index, 1);
  delete g.answers[id];
  const left = g.items.filter((it) => it.roundId === roundId);
  left.forEach((it, i) => { it.no = i + 1; it.of = left.length; });
  const before = g.items[s.index - 1];
  const sameBefore = before?.roundId === roundId && s.index > g.review.from;
  if (g.phase === 'review') {
    g.index--;
    // As if the answer before it had just been shown, so the score of the round is not lost.
    g.review.index = s.index - 1;
    g.review.shown = true;
    if (!g.items.length) endQuestions(g);
    else if (sameBefore && g.items[unseen(g, s.index)]?.roundId !== roundId && scoreNext(g)) { g.phase = 'score'; g.summary = 'review'; }
    else nextReview(g, now);
  } else if (g.items[s.index]?.roundId === roundId) {
    prepare(g, now);
  } else if (sameBefore) {
    g.index = s.index - 1;
    g.phase = 'reveal';
    if (before.seen && scoreNext(g)) { g.phase = 'score'; g.summary = 'ask'; }
    else advance(g, now);
  } else if (s.index < g.items.length) {
    toRound(g);
  } else {
    endQuestions(g);
  }
  instant(g);
  return true;
}

export function finish(g: Game, to: 'answers' | 'results'): boolean {
  if (g.phase === 'lobby' || g.phase === 'final') return false;
  g.check = null;
  if (asking(g) || g.review.roundId) {
    dropUnasked(g, () => true);
    endQuestions(g);
  }
  if (g.items.length && (to === 'results' || g.tie || g.phase === 'score')) g.phase = 'final';
  g.tie = null;
  g.summary = null;
  g.results = false;
  return true;
}

export function extend(g: Game, seconds: number): boolean {
  if (g.check || !(seconds > 0 && seconds <= 600)) return false;
  if (g.auto && autoClock(g)) { g.auto.from += Math.round(seconds) * 1000; return true; }
  if (endOf(g) === undefined) return false;
  g.extra += Math.round(seconds);
  return true;
}

function advance(g: Game, now: number): void {
  if (walkNext(g)) return walkRound(g);
  const before = current(g);
  if (g.index + 1 >= g.items.length) return endQuestions(g);
  g.index++;
  if (current(g)?.roundId !== before?.roundId) toRound(g);
  else prepare(g, now);
}

function nextReview(g: Game, now: number): void {
  const at = unseen(g, g.review.index + 1);
  if (at >= 0) { g.phase = 'review'; g.review = { ...g.review, index: at, shown: false }; return; }
  if (!g.review.roundId) { g.phase = 'final'; return; }
  closeRoundWalk(g);
  advance(g, now);
}

/** The answers of the round count as known from now on. */
function closeRoundWalk(g: Game): void {
  g.items.forEach((it, i) => { if (i >= g.review.from && inWalk(g, it)) it.seen = true; });
  delete g.review.roundId;
}

/** Whether the standings come over the whole screen now, after an answer or after those of a whole round. At the end there are the results. */
function scoreNext(g: Game): boolean {
  const { phase, settings } = g;
  if (phase !== 'reveal' && !(phase === 'review' && g.review.shown)) return false;
  if (!settings.standings || settings.reveal === 'end' || boardOf(settings) === 'side' || walkNext(g)) return false;
  const at = position(g);
  const following = g.items[reviewing(g) ? unseen(g, at + 1) : at + 1];
  return !isLast(g, at) && (settings.reveal === 'now' || following?.roundId !== g.items[at]?.roundId);
}

export function next(g: Game, quiz: Quiz, now: number): void {
  if (g.phase === 'lobby') return;
  if (g.check) return pass(g, now, quiz);
  if (g.results) { showResults(g, false, now); return; }
  forward(g, now, quiz);
  instant(g);
}

function forward(g: Game, now: number, quiz?: Quiz): void {
  switch (g.phase) {
    case 'round': return prepare(g, now);
    case 'ready': return launch(g, now);
    case 'preview': return openUp(g, now);
    case 'question':
      // With a time limit the answers are locked first, by the clock or by the quizmaster.
      if (limitOf(g.settings)) { g.phase = 'locked'; return; }
      if (g.settings.reveal === 'now') return reveal(g);
      return advance(g, now);
    case 'locked':
      if (g.settings.reveal === 'now') return reveal(g);
      return advance(g, now);
    case 'reveal':
      if (scoreNext(g)) { g.phase = 'score'; g.summary = 'ask'; return; }
      return advance(g, now);
    case 'score': {
      const from = g.summary;
      g.summary = null;
      return from === 'review' ? nextReview(g, now) : advance(g, now);
    }
    case 'reviewIntro':
      g.phase = 'review';
      g.review.index = Math.max(0, unseen(g, 0));
      g.review.shown = false;
      return;
    case 'review':
      if (!g.review.shown) g.review.shown = true;
      else if (scoreNext(g)) { g.phase = 'score'; g.summary = 'review'; }
      else nextReview(g, now);
      return;
    case 'tiebreak':
      if (!g.tie) { g.phase = 'final'; return; }
      if (!g.tie.done) return finishTie(g);
      if (g.tie.winner || !quiz || !startTie(g, quiz, now)) { g.phase = 'final'; g.tie = null; }
      return;
    default:
  }
}

/** Going back hides the answer first, unless it would show again at once. */
const canHide = (g: Game): boolean => g.review.shown && g.settings.auto >= 0;

export function canBack(g: Game): boolean {
  if (covered(g)) return true;
  if (g.tie || g.results) return false;
  if (g.phase === 'score') return true;
  if (g.phase === 'review') return canHide(g) || unseenBefore(g, g.review.index) >= 0;
  if (g.settings.scoring === 'speed') return false;
  if (g.phase === 'locked') return true;
  if (g.settings.reveal === 'now') return false;
  // A question whose answer everybody has seen must not be opened again.
  if (g.phase === 'reviewIntro') return !current(g)?.seen;
  return ['round', 'ready', 'preview', 'question'].includes(g.phase) && g.index > g.review.from && !g.items[g.index - 1]?.seen;
}

/** Undo for an accidental click. Going back reopens the previous question with its answers kept. */
export function back(g: Game, now: number): void {
  if (!canBack(g)) return;
  if (covered(g)) return endCheck(g, now);
  g.check = null;
  if (g.phase === 'score') { g.phase = g.summary === 'review' ? 'review' : 'reveal'; g.summary = null; return; }
  if (g.phase === 'review') {
    if (canHide(g)) g.review.shown = false;
    else { g.review.index = unseenBefore(g, g.review.index); g.review.shown = true; }
    return;
  }
  // A locked question is opened again, anything else returns to the one before.
  if (g.phase !== 'reviewIntro' && g.phase !== 'locked') g.index--;
  delete g.review.roundId;
  open(g, now);
}

/** Goes on when everybody is ready. Opens the question after its countdown. Closes it when time is up, or when everybody online has given an answer that is final. Shows the answer when it is set to come by itself. */
export function tick(g: Game, online: (id: string) => boolean, now: number): boolean {
  if (g.phase === 'tiebreak' && g.tie && !g.tie.done) {
    const tie = g.tie;
    if (tie.ids.every((id) => tie.answers[id])) { finishTie(g); return true; }
    return false;
  }
  if (g.check) return checkTick(g, g.check, now);
  if (g.results) return false;
  if (autoTick(g, now)) return true;
  const end = deadline(g);
  if (g.phase === 'ready' && end && now >= end) { launch(g, now); return true; }
  if (g.phase === 'preview' && end && now >= end) { openUp(g, now); return true; }
  if (g.phase !== 'question') return false;
  const given = g.answers[current(g)?.q.id ?? ''] ?? {};
  const waiting = g.players.filter((p) => online(p.id) && !given[p.id]);
  const allIn = limitOf(g.settings) > 0 && !canChange(g) && Object.keys(given).length > 0 && !waiting.length;
  if (!allIn && !(end && now >= end)) return false;
  g.phase = 'locked';
  instant(g);
  return true;
}

export function answer(g: Game, playerId: string, questionId: string, i: number, now: number): boolean {
  const options = onStage(g)?.q.options.length ?? 0;
  if (!Number.isInteger(i) || i < 0 || i >= options || !g.players.some((p) => p.id === playerId)) return false;
  if (g.phase === 'tiebreak' && g.tie && !g.tie.done) {
    if (g.tie.item.q.id !== questionId || !g.tie.ids.includes(playerId) || g.tie.answers[playerId]) return false;
    g.tie.answers[playerId] = { i, ms: now - g.openedAt };
    return true;
  }
  const item = current(g);
  if (g.phase !== 'question' || g.check || !item || item.q.id !== questionId) return false;
  const end = deadline(g);
  if (end && now > end) return false;
  const given = (g.answers[questionId] ??= {});
  if (given[playerId] && !canChange(g)) return false;
  // Tapping the same option again must not make the answer look slower.
  const before = given[playerId];
  if (before?.i !== i) given[playerId] = { i, ms: time(g, now) - g.openedAt, ...(before && { was: [...(before.was ?? []), before.i] }) };
  return true;
}

const worth = (it: Item): number => it.q.points ?? 1;

function pointsFor(g: Game, it: Item, a: Answer | undefined): number {
  if (!a || a.i !== it.q.correct) return 0;
  if (g.settings.scoring === 'correct') return 1;
  if (g.settings.scoring === 'question') return worth(it);
  if (g.settings.scoring === 'difficulty') {
    // Out of those who answered, so a player who joins later does not change the points of earlier questions.
    const given = Object.values(g.answers[it.q.id] ?? {});
    const wrong = given.filter((x) => x.i !== it.q.correct).length;
    return given.length > 1 ? Math.round(100 + (900 * wrong) / (given.length - 1)) : 1000;
  }
  const share = Math.min(1, Math.max(0, a.ms / ((it.limit || g.settings.limit) * 1000)));
  return Math.round(1000 * (1 - share / 2));
}

/** Questions whose answers the audience knows once the one at `index` has been shown. */
const known = (g: Game, index: number) => (it: Item, i: number): boolean =>
  i === index || i < g.review.from || !!it.seen || (reviewing(g) && i < index && inWalk(g, it));

/** Questions whose answers everybody knows at this moment, so points for them give nothing away. */
function knownNow(g: Game): (it: Item, i: number) => boolean {
  if (g.tie || g.phase === 'final') return () => true;
  const at = position(g);
  const counts = known(g, at);
  const shown = g.phase === 'score' || !!stage(g)?.shown;
  return (it, i) => counts(it, i) && (i !== at || shown || !!it.seen || i < g.review.from);
}

const pointsOf = (g: Game, playerId: string, counts: (it: Item, i: number) => boolean): number =>
  g.items.reduce((sum, it, i) => sum + (counts(it, i) ? pointsFor(g, it, g.answers[it.q.id]?.[playerId]) : 0), 0);

/** Ranking from all questions, or from those that `counts` lets through. Equal points share a rank. */
export function ranking(g: Game, counts: (it: Item, i: number) => boolean = () => true): RankRow[] {
  const rows = g.players.map((p) => ({
    id: p.id, name: p.name, rank: 0,
    points: pointsOf(g, p.id, counts),
  }));
  const first = (r: RankRow): number => (r.id === g.champion ? 0 : 1);
  rows.sort((a, b) => b.points - a.points || first(a) - first(b) || a.name.localeCompare(b.name, t.locale));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    const same = prev && prev.points === r.points && prev.id !== g.champion;
    r.rank = same ? prev.rank : i + 1;
  });
  return rows;
}

/** The ranking without the points `added` last; none when they are the first ones anybody sees. */
function rankingBefore(g: Game, index: number, added: (it: Item, i: number) => boolean): RankRow[] | undefined {
  const counts = (it: Item, i: number): boolean => known(g, index)(it, i) && !added(it, i);
  return g.items.some(counts) ? ranking(g, counts) : undefined;
}

const tieIds = (g: Game): string[] => {
  const top = ranking(g).filter((r) => r.rank === 1 && r.points > 0);
  return top.length > 1 ? top.map((r) => r.id) : [];
};

function tiePool(g: Game, quiz: Quiz): Item[] {
  const used = new Set([...g.usedTie, ...g.items.map((it) => it.q.id)]);
  return quiz.rounds.filter((r) => r.kind === 'tiebreak').flatMap((r) => itemsOf(quiz, r.id, g.settings.shuffle)).filter((it) => !used.has(it.q.id));
}

/** Only players sharing the first place answer; the fastest correct answer wins. */
export function startTie(g: Game, quiz: Quiz, now: number): boolean {
  const ids = tieIds(g);
  const item = tiePool(g, quiz)[0];
  if (!['final', 'tiebreak'].includes(g.phase) || !ids.length || !item) return false;
  g.usedTie.push(item.q.id);
  g.tie = { ids, item, answers: {}, done: false, winner: null };
  prepare(g, now);
  return true;
}

function finishTie(g: Game): void {
  const tie = g.tie;
  if (!tie) return;
  const right = Object.entries(tie.answers).filter(([, a]) => a.i === tie.item.q.correct).sort((a, b) => a[1].ms - b[1].ms);
  tie.done = true;
  tie.winner = right[0]?.[0] ?? null;
  g.champion = tie.winner;
  g.ties.push({ ids: tie.ids, item: tie.item, answers: tie.answers, winner: tie.winner });
}

const same = (a: string, b: string): boolean => a.localeCompare(b, t.locale, { sensitivity: 'accent' }) === 0;

/**
 * Adds a player, or gives a returning one the old seat. Names are unique, so the name alone
 * is enough to come back from another phone. While the seat is in use, that phone has to
 * confirm it with `takeOver`; otherwise two people of the same name would push each other out.
 * `says` has the refusals in the language of the phones.
 */
export function join(
  g: Game, id: string, name: string, online: (id: string) => boolean, takeOver = false, says: Messages['server'] = t.server,
): { player: Player; replaced?: string } | { error: string; taken?: boolean } {
  const mine = g.players.find((p) => p.id === id);
  // The phone was away when the quizmaster renamed it and still knows the old name.
  const was = mine?.was;
  delete mine?.was;
  if (mine && was === name) return { player: mine };
  const holder = g.players.find((p) => p.id !== id && same(p.name, name));
  if (holder && !mine) {
    if (online(holder.id) && !takeOver) return { error: says.nameTaken(holder.name), taken: true };
    const replaced = holder.id;
    rename(g, replaced, id);
    return { player: holder, replaced };
  }
  if (mine) {
    if (g.phase === 'lobby') {
      if (holder) return { error: says.nameUsed };
      mine.name = name;
    }
    return { player: mine };
  }
  if (g.players.length >= 200) return { error: says.full };
  const player = { id, name };
  g.players.push(player);
  return { player };
}

function rename(g: Game, from: string, to: string): void {
  for (const p of g.players) if (p.id === from) p.id = to;
  if (g.check) g.check.ready = g.check.ready.map((x) => (x === from ? to : x));
  // The open tiebreak shares its answers with the list of the decided ones.
  for (const given of new Set([...Object.values(g.answers), ...[g.tie, ...g.ties].flatMap((x) => (x ? [x.answers] : []))])) {
    const a = given[from];
    if (a) { given[to] = a; delete given[from]; }
  }
  for (const tie of [g.tie, ...g.ties]) {
    if (!tie) continue;
    tie.ids = tie.ids.map((x) => (x === from ? to : x));
    if (tie.winner === from) tie.winner = to;
  }
  if (g.champion === from) g.champion = to;
}

/** Gives a player another name, unless somebody else has it. */
export function renamePlayer(g: Game, id: string, name: string, online: (id: string) => boolean): boolean {
  const player = g.players.find((p) => p.id === id);
  if (!player || !name || g.players.some((p) => p !== player && same(p.name, name))) return false;
  if (!online(id)) player.was ??= player.name;
  player.name = name;
  return true;
}

export function removePlayer(g: Game, id: string): void {
  g.players = g.players.filter((p) => p.id !== id);
  if (g.check) g.check.ready = g.check.ready.filter((x) => x !== id);
  for (const given of Object.values(g.answers)) delete given[id];
  if (g.tie) g.tie.ids = g.tie.ids.filter((x) => x !== id);
  for (const tie of g.ties) {
    tie.ids = tie.ids.filter((x) => x !== id);
    delete tie.answers[id];
    if (tie.winner === id) tie.winner = null;
  }
  if (g.champion === id) g.champion = null;
}

const nameOf = (g: Game, id: string): string => g.players.find((p) => p.id === id)?.name ?? '';

const placeOf = (g: Game, index: number): Place | undefined => {
  const it = g.items[index];
  if (!it) return undefined;
  const rounds = [...new Set(g.items.map((x) => x.roundId))];
  return {
    round: it.round, no: it.no, of: it.of, total: index + 1, totalOf: g.items.length,
    roundNo: rounds.indexOf(it.roundId) + 1, roundOf: rounds.length,
    ...(g.settings.scoring === 'question' && { worth: worth(it) }),
  };
};

/** Everything the results page and the exports need. Questions that are still open or have not been asked are left out. */
export function report(g: Game, title: string, endedAt: number | null): Report {
  const over = !!g.tie || g.phase === 'final';
  const closed = g.items.filter((_, i) => over || i < g.index || (i === g.index && !['round', 'ready', 'preview', 'question'].includes(g.phase)));
  const limit = limitOf(g.settings);
  return {
    id: String(g.startedAt), title, startedAt: g.startedAt, endedAt, total: g.items.length, scoring: g.settings.scoring, champion: g.champion,
    players: g.players.map(({ id, name }) => ({ id, name })),
    rounds: [...new Map(closed.map((it) => [it.roundId, { id: it.roundId, title: it.round || t.untitledRound }])).values()],
    questions: closed.map((it, i) => ({
      id: it.q.id, roundId: it.roundId, no: i + 1, text: it.q.text, options: it.q.options, correct: it.q.correct,
      ...(it.q.explain && { explain: it.q.explain }), ...(it.q.image && { image: it.q.image }),
      ...((it.limit ?? limit) > 0 && { limit: it.limit ?? limit }),
      ...(g.settings.scoring === 'question' && { worth: worth(it) }),
      answers: Object.fromEntries(Object.entries(g.answers[it.q.id] ?? {}).map(([id, a]) => [id, { ...a, points: pointsFor(g, it, a) }])),
    })),
    ties: g.ties.map(({ ids, item: { q }, answers, winner }) => ({ text: q.text, options: q.options, correct: q.correct, ids, answers, winner })),
  };
}

/** The question on stage now, whichever phase it is, and whether its answer may be seen. */
function stage(g: Game): { item: Item; shown: boolean; given: Record<string, Answer>; index: number } | null {
  if (['preview', 'tiebreak'].includes(g.phase) && g.tie) return { item: g.tie.item, shown: g.tie.done, given: g.tie.answers, index: -1 };
  const inReview = g.phase === 'review';
  if (!inReview && !['preview', 'question', 'locked', 'reveal'].includes(g.phase)) return null;
  const index = inReview ? g.review.index : g.index;
  const item = g.items[index];
  return item ? { item, shown: inReview ? g.review.shown : g.phase === 'reveal', given: g.answers[item.q.id] ?? {}, index } : null;
}

/** Nothing more is to be revealed after this one, so the standings wait for the final screen. */
function isLast(g: Game, index: number): boolean {
  if (!reviewing(g)) return index + 1 === g.items.length && unseen(g, 0) < 0;
  return unseen(g, index + 1) < 0 && (!g.review.roundId || (g.index + 1 === g.items.length && !restUnseen(g)));
}
/** Whether answers from other rounds wait for the final walkthrough, e.g. after the rule was changed. */
const restUnseen = (g: Game): boolean => g.items.some((it, i) => i >= g.review.from && i <= g.index && !it.seen && !inWalk(g, it));

function afterStep(g: Game): AdminView['after'] {
  if (walkNext(g)) return 'answers';
  if (!g.review.roundId || !reviewing(g) || unseen(g, g.review.index + 1) >= 0) return undefined;
  return g.index + 1 < g.items.length ? 'round' : restUnseen(g) ? 'rest' : undefined;
}

/** Where the game is, for the screens between questions too. */
const placeNow = (g: Game, s: { index: number } | null): Place | undefined =>
  g.phase === 'ready' && g.tie ? undefined
    : ['round', 'ready', 'score'].includes(g.phase) ? placeOf(g, position(g))
    : g.phase === 'reviewIntro' ? (g.review.roundId ? placeOf(g, g.index) : undefined)
      : s && s.index >= 0 ? placeOf(g, s.index) : undefined;

/** The most points one can have, where it is known beforehand. */
const maxPoints = (g: Game): number | undefined => {
  if (g.settings.scoring === 'correct') return g.items.length;
  return g.settings.scoring === 'question' ? g.items.reduce((n, it) => n + worth(it), 0) : undefined;
};

/** The standings as far as everybody knows them, none before the first points and none that would give the winner away. */
function standingsNow(g: Game): Pick<TvView, 'ranking' | 'previous'> | undefined {
  if (g.tie || ['lobby', 'final'].includes(g.phase)) return undefined;
  const s = stage(g);
  const at = position(g);
  const counts = knownNow(g);
  if (!g.items.some(counts) || ((s?.shown || g.phase === 'score') && isLast(g, at))) return undefined;
  const round = g.items[at]?.roundId;
  const side = boardOf(g.settings) === 'side';
  if (g.phase === 'score') return { ranking: ranking(g, counts), previous: rankingBefore(g, at, (it, i) => (g.settings.reveal === 'now' && !side ? i === at : it.roundId === round)) };
  // The whole screen is taken only when they change.
  if (!side) return undefined;
  return { ranking: ranking(g, counts), previous: s?.shown ? rankingBefore(g, at, (_, i) => i === at) : undefined };
}

/** Few enough players to name them, once at least half of the others are done. */
const LAST_ONES = 5;
function lastOf(voters: Player[], done: (id: string) => boolean): string[] | undefined {
  const missing = voters.filter((p) => !done(p.id));
  return missing.length && missing.length <= Math.min(LAST_ONES, Math.floor(voters.length / 2)) ? missing.map((p) => p.name) : undefined;
}
function waitingFor(g: Game, voters: Player[], given: Record<string, Answer>): string[] | undefined {
  if (g.phase !== 'question' && !(g.phase === 'tiebreak' && !g.tie?.done)) return undefined;
  return lastOf(voters, (id) => !!given[id]);
}
const checkView = (g: Game): Check | undefined => (g.check ? { ready: g.check.ready.length, of: g.players.length } : undefined);

type FromGame = Pick<AdminView,
  'phase' | 'settings' | 'players' | 'place' | 'question' | 'shown' | 'last' | 'upcoming' | 'clock' | 'auto' | 'maxPoints' | 'canBack' | 'canSkip' | 'skipTo' | 'canWithdraw' | 'canExtend' | 'results' | 'noResults' | 'check' | 'noCheck' | 'walk' | 'unseen' | 'reviewing' | 'roundWalk' | 'after' | 'scoreNext' | 'frozen' | 'tie'>;

/** The quizmaster sees everything, including the correct answer and what players have just picked. */
export function adminView(g: Game, quiz: Quiz, online: (id: string) => boolean, ping: (id: string) => number | null): FromGame {
  const s = stage(g);
  const check = checkView(g);
  const rows = new Map(ranking(g).map((r) => [r.id, r]));
  const upcoming = g.phase === 'ready' && g.tie ? g.tie.item
    : ['round', 'ready'].includes(g.phase) ? g.items[g.index]
    : g.phase === 'reviewIntro' ? g.items[unseen(g, 0)]
      : reviewing(g) ? g.items[unseen(g, g.review.index + 1)] ?? (g.review.roundId ? g.items[g.index + 1] : undefined)
        : asking(g) ? g.items[g.index + 1] : undefined;
  const hidden = g.items.map((it, i) => (i >= g.review.from && i <= g.index && !it.seen ? i : -1)).filter((i) => i >= 0);
  return {
    phase: g.phase, settings: g.settings,
    players: g.players.map((p) => ({
      id: p.id, name: p.name, online: online(p.id), ping: ping(p.id), answer: s?.given[p.id]?.i, ...(g.check && { ready: g.check.ready.includes(p.id) }),
      points: rows.get(p.id)?.points ?? 0, rank: rows.get(p.id)?.rank ?? 0,
      // Those the game waits for come first, so nobody has to look for them in a long list.
    })).sort((a, b) => Number(!!a.ready) - Number(!!b.ready) || a.rank - b.rank || a.name.localeCompare(b.name, t.locale)),
    place: placeNow(g, s),
    question: s?.item.q,
    shown: !!s?.shown,
    last: g.phase === 'score' ? isLast(g, position(g)) : !!s && isLast(g, s.index),
    upcoming: upcoming?.q.text,
    clock: g.check ? undefined : clock(g),
    auto: autoClock(g),
    maxPoints: maxPoints(g),
    canBack: canBack(g),
    canSkip: canSkip(g),
    skipTo: skipTarget(g),
    canWithdraw: canWithdraw(g),
    canExtend: canExtend(g),
    results: g.results,
    noResults: noResults(g),
    check: check && { ...check, over: covered(g) },
    noCheck: noCheck(g),
    walk: hidden.some((i) => i !== g.index || g.settings.reveal !== 'now'),
    unseen: hidden.some((i) => i !== g.index || g.phase === 'locked'),
    reviewing: reviewing(g),
    roundWalk: !!g.review.roundId,
    after: afterStep(g),
    scoreNext: scoreNext(g),
    frozen: frozen(g),
    tie: tieView(g, quiz),
  };
}

function tieView(g: Game, quiz: Quiz): AdminView['tie'] {
  if (g.tie) {
    return {
      names: g.tie.ids.map((id) => nameOf(g, id)), done: g.tie.done, left: tiePool(g, quiz).length,
      winner: g.tie.winner ? nameOf(g, g.tie.winner) : undefined,
    };
  }
  const ids = g.phase === 'final' ? tieIds(g) : [];
  return ids.length ? { names: ids.map((id) => nameOf(g, id)), done: false, left: tiePool(g, quiz).length } : undefined;
}

export interface Look { qr: boolean; /** Name the last players without an answer. */ waiting?: boolean; motion: boolean; lang: string; theme: Theme; mode: Mode }

/** Everything the audience may see. Notes and file names, which could give the answer away, stay out. */
export function tvView(g: Game, quiz: Quiz, settings: Settings, online: (id: string) => boolean, { waiting, ...look }: Look): TvView {
  const s = stage(g);
  const inLobby = g.phase === 'lobby';
  const rounds = quiz.rounds.filter((r) => settings.roundIds.includes(r.id));
  const voters = g.tie ? g.players.filter((p) => g.tie?.ids.includes(p.id)) : g.players;
  const view: TvView = {
    phase: g.phase, title: quiz.title, settings: inLobby ? settings : g.settings,
    counts: { rounds: rounds.length, questions: rounds.flatMap((r) => r.questions).filter((q) => !problems(q).length).length },
    players: inLobby ? g.players.map((p) => ({ name: p.name, online: online(p.id), ...(g.check && { ready: g.check.ready.includes(p.id) }) })) : [],
    answered: s ? voters.filter((p) => s.given[p.id]).length : 0,
    answering: voters.length,
    place: placeNow(g, s),
    clock: clock(g), ...look,
  };
  if (g.check) {
    view.check = checkView(g);
    if (waiting && !inLobby) view.waiting = lastOf(g.players, (id) => !!g.check?.ready.includes(id));
  }
  if (covered(g)) {
    // The standings in the side panel stay where they are.
    const ranking = g.settings.standings && boardOf(g.settings) === 'side' ? standingsNow(g)?.ranking : undefined;
    return { ...view, phase: 'check', place: undefined, clock: undefined, ranking };
  }
  if (g.results) return { ...view, phase: 'score', place: undefined, results: true, wide: true, ranking: ranking(g, knownNow(g)) };
  if (s) {
    const { q } = s.item;
    const early = g.phase === 'preview';
    if (waiting) view.waiting = waitingFor(g, voters, s.given);
    view.question = { key: q.id, text: q.text, options: early ? [] : q.options, slots: q.options.length, image: !!q.image, audio: !!q.audio, worth: view.place?.worth };
    if (s.shown) {
      view.question.correct = q.correct;
      view.question.explain = q.explain;
      view.question.votes = q.options.map((_, i) => voters.filter((p) => s.given[p.id]?.i === i).map((p) => p.name));
      view.question.missing = voters.filter((p) => !s.given[p.id]).map((p) => p.name);
    }
  }
  if (g.settings.standings) {
    view.wide = g.phase === 'score' && boardOf(g.settings) === 'full';
    Object.assign(view, standingsNow(g));
  }
  if (g.phase === 'final') {
    view.ranking = ranking(g);
    view.maxPoints = maxPoints(g);
  }
  const tie = tieView(g, quiz);
  if (tie) view.tie = { names: tie.names, done: tie.done, winner: tie.winner };
  return view;
}

/** The question on stage and whether it is being asked right now, even before its options are shown. */
export function onStage(g: Game): { q: Question; asking: boolean } | null {
  const s = g.results || g.check ? null : stage(g);
  return s && { q: s.item.q, asking: ['preview', 'question'].includes(g.phase) || (g.phase === 'tiebreak' && !s.shown) };
}

/** Places of the final ranking on a phone. The player is in the middle, except near the top and the bottom. */
const NEAR = 5;

/** Everything one phone may know. The correct answer must never get here early. */
export function phoneView(g: Game, playerId: string, title = ''): PhoneView {
  const s = stage(g);
  const view: PhoneView = { phase: g.phase, name: nameOf(g, playerId) };
  if (g.phase === 'lobby') view.title = title;
  else view.points = pointsOf(g, playerId, knownNow(g));
  if (g.check) view.ready = g.check.ready.includes(playerId);
  if (covered(g)) return { ...view, phase: 'check' };
  if (g.results) return { ...view, phase: 'score' };
  if (['round', 'ready', 'reviewIntro'].includes(g.phase)) view.place = placeNow(g, null);
  if (g.phase === 'ready') view.clock = clock(g);
  if (g.phase === 'score') {
    view.place = placeOf(g, position(g));
  }
  if (g.tie) {
    view.tie = {
      playing: g.tie.ids.includes(playerId), names: g.tie.ids.map((id) => nameOf(g, id)), done: g.tie.done,
      winner: g.tie.winner ? nameOf(g, g.tie.winner) : undefined,
    };
  }
  if (s) {
    const { q } = s.item;
    const isTie = !!g.tie;
    view.key = q.id;
    view.place = s.index >= 0 ? placeOf(g, s.index) : undefined;
    view.question = {
      text: q.text, options: g.phase === 'preview' ? [] : g.settings.letters ? q.options.map(() => '') : q.options, slots: q.options.length,
      ...(g.settings.letters && { letters: true }),
      media: q.image && q.audio ? 'both' : q.image ? 'image' : q.audio ? 'audio' : undefined,
    };
    view.mine = s.given[playerId]?.i;
    view.open = g.phase === 'question' || (g.phase === 'tiebreak' && !s.shown && !!view.tie?.playing);
    if (g.phase === 'preview') view.timed = !isTie && limitOf(g.settings) > 0;
    view.canChange = !isTie && canChange(g);
    view.clock = clock(g);
    if (s.shown) {
      view.question.correct = q.correct;
      view.question.explain = q.explain;
    }
  }
  if (g.phase === 'final') {
    const rows = ranking(g);
    const at = rows.findIndex((r) => r.id === playerId);
    const row = rows[at];
    // Without the ids, which are what a phone proves itself with.
    if (row && rows.length > 1) view.near = rows.slice(Math.max(0, Math.min(at - 2, rows.length - NEAR))).slice(0, NEAR).map((r) => ({ name: r.name, points: r.points, rank: r.rank, ...(r === row && { me: true }) }));
    view.rank = row?.rank;
    view.maxPoints = maxPoints(g);
  }
  return view;
}
