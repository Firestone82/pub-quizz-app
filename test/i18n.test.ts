import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_LANG, LANGUAGES, lang, setLang, t, textAt } from '../src/shared/i18n';

/** Paths of all texts and of all functions that make them. */
const paths = (at: unknown, path = ''): string[] => (at && typeof at === 'object'
  ? Object.entries(at).flatMap(([k, v]) => paths(v, path ? `${path}.${k}` : k)) : [`${path}:${typeof at}`]);

test('every language has the same texts', () => {
  const wanted = paths(LANGUAGES[DEFAULT_LANG]).sort();
  for (const [code, messages] of Object.entries(LANGUAGES)) {
    assert.deepEqual(paths(messages).sort(), wanted, code);
    assert.equal(messages.locale, code);
  }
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
