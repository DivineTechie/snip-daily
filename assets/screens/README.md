# SNIP key screens

Open `index.html` for the presentation board. Each numbered file is a standalone screen: real DOM on `../tokens.css` plus `screens.css`. Expanded screens are 390 × 844; the inline post is 512px tall at 288, 390 and 720.

All screens tell one day: No. 41, Thursday 3 December, Sage sheet, eighth fold. Sheet 1 goes wrong (a greedy corner cut drops a pin), sheet 2 lands on par in 4 snips with 2 free flourish snips.

## Files

| File | What it is |
|---|---|
| `screens.css` | Layout and screen components. Adds no hue, typeface or paper radius. |
| `01`–`08-*.html`, `index.html` | Built output. Open from disk. |
| `_src/` | The hand-written sources. `{{ic name}}` inlines `../icons/name.svg` unchanged. |
| `build-screens.mjs` | Assembles `_src` into the HTML files (three substitutions, nothing else). |
| `build-art.mjs` | Renders the states the fixtures do not cover into `art/`, using `../materials`. |
| `art/` | 44 SVGs straight out of `paper-render.js`: today's wedge, sheet, check, final, three trap versions, and the 14 fixture designs on each weekday's sheet. |

Rebuild: `node build-art.mjs && node build-screens.mjs`.

Icons are inlined because `file://` blocks CSS masks and external `<use>`, and `<img>` cannot take `currentColor`.

## Per screen

| Screen | Primary action | Deliberately absent | Open questions |
|---|---|---|---|
| 01 Inline post | Choose-a-fold days: **one of three fold tiles** (×2 / ×4 / ×8). The tile picks the fold and opens the game in one tap; the uncut sheet is shown with no creases so the feed poses the puzzle without hinting at the answer. Monday: **Snip**, with the sheet already folded and two pulsing marks that make the first snip in the feed. | Rules text beyond one line, par value, leaderboard, any second button. Under 360px the streak and the "yours, yesterday" rail collapse to a foot line. | Decided: a fold is free to change until the first snip; a snip made in the feed on Monday carries into the game. `01-inline-post-phone.html` is the device test page (`?state=wedge` for Monday). |
| 02 Fold picker | Tap one of three fold cards | Hints about which fold is par, decoy or trap. Fold explanations. A confirm step. | Should a focused card preview its mirror lines on the sheet? It would help, and it would also weaken the trap. |
| 03 Play | **Unfold** | Par, undo, timer, fresh-sheet (that lives on the check). | Par is hidden until the result. Is that right for Monday? No undo: a misplaced first tap is lifted by tapping it again; a made snip stays. |
| 04 Unfolded check | **Fresh sheet** here, because a pin has dropped | Score, par, community numbers. | When nothing is lost, "Keep cutting" should be the primary. The primary flips with the state; confirm that is acceptable. |
| 05 Leave your trap | Tap one of three versions | Skip, confirm, any preview of how hard each is beyond its par. | What happens if the player closes without choosing: house picks, or no trap? Copy for "par ≤ N (maker's)" is not shown. |
| 06 Result card | **One more** | Leaderboard, time, share-to-elsewhere, tomorrow countdown. | Subscribe sits in the top bar so the action block holds three, not four. The replay sill shows the slot only; its motion is not designed. |
| 07 Today's flakes | Tap a flake to try it (gated state: **Cut today's**) | Sorting, filters, votes. | Report is a quiet 44px flag per flake; is one overflow menu better? `#gated` on the URL shows the spoiler gate. |
| 08 The Window | Scroll (no button competes; "Earlier panes" is quiet) | Stats tables, personal history, voting. | Sunday's Snip is shown as a crown that reprises the winning weekday pane, with a brass corner on the source pane. That means Sunday has no pane of its own. Confirm. |

## Decisions that depart from a literal reading

- **Covered lamp.** The renderer paints a warm bloom through the paper. `build-art.mjs` adds a hollow ink ring on top, so the state is a shape as the identity requires.
- **Wedge pose.** Landscape and square boxes use the renderer's default pose; the portrait play stage stands the wedge on its tip (the pose the round folds already use) so it fills the phone.
- **Weekday sheets.** Mon Oat, Tue Marigold, Wed Poppy, Thu Sage, Fri Sky, Sat Blush, Sun Lilac. The spec lists seven colours "one per day" without the order; this is assumed.
- **State marks.** `--ok` is not used. `--warn` appears only as the dropped-pin shape on bare board and as a white-on-warn tag with the word.

## Not real

Handles, counts, pars and stump rates are placeholders. Repeated flake designs in the Window are the 14 fixtures recoloured. Fonts load from Google for preview only.

## Checked on an Android emulator (14 Nov 2026)

Pixel 7 AVD, Chrome 124. Two defects were found and fixed:

- The expanded screens were a fixed 390 x 844, so on a 783px-tall viewport the bottom actions were off-screen. Every expanded screen now takes the phone's width and height and the paper is the part that gives (section 11 of `screens.css`). The result card scrolls below 700px tall.
- At 360px the inline post's side rail squeezed the sheet to 214px. The rail now appears from 400px, and the paper is sized by its own stage so it cannot spill.

Method and numbers: `../../tools/android/README.md`. Preview: `android-emulator-preview.png`.
