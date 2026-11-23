# SNIP paper materials

Cut paper drawn entirely in code. No dependencies, no downloads, no images.

| File | What it is |
|---|---|
| `flake-geometry.js` | Folds, lattice, snip splitting, unfolding, goal evaluation. Browser + Node. Self-test built in. |
| `paper-render.js` | Paper, board, lamps, pins, offcuts, scissors. Canvas 2D and SVG from one display list. |
| `flake-fixtures.js` | 14 finished flakes (fold + snips; lamps and pins placed deterministically). |
| `export-flakes.mjs` | Node script that writes `../flakes/*.svg`, `manifest.json` and refreshes the sheet's snapshot. |
| `materials-sheet.html` | Live reference page: swatches, folds, lamp/pin states, crease strip, interactive snip panel. |
| `package.json` | Only sets `"type": "module"` so `node flake-geometry.js` works on any Node >= 14. |

```
node flake-geometry.js --test     # 143 checks incl. 1,500 fuzzed snip sequences
node export-flakes.mjs            # 14 flakes + 5 wedges + contact sheet + manifest
node export-flakes.mjs --embed    # same, and refresh the file:// snapshot in materials-sheet.html
node export-flakes.mjs --check    # validate fixtures only
```

`materials-sheet.html` imports the real modules when served over http(s). Opened from disk
(`file://`) browsers block module imports, so it falls back to a snapshot embedded in the page;
**re-run `--embed` after editing a module** or the file:// view will be stale (the header says
which source is in use).

## Coordinates

- **Sheet units.** Origin at the sheet centre, x right, **y down**. Square sheet = `[-1,1]²`.
  Round sheet = unit disc, polygonised as a regular **72-gon** (vertex every 5°).
- Angles run from +x towards +y (clockwise on screen).
- Polygons are arrays of `[x, y]`. Outer rings have positive shoelace area, holes negative.
- A **view** `{cx, cy, scale, rotation, toPx, toSheet}` maps sheet units to CSS pixels.
  The canvas context may be pre-scaled by `devicePixelRatio`; the renderer reads the scale back.
- Light comes from the top-left everywhere.

Why a 72-gon: the spec says "round", and the silhouette is what separates the two sheet
families. A true disc puts arcs into every boolean; a hexagon makes the Sixth wedge a plain
triangle. A 72-gon looks like a circle, is invariant under D3 and D6, has a vertex on every
mirror line and rim tick, and keeps all cutting on straight segments.

## Geometry API (`flake-geometry.js`)

| Export | Notes |
|---|---|
| `FOLDS`, `getFold(id)` | `half`, `quarter`, `eighth`, `sixth`, `twelfth`. |
| `fold.wedge` | Fundamental domain polygon. `fold.layers`, `fold.mirrors`, `fold.wedgeAngle`, `fold.a0`. |
| `fold.sectors[j]` | `{matrix, mirrored, stages[]}`. `matrix` maps the wedge onto sector j of the sheet. `stages[k]` is where that sector sits after k fold steps (`stages[last]` is identity). |
| `fold.steps[k]` | `{angle, dir, normal, crease:{a,b}, moves:[sector…], layersBefore, layersAfter}`. Points with `normal·p > 0` are the side that moves. |
| `fold.creases` | Rays left in the unfolded sheet: `{a, b, angle, step, type:'valley'|'mountain'}`. Type is physically derived (a valley fold made on face-down paper reads as a mountain). |
| `lattice(fold)` | `[{id, x, y, kind}]`, kind = `tip|fold|rim|corner|interior`. Ids are stable: `g{i}_{j}` (square, grid index) or `p{ring}_{j}` (round). Sizes: 45 / 25 / 28 / 28 / 19. |
| `nearestLatticePoint(fold, p)` | Tap snapping. |
| `applySnips(fold, snips)` | `snips = [[idA, idB], …]`. Returns `{polys:[{outer,holes}], slits, offcuts:[{snip,outer,holes,area}], log:[{effect:'cut'|'slit'|'none'|'invalid'}], area}`. |
| `unfold(fold, wedge)` | `{polygons:[{outer,holes}], slits, creases, pieces, connected, area}`. |
| `evaluate(flake, lamps, pins, {lampClearance, pinClearance})` | Per-lamp `{lit, covered, margin, through:'hole'|'open'}`, per-pin `{holding, margin}`, `connected`, `solved`. Defaults 0.05 / 0.035. |
| `mapToWedge(fold, p)` | `{x, y, sector, mirrored}` for ghost markers. `wedgeToSheet` is the inverse (all copies). |
| `foldConflicts(fold, lamps, pins)` | Lamp copies landing on pins (illegal fold) and lamp stacks (cheap fold). |
| `stageMatrix(fold, sector, progress)` | Affine for fold/unfold animation; fractional progress tilts the flap about its crease. |
| `edgeKind(fold, a, b)` | `fold | rim | cut` for a wedge edge. |
| `cutAndUnfold(fold, snips, lamps, pins)` | All of the above in one call. |

**Snip rule as implemented.** A snip is a straight slit through every layer. After each snip the
planar arrangement of paper edge + all slits is rebuilt; if it has more than one paper face, the
**largest is kept** and the rest fall as offcuts (tie: the piece nearer the centre). A V-notch is
two snips: the first is a slit, the second frees the triangle.

**A lamp is lit** when it shines through a hole: no paper within the clearance of its centre, and
paper all the way round it. `through` tells an enclosed hole from an open notch; a lamp in the
open is uncovered but not lit (changed 14 Nov 2026: trimming the sheet's edge was solving
puzzles). `evaluate(..., {allowOpen: true})` gives the old loose reading.

### Limits of the splitter

