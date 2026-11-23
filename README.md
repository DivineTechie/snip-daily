<p align="center">
  <img src="assets/brand/wordmark-on-board.svg" alt="Snip" width="220">
</p>

<h3 align="center">Fold. Snip. Unfold.</h3>
<p align="center">A daily paper-cutting puzzle that you play right in a Reddit post.</p>

<p align="center">
  <a href="https://www.reddit.com/r/SnipDaily/s/UcUatzCKae"><b>▶ Play the starter</b></a> ·
  <a href="https://www.reddit.com/r/SnipDaily">r/SnipDaily</a> ·
  <a href="https://youtu.be/rCObbpFBbm0">53-second video</a> ·
  <a href="https://developers.reddit.com/apps/snip-daily">App listing</a>
</p>

<p align="center">
  <img src="docs/starter.gif" alt="The starter sheet: two snips on a folded sheet, then it unfolds and the lamps light up" width="260">
  &nbsp;&nbsp;
  <img src="docs/winter-lights.gif" alt="Winter Lights: a sixth-folded sheet takes four snips and opens into a ring of six lit windows" width="260">
</p>

Fold a sheet of paper, cut a notch, open it up: everyone has made a paper snowflake, and everyone remembers the moment it opens. Snip turns that moment into a daily puzzle. Under the paper are **lamps**, and through it go **pins**. Every lamp must shine through a hole, every pin must keep paper under it, and the fewest snips wins, against a **par proven by exhaustive search**. Then your finished flake becomes a puzzle for everyone else, with your name on it.

Built on Reddit's Developer Platform (Devvit Web) for the **Reddit Game of the Day Hackathon 2026**. Snip is a new game, not a port.

---

## Judge it in three minutes

1. **Open the [starter post](https://www.reddit.com/r/SnipDaily/s/UcUatzCKae)** in the Reddit app or on new Reddit. It teaches by doing: the next marks pulse, and two snips later the sheet unfolds and the lamps light. There's no rules screen.
2. **Tap through to today's sheet.** The starter's result card links to it, and the app keeps it in the subreddit's community highlights. Play it in the feed post, or tap the expand button for the full-size game.
3. **Finish, and look at the result card.** It shows your count against par, a replay of a par solution, your streak, and one main next step: *One more*.
4. **Choose *Leave it as a puzzle for others*.** The server proves three puzzle versions of your own flake on the spot, and the one you pick goes out with your name on it.
5. **Open *Board, flakes and the Window*** to see the day's board, other players' flakes, and the Window (one pane a day: the flake that stumped the most people).
6. **Stuck?** Help is on every screen: a step-by-step How to play, a hint that says how few snips it takes, and then one shown cut.

Want to see a festive day before it arrives? Run it locally (below) and open `?date=2026-12-25` for Christmas or `?date=2026-12-09` for Winter Lights.

---

## How Snip answers the judging criteria

| Criterion | What Snip does |
|---|---|
| **Delightful UX** | The whole game fits in the feed post at any width from 288 to 880 px, never scrolls and is tap-only. The unfold is the reveal: one cut lands in two, four, six, eight or twelve places at once. Paper, fold animation, scissors, falling offcuts and confetti are all drawn in code, and the sound is synthesised, with no samples. |
| **Polish** | Launch quality, not a prototype. The app passes 75 app tests, 880 solver tests and 143 geometry self-tests. Lamps and pins differ by shape, never by colour alone. Text meets WCAG AA contrast, tap targets are at least 44 px, reduced-motion swaps animations for cross-fades, and sound starts only after a tap and mutes itself when the post scrolls away. |
| **Reddit-y** | Players make the content: a finished flake becomes the next player's puzzle, credited to its maker, who sees "38 tried · 12 matched your 3 · 2 beat you". **Sunday's Snip** is the week's hardest player flake, with a moderator veto. There's an opt-in score comment under a pinned thread, solver flair (`✂ par ×12`), a subscribe button, and a share postcard that challenges a friend ("You beat u/name: 3 to their 4"). None of it is ever needed to play. |
| **Daily Content** | There's a new daily at midnight UTC, posted and highlighted by the app itself. The week ramps from a gentle Monday to a hard weekend. Every day also has fresh Easy, Medium and Hard practice sheets, a calendar of the week behind and ahead, and the community's flakes. On **19 festive days** the par answer unfolds into the day's shape. They start with Winter Lights (9–16 December, during judging week) and run through Christmas, New Year, Valentine's Day, St. Patrick's Day, Easter, Mother's Day, Father's Day, the Fourth of July and Halloween 2027. The shapes include a ring of lights, a snowflake, a heart, a shamrock, a firework and a jack-o'-lantern face. |

Every number in the game is real: par is proven, the board and crowd counts come from real plays, and empty states say they're empty. Nothing is seeded.

<p align="center">
  <img src="docs/festive-sheets.png" alt="The festive sheets: each day's par answer unfolds into its motif" width="720">
</p>

---

## How to play

1. **Fold.** Some days the sheet arrives folded. On others you pick from two or three folds, and changing your mind is free until the first snip.
2. **Snip.** Tap two marks on the folded sheet. That's one straight cut, through every layer. Two cuts that meet free a piece, and it falls away.
3. **Unfold.** Any time, for free. Lamps that found an enclosed hole light up. Pins that lost their paper fall over.
4. **Score.** The moment every lamp is lit and every pin holds, your snip count locks. You then get five free snips to decorate the flake.

You get three sheets a day, and your best one counts. Streaks forgive one missed day a week.

---

## Architecture

```mermaid
flowchart LR
  subgraph Offline["Offline, before release (solver/)"]
    GEN["generate.mjs<br/>designs cut sets, places lamps,<br/>adds guard pins"] --> PAR["par.mjs<br/>exhaustive search:<br/>par is the true minimum"]
    PAR --> OUT[("solver/out/*.json<br/>42 dailies · 146 practice<br/>19 festive")]
    OUT --> IMP["app/tools/import-queue.mjs"]
  end

  subgraph Reddit["Reddit (Devvit Web)"]
    direction TB
    subgraph Client["Web view: React 19"]
      FEED["Feed post<br/>splash.html"]
      FULL["Full game<br/>game.html"]
      ART["Canvas paper, fold animation,<br/>Web Audio sound (assets/)"]
    end
    subgraph Server["Server: Hono on Devvit Node"]
      API["/api/*<br/>today, result, more, board,<br/>flakes, window"]
      CRON["Scheduler, hourly<br/>/internal/cron/daily-post"]
      DERIVE["derive.mjs<br/>proves a player flake's par<br/>in under 6 s"]
    end
    RULES["shared/game.ts<br/>the rules, as pure functions"]
    REDIS[("Redis<br/>results · streaks · boards<br/>flakes · the Window")]
    RAPI["Reddit API<br/>posts · highlights · comments<br/>flair · subscribe"]
  end

  IMP -->|"queue.ts, festive.ts"| API
  FEED & FULL --> RULES
  FEED & FULL -->|fetch| API
  API --> RULES
  API --> DERIVE
  API --> REDIS
  CRON -->|"post the daily once,<br/>highlight it, drop yesterday's"| RAPI
  API -->|"opt-in comment, flair,<br/>subscribe"| RAPI
```

**One set of rules, run twice.** `app/src/shared/game.ts` holds the rules as pure functions. The client uses them to play; the server replays every handed-in snip through the same functions before it accepts a score, so a score can't be faked.

**Geometry from scratch.** `assets/materials/flake-geometry.js` treats folds as symmetry groups and snips as segments between lattice points. It splits polygons and rebuilds the whole flake on unfold. It has no dependencies and runs in Node and the browser, with 143 self-tests, including 1,500 fuzzed snip sequences.

**Par is proven, not guessed.** `solver/par.mjs` is an exhaustive search over the lattice, with bounds that keep it exact and fast: the worst daily proves in under 8 seconds. The generator designs a cut set, places lamps in its holes, then adds guard pins until the designed count is the proven minimum. Festive sheets also score the unfolded holes against the day's motif (`solver/motif.mjs`).

**Player flakes are proven live.** When a player leaves their flake as a puzzle, `solver/derive.mjs` makes three versions and proves each one's par within a 6-second budget, while the player waits.

**The daily runs itself.** An hourly scheduler job posts the day's sheet exactly once (a Redis guard makes repeat calls do nothing), highlights it as an Event, and takes yesterday's highlight down. Moderators also get menu items to post the daily, the starter or another practice sheet by hand, and to veto Sunday's Snip.

---

## Run it locally

You need **Node 24** and npm. No Reddit account is needed for the local version.

```bash
git clone https://github.com/DivineTechie/snip-daily.git
cd snip-daily/app
npm install
npm run local
```

Then open:

- <http://127.0.0.1:5792/splash.html>: the feed post, as it appears in the Reddit feed (try a narrow window)
- <http://127.0.0.1:5792/game.html>: the full-size game

Add these to either address:

| Query | What it does |
|---|---|
| `?date=2026-12-25` | Plays any day's sheet (try `2026-12-09` for Winter Lights or `2027-02-14` for Valentine's Day) |
| `?starter` | Plays the starter post's guided sheet |
| `?practice=5` | Plays practice sheet 5 |
| `?fresh` | Forgets the game in progress |
| `?as=mira` | Plays as another made-up player (`?as=` plays signed out) |

