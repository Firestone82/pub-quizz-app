import type { Mode, Theme } from './look';

export type RoundKind = 'main' | 'tiebreak' | 'extra';

export interface Source { label: string; url: string }

export interface Question {
  id: string;
  text: string;
  /** Two to six options. */
  options: string[];
  /** Index of the only correct option. */
  correct: number;
  /** Points for the correct answer when the game scores by question; one when left out. */
  points?: number;
  /** File name inside data/media. Shown on the big screen only. */
  image?: string;
  audio?: string;
  /** Where the clip starts, in seconds. */
  audioStart?: number;
  /** Shown to everyone together with the correct answer. */
  explain?: string;
  /** For the quizmaster: the editor and the control panel show it, the presentation never does. */
  note?: string;
  /** Keeps the options as written even when the game shuffles them, e.g. for years. */
  keepOrder?: boolean;
  sources?: Source[];
}

export interface Round { id: string; title: string; kind: RoundKind; questions: Question[] }

export interface Rules {
  /** `end`: answers are shown in the final walkthrough. `round`: in one after every round. `now`: after every question. */
  reveal: 'end' | 'round' | 'now';
  /** Seconds after which a waiting answer shows by itself, -1 = at once, 0 = when the quizmaster goes on. */
  auto: number;
  /** Every round waits until the players confirm on their phones that they are ready. */
  readyCheck: boolean;
  /** Seconds counted down before every question opens, 0 = it opens at once. */
  ready: number;
  /** The question is shown before its options: seconds until they follow, -1 = when the quizmaster goes on, 0 = both at once. */
  lead: number;
  /**
   * `correct`: one point per correct answer. `question`: as many as the question has set. `speed`: faster answers score more.
   * `difficulty`: the fewer players are right, the more they get.
   */
  scoring: 'correct' | 'question' | 'speed' | 'difficulty';
  /** Whether answers lock after `limit` seconds. Points for speed always need it. */
  timed: boolean;
  limit: number;
  /** Whether an answer may be changed while the question is open. */
  change: boolean;
  /** The phones show only the letters and colours of the options, their texts are on the presentation. */
  letters: boolean;
  /** Shuffles the options of every question that does not opt out. */
  shuffle: boolean;
  /** Whether the presentation shows the running standings. They follow the correct answers, see `reveal`. */
  standings: boolean;
  /** Where they are: in the side panel all the time, or over the whole screen after the answers. Only for `now`, see boardOf(). */
  board: 'side' | 'full';
  /** Language of the presentation and the phones, a key of LANGUAGES. Empty = the one of the app. */
  lang: string;
}

export interface Quiz {
  title: string;
  rev: number;
  /** Rules a game of this quiz starts with, unless they are changed in the control panel. */
  defaults?: Rules;
  rounds: Round[];
}

export interface Settings extends Rules { roundIds: string[] }

/** What the quizmaster has set up. Kept between runs. */
export interface Config {
  file: string;
  /** Rules changed against the defaults of the quiz, by quiz file. */
  rules: Record<string, Partial<Rules>>;
  /** Rounds switched against their default, by quiz file. */
  rounds: Record<string, string[]>;
  /**
   * The rest belongs to this computer and applies at once. `qr`: the code is on screen during the game always,
   * for a while after a click (`button`), or from one click to another (`toggle`).
   */
  qr: 'always' | 'button' | 'toggle';
  /** The presentation names the last players without an answer. */
  waiting: boolean;
  motion: boolean;
  theme: Theme;
  /** Light or dark: `show` for the presentation and the phones, `panel` for the game page and the editor. */
  show: Mode;
  panel: Mode;
  /** Language of the game page and the editor, a key of LANGUAGES. Quizzes may have their own. */
  lang: string;
  /** Volume of the clips, 0 to 100. */
  volume: number;
  /** Address in the QR code; empty = the most likely one. */
  url: string;
}

export interface QuizFile { file: string; title: string; questions: number }

export type Phase =
  | 'lobby' | 'round' | 'ready' | 'preview' | 'question' | 'locked' | 'reveal'
  | 'score' | 'reviewIntro' | 'review' | 'final' | 'tiebreak';

export interface RankRow { id: string; name: string; points: number; rank: number }

export interface RoundInfo {
  id: string; title: string; kind: RoundKind; count: number; broken: number; played: boolean; chosen: boolean;
  /** Only while rounds are being chosen. `answer` is the correct one, `broken` an unfinished question that will be skipped. */
  questions?: { text: string; answer: string; broken: boolean }[];
}

/** Position of the current question, ready to be printed. */
export interface Place {
  round: string; no: number; of: number; total: number; totalOf: number; roundNo: number; roundOf: number;
  /** Points for the question, only when the game scores by question. */
  worth?: number;
}

