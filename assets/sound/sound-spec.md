# SNIP — sound spec

A craft table by a window: paper, brass scissors, a tiny music box. Every sound is synthesised with the Web Audio API from oscillators and one shared two-second noise buffer. There are no sample files and nothing is fetched.

**Status of this document.** Every number in the tables below was measured by `render-check.mjs` in headless Chrome. Nobody has listened to these sounds yet. Timbre, charm and the balance between cues are designed from known recipes and checked by measurement only; section 9 lists what a person must confirm by ear.

| File | What it is |
|---|---|
| `snip-audio.js` | The engine. Dependency-free ES module, about 880 lines. |
| `soundboard.html` | Every cue as a cut-paper button, with a full-session player, oscilloscope and level meter. |
| `render-check.mjs` | Offline render and measurement of every cue; live-engine checks; screenshot; local server. |
| `render-results.md` / `.json`, `live-results.md` | Output of the last run. |

---

## 1. Using the engine

```js
import * as snd from './snip-audio.js';

snd.unlockOn(document);              // silent until the first tap or key press
snd.observeVisibility(postRoot);     // mute + suspend when the post scrolls away

snd.tap(false); snd.tap(true);       // two lattice points
snd.snip(8);                         // cut through an eight-layer wedge
snd.unfoldRustle(3);                 // returns 1.3 (seconds) — time the animation against it
snd.lampCatch(i, total, { perfect: allLit && allPinsHold });
```

- Every cue takes a trailing options object `{ when, gain }` (`when` = seconds from now, sample-accurate) and returns its length in seconds, or `0` if it did not play.
- Cues are silent no-ops before `init()`, while muted, and while the post is hidden. Calling them is always safe.
- Controls: `init()`, `unlockOn(target)`, `setMuted(bool)`, `toggleMuted()`, `setMasterVolume(0…1)`, `setVisible(bool)`, `observeVisibility(element, { threshold })`, `setReducedSound(bool)`, `setKey(semitones)`, `getState()`, `onChange(fn)`, `getAnalyser()`, `buzz(name)`, `dispose()`.
- Tests and offline rendering: `createEngine({ context: offlineCtx, random: seededFn, limiter })`.
- Mute, volume and reduced-sound are remembered in `localStorage` under `snip:sound` (wrapped in try/catch; pass `persist: false` to `createEngine` to turn that off).

## 2. Signal path and mix rules

```
voice gain ─┬─ paper bus ──────────────┐
            ├─ tone bus ─ box EQ ──────┼─ sum ─ high-pass 170 Hz ─ low-pass 9 kHz ─ soft limiter ─ master ─ out
            └─ ui bus ─────────────────┘                                                              └─ analyser
```

| Rule | Value |
|---|---|
| Buses | **paper** (snip, crease, rustle, flutter, fresh sheet, confetti scraps, flourish swish) · **tone** (every music-box tine) · **ui** (tap, pin tick, pin drop, streak ratchet) |
| Box EQ on tone bus | peaking, 1.5 kHz, Q 0.8, +2.5 dB — the music box's little wooden soundboard |
| Phone manners | high-pass 170 Hz (Q 0.707) and low-pass 9 kHz (Q 0.5) on everything. No cue relies on anything below 380 Hz. |
| Ducking | Lamp notes, the chord, par and the flourish pull the **paper** bus down 5 dB (15 ms attack constant, 120 ms release constant): 0.3 s per lamp note, 0.6 s for par, 0.8 s for the flourish, 1.2 s for the chord. Confetti and the streak tine do not duck. Nothing ducks the tone or ui bus. |
| Polyphony | 12 voices (one voice = one cue layer group or one tine). The 13th steals the oldest with a 6 ms fade. Measured live: a 40-note burst never exceeded 12. |
| Retrigger guard | A cue called again sooner than its minimum gap is dropped: tap 25 ms, lamp and pin tick 30 ms, snip 35 ms, crease 60 ms, flutter and pin drop 80 ms, fresh sheet and streak 150 ms, rustle 200 ms, chord, par, flourish and confetti 300 ms. |
| Soft limiter | Wave-shaper, exactly linear below 0.6 (−4.4 dBFS), tanh knee above, ceiling 0.95 (−0.4 dBFS), 2× oversampled. No single cue reaches the knee; it only rounds off pile-ups. Output can never hard-clip. |
| Master | After the limiter. Slider 0…1 with squared taper; default 0.9 (−1.8 dB). |
| Headroom rule | The snip owns the peaks (about −5 dBFS). The music box owns the sustain. Everything else sits under both. |
| Micro-variation | Every cue jitters pitch (±0.4 % to ±6 %), timing (±8 % to ±15 %) and level (±0.8 to ±2.5 dB). Snip never repeats the same gesture twice in a row. Tines are detuned ±4 cents per strike. |
| CPU | Largest cue is the under-par flourish: 11 tines and a swish, roughly 150 short-lived nodes, capped at 12 sounding voices. Nodes are created per cue and released when they stop; the only persistent nodes are 3 bus gains, 3 filters, the shaper, the master and the analyser. |

