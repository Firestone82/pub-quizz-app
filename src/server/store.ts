import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Config, Quiz, QuizFile, Rules } from '../shared/types';
import { DEFAULT_LANG, isLang, setLang, t } from '../shared/i18n';
import { isMode, isTheme } from '../shared/look';
import { cleanQuiz, cleanRules } from '../shared/quiz';
import { cleanSettings, newGame, report, type Game } from './game';
import type { Report, ResultInfo } from '../shared/report';
import { ranked } from '../shared/report';

export const newId = (): string => randomUUID().slice(0, 8);

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
};
export const mediaType = (name: string): string | undefined => TYPES[path.extname(name).slice(1).toLowerCase()];

export const isQuizFile = (v: string): boolean => /^[a-z0-9][a-z0-9_-]*\.json$/i.test(v);

const slug = (text: string, fallback: string): string => text
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || fallback;

/** Writes through a temporary file, so a crash never leaves half a quiz behind. */
function writeJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  const text = JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync(tmp, text);
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows refuses the rename while an antivirus or an editor holds the file.
    fs.writeFileSync(file, text);
    fs.rmSync(tmp, { force: true });
  }
}

const readJson = (file: string): unknown =>
  (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : undefined);

export const DEFAULT_CONFIG: Config = {
  file: '', rules: {}, rounds: {}, qr: 'button', waiting: true, motion: true, theme: 'forest', show: 'dark', panel: 'light', lang: DEFAULT_LANG, volume: 100, url: '',
};

/** A finished game as it is kept for the results. */
interface Kept { title: string; endedAt: number; game: Game }

/** A quiz exported to one file together with its pictures and sounds. */
interface Bundle { format: 'quiz-app'; quiz: Quiz; media: Record<string, string> }

export const infoOf = (r: Report): ResultInfo => ({
  id: r.id, title: r.title, startedAt: r.startedAt, live: r.endedAt === null, players: r.players.length,
  winners: r.endedAt === null ? [] : ranked(r).filter((p) => p.rank === 1 && p.points > 0).map((p) => p.name),
});

export class Store {
  readonly mediaDir: string;
  private readonly quizDir: string;
  private readonly resultDir: string;
  private readonly gameFile: string;
  private readonly configFile: string;
  private gameTimer: NodeJS.Timeout | null = null;
  private latest: Game | null = null;
  /** Parsed files by name; `at` is the time of the version on disk. */
  private readonly cache = new Map<string, { at: number; quiz: Quiz }>();
  config: Config = DEFAULT_CONFIG;

