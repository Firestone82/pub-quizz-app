// Results of a game and the statistics made from them, the same for the results page and for every export.
import { t } from './i18n';
import type { Rules } from './types';

export interface ReportAnswer {
  i: number;
  /** Milliseconds from when the options appeared. A changed answer counts from its last change. */
  ms: number;
  points: number;
  /** Options picked before the last one. */
  was?: number[];
}

export interface ReportQuestion {
  id: string;
  roundId: string;
  /** Number of the question in the whole game. */
  no: number;
  text: string;
  options: string[];
  correct: number;
  explain?: string;
  image?: string;
  /** Seconds to answer, when there was a limit. */
  limit?: number;
  /** Points for the correct answer, only when the game scores by question. */
  worth?: number;
  /** By player id. */
  answers: Record<string, ReportAnswer>;
}

export interface ReportTie {
  text: string; options: string[]; correct: number;
  ids: string[]; answers: Record<string, { i: number; ms: number }>; winner: string | null;
}

export interface Report {
  id: string;
  title: string;
  startedAt: number;
  /** Null while the game is being played. */
  endedAt: number | null;
  /** Questions in the game, asked or not. `questions` has only those already closed. */
  total: number;
  scoring: Rules['scoring'];
  /** Winner of a tiebreak. */
  champion: string | null;
  players: { id: string; name: string }[];
  rounds: { id: string; title: string }[];
  questions: ReportQuestion[];
  ties: ReportTie[];
}

/** One game in the list of results. */
export interface ResultInfo { id: string; title: string; startedAt: number; live: boolean; players: number; winners: string[] }

export interface PlayerStats {
  id: string; name: string; rank: number; points: number;
  right: number; wrong: number; none: number;
  /** Share of correct answers from all questions. */
  success: number;
  /** Average time of all answers and the time of the fastest correct one, in milliseconds. */
  average: number | null; best: number | null;
}

export interface QuestionStats {
  right: number; wrong: number; none: number; success: number;
  average: number | null;
  fastest: { name: string; ms: number } | null;
}

/** Questions of one round, or of the whole game. */
export const questionsOf = (r: Report, roundId = ''): ReportQuestion[] => (roundId ? r.questions.filter((q) => q.roundId === roundId) : r.questions);

const mean = (list: number[]): number | null => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const least = (list: number[]): number | null => (list.length ? Math.min(...list) : null);

/** Players in the order of their points from the given questions. Equal points share a place, unless a tiebreak has decided the first one. */
export function ranked(r: Report, questions = r.questions): PlayerStats[] {
  const champion = questions === r.questions ? r.champion : null;
  const rows = r.players.map(({ id, name }): PlayerStats => {
    const given = questions.flatMap((q) => { const a = q.answers[id]; return a ? [{ ...a, ok: a.i === q.correct }] : []; });
    const ok = given.filter((a) => a.ok);
    return {
      id, name, rank: 0, points: given.reduce((n, a) => n + a.points, 0),
      right: ok.length, wrong: given.length - ok.length, none: questions.length - given.length,
      success: questions.length ? ok.length / questions.length : 0,
      average: mean(given.map((a) => a.ms)), best: least(ok.map((a) => a.ms)),
    };
  });
  const first = (p: PlayerStats): number => (p.id === champion ? 0 : 1);
  rows.sort((a, b) => b.points - a.points || first(a) - first(b) || a.name.localeCompare(b.name, t.locale));
  rows.forEach((p, i) => {
    const prev = rows[i - 1];
    p.rank = prev && prev.points === p.points && prev.id !== champion ? prev.rank : i + 1;
  });
  return rows;
}

export function statsOf(r: Report, q: ReportQuestion): QuestionStats {
  const given = r.players.flatMap(({ id, name }) => { const a = q.answers[id]; return a ? [{ ...a, name }] : []; });
  const ok = given.filter((a) => a.i === q.correct).sort((a, b) => a.ms - b.ms);
  return {
    right: ok.length, wrong: given.length - ok.length, none: r.players.length - given.length,
    success: r.players.length ? ok.length / r.players.length : 0,
    average: mean(given.map((a) => a.ms)), fastest: ok[0] ? { name: ok[0].name, ms: ok[0].ms } : null,
  };
}

/** Place of every player after each round, with the points added up. */
export function placesByRound(r: Report): Map<string, number>[] {
  return r.rounds.map((_, i) => {
    const until = new Set(r.rounds.slice(0, i + 1).map((x) => x.id));
    const all = i === r.rounds.length - 1;
    return new Map(ranked(r, all ? r.questions : r.questions.filter((q) => until.has(q.roundId))).map((p) => [p.id, p.rank]));
  });
}

export interface Summary {
  success: number; average: number | null;
  hardest: { q: ReportQuestion; stats: QuestionStats } | null;
  fastest: { q: ReportQuestion; name: string; ms: number } | null;
  streak: { names: string[]; length: number } | null;
}

/** What stands out in the given questions. */
export function summary(r: Report, questions = r.questions): Summary {
  const all = questions.map((q) => ({ q, stats: statsOf(r, q) }));
  const hardest = all.reduce<Summary['hardest']>((worst, x) => (!worst || x.stats.success < worst.stats.success ? x : worst), null);
  const fastest = all.reduce<Summary['fastest']>((best, { q, stats: { fastest: f } }) => (f && (!best || f.ms < best.ms) ? { q, ...f } : best), null);
  const streaks = r.players.map(({ id, name }) => {
    let [now, length] = [0, 0];
    for (const q of questions) {
      now = q.answers[id]?.i === q.correct ? now + 1 : 0;
      length = Math.max(length, now);
    }
    return { name, length };
  });
  const length = Math.max(0, ...streaks.map((s) => s.length));
  return {
    success: all.length ? all.reduce((n, x) => n + x.stats.success, 0) / all.length : 0,
    average: mean(questions.flatMap((q) => r.players.flatMap(({ id }) => q.answers[id]?.ms ?? []))),
    // When everybody is right everywhere, nothing was hard.
    hardest: hardest && hardest.stats.success < 1 ? hardest : null,
    fastest, streak: length > 1 ? { names: streaks.filter((s) => s.length === length).map((s) => s.name), length } : null,
  };
}

export const dateOf = (at: number): string => new Date(at).toLocaleString(t.locale, { dateStyle: 'medium', timeStyle: 'short' });