## 3. Mute and visibility

| Situation | Behaviour |
|---|---|
| Page load | No `AudioContext` exists. Nothing can sound. |
| First tap or key | `unlockOn` creates and resumes the context inside the gesture. A cue fired in that same gesture is scheduled and plays as the context wakes (400 ms grace); the listeners stay attached until the context is really running, because iOS honours only some gesture types. |
| `setMuted(true)` | Master fades to zero (20 ms constant); after 160 ms the context is suspended, so the audio thread stops. Cues return 0 and schedule nothing. A ringing note is silent within 140 ms (measured). |
| Post scrolls away | `observeVisibility(element)` installs an `IntersectionObserver` (default: under 25 % visible counts as away). Same fade and suspend as mute. The game can also call `setVisible(false)` itself. |
| Tab hidden / app backgrounded | `visibilitychange` and `pagehide` do the same. |
| Coming back | The context resumes and master fades up. Nothing queued while away plays late: cues called while away were dropped, not delayed. |
| Context blocked or interrupted | Cues are dropped and a resume is requested; there is never a backlog burst. |
| iOS ring/silent switch | Web Audio follows the hardware switch. Do not work around it. |

The mute control is the game's to draw (a cut-paper speaker; the shape changes, not only the colour). The soundboard shows one way.

## 4. The music box

- **Scale.** C major pentatonic, C5 to C7: `C5 D5 E5 G5 A5 C6 D6 E6 G6 A6 C7`. It has no semitone and no tritone, so any subset of lamps is consonant and the full set is a C 6/9 chord. `setKey(±5)` transposes the whole box (for example a key per weekday).
- **Order.** For `total` lamps the notes form a rising line that lands on the tonic: 3 lamps → G5 A5 C6; 5 → D5 E5 G5 A5 C6; 6 → C5 … C6; 7 to 11 lamps end on C7; 2 lamps → G5 C6; 1 → C6. A flake that lights only some lamps therefore stops short of "do" and sounds unfinished; a complete one resolves. (The lamps themselves show the same thing, so the sound carries nothing alone.)
- **Tine recipe** (`f` = note frequency, ±4 cents per strike):

| Layer | Detail |
|---|---|
| Fundamental | sine at `f`, 1.5 ms attack, exponential decay, time constant τ = 0.17·√(784/f) s, clamped 0.085–0.24 s (C5 0.21 s, C6 0.15 s, C7 0.10 s) |
| Twin | sine 3–6 cents sharp, gain 0.28, 0.9 τ — slow shimmer, no chorus |
| Soundboard harmonics | 2f at gain 0.09 (rising to 0.23 below G5), 0.45 τ; 3f at up to 0.05 below G5, 0.3 τ — keeps the low notes' pitch on a speaker that barely plays the fundamental |
| Comb-tine overtones | a clamped–free steel bar rings at 6.27 f (gain 0.16, τ 30 ms) and 17.55 f (gain 0.045, τ 10 ms); each is left out above 10.5 / 9.5 kHz. These inharmonic, fast-dying partials are the "tink". |
| Pluck | 4 ms of noise, band-pass at 4 f (clamped 2.5–5.2 kHz), Q 1.2, gain 0.5, τ 3 ms — the pin letting go |
| Loudness trim | −16.8 dB, times (784/f)^0.8 below G5 and (784/f)^0.25 above, so low and high tines measure within about 1.5 dB of each other |

