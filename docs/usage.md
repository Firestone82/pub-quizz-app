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
| `http://localhost:3000/tv` | Presentation for the audience |
| `http://<laptop address>:3000/` | Game on a phone, the QR code leads here |

The presentation can run on another device, for example a second notebook or a smart TV on the same Wi-Fi. Click **Open presentation** at the top of the game page, choose **On another device** and open the address from there, `http://<laptop address>:3000/tv`. Click into the page once for full screen and sound, and turn off sleep on that device. The game is still controlled only from the laptop running it.

Another port: `npm start -- 8080`. When a port is taken, the game tries the next one.

## Running a game

![Game page](images/control.jpg)

- **Choosing a quiz:** before the game, pick one from the list or click **Load from a file** to add an exported quiz. **Select all** and **Deselect all** switch its rounds at once.
- **Keyboard:** `→`, `Space` or `Page Down` goes on, `←` or `Page Up` goes back. Slide clickers work too, also with the presentation in front.
- **Time:** the countdown can be paused or extended by 10 seconds.
- **QR code:** hidden during the game. **Show QR code** brings it up for 30 seconds so that latecomers can join. **Settings** can make the button a switch, or keep the code on screen all the time.
- **Playing quizmaster:** tick **Hide solutions and points here**.
- **Skipping:** a round can be skipped and the game ended early. Unasked questions do not count.
- **Tie at first place:** a tiebreak question decides, the fastest correct answer wins.
- **Sound:** plays from the presentation. The browser allows it after one click into that window.
- **Players:** click a name to change it, `Enter` or a click elsewhere keeps it and `Esc` does not. The bin removes one player, **Remove all** everybody.
- **Export:** after the game, **Export the results** on the game page saves a table for Excel with the ranking and everybody's answers.
- **Passing the game on:** every phone in the game has the QR code too, under the icon at the top. A player shows it to the next ones and they can do the same, so nobody has to queue at the screen. The code closes by itself when the next question comes.
- **Results:** every phone shows the player's place and points, and who is just ahead and just behind.
- **Lost phone:** it comes back by itself after waking up. The same name continues on another phone with all points.
- **Closing the game:** `Ctrl+C` in the terminal. A game in progress is saved and continues after the next start.

## Settings

Every quiz has its own defaults, edited in the editor. Changes made in **Settings** apply to the game and leave the quiz alone until you click **Save to quiz**.

| Setting | Options |
| --- | --- |
| Points | One per correct answer, as many as the question has set in the editor, 500 to 1000 by speed, or 100 to 1000 by difficulty: the fewer players are right, the more they get |
| Time per question | No limit, or answers lock after a set time |
| Countdown before the question | Off, or 3 to 60 seconds. The question stays hidden until it ends; **Open now** skips the rest |
| Show the question first | Off, or the options follow on a click or after 3 to 60 seconds. The time for answering starts with the options |
| Answers | Allow changing the answer, shuffle options, show answers automatically at once or after 2 to 30 seconds |
| Correct answers | At the end, after every round, or right after every question |
| Standings on the presentation | After every answer, after every round, or never |
| Language of the quiz | Language of the presentation and the phones |

The **App** section has the language of the game page and the editor, the address the QR code leads to, six colour themes, each with its own accent, light or dark separately for the audience (presentation and phones) and for you (game page and editor), when the QR code is shown, animations and volume.

![The six colour themes, dark and light](images/themes.jpg)

## Editor

![Quiz editor](images/editor.jpg)

Changes save themselves. Drag rounds and questions to reorder them. Questions are numbered through the whole quiz. Pull the edge of the list to make it wider, a double-click resets it. The menu next to the quiz name copies, exports, imports and deletes. An export is one file including pictures and sounds, and an import never overwrites anything.

## Phones cannot connect

- The laptop and the phones have to be on the same Wi-Fi. Guest networks often keep devices apart.
- When Windows asks about the firewall, allow Node.js to use the network.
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
| `data/backup/`, `data/deleted/` | Backups made at start and deleted quizzes, not in git |
