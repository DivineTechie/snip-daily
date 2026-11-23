/**
 * SNIP — flake-fixtures.js
 * Fourteen finished flakes (two per sheet colour, all five folds) used by
 * export-flakes.mjs and materials-sheet.html. Each is only a fold + a list of
 * snips on the snapped lattice; lamps and pins are then placed deterministically
 * (lamps in holes, pins on paper) so every fixture is a solved board.
 *
 * Maker handles are placeholders and obviously fictional.
 */

import { applySnips, unfold, evaluate, flakeContains, flakeEdgeDistance, ringCentroid } from './flake-geometry.js';

/** V-notch: two snips meeting at an apex. */
const V = (a, apex, b) => [[a, apex], [apex, b]];
/** Closed triangle: three snips. */
const tri = (a, b, c) => [[a, b], [b, c], [c, a]];

const DESIGNS = [
  { name: 'oat-half-lantern', fold: 'half', sheet: 'oat', seed: 11, lamps: 3, pins: 3,
    snips: [...V('g0_-1', 'g1_0', 'g0_1'), ...V('g0_-3', 'g2_-2', 'g0_-2'), ...V('g0_3', 'g2_2', 'g0_2'), ['g4_-2', 'g2_-4'], ['g4_2', 'g2_4'], ...V('g4_-1', 'g3_0', 'g4_1')] },
  { name: 'oat-sixth-daisy', fold: 'sixth', sheet: 'oat', seed: 12, lamps: 4, pins: 3,
    snips: [...tri('p2_1', 'p4_1', 'p4_3'), ['p5_0', 'p6_1'], ['p5_5', 'p6_5'], ['p1_0', 'p1_1']] },
  { name: 'marigold-quarter-window', fold: 'quarter', sheet: 'marigold', seed: 21, lamps: 4, pins: 3,
    snips: [['g1_0', 'g0_1'], ...V('g2_0', 'g3_1', 'g3_0'), ...V('g0_2', 'g1_3', 'g0_3'), ...tri('g2_2', 'g3_2', 'g2_3'), ['g4_3', 'g3_4']] },
  { name: 'marigold-twelfth-gear', fold: 'twelfth', sheet: 'marigold', seed: 22, lamps: 5, pins: 3,
    snips: [...tri('p3_1', 'p5_1', 'p5_2'), ['p2_0', 'p2_1'], ['p5_0', 'p6_1'], ['p5_3', 'p6_2']] },
  { name: 'poppy-eighth-compass', fold: 'eighth', sheet: 'poppy', seed: 31, lamps: 5, pins: 4,
    snips: [['g1_0', 'g1_1'], ...V('g2_0', 'g3_1', 'g4_0'), ...V('g3_3', 'g5_3', 'g5_5')] },
  { name: 'poppy-half-mask', fold: 'half', sheet: 'poppy', seed: 32, lamps: 3, pins: 3,
    snips: [['g4_-1', 'g1_-4'], ['g4_2', 'g2_4'], ...tri('g1_-1', 'g3_-1', 'g2_0'), ...V('g0_0', 'g1_1', 'g0_2'), ['g0_3', 'g1_4']] },
  { name: 'sage-eighth-tile', fold: 'eighth', sheet: 'sage', seed: 41, lamps: 4, pins: 4,
    snips: [['g5_5', 'g6_4'], ['g5_0', 'g6_1'], ...tri('g2_1', 'g4_1', 'g4_3'), ['g1_0', 'g1_1']] },
  { name: 'sage-sixth-fern', fold: 'sixth', sheet: 'sage', seed: 42, lamps: 4, pins: 3,
    snips: [['p1_0', 'p1_1'], ...V('p2_0', 'p3_1', 'p4_0'), ...V('p2_2', 'p3_2', 'p4_4'), ...V('p6_2', 'p4_2', 'p6_4')] },
  { name: 'sky-quarter-kite', fold: 'quarter', sheet: 'sky', seed: 51, lamps: 4, pins: 3,
    snips: [['g4_2', 'g2_4'], ...V('g1_0', 'g2_1', 'g3_0'), ...V('g0_1', 'g1_2', 'g0_3'), ...tri('g2_2', 'g3_2', 'g2_3')] },
  { name: 'sky-twelfth-rosette', fold: 'twelfth', sheet: 'sky', seed: 52, lamps: 5, pins: 3,
    snips: [['p1_0', 'p1_1'], ...V('p2_0', 'p3_1', 'p4_0'), ...V('p4_2', 'p5_2', 'p6_3'), ['p5_0', 'p6_1']] },
  { name: 'blush-eighth-star', fold: 'eighth', sheet: 'blush', seed: 61, lamps: 4, pins: 3,
    snips: [['g6_2', 'g3_3'], ...V('g3_0', 'g4_1', 'g5_0'), ...V('g1_1', 'g2_1', 'g2_2'), ['g5_1', 'g4_2']] },
  { name: 'blush-twelfth-sunburst', fold: 'twelfth', sheet: 'blush', seed: 62, lamps: 4, pins: 3,
    snips: [['p6_1', 'p3_2'], ...V('p2_0', 'p3_1', 'p4_0'), ['p1_0', 'p1_1']] },
  { name: 'lilac-sixth-trefoil', fold: 'sixth', sheet: 'lilac', seed: 71, lamps: 4, pins: 3,
    snips: [['p6_1', 'p4_4'], ...V('p3_0', 'p4_1', 'p5_0'), ['p1_0', 'p1_1'], ...V('p2_2', 'p3_2', 'p3_3')] },
  { name: 'lilac-quarter-scallop', fold: 'quarter', sheet: 'lilac', seed: 72, lamps: 3, pins: 4,
    snips: [...V('g4_1', 'g3_2', 'g4_3'), ...V('g1_4', 'g2_3', 'g3_4'), ['g2_0', 'g0_2'], ['g3_1', 'g2_1']] },
];

