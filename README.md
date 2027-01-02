# Postgame

Get a review card after each rapid or blitz game you play on chess.com. The app notices when you leave
the chess.com app, and your own small bot reviews the game with Stockfish.

<img src="docs/card.png" width="280" alt="Example card: won by resignation, 84% accuracy against 61%, with counts of each kind of move and an estimated game rating">

**[Download Postgame.apk](https://github.com/MohitBareja16/postgame/releases/latest/download/Postgame.apk)** (Android 8 or later)

In the app:

- **Puzzles** from your own mistakes, on a Lichess-style board: find the move you missed.
- **Brilliant moves**, each with its position, collected from all your games.
- **Games** you can filter (blitz, rapid), sort, pin and delete. Any past game can be reviewed too.

## Set up
Open the app and follow its four steps:

1. Enter your chess.com username.
2. Create a free Cloudflare account and paste one key. Your bot runs there, so nobody else sees your games or keys.
3. Choose where cards go: your phone, Telegram, Discord, or several of them.
4. Allow usage access, so the app can tell when chess.com closes.

### If Android says "App was denied access"
Android does this for every app installed from a file. Allow it once:

1. Tap **Close**.
2. Open Settings, Apps, Postgame, tap **⋮** at the top right, then **Allow restricted settings**.
   The choice only appears after Android has blocked the switch once.
3. Turn on usage access again.

## Power use
The app checks which app is open every 15 seconds while the screen is on (every 3 seconds while chess.com is open),
and does nothing while it is off.
Once an hour Android checks that the app is still running.
The switch on the home screen stops it completely.

## Making a new version
1. Change the bot in `assets/bot/worker.js` and raise `VERSION` at the top, or change the app.
2. In `AndroidManifest.xml`, raise `versionCode` by one and set `versionName`, for example `1.2`.
3. Describe the changes in `CHANGELOG.md` under `## 1.2`. People see this text before they update.
4. Commit to `main`, and check that the tests pass under Actions.
5. Open [Actions, Release](https://github.com/MohitBareja16/postgame/actions/workflows/release.yml) and tap **Run workflow**.

GitHub builds, signs and publishes the release. Everyone's app then offers the update, and after that the new bot.

This needs two secrets once, under Settings, Secrets and variables, Actions:

- `KEYSTORE_BASE64`: the output of `base64 -w0 postgame.keystore`
- `KEYPASS`: the key's password

Keep that key safe and private. Android refuses updates signed with any other.

## What is where
- `src/`: the Android app, in Java without libraries
- `assets/ui/`: the app's screens
- `assets/bot/`: the bot, as it is uploaded to Cloudflare
- `test/`: tests, including one that uses the app on Android emulators
- `tools/make-engine.py`: how `engine.js` is made from Stockfish.js

## Licence
GNU General Public License, version 3 (see `LICENSE`), because the app contains Stockfish. If you pass the app on,
link to its source too. Parts from others are listed here, with their licences in `licenses/`:

- [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2, the lite single-threaded build: GPL 3
- [resvg-wasm](https://github.com/thx/resvg-js) 2.6.2: MPL 2.0
- [chess.js](https://github.com/jhlywa/chess.js) 1.4.0: BSD 2-Clause
- [Opening names](https://github.com/lichess-org/chess-openings) from Lichess: CC0
- [Barlow](https://github.com/jpt/barlow) and [Onest](https://github.com/googlefonts/onest): SIL Open Font License 1.1

Not made by or connected with chess.com, Lichess, Telegram, Discord or Cloudflare.
