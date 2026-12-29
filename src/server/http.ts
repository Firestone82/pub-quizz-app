import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Report, ResultInfo } from '../shared/report';
import type { Question } from '../shared/types';
import { lang, t } from '../shared/i18n';
import type { Mode, Theme } from '../shared/look';
import { isMediaName } from '../shared/quiz';
import { isLocal, sameOrigin } from './net';
import { resultsCsv, resultsXlsx, separatorFor } from './results';
import { mediaType, type Store } from './store';
import adminPage from '../../build/admin.html';
import editorPage from '../../build/editor.html';
import phonePage from '../../build/phone.html';
import resultsPage from '../../build/results.html';
import tvPage from '../../build/tv.html';

const MAX_JSON = 5_000_000;
/** An imported quiz carries its pictures and sounds. */
const MAX_IMPORT = 350_000_000;
const MAX_MEDIA = 60_000_000;

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function reply(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    'content-type': typeof body === 'string' ? `${type}; charset=utf-8` : type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
  });
  res.end(body);
}
/** Pages come out of the build in English and switch by the `lang` of the document. */
/** The colours are in the page from the start, so it does not flash in others before the first message. */
const page = (res: ServerResponse, html: string, theme: Theme, mode: Mode, code = lang): void =>
  reply(res, 200, 'text/html', html.replace('<html lang="en">', `<html lang="${code}" data-theme="${theme}" data-mode="${mode}">`));
const json = (res: ServerResponse, data: unknown): void => reply(res, 200, 'application/json', JSON.stringify(data));

async function readBody(req: IncomingMessage, max = MAX_JSON): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > max) throw new HttpError(413, t.server.tooLarge);
    parts.push(part as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new HttpError(400, t.server.noQuizInFile);
  }
}

async function sendMedia(store: Store, name: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const type = mediaType(name);
  const file = path.join(store.mediaDir, name);
  if (!isMediaName(name) || !type || !fs.existsSync(file)) throw new HttpError(404, t.server.noFile);
  const { size } = fs.statSync(file);
  const head: Record<string, string | number> = {
    'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff',
  };
  // Browsers cannot seek in audio unless the server answers range requests.
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  let start = 0;
  let end = size - 1;
  if (range) {
    start = Number(range[1]);
    end = Math.min(end, range[2] ? Number(range[2]) : end);
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      return;
    }
    head['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  head['content-length'] = size ? end - start + 1 : 0;
  res.writeHead(range ? 206 : 200, head);
  if (!size || req.method === 'HEAD') { res.end(); return; }
  await pipeline(fs.createReadStream(file, { start, end }), res);
}

/** Offers the reply as a file. Plain names are for the few clients that do not understand the other one. */
function download(res: ServerResponse, name: string, plain: string): void {
  const safe = encodeURIComponent(name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '')).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  res.setHeader('content-disposition', `attachment; filename="${plain}"; filename*=UTF-8''${safe}`);
}