The local server answers `/api/*` from the same shared rules and sheets as the real one, and keeps records in memory until it restarts.

### Tests

```bash
cd app && npm run check                          # type-check and 75 app tests
cd solver && node test.mjs --quick               # solver tests (drop --quick to re-prove every daily, a few minutes)
cd assets/materials && node flake-geometry.js --test   # 143 geometry self-tests
```

`app/tools/drive.mjs` plays the game in headless Chrome at phone size and takes screenshots. The video above was filmed by its `showcase` scenario.

### On Reddit

```bash
cd app
npm run login        # once
npm run dev          # devvit playtest in your own test subreddit
```

Set your test subreddit in `app/devvit.json` under `dev.subreddit` first. `npm run upload` type-checks, tests and uploads a private version.

---

## What's in the repo

| Path | What it is |
|---|---|
| `app/` | The Devvit Web app: `src/client` (React web view), `src/server` (Hono server, Redis, scheduler), `src/shared` (rules, days, themes). See [app/README.md](app/README.md). |
| `solver/` | The offline par solver, daily generator, festive motif scorer and player-flake deriver. No dependencies. See [solver/README.md](solver/README.md). |
| `assets/` | The design kit: paper geometry and renderer (`materials/`), fold animation (`motion/`), synthesised sound (`sound/`), cut-paper icons, brand and colour tokens. |
| `SNIP-design-spec.md` | The full game design: rules, daily ramp, result card, festive days, accessibility. |
| `docs/` | The images in this README. |

## Built with

Devvit Web 0.15.3 · TypeScript · React 19 · Hono · Redis · Node 24 · Vite · Canvas 2D · Web Audio API · SVG

## License

[MIT](LICENSE) © 2026 Tushar Agarwal
