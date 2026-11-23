# SNIP — design spec

Daily paper-cutting puzzle for Reddit (Devvit Web interactive post). Entry for Reddit's Game of the Day Hackathon, deadline Dec 8 2026, 6pm PT.

> **Fold it. Snip it. Unfold it.** Let every lamp shine through a hole while every pin still holds paper. Fewest snips wins — and the flake you made becomes a puzzle that tries to stump the rest of the subreddit overnight.

---

## 1. Why this concept (panel result)

- Round 1, six independent judges, 14 concepts: Snip had the best average total (30.5/40), the best average win estimate and was the only concept in every judge's top four.
- Round 2, head-to-head of the three revised finalists, judged by the three judges who had NOT ranked it first: unanimous pick.
- It matches what demonstrably wins on Reddit: a tactile toy, many valid solutions, an output worth looking at, the game doubling as the level editor (BridgeDit's engine), and a daily with a proven, calibrated difficulty curve. After revision it also has what Reddit staff said the August judges rewarded: contributions over time and a reason to come back tomorrow.
- It suits the production reality: paper, polygons and glow are what code-native art does best.

## 2. Rules

**Objects.** A sheet of paper lies on a dark board. Under the paper are **lamps**; through the paper go **pins**.
- A lamp must end up inside a hole (lit).
- A pin must keep paper under it (holding).
- The flake must stay in one piece.
- Lamps are hollow glowing rings with rays; pins are solid round heads with a shadow. Shape-coded; never distinguished by hue.

**Fold.** Choose a fold; the sheet folds into a wedge and one snip then cuts every layer.

| Fold | Sheet | Symmetry | Layers | Glyph |
|---|---|---|---|---|
| Half | square | 1 mirror | 2 | ◐ |
| Quarter | square | 2 mirrors | 4 | ◔ |
| Eighth | square | 4 mirrors | 8 | ✳ (4-arm) |
| Sixth | round | 3 mirrors | 6 | ✻ (3-arm) |
| Twelfth | round | 6 mirrors | 12 | ❋ (6-arm) |

**Snip.** Two taps on snapped points: a straight cut between two marked points (edge ticks, or a small interior lattice). When cuts close off a region, the smaller piece falls away. A V-notch is two snips. No freehand drag. A snip that cuts nothing (along a folded edge, or over a cut already made) is refused and does not count.

**Unfold.** Free, any time. It is the hero moment: reverse fold-by-fold, ~1.2 s. The sheet also opens by itself at the two moments it is finished: the snip that first meets the goals, and a snip that leaves the flake in pieces. *(Decided 14 Nov: the score locks at that snip, so the player has to be told at that snip.)*

**Sheets.** Three per day; best counts: fewest snips to the lock, then the earlier sheet. A fold is not committed until the first snip: before that, changing it is free. After a snip, changing fold or starting over costs a sheet. A player who has already solved may still take a fresh sheet to try for fewer. A flake that falls apart is confetti — funny, not punishing — and ends its sheet.

**Lit and holding.** A lamp is lit when it shines through a hole: no paper within 0.05 sheet units of its centre, and paper all the way round it. A lamp left in the open (a notch in the outline, or outside the outline altogether) is uncovered but not lit; trimming the sheet's edge is not a hole. A pin holds when it has paper under it at least 0.035 units from any edge. Pieces touching at a single point count as apart. *(Decided 14 Nov, after trying the loose reading: when an open notch counted, most par solutions just cut the sheet's edges away and left lamps outside the paper, and puzzles needed up to eight guard pins. Client, server and solver all call the geometry module's one test.)*

**Score.** Snips, then the sheet it was done on, then time. Time is the server's own clock, from the player first opening the day to handing it in. One result per player per day: the first finished game handed in is the one that stands (three sheets inside it, best counts); a later hand-in changes nothing. *(Decided 16 Nov: par is revealed with the result, so a second try would be a different game.)*

**Streak.** Days solved on the day itself. One missed day a week is forgiven: it neither adds to the streak nor breaks it. An old post can still be played and counts for that day's totals, but not for a streak. Signed-out players can play and are checked the same way; nothing is kept for them. **Par is proven** by exhaustive search over the snapped lattice across every legal fold. Player-made puzzles whose proof would exceed the server time limit show "par ≤ N (maker's)".

