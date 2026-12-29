// Checks quiz files before they are played: npm run check-quiz -- data/quizzes/my-quiz.json
// The app itself quietly repairs or skips what is wrong, so this is the place to find out.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MEDIA = { image: /\.(jpe?g|png|gif|webp|avif)$/i, audio: /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i };
const KEYS = {
  quiz: ['title', 'rev', 'defaults', 'rounds'],
  round: ['id', 'title', 'kind', 'questions'],
  question: ['id', 'text', 'options', 'correct', 'points', 'image', 'audio', 'audioStart', 'explain', 'note', 'keepOrder', 'sources'],
};
const RULES = {
  reveal: ['end', 'round', 'now'], scoring: ['correct', 'question', 'speed', 'difficulty'], standings: ['never', 'answer', 'round'],
  lang: ['', ...readdirSync(new URL('../src/shared/i18n/', import.meta.url)).map((f) => f.replace(/\.ts$/, '')).filter((f) => f !== 'index')],
  timed: 'boolean', change: 'boolean', letters: 'boolean', readyCheck: 'boolean', shuffle: 'boolean', limit: [3, 600], auto: [-1, 120], ready: [0, 60], lead: [-1, 60],
};
const isText = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

function check(file) {
  const errors = [];
  const ids = new Set();
  const known = (at, value, keys) => { for (const k of Object.keys(value)) if (!keys.includes(k)) errors.push(`${at}: unknown field "${k}"`); };
  const id = (at, value) => {
    if (typeof value !== 'string' || !/^[\w-]{1,40}$/.test(value)) errors.push(`${at}: "id" has to be 1 to 40 letters, digits, "-" or "_"`);
    else if (ids.has(value)) errors.push(`${at}: id "${value}" is used twice`);
    ids.add(value);
  };
  if (!/^[a-z0-9][a-z0-9_-]*\.json$/i.test(path.basename(file))) errors.push('the file name may have only letters without accents, digits, "-" and "_", and ends with .json');
  let quiz;
  try { quiz = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return [`cannot be read: ${e.message}`]; }
  if (!quiz || typeof quiz !== 'object' || !Array.isArray(quiz.rounds)) return ['there is no "rounds" list'];
  known('quiz', quiz, KEYS.quiz);
  if (!isText(quiz.title, 120)) errors.push('quiz: "title" is missing or longer than 120 characters');
  if (!Number.isInteger(quiz.rev) || quiz.rev < 0) errors.push('quiz: "rev" has to be a whole number, 0 in a new quiz');
  known('defaults', quiz.defaults ?? {}, [...Object.keys(RULES), 'average']); // The average score was removed, older files may still have it.
  for (const [key, value] of Object.entries(quiz.defaults ?? {})) {
    const rule = RULES[key];
    const fine = !rule || (rule === 'boolean' ? typeof value === 'boolean'
      : typeof rule[0] === 'number' ? Number.isInteger(value) && value >= rule[0] && value <= rule[1] : rule.includes(value));
    if (!fine) errors.push(`defaults: "${key}" has to be ${rule === 'boolean' ? 'true or false' : rule.filter((v) => v !== '').join(typeof rule[0] === 'number' ? ' to ' : ', ')}`);
  }
  const media = path.join(path.dirname(file), '..', 'media');
  let count = 0;
  quiz.rounds.forEach((round, r) => {
    const inRound = `round ${r + 1}`;
    known(inRound, round, KEYS.round);
    id(inRound, round.id);
    if (!isText(round.title, 120)) errors.push(`${inRound}: "title" is missing or longer than 120 characters`);
    if (!['main', 'extra', 'tiebreak'].includes(round.kind)) errors.push(`${inRound}: "kind" has to be main, extra or tiebreak`);
    if (!Array.isArray(round.questions) || !round.questions.length) { errors.push(`${inRound}: there are no questions`); return; }
    round.questions.forEach((q, i) => {
      count++;
      const at = `${inRound}, question ${i + 1}`;
      known(at, q, KEYS.question);
      id(at, q.id);
      if (!isText(q.text, 600)) errors.push(`${at}: "text" is missing or longer than 600 characters`);
      const options = Array.isArray(q.options) ? q.options : [];
      if (options.length < 2 || options.length > 6) errors.push(`${at}: there have to be 2 to 6 options`);
      if (options.some((o) => !isText(o, 200))) errors.push(`${at}: an option is empty or longer than 200 characters`);
      if (new Set(options.map((o) => String(o).trim().toLowerCase())).size !== options.length) errors.push(`${at}: two options are the same`);
      if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= options.length) errors.push(`${at}: "correct" has to be the index of an option, counted from 0`);
      if (q.points !== undefined && (!Number.isInteger(q.points) || q.points < 1 || q.points > 1000)) errors.push(`${at}: "points" has to be a whole number from 1 to 1000`);
      for (const kind of ['image', 'audio']) {
        if (q[kind] === undefined) continue;
        if (!MEDIA[kind].test(q[kind])) errors.push(`${at}: "${kind}" is not a supported file type`);
        else if (!existsSync(path.join(media, path.basename(q[kind])))) errors.push(`${at}: data/media/${q[kind]} does not exist`);
      }
      if (q.keepOrder !== undefined && typeof q.keepOrder !== 'boolean') errors.push(`${at}: "keepOrder" has to be true or false`);
      for (const s of q.sources ?? []) if (!isText(s.label, 200) || !/^https?:\/\/\S/.test(s.url)) errors.push(`${at}: a source needs a "label" and a "url" starting with http`);
    });
  });
  if (!errors.length) console.log(`${file}: OK, ${quiz.rounds.length} rounds, ${count} questions`);
  return errors;
}

const files = process.argv.slice(2);
if (!files.length) { console.error('Usage: npm run check-quiz -- data/quizzes/my-quiz.json'); process.exit(2); }
for (const file of files) {
  const errors = check(file);
  if (!errors.length) continue;
  process.exitCode = 1;
  console.error(`${file}:\n${errors.map((e) => `  - ${e}`).join('\n')}`);
}