- Straight segments only; no curves, no freehand.
- Floating point with a vertex-merge tolerance of `1e-7` units. Features thinner than that
  collapse. Lattice snips never get close; arbitrary raw points could.
- A snip lying exactly along a fold edge or the rim is a no-op (it does not separate layers).
- Pieces touching at a single point count as separate (so a flake held by a point is "fell apart").
- O(n²) segment intersection per snip, and the wedge is re-arranged from scratch each snip.
  Measured 0.18 ms for a 6-snip twelfth including unfold + evaluate; fine for tens of snips,
  not meant for hundreds.
- Unfold welding relies on mirror copies being exact mirror images; do not feed it polygons
  that were not produced by `applySnips` on the same fold.
- Not verified against an independent clipping library. Confidence comes from the 143-check
  self-test, which includes area-conservation fuzzing (300 random 7-snip sequences per fold).

## Render API (`paper-render.js`)

```js
import { renderFlake, flakeSVG } from './paper-render.js';
const scene = renderFlake(ctx, { fold: 'eighth', snips, sheetColour: 'poppy', lamps, pins, seed: 31, state: 'unfolded' });
// scene.view, scene.flake, scene.evaluation; in 'folded' state also scene.lattice (pixel positions) and scene.ghosts
```

`renderFlake` options: `state: 'folded' | 'unfolded'`, `width`, `height`, `padding`, `rotation`,
`view`, `board` (default true), `grid` (cutting-mat rules, px), `creases`, `creaseStrength`,
`texture`, `ghosts`, `lattice: true | {selected, hover}`, `lampRadius`, `pinRadius`, `clearance`,
and pre-computed `wedge` / `flake` to skip geometry.

Other exports: `buildFlakeScene`, `paintScene`, `sceneToSVG`, `flakeSVG`, `makeView`, `makeTile`,
`boardNodes`/`drawBoard`, `paperNodes`/`drawPaper`, `lampNodes`/`drawLamp` (`lit|dim|covered`),
`lampSpillNodes`, `pinNodes`/`drawPin` (`holding|dropped|ghost`), `offcutNodes`/`drawOffcut`,
`scissorsNodes`/`drawScissors`, `latticeNodes`/`drawLattice`, `previewNodes`, `TOKENS`, `SHEETS`,
`SIZES`, `SVG_FILTER_DEFS`, `svgFilterDefs({prefix, seed})`.

**Static SVG.** `SVG_FILTER_DEFS` is a string to drop inside `<defs>`. `filter="url(#snip-paper)"`
on any flat-coloured shape gives grain, mottle, fibre streaks, a lit/shaded cut edge and a contact
shadow. Also `#snip-grain`, `#snip-fibres` (pattern), `#snip-board`, `#snip-shadow`, `#snip-lift`,
`#snip-lamp-glow`. Tuned for 1 user unit ≈ 1 CSS px.

### How the look is built

1. Board: flat `#1B2330`, grain + dust tile. No gradient.
2. Lamps on the board (lit: glow, tapered rays, hollow ring; otherwise dim ring).
3. Three shadow passes: soft ambient, tight contact, and a longer one clipped to bands around
   mountain creases, where the sheet stands proud.
4. Paper fill, then clipped to the paper: fibre tile, per-sector facet tone, crease bands and
   lines (valley dark, mountain light), slits, covered-lamp bloom, lit-lamp spill (screen blend),
   and a two-stroke edge bevel.
5. A hairline of lighter paper core on the cut edge.
6. Pins.

Folded view: stack shadow, under-layers fanned towards the open rim (alternating white-backed
edges), a rolled spine on folded edges, the top layer with pencil ghosts and optional lattice.

## Performance

Approach: one pre-rendered 256-unit texture tile per seed (grain + mottle in an `ImageData`
pass, 64 fibres stroked on top, wrap-around), cached, applied as a repeating pattern clipped to
the paper. The tile is neutral black/white-with-alpha, so all seven colours share it.

Measured in headless Chrome on a desktop Mac, software raster, 360 CSS px at DPR 2 (720 px
backing store), 12-layer flake:

| | ms |
|---|---|
| first render (builds the tile) | 36 |
| unfolded flake | 12.2 |
| folded wedge | 3.4 |
| display list only | 0.22 |
| geometry (snips → flake → evaluate) | 0.18 |
| blit of a cached sprite | 0.17 |

**Not measured on a phone.** Expect 3–5× on mid-range Android, i.e. too slow to redraw every
frame. Render once into an offscreen canvas when the snips change and blit that; animate the
sprite, not the scene. The three blurred shadow passes are the bulk of the cost; `shadow: false`
or `texture: false` are the levers.

## Known limits

- `renderFlake` draws the two end states only. Fold-by-fold animation data is in the geometry
  (`steps`, `sectors[].stages`, `stageMatrix`) but there is no in-between renderer here.
- Under-layers in the folded view are offset copies of the top layer; they do not show the
  true alternating mirror images, and nothing peeks on edges facing the tip.
- Crease shading is a 2D approximation (facet tone + soft bands), not a lit height field.
- SVG grain comes from `feTurbulence`, canvas grain from the tile: same fibres, slightly
  different noise. SVG colours are written as hex + opacity for tool compatibility, but
  `mix-blend-mode` (lamp light on paper) is ignored by some editors.
- Fonts on the sheet fall back to system faces; Fraunces / Atkinson Hyperlegible / Caveat are
  not bundled here.
- Two fixtures (`marigold-twelfth-gear`, `lilac-quarter-scallop`) carry a single lamp because
  their other holes are narrower than the lamp clearance.
- Maker handles (`u/sample_maker_NN`) are placeholders.