## 5. Cue sheet

Loudness is the A-weighted maximum over 43 ms frames, quoted relative to `snip(4)`. Lengths are to −60 dBFS. "Reduced" is what plays after `setReducedSound(true)`.

### `snip(layers)` — the hero
- **Intent.** Brass scissors closing through the wedge. Crisp for two layers, lower and crunchier for twelve.
- **Fires.** On the second tap of a snip, as the cut commits. `layers` = 2, 4, 6, 8 or 12 from the fold.
- **Recipe.** With `k = (layers − 2)/10` and pitch factor `(1 − 0.3k)` ±6 %:
  1. *Blade slide*: noise, band-pass sweeping f0→f1 (table below), gain 0.5, crescendo envelope into the click. Length × (1 + 0.55k).
  2. *Paper shear*: noise, band-pass 1.5→2.3 kHz × pitch, Q 0.8, gain 0.36 + 0.15k, amplitude-modulated by a random curve at 230 − 90k points/s (fibre texture).
  3. *Stack crunch* (k > 0): noise, band-pass 1050·(1 − 0.2k) Hz, Q 0.8, gain 0.5k, coarser random curve (150 − 60k points/s); plus a tail after the click at 1150·(1 − 0.2k) Hz, gain 0.22k, τ 7 + 9k ms.
  4. *Closing click*: 3 ms noise transient (band-pass 3.3 kHz × pitch, Q 0.9, gain 0.3) · brass ring, sines at 2480 / 3950 / 5730 Hz × pitch ±3 %, gains 0.10 / 0.06 / 0.025, τ 16 / 10 / 6 ms × (1 + 0.5k) · pivot knock, sine 620·(1 − 0.18k) Hz gliding to ×0.75, gain 0.12 + 0.06k, τ 11 ms × (1 + 0.7k).
  - Voice trim +1 dB, ±1.2 dB per snip.

| Variant | Slide | Sweep | Character |
|---|---|---|---|
| 0 crisp | 58 ms | 2.1 → 4.3 kHz, Q 1.6 | plain, quick |
| 1 draw | 84 ms | 1.7 → 3.7 kHz, Q 1.4 | a longer pull with a held middle |
| 2 double | 70 ms | 1.9 → 3.95 kHz, Q 1.6 | slide dips, faint tick 16 ms before the blades meet |
| 3 short | 50 ms | 2.4 → 4.6 kHz, Q 1.8 | blades spring back: tiny tick 24 ms after |

- **Loudness.** Reference, 0 dB. Peak −5 dBFS: the loudest transient in the game.
- **Reduced.** The closing click only, −4 dB, 0.1 s.

### `foldCrease(step)`
- **Intent.** A thumbnail run down the fold, then the crease setting. **Fires** once per fold step, at the moment the fold lands.
- **Recipe.** `up = 1.07^(step − 1)` ±4 %. Sweep: noise, band-pass 1350→2500 Hz × up, Q 1.1, gain 0.3, envelope 0 → 1 (30 %) → 0.55 (70 %) → 0 over 200 − 12·(step − 1) ms, light fibre modulation (180 points/s, floor 0.55). Set, at 84 % of the sweep: noise tick (band-pass 2 kHz × up, Q 2.2, gain 0.3, τ 4 ms) plus sine 470→350 Hz × up, gain 0.09 + 0.012·(step − 1), τ 16 ms. Trim +5.5 dB.
- **Loudness.** −3 dB. **Reduced.** The set tick alone, −5 dB.

