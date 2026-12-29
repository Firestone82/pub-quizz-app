import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_LANG, LANGUAGES, lang, setLang, t, textAt } from '../src/shared/i18n';
import { plurals } from '../src/shared/plural';

/** All texts and all functions that make them, with their paths. */
const texts = (at: unknown, path = ''): [path: string, text: unknown][] => (at && typeof at === 'object'
  ? Object.entries(at).flatMap(([k, v]) => texts(v, path ? `${path}.${k}` : k)) : [[path, at]]);
const paths = (at: unknown): string[] => texts(at).map(([path, text]) => `${path}:${typeof text}`);

test('every language has the same texts', () => {
  const wanted = paths(LANGUAGES[DEFAULT_LANG]);
  for (const [code, messages] of Object.entries(LANGUAGES)) {
    const own = paths(messages);
    assert.deepEqual(wanted.filter((p) => !own.includes(p)), [], `missing in ${code}.ts`);
    assert.deepEqual(own.filter((p) => !wanted.includes(p)), [], `not in en.ts, only in ${code}.ts`);
    assert.equal(messages.locale, code);
  }
});

test('every language has the right number of words for its numbers', () => {
  for (const [code, messages] of Object.entries(LANGUAGES)) {
    for (const [path, text] of texts(messages)) {
      if (typeof text !== 'function' || path === 'list') continue;
      for (let n = 0; n <= 30; n++) assert.doesNotThrow(() => text(n, n, n, n, n), `${path} in ${code}.ts`);
    }
  }
  assert.throws(() => plurals('pl').count(2, 'gracz', 'gracze'), /pl needs 3 words/);
});

test('numbers get the right word', () => {
  const inPolish = [0, 1, 2, 5, 12, 22, 25].map((n) => LANGUAGES.pl?.players(n));
  assert.deepEqual(inPolish, ['0 graczy', '1 gracz', '2 gracze', '5 graczy', '12 graczy', '22 gracze', '25 graczy']);
  const inCzech = [0, 1, 2, 5, 22].map((n) => LANGUAGES.cs?.players(n));
  assert.deepEqual(inCzech, ['0 hráčů', '1 hráč', '2 hráči', '5 hráčů', '22 hráčů']);
  assert.equal(plurals('en').count(1000000, 'player', 'players'), '1,000,000 players');
  assert.equal(plurals('fr').count(1000000, 'joueur', 'joueurs').endsWith('joueurs'), true, 'a kind only millions have');
});

test('texts named in the pages exist in every language', () => {
  for (const page of ['admin', 'editor', 'results', 'phone', 'tv']) {
    const html = fs.readFileSync(`src/web/${page}.html`, 'utf8');
    assert.ok(html.includes('<html lang="en">'), 'the server replaces exactly this');
    for (const [, path = ''] of html.matchAll(/data-t(?:-[a-z-]+)?="([^"]+)"/g)) {
      for (const [code, messages] of Object.entries(LANGUAGES)) assert.ok(textAt(path, messages), `${page}: ${path} (${code})`);
    }
  }
});

test('an unknown language falls back to the default', () => {
  setLang('cs');
  assert.equal(t.points(3), '3 body');
  assert.equal(t.points(5), '5 bodů');
  setLang('toString');
  assert.equal(lang, 'en');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 21, 112].map(t.phone.place), ['1st', '2nd', '3rd', '4th', '11th', '12th', '21st', '112th']);
  assert.equal(t.list(['Ann', 'Bob', 'Cid']), 'Ann, Bob and Cid');
});
