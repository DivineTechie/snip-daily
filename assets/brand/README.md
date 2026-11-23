# SNIP identity: usage rules

Open `identity-sheet.html` for the visual version. Tokens live in `../tokens.css`; icons in `../icons/`.

## Files

| File | Use |
|---|---|
| `wordmark.svg` | Ink letters, for label paper and any light sheet |
| `wordmark-on-board.svg` | Label-paper letters with the lamp in the P, for the board |
| `app-icon.svg` | Square, 512 units. Never round it yourself; the platform does |
| `subreddit-icon.svg` | 256 units, safe in a circle crop (art sits inside 88% of the diameter) |
| `banner.svg` | 1920 × 384. The centre pane (372px) survives any crop; the flakes are bleed. No live text |
| `explorations/` | The two wordmark directions that lost. Reference only, never ship them |

## Wordmark

- **Idea.** Every letter is a rectangle plus straight snips. The corner snipped off the P is the Poppy offcut beside it; that triangle is also the snip mark used in scores.
- **Clear space.** The width of the I on all four sides. The offcut is part of the mark and sits inside the box.
- **Minimum width.** 40px. From 40 to 95px the lamp is a dot and that is fine. Below 40px use the app icon.
- **Grounds.** Ink version on label paper or any sheet except Poppy. Board version on `--board` or `--board-raised` only.
- **Never.** Stretch, slant, outline, recolour, add a shadow or glow, set it in a typeface, move or remove the offcut, turn the offcut any colour but Poppy, or put the lamp version on paper.

## The snipped corner

- One 45° cut, always the top right corner. Never two, never a radius.
- Sizes: `--snip-sm` 6px for tags, `--snip` 10px for buttons, `--snip-lg` 16px for cards.
- Pressing deepens the cut by 4px and closes the shadow. The face colour does not change.

## Colour

- Poppy takes `--pin` as its only text colour (4.88:1). White, label and small ink all fail on it.
- Brass, lamp-core and lamp-halo are board-side colours. On paper the tally is ink.
- `--ok` and `--warn` colour shapes, never words, and never sit straight on a sheet. Put them on the board or on a label tag, with a shape change and a word.
- A lamp is only ever seen through a hole. A covered lamp is an ink ring.
- The full ratio table is the comment at the top of `tokens.css`.

## Icons

- 24-unit grid, one colour, `fill: currentColor`. Smallest size 16px; lamp and pin markers hold at 12px.
- A lamp is always hollow, a pin is always filled, a ghost of either is broken into pieces. Do not swap those cues for colour.
- A paler tone inside an icon means "not this one" (the rest of the sheet, a spent sheet, a shadow). Do not recolour it separately.
- An icon that is the only content of a control needs a 44px hit area (`.hit` or `.btn--icon`).
- No emoji anywhere. The score comment uses the snip mark, the fold glyph and the streak icon.

## Shadows and light

- Contact shadows only (`--contact-board`, `--contact-paper`): 2px at most, applied as `filter: drop-shadow`, because `clip-path` discards `box-shadow`.
- No gradients except lamp light, and lamp light stays inside a hole or on the bare board.

## Fonts to bundle at build time

Self-host as woff2; do not load from a CDN in the shipped post. The Google Fonts link in `identity-sheet.html` is for preview only.

| File | Covers | Licence |
|---|---|---|
| `Fraunces[SOFT,WONK,opsz,wght].woff2` (variable, upright) | Display: weights 400 to 700, `SOFT` 0, `WONK` 1 | SIL Open Font License 1.1 |
| `AtkinsonHyperlegible-Regular.woff2` | UI and body | SIL Open Font License 1.1 |
| `AtkinsonHyperlegible-Bold.woff2` | Buttons, tags, emphasis | SIL Open Font License 1.1 |
| `AtkinsonHyperlegible-Italic.woff2` | Optional: emphasis in body text | SIL Open Font License 1.1 |
| `Caveat[wght].woff2` (variable) | Pencil notes: weights 500 and 700 | SIL Open Font License 1.1 |

Subset each to Latin plus the punctuation the UI uses (· × ≤ ° ’). Ship each family's `OFL.txt` beside the font files; the licence requires it. Fraunces is by Undercase Type, Atkinson Hyperlegible by the Braille Institute, Caveat by Impallari Type. Confirm the licence text in each upstream repository when the files are pulled, since nothing was downloaded while making this folder.