function rng(seed) {
  let a = seed | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Spread k picks over candidates (farthest-point sampling), starting from `first`. */
function spread(cands, k, first, keepAway = []) {
  if (!cands.length || k <= 0) return [];
  const picks = [cands[first % cands.length]];
  while (picks.length < k && picks.length < cands.length) {
    let best = null, bd = -1;
    for (const c of cands) {
      let d = Infinity;
      for (const p of picks.concat(keepAway)) d = Math.min(d, Math.hypot(c[0] - p[0], c[1] - p[1]));
      if (d > bd) { bd = d; best = c; }
    }
    if (bd < 1e-6) break;
    picks.push(best);
  }
  return picks;
}

/**
 * Deterministically place `lampCount` lamps in holes and `pinCount` pins on paper.
 * Returns {lamps: [[x, y]], pins: [[x, y]]} in sheet units, rounded to 4 decimals.
 */
export function placeGoals(flake, lampCount, pinCount, seed = 1) {
  const r = rng(seed);
  const round = (p) => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
  const holeCands = [];
  for (const poly of flake.polygons) for (const h of poly.holes) {
    const c = ringCentroid(h);
    if (!flakeContains(flake, c) && flakeEdgeDistance(flake, c) >= 0.075) holeCands.push(round(c));
  }
  holeCands.sort((p, q) => Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0]) || Math.hypot(...p) - Math.hypot(...q));
  const lamps = spread(holeCands, lampCount, Math.floor(r() * 997));
  const pinCands = [];
  for (let y = -0.96; y <= 0.961; y += 0.06) for (let x = -0.96; x <= 0.961; x += 0.06) {
    const p = round([x + 0.017, y + 0.011]);
    if (!flakeContains(flake, p) || flakeEdgeDistance(flake, p) < 0.09) continue;
    if (lamps.some((l) => Math.hypot(l[0] - p[0], l[1] - p[1]) < 0.24)) continue;
    pinCands.push(p);
  }
  const pins = spread(pinCands, pinCount, Math.floor(r() * 9973), lamps);
  return { lamps, pins };
}

let cache = null;

/**
 * [{name, fold, sheet, seed, snips, lamps, pins, maker, solved}]
 * Lamps and pins are sheet coordinates. `maker` is a fictional sample handle.
 */
export function getFixtures() {
  if (cache) return cache;
  cache = DESIGNS.map((d, i) => {
    const wedge = applySnips(d.fold, d.snips);
    const flake = unfold(d.fold, wedge);
    const goals = placeGoals(flake, d.lamps, d.pins, d.seed);
    const ev = evaluate(flake, goals.lamps, goals.pins);
    return {
      name: d.name, fold: d.fold, sheet: d.sheet, seed: d.seed, snips: d.snips,
      lamps: goals.lamps, pins: goals.pins, snipCount: d.snips.length,
      maker: `u/sample_maker_${String(i + 1).padStart(2, '0')}`,
      solved: ev.solved, connected: flake.connected, log: wedge.log.map((l) => l.effect),
    };
  });
  return cache;
}

export const FIXTURE_DESIGNS = DESIGNS;