**Help, and going back.** *(Decided 18 Nov, after a Discord tester could not find the rules again mid-game.)* The (i) button is on every playing screen, in the feed and full size. It opens **How to play**, the guided sheet and, while a sheet is being cut, the hint. How to play solves No. 1 in front of the player in six steps on the real paper: the sheet, the fold, two snips (the player taps the glowing marks, or the arrow does it), the unfold, the score. Back and next arrows move between steps; back jumps straight to the earlier picture. How to play never touches the sheet underneath: *Skip* closes it on any step, and the last step's main button is *Back to No. N*, which lands on the sheet exactly as it was left; playing the guided sheet is a small extra link beside it, never the way out. *(Changed 18 Nov at the owner's request: it first ended on "Try it yourself".)* *Play the guided sheet* plays No. 1 in place from any post, and a *Back to No. N* button returns to the post's own sheet as it was left. The guided sheet always has a *Skip*: from another post it goes straight back to that post's sheet, on the standing starter post it goes on to today's sheet, and with neither it simply stops guiding. Every step back that costs nothing has a back arrow: a folded, uncut sheet back to the folds, and the check back to the folded sheet. A first mark can be let go (a *Let go* button, the same mark again, or Escape). **No undo; Start over instead.** *(Decided 22 Nov by the owner, after a day with a counted undo: it was taken out again.)* While cutting, a **Start over** button ("Restart" in the feed) puts the same puzzle on a fresh, uncut sheet. It is the existing fresh sheet, so it spends one of the day's three sheets, and the best sheet still counts, so starting over never makes a score worse. Because it costs a sheet it asks first: the first tap turns it to paper and says "Tap again to start over", a second tap within three seconds does it, and left alone it goes quiet again. A free, unlimited restart was not chosen: unfolding is free, so restarts without cost would make par a matter of patience. Once the sheet is cut, Start over is always in sight: with the three sheets spent it stays, greyed, and reads "No sheets left today", and every screen has a way on. A lost last sheet (a dropped pin, a flake in pieces) leads with *See how today went*, and an unfinished last sheet offers it quietly beside *Keep cutting*. The check screen's "Fresh sheet" is called *Start over* too ("Restart" in the feed). *(22 Nov, after the owner found no reset on a spent last sheet.)* Start over is on screen whenever a sheet is being cut, greyed until there is a cut to start over from. *(22 Nov.)*

**Finding help.** *(Decided 22 Nov.)* Help is a paper label reading "Help", not a bare icon (the word drops below 340px). Once per device, a moment after the first sheet is up, a callout points at it: "New to Snip?" with How to play and a ×; in the feed it is a one-line bubble beside Help so the sheet and the fold buttons stay uncovered. When a sheet sits untouched for 40 seconds, or comes up short twice, a "Stuck?" callout points at Help again, once per sheet, offering the hint (or, after a check, a reminder that a fresh sheet is there, and How to play). Any move closes a callout. None of this shows on the guided sheet, which is already pointing.

**Flourish.** When the goals are first met the score locks; the player gets up to five free decorative snips. A flourish snip that would undo a goal is refused, so the goals stay satisfied. Every finished flake is different.

**Why it is a puzzle.** A lamp at P needs a hole at every mirror copy of P. A fold is illegal if a copy of a lamp lands on a pin, and cheap if several lamps stack onto one spot of the wedge. Skilled play is reading the symmetry of the lamp pattern before touching the scissors.

## 3. The week

| Day | Fold | Ghost markers on wedge | Target par rate |
|---|---|---|---|
| Mon | fixed | on | ~90% |
| Tue | choose 1 of 3 | on | ~75% |
| Wed | choose 1 of 3 | on | ~65% |
| Thu | choose 1 of 3 | on, tighter clearances | ~55% |
| Fri | choose 1 of 3 | off | ~45% |
| Sat | choose 1 of 3 | off, tight | ~35% |
| Sun | community flake | maker's choice | varies |

