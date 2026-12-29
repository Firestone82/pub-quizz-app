import { isLang, t } from './i18n';
import type { Question, Quiz, Round, RoundKind, Rules, Source } from './types';

export const LETTERS = 'ABCDEF';
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;
export const MAX_POINTS = 1000;

export const BASE_RULES: Rules = { reveal: 'end', auto: 0, readyCheck: false, ready: 0, lead: 0, scoring: 'correct', timed: false, limit: 20, change: true, letters: false, shuffle: false, standings: true, board: 'side', lang: '' };

/** Rounds are kept, listed and played in this order; within one kind the author decides. */
const KINDS: RoundKind[] = ['main', 'extra', 'tiebreak'];
export const sortRounds = (rounds: Round[]): Round[] => [...rounds].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));

const oneOf = <T extends string>(v: unknown, all: readonly T[], otherwise: T): T => (all.includes(v as T) ? (v as T) : otherwise);

export function cleanRules(raw: Partial<Rules> | undefined): Rules {
  const limit = Math.round(Number(raw?.limit)) || 0;
  return {
    auto: Math.min(120, Math.max(-1, Math.round(Number(raw?.auto)) || 0)),
    readyCheck: raw?.readyCheck === true,
    ready: Math.min(60, Math.max(0, Math.round(Number(raw?.ready)) || 0)),
    lead: Math.min(60, Math.max(-1, Math.round(Number(raw?.lead)) || 0)),
    reveal: oneOf(raw?.reveal, ['end', 'round', 'now'], 'end'),
    scoring: oneOf(raw?.scoring, ['correct', 'question', 'speed', 'difficulty'], 'correct'),
    // Older versions had no switch: a limit of zero meant no limit.
    timed: typeof raw?.timed === 'boolean' ? raw.timed : limit > 0,
    limit: limit > 0 ? Math.min(600, Math.max(3, limit)) : BASE_RULES.limit,
    // Before it had a setting of its own, only points for speed ruled a change out.
    change: typeof raw?.change === 'boolean' ? raw.change : raw?.scoring !== 'speed',
    letters: raw?.letters === true,
    shuffle: raw?.shuffle === true,
    // It used to be a plain switch.
    // It used to say when they show and where at once.
    standings: raw?.standings !== false && (raw?.standings as unknown) !== 'never',
    board: (raw?.standings as unknown) === 'full' ? 'full' : oneOf(raw?.board, ['side', 'full'], (raw?.standings as unknown) === 'round' ? 'full' : 'side'),
    lang: isLang(raw?.lang) ? raw.lang : '',
  };
}

/** Where the standings really are. Answers shown all at once, after a round or at the end, are followed by the whole screen. */
export const boardOf = (r: Rules): Rules['board'] => (r.reveal === 'now' ? r.board : 'full');

export const MAX_NAME = 24;
/** Name of a player as it is kept. */
export const cleanName = (raw: unknown): string => (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

/** Seconds a question stays open, 0 = until the quizmaster goes on. */
export const limitOf = (r: Rules): number => (r.timed || r.scoring === 'speed' ? r.limit : 0);

/** What keeps a question from being played. Texts are shown in the editor. */
export function problems(q: Question): string[] {
  const out: string[] = [];
  const opts = q.options.map((o) => o.trim());
  if (!q.text.trim()) out.push(t.problems.noText);
  if (opts.some((o) => !o)) out.push(t.problems.emptyOption);
  const filled = opts.filter(Boolean).map((o) => o.toLocaleLowerCase(t.locale));
  if (new Set(filled).size !== filled.length) out.push(t.problems.sameOptions);
  return out;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export const isMediaName = (v: string): boolean => /^[a-z0-9][a-z0-9._-]*$/i.test(v) && !v.includes('..');

/** Turns whatever is in the file or the request into a valid quiz. */
export function cleanQuiz(raw: unknown, newId: () => string): Quiz {
  const src = rec(raw);
  const seen = new Set<string>();
  const id = (v: unknown): string => {
    let s = str(v, 40);
    if (!/^[\w-]+$/.test(s) || seen.has(s)) s = newId();
    seen.add(s);
    return s;
  };
  const question = (v: unknown): Question => {
    const q = rec(v);
    const options = list(q.options).slice(0, MAX_OPTIONS).map((o) => str(o, 200));
    while (options.length < MIN_OPTIONS) options.push('');
    const out: Question = {
      id: id(q.id),
      text: str(q.text, 600),
      options,
      correct: Number.isInteger(q.correct) && options[q.correct as number] !== undefined ? (q.correct as number) : 0,
    };
    const points = Math.round(Number(q.points)) || 0;
    if (points > 0) out.points = Math.min(MAX_POINTS, points);
    const image = str(q.image, 120);
    const audio = str(q.audio, 120);
    if (isMediaName(image)) out.image = image;
    if (isMediaName(audio)) out.audio = audio;
    const start = Number(q.audioStart);
    if (out.audio && start > 0 && start < 36000) out.audioStart = Math.round(start * 10) / 10;
    const explain = str(q.explain, 1000);
    const note = str(q.note, 2000);
    if (explain) out.explain = explain;
    if (note) out.note = note;
    if (q.keepOrder === true) out.keepOrder = true;
    const sources = list(q.sources).slice(0, 10).map(rec)
      .map((s): Source => ({ label: str(s.label, 200), url: str(s.url, 1000) }))
      .filter((s) => /^https?:\/\/\S/.test(s.url));
    if (sources.length) out.sources = sources;
    return out;
  };
  const rounds = list(src.rounds).slice(0, 100).map((v): Round => {
    const r = rec(v);
    return {
      id: id(r.id),
      title: str(r.title, 120),
      kind: KINDS.includes(r.kind as RoundKind) ? (r.kind as RoundKind) : 'main',
      questions: list(r.questions).slice(0, 300).map(question),
    };
  });
  const rev = Number(src.rev);
  const defaults = src.defaults && typeof src.defaults === 'object' ? { defaults: cleanRules(src.defaults as Partial<Rules>) } : {};
  return { title: str(src.title, 120) || t.quiz, rev: Number.isInteger(rev) && rev >= 0 ? rev : 0, ...defaults, rounds: sortRounds(rounds) };
}