### `unfoldRustle(steps, { duration = 1.2 })`
- **Intent.** The hero moment: the wedge opening fold by fold with slight paper lag. **Fires** when Unfold starts; one sub-gesture per fold step, evenly spaced across `duration`.
- **Recipe.** Per step `i`, with `d = duration/steps` and `open = 0.86^i` (the sheet grows, the pitch drops): lift, noise band-pass 2300→1400 Hz × open, Q 0.8, gain 0.34, swell over 0.7d with crackle modulation (70 points/s); flex ticks, noise band-pass 3.8 kHz, Q 0.8, gain 0.14, sparse random spikes (22 % of 110 points/s); landing at 0.74d, noise low-pass 950·0.9^i Hz, gain 0.26 + 0.04i (last one × 1.25), 3 ms attack, τ 11 ms (16 ms for the last). Trim +4.5 dB.
- **Loudness.** −1.5 dB. **Reduced.** One soft landing flap at the end, −5 dB.

### `offcutFlutter()`
- **Intent.** An offcut spinning down. Barely there. **Fires** when a cut closes off a region and the piece falls.
- **Recipe.** 3–5 noise ticks (band-pass 3 kHz ±25 %, falling 7 % per tick, Q 1.4, 2 ms attack, τ 4 ms, each 15 % quieter), gaps 50–100 ms and widening; then a landing tick at 1.5 kHz. Trim +1.5 dB.
- **Loudness.** −11 dB. **Reduced.** Silent.

### `lampCatch(index, total, { perfect })`
- **Intent.** A lamp catching the light. **Fires** once per lamp as it lights after unfolding, about 0.24 s apart, in lighting order.
- **Recipe.** One tine (section 4) on the note for `index` of `total`; gain rises from 0.88 to 1.0 across the sequence. With `perfect: true` on the last lamp the rolled chord follows 0.45 s later.
- **Loudness.** 0 to +1 dB. **Reduced.** Same note, −3 dB, pluck and overtones at 35 %.

### `perfectChord()`
- **Intent.** The only long sound: a perfect flake (every lamp lit, every pin holding). **Fires** 0.45 s after the last lamp, via `lampCatch(…, { perfect: true })`, or directly.
- **Recipe.** Six tines rolled low to high, C5 G5 C6 D6 E6 G6 (C add9), gains 1.0 / 0.88 / 0.97 / 0.62 / 0.88 / 0.75, gaps 58 ms growing by 11 ms each (±12 %), decay × 1.9, brightness 0.8.
- **Loudness.** +3.5 dB. Peak −5.7 dBFS. 2.2 s. **Reduced.** C5 and G5 together, unrolled, 1.3 s.

### `pinTick()`
- **Intent.** A pin still holding paper: one small sure tick. **Fires** per holding pin during the unfolded check.
- **Recipe.** 2 ms noise click (band-pass 2.6 kHz, Q 1.5, gain 0.9); steel head, sine 1850 Hz ±4 % (gain 0.3, τ 16 ms) and 2.71× that (0.07, 7 ms); board, sine 640→520 Hz (0.3, 14 ms). Trim −8 dB.
- **Loudness.** −5 dB. **Reduced.** −4 dB.

### `pinDrop()`
- **Intent.** A pin with nothing to hold tips over and bounces. **Fires** per dropped pin.
- **Recipe.** Five bounces, first gap 135 ms ±8 %, each gap × 0.64, each bounce × 0.62 in level: noise click at 1.7 kHz (gain 0.7), steel rod sine 2700 Hz ±4 % (0.36, τ 30 ms shortening 15 % per bounce) and its second free-bar mode at 2.76× (0.05, 8 ms), board sine 600→480 Hz (0.2, 12 ms). Trim −8 dB.
- **Loudness.** −2.5 dB. **Reduced.** One bounce, −4 dB.

