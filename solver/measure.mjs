#!/usr/bin/env node
/**
 * SNIP solver — measure.mjs
 * How big is the search, and what does one evaluation cost?
 *
 *   node solver/measure.mjs
 *
 * Prints, per fold: lattice size, all snips, snips that can do something (pairs lying along
 * the wedge edge are no-ops and are dropped after checking that with the real geometry),
 * what a single snip does on a fresh wedge, the cost of applySnips + unfold + evaluate, the
 * cost of one solver node, how many snip SETS exist at each size, and how often the order of
 * two snips changes the result.
 */

import { FOLDS, applySnips, unfold, evaluate } from '../assets/materials/flake-geometry.js';
import { prepFold, arrange } from './lib.mjs';

const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const choose = (n, k) => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return r; };
const fmt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'e9' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'e6' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'e3' : String(Math.round(n)));
const dur = (s) => (s < 1 ? (s * 1000).toFixed(0) + ' ms' : s < 120 ? s.toFixed(1) + ' s' : s < 7200 ? (s / 60).toFixed(0) + ' min' : s < 172800 ? (s / 3600).toFixed(0) + ' h' : (s / 86400).toFixed(0) + ' d');

const rows = [];
for (const fold of FOLDS) {
  const P = prepFold(fold);
  const N = fold.lattice.length, all = (N * (N - 1)) / 2;

  // no-ops really are no-ops, alone and as the second snip after a random first one
  const r = rng(11 + N);
  let noopBad = 0;
  for (const c of P.noops) {
    if (applySnips(fold, [[c.a, c.b]]).log[0].effect !== 'none') noopBad++;
    const o = P.cands[Math.floor(r() * P.cands.length)];
    const w1 = applySnips(fold, [[o.a, o.b]]), w2 = applySnips(fold, [[o.a, o.b], [c.a, c.b]]);
    if (Math.abs(w1.area - w2.area) > 1e-9 || w1.slits.length !== w2.slits.length) noopBad++;
  }

  // what one snip does on a fresh wedge
  const eff = { cut: 0, slit: 0, none: 0 };
  for (const c of P.cands) eff[applySnips(fold, [[c.a, c.b]]).log[0].effect]++;

  // cost of the real pipeline at 1..6 snips
  const lamps = [[0.31, 0.17], [0.62, 0.4]], pins = [[0.44, 0.09], [0.2, 0.52]];
  const seqs = [];
  for (let i = 0; i < 400; i++) { const s = []; for (let k = 0; k < 6; k++) { const c = P.cands[Math.floor(r() * P.cands.length)]; s.push([c.a, c.b]); } seqs.push(s); }
  const cost = [];
  for (const k of [1, 3, 6]) {
    const t = performance.now();
    for (let rep = 0; rep < 3; rep++) for (const s of seqs) { const w = applySnips(fold, s.slice(0, k)); evaluate(unfold(fold, w), lamps, pins); }
    cost.push((performance.now() - t) / (3 * seqs.length));
  }
  // cost of one solver node (arrangement + face lookup + face edges)
  const sets = seqs.map((s) => s.slice(0, 3).map((x) => P.candIndex.get(x[0] + '|' + x[1])));
  let t = performance.now();
  for (let rep = 0; rep < 10; rep++) for (const s of sets) { const A = arrange(P, s); const f = A.faceOf([lamps[0][0] * 0.6, lamps[0][1] * 0.3 + 0.01]); if (f >= 0) A.face(f); }
  const nodeCost = (performance.now() - t) / (10 * sets.length);

  // does order matter? pairs of snips whose two orders leave different paper
  let orderDiff = 0, pairs = 0;
  for (let i = 0; i < 3000; i++) {
    const a = P.cands[Math.floor(r() * P.cands.length)], b = P.cands[Math.floor(r() * P.cands.length)];
    if (a === b) continue;
    pairs++;
    const w1 = applySnips(fold, [[a.a, a.b], [b.a, b.b]]), w2 = applySnips(fold, [[b.a, b.b], [a.a, a.b]]);
    if (Math.abs(w1.area - w2.area) > 1e-9) orderDiff++;
  }

  rows.push({ id: fold.id, N, all, cands: P.cands.length, noops: P.noops.length, noopBad, eff, cost, nodeCost, orderDiff, pairs, P });
}

console.log('SNIP search space, per fold\n');
console.log('fold     lattice  snips  usable  no-op (checked)  one snip alone: cut / slit / none   two-snip orders that differ');
for (const x of rows) {
  console.log(`${x.id.padEnd(8)} ${String(x.N).padStart(6)} ${String(x.all).padStart(6)} ${String(x.cands).padStart(7)}  ${String(x.noops).padStart(4)} (${x.noopBad} wrong)     ${String(x.eff.cut).padStart(5)} / ${String(x.eff.slit).padStart(4)} / ${String(x.eff.none).padStart(3)}                  ${x.orderDiff} of ${x.pairs} (${((100 * x.orderDiff) / x.pairs).toFixed(1)}%)`);
}
console.log('\nCost of one evaluation (ms)');
console.log('fold     applySnips+unfold+evaluate at 1 / 3 / 6 snips     one solver node (3 snips)');
for (const x of rows) console.log(`${x.id.padEnd(8)} ${x.cost.map((c) => c.toFixed(3)).join(' / ').padEnd(48)} ${x.nodeCost.toFixed(4)}`);

console.log('\nBlind exhaustive search: snip sets of size k, and time at the real-geometry cost (orders ignored, so a floor)');
console.log('fold        k=1        k=2            k=3             k=4              k=5');
for (const x of rows) {
  const cells = [1, 2, 3, 4, 5].map((k) => { const n = choose(x.cands, k); return `${fmt(n)} (${dur((n * x.cost[1]) / 1000)})`; });
  console.log(`${x.id.padEnd(8)} ${cells.map((c) => c.padEnd(15)).join(' ')}`);
}
console.log('\nSymmetric duplicates: the Half, Quarter and Sixth wedges have a mirror of their own, but lamps and pins');
console.log('break it in every real puzzle, so no candidates are merged. Order: the result of a set of snips can depend');
console.log('on their order (largest piece kept after each snip); the solver searches sets and asks the real geometry');
console.log('for an order, see lib.mjs.');
