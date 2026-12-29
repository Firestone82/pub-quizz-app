# Development

```
npm install
npm test              # builds the pages, then runs the tests
npm run typecheck
npm run language      # shows what is left to translate
npm run build         # writes dist/quiz.cjs
npm run app           # makes the app that runs without Node, in dist/app/QuizApp
npm run test-app      # starts a copy of that app and checks it
```

`dist/quiz.cjs` contains the server, the pages and the fonts. It is not in git: `npm start` builds it before running, and releases have it ready.

To try a change without touching your data or a running game, use a copy of `data` and another port. In PowerShell:

```powershell
$env:QUIZ_DATA = 'C:\temp\quiz-data'; $env:NO_OPEN = '1'; node dist/quiz.cjs 3700
```

`QUIZ_DATA` is the data folder and `NO_OPEN` keeps the browser closed.

## Releasing

Set the version in `package.json`, commit it, then tag it and push the tag:

```
git tag v1.0.0
git push origin v1.0.0
```

GitHub Actions runs the checks and publishes a release with the apps for Windows and Linux and a zip for those who have Node. See `.github/workflows/release.yml`. It makes the apps for every pull request too, they are among the artifacts of the run.

## The app without Node

`npm run app` puts `dist/quiz.cjs` into a copy of the Node it runs on, as a [single executable application](https://nodejs.org/api/single-executable-applications.html). It needs Node 25.5 or newer and makes the app for the system it runs on. The app is about 100 MB on Windows and 155 MB on Linux, nearly all of it Node, and less than half of that to download.

The app keeps its data in `data` next to itself. `npm run app` puts the quizzes from git there the first time and leaves the folder alone afterwards.

## Structure

| Path | Content |
| --- | --- |
| `src/server/game.ts` | Rules of the game as plain functions without I/O |
| `src/server/index.ts` | WebSockets, commands from the game page, timers |
| `src/server/http.ts` | Pages, media, the API of the editor |
| `src/server/store.ts` | Quizzes, settings and the saved game on disk |
| `src/web/` | Pages in plain TypeScript: `admin`, `editor`, `results`, `tv`, `phone` |
| `src/server/results.ts` | Excel and CSV exports of the results |
| `src/shared/` | Types, checks and texts used by both sides. `report.ts` has the statistics, `pdf.ts` the PDF, which the browser makes |
| `scripts/build.mjs` | Puts each page into one HTML file and all of it into `dist/quiz.cjs` |
| `scripts/app.mjs`, `scripts/app-test.mjs` | Makes the app that runs without Node, and checks it |
| `scripts/language.mjs` | Adds a language and shows what is left to translate |
| `scripts/check-quiz.mjs` | Checks quiz files |
| `test/` | Tests of the game, the storage, the results and the languages |

The server holds the whole state. After every change it sends each screen its complete view, and the page redraws what differs. `adminView`, `tvView` and `phoneView` in `game.ts` decide what each screen may know. The correct answer must not leave them for a phone or the presentation before it is revealed.

The game page, the editor and the results answer only on `localhost`. Phones and the presentation are open to the network.

## Adding a language

1. Run `npm run language -- de` with the two-letter code of the language. It makes `src/shared/i18n/de.ts` with the English texts and adds the language to the settings.
2. Translate the texts in quotes. Leave the names before the colons and the `${...}` parts as they are, but put the parts where the language needs them.
3. Run the same command again to see what is still in English. A few texts may stay the same, such as the name of a format.
4. Run `npm run typecheck`, `npm test` and `npm start`, and choose the language in **Settings**.

Words with numbers are in `count(n, 'player', 'players')`. Every language has as many of them as it needs, and the command says which numbers they are for: Polish has `count(n, 'gracz', 'gracze', 'graczy')` for 1, 2 and 5.

### Adding or changing a text

Put it into every file in `src/shared/i18n/`. `npm run typecheck` and `npm test` fail while a language lacks a text, and `npm run language` lists texts that are only copied from English.

The bundled fonts cover Latin scripts. For others add a subset in `scripts/build.mjs`.
