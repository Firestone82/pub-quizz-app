# Creating a quiz

For people and AI agents. A quiz is one JSON file in `data/quizzes/`. [general-knowledge.json](../data/quizzes/general-knowledge.json) is a complete example.

## Steps

1. Settle the topic, language, audience, number of rounds and questions. Unless told otherwise, write 3 rounds of 5 questions and a tiebreak round with 2.
2. Write the questions by the rules below and verify every answer.
3. Save the file as `data/quizzes/<name>.json`. The name may have letters without accents, digits, `-` and `_`.
4. Run `npm run check-quiz -- data/quizzes/<name>.json` and fix what it reports.
5. Tell the user the title of the quiz, and which answers you could not verify.

The running game lists a new file by itself, no restart or build is needed.

## Good questions

- **One correct answer.** Nobody in the pub should be able to defend another option. Watch out for records, borders and "first ever" claims.
- **Facts that hold.** For things that change, put the year in the question.
- **Verified.** Open the source and find the fact in it. Prefer Wikipedia, institutions and professional sites to news articles. Never invent a link.
- **Short.** The question is read from across a room. Aim for up to 110 characters, and up to 30 per option.
- **Plausible options** of a similar length and kind. The correct one must not stand out.
- **Spread correct answers** over all positions. Shuffling is optional and may be off.
- **Mixed difficulty.** Start a round with an easy question and do not repeat a fact in another question.
- **No spoilers.** A question, a picture or a fun fact must not give away a later answer.

## Format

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

### Quiz

| Field | Meaning |
| --- | --- |
| `title` | Name of the quiz, up to 120 characters |
| `rev` | Version, `0` in a new quiz. Raise it by one whenever you edit the file, so an open editor does not overwrite your change |
| `defaults` | Settings the quiz starts with, see below |
| `rounds` | List of rounds in the order they are played |

### Round

| Field | Meaning |
| --- | --- |
| `id` | Unique in the whole quiz, letters without accents, digits, `-`, `_`, up to 40 characters |
| `title` | Shown before the round starts |
| `kind` | `main` is played, `extra` only when switched on before the game or added after the main part, `tiebreak` holds questions for a tie at first place |
| `questions` | List of questions |

Put `main` rounds first, then `extra`, then `tiebreak`.

### Question

| Field | Meaning |
| --- | --- |
| `id` | Unique in the whole quiz, the same characters as for a round |
| `text` | The question, up to 600 characters |
| `options` | 2 to 6 different options, up to 200 characters each |
| `correct` | Index of the correct option **counted from 0** |
| `points` | Optional points for the correct answer, 1 to 1000. Used only with `scoring` set to `question`, where a question without them has one point |
| `explain` | Optional fun fact, shown to everyone with the answer |
| `note` | Optional note only the quizmaster sees |
| `keepOrder` | Optional, `true` keeps the options in order when shuffling is on. Use it for numbers and years |
| `image`, `audio` | Optional name of a file in `data/media/`, shown and played by the presentation only |
| `audioStart` | Optional second the clip starts at |
| `sources` | Optional list of `{ "label", "url" }` |

Pictures: JPG, PNG, GIF, WebP or AVIF. Audio: MP3, M4A, AAC, OGG, Opus, WAV or FLAC. Use only files you may use, and mind that phones only say that a picture is on the TV.

### Defaults

Set `lang` to the language of the questions, so that the presentation matches them. Give the other fields only when the user asks for particular settings; those left out get the usual values:

| Field | Values |
| --- | --- |
| `reveal` | Answers are shown at the `end`, after every `round`, or `now`, right after the question |
| `auto` | Seconds after which a waiting answer shows by itself, `-1` = at once, `0` = on click |
| `scoring` | `correct` = one point, `question` = the `points` of the question, `speed` = 500 to 1000 points by speed, `difficulty` = 100 to 1000 points, more when fewer players are right |
| `timed`, `limit` | Whether there is a time limit, and its seconds (3 to 600). `speed` always uses it |
| `ready` | Seconds counted down before every question opens (up to 60), `0` = it opens at once |
| `lead` | Shows the question before its options: seconds until they follow (up to 60), `-1` = on click, `0` = both at once |
| `change` | Whether an answer can be changed while the question is open |
| `letters` | `true` keeps the texts of the options on the presentation, the phones show only A, B, C |
| `readyCheck` | `true` starts every round only after the players confirm that they are ready |
| `shuffle` | Whether options are shuffled |
| `standings` | Whether the standings are shown, always together with the correct answers |
| `board` | Where they are: at the `side` or over the `full` screen. Only with `reveal` set to `now`, otherwise always over the full screen |
| `lang` | Language of the presentation and the phones: `en`, `cs`, `pl`, or empty for the language of the app |
