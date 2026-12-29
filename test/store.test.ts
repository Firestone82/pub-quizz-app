import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cleanRules } from '../src/shared/quiz';
import type { Rules } from '../src/shared/types';
import { Store } from '../src/server/store';

const temp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-'));
const question = { id: 'a', text: 'Q', options: ['1', '2', '3', '4'], correct: 1 };
const sample = { title: 'Vánoční kvíz', rev: 3, rounds: [{ id: 'r', title: 'R', kind: 'main', questions: [question] }] };

test('the single quiz of the first version is taken over with its content', () => {
  const dir = temp();
  fs.writeFileSync(path.join(dir, 'quiz.json'), JSON.stringify(sample));
  const store = new Store(dir);
  assert.deepEqual(store.list(), [{ file: 'vanocni-kviz.json', title: 'Vánoční kvíz', questions: 1 }]);
  assert.equal(store.get('vanocni-kviz.json')?.rounds[0]?.questions[0]?.text, 'Q');
  assert.ok(!fs.existsSync(path.join(dir, 'quiz.json')));
  assert.equal(new Store(dir).list().length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'backup', 'vanocni-kviz.json')));
});

test('saving checks the version and keeps files apart', () => {
  const store = new Store(temp());
  const one = store.create({ title: 'Same', rev: 0, rounds: [] });
  const two = store.create({ title: 'Same', rev: 0, rounds: [] });
  assert.deepEqual([one, two], ['same.json', 'same-2.json']);
  assert.notEqual(store.save(one, { title: 'New', rev: 0, rounds: [] }), 'conflict');
  assert.equal(store.save(one, { title: 'Old tab', rev: 0, rounds: [] }), 'conflict');
  assert.equal(store.get(one)?.title, 'New');
  assert.equal(store.get(two)?.title, 'Same');
  assert.equal(store.save('gone.json', {}), null);
  assert.equal(store.get('../config.json'), null);
});

test('export and import carry the media along and never overwrite anything', () => {
  const from = new Store(temp());
  fs.writeFileSync(path.join(from.mediaDir, 'pic.png'), 'PNG-A');
  const file = from.create({ ...sample, rounds: [{ id: 'r', title: 'R', kind: 'main', questions: [{ ...question, options: ['1', '2', '3', '4'], image: 'pic.png' }] }] });
  const bundle: unknown = JSON.parse(JSON.stringify(from.exportQuiz(file)));
  const to = new Store(temp());
  fs.writeFileSync(path.join(to.mediaDir, 'pic.png'), 'PNG-B');
  const first = to.importQuiz(bundle);
  const second = to.importQuiz(bundle);
  assert.ok(first && second && first !== second);
  assert.equal(to.get(first)?.rounds[0]?.questions[0]?.image, 'pic-2.png');
  assert.equal(fs.readFileSync(path.join(to.mediaDir, 'pic-2.png'), 'utf8'), 'PNG-A');
  assert.equal(fs.readFileSync(path.join(to.mediaDir, 'pic.png'), 'utf8'), 'PNG-B');
  assert.ok(to.importQuiz(sample), 'a bare quiz file works too');
  assert.equal(to.importQuiz({ hello: 1 }), null);
  assert.equal(to.importQuiz(null), null);
});

test('a deleted quiz is only moved aside', () => {
  const dir = temp();
  const store = new Store(dir);
  const file = store.create({ title: 'X', rev: 0, rounds: [] });
  assert.ok(store.remove(file));
  assert.equal(store.list().length, 0);
  assert.equal(fs.readdirSync(path.join(dir, 'deleted')).length, 1);
});

test('rules belong to the quiz and the settings of older versions are taken over', () => {
  const dir = temp();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ file: 'a.json', reveal: 'now', scoring: 'correct', limit: 0, shuffle: true, url: 'x', rounds: {} }));
  const store = new Store(dir);
  assert.deepEqual(store.config.rules, { 'a.json': { auto: 0, readyCheck: false, ready: 0, lead: 0, reveal: 'now', scoring: 'correct', timed: false, limit: 20, change: true, letters: false, shuffle: true, standings: true, board: 'side', lang: '' } });
  assert.equal(store.config.url, 'x');
  const defaults = { auto: 7, readyCheck: true, ready: 5, lead: -1, reveal: 'now', scoring: 'speed', timed: true, limit: 45, change: false, letters: true, shuffle: false, standings: true, board: 'side', lang: 'cs' };
  const file = store.importQuiz({ ...sample, defaults });
  assert.deepEqual(file && store.get(file)?.defaults, defaults);
  const odd = store.importQuiz({ ...sample, defaults: { ...defaults, lang: 'xx', average: 'round' } });
  assert.deepEqual(odd && store.get(odd)?.defaults, { ...defaults, lang: '' }, 'an unknown language and a removed setting are dropped');
  assert.deepEqual(file && store.exportQuiz(file)?.quiz.defaults, defaults);
  const place = (rules: object): string => { const { standings, board } = cleanRules(rules as Partial<Rules>); return `${standings} ${board}`; };
  assert.deepEqual([{ standings: 'full' }, { standings: 'round' }, { standings: 'answer' }, {}, { standings: 'never' }, { standings: false, board: 'full' }].map(place), ['true full', 'true full', 'true side', 'true side', 'false side', 'false full'], 'the place used to be a part of the setting');
  const kept = temp();
  fs.writeFileSync(path.join(kept, 'config.json'), JSON.stringify({ file: 'a.json', rules: { 'a.json': { standings: 'round' }, 'b.json': { standings: 'never' } } }));
  assert.deepEqual(new Store(kept).config.rules, { 'a.json': { standings: true, board: 'full' }, 'b.json': { standings: false } });
});

test('the QR code switch of older versions becomes the button', () => {
  const dir = temp();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ file: 'a.json', rules: {}, rounds: {}, qr: true }));
  assert.equal(new Store(dir).config.qr, 'button');
  fs.writeFileSync(file, JSON.stringify({ file: 'a.json', rules: {}, rounds: {}, qr: 'always' }));
  assert.equal(new Store(dir).config.qr, 'always');
  fs.writeFileSync(file, JSON.stringify({ file: 'a.json', rules: {}, rounds: {}, qr: 'toggle', qrFor: 15 }));
  const { config } = new Store(dir);
  assert.equal(config.qr, 'toggle');
  assert.ok(!('qrFor' in config), 'the time is no longer a setting');
});

test('colours unknown to the app fall back to the usual ones', () => {
  const dir = temp();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ theme: '"><script>', show: 'pink', panel: 'dark' }));
  const { config } = new Store(dir);
  assert.deepEqual([config.theme, config.show, config.panel], ['forest', 'dark', 'dark']);
});
