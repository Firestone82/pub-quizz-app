import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type {
  AdminCommand, AdminView, Config, FromPhone, FromTv, Quiz, RoundInfo, Rules, Settings, Sound, ToAdmin, ToPhone, ToTv,
} from '../shared/types';
import { isLang, LANGUAGES, t } from '../shared/i18n';
import { isMode, isTheme } from '../shared/look';
import { cleanName, cleanRules, problems } from '../shared/quiz';
import * as engine from './game';
import { createHttp } from './http';
import { addresses, isLocal, sameOrigin } from './net';
import { infoOf, Store } from './store';

const PING_MS = 2000;
/** A sleeping phone never closes its socket, so silence has to count as a lost connection. */
const DEAD_MS = 8000;
const firstPort = Number(process.argv[2] ?? process.env.PORT) || 3000;
/** The app with Node inside, see scripts/app.mjs. Older versions of Node cannot be asked, but they cannot make it either. */
const standalone = process.getBuiltinModule?.('node:sea')?.isSea() ?? false;
const home = standalone ? path.dirname(process.execPath) : path.join(__dirname, '..');
const dataDir = path.resolve(process.env.QUIZ_DATA ?? path.join(home, 'data'));

/** Ends the app. Its window on Windows would close at once and take the reason with it, so it waits for Enter. */
function fail(...reason: unknown[]): never {
  console.error(...reason);
  if (standalone && process.platform === 'win32' && process.stdin.isTTY) {
    console.log(`\n${t.server.close}`);
    try { fs.readSync(0, Buffer.alloc(1)); } catch { /* There is nobody to wait for. */ }
  }
  process.exit(1);
}
process.on('uncaughtException', (e) => fail(e));

interface Phone { sock: WebSocket; seen: number; sent: string; ping: number | null; cheered: number }
interface Tv { sent: string; blocked: boolean; local: boolean; seen: number }

const store = new Store(dataDir);
let game = store.loadGame();
let port = firstPort;
let nets: { name: string; url: string }[] = [];
let qr = { url: '', svg: '' };
/** Bumped to play the clip from its start; `key` tells which question it belongs to. */
let sound: Omit<Sound, 'volume'> & { key: string } = { key: '', playing: false, start: 0, seq: 0 };
/** Until when the QR code is on the presentation after a click, 0 = it is not. */
let qrUntil = 0;
const QR_MS = 30_000;
const phones = new Map<string, Phone>();
const admins = new Map<WebSocket, string>();
const tvs = new Map<WebSocket, Tv>();

const online = (id: string): boolean => phones.has(id);
const ping = (id: string): number | null => phones.get(id)?.ping ?? null;
const raw = (sock: WebSocket, data: string): void => { if (sock.readyState === 1) sock.send(data); };
const toPhone = (sock: WebSocket, msg: ToPhone): void => raw(sock, JSON.stringify(msg));
const toTv = (sock: WebSocket, msg: ToTv): void => raw(sock, JSON.stringify(msg));

// ---------- what is being played ----------
const empty = (): Quiz => ({ title: t.quiz, rev: 0, rounds: [] });

function quiz(): Quiz {
  const chosen = store.get(store.config.file);
  if (chosen) return chosen;
  const first = store.list()[0]?.file;
  if (!first) return empty();
  store.saveConfig({ ...store.config, file: first });
  return store.get(first) ?? empty();
}

/** Ordinary rounds are played unless switched off, the others only when switched on. */
function roundInfos(): RoundInfo[] {
  const switched = store.config.rounds[store.config.file] ?? [];
  const choosing = game.phase === 'lobby' || engine.canExtend(game);
  return quiz().rounds.map((r) => {
    const questions = r.questions.map((q) => ({ text: q.text, answer: q.options[q.correct] ?? '', broken: problems(q).length > 0 }));
    const broken = questions.filter((q) => q.broken).length;
    const count = r.questions.length - broken;
    return {
      id: r.id, title: r.title, kind: r.kind, count, broken,
      played: game.items.some((it) => it.roundId === r.id),
      chosen: count > 0 && (r.kind === 'main') !== switched.includes(r.id),
      ...(choosing && { questions }),
    };
  });
}

