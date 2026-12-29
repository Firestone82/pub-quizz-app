const ORDER: Intl.LDMLPluralRule[] = ['zero', 'one', 'two', 'few', 'many', 'other'];

/**
 * Numbers with words for the texts of one language. The words are given in the order the language needs them:
 * English has two (1 player, 2 players), Czech and Polish three (1, 2, 5). `npm run language` says which numbers they are for.
 */
export function plurals(locale: string): {
  /** The number as the language writes it. */
  num: (n: number) => string;
  /** Only the word that belongs to the number. */
  word: (n: number, ...words: string[]) => string;
  /** The number and the word. */
  count: (n: number, ...words: string[]) => string;
  /** For every word one number it is used with. */
  examples: number[];
} {
  const rules = new Intl.PluralRules(locale);
  const first = new Map<Intl.LDMLPluralRule, number>();
  for (let n = 200; n > 0; n--) first.set(rules.select(n), n);
  if (!first.has(rules.select(0))) first.set(rules.select(0), 0);
  const kinds = ORDER.filter((k) => first.has(k));
  const num = (n: number): string => n.toLocaleString(locale);
  const word = (n: number, ...words: string[]): string => {
    if (words.length !== kinds.length) throw new Error(`${locale} needs ${kinds.length} words, not ${words.length}: ${words.join(', ')}`);
    // Millions and fractions can have a kind of their own, the last word is the closest.
    return words[kinds.indexOf(rules.select(n))] ?? words[words.length - 1] ?? '';
  };
  return { num, word, count: (n, ...words) => `${num(n)} ${word(n, ...words)}`, examples: kinds.map((k) => first.get(k) ?? 0) };
}