### `confetti()`
- **Intent.** The flake fell apart. Funny, not punishing: scraps patter down while the music box runs out of spring. **Fires** when the unfolded flake is in more than one piece.
- **Recipe.** Paper: a 100 ms tear (noise 1300→750 Hz, gain 0.3) and 14–18 flecks (band-pass 1.8–4.2 kHz, Q 1.5, τ 3.5 ms) thinning out over 0.85 s; trim +5 dB. Music box: E6 D6 C6 A5 G5 at 0.05 / 0.16 / 0.30 / 0.47 / 0.67 s — slowing down — short decays (× 0.45–0.62), and the last note sags 70 cents flat. It stays inside the pentatonic, so it is a shrug, not a wrong-answer buzzer.
- **Loudness.** −0.5 dB. **Reduced.** Two notes (C6, then G5 sagging 50 cents), no scraps.

### `freshSheet()`
- **Intent.** A new sheet slid onto the board and patted flat. **Fires** on "fresh sheet" and at the start of a round.
- **Recipe.** Slide: noise band-pass 850→2400 Hz, Q 0.9, gain 0.2, swell over 250 ms ±8 %. Pat: noise low-pass 800 Hz (gain 0.3, τ 12 ms) plus an edge tick at 2.4 kHz. Trim +7.5 dB.
- **Loudness.** −3.5 dB. **Reduced.** Silent.

### `tap(second)`
- **Intent.** A lattice point under the finger. The first tap is G5; the second is C6, a fourth higher — "sol, do": the cut is armed. **Fires** on each snapped point.
- **Recipe.** Sine starting 22 % sharp and settling in 4 ms onto the note, gain 0.6, τ 20 ms; octave partial (0.1, 8 ms); 2 ms noise tick at 2.8 kHz (0.5). No ring. Trim −12 dB.
- **Loudness.** −6 dB first, −5 dB second. **Reduced.** −3 dB.

### `parChime()`
- **Intent.** Par reached. **Fires** when the score locks at par.
- **Recipe.** Tines G5, C6, E6 at 0 / 90 / 180 ms (gains 0.78 / 0.88 / 1.0) and a soft G6 at 310 ms (0.54), decays × 0.8–1.2.
- **Loudness.** +2 dB. **Reduced.** G5 then C6.

### `underParFlourish()`
- **Intent.** Under par — rarer, so more delight. **Fires** instead of `parChime` when the score beats par.
- **Recipe.** Eight tines C5 → G6, gaps from 62 ms shrinking 10 % each (floor 36 ms), short decays (× 0.4), gains 0.54 rising to 0.93; a quiet paper swish under the run (noise 1.8→4.2 kHz, gain 0.07); then C7 + G6 + C6 together (0.8 / 0.8 / 0.68, decays × 1.2–1.5).
- **Loudness.** +2.5 dB. **Reduced.** C6 E6 G6.

### `streakTick(count)`
- **Intent.** The streak counter advancing: two clicks of the winding key, one small tine. **Fires** when the streak number increments on the result card.
- **Recipe.** Two ratchet clicks 72 ms apart (noise band-pass 2.2 then 2.6 kHz, Q 2; sines 1250 then 1480 Hz, τ 10 ms; trim −5 dB); at 150 ms one tine, stepping through G5 A5 C6 D6 E6 with `count`, gain 0.5, decay × 0.55.
- **Loudness.** −5 dB. **Reduced.** Silent.

## 6. Measured results

`node render-check.mjs` — headless Chrome 48 kHz `OfflineAudioContext`, the real engine, 8 seeded renders per cue (3 for the two mixes), master volume 1.0, limiter bypassed so raw peaks are visible. Run on 14 November 2026: **no failures, no warnings.**

Checks applied: clips (peak ≥ 0 dBFS) · reaches the limiter knee (> −4.4 dBFS) · inaudible (< −45 dBA) · longer than its limit · harsh (centroid > 6 kHz or more than 35 % of energy above 6 kHz) · boomy (centroid < 500 Hz or more than 25 % below 300 Hz) · thin on a phone (loses more than 6 dB through a 650 Hz second-order high-pass) · more than 2.5 dB off its loudness target.

