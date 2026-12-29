# Using QuizApp

| Joining | Question |
| --- | --- |
| ![Presentation with the QR code](images/lobby.jpg) | ![Question on the presentation](images/question.jpg) |
| **Answer** | **Results** |
| ![Correct answer and standings](images/answer.jpg) | ![Final ranking](images/results.jpg) |

## Pages

| Address | Purpose |
| --- | --- |
| `http://localhost:3000/admin` | Runs the game, has the settings. Only on the laptop |
| `http://localhost:3000/editor` | Edits quizzes. Only on the laptop |
| `http://localhost:3000/results` | Results of all games, exports. Only on the laptop |
| `http://localhost:3000/tv` | Presentation for the audience |
| `http://<laptop address>:3000/` | Game on a phone, the QR code leads here |

The presentation can run on another device, for example a second notebook or a smart TV on the same Wi-Fi. Click **Open presentation** at the top of the game page, choose **On another device** and open the address from there, `http://<laptop address>:3000/tv`. Click into the page once for full screen and sound, and turn off sleep on that device. The game is still controlled only from the laptop running it.

Another port: `npm start -- 8080`. When a port is taken, the game tries the next one.

## Running a game

![Game page](images/control.jpg)

- **Choosing a quiz:** before the game, pick one from the list or click **Load from a file** to add an exported quiz. **Select all** and **Deselect all** switch its rounds at once. The arrow next to a round unfolds its questions with their correct answers.
- **Many players:** when their names no longer fit on the presentation in a readable size, they roll through it. A new name is shown as soon as it joins.
- **Keyboard:** `→`, `Space` or `Page Down` goes on, `←` or `Page Up` goes back. Slide clickers work too, also with the presentation in front.
- **Time:** the countdown can be paused or extended by 10 seconds.
- **QR code:** hidden during the game. **Show QR code** brings it up for 30 seconds so that latecomers can join. **Settings** can make the button a switch, or keep the code on screen all the time.
- **Withdrawing a question:** a mistyped or bad question can be taken out with **Withdraw question** while it is on the screens, even after its answer has been shown. Its answers and points go with it.
- **Waiting for the last ones:** with **Name the last ones who have not answered** ticked in **Settings**, the presentation names those it is waiting for. The names appear once at least half of the players have answered and at most five are left.
- **Standings:** they follow the correct answers. When the answers are shown right after every question, **Settings** let the standings stay at the bottom of the right panel, or come as a table over the whole presentation after each answer, with room for long names. When the answers are shown after every round, the table comes after them. When they are shown at the end, the results follow.
- **Break:** **Show results** at the top of the page puts the results so far on the presentation, and the game waits until you hide them. Only points everybody already knows are counted.
- **Ready check:** **Ready check** at the top of the page asks the players to confirm on their phones that they are ready, for example after a break or in the middle of a question. The game waits meanwhile and goes on by itself once everybody has confirmed. The list of players shows who has, with those who have not at the top. A second tap on the phone takes the confirmation back. **Go on anyway** does not wait for the rest, **End check** returns to where the game was. **Settings** can ask before every round. The button is then on the phones before the game too, and the presentation marks who is ready. You still start the game yourself, and those who are ready do not confirm again for the first round.
- **Extra rounds:** when the main part is over, the game page offers the rounds that have not been played. Extra ones are ticked already. Pick all or only some and go on, the points carry over. The offer comes again every time the added rounds are over.
- **Skipping the answers:** during the walkthrough **Skip answers** leaves the rest of the answers out and goes to the standings after a round, or to the results at the end.
- **Skipping:** a round can be skipped and the game ended early. Unasked questions do not count.
- **Tie at first place:** a tiebreak question decides, the fastest correct answer wins.
- **Sound:** plays from the presentation. The browser allows it after one click into that window.
- **Players:** click a name to change it, `Enter` or a click elsewhere keeps it and `Esc` does not. The bin removes one player, **Remove all** everybody.
- **Waiting for the start:** before the game every phone shows the player's own name, with a pencil to change it. **Cheers!** clinks the glasses, and the player's name jumps on the presentation.
- **Passing the game on:** before the game every phone has the QR code too, under the icon at the top. During the game it is there only when **Settings** keep the code on the presentation all the time. A player shows it to the next ones and they can do the same, so nobody has to queue at the screen. The code closes by itself when the next question comes.
- **Results on the phones:** every phone shows the player's place and points, and five places of the ranking with the player among them.
- **Lost phone:** it comes back by itself after waking up. The same name continues on another phone with all points.
- **Closing the game:** `Ctrl+C` in the terminal. A game in progress is saved and continues after the next start.

