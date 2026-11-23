# SNIP solver

Offline par solver, daily generator and player-flake deriver. Plain Node (24), ES modules, no
dependencies. Geometry is imported from `../assets/materials/flake-geometry.js` and is the only
judge of "solved"; nothing here copies or changes it.

```
node solver/measure.mjs              search-space table and evaluation costs
node solver/generate.mjs             7 weeks of dailies -> solver/out/dailies.json (+ monday-01.json); about 20 minutes
node solver/generate.mjs --weeks 2 --seed 7
node solver/generate.mjs --monday    only the first Monday -> solver/out/monday-01.json
node solver/test.mjs                 all tests (re-proves every daily; a few minutes)
node solver/test.mjs --quick         skips re-proving the non-par folds
node solver/bench.mjs                proof cost per fold on the generated queue
```

| File | What it is |
|---|---|
| `lib.mjs` | Candidate snips per fold, a small planar arrangement of the wedge, the face test, and the bridge to the real geometry (`findOrder`, `realSolved`). |
| `par.mjs` | `solvePar({fold, lamps, pins}, {maxPar, timeLimitMs, known, countSolutions})` and `solveFolds`. |
| `kit.mjs` | Seeded random numbers, lamp places, pin pool, guard pins by counter-example, `trimSolution`. |
| `generate.mjs` | `makePuzzle(weekday, seed, opts)`, `buildQueue(opts)`, the weekly ramp, the CLI. |
| `derive.mjs` | `derivePuzzles(foldId, snips, seed, {budgetMs})`: three puzzles from a finished flake. No I/O, fit for a server request. |
| `measure.mjs`, `bench.mjs`, `test.mjs` | Measurements and tests. |

## Definitions (shared with client and server)

- **Solved** is exactly `evaluate(unfold(applySnips(fold, snips)), lamps, pins).solved` with the
  default clearances. **A lamp is lit only through an enclosed hole**: uncovered, no paper within
  its clearance, and paper all the way round. A lamp in a notch of the outline, or outside it, is
  uncovered but not lit. (`evaluate(..., {allowOpen: true})` is the old loose reading; nothing here
  uses it. The queue made under it is kept as `out/dailies-open-rule.json` for reference.)
- **A snip** is an unordered pair of distinct lattice ids of the chosen fold. Every committed snip
  counts towards the score, whatever it did.
- **Par on a fold** is the fewest snips, in some order, that the real geometry calls solved.
  **Puzzle par** is the minimum over the folds offered. An illegal fold (`foldConflicts`) has no par.

## How par is proven

`applySnips` keeps the largest piece after every snip, so the order of snips can change the
result (it does for 1 to 3% of random pairs, see `measure.mjs`). What order cannot change: the
piece left at the end is one face of the arrangement of all the snips inside the wedge, and the
pins say which face. Everything else in the wedge is gone, and a lamp is in a hole exactly when
the gone region around it does not reach the rim along a stretch of positive length (copies of a
removed region only ever join their own mirror images across a fold line, so the wedge tells the
whole story). So the search runs over *sets* of snips, tests the face that holds the pins, and
asks the real geometry for an order only when that face passes.

Pruning, all of it sound:

1. The wedge is convex, so a straight line from a point that must stay paper (a pin, or a point
   within its clearance) to a point that must go (a lamp, or a point within its clearance) has to
   be touched by some snip. So does a straight line from a must-go point to any point of the rim:
   otherwise the gap around the lamp runs out to the edge and it is a notch, not a hole. These
   lines are hitting-set constraints; the search branches on the smallest unhit one, and a set of
   constraints sharing no snip gives a lower bound (also used before the search starts).
2. Paper only shrinks. A pin that has dropped, a face that no longer touches the fold lines (the
   flake would be in pieces), or a lamp already uncovered into a region that reaches the rim (more
   cutting only widens that region, so it can never become a hole) ends the branch.
3. If every line is hit and a lamp is still covered (paper reaches it round a slit end), a bent
   path inside the face is the constraint; failing that, every remaining snip is tried.

Iterative deepening on the snip count makes the first solution found the minimum. A result with
`proven: false` means the time limit hit; then `par` is the length of the `known` solution if one
was supplied (the "par <= N (maker's)" case).

## Output: `out/dailies.json`

```
{ id, weekday, sheet, lamps: [[x, y]], pins: [[x, y]],
  folds: [{ id, par | null, role: 'par' | 'decoy' | 'trap', legal, unsolvable?, parAtLeast? }],
  fixedFold: id | null, ghosts, par, solution: { fold, snips: [[idA, idB]] },
  features: { ... }, proven: true, seed }
```

- Coordinates are sheet units, rounded to 4 decimals before anything was solved.
- `decoy`: par + 1 or par + 2, proven. `trap`: proven to have no solution within par + 2
  (`parAtLeast`), or none at all (`unsolvable`), or illegal (`legal: false`).
- Square days offer three folds; round days offer two (there are only two round folds).
- `features.solutionSetsAtPar` counts distinct snip sets at par on the par fold (300 = "300 or more").
  The queue picks Monday from the most forgiving candidates and Saturday from the least.
- `features.holesInSolution` is the number of holes in the flake the stored solution makes.

## How a daily is made

1. **Holes.** A design is a few hole-making motifs on one fold: a tip cut (1 snip, the centre
   hole; not on Half), a V-notch on a fold line (2 snips, unfolds to a diamond or kite), a closed
   triangle or a three-snip notch (3). Each fallen piece must be walled in, compact, and clear of
   the others, so the stored solution makes several separate holes.
2. **Lamps** go inside those holes (one spot per hole, then some of its mirror copies).
3. **Guard pins** by counter-example: while the solver finds a cheaper way (usually one big hole
   that swallows several lamps, or the middle cut out), a pin goes on paper that way destroys.
   When fewer snips is proven impossible, the designed count is par on that fold.
4. **Other folds.** A fold with more mirrors that ties or wins gets one "clash" pin (it would lay
   a lamp on a pin: illegal). A fold with fewer mirrors has to be searched: par + 1 or + 2 makes it
   the decoy, proven dearer makes it a trap, and a proof that runs out of time rejects the puzzle.
5. The designed fold must be the only fold at par. It rotates through the week so the right tile
   is not always the same one.

## `derive.mjs`

`derivePuzzles(foldId, snips, seed, {budgetMs})` returns `{ puzzles, reason, message }`. Lamps
come only from enclosed holes of the maker's flake. `reason` is `null` when there are puzzles,
else `'no-holes'` ("No holes to light": only edge trims), `'no-room'` (holes too small for a
lamp) or `'fell-apart'`. Each puzzle has `par` and `proven: true`, or `proven: false` with
`parUpper` (the maker's own count) when the proof ran out of its time share.