| Cue | Length s (max) | Limit s | Peak dBFS | RMS dBFS | Loudness dBA(FS) | vs snip(4) dB (target) | Centroid Hz | <300 Hz | >6 kHz | 0.4–8 kHz | Phone loss dB | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| snip(2) | 0.16 | 0.30 | -5.8 | -24.7 | -18.8 | -0.4 (-0.5) | 3595 | 1% | 13% | 95% | -0.1 | ok |
| snip(4) | 0.18 | 0.32 | -4.8 | -24.7 | -18.4 | +0.0 (+0) | 3327 | 1% | 11% | 95% | -0.1 | ok |
| snip(8) | 0.22 | 0.36 | -5.3 | -24.3 | -18.1 | +0.3 (+0.5) | 2676 | 1% | 8% | 95% | -0.3 | ok |
| snip(12) | 0.26 | 0.40 | -4.9 | -24.3 | -18.4 | +0.0 (+0.5) | 2246 | 1% | 5% | 90% | -0.2 | ok |
| foldCrease(1) | 0.25 | 0.35 | -9.8 | -26.1 | -21.7 | -3.3 (-3) | 2460 | 0% | 7% | 87% | -0.1 | ok |
| foldCrease(4) | 0.23 | 0.35 | -7.5 | -24.9 | -20.6 | -2.2 (-3) | 2468 | 0% | 8% | 96% | -0.2 | ok |
| unfoldRustle(1) | 0.98 | 1.45 | -7.2 | -27.3 | -20.1 | -1.6 (-1.5) | 3485 | 1% | 14% | 94% | -0.1 | ok |
| unfoldRustle(3) | 1.19 | 1.45 | -8.4 | -28.4 | -20.2 | -1.8 (-1.5) | 3100 | 2% | 12% | 93% | -0.1 | ok |
| unfoldRustle(4) | 1.21 | 1.45 | -9.3 | -28.4 | -20.1 | -1.7 (-1.5) | 2907 | 2% | 11% | 92% | -0.1 | ok |
| offcutFlutter() | 0.58 | 0.70 | -14.3 | -39.6 | -29.5 | -11.1 (-11) | 3345 | 0% | 9% | 97% | -0.0 | ok |
| lampCatch(0,5) | 1.04 | 1.50 | -9.5 | -26.8 | -18.6 | -0.2 (+0) | 605 | 0% | 0% | 100% | -3.6 | ok |
| lampCatch(4,5) | 0.77 | 1.50 | -11.1 | -27.5 | -17.1 | +1.3 (+1) | 1067 | 0% | 0% | 100% | -0.6 | ok |
| lampCatch(0,6) C5 | 1.12 | 1.50 | -9.0 | -26.0 | -18.3 | +0.1 (+0) | 542 | 0% | 0% | 100% | -4.5 | ok |
| lampCatch(10,11) C7 | 0.54 | 1.50 | -13.1 | -29.1 | -17.8 | +0.6 (+1) | 2100 | 0% | 0% | 100% | -0.0 | ok |
| perfectChord() | 2.24 | 3.20 | -5.7 | -22.1 | -14.6 | +3.8 (+3.5) | 867 | 0% | 0% | 100% | -1.3 | ok |
| pinTick() | 0.09 | 0.20 | -9.5 | -27.9 | -23.2 | -4.8 (-5) | 1302 | 0% | 0% | 100% | -0.9 | ok |
| pinDrop() | 0.38 | 0.70 | -10.5 | -30.8 | -20.9 | -2.5 (-2.5) | 2478 | 0% | 1% | 99% | -0.2 | ok |
| confetti() | 1.21 | 1.50 | -5.8 | -26.5 | -18.8 | -0.3 (-0.5) | 1444 | 0% | 2% | 99% | -0.2 | ok |
| freshSheet() | 0.32 | 0.45 | -9.4 | -27.3 | -21.9 | -3.5 (-3.5) | 2577 | 3% | 8% | 91% | -0.1 | ok |
| tap(first) | 0.10 | 0.20 | -13.0 | -29.2 | -24.3 | -5.8 (-6) | 818 | 0% | 0% | 100% | -1.4 | ok |
| tap(second) | 0.10 | 0.20 | -13.6 | -29.3 | -23.4 | -5.0 (-5) | 1089 | 0% | 0% | 100% | -0.5 | ok |
| parChime() | 1.06 | 1.50 | -8.9 | -24.7 | -15.9 | +2.5 (+2) | 1172 | 0% | 0% | 100% | -0.3 | ok |
| underParFlourish() | 1.37 | 1.50 | -8.8 | -23.9 | -15.1 | +3.3 (+2.5) | 1152 | 0% | 0% | 100% | -0.2 | ok |
| streakTick(12) | 0.56 | 0.90 | -11.7 | -31.8 | -23.3 | -4.9 (-5) | 1090 | 0% | 0% | 100% | -0.2 | ok |
| reduced: snip(8) | 0.10 | 0.20 | -9.9 | -30.0 | -26.0 | -7.6 | 1216 | 1% | 0% | 96% | -1.4 | ok |
| reduced: lampCatch(4,5) | 0.73 | 1.50 | -15.0 | -30.2 | -20.1 | -1.7 | 1052 | 0% | 0% | 100% | -0.6 | ok |
| reduced: perfectChord() | 1.29 | 2.20 | -9.7 | -28.2 | -19.7 | -1.3 | 594 | 0% | 0% | 100% | -3.3 | ok |
| reduced: confetti() | 0.65 | 1.20 | -16.5 | -30.0 | -22.1 | -3.7 | 890 | 0% | 0% | 100% | -0.6 | ok |
| lamps 5 + chord | 3.60 | 4.80 | -5.5 | -22.1 | -14.1 | +4.4 | 854 | 0% | 0% | 100% | -1.2 | ok |
| full session | 13.85 | 16.00 | -5.2 | -25.9 | -14.1 | +4.3 | 1275 | 0% | 2% | 98% | -1.4 | ok |