## Results

The **Results** page keeps every finished game by itself, also after a new one starts. A running game is there too, with the questions closed so far. A cancelled game is not kept.

![Results page](images/results-page.jpg)

- **Game** and **Round** at the top choose what is counted. With a round chosen, everything on the page, places included, is only about that round.
- **Players:** the ranking with correct and wrong answers, average time and the fastest correct answer. Click a column to sort by it, click a player to see each of their answers, how long it took and what they changed it from. **Place after each round** opens how the player went up and down.
- **Questions:** how many were right and how long it took on average, sorted as played or by difficulty or time. Click a question to see who picked what.
- **Answers:** a table of all players and questions with their answers, times or points.

Time counts from when the options appear. When an answer is changed, it counts to the last change.

**Export** always has the whole game:

| Format | Content |
| --- | --- |
| PDF | Ranking, then every round with its questions and everybody's answers |
| Excel | Sheets **Overall** with the scoring of every round, **Rounds** with what each player answered in every round, **Questions**, and **All answers** ready for filtering |
| CSV | One of three tables: ranking, questions, or all answers |

The bin moves the results to `data/deleted/`.

## Settings

Every quiz has its own defaults, edited in the editor. Changes made in **Settings** apply to the game and leave the quiz alone until you click **Save to quiz**.

**Game settings** belong to the quiz and follow the order of a game:

| Setting | Options |
| --- | --- |
| **Before answering** | |
| Wait until everybody is ready | Off, or every round waits until all players confirm on the phone to be ready |
| Countdown before the question | Off, or 3 to 60 seconds. The question stays hidden until it ends; **Open now** skips the rest |
| Countdown before the answers | Off, or the question shows first with empty boxes and the answers fill in on a click or after 3 to 60 seconds. The time for answering starts with the options |
| **Answering** | |
| Time limit | No limit, or answers lock after a set time |
| Allow changing the answer | While the question is open |
| Answer texts only on the presentation | The phones show just A, B, C |
| Shuffle options | A random order, the same for everyone |
| **When to show correct answers** | At the end, after every round, or right after every question |
| Automatically show answers | Off, or at once or after 2 to 30 seconds |
| **Points and standings** | One point per correct answer, as many as the question has set in the editor, 500 to 1000 by speed, or 100 to 1000 by difficulty: the fewer players are right, the more they get |
| Show the standings | Off, or shown with the correct answers: in the right panel or on full screen. After a round and at the end always on full screen |
| **Language of the quiz** | Language of the presentation and the phones |

**App settings** are the same for all quizzes:

| Setting | Options |
| --- | --- |
| **Joining the game** | The address the QR code leads to, and when the code is on the presentation during the game |
| **Appearance** | Six colour themes, each with its own accent, light or dark separately for the audience (presentation and phones) and for you (game page and editor), and animations |
| **Questions on the presentation** | Whether the last players without an answer are named, and the volume of clips |
| **Language of the app** | Language of the game page and the editor |

![The six colour themes, dark and light](images/themes.jpg)

## Editor

![Quiz editor](images/editor.jpg)

Changes save themselves. Drag rounds and questions to reorder them. Questions are numbered through the whole quiz. Pull the edge of the list to make it wider, a double-click resets it. The menu next to the quiz name copies, exports, imports and deletes. An export is one file including pictures and sounds, and an import never overwrites anything.

## Phones cannot connect

- The laptop and the phones have to be on the same Wi-Fi. Guest networks often keep devices apart.
- When Windows asks about the firewall, allow QuizApp (or Node.js) to use the network.
- If the laptop has more networks, pick the right address in the settings.
- Run the game directly in Windows, not in WSL.
- `node scripts/wifi-test.cjs` tests the connection before the event.
- If nothing helps, use your own router or a hotspot.

## Data

| Path | Content |
| --- | --- |
| `data/quizzes/` | Quizzes, one JSON file each |
| `data/media/` | Pictures and sounds |
| `data/config.json`, `data/game.json` | Settings and the game in progress, not in git |
| `data/results/` | Finished games, not in git |
| `data/backup/`, `data/deleted/` | Backups made at start, deleted quizzes and results, not in git |
