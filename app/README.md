# Snip

A daily paper-cutting puzzle that runs inside a Reddit post.

Fold a sheet, snip it, unfold it. Under the paper are **lamps**; through the paper go **pins**. Every lamp must end up shining through a hole, every pin must keep paper under it, and the flake has to stay in one piece. Fewest snips wins, against a par that has been proven by exhaustive search.

## How to play

1. **Fold.** Some days the sheet arrives folded; on others you pick the fold from two or three. A snip goes through every layer, so one cut becomes two, four, six, eight or twelve. Monday's sheet walks you through your first cuts on the paper itself.
2. **Snip.** Tap two marks on the folded sheet. That is one straight cut. Two cuts that meet free a piece of paper, and it falls away.
3. **Unfold.** Any time, for free. Lamps that found a hole light up; pins that lost their paper fall over.
4. **Score.** The moment every lamp is lit and every pin is holding, your snip count locks. You then get up to five free snips to decorate the flake.
5. **Sheets.** You have three sheets a day and your best one counts. Changing the fold is free until the first snip.

A lamp is a hollow glowing ring. A pin is a solid round head. They are told apart by shape, never by colour alone.

Stuck? **Help** has a step-by-step how to play, a hint that says how few snips it takes, and after that one shown cut. Your result says if you took either.

## A day of Snip

- **One new sheet a day**, posted to the subreddit each day and played right in the feed. Par is proven for every sheet, and the week ramps from a gentle Monday to a harder weekend.
- **One result card** with one main action, One more: your count against par, a replay of a par solution, your streak (one missed day a week is forgiven), and one door to the day's board, today's flakes and the Window.
- **Your flake becomes a puzzle.** Finish the day and you can leave your flake for others, with your name on it. "One more" serves flakes other players cut; each one shows how it has done, and any of them can be reported.
- **The Window** keeps one pane per day: the flake that stumped the most players. **Sunday's Snip** is the week's hardest player flake, and moderators can veto it.
- **Reddit, on your terms**: an opt-in score comment under a pinned thread, a subscribe button, solver flair, and a share link that challenges a friend to beat your count. None of them is ever needed to play.
- **Festive days are cut for the day.** On the year's US celebrations, and through Winter Lights (9 to 16 December), the sheet is built so its par answer unfolds into the day's shape: a snowflake on Christmas, a heart on Valentine's Day, a shamrock, a blossom, a firework, a jack-o'-lantern face. The paper and a cut-paper garland change with it, and the result names what you cut.
- **More to play**: Easy, Medium and Hard practice sheets each day, a guided starter post for newcomers, and a calendar of the week behind and ahead.

## What is in this folder

| Path | What it is |
|---|---|
| `devvit.json` | App configuration: the feed post (`splash.html`), the full game (`game.html`), the server, menu items and triggers. |
| `src/client/` | The web view. One React game (`game/`) shown two ways: `inline.tsx` is the post in the feed (compact, taps only, never scrolls) and `game.tsx` is the full-size view. `stage.ts` drives the paper canvas. |
| `src/server/` | The Node server: `/api/*` for the web view, `/internal/*` for Reddit. |
| `src/shared/` | The rules of a day as pure functions (`game.ts`), used by the client to play and by the server to check a result by replaying its snips. |
| `tools/drive.mjs` | Plays the game in headless Chrome at phone size and takes screenshots. |

Paper, motion and sound are not in this folder. They come from the design kit in `../assets` (geometry, renderer, fold animation, synthesised sound) and are imported unchanged.

## Development

Needs Node 24.

```bash
npm install
npm test            # the rules: sheets, score lock, flourish, replay
npm run local       # the client in a plain browser, no Reddit needed
npm run dev         # devvit playtest in the test subreddit (needs `npm run login` once)
npm run upload      # type-check, test, then upload a private version
```

The app is uploaded and playtested only. It is not submitted for publishing.

## Status

Playable on Reddit in r/SnipDaily: the daily post (highlighted in the community highlights as an Event, taking over from yesterday’s, by the app itself), the full game, results checked on the server by replaying every snip, streaks, the day's board, player flakes, the Window, Sunday's Snip, score comments, flair and practice sheets. Daily sheets are made by the game's own generator and say so ("today's puzzle", "practice"); only player flakes carry a player's name. No number shown anywhere is invented, and empty states say they are empty.