No. 1, the starter sheet, is walked through whole: only the two pulsing marks take a tap until its two snips are made. Later Mondays hint the opening and leave at least the last snip to find. A standing, pinned **starter post** in the subreddit always serves that guided sheet, labelled "Starter", so someone arriving on a harder day has somewhere to learn. The starter is a demo: it is checked like any sheet but kept and counted nowhere, and its result card leads on to today's sheet.

**A fold that can never work is said at once.** *(22 Nov, after the owner hit one on Extra 10 and could not solve it: on the Eighth and Quarter folds a lamp's mirror copy lands on a pin, so no hole can light the lamp and keep the pin. 17 of the first 42 choose-a-fold dailies and 5 of the 10 choose-a-fold extras have such a fold.)* The moment such a fold is chosen, the clash is ringed in red on the folded sheet and a line says "this fold puts a lamp on a pin. change the fold." (or "start over on another fold." once cut), in both layouts. Changing the fold is still free at that point. The puzzle stays in reading the lamps: the good fold, and the cuts, are still the player's to find.

**Seeing the pins while cutting.** *(22 Nov, after the owner lost two pins without seeing them go.)* Under the folded sheet a legend says what its marks are ("lamp: cut a hole here", "pin: keep paper here"). The moment a snip takes the paper under a pin, that pin's mark on the folded sheet gets the same red broken ring the unfolded sheet uses for a dropped pin, and a note says so for six seconds; the ring stays for the rest of the sheet. No sheet puts a pin where a lamp's hole must go: every par is proven by a solver that keeps every pin.

**Hint, then one cut.** *(22 Nov: the shown cut is drawn as a dashed brass line between its two glowing marks. When it is on another fold, an uncut sheet moves to that fold by itself; a cut sheet gets "Start over on the Quarter fold", or is told plainly that no sheet is left to try it on.)* Every sheet has a hint button. The hint says how few snips it takes and, on a choose-a-fold day, names a fold that cannot get there; on Friday and Saturday it also puts the pencil marks back. It never says where to cut. After the hint, the player may ask once to be shown one cut of a par solution; its two marks pulse on the sheet. On a day's own sheet the server records both before giving them. A hint shows on the result, the score comment and the board, and ranks below an unhinted score with the same snips. A shown cut still counts as solved and for a streak, but not as reaching par, and it keeps the result off the board and earns no flair. On the starter and the extras, help costs nothing. *(Decided 16 Nov.)*

"Choose 1 of 3": one fold reaches par, one is a decoy (+1–2 snips), one is a trap. On round-sheet days there are two tiles, not three, because only two round folds exist (Sixth, Twelfth): par and a decoy, or par and a trap. A trap is a fold proven to cost more than par + 2, to have no solution, or to land a lamp on a pin; with ghost markers on, that last kind shows on the wedge rather than on unfold. Monday's fixed fold with ghosts is the tutorial; there is no instruction screen. *(Changed 22 Nov at the owner's request: no fold that cannot be solved is ever offered. A trap fold only felt broken in play, even with a warning. The server offers only folds the solver solved: the par fold and, where there is one, a dearer decoy. A sheet left with one fold starts on it, like a Monday, without Monday's walked-through first cut. Of the 52 choose-a-fold sheets made so far, 30 keep a choice and 22 now start folded. The lamp-on-pin warning stays as a safety net for player flakes and any future sheet.)*

## 4. Community loop

**Today's flakes, the Window, Sunday's Snip, the postcard, badges.** *(Built 23 Nov, at the owner's request.)*
- *Today's flakes:* every flake left today, with its real numbers ("stumped 40% of 12", or "nobody has tried it yet"). All of them stay folded until the player has cut today's sheet (each one answers it); after that each stays folded until the player has tried it (its cuts answer its own puzzle), and a folded one is tapped to try it. Reportable, attributed. The first flake tried by at least three is shown large, as "Stumping the most", or "Tried the most" while it has stumped nobody.
- *The Window:* one pane a day, kept for good: the flake that stumped the most people, with at least three tries. A pane is provisional for two days so late tries count, then frozen (a copy kept, the flake retired from One more so it can't be spoiled). A day with none says "no pane".
- *Sunday's Snip:* picked on Saturday from 12:00 UTC by the hourly job, from the week's flakes with at least five tries; it becomes Sunday's daily, credited, a player-made sheet with its own par. A moderator can veto it (a menu item) until Sunday begins. With no candidate, Sunday stays a house sheet, and the Window says so. Its maker plays it off the board. A maker who takes their flake back takes it out of the Window, and out of any Sunday not yet begun.
- *The postcard and the challenge:* Share opens a postcard of the player's flake (drawn on a canvas in the game's own type), to save as a picture, and a "send it as a challenge" link: Reddit carries a little data with a shared link, so whoever opens it is told "u/name cut it in 3 snips. Can you do it in fewer?", and their result card says who won and hands them the sender's flake if one was left.
- *Badges:* cut-paper rosettes for things actually done: First flake, On par, Par ×10, three, seven and thirty days running, Trapsetter (a flake that stumped someone), Stumped ten, In the Window, Sunday's Snip. ("Under par" is not one: a daily's par is proven.) New ones show on the result card in words; the best goes into flair beside the days at par.

**Festive days.** *(Decided 23 Nov, at the owner's request.)* US Thanksgiving (the fourth Thursday of November), Christmas Eve, Christmas Day, New Year's Eve and New Year's Day are dressed, never changed in their rules: the day's paper takes a festive colour, a cut-paper garland (maple leaves, stars, or six-armed snowflakes, drawn in code in the sheet colours) hangs over the day's card in the feed and under the bar full size, and the post's title, the card and the tag carry the day's name. Christmas Day's sheet is folded in twelfths, so it unfolds into a real paper snowflake; it is kept back from the practice pool for that day. Calendar: `app/src/shared/themes.ts`.

**One result card, one main action.** *(Decided 23 Nov, from the hackathon's "don't overwhelm players" line.)* Under the score: **One more** (a player's flake, with Easy, Medium and Hard practice beside it), then **Leave it as a puzzle for others**, then **Comment my score** and **Share** side by side, then one door to the community: **Board, flakes and the Window** opens the day's board, and the board leads on to today's flakes and the Window. Then tomorrow's line. The post is the ✕ in the bar. Help, during play, is only help: how to play, the hint, the guided sheet; the calendar is in the full-size bar. Dailies are labelled "today's puzzle" and practice sheets "practice" (they were "house"; judges read that as filler).

**Festive sheets: the answer is the motif.** *(Decided 23 Nov, at the owner's request: festive days must feel special, not just dressed.)* From Winter Lights on, a festive day's sheet is built around its motif: `solver/festive.mjs` searches cut sets on the day's fold whose unfolded holes read as the motif (scored in `solver/motif.mjs`), then places lamps in those holes and guard pins exactly as the daily generator does, so par is still proven and the par answer unfolds into the shape. Of the candidates it keeps the one with the fewest snip sets at par. Festive sheets are a fixed fold with ghost markers and more lamps than their weekday, and par stays inside the weekday's range. The result says "Par unfolds into …" (only on a sheet built this way) and the par replay shows it. Served from `app/src/server/festive.ts` by date; a festival on a Sunday keeps its sheet and that week has no Sunday's Snip.

| Day | Motif | Fold |
|---|---|---|
| Winter Lights, 9–16 Dec (new: lands in the judging week) | a ring of windows, a light in each | sixth / eighth (playable in the feed) |
| Christmas Eve, New Year's Eve, New Year's Day, Father's Day | a star | twelfth |
| Christmas Day | a snowflake | twelfth |
| Fourth of July | a firework: star and ring of sparks | twelfth |
| Valentine's Day | a heart | half |
| St. Patrick's Day | a shamrock (three lobes) | sixth |
| Easter, Mother's Day | a blossom | eighth |
| Halloween | a jack-o'-lantern face | half |

Days of remembrance (Martin Luther King Jr. Day, Memorial Day, Juneteenth, Veterans Day) are left plain on purpose. Thanksgiving keeps its dressing on an ordinary sheet: no leaf the solver could prove read as a leaf. Days already played keep the sheet they were played on (results are checked by replay), so Thanksgiving 2026 stays dressed only. Sheets exist up to Halloween 2027; `node solver/festive.mjs` adds the next year's dates once they are in `FESTIVE_PLAN`.

**The calendar.** *(Decided 23 Nov.)* A calendar (an icon in the full-size bar and "Tomorrow: …" on the result card) shows the week behind and the week ahead. Days gone by show how the player did and lead to that day's own post, where the sheet still counts for its day (not a streak). Days to come show a sheet still folded in half, in its paper colour and shape, with its level, any festive day and when it opens in the player's own time; never its lamps or pins, so nobody can solve tomorrow's sheet today. The server's reply for a day to come carries no layout at all, and a test checks it.

**A fresh practice set every day.** *(Decided 23 Nov.)* From 23 November, One more opens three new house sheets each day, one Easy, one Medium and one Hard, from a pool the solver made and proved; a level's button says "new today" until its sheet is solved. Today's sheet is served first, then the days before it, then the first twelve. A day's practice sheets cannot be fetched before that day. No new posts are made for them: the subreddit still gets one post a day.

1. **Your flake is tomorrow's puzzle.** After finishing, the server derives three puzzle versions of your flake (different lamp/pin samplings, each with proven par). You pick one with a single tap — the trap you leave is yours. *(Decided 16 Nov: the button is on a solved day's result card, signed-in players only, one flake a day. Lamps and pins are placed by the server from a seed of the date and the player, so two people with the same cuts still leave different puzzles. A version whose par could not be proven inside six seconds is labelled "your count, or fewer", never "proven". A flake with no hole a lamp fits in cannot go out, and the screen says why. The maker can take it back at any time and then leave another version, unless it had been reported.)*
2. **One more.** After the daily, every player is offered "one more — cut by u/…" from yesterday's flakes, so every flake gets real attempts even in a small subreddit. *(Decided 16 Nov: a flake is served from the moment it is left, not from the next day. One more is only offered after the day is finished, so nothing is spoiled, and in a small subreddit a night's wait starves flakes of tries. The least-tried flake goes first; a player is never handed their own or one they have tried. A player's flake is played on its maker's fold, is checked by replay, and counts for nothing but the flake's own numbers: tried, solved, matched, beat. Only a signed-in player's first try counts.)* Until there are player flakes, and whenever they run out, One more serves extra house sheets with proven par. The player picks **Easy, Medium or Hard**; there is one shared daily, and the choice of difficulty lives here, so the day's board and comments stay about one sheet. *(Decided 16 Nov, instead of three dailies a day.)* Extras are checked by replay like any sheet but never count for the day's totals, the board or a streak. *(Decided 16 Nov, at the owner's request: extras also go up as **practice posts**, standing posts that each serve one extra sheet and play in the feed like a day's post. A subreddit gets one Easy, one Medium and one Hard without anyone asking; a moderator's menu item, "Snip: post one more practice sheet", adds the next one, a level at a time, up to all twelve. The title and the card both say "house sheet". A practice post's result card links to today's sheet.)*
3. **Tomorrow's line** on your result card and on the inline post: "Yesterday's flake: 38 tried · 12 matched your 3 · 2 beat you". With no attempts it says so.
4. **Today's flakes.** A spoiler-gated gallery redrawn from stored snips; tap any flake to play it.
5. **The Window.** The subreddit's permanent artefact: one dated pane per day holding the flake with the highest stump rate (minimum attempts), with its maker's name. A scrollable history.
6. **Sunday's Snip** is the week's most-stumping community flake, credited, behind a mod veto queue. Earned, not voted.
7. **Par replay.** A 3-second replay of a par solution on the result card.
8. Flair: solver "✂ par ×17" (set by the app each time a result reaches par; it replaces the player's flair in the subreddit), maker "stumped 120" (milestone 4). Subscribe is a quiet button in the result card's top bar, never tied to another action. Score comment is an explicit tap on its own button, replying under a pinned comment: `Snip No. 41 · ✂✂✂ · par ✂✂ · eighth fold · streak 12`. The server writes the line from the stored result; a player never types it, and there is one a day. It is plain text with no emoji (the scissors carry a text-style selector). Until the app is approved Reddit posts such comments from the app's account for everyone but the owner, so in that case the line ends "played by <name>". The result card also has **Today's board** (the best ten: snips, sheet, time) and a quiet **Share** that opens Reddit's own share sheet; there are no buttons for outside sites.
9. All displayed community content is constrained input (snips), attributed, reportable, and purged on deletion. *(Built 16 Nov: a flake is a fold, a list of snips and server-placed lamps and pins, with no text or image from the player. It shows "cut by u/name" wherever it is played. Any signed-in player can report it from its result card; it is hidden at once and stays hidden until a moderator looks. Reddit gives an app no signal when an account is deleted, so a flake lives 30 days from the day it was left and no longer, and its maker can take it back before that.)*

**Demo seeding (honest).** Three weeks of real playtest history in the demo subreddit before judging: populated Window, real "tried / beat you" lines, flair, one Sunday's Snip. The game's own sheets say so ("today's puzzle", "practice") and never carry a player's name.

## 5. Screens

1. **Inline post (512px tall, 288–880px wide).** *Changed 16 Nov after the first outside feedback: the post is no longer only a way into the game; the game plays in it.* The feed post runs the same game in a compact, taps-only form that never scrolls: the first move, every later snip, unfold, the check, the lock and a one-line result all happen in place, and a button opens the full-size view at any time. Under 600px the day's card shows until the first move and then steps aside for the paper; from 600px it keeps its own column. Hint, sound and full-size buttons sit in a slim bar, never over the paper, where they could swallow a tap meant for a mark. A fold whose closest marks would be under 34px apart in the post (the Twelfth on a phone, or any fold when Reddit gives the 320px height) opens full size instead, with the same tap that picks it. The rest of this paragraph describes the opening state, which is unchanged. Paper first: the sheet takes most of the frame at every width. Window strip (recent panes + today's glowing empty pane) · a slim tag with "No. 41 · Thursday 3 December", the wordmark, attribution and the one-line rule · the paper · the action · the live stat "41% of 212 reached par", your streak and yesterday's-flake numbers (a "yours, yesterday" rail from 360px up). Two states. **Choose-a-fold days:** the uncut, uncreased sheet is shown and the action is three fold tiles (×2, ×4, ×8) under a pencilled "pick a fold"; a tile both picks the fold and opens the game, so the day's real question is answered in the feed with one tap. **Monday:** the sheet arrives folded with one pulsing tick pair and the button is **Snip**; a snip made in the feed is a real move and is already on the sheet when the game opens.
2. **Fold picker** (Tue–Sat): the window with lamps and pins above; three fold cards below.
3. **Play.** Wedge fills the screen; ticks; ghost markers; scissors with snip counter; three-sheet stack; **Unfold**. The "so far" thumbnail of the unfolded sheet sits in the bar under the stage, beside the sheet count, where no wedge shape can run under it. In the portrait stage the Eighth wedge stands on its tip, as the round folds do. One pencil line under the stage carries the only hints and refusals ("now a second mark", "nothing to cut there").
4. **Unfolded check.** Flake on the board; lamps lit or dim; pins holding or dropped; "keep cutting" / "fresh sheet". The stage does not move or resize between play and check: the counts sit in the band of board above the sheet and the verdict in the band below. The primary button is Fresh sheet when something is lost (a pin dropped, the flake in pieces) and Keep cutting otherwise.
4a. **Score locked.** The same view with the tag stamped down. **Done** (primary), Flourish, Fresh sheet.
5. **Flourish.** Same as play, counter replaced by five free snips.
6. **Leave your trap.** Three thumbnails of your flake as puzzles; tap one.
7. **Result card (single).** Flake · score vs par · community stat · yesterday's-flake line · streak · par replay. Actions: **One more** (primary), Comment my score, Today's flakes, Subscribe.
8. **Today's flakes** gallery. 9. **The Window** history.

## 6. Art direction

**Idea.** A craft table by a window. Everything is cut paper. Paper dominates every frame; the dark board exists only so lamps can glow.

**Signature motif.** The **snipped corner**: every card, tag and button has one 45° corner cut off.

**Colour tokens.**
| Token | Hex | Use |
|---|---|---|
| `--board` | #1B2330 | board / background |
| `--board-raised` | #26303F | board panels, rails |
| `--ink` | #1B2330 | text on paper |
| `--label` | #F6F1E7 | UI paper tags and cards |
| `--label-shade` | #E4DCCB | tag edges, dividers |
| `--lamp-core` | #FFD166 | lit lamp core |
| `--lamp-halo` | #FF9F1C | lamp glow |
| `--pin` | #101622 | pin head (with #FFFFFF 30% specular) |
| `--accent` | #E4553B | primary action (Poppy) |
| `--brass` | #C9A227 | scissors, snip marks |
| `--ok` | #3E8E6A | holding / lit confirmation (always paired with a shape change) |
| `--warn` | #C2452D | dropped pin / fell apart (always paired with a shape change) |

**Daily sheet colours** (one per day, Monday to Sunday in this order, all light enough to sit on `--board`): Oat #EFE6D2 · Marigold #F0B63A · Poppy #E4553B · Sage #9DB89A · Sky #8FC1DC · Blush #F2B5B0 · Lilac #B9A7DD.

**Board.** One surface under everything: the paper renderer's own board tile (flat colour, fine grain, dust). The game canvas and the page around it use the same tile at the same size and origin, so the canvas has no edge. The ruled cutting mat of the mockups is not used in the game, because the canvas does not draw it.

**Type** (open licence, bundled in the build): **Fraunces** (display: numbers, "No. 41", titles) · **Atkinson Hyperlegible** (UI and body) · **Caveat** (pencil notes: maker names, hints). Nothing else.

**Material rules.** Visible paper fibre; soft crease shading (valley and mountain) that stays after unfolding; contact shadows only; no glass, no neon, no gradients except lamp glow; no emoji as art; no stock icons — icons are solid cut-paper shapes.

**Motion.** Fold/unfold fold-by-fold with slight paper lag; offcuts flutter down with spin; lamps catch one after another; pins tick. Reduced-motion: cross-fades.

**Sound** (synthesised, off until first tap, mute control, muted when scrolled away): crisp snip (two variants), fold crease, unfold rustle, pentatonic music-box note per lamp (a perfect flake plays a chord), pin tick, confetti patter.

**Accessibility.** WCAG AA on all chrome; lamp/pin by shape; every state change has a shape or motion cue as well as colour; tap targets ≥ 44px; ticks enlarged under the finger with a preview line before commit.

## 7. Build notes

- Client: one React app with Canvas 2D for paper, rendered full size in the expanded view and, with the same state and rules, in a compact layout in the feed post (about 137 KB gzipped of script and styles; the fonts load after). Geometry is `assets/materials/flake-geometry.js`, imported unchanged by client, server and solver; the rules of a day (`app/src/shared/game.ts`) are shared the same way, and the server checks a result by replaying its snips through them.
- Server: `/api/*` endpoints validate every submission by replaying snips; Redis sorted sets for daily boards, hashes for results, day totals and player stats, a bitfield of days solved beside the running streak; player data expires 30 days after its last write. The scheduler runs hourly and posts the current UTC day's sheet if it is not up yet (the cron timezone is undocumented, so nothing depends on it); a nightly Window/stump job with a house fallback follows in milestone 4. Numbers shown to players are real counts: under five finishers the game shows the count, not a percentage.
- Content: offline generator + exhaustive solver (`solver/`) produce a queue of dailies with proven par and difficulty features; `app/tools/import-queue.mjs` replays every stored solution through the game's own rules before it enters the server; refit targets weekly from telemetry. The queue and its answers are server-only: the client gets a puzzle without par, hands in the snips it made, and is told the score, par and a par solution only after the server has replayed them.
- Journeys: `App.Ready` → `Journey.Start` (first fold or snip) → `Progress` (first unfold 0.3, goals met 0.7, trap chosen 0.9) → `Interaction` (fold chosen, fresh sheet, one more) → `End` (snips, par, sheets). Request allowlisting in week 1; never depend on it.
- Gate: in week 1, five people on phones must finish Monday's puzzle with no text. If they cannot, the fallback concept is Line One.
- Gameplay freeze Nov 30; the last week is polish, seeding and the README.

## 8. Known risks

1. Other entrants shipping snowflake toys in December — answered by lamps-and-pins goals, proven par, the maker loop, and a paper-craft (not Christmas) identity.
2. Fold/unfold animation on mid-range Android.
3. The lamp/pin rule must read in three seconds — Monday's ghosts carry this.
4. Journeys allowlisting turnaround is unknown.