const defaults = (): Rules => cleanRules(quiz().defaults);
/** Rules of the running game, or those the next one would start with. */
const currentRules = (): Rules => {
  if (game.phase === 'lobby') return cleanRules({ ...defaults(), ...store.config.rules[store.config.file] });
  const { roundIds: _roundIds, ...running } = game.settings;
  return running;
};
const planned = (): Settings => ({ ...currentRules(), roundIds: roundInfos().filter((r) => r.chosen).map((r) => r.id) });

/** The audience gets the language of the quiz, the quizmaster that of the app. */
const quizLang = (): string => currentRules().lang || store.config.lang;

/** Remembers the rules for this quiz as differences from its defaults, and hands them to a running game. */
function setRules(wanted: Rules): void {
  const now = currentRules();
  const rules = { ...wanted, ...Object.fromEntries(engine.frozen(game).map((k) => [k, now[k]])) };
  const base = defaults();
  const changed = Object.fromEntries(Object.entries(rules).filter(([k, v]) => base[k as keyof Rules] !== v));
  const { [store.config.file]: _old, ...others } = store.config.rules;
  store.saveConfig({ ...store.config, rules: Object.keys(changed).length ? { ...others, [store.config.file]: changed } : others });
  if (game.phase !== 'lobby') engine.setRules(game, rules, Date.now());
}

const joinUrl = (): string => (nets.find((n) => n.url === store.config.url) ?? nets[0])?.url ?? '';

async function refreshQr(): Promise<void> {
  nets = addresses(port);
  const url = joinUrl();
  if (url !== qr.url) {
    qr = { url, svg: url ? await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) : '' };
    for (const sock of tvs.keys()) toTv(sock, { t: 'qr', ...qr });
    for (const { sock } of phones.values()) toPhone(sock, { t: 'qr', ...qr });
  }
  broadcast();
}

/** A clip starts with its question and stops as soon as the game moves on. */
function followSound(): void {
  const s = engine.onStage(game);
  const key = s?.q.audio ? `${s.asking ? 'ask' : 'show'}:${s.q.id}` : '';
  if (key === sound.key) return;
  setSound({ key, playing: !!s?.asking && !!key, start: s?.q.audioStart ?? 0, seq: sound.seq + 1 });
}
function setSound(next: typeof sound): void {
  sound = next;
  for (const sock of tvs.keys()) sendSound(sock);
}
const sendSound = (sock: WebSocket): void => toTv(sock, { t: 'sound', sound: { playing: sound.playing, start: sound.start, seq: sound.seq, volume: store.config.volume } });

const qrShown = (): boolean => store.config.qr !== 'always' && Date.now() < qrUntil;
/** Shows the code, for a while or until the next click, or takes it away. */
function flashQr(on: boolean): boolean {
  if (on && (store.config.qr === 'always' || game.phase === 'lobby')) return false;
  qrUntil = !on ? 0 : store.config.qr === 'toggle' ? Infinity : Date.now() + QR_MS;
  broadcast();
  return true;
}

// ---------- sending ----------
/** Sends every screen its view, but only when something on it has changed. */
function broadcast(): void {
  const now = Date.now();
  engine.readyInLobby(game, currentRules().readyCheck);
  if (admins.size) {
    const view: AdminView = {
      ...engine.adminView(game, quiz(), online, ping),
      title: quiz().title, config: store.config, rules: currentRules(), defaults: defaults(), quizzes: game.phase === 'lobby' ? store.list() : [],
      rounds: roundInfos(), addresses: nets, url: joinUrl(),
      tv: { count: tvs.size, far: [...tvs.values()].filter((t) => !t.local).length, blocked: [...tvs.values()].some((t) => t.blocked) }, playing: sound.playing, qrShown: qrShown(),
    };
    const text = JSON.stringify(view);
    for (const [sock, sent] of admins) {
      if (sent === text) continue;
      admins.set(sock, text);
      raw(sock, `{"t":"view","now":${now},"view":${text}}`);
    }
  }
  if (tvs.size) {
    const text = JSON.stringify(engine.tvView(game, quiz(), planned(), online, { qr: store.config.qr === 'always' || qrShown(), waiting: store.config.waiting, motion: store.config.motion, lang: quizLang(), theme: store.config.theme, mode: store.config.show }));
    for (const [sock, tv] of tvs) {
      if (tv.sent === text) continue;
      tv.sent = text;
      raw(sock, `{"t":"view","now":${now},"view":${text}}`);
    }
  }
  const lang = quizLang();
  for (const [id, phone] of phones) {
    const view = JSON.stringify({ ...engine.phoneView(game, id, quiz().title), qr: store.config.qr === 'always' || game.phase === 'lobby', motion: store.config.motion, lang, theme: store.config.theme, mode: store.config.show });
    if (phone.sent === view) continue;
    phone.sent = view;
    raw(phone.sock, `{"t":"view","now":${now},"view":${view}}`);
  }
}

