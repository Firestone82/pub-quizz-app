// Adds a language to the app and shows what is left to translate:
//   npm run language            all languages
//   npm run language -- de      one language, which is created when it does not exist yet
import { build } from 'esbuild';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const DIR = 'src/shared/i18n';
/** Texts that may well be the same in another language, such as PDF or Ping. */
const SAME = /^[^\p{L}]*$|^(PDF|Excel|Ping|Quiz|Editor|offline):?$/u;

async function load(entry) {
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node', charset: 'utf8', logLevel: 'warning' });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
}

/** Copies the English texts without their types, which come from `Messages`, and adds the language to the list. */
function create(code, name, words) {
  const english = readFileSync(`${DIR}/en.ts`, 'utf8');
  const [head, body] = english.split('export const en = {');
  const untyped = body.replace(/\nexport type Messages[^\n]*/, '')
    .replace(/\(((?:\w+: [^()]*?)?)\): string =>/g, (_, args) => `(${args.replace(/(\w+): (?:'[^']*'(?: \| '[^']*')*|[\w[\]]+)/g, '$1')}) =>`)
    .replace("locale: 'en'", `locale: '${code}'`).replace("name: 'English'", `name: ${JSON.stringify(name)}`)
    .replaceAll("toLocaleString('en'", `toLocaleString('${code}'`);
  // As many words with numbers as the language has, so that only their text is left to change.
  const fit = (text) => text.replace(/(count\(\w+)((?:, '[^']*')+)\)/g, (_, start, list) => {
    const given = list.match(/'[^']*'/g);
    return `${[start, ...Array.from({ length: words }, (_, i) => given[Math.min(i + (words === 1 ? 1 : 0), given.length - 1)])].join(', ')})`;
  });
  writeFileSync(`${DIR}/${code}.ts`, fit(`${head.replace("import { plurals } from '../plural';", "$&\nimport type { Messages } from './en';").replace("plurals('en')", `plurals('${code}')`)}export const ${code}: Messages = {${untyped}`));
  const index = readFileSync(`${DIR}/index.ts`, 'utf8');
  writeFileSync(`${DIR}/index.ts`, index.replace(/(import \{ en, type Messages \}[^\n]*\n)/, `$1import { ${code} } from './${code}';\n`).replace(/(LANGUAGES[^\n]*\{ [^}]*?) \}/, `$1, ${code} }`));
}

const flat = (at, path = '') => (at && typeof at === 'object' ? Object.entries(at).flatMap(([k, v]) => flat(v, path ? `${path}.${k}` : k)) : [[path, at]]);
const plain = (s) => s.replace(/\s+/g, '').replace(/: string|: number|: boolean/g, '');

/** Texts that are missing or still in English. */
function left(messages, english) {
  const own = new Map(flat(messages));
  return flat(english).filter(([path, text]) => {
    const mine = own.get(path);
    if (mine === undefined) return true;
    if (['locale', 'name'].includes(path)) return false;
    // A function counts as translated once its code differs, which is right unless it holds no words of its own.
    if (typeof text === 'function') return plain(String(mine)) === plain(String(text)) && /[`'"][^`'"]*\p{L}{2,}[^`'"]*[`'"]/u.test(String(text).replace(/\$\{[^}]*\}/g, ''));
    return mine === text && !SAME.test(text);
  }).map(([path]) => path);
}

const [code, name] = process.argv.slice(2);
if (code && !/^[a-z]{2,3}$/.test(code)) {
  console.error('Usage: npm run language -- <code>, where the code has two or three letters, such as de');
  process.exit(2);
}
if (code) {
  const { examples } = (await load('src/shared/plural.ts')).plurals(code);
  if (!existsSync(`${DIR}/${code}.ts`)) {
    const own = name ?? new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
    create(code, own[0].toLocaleUpperCase(code) + own.slice(1), examples.length);
    console.log(`Created ${DIR}/${code}.ts with the English texts. Translate what is in quotes and keep the \${...} parts.`);
  }
  console.log(`In count() the words belong to numbers such as ${examples.join(', ')}, in this order.\n`);
}

const { LANGUAGES } = await load(`${DIR}/index.ts`);
const { en: english, ...others } = LANGUAGES;
const total = flat(english).length;
for (const [each, messages] of Object.entries(others)) {
  if (code && each !== code) continue;
  const paths = left(messages, english);
  console.log(`${each}  ${messages.name}: ${paths.length ? `${paths.length} of ${total} texts to translate` : `complete, ${total} texts`}`);
  // All of an untouched language would be noise, its file says the same.
  for (const path of code ? paths : paths.slice(0, 5)) console.log(`    ${path}`);
  if (!code && paths.length > 5) console.log(`    and ${paths.length - 5} more, see npm run language -- ${each}`);
}
