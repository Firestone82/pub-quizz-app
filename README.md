# QuizApp

[![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](docs/development.md)
[![No install, no internet](https://img.shields.io/badge/runs-offline-0b3a28)](#run)
[![Languages: English, Czech](https://img.shields.io/badge/languages-English%20%7C%20Czech-ffc83d)](docs/development.md#adding-a-language)
[![Quizzes by AI agents](https://img.shields.io/badge/quizzes-agent%20ready-6b2f8a)](AGENTS.md)

A pub quiz that runs on one laptop. Players join from their phones over local Wi-Fi by scanning a QR code. Nothing to install on the phones, no internet needed.

![A game from joining to the results](docs/images/demo.gif)

## Run

You need [Node.js](https://nodejs.org/) 18 or newer.

**To play**, download the zip from [Releases](https://github.com/Firestone82/pub-quizz-app/releases), unzip it and double-click `start.cmd`, or run `node dist/quiz.cjs` in its folder. There is nothing to install.

**From the source:**

```
git clone https://github.com/Firestone82/pub-quizz-app.git
cd pub-quizz-app
npm install
npm start
```

`npm start` builds the app and runs it. On Windows `start.cmd` does all of it, including the install.

## Play

1. The game page opens by itself. Pick a quiz and its rounds.
2. Click **Open presentation** and choose **On this computer**, then move that window to the TV or projector. If the TV has its own notebook, choose **On another device** and open the address there.
3. Players scan the QR code and enter a name. Every phone can show the code to the next players before the game starts.
4. Click **Start game**, then go on with the big button, `→` or a slide clicker. **Show results** puts the results so far on the presentation for a break.
5. At the end every phone shows its place and who is just ahead and just behind. If there is time left, go on with extra rounds and the points carry over.

### Results

The **Results** page keeps every finished game: the ranking, how each question went, and who answered what and how fast. Export it to PDF, Excel or CSV.

![Results page with the ranking of the players](docs/images/results-page.jpg)

### Settings

The app is in English and Czech. **Settings** has one language for the app and one for the quiz, which the presentation and the phones use.

It also has six colour themes. Light or dark is chosen separately for the audience and for the quizmaster.

![The six colour themes, dark and light](docs/images/themes.jpg)

Scoring, time limits, countdowns, when answers and standings are shown, and what to do when phones cannot connect: [docs/usage.md](docs/usage.md).

## Create a quiz

Use the built-in editor with pictures, sounds and sources, or let an AI agent write the file. [AGENTS.md](AGENTS.md) leads it to the [quiz guide](docs/creating-quizzes.md), so a request like this is enough:

> Create a quiz about space with 3 rounds of 5 questions and a tiebreak. Verify every answer and add its source.

A quiz is one JSON file in `data/quizzes/`. The game picks it up without a restart.

```json
{
  "title": "Space quiz",
  "rev": 0,
  "defaults": { "lang": "en" },
  "rounds": [
    {
      "id": "planets",
      "title": "Planets",
      "kind": "main",
      "questions": [
        {
          "id": "planets-1",
          "text": "Which planet is the largest in the Solar System?",
          "options": ["Saturn", "Neptune", "Earth", "Jupiter"],
          "correct": 3,
          "explain": "It has more than twice the mass of all the other planets combined.",
          "sources": [{ "label": "Wikipedia: Jupiter", "url": "https://en.wikipedia.org/wiki/Jupiter" }]
        }
      ]
    }
  ]
}
```

`npm run check-quiz -- data/quizzes/space-quiz.json` finds mistakes in it. A complete example is [demo-quiz.json](data/quizzes/demo-quiz.json).

## Develop

```
npm test
npm run typecheck
npm start
```

The code is TypeScript in `src/`. The build in `dist/` is not in git, pushing a tag such as `v1.0.0` publishes it as a release. Architecture, releases and adding a language: [docs/development.md](docs/development.md).