  constructor(readonly dir: string) {
    this.mediaDir = path.join(dir, 'media');
    this.quizDir = path.join(dir, 'quizzes');
    this.resultDir = path.join(dir, 'results');
    this.gameFile = path.join(dir, 'game.json');
    this.configFile = path.join(dir, 'config.json');
    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.quizDir, { recursive: true });
    try {
      // Before quizzes had rules of their own, there was one set of them right in the settings.
      const { reveal, scoring, limit, shuffle, qrFor: _qrFor, ...saved } = (readJson(this.configFile) ?? {}) as Partial<Config & Rules & { qrFor: number }>;
      this.config = { ...DEFAULT_CONFIG, ...saved };
      // It used to be a plain switch.
      if (this.config.qr !== 'always' && this.config.qr !== 'toggle') this.config.qr = 'button';
      if (!saved.rules && saved.file && reveal) this.config.rules = { [saved.file]: cleanRules({ reveal, scoring, limit, shuffle }) };
      // Older versions kept when the standings show and where in one setting.
      for (const rules of Object.values(this.config.rules)) {
        const { standings, board } = cleanRules(rules);
        if (typeof rules.standings === 'string') Object.assign(rules, { standings }, !rules.board && board === 'full' && { board });
      }
    } catch {
      console.warn(t.server.configUnreadable);
    }
    if (!isTheme(this.config.theme)) this.config.theme = DEFAULT_CONFIG.theme;
    if (!isMode(this.config.show)) this.config.show = DEFAULT_CONFIG.show;
    if (!isMode(this.config.panel)) this.config.panel = DEFAULT_CONFIG.panel;
    if (!isLang(this.config.lang)) this.config.lang = DEFAULT_LANG;
    setLang(this.config.lang);
    this.adoptOldQuiz();
    this.backup();
  }

  /** The first version kept a single quiz in data/quiz.json. */
  private adoptOldQuiz(): void {
    const old = path.join(this.dir, 'quiz.json');
    if (!fs.existsSync(old)) return;
    try {
      const quiz = cleanQuiz(readJson(old), newId);
      fs.renameSync(old, path.join(this.quizDir, this.freeName(quiz.title)));
    } catch (e) {
      console.warn(t.server.cannotAdopt(old), (e as Error).message);
    }
  }

  private backup(): void {
    const to = path.join(this.dir, 'backup');
    fs.mkdirSync(to, { recursive: true });
    for (const { file } of this.list()) fs.copyFileSync(path.join(this.quizDir, file), path.join(to, file));
  }

  // ---------- quizzes ----------
  /** Reads a quiz; files edited or added by hand while the game runs are picked up. */
  get(file: string): Quiz | null {
    if (!isQuizFile(file)) return null;
    const full = path.join(this.quizDir, file);
    let at: number;
    try { at = fs.statSync(full).mtimeMs; } catch { return null; }
    const known = this.cache.get(file);
    if (known?.at === at) return known.quiz;
    try {
      const quiz = cleanQuiz(readJson(full), newId);
      this.cache.set(file, { at, quiz });
      return quiz;
    } catch {
      return known?.quiz ?? null;
    }
  }

  list(): QuizFile[] {
    return fs.readdirSync(this.quizDir).filter(isQuizFile).flatMap((file) => {
      const quiz = this.get(file);
      return quiz ? [{ file, title: quiz.title, questions: quiz.rounds.reduce((n, r) => n + r.questions.length, 0) }] : [];
    }).sort((a, b) => a.title.localeCompare(b.title, t.locale) || a.file.localeCompare(b.file));
  }

  private put(file: string, quiz: Quiz): void {
    const full = path.join(this.quizDir, file);
    writeJson(full, quiz);
    this.cache.set(file, { at: fs.statSync(full).mtimeMs, quiz });
  }

  private freeName(title: string): string {
    const base = slug(title, 'quiz');
    for (let i = 1; ; i++) {
      const name = `${base}${i > 1 ? `-${i}` : ''}.json`;
      if (!fs.existsSync(path.join(this.quizDir, name))) return name;
    }
  }

  /** `null` when the file is gone, `'conflict'` when another tab has saved a newer version. */
  save(file: string, raw: unknown): Quiz | null | 'conflict' {
    const now = this.get(file);
    if (!now) return null;
    const quiz = cleanQuiz(raw, newId);
    if (quiz.rev !== now.rev) return 'conflict';
    quiz.rev++;
    this.put(file, quiz);
    return quiz;
  }

  create(quiz: Quiz): string {
    const file = this.freeName(quiz.title);
    this.put(file, { ...quiz, rev: 0 });
    return file;
  }

  /** Moves the quiz aside instead of destroying it. */
  remove(file: string): boolean {
    if (!this.get(file)) return false;
    const to = path.join(this.dir, 'deleted');
    fs.mkdirSync(to, { recursive: true });
    fs.renameSync(path.join(this.quizDir, file), path.join(to, `${file.slice(0, -5)}-${Date.now()}.json`));
    this.cache.delete(file);
    return true;
  }

  exportQuiz(file: string): Bundle | null {
    const quiz = this.get(file);
    if (!quiz) return null;
    const media: Record<string, string> = {};
    for (const name of quiz.rounds.flatMap((r) => r.questions).flatMap((q) => [q.image, q.audio])) {
      const full = name && path.join(this.mediaDir, name);
      if (name && full && fs.existsSync(full)) media[name] = fs.readFileSync(full).toString('base64');
    }
    return { format: 'quiz-app', quiz, media };
  }

  /** Takes an exported file or a bare quiz and always adds it as a new one. */
  importQuiz(raw: unknown): string | null {
    const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<Bundle>;
    const quiz = cleanQuiz(data.format === 'quiz-app' ? data.quiz : raw, newId);
    if (!quiz.rounds.length) return null;
    const names = new Map<string, string>();
    for (const [name, body] of Object.entries(data.format === 'quiz-app' ? data.media ?? {} : {})) {
      if (typeof body !== 'string') continue;
      const bytes = Buffer.from(body, 'base64');
      const same = path.join(this.mediaDir, path.basename(name));
      if (mediaType(name) && fs.existsSync(same) && fs.readFileSync(same).equals(bytes)) { names.set(name, path.basename(name)); continue; }
      const free = this.mediaPath(name);
      if (!free) continue;
      fs.writeFileSync(path.join(this.mediaDir, free), bytes, { flag: 'wx' });
      names.set(name, free);
    }
    for (const q of quiz.rounds.flatMap((r) => r.questions)) {
      for (const kind of ['image', 'audio'] as const) {
        const name = q[kind];
        if (!name) continue;
        const now = names.get(name) ?? (fs.existsSync(path.join(this.mediaDir, name)) ? name : undefined);
        if (now) q[kind] = now; else delete q[kind];
      }
      if (!q.audio) delete q.audioStart;
    }
    return this.create(quiz);
  }

  // ---------- game ----------
  saveConfig(config: Config): void {
    this.config = config;
    setLang(config.lang);
    try { writeJson(this.configFile, config); } catch (e) { console.error(t.server.configUnsaved, (e as Error).message); }
  }

  loadGame(): Game {
    try {
      const g = readJson(this.gameFile) as Game | undefined;
      if (g && Array.isArray(g.players) && Array.isArray(g.items)) {
        // Games started by an older version do not know when it was.
        return { ...newGame(), ...g, startedAt: g.startedAt || (g.phase === 'lobby' ? 0 : Date.now()), settings: cleanSettings(g.settings) };
      }
    } catch {
      console.warn(t.server.gameUnreadable);
    }
    return newGame();
  }

  saveGame(game: Game): void {
    this.latest = game;
    this.gameTimer ??= setTimeout(() => { if (this.latest) this.flushGame(this.latest); }, 200);
  }

  flushGame(game: Game): void {
    if (this.gameTimer) clearTimeout(this.gameTimer);
    this.gameTimer = null;
    try {
      writeJson(this.gameFile, game);
    } catch (e) {
      console.error(t.server.gameUnsaved, (e as Error).message);
    }
  }

  // ---------- results ----------
  private kept(id: string): Kept | null {
    if (!/^\d+$/.test(id)) return null;
    try {
      const raw = readJson(path.join(this.resultDir, `${id}.json`)) as Kept | undefined;
      if (!raw || !Array.isArray(raw.game?.items) || !Array.isArray(raw.game.players)) return null;
      return { ...raw, game: { ...newGame(), ...raw.game, settings: cleanSettings(raw.game.settings) } };
    } catch {
      return null;
    }
  }

  /** Keeps a finished game. Called again whenever something in it changes, such as a name or the winner of a tiebreak. */
  keepResult(game: Game, title: string, now = Date.now()): void {
    // When everybody is removed after the game, it is to make room for the next one.
    if (!game.players.length || !game.items.length) return;
    const id = String(game.startedAt);
    const before = this.kept(id);
    const same = before?.game.items.length === game.items.length ? before : null;
    // Those who come after the end are waiting for the next game.
    const played = (id: string): boolean => Object.values(game.answers).some((given) => given[id]);
    const players = same ? game.players.filter((p) => played(p.id) || same.game.players.some((x) => x.id === p.id || x.name === p.name)) : game.players;
    const kept: Kept = { title, endedAt: same?.endedAt ?? now, game: { ...game, players, auto: null } };
    if (JSON.stringify(before?.game) === JSON.stringify({ ...newGame(), ...kept.game }) && before?.title === title) return;
    try {
      fs.mkdirSync(this.resultDir, { recursive: true });
      writeJson(path.join(this.resultDir, `${id}.json`), kept);
    } catch (e) {
      console.error(t.server.resultsUnsaved, (e as Error).message);
    }
  }

  result(id: string): Report | null {
    const kept = this.kept(id);
    return kept && report(kept.game, kept.title, kept.endedAt);
  }

  /** Games played so far, the latest first. */
  results(): ResultInfo[] {
    if (!fs.existsSync(this.resultDir)) return [];
    return fs.readdirSync(this.resultDir).flatMap((file) => {
      const r = file.endsWith('.json') ? this.result(file.slice(0, -5)) : null;
      return r ? [infoOf(r)] : [];
    }).sort((a, b) => b.startedAt - a.startedAt);
  }

  /** Moves the results aside, like a deleted quiz. */
  removeResult(id: string): boolean {
    const from = path.join(this.resultDir, `${id}.json`);
    if (!/^\d+$/.test(id) || !fs.existsSync(from)) return false;
    const to = path.join(this.dir, 'deleted');
    fs.mkdirSync(to, { recursive: true });
    fs.renameSync(from, path.join(to, `results-${id}.json`));
    return true;
  }

  // ---------- media ----------
  /** Picks a safe, unused file name; returns null for a type the browser could not play. */
  mediaPath(original: string): string | null {
    const ext = path.extname(original).toLowerCase();
    if (!mediaType(original)) return null;
    const base = slug(path.basename(original, path.extname(original)), 'file');
    for (let i = 1; ; i++) {
      const name = `${base}${i > 1 ? `-${i}` : ''}${ext}`;
      if (!fs.existsSync(path.join(this.mediaDir, name))) return name;
    }
  }
}