/** Countdown to the current question or of it: when it opens or closes (server time) and how long it runs in total. */
export interface Clock { end: number; span: number; /** Milliseconds left while the countdown is paused. */ left?: number }

/** Players are confirming that they are ready. */
export interface Check { ready: number; of: number }

export interface AdminPlayer {
  id: string;
  name: string;
  online: boolean;
  /** Round trip in milliseconds, null until measured. */
  ping: number | null;
  answer?: number;
  /** Whether the player has confirmed to be ready, only while everybody is asked to. */
  ready?: boolean;
  points: number;
  rank: number;
}

export interface AdminView {
  phase: Phase;
  title: string;
  config: Config;
  /** Rules of the running game, or of the next one while people are joining. */
  rules: Rules;
  defaults: Rules;
  /** Rules that can no longer make a difference in the running game. */
  frozen: (keyof Rules)[];
  settings: Settings;
  quizzes: QuizFile[];
  rounds: RoundInfo[];
  addresses: { name: string; url: string }[];
  /** Address the QR code leads to. */
  url: string;
  players: AdminPlayer[];
  place?: Place;
  question?: Question;
  /** Whether everybody can already see the correct answer. */
  shown: boolean;
  last: boolean;
  upcoming?: string;
  clock?: Clock;
  /** Countdown to the answer that is going to show by itself. */
  auto?: Clock;
  maxPoints?: number;
  canBack: boolean;
  /** Rounds may be skipped and the game ended early. */
  canSkip: boolean;
  /** Where leaving out the rest of the walkthrough leads: to the score of the round, on with the game, or to the results. */
  skipTo?: 'score' | 'on' | 'results';
  /** The main part is over, so more rounds can be added to the game. */
  canExtend: boolean;
  /** The presentation shows the results so far and the game waits until they are hidden. */
  results: boolean;
  /** Why the results so far cannot be shown now: nobody has any points everybody knows, or a question is on. */
  noResults?: 'early' | 'asking';
  /** `over`: the question to the players covers what was on the screens, and the game waits. */
  check?: Check & { over: boolean };
  /** Why the players cannot be asked whether they are ready. */
  noCheck?: 'lobby' | 'tie' | 'final';
  /** There is a question on the screens that can be taken out of the game. */
  canWithdraw: boolean;
  /** A walkthrough of the answers follows after the last question. */
  walk: boolean;
  /** Answers are being gone through, not asked. */
  reviewing: boolean;
  /** Only the answers of the round that has just ended are gone through. */
  roundWalk: boolean;
  /** Where the next step leads around the walkthrough of a round: into it, or out to the next round or the remaining answers. */
  after?: 'answers' | 'round' | 'rest';
  /** The next step shows the score of the round. */
  scoreNext: boolean;
  /** Some closed question has not had its answer shown yet. */
  unseen: boolean;
  tie?: { names: string[]; done: boolean; winner?: string; left: number };
  /** Open presentations, `far` of them on other devices. */
  tv: { count: number; far: number; blocked: boolean };
  playing: boolean;
  /** The QR code is on the presentation because of a click. */
  qrShown: boolean;
}

export interface TvView {
  /** `check`: the players are asked whether they are ready, and nothing else is on. */
  phase: Phase | 'check';
  title: string;
  /** Summary of the rules, shown while people are joining. */
  settings: Settings;
  counts: { rounds: number; questions: number };
  /** `ready` is set only while everybody is asked to confirm it. */
  players: { name: string; online: boolean; ready?: boolean }[];
  place?: Place;
  answered: number;
  answering: number;
  check?: Check;
  /** Names of the last players without an answer or not ready yet, once most of the others are done. */
  waiting?: string[];
  question?: {
    /** Points for the correct answer, only when the game scores by question. */
    worth?: number;
    /** Changes with every question, so the page knows when to load new media. */
    key: string;
    text: string;
    /** Empty until they are to be seen. */
    options: string[];
    /** How many options there are, known before the options themselves. */
    slots: number;
    image: boolean;
    audio: boolean;
    correct?: number;
    explain?: string;
    /** Player names by chosen option. */
    votes?: string[][];
    missing?: string[];
  };
  clock?: Clock;
  ranking?: RankRow[];
  /** The ranking before the last shown answer or round, so the change can be animated. */
  previous?: RankRow[];
  /** The ranking takes the place of the side panel too. */
  wide?: boolean;
  /** The results so far, which the quizmaster has put up for a break. */
  results?: boolean;
  maxPoints?: number;
  tie?: { names: string[]; done: boolean; winner?: string };
  qr: boolean;
  motion: boolean;
  lang: string;
  theme: Theme;
  mode: Mode;
}

