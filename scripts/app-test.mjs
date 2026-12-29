// Starts a copy of the app from dist/app the way somebody without Node would, and checks that it works and keeps its data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const windows = process.platform === 'win32';
const port = 3790;
const base = `http://localhost:${port}`;
const temp = await mkdtemp(path.join(os.tmpdir(), 'quizapp-'));
const dir = path.join(temp, 'Quiz App ěš');
await cp('dist/app/QuizApp', dir, { recursive: true });

/** Started from another folder and without a PATH, so neither can help it find Node or the data. */
async function run(check) {
  const env = { NO_OPEN: '1', ...(windows && { SystemRoot: process.env.SystemRoot }) };
  const app = spawn(path.join(dir, windows ? 'QuizApp.exe' : 'QuizApp'), [String(port)], { cwd: os.tmpdir(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let printed = '';
  for (const stream of [app.stdout, app.stderr]) stream.on('data', (d) => { printed += d; });
  const ended = once(app, 'exit');
  try {
    for (let i = 0; !printed.includes(`${base}/admin`); i++) {
      assert.ok(i < 100 && app.exitCode === null, `The app did not start:\n${printed}`);
      await wait(200);
    }
    await check();
  } finally {
    app.kill();
    await ended;
  }
}

const get = async (at) => {
  const res = await fetch(base + at);
  assert.equal(res.status, 200, at);
  return res;
};
const titles = async () => (await (await get('/api/quizzes')).json()).quizzes.map((q) => q.title);

try {
  await run(async () => {
    for (const page of ['/', '/tv', '/admin', '/editor', '/results']) assert.match(await (await get(page)).text(), /<html/, page);
    assert.ok((await titles()).length > 0, 'The quizzes next to the app are missing.');
    const made = await fetch(`${base}/api/quizzes`, { method: 'POST', headers: { origin: base }, body: JSON.stringify({ title: 'Kept quiz' }) });
    assert.equal(made.status, 200);
  });
  assert.equal(JSON.parse(await readFile(path.join(dir, 'data/quizzes/kept-quiz.json'), 'utf8')).title, 'Kept quiz');
  await run(async () => assert.ok((await titles()).includes('Kept quiz'), 'The quiz is gone after a restart.'));
  console.log('The app works.');
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