**What the first run found, and what was changed.**

| Found | Fix |
|---|---|
| `snip` clipped at +4.7 dBFS: all the level was in the 3 ms click. | Click cut to about a third, slide and shear raised, trim lowered. Now −5 dBFS. |
| `snip(12)` boomy: 32 % of its energy under 300 Hz, only 27 % in the phone band. | Pivot knock kept above 380 Hz and made quieter; crunch moved from 640 Hz to 840–1050 Hz. Now 1 % under 300 Hz, 90 % in band. |
| `pinTick`, `pinDrop`, `tap` reached the limiter knee and were 4–5 dB over target. | Trimmed 8–9 dB. |
| Low tines (C5, D5) measured 6 dB under high ones. | Frequency-dependent trim; stronger soundboard harmonics below G5. Spread now about 1.5 dB. |
| Rustle, crease, fresh sheet, flutter 4–6 dB under target; crease level varied 6 dB with step. | Retrimmed; crease thud no longer grows steeply with step. |
| Chord could not be as loud as first intended without reaching the knee. | Target lowered to +3.5 dB over the snip. |

**Limits of these numbers.** The loudness column is a proxy (A-weighted, 43 ms frames). It under-reads very short clicks, so the snip measures level with a lamp note while peaking 6 dB above it. "Phone loss" models a phone speaker as a single 650 Hz high-pass; real phones differ. The table shows that nothing clips, drones, hisses or disappears. It cannot show that a sound is pleasant.