async function sendResults(r: Report, type: string, kind: string | null, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const day = new Date(r.startedAt).toLocaleDateString('sv');
  if (type === 'xlsx') {
    const file = Buffer.from(await resultsXlsx(r));
    download(res, `${r.title} ${day}.xlsx`, `results-${day}.xlsx`);
    return reply(res, 200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', file);
  }
  const what = kind === 'questions' || kind === 'answers' ? kind : 'ranking';
  download(res, `${r.title} ${day} ${t.results.csvNames[what]}.csv`, `results-${day}-${what}.csv`);
  // The mark at the start makes Excel read it as UTF-8.
  return reply(res, 200, 'text/csv', `\uFEFF${resultsCsv(r, what, separatorFor(req.headers['accept-language']))}`);
}

async function saveMedia(store: Store, original: string, req: IncomingMessage): Promise<string> {
  const name = store.mediaPath(original);
  if (!name) throw new HttpError(415, t.server.badType);
  const tooBig = new HttpError(413, t.server.over60);
  if (Number(req.headers['content-length']) > MAX_MEDIA) throw tooBig;
  const file = path.join(store.mediaDir, name);
  let size = 0;
  req.on('data', (part: Buffer) => { if ((size += part.length) > MAX_MEDIA) req.destroy(tooBig); });
  try {
    await pipeline(req, fs.createWriteStream(file, { flags: 'wx' }));
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  }
  return name;
}

export interface Hooks {
  /** Tells the running game that a quiz file has changed. */
  quizChanged: () => void;
  /** The question on stage, whose media the presentation may load. */
  onStage: () => Question | undefined;
  /** The game being played now, null when there is none. */
  running: () => ResultInfo | null;
  /** Results of a finished game, or those so far of the running one. */
  result: (id: string) => Report | null;
  /** Language of the presentation and the phones. */
  lang: () => string;
}

export function createHttp(store: Store, hooks: Hooks): http.Server {
  /** Open to the whole network, so the presentation can also run in the browser of a TV. */
  async function publicRoute(at: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (at === '/') page(res, phonePage, store.config.theme, store.config.show, hooks.lang());
    else if (at === '/tv') page(res, tvPage, store.config.theme, store.config.show, hooks.lang());
    else if (at === '/favicon.ico') res.writeHead(204).end();
    else if (at === '/now/image' || at === '/now/audio') {
      // Addressed as "whatever is on now": a file name in the address could give the answer away.
      const q = hooks.onStage();
      const name = at === '/now/image' ? q?.image : q?.audio;
      if (!name) throw new HttpError(404, t.server.nothingOn);
      await sendMedia(store, name, req, res);
    } else return false;
    return true;
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const at = url.pathname;
    if (await publicRoute(at, req, res)) return;
    if (!isLocal(req)) throw new HttpError(403, t.server.localOnly);
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (!reading && !sameOrigin(req)) throw new HttpError(403, t.server.foreign);

    if (reading) {
      if (at === '/admin') return page(res, adminPage, store.config.theme, store.config.panel);
      if (at === '/editor') return page(res, editorPage, store.config.theme, store.config.panel);
      if (at === '/results') return page(res, resultsPage, store.config.theme, store.config.panel);
      if (at === '/host') { res.writeHead(302, { location: '/admin' }).end(); return; }
      if (at === '/api/quizzes') return json(res, { quizzes: store.list(), active: store.config.file, motion: store.config.motion, theme: store.config.theme, mode: store.config.panel });
      if (at === '/api/results') {
        const running = hooks.running();
        return json(res, { results: [...(running ? [running] : []), ...store.results().filter((r) => r.id !== running?.id)], motion: store.config.motion });
      }
      if (at.startsWith('/media/')) return sendMedia(store, decodeURIComponent(at.slice(7)), req, res);
    }
    const [, resultId = '', type = ''] = /^\/api\/results\/(\d+)(?:\.(csv|xlsx))?$/.exec(at) ?? [];
    if (resultId && reading) {
      const result = hooks.result(resultId);
      if (!result) throw new HttpError(404, t.server.noResults);
      return type ? sendResults(result, type, url.searchParams.get('kind'), req, res) : json(res, result);
    }
    if (resultId && req.method === 'DELETE') {
      if (!store.removeResult(resultId)) throw new HttpError(404, t.server.noResults);
      return json(res, {});
    }
    if (at === '/api/quizzes' && req.method === 'POST') {
      const { title, from } = (await readBody(req)) as { title?: unknown; from?: unknown };
      const source = from ? store.get(String(from)) : null;
      const name = String(title ?? '').trim().slice(0, 120) || t.newQuiz;
      const file = store.create(source ? { ...structuredClone(source), title: name } : { title: name, rev: 0, rounds: [] });
      hooks.quizChanged();
      return json(res, { file });
    }
    if (at === '/api/import' && req.method === 'POST') {
      const file = store.importQuiz(await readBody(req, MAX_IMPORT));
      if (!file) throw new HttpError(400, t.server.noQuizInFile);
      hooks.quizChanged();
      return json(res, { file });
    }
    const [, kind, file = ''] = /^\/api\/(quizzes|export)\/([^/]+)$/.exec(at) ?? [];
    if (kind === 'export' && reading) {
      const data = store.exportQuiz(file);
      if (!data) throw new HttpError(404, t.server.noQuiz);
      res.setHeader('content-disposition', `attachment; filename="${file}"`);
      // Indented, so the file is pleasant to read and to compare in git.
      return reply(res, 200, 'application/json', JSON.stringify(data, null, 2) + '\n');
    }
    if (kind === 'quizzes' && reading) {
      const quiz = store.get(file);
      if (!quiz) throw new HttpError(404, t.server.noQuiz);
      return json(res, quiz);
    }
    if (kind === 'quizzes' && req.method === 'PUT') {
      const quiz = store.save(file, await readBody(req));
      if (quiz === 'conflict') throw new HttpError(409, t.server.conflict);
      if (!quiz) throw new HttpError(404, t.server.quizGone);
      hooks.quizChanged();
      return json(res, { rev: quiz.rev });
    }
    if (kind === 'quizzes' && req.method === 'DELETE') {
      if (!store.remove(file)) throw new HttpError(404, t.server.quizGone);
      hooks.quizChanged();
      return json(res, {});
    }
    if (at === '/api/media' && req.method === 'POST') {
      return json(res, { name: await saveMedia(store, url.searchParams.get('name') ?? '', req) });
    }
    throw new HttpError(404, t.server.notFound);
  }

  return http.createServer((req, res) => {
    route(req, res).catch((e: unknown) => {
      if (res.headersSent) { res.destroy(); return; }
      const status = e instanceof HttpError ? e.status : e instanceof URIError ? 400 : 500;
      if (status === 500) console.error(e);
      reply(res, status, 'text/plain', e instanceof HttpError ? e.message : t.server.failed);
    });
  });
}
