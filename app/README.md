# Snip

**Fold. Snip. Unfold.** A daily paper-cutting puzzle that you play right in a Reddit post.

**▶ Play it in [r/SnipDaily](https://www.reddit.com/r/SnipDaily).** New here? Start with the pinned starter post: it teaches the game in about a minute. · [Watch the demo](https://youtu.be/rCObbpFBbm0)

Fold a sheet, snip it, unfold it. Under the paper are **lamps**, and through it go **pins**. Every lamp must end up shining through a hole, every pin must keep paper under it, and the flake has to stay in one piece. Fewest snips wins, against a par that has been **proven by exhaustive search**.

## How to play

1. **Fold.** Some days the sheet arrives folded. On others you pick from two or three folds. A snip goes through every layer, so one cut becomes two, four, six, eight or twelve.
2. **Snip.** Tap two marks on the folded sheet. That's one straight cut. Two cuts that meet free a piece of paper, and it falls away.
3. **Unfold.** Any time, for free. Lamps that found a hole light up. Pins that lost their paper fall over.
4. **Score.** The moment every lamp is lit and every pin holds, your snip count locks. You then get five free snips to decorate the flake.

You have three sheets a day, and your best one counts. Changing the fold is free until your first snip. A lamp is a hollow glowing ring and a pin is a solid round head: they're told apart by shape, never by colour alone.

**Stuck?** Help is on every screen: a step-by-step How to play, a hint that says how few snips it takes, and then one shown cut. Your result says if you used either.

## A day of Snip

- **A new sheet every day**, posted by the app just after midnight UTC and kept at the top of the subreddit in its community highlights. The week ramps from a gentle Monday to a harder weekend.
- **One result card, one next step.** Your count against par, a replay of a par solution, your streak (one missed day a week is forgiven), and *One more*. The day's board, today's flakes and the Window are one tap away.
- **Your flake becomes a puzzle.** Finish the day and the game proves three puzzle versions of your own flake on the spot. Pick one and it goes out with your name on it. Makers see how theirs is doing: "38 tried · 12 matched your 3 · 2 beat you".
- **The Window** keeps one pane per day: the flake that stumped the most players. **Sunday's Snip** is the week's hardest player flake.
- **Festive days are cut for the day.** On the year's US holidays, and through Winter Lights (9 to 16 December), the par answer unfolds into the day's shape: a ring of lights, a snowflake, a heart, a shamrock, a firework, a jack-o'-lantern face. The paper and a cut-paper garland change with it, and the result names what you cut.
- **More to play:** Easy, Medium and Hard practice sheets every day, a guided starter post, and a calendar of the week behind and ahead.
- **Reddit, on your terms:** an opt-in score comment under a pinned thread, a subscribe button, solver flair (`✂ par ×12`), and a share link that challenges a friend to beat your count. None of it is ever needed to play.

## For moderators

Install Snip and it runs itself: each day's sheet is posted once, highlighted as an Event, and yesterday's highlight comes down. The subreddit menu also has:

- **Snip: post today's sheet**, in case you want it up by hand
- **Snip: post the starter sheet**, a standing post that teaches newcomers
- **Snip: post one more practice sheet**
- **Snip: veto this week's Sunday's Snip**, which turns Sunday back into a house sheet

Any player flake can be reported, and a reported flake is hidden at once.

## Fair play and your data

- **Every number is real.** Par is proven, and the board and crowd counts come from real plays. Nothing is seeded, and empty states say they're empty.
- **Scores can't be faked.** The server replays every snip through the same rules as the game before it accepts a result.
- **What's stored:** your Reddit username, your results and streak, and any flakes you choose to leave, all in this app's storage on Reddit. Nothing is sent outside Reddit.
- **Nothing happens without a tap.** Comments, flair, subscribing and sharing each happen only when you choose them.

## Accessibility

Lamps and pins differ by shape, not colour. Text meets WCAG AA contrast, tap targets are at least 44 px, and reduced-motion settings swap animations for cross-fades. Sound starts only after a tap and mutes itself when the post scrolls out of view. The feed post fits every width from 288 to 880 px and never scrolls.

## Under the hood

Built on Devvit Web: a React client in the post, a Hono server and Redis. The paper geometry, fold animation and sound are all made in code, with no images or samples. Every daily sheet's par was proven offline by an exhaustive search, and player flakes are proven live in under six seconds.

| Path | What it is |
|---|---|
| `src/client/` | The web view: one React game shown two ways, in the feed (`inline.tsx`) and full size (`game.tsx`). |
| `src/server/` | `/api/*` for the web view, `/internal/*` for Reddit: the scheduler, menu items and triggers. |
| `src/shared/` | The rules of a day as pure functions (`game.ts`), used by the client to play and by the server to check results. |
| `tools/drive.mjs` | Plays the game in headless Chrome at phone size and takes screenshots. |

```bash
npm install
npm test            # app tests
npm run local       # play in a plain browser at http://127.0.0.1:5792/splash.html
npm run dev         # devvit playtest in your own test subreddit
```

Needs Node 24. MIT licensed.