function changed(): void {
  store.saveGame(game);
  if (game.phase === 'final') store.keepResult(game, quiz().title);
  broadcast();
  followSound();
}

// ---------- receiving ----------
function parse<T>(data: RawData): T | null {
  try {
    const m: unknown = JSON.parse(String(data));
    return m && typeof m === 'object' ? (m as T) : null;
  } catch {
    return null;
  }
}

function drop(id: string, sock: WebSocket): void {
  if (phones.get(id)?.sock !== sock) return;
  phones.delete(id);
  broadcast();
}

function onPhone(sock: WebSocket): void {
  let id = '';
  sock.on('error', () => {});
  sock.on('close', () => drop(id, sock));
  sock.on('message', (data) => {
    const m = parse<FromPhone>(data);
    if (!m) return;
    if (m.t === 'hello') {
      const wanted = String(m.id ?? '').slice(0, 40);
      const name = cleanName(m.name);
      if (!wanted || !name || id) return;
      const result = engine.join(game, wanted, name, online, m.takeOver === true, LANGUAGES[quizLang()]?.server);
      if ('error' in result) return toPhone(sock, { t: 'refused', reason: result.error, taken: result.taken });
      id = wanted;
      for (const seat of [id, result.replaced ?? id]) {
        const old = phones.get(seat);
        phones.delete(seat);
        old?.sock.close(4000, 'replaced');
      }
      phones.set(id, { sock, seen: Date.now(), sent: '', ping: null, cheered: 0 });
      toPhone(sock, { t: 'ping', at: Date.now() });
      toPhone(sock, { t: 'qr', ...qr });
      changed();
      return;
    }
    const phone = phones.get(id);
    if (phone?.sock !== sock) return;
    phone.seen = Date.now();
    if (m.t === 'pong') {
      const ms = Date.now() - Number(m.at);
      if (ms >= 0 && ms < 60_000) phone.ping = ms;
    }
    if (m.t === 'cheers' && game.phase === 'lobby' && Date.now() - phone.cheered > 400) {
      phone.cheered = Date.now();
      const name = game.players.find((p) => p.id === id)?.name;
      if (name) for (const tv of tvs.keys()) toTv(tv, { t: 'cheers', name });
    }
    if (m.t === 'ready' && engine.setReady(game, id, m.on === true)) {
      tick();
      changed();
    }
    if (m.t === 'answer' && engine.answer(game, id, String(m.key), m.i, Date.now())) {
      tick();
      changed();
    }
  });
}

/** When the game last moved by itself. A click made at that very moment was meant for the step before. */
let movedAt = 0;
function tick(): boolean {
  if (!engine.tick(game, online, Date.now())) return false;
  // Otherwise it has only started waiting for the answer, or everybody has just got ready.
  if (!game.auto && !game.check) movedAt = Date.now();
  return true;
}
const late = (): boolean => Date.now() - movedAt < 500;

const step = (dir: 'next' | 'back'): void => {
  if (dir === 'next' && late()) return;
  if (dir === 'next') engine.next(game, quiz(), Date.now()); else engine.back(game, Date.now());
  changed();
};

function onTv(sock: WebSocket, local: boolean): void {
  const tv: Tv = { sent: '', blocked: false, local, seen: Date.now() };
  tvs.set(sock, tv);
  sock.on('error', () => {});
  sock.on('close', () => { tvs.delete(sock); broadcast(); });
  sock.on('message', (data) => {
    const m = parse<FromTv>(data);
    tv.seen = Date.now();
    if (m?.t === 'sound') {
      if (typeof m.blocked === 'boolean') tv.blocked = m.blocked;
      if (m.ended) sound.playing = false;
      broadcast();
    }
    // Only the laptop may drive the game; the presentation itself is open to the network.
    if (local && (m?.t === 'next' || m?.t === 'back') && !['lobby', 'final'].includes(game.phase)) step(m.t);
  });
  toTv(sock, { t: 'qr', ...qr });
  broadcast();
  sendSound(sock);
}