**Live engine** (`node render-check.mjs --live`, real-time `AudioContext` in headless Chrome, signal read from the engine's analyser) — 21 of 21 passed: no context before `init`; cues before `init` are no-ops; the cue fired in the unlocking gesture plays; `lampCatch` and `snip` reach the output; volume 0.5 scales by 0.25; mute silences a ringing note within 140 ms and suspends the context; unmute resumes; `setVisible(false)` and the `IntersectionObserver` hook both mute and suspend, and restore; a 40-note burst peaks at 12 voices and stays under full scale (0.72–0.82 across runs); reduced sound drops flutter, fresh sheet and streak and keeps snip and lamp.

## 7. Haptics (optional)

`buzz(name)` calls `navigator.vibrate(HAPTICS[name])` where it exists. It does not exist in Safari or in iOS web views, so on iPhones this does nothing; treat haptics as a bonus on Android only. Patterns in milliseconds:

| Name | Pattern | With |
|---|---|---|
| `snip` | 10 | snip, 2–6 layers |
| `snipThick` | 16 | snip, 8–12 layers |
| `tapSecond` | 6 | second lattice tap (the cut is armed) |
| `lampCatch` | 8 | each lamp |
| `perfectChord` | 12, 60, 12, 60, 24 | perfect flake |
| `pinDrop` | 20, 50, 10 | dropped pin |
| `confetti` | 8, 40, 8, 40, 8 | fell apart |
| `parChime` | 10, 50, 16 | par or better |

Rules: no haptic on the first tap, crease, rustle, flutter or streak (too frequent or too long). Haptics need their own setting or should follow reduced-motion; they must not be tied to the sound mute, because a vibration is a good substitute when sound is off. Vibration only works after a user gesture and not in a hidden page.

## 8. Accessibility

- **No information is carried by sound alone.** Every cue doubles something drawn: lamp lit (ring fills, rays lengthen), pin holding or dropped (head stays or tips), second tap (preview line appears), par and under par (score tag), fell apart (pieces separate), streak (number changes). The game is fully playable muted, and sound is off until the first tap anyway.
- **Mute** is one tap, at least 44 px, shows its state by shape and by text (`aria-pressed`, "Sound on" / "Muted"), and is remembered.
- **Reduced sound** (`setReducedSound(true)`): keeps tap, snip click, lamp notes, pin sounds and short versions of chord, par, flourish and confetti; removes rustle body, flutter, fresh sheet and streak. Offer it as a setting. Suggested default: on when `prefers-reduced-motion: reduce` is set, since both express a wish for less going on.
- **No startle.** No single cue peaks above −4.8 dBFS before the master; the longest sound is 2.2 s and happens once per perfect flake; nothing loops; there is no sound on page load, on hover or on scroll.
- **Hearing comfort.** At most 14 % of any cue's energy is above 6 kHz; there are no sustained pure tones above 2.1 kHz; "failure" sounds stay in the consonant scale.
- **Screen readers.** Cues are short and do not overlap speech for long; announce state changes in text (`aria-live`) independently of the sound. Consider muting cues while a screen reader is speaking if testing shows a clash.
- **Photosensitivity and vestibular.** Not applicable to audio; haptics stay under 25 ms per pulse.

## 9. Not verified — a person must listen

1. **Does `snip` read as scissors?** The slide-then-click shape is measured; whether it sounds like brass blades or like a hi-hat is not. Compare the four variants and 2 against 12 layers.
2. **Does the music box sound like a music box?** The partials are a real tine's; the charm is unheard. Check C5 and D5 on a real phone: they lose 3.6–4.5 dB in the phone model and may sound thin or dull next to C6.
3. **Is `confetti` funny?** The sagging last note is the joke. It may read as sad, or as nothing.
4. Balance between cues was set with a loudness proxy. Expect to move individual trims (the `TRIM` table at the top of `snip-audio.js`) by a few dB after listening.
5. Not run on a physical phone, in Safari or iOS (unlock behaviour, the silent switch), or inside a Devvit web view. `IntersectionObserver` was confirmed in a top-level page only, not inside Reddit's iframe.
6. The fonts on the soundboard are system fallbacks; Fraunces, Atkinson Hyperlegible and Caveat are named first in the stacks and will be used when the build bundles them.

## 10. Re-running the checks

```
node render-check.mjs                      # measure every cue, rewrite render-results.md / .json, exit 1 on failure
node render-check.mjs --live               # real-time engine checks, rewrite live-results.md
node render-check.mjs --serve 8080         # then open http://127.0.0.1:8080/soundboard.html
node render-check.mjs --screenshot out.png --size 390x844
```

Needs Node 22+ and Chrome (`CHROME=/path/to/chrome` if it is not in the default macOS location). It uses a loopback server only because ES modules do not load from `file://`; nothing leaves the machine.