/** The sound comes out of the presentation and is driven by the control panel. */
export interface Sound { playing: boolean; start: number; seq: number; volume: number }

export interface PhoneView {
  /** Id of the question on screen; answers send it back. */
  key?: string;
  phase: Phase | 'check';
  name: string;
  /** The name of the quiz, only before the game starts. */
  title?: string;
  place?: Place;
  question?: {
    text: string;
    options: string[];
    /** How many options there are, known before the options themselves. */
    slots: number;
    /** The texts of the options are only on the presentation, here they are empty. */
    letters?: boolean;
    media?: 'image' | 'audio' | 'both';
    correct?: number;
    explain?: string;
  };
  /** Whether this player has confirmed to be ready, only while everybody is asked to. */
  ready?: boolean;
  mine?: number;
  open?: boolean;
  canChange?: boolean;
  clock?: Clock;
  /** The question on its way will be answered against the clock. */
  timed?: boolean;
  motion?: boolean;
  lang?: string;
  theme?: Theme;
  mode?: Mode;
  /** Points for the questions whose answers have been shown, so they never tell in advance who is right. */
  points?: number;
  /** The code may be shown to others, which is while the presentation shows it all the time too. */
  qr?: boolean;
  maxPoints?: number;
  rank?: number;
  /** Five places of the final ranking with this player among them. */
  near?: { name: string; points: number; rank: number; me?: boolean }[];
  tie?: { playing: boolean; names: string[]; done: boolean; winner?: string };
}

export type ToPhone =
  | { t: 'view'; view: PhoneView; now: number }
  | { t: 'ping'; at: number }
  /** `taken`: the name is being played on another phone, which may be taken over. */
  | { t: 'refused'; reason: string; taken?: boolean }
  /** The code that leads to the game, for the player to show to others. */
  | { t: 'qr'; svg: string; url: string }
  | { t: 'removed' };

export type FromPhone =
  | { t: 'hello'; id: string; name: string; takeOver?: boolean }
  | { t: 'pong'; at: number }
  | { t: 'answer'; key: string; i: number }
  /** Confirms that the player is ready, or takes it back. */
  | { t: 'ready'; on: boolean }
  /** The player clinks the glasses while waiting for the start. */
  | { t: 'cheers' };

export type ToTv =
  | { t: 'view'; view: TvView; now: number }
  | { t: 'sound'; sound: Sound }
  | { t: 'qr'; svg: string; url: string }
  /** The name of a player who says cheers before the game. */
  | { t: 'cheers'; name: string }
  | { t: 'ping' };

export type FromTv =
  | { t: 'pong' }
  | { t: 'sound'; blocked?: boolean; ended?: boolean }
  /** Slide clicker pressed while the presentation has the focus. */
  | { t: 'next' } | { t: 'back' };

export type AdminCommand =
  | { t: 'config'; patch: Partial<Omit<Config, 'rounds' | 'rules'>> }
  /** Changes the rules of the next game, or of the one that is running. */
  | { t: 'rules'; patch: Partial<Rules> }
  | { t: 'resetRules' }
  /** Makes the current rules the defaults of the quiz. */
  | { t: 'saveRules' }
  | { t: 'round'; id: string; on: boolean }
  /** Switches all rounds that have something to play. */
  | { t: 'rounds'; on: boolean }
  | { t: 'start' } | { t: 'next' } | { t: 'back' }
  /** More time for the current question, in seconds. */
  | { t: 'extend'; seconds: number }
  /** Stops the countdown, or lets it go on. */
  | { t: 'pause' }
  | { t: 'skipRound' }
  /** Leaves out the rest of the walkthrough of the answers. */
  | { t: 'skipAnswers' }
  /** Takes the question on stage out of the game. */
  | { t: 'withdraw'; id: string }
  /** `answers`: stop asking and go through what has been answered. `results`: straight to the ranking. */
  | { t: 'finish'; to: 'answers' | 'results' }
  | { t: 'tiebreak' }
  /** Shows the QR code on the presentation, or takes it away. */
  | { t: 'qr'; on: boolean }
  /** Goes on with more rounds after the main part. */
  | { t: 'addRounds'; ids: string[] }
  /** Shows the results so far on the presentation, or hides them and lets the game go on. */
  | { t: 'results'; on: boolean }
  /** Asks the players whether they are ready, or stops asking. */
  | { t: 'check'; on: boolean }
  | { t: 'newGame' }
  | { t: 'remove'; ids: string[] }
  | { t: 'rename'; id: string; name: string }
  | { t: 'sound'; do: 'play' | 'pause' | 'restart' };

export type ToAdmin =
  | { t: 'view'; view: AdminView; now: number }
  /** Answers the command sent with the same number. */
  | { t: 'done'; n: number; ok: boolean };