function configure(patch: Partial<Config>): void {
  const c = { ...store.config };
  if (typeof patch.file === 'string' && game.phase === 'lobby' && store.get(patch.file)) c.file = patch.file;
  if (typeof patch.volume === 'number') c.volume = Math.min(100, Math.max(0, Math.round(patch.volume) || 0));
  if (isLang(patch.lang)) c.lang = patch.lang;
  if (typeof patch.waiting === 'boolean') c.waiting = patch.waiting;
  if (typeof patch.motion === 'boolean') c.motion = patch.motion;
  if (isTheme(patch.theme)) c.theme = patch.theme;
  if (isMode(patch.show)) c.show = patch.show;
  if (isMode(patch.panel)) c.panel = patch.panel;
  if (patch.qr === 'always' || patch.qr === 'button' || patch.qr === 'toggle') { c.qr = patch.qr; qrUntil = 0; }
  if (typeof patch.url === 'string') c.url = patch.url.slice(0, 100);
  store.saveConfig(c);
  for (const sock of tvs.keys()) sendSound(sock);
  void refreshQr();
}

/** Carries out one command and tells whether anything came of it. */
function obey(m: AdminCommand): boolean {
  const now = Date.now();
  // The game waits behind the results so far.
  if (game.results && ['skipRound', 'skipAnswers', 'withdraw', 'extend', 'pause'].includes(m.t)) return false;
  switch (m.t) {
    case 'config': configure(m.patch ?? {}); return true;
    case 'rules': setRules(cleanRules({ ...currentRules(), ...m.patch })); changed(); return true;
    case 'qr': return flashQr(m.on === true);
    case 'resetRules': setRules(defaults()); changed(); return true;
    case 'saveRules': {
      const rules = currentRules();
      const saved = store.save(store.config.file, { ...quiz(), defaults: rules });
      if (!saved || saved === 'conflict') return false;
      setRules(rules);
      changed();
      return true;
    }
    case 'round': {
      const { file, rounds } = store.config;
      const round = quiz().rounds.find((r) => r.id === m.id);
      if (!round) return false;
      const rest = (rounds[file] ?? []).filter((x) => x !== m.id);
      store.saveConfig({ ...store.config, rounds: { ...rounds, [file]: m.on === (round.kind === 'main') ? rest : [...rest, m.id] } });
      broadcast();
      return true;
    }
    case 'rounds': {
      const { file, rounds } = store.config;
      const playable = new Set(roundInfos().filter((r) => r.count).map((r) => r.id));
      const kept = (rounds[file] ?? []).filter((id) => !playable.has(id));
      const switched = quiz().rounds.filter((r) => playable.has(r.id) && (r.kind === 'main') !== (m.on === true)).map((r) => r.id);
      store.saveConfig({ ...store.config, rounds: { ...rounds, [file]: [...kept, ...switched] } });
      broadcast();
      return true;
    }
    case 'sound':
      if (!sound.key) return false;
      setSound({ ...sound, playing: m.do !== 'pause', seq: sound.seq + (m.do === 'restart' ? 1 : 0) });
      broadcast();
      return true;
    case 'next': case 'back': {
      if (m.t === 'next' && late()) return true;
      const at = (): string => JSON.stringify([game.phase, game.index, game.review, game.tie, game.results, !game.check]);
      const before = at();
      step(m.t);
      return at() !== before;
    }
    default:
  }
  const ok = ((): boolean => {
    switch (m.t) {
      case 'start': return game.players.length > 0 && engine.start(game, quiz(), planned());
      case 'extend': return engine.extend(game, Number(m.seconds));
      case 'pause': return engine.pause(game, now);
      case 'skipRound': return engine.skipRound(game);
      case 'skipAnswers': return engine.skipAnswers(game, now);
      // The game may have moved on while the quizmaster was deciding.
      case 'withdraw': return engine.onStage(game)?.q.id === String(m.id) && engine.withdraw(game, quiz(), now);
      case 'finish': return engine.finish(game, m.to === 'results' ? 'results' : 'answers');
      case 'tiebreak': return engine.startTie(game, quiz(), now);
      case 'addRounds': return Array.isArray(m.ids) && engine.addRounds(game, quiz(), m.ids.map(String));
      case 'results': return engine.showResults(game, m.on === true, now);
      case 'check': return engine.askReady(game, m.on === true, now);
      case 'newGame': qrUntil = 0; game = engine.newGame(game.players, game.settings); return true;
      case 'rename': return engine.renamePlayer(game, String(m.id), cleanName(m.name), online);
      case 'remove': {
        const ids = game.players.map((p) => p.id).filter((id) => Array.isArray(m.ids) && m.ids.includes(id));
        for (const id of ids) {
          const phone = phones.get(id);
          engine.removePlayer(game, id);
          phones.delete(id);
          if (phone) { toPhone(phone.sock, { t: 'removed' }); phone.sock.close(4001, 'removed'); }
        }
        return ids.length > 0;
      }
      default: return false;
    }
  })();
  changed();
  return ok;
}

