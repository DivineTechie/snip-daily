/**
 * SNIP solver — derive.mjs
 * A finished player flake -> up to three puzzles ("leave your trap").
 *
 *   derivePuzzles(foldId, snips, seed, {budgetMs = 6000})
 *     -> { puzzles: [...], reason: null | 'fell-apart' | 'no-holes' | 'no-room', message }
 *
 *   puzzles[i] = {version, fold, sheet, lamps, pins, par, proven, parUpper, solution, makerSnips, features, ms}
 *
 * A lamp is lit only through an enclosed hole, so lamps are taken only from the holes of the
 * maker's flake (never from notches in its outline). Each version uses different holes, copies
 * and tightness, then places guard pins on the maker's paper until a cheaper way is proven
 * impossible. The puzzle is played on the maker's fold.
 *
 *   proven: true   par is the proven minimum; `solution` has exactly par snips.
 *   proven: false  the proof ran out of time; show "par <= parUpper (maker's)". `solution` is
 *                  the shortest part of the maker's own snips that solves it (parUpper snips).
 *
 * When there is nothing to make a puzzle from, `puzzles` is empty and `reason` says why:
 *   'fell-apart'  the flake is in pieces;
 *   'no-holes'    the flake has no enclosed hole (only edge trims): "no holes to light";
 *   'no-room'     it has holes, but none leaves room for a lamp.
 * Pure functions, no I/O: usable in a server request as well as offline.
 */

import { getFold, applySnips, unfold, evaluate, DEFAULT_CLEARANCE } from '../assets/materials/flake-geometry.js';
import { solvePar } from './par.mjs';
import { rng, dist, lampPlaces, pinPool, guardPins, trimSolution, MARGIN } from './kit.mjs';

const VERSIONS = [
  { spots: 2, copies: 2, tight: false, minPins: 1, maxPins: 4, cap: 4 },
  { spots: 3, copies: 2, tight: false, minPins: 2, maxPins: 5, cap: 5 },
  { spots: 4, copies: 1, tight: true, minPins: 2, maxPins: 5, cap: 5 },
];

const MESSAGES = {
  'fell-apart': 'This flake fell apart, so it cannot become a puzzle.',
  'no-holes': 'No holes to light: this flake has no enclosed hole for a lamp to shine through.',
  'no-room': 'The holes in this flake are too small for a lamp.',
};

export function derivePuzzles(foldId, snips, seed = 1, opts = {}) {
  const budgetMs = opts.budgetMs ?? 6000;
  const none = (reason) => ({ puzzles: [], reason, message: MESSAGES[reason] });
  const fold = getFold(foldId);
  const wedge = applySnips(fold, snips);
  const flake = unfold(fold, wedge);
  if (!flake.connected) return none('fell-apart');
  const holes = flake.polygons.reduce((n, p) => n + p.holes.length, 0);
  if (!holes) return none('no-holes');
  const places = lampPlaces(fold, wedge, flake).filter((list) => list.length);
  if (!places.length) return none('no-room');
  const need = DEFAULT_CLEARANCE.lamp + MARGIN;
  const puzzles = [];

  VERSIONS.forEach((V, version) => {
    const t0 = performance.now();
    const share = budgetMs / VERSIONS.length;
    const r = rng((seed | 0) * 31 + version * 977 + 5);
    // lamps, in holes only
    const chosen = r.shuffle(places).slice(0, Math.min(V.spots, places.length));
    const lamps = [];
    for (const list of chosen) {
      const tightOnes = list.filter((s) => s.margin < need + 0.03), roomy = list.slice(0, Math.max(1, Math.ceil(list.length * 0.3)));
      const spot = r.pick(V.tight && tightOnes.length ? tightOnes : roomy);
      let got = 0;
      for (const c of r.shuffle(spot.copies)) {
        if (got >= V.copies || lamps.length >= 6) break;
        if (lamps.some((l) => dist(l, c) < 0.16)) continue;
        lamps.push(c); got++;
      }
    }
    if (!lamps.length) return;
    if (evaluate(flake, lamps, []).lamps.some((l) => !l.lit || l.margin < need - 1e-4)) return;

    // the maker's own snips, cut down to the ones these lamps need: the first upper bound
    const bare = trimSolution(fold, snips, lamps, []);
    if (!bare) return;
    const pool = pinPool(fold, flake, lamps, r, 300);
    if (!pool.length) return;

    // guard pins: aim for the maker's count (capped), settle for less if the time share runs out
    let pins = null, floor = 0;
    for (let target = Math.min(bare.length, V.cap); target >= 1 && !pins; target--) {
      const left = share * 0.6 - (performance.now() - t0);
      if (left <= 50) break;
      const g = guardPins(fold, lamps, pool, target, r, { maxPins: V.maxPins, minPins: V.minPins, timeLimitMs: left, prefer: V.tight ? 'tight' : 'deep' });
      if (g) { pins = g.pins; floor = target; }
    }
    if (!pins) pins = r.shuffle(pool).slice(0, 2).map((c) => c.p);

    const known = trimSolution(fold, snips, lamps, pins);
    if (!known) return;
    const res = solvePar({ fold, lamps, pins }, { maxPar: known.length, timeLimitMs: Math.max(200, share - (performance.now() - t0)), known });
    const proven = res.proven && res.par != null;
    puzzles.push({
      version, fold: fold.id, sheet: fold.sheet, lamps, pins,
      par: proven ? res.par : null,
      proven,
      parUpper: known.length,
      solution: { fold: fold.id, snips: proven ? res.solution : known },
      makerSnips: snips.length,
      features: { lamps: lamps.length, pins: pins.length, holesInFlake: holes, provenAtLeast: Math.max(floor, res.lowerBound === Infinity ? 0 : res.lowerBound || 0), nodes: res.nodes },
      ms: +(performance.now() - t0).toFixed(1),
    });
  });
  if (!puzzles.length) return none('no-room');
  return { puzzles, reason: null, message: null };
}
