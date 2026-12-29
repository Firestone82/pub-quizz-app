# Instructions for agents

QuizApp is a pub quiz that runs on one laptop and is played from phones on the same Wi-Fi.

## Creating or editing a quiz

Read [docs/creating-quizzes.md](docs/creating-quizzes.md) first. It has the file format, the rules for good questions and the steps. In short:

1. Write one file to `data/quizzes/<name>.json`. Do not touch other quizzes.
2. Verify every answer against a reliable source and put it in `sources`.
3. Run `npm run check-quiz -- data/quizzes/<name>.json` until it reports OK.

A quiz needs no change in the code and no build.

## Changing the code

Read [docs/development.md](docs/development.md). In short:

- Run `npm run typecheck` and `npm test`, then `npm run build`. The build in `dist/` is not in git.
- Texts belong to `src/shared/i18n/`, in every language, never directly into the code. `npm run language` shows what is not translated.
- A phone or the presentation must never receive the correct answer before it is revealed. Tests guard this.
- Try things on a copy of the data and another port, a real game may be running: set `QUIZ_DATA` to the copy and `NO_OPEN=1`, then run `node dist/quiz.cjs 3700`.
