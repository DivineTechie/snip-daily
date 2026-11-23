# SNIP — motion spec

Implementation: `fold-anim.js` (ES module, Canvas 2D, no dependencies beyond `../materials`).
Reference page: `motion-demo.html` (serve over http; module imports do not load from `file://`).
Every number below is the value in the code (`TIMING`, `EASE`).

## 1. Principles — what paper does, and never does

1. **Paper turns about a crease; it does not squash.** A fold is a flap rotating on a hinge. In 2D that is a
   scale along the crease normal *plus* three things that make it read as a turn: the flap darkens as it
   stands up, its shadow slides away from it and comes back, and the underside (16 % lighter, no crease
   shading) shows while it is past vertical.
2. **Nothing moves linearly.** Every property rides one of the curves in §2. Hand-driven moves ease at both
   ends; released paper starts slowly and lands with a little speed left.
3. **Paper settles, it does not bounce.** One overshoot of 3 %, one return, done. No second oscillation, no
   rebound off the board. (Metal may hop: the dropped pin takes two small ones.)
4. **Nothing arrives without a shadow.** High = far, wide, faint shadow. Down = tight contact shadow. The
   shadow reaching the object *is* the landing.
5. **Layers lag.** A stack never moves as one slab. Each layer leaves 4.5 % of the step after the one above it
   (capped so the whole fan is 16 % of the step) and they land one after another.
6. **Creases stay.** Once made, a crease is shaded for the rest of the round; a fresh sheet has none.
7. **Light is top-left, always.** Shadows travel along (0.55, 0.83). A flap tilting towards the light darkens
   less than one tilting away.
8. **Order is information.** Lamps and pins resolve clockwise from twelve o'clock, centre first, so the eye
   can follow and the music box plays a rising line.
9. **A failed sheet is a joke, not a verdict.** Confetti never uses `--warn`, never shakes the screen, and ends
   on a punchline.

## 2. Easing curves

| Name | cubic-bezier | Use |
|---|---|---|
| `paper` | (0.2, 0.7, 0.2, 1) — `--ease-paper` | things sliding into place (fresh sheet) |
| `swing` | (0.5, 0, 0.35, 1) | a released flap about its crease (unfold) |
| `fold` | (0.45, 0, 0.3, 1) | a hand-driven flap (fold) |
| `out` | (0.16, 0.8, 0.3, 1) | lamp rise, bloom radius, drift of scraps, settle |
| `in` | (0.5, 0, 0.9, 0.45) | things pressed down (pin, score tag), scissors leaving |
| `inOut` | (0.6, 0, 0.3, 1) | camera between wedge view and sheet view |
| `cut` | (0.3, 0, 0.45, 1) | scissors along the cut line |
| `hump(y)` | 4y(1−y)² / 0.5926 | the single overshoot: peaks at y = ⅓, zero at both ends |

## 3. Timeline and events

One clock. A sequence is `{name, duration, events, marks, draw(ctx, t)}`; `draw` is a pure function of `t`
(seeded randomness only), so `timeline.seek(t)` reproduces any frame — used for the scrubber, for
screenshots (`?seq=&fixture=&t=`) and for the result-card replay.

- `timeline.load(seq)`, `seek(t)` (renders, fires nothing), `play()` → Promise resolved at the end,
  `pause()`, `speed`, `time`, `duration`, `sequence`.
- `timeline.on('cue', fn)` receives every event `{t, name, data}`; `on('<name>', fn)` one kind;
  also `tick`, `end`, `load`. Events fire once as the playhead crosses them during `play()`.
- `motion.bindAudio(audio)` wires the table in §5 to `snip-audio.js`. Sound is optional: with no engine,
  or muted, nothing changes visually.

## 4. Sequences

### 4.1 Unfold — the hero
**Purpose.** The reveal: the wedge opens fold by fold into the flake. **Trigger.** Unfold button (free, any time).
**API.** `motion.unfold(fold, snips, {tail = true, lock})`.