function onAdmin(sock: WebSocket): void {
  admins.set(sock, '');
  sock.on('error', () => {});
  sock.on('close', () => admins.delete(sock));
  sock.on('message', (data) => {
    const m = parse<AdminCommand & { n?: number }>(data);
    if (!m) return;
    const done: ToAdmin = { t: 'done', n: Number(m.n) || 0, ok: obey(m) };
    raw(sock, JSON.stringify(done));
  });
  void refreshQr();
}

// ---------- server ----------
const server = createHttp(store, { quizChanged: broadcast, onStage: () => engine.onStage(game)?.q, lang: quizLang,
  running: () => (['lobby', 'final'].includes(game.phase) ? null : infoOf(engine.report(game, quiz().title, null))),
  result: (id) => (id === String(game.startedAt) && !['lobby', 'final'].includes(game.phase) ? engine.report(game, quiz().title, null) : store.result(id)) });
const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
server.on('upgrade', (req, socket, head) => {
  const at = (req.url ?? '').split('?')[0];
  const local = isLocal(req);
  if (!sameOrigin(req) || !['/ws', '/ws-tv', ...(local ? ['/ws-admin'] : [])].includes(at ?? '')) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (at === '/ws') onPhone(ws); else if (at === '/ws-tv') onTv(ws, local); else onAdmin(ws);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, phone] of phones) {
    if (now - phone.seen > DEAD_MS) { drop(id, phone.sock); phone.sock.terminate(); }
    else toPhone(phone.sock, { t: 'ping', at: now });
  }
  // A presentation on another device may fall asleep or lose the Wi-Fi as well.
  for (const [sock, tv] of tvs) {
    if (now - tv.seen > DEAD_MS) { tvs.delete(sock); sock.terminate(); }
    else toTv(sock, { t: 'ping' });
  }
  // Pings are measured all the time, but the panel is redrawn at most this often because of them.
  broadcast();
}, PING_MS);
setInterval(() => void refreshQr(), 5000);
setInterval(() => {
  if (tick()) changed();
  if (qrUntil && Date.now() >= qrUntil) { qrUntil = 0; broadcast(); }
}, 200);

server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE' && port < firstPort + 10) { server.listen(++port, '0.0.0.0'); return; }
  fail(t.server.startFailed, e.message);
});

server.on('listening', () => {
  const base = `http://localhost:${port}`;
  console.log(`\n${t.server.running}\n`);
  const row = (label: string, value: string): void => console.log(`  ${label.padEnd(14)}${value}`);
  row(t.server.game, `${base}/admin`);
  row(t.server.presentation, `${base}/tv`);
  row(t.server.editor, `${base}/editor`);
  quiz(); // settles which file is the active one
  if (game.phase === 'final') store.keepResult(game, quiz().title);
  void refreshQr();
  followSound();
  for (const a of nets) row(t.server.phones, `${a.url}  (${a.name})`);
  if (!nets.length) console.log(`  ${t.server.noNetwork}`);
  if (/microsoft/i.test(os.release())) console.log(`\n  ${t.server.wsl}`);
  console.log(`\n${t.server.stop}\n`);
  if (process.env.NO_OPEN) return;
  const page = `${base}/admin`;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', page]]
    : process.platform === 'darwin' ? ['open', [page]] : ['xdg-open', [page]];
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => { store.flushGame(game); process.exit(0); });
}
server.listen(port, '0.0.0.0');