Total paper motion by number of fold steps: **Half 0.70 s · Quarter 0.95 s · Eighth / Sixth 1.20 s ·
Twelfth 1.30 s.** (One 1.2 s flap for a Half reads as slow motion; the spec's 1.2 s is the three-step case.)

| Phase | When | What |
|---|---|---|
| Hand-over | 0 → 0.05 s | static cutting view cross-fades to the animated stack |
| Camera | 0 → 45 % of total, `inOut` | pulls back and turns from the wedge view to the sheet view |
| Step *i* | lead 0.05 s, then steps weighted 1 : 1.22 : 1.44 : 1.66 | later flaps are bigger, so they take longer |

Step lengths: Eighth/Sixth 0.314 / 0.383 / 0.452 s · Twelfth 0.235 / 0.287 / 0.338 / 0.390 s ·
Quarter 0.405 / 0.495 s · Half 0.65 s. Inside one step (x = 0…1):

- **Swing**, x from `lag` to `lag + 0.76 − fan`: angle π → 0 on `swing`. `lag` = layer index × 0.045
  (top of the stack leaves first), `fan` = total lag (≤ 0.16).
- **Settle**, the rest (≈ 24 %): scale along the crease normal 1 → 1.03 → 1 on `hump`, shade follows.
- **Look.** Projection is slightly oblique (a lifted point shifts up-screen by 0.16 × its height), so a
  vertical flap is a sliver, not a line. Shade = up to 62 % of a darker tint of the sheet colour, from a
  Lambert term against the top-left light plus 8 % ambient. Shadow: soft silhouette thrown 0.5 × height
  along the light, 85 % → 55 % opacity as it rises; the renderer's own contact shadow fades in as
  (1 − lift)³ for flaps landing on the board.
- **Crease.** A 2.2 px hinge shadow (22 % × lift) and a 1.5 px white highlight that sweeps from one end
  of the crease to the other on `out` during the swing.
- **Layer order.** Stationary layers; then flaps that have crossed to the open side, leader lowest; then
  flaps still over the stack, leader on top. Coincident hidden layers are not drawn.

**Tail** (default): lamps catch (§4.4), pins check (§4.5), optional lock (§4.6); the last frame is the static
unfolded render, pixel for pixel. If the flake is in pieces the tail is confetti (§4.7) instead.
**Sound.** `unfold:start` at 0 → `unfoldRustle(steps, {duration})`. Also emitted: `unfold:step`,
`unfold:land` (each flap's landing), `unfold:end`.
**Reduced motion.** 0.3 s cross-fade from the wedge to the flat sheet; the tail keeps its order (see §4.4, §4.5).

### 4.2 Fold
**Purpose.** Commit to a fold: the sheet becomes the wedge. **Trigger.** Fold chosen. **API.** `motion.fold(fold)`.
Lead 0.12 s (pins lift, the lamp glow under the paper goes out), then one step per fold of
0.36 s × (1 − 0.06 × step index), then 0.14 s tail. Totals: Half 0.62 s · Quarter 0.96 s · Eighth/Sixth 1.27 s ·
Twelfth 1.57 s. Inside a step: swing 0 → 72 % on `fold` (top layer of the moving stack leads);
**crease press** 72 → 100 %: 2 % press along the normal on `hump`, highlight runs the length of the crease
(`out`, opacity sin-shaped, peak 0.8). Camera pushes in to the cutting view during the last step (`inOut`);
the static folded render fades in over the last 0.1 s.
**Sound.** `fold:crease {step}` at 72 % of each step → `foldCrease(step)`. Also `fold:start`, `fold:step`, `fold:end`.
**Reduced motion.** 0.3 s cross-fade, flat sheet → wedge.

### 4.3 Snip
**Purpose.** The cut, and what it frees. **Trigger.** Second tap of a snip. **API.** `motion.snipCut(a, b, layers)`
(lattice ids or sheet points; commits the snip to the scene).

| Phase | Duration | What |
|---|---|---|
| Arrive | 0.14 s, `out` | scissors slide in half a blade behind `a`, opening to 0.72 rad |
| Cut | clamp(0.24 + 0.16 × length + 0.012 × layers, 0.30, 0.62) s, `cut` | blades travel `a` → `b`; they close once per half blade-length of cut and finish closed; **the cut opens behind them** — a tapering sliver of the after-state, 0.03 unit wide at `a`, zero at the blades |
| Exit | 0.18 s, `in` | scissors run on 0.3 blade and fade |
| Flutter | 0.72 – 0.94 s per scrap | only if the snip frees an offcut |

**Offcut.** One scrap per layer (max 4 per offcut, 8 in all), 45 ms apart, alternate ones mirrored. Each pops up
(height = sin(π·y^0.55)), drifts 0.10 – 0.20 unit away from the wedge on `out`, falls 0.14 – 0.26 unit
down-screen as y², spins up to ±1.4 rad and flips 2 – 3 times (foreshortening = cos), ending flat.
**Contact shadow:** at full height it is 1.5× the scrap, 0.1 unit down-light and 25 % opaque; it shrinks to
1×, zero offset and 62 % as the scrap lands. Scraps rest 0.15 s, then fade over 0.25 s.
**Sound.** `snip:cut {layers}` when the blades start → `snip(layers)`; `offcut:detach` when the cut completes →
`offcutFlutter()`. Also `snip:arrive`, `snip:through`, `offcut:land`.
**Reduced motion.** 0.3 s cross-fade, before → after; no scissors, no scraps.

### 4.4 Lamps catch
**Purpose.** The score, read aloud: each uncovered lamp lights in turn. **Trigger.** End of unfold.
**API.** `motion.lampsCatch(lamps)`.
Lead 0.10 s, then one lamp every **0.24 s**, clockwise from twelve o'clock, centre first. Each lamp: intensity
0 → 1 in 0.20 s on `out`; **bloom** for 0.55 s — an additive glow whose radius grows 2.2 r → 5.6 r on `out`
while its opacity falls as 0.6 (1 − y)² (8 % attack), leaving the lamp at its resting look. Covered lamps warm
up together, dully, in the first 0.3 s and get no bloom and no note. Duration 0.10 + 0.24 (n − 1) + 0.55 s
(+ 0.15 s when run alone).
**Sound.** `lamp:catch {index, total, perfect}` at each lamp's start → `lampCatch(index, total, {perfect})`;
the engine adds the chord 0.45 s after the last lamp of a perfect flake (`lamps:perfect` marks that moment).
**Reduced motion.** Same order and spacing (the order is information, and the notes need it); opacity only, no bloom.

### 4.5 Pins
**Purpose.** Confirm what held and what did not — by shape. **Trigger.** After the lamps. **API.** `motion.pinTick(i)`,
`motion.pinDrop(i)`, `motion.pinsCheck()`.
- **Tick** (0.22 s, pins 0.09 s apart): the head comes down from 1.22× and 3 px high to 0.95× on `in` (60 %),
  relaxes to 1× on `out`; at contact a 1.5 px ring opens 1.3 r → 2.8 r and fades. `pin:tick` at 0.13 s → `pinTick()`.
- **Drop** (0.60 s): the pin stands, wobbles ±0.32 rad with growing amplitude for 0.18 s, tips into the
  lying-down shape (with the broken ring where it should have been) and takes two hops of 5 px decaying as
  (1 − z)². `pin:drop` at 0.18 s → `pinDrop()`.
**Reduced motion.** Each pin fades in over 0.2 s in its final shape; same order.

### 4.6 Score lock
**Purpose.** The beat that says "this counts now". **Trigger.** Goals first met. **API.** `motion.scoreLock({text, note, underPar})`.
0.70 s. A paper tag (one corner snipped) is stamped down: scale 1.35 → 0.96 in 0.14 s on `in`, shadow closing
from (11, 17) px to (2, 3) px; contact at **0.14 s**; relax to 1.0 in 0.20 s on `out`. On contact a brass rule
draws under the number in 0.30 s (`out`) and every lit lamp answers once (glow 2.4 r → 4.6 r, 0.5 s).
**Sound.** `score:lock {underPar}` at contact → `parChime()` or `underParFlourish()`.
**Reduced motion.** The tag fades in over 0.25 s with the rule already drawn; the cue fires at 0.

### 4.7 Confetti
**Purpose.** The flake fell apart. Funny, not punishing. **Trigger.** Unfolded flake in more than one piece.
**API.** `motion.confetti()` (also the automatic tail of `unfold`).
2.05 s. The sheet shivers (±0.46°, 0.05 s), then lets go: it swells 3.5 % and is gone by 0.31 s (`out`) while 46
scraps cut from where the paper was hop up (0.03 – 0.10 unit), scatter 0.05 – 0.29 unit outward on `out`, spin
and flip 1 – 3 times and land flat, each over its own shadow, launched 0.06 – 0.26 s, in the air 0.6 – 1.1 s.
**The punchline:** at 0.95 s, when everything has landed, one large scrap sets off alone and zig-zags down the
middle of the board for 0.95 s. Scraps use the sheet colour, a tint, a shade and label paper — no `--warn`.
**Sound.** `confetti:burst` at 0.05 s → `confetti()`. Also `confetti:straggler` (0.95 s), `confetti:last` (1.90 s).
**Reduced motion.** 0.3 s cross-fade from the sheet to the scattered scraps.

### 4.8 Fresh sheet
**Purpose.** A new sheet on the board. **Trigger.** "Fresh sheet", and the start of a round. **API.** `motion.sheetIn()`.
0.55 s. The uncreased sheet slides in from beyond the top-right corner, turned −7.4°, on `paper`; it is down
at **0.43 s**, runs 1.2 % past along its travel and comes back on `hump`. While it is up its shadow is the soft
one, 0.16 unit down-light; the contact shadow takes over as (1 − h)³. From 0.45 s it is patted flat: pins in,
lamps glowing through the paper.
**Sound.** `sheet:in` at 0 → `freshSheet()` (the cue contains its own slide and pat). Also `sheet:land` at 0.43 s.
**Reduced motion.** 0.3 s cross-fade.

## 5. Event → sound cue

| Event | Fires | Cue |
|---|---|---|
| `unfold:start` | first frame of unfold | `unfoldRustle(steps, {duration})` |
| `fold:crease` | each fold landing (72 % of its step) | `foldCrease(step)` |
| `snip:cut` | blades start the cut | `snip(layers)` |
| `offcut:detach` | cut completes and frees a piece | `offcutFlutter()` |
| `lamp:catch` | each lamp, 0.24 s apart | `lampCatch(index, total, {perfect})` |
| `pin:tick` / `pin:drop` | contact / tip-over | `pinTick()` / `pinDrop()` |
| `confetti:burst` | 0.05 s into confetti | `confetti()` |
| `sheet:in` | first frame of a fresh sheet | `freshSheet()` |
| `score:lock` | the stamp lands | `parChime()` / `underParFlourish()` |

## 6. Caching and cost

Paper is never re-rendered while it moves. Per scene the materials renderer paints once into sprites in the
unfolded view: `board`, `shadow` (its three passes), `paper`, `back`, `dark` (shade mask), `soft` (half
resolution), `final`, and the static `folded` view. A flap is the paper sprite through an affine transform,
clipped to its sectors' wedge, so the snipped holes travel with it. Lit lamps are soft-edged patches cut from
`final`, so intensity is one alpha. Sprites are built lazily; call `motion.prepare()` when a snip commits.

Measured in headless Chrome on a desktop Mac, **software raster** (`--disable-gpu`), seek + raster, 120 frames
across the unfold:

| Stage | mean | p95 | max |
|---|---|---|---|
| 600 px @1× (Twelfth) | 2.7 ms | 5.7 ms | 6.1 ms |
| 390 px @2× (Twelfth) | 4.3 ms | 9.3 ms | 10.3 ms |
| 600 px @2× (Eighth) | 9.5 ms | 20.6 ms | 22.5 ms |
| snip, 600 px @2× | 3.5 ms | 5.8 ms | 5.9 ms |

Sprite build (`prepare`): 14 – 17 ms. So 60 fps holds on desktop except the two busiest steps at 1200 px
backing store *in software*; a GPU-backed canvas was not measured.

**Phones: not measured.** Taking the materials README's 3 – 5× for mid-range Android, a 390 px @2× stage is
about 13 – 21 ms mean and 30 – 50 ms at the worst frames if the canvas is not GPU-backed — i.e. expect 60 fps
on recent iPhones and flagships and dips to 30 – 40 fps on mid-range Android while a multi-layer flap is in
the air. Levers, in order: `maxDpr: 1.5`; `scissorShadow: false` (the scissors are the only per-frame blur);
drop the `back`/`dark` passes. Memory is about seven stage-sized RGBA sprites per scene (≈ 17 MB at 780² px)
and the cache keeps four scenes; use `cacheSize: 2` on phones.

### 6.1 Flight resolution (added 14 Nov 2026, after measuring on an Android emulator)

Measured in Chrome 124 on a Pixel 7 emulator, script time per frame is about 0.1 ms; the cost is fill — a dozen
blits of full-resolution paper. Three changes followed.

- **Flight resolution.** While a sequence's `moving(t)` is true *and* the clock is playing, the canvas drops its
  own backing resolution to `motionScale` and the browser scales it up. `seek()`, a paused frame and every resting
  frame are full resolution, so replays and screenshots stay exact, and the last frame is still pixel-identical to
  the static render. `moving` is set on unfold (whole flight), fold (whole flight) and the fresh sheet (until it
  lands). The scale starts from a pixel budget (`motionPixels`, default 330 000, floor `minMotionScale` 0.5),
  drops by a fifth after three frames over 24 ms, and climbs back only after a clean run. Pass `motionScale` to
  pin it. Tried first and rejected: drawing into a second, smaller canvas and copying it across each frame — on
  the emulator that copy cost more than the whole full-resolution frame.
- **The resting sheet is one sprite.** Board, covered lamps, contact shadow and paper are composited once
  (`A.flat`), so lamps and pins animate over one blit, not three plus vector lamps.
- **`prepareIdle()`.** Builds every sprite for the scene one per idle slice. Call it when the scene changes
  (after a snip commits), not when Unfold is tapped. `prepare()` does the same work synchronously.

Emulator numbers for the whole unfold sequence, same script before and after (`tools/android/check-motion.mjs`):

| | mean frame | 95th percentile | worst frame | frames in the run |
|---|---|---|---|---|
| eighth, before | 39.1 ms | 66.7 ms | 466.7 ms | 81 |
| eighth, after | 24.9 ms | 50 ms | 66.7 ms | 127 |
| twelfth, before | 36.8 ms | 66.8 ms | 266.7 ms | 86 |
| twelfth, after | 25.5 ms | 50 ms | 133.3 ms | 124 |

Paper in flight only: about 45 ms per frame at full resolution, 33 ms at half. This emulator spends about
25 ms presenting *any* canvas change, even one pixel, so 25 ms is its floor and these are not phone numbers.
Real devices are still unmeasured.

## 7. Known limits

- The fake is affine: a flap is a parallelogram, with no perspective taper and no curl.
- Baked crease shading and edge bevels travel with a flap, so they are lit for the open sheet, not for the
  flap's momentary angle; the shade overlay carries the lighting change.
- During `fold` the creases of later steps are already in the sprite from the first step (the renderer has no
  per-crease control); they are soft enough that it reads as paper grain until the crease is made.
- The hand-over from the static cutting view (fanned under-layers, lit ghost lamps) to the animated stack is a
  50 ms cross-fade, not a morph.
- Steps do not overlap in time; each settles before the next lifts.
