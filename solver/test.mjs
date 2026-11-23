#!/usr/bin/env node
/**
 * SNIP solver — test.mjs
 *
 *   node solver/test.mjs            everything (a few minutes: it re-proves every daily)
 *   node solver/test.mjs --quick    skips re-proving the folds that are not the par fold
 *
 * The rule under test is the strict one: a lamp is lit only through an ENCLOSED HOLE.
 *
 * 1. The solver's face model (covered / in a hole / open to the rim) against the real geometry.
 * 2. Order: a set of snips that works in one order and not the other is found in the right order.
 * 3. solvePar against an independent brute force (ordered sequences, real geometry only),
 *    including named strict-rule cases: fold-line lamp = V-notch, centre lamp = tip cut,
 *    interior lamp = triangle, and a rim notch that uncovers a lamp but must not count.
 * 4. Every daily in out/dailies.json: 4-decimal coordinates, every lamp in a hole, solution
 *    solves at par with the real geometry, par re-proved by a fresh search, nothing below par,
 *    every fold's role.
 * 5. derivePuzzles on the 14 fixtures, and its "no holes to light" answers.
 */

import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FOLDS, getFold, applySnips, unfold, evaluate, foldConflicts, pointInRing,
} from '../assets/materials/flake-geometry.js';
import { getFixtures } from '../assets/materials/flake-fixtures.js';
import { prepFold, modelVerdict, snipIds, wedgePoint, findOrder, realSolved } from './lib.mjs';
import { solvePar } from './par.mjs';
import { derivePuzzles } from './derive.mjs';
import { rng, lampPlaces, pinPool, guardPins } from './kit.mjs';
import { makeDesign } from './generate.mjs';

const quick = process.argv.includes('--quick');
let pass = 0, fail = 0;
const failures = [];
const check = (name, cond, extra = '') => { if (cond) pass++; else { fail++; failures.push(name + (extra ? ` (${extra})` : '')); } };
const section = (name) => console.log(`\n${name}`);
const here = dirname(fileURLToPath(import.meta.url));
const randPoint = (fold, r) => (fold.sheet === 'square' ? [r() * 1.9 - 0.95, r() * 1.9 - 0.95] : (() => { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.95; return [d * Math.cos(a), d * Math.sin(a)]; })());
const r4 = (p) => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
const inPolys = (polys, p) => polys.some((poly) => pointInRing(p, poly.outer) && !poly.holes.some((h) => pointInRing(p, h)));

// ---------------------------------------------------------------------------
section('1. face model vs real geometry (random snip sets, random lamps and pins)');
for (const fold of FOLDS) {
  const P = prepFold(fold), r = rng(5 + fold.layers);
  let compared = 0, agree = 0, lit = 0, open = 0, firstBad = '';
  for (let trial = 0; trial < 5000; trial++) {
    const k = 1 + r.int(5);
    const idx = [];
    while (idx.length < k) { const i = r.int(P.cands.length); if (!idx.includes(i)) idx.push(i); }
    const pins = [randPoint(fold, r), randPoint(fold, r)], lamps = [randPoint(fold, r), randPoint(fold, r), randPoint(fold, r), randPoint(fold, r)];
    const snips = snipIds(P, idx);
    const w = applySnips(fold, snips), flake = unfold(fold, w);
    const m = modelVerdict(P, idx, lamps, pins);
    // comparable only when the piece the real geometry kept is the face holding pin 0
    if (!m || m.nearThreshold || !inPolys(w.polys, wedgePoint(P, pins[0]))) continue;
    compared++;
    const ev = evaluate(flake, lamps, pins);
    let ok = Math.abs(m.area - w.area) < 1e-8 && m.connected === flake.connected && m.solved === ev.solved
      && m.pins.every((p, i) => (p.inFace && p.margin >= 0.035) === ev.pins[i].holding);
    if (flake.connected) {
      // lit <=> uncovered, clear by the lamp clearance, and not open to the rim; and the hole / open call itself
      ok = ok && m.lamps.every((l, i) => (!l.covered && !l.open && l.margin >= 0.05) === ev.lamps[i].lit
        && (l.covered ? ev.lamps[i].through === null : (l.open ? 'open' : 'hole') === ev.lamps[i].through));
      lit += ev.lamps.filter((l) => l.lit).length; open += ev.lamps.filter((l) => l.through === 'open').length;
    }
    if (ok) agree++; else if (!firstBad) firstBad = JSON.stringify({ snips, pins, lamps });
  }
  check(`${fold.id}: model agrees with evaluate on ${compared} comparable cases`, compared > 1500 && agree === compared, `${agree}/${compared} ${firstBad}`);
  check(`${fold.id}: the sample has lamps in holes and lamps in the open`, lit > 10 && open > 100, `${lit} lit, ${open} open`);
  console.log(`  ${fold.id.padEnd(8)} ${agree}/${compared} agree (${lit} lamps lit through holes, ${open} uncovered but open)`);
}

// ---------------------------------------------------------------------------
section('2. order of snips');
for (const fold of FOLDS) {
  const P = prepFold(fold), r = rng(900 + fold.layers);
  let done = false, tries = 0;
  for (; tries < 20000 && !done; tries++) {
    const ia = r.int(P.cands.length), ib = r.int(P.cands.length);
    if (ia === ib) continue;
    const s1 = snipIds(P, [ia, ib]), s2 = snipIds(P, [ib, ia]);
    const w1 = applySnips(fold, s1), w2 = applySnips(fold, s2);
    if (Math.abs(w1.area - w2.area) < 1e-6) continue;
    const f1 = unfold(fold, w1), f2 = unfold(fold, w2);
    if (!f1.connected) continue;
    // a pin that order 1 keeps and order 2 drops
    let pin = null;
    for (let i = 0; i < 400 && !pin; i++) {
      const p = r4(randPoint(fold, r));
      const e1 = evaluate(f1, [], [p]).pins[0];
      if (e1.holding && e1.margin > 0.06 && !evaluate(f2, [], [p]).pins[0].covered) pin = p;
    }
    if (!pin) continue;
    done = true;
    const order = findOrder(P, [ib, ia], [], [pin], [wedgePoint(P, pin)]);
    check(`${fold.id}: an order-dependent pair is put in the one order that works`, !!order && realSolved(fold, order, [], [pin]) && !realSolved(fold, s2, [], [pin]) && JSON.stringify(order) === JSON.stringify(s1), JSON.stringify({ s1, pin, order }));
  }
  check(`${fold.id}: found an order-dependent pair to test`, done);
}

// ---------------------------------------------------------------------------
section('3. solvePar vs brute force');
/** Fewest snips by trying every ordered sequence of every lattice pair (no-ops included), real geometry only. */
function brute(fold, lamps, pins, maxK, only) {
  const ids = fold.lattice.map((p) => p.id).filter((id) => !only || only.includes(id));
  const pairs = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i], ids[j]]);
  const solved = (s) => evaluate(unfold(fold, applySnips(fold, s)), lamps, pins).solved;
  if (solved([])) return 0;
  const seq = [];
  const rec = (depth, k) => {
    if (depth === k) return solved(seq);
    for (const p of pairs) { seq.push(p); if (rec(depth + 1, k)) return true; seq.pop(); }
    return false;
  };
  for (let k = 1; k <= maxK; k++) { seq.length = 0; if (rec(0, k)) return k; }
  return null;
}
/**
 * A small puzzle with holes: a designed cut set of k snips (V-notches, tip cut, triangle), a lamp
 * in each hole, pins of the given kind, and a sub-lattice of 8 points that contains the design.
 */
function holePuzzle(fold, k, r, pinKind) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const d = makeDesign(fold, k, r);
    if (!d) continue;
    const places = lampPlaces(fold, d.wedge, d.flake, 0.04);
    if (places.some((l) => !l.length)) continue;
    const lamps = places.map((l) => r.pick(l).copies[0]);
    let pins = [];
    if (pinKind === 'random') {
      for (let i = 0; i < 300 && pins.length < 2; i++) {
        const p = r4(randPoint(fold, r));
        const e = evaluate(d.flake, [], [p]).pins[0];
        if (e.holding && e.margin > 0.06 && foldConflicts(fold, lamps, [p]).legal) pins.push(p);
      }
      if (pins.length < 2) continue;
    } else if (pinKind === 'guard') {
      const g = guardPins(fold, lamps, pinPool(fold, d.flake, lamps, r, 200), k, r, { maxPins: 5, timeLimitMs: 4000 });
      if (!g) continue;
      pins = g.pins;
    }
    const used = [...new Set(d.snips.flat())];
    if (used.length > 8) continue;
    const rest = r.shuffle(fold.lattice.map((p) => p.id).filter((id) => !used.includes(id)));
    return { lamps, pins, only: used.concat(rest.slice(0, 8 - used.length)), designed: d.snips };
  }
  return null;
}
{
  // named strict-rule cases: [name, fold, lamps, pins, brute depth, sub-lattice or null (full), expected par]
  const named = [
    ['lamp on a fold line with a pin by the centre needs a V-notch', 'quarter', [[0.5, 0], [-0.5, 0]], [[0.12, 0.1]], 2, null, 2],
    ['lamp at the centre needs one tip cut', 'quarter', [[0, 0]], [[0.6, 0.55]], 2, null, 1],
    ['lamp at the centre of a Twelfth needs one tip cut', 'twelfth', [[0, 0]], [[0.7, 0.1]], 2, null, 1],
    ['interior lamp ringed by pins needs a closed triangle', 'quarter', [[0.5, 0.4]], [[0.5, 0.12], [0.15, 0.45], [0.86, 0.45], [0.5, 0.88]], 3, ['g1_1', 'g3_1', 'g2_3', 'g0_0', 'g2_0', 'g4_2', 'g0_2', 'g4_4'], 3],
    ['lamp by the rim cannot use a rim notch: it needs a closed triangle', 'quarter', [[0.87, 0.5]], [[0.3, 0.3]], 3, ['g4_1', 'g3_2', 'g4_3', 'g3_1', 'g3_3', 'g4_2', 'g0_0', 'g2_2'], 3],
    ['Half: lamp on the fold line needs a V-notch (no tip cut on Half)', 'half', [[0, 0.1]], [[0.6, 0.6]], 2, ['g0_-1', 'g0_1', 'g1_0', 'g0_0', 'g0_2', 'g1_1', 'g2_0', 'g4_4'], 2],
    ['Sixth: lamp on a fold line with a pin by the centre needs a V-notch', 'sixth', [[0.5, 0]], [[0.1, 0.05]], 2, null, 2],
  ];
  for (const [name, foldId, lamps, pins, depth, only, expect] of named) {
    const fold = getFold(foldId);
    const b = brute(fold, lamps, pins, depth, only);
    const s = solvePar({ fold: foldId, lamps, pins }, { maxPar: depth, only });
    check(`strict: ${name} (par ${expect})`, b === expect && s.proven && s.par === expect && realSolved(fold, s.solution, lamps, pins), `brute ${b} solver ${s.par}`);
  }
  // the rim notch itself: uncovers the lamp, leaves it in the open, is not a solution
  {
    const notch = [['g4_1', 'g3_2'], ['g3_2', 'g4_3']];
    const f = unfold('quarter', applySnips('quarter', notch));
    const l = evaluate(f, [[0.87, 0.5]], []).lamps[0];
    check('strict: a rim notch uncovers the lamp but leaves it in the open', !l.covered && l.margin > 0.05 && l.through === 'open' && l.lit === false);
    check('strict: the same notch would count under the loose reading (allowOpen)', evaluate(f, [[0.87, 0.5]], [], { allowOpen: true }).lamps[0].lit === true);
    check('strict: the real geometry does not call the rim notch solved', !realSolved('quarter', notch, [[0.87, 0.5]], [[0.3, 0.3]]));
    const s = solvePar({ fold: 'quarter', lamps: [[0.87, 0.5]], pins: [[0.3, 0.3]] }, { maxPar: 2 });
    check('strict: solvePar finds nothing within 2 snips for that lamp (full lattice)', s.proven && s.par == null);
    check('strict: a lamp closer to the rim than its clearance is impossible', (() => { const x = solvePar({ fold: 'quarter', lamps: [[0.97, 0.4]], pins: [[0.3, 0.3]] }, { maxPar: 3 }); return x.proven && x.par == null && x.lowerBound === Infinity; })());
  }

  let cases = 0, same = 0, byPar = {};
  const t0 = performance.now();
  for (const fold of FOLDS) {
    const r = rng(40 + fold.layers);
    // (a) designed holes on a sub-lattice of 8 points, brute force to depth 3
    for (let c = 0; c < 9; c++) {
      const kind = ['none', 'random', 'guard'][c % 3];
      const k = fold.mirrors === 1 ? 2 + (c % 2) : [2, 3, 3][c % 3];
      const pz = holePuzzle(fold, k, r, kind);
      if (!pz) continue;
      const b = brute(fold, pz.lamps, pz.pins, 3, pz.only);
      const s = solvePar({ fold: fold.id, lamps: pz.lamps, pins: pz.pins }, { maxPar: 3, only: pz.only });
      cases++; byPar[b] = (byPar[b] || 0) + 1;
      const ok = s.proven && s.par === b && (b == null || realSolved(fold, s.solution, pz.lamps, pz.pins));
      if (ok) same++;
      check(`${fold.id}: sub-lattice case ${c} (${kind} pins) par ${b}`, ok, `solver ${s.par} brute ${b} ${JSON.stringify(pz)}`);
    }
    // (b) random lamps and pins on a random sub-lattice (mostly impossible: tests that nothing is found wrongly)
    for (let c = 0; c < 3; c++) {
      const only = r.shuffle(fold.lattice.map((p) => p.id)).slice(0, 8);
      const pz = { lamps: [r4(randPoint(fold, r))], pins: [r4(randPoint(fold, r)), r4(randPoint(fold, r))] };
      const b = brute(fold, pz.lamps, pz.pins, 3, only);
      const s = solvePar({ fold: fold.id, ...pz }, { maxPar: 3, only });
      cases++; byPar[b] = (byPar[b] || 0) + 1;
      const ok = s.proven && s.par === b;
      if (ok) same++;
      check(`${fold.id}: random sub-lattice case ${c} par ${b}`, ok, `solver ${s.par} brute ${b} ${JSON.stringify({ only, ...pz })}`);
    }
    // (c) full lattice, depth 2 (Half is 990^2 sequences: full-lattice depth 2 only on the smaller lattices)
    if (fold.id !== 'half') {
      for (let c = 0; c < 2; c++) {
        const pz = holePuzzle(fold, 2, r, c === 0 ? 'guard' : 'none');
        if (!pz) continue;
        const b = brute(fold, pz.lamps, pz.pins, 2, null);
        const s = solvePar({ fold: fold.id, lamps: pz.lamps, pins: pz.pins }, { maxPar: 2 });
        cases++; byPar[b] = (byPar[b] || 0) + 1;
        const ok = s.proven && s.par === b;
        if (ok) same++;
        check(`${fold.id}: full-lattice case ${c} par ${b}`, ok, `solver ${s.par} brute ${b} ${JSON.stringify(pz)}`);
      }
    }
  }
  console.log(`  ${same}/${cases} generated cases agree; brute-force answers: ${JSON.stringify(byPar)}; ${((performance.now() - t0) / 1000).toFixed(0)}s`);
}

// ---------------------------------------------------------------------------
section('4. the daily queue');
const dailiesPath = join(here, 'out', 'dailies.json');
if (!existsSync(dailiesPath)) { check('out/dailies.json exists (run generate.mjs first)', false); }
else {
  const dailies = JSON.parse(readFileSync(dailiesPath, 'utf8'));
  check('at least 14 dailies', dailies.length >= 14, String(dailies.length));
  const four = (v) => Math.abs(v * 1e4 - Math.round(v * 1e4)) < 1e-9;
  const t0 = performance.now();
  let reproved = 0;
  for (const d of dailies) {
    const tag = d.id;
    check(`${tag}: coordinates carry at most 4 decimals`, [...d.lamps, ...d.pins].every((p) => four(p[0]) && four(p[1])));
    check(`${tag}: proven flag, weekday, sheet`, d.proven === true && ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'].includes(d.weekday) && getFold(d.solution.fold).sheet === d.sheet);
    const parFold = d.folds.find((f) => f.id === d.solution.fold);
    check(`${tag}: solution fold is offered with role par`, !!parFold && parFold.role === 'par' && parFold.par === d.par);
    check(`${tag}: solution has par snips and the real geometry calls it solved`, d.solution.snips.length === d.par && realSolved(d.solution.fold, d.solution.snips, d.lamps, d.pins));
    // margins of the stored solution: nothing rests on float noise
    const ev = evaluate(unfold(d.solution.fold, applySnips(d.solution.fold, d.solution.snips)), d.lamps, d.pins);
    check(`${tag}: stored solution is nowhere near a clearance threshold`, ev.lamps.every((l) => l.margin - 0.05 > 1e-3) && ev.pins.every((p) => p.margin - 0.035 > 1e-3));
    check(`${tag}: every lamp shines through an enclosed hole`, ev.lamps.length > 0 && ev.lamps.every((l) => l.lit && l.through === 'hole'));
    check(`${tag}: the loose rule is not needed anywhere`, evaluate(unfold(d.solution.fold, applySnips(d.solution.fold, d.solution.snips)), d.lamps, d.pins, { allowOpen: true }).solved);
    // fresh proof on the par fold: solvable at par, not below
    const at = solvePar({ fold: d.solution.fold, lamps: d.lamps, pins: d.pins }, { maxPar: d.par });
    check(`${tag}: fresh search finds par ${d.par} on ${d.solution.fold}`, at.proven && at.par === d.par && realSolved(d.solution.fold, at.solution, d.lamps, d.pins), `got ${at.par}`);
    const below = solvePar({ fold: d.solution.fold, lamps: d.lamps, pins: d.pins }, { maxPar: d.par - 1 });
    check(`${tag}: fresh search proves nothing below par`, below.proven && below.par == null);
    reproved++;
    check(`${tag}: fixed fold and ghosts follow the weekday`, (d.weekday === 'mon') === (d.fixedFold != null) && d.ghosts === !['fri', 'sat'].includes(d.weekday));
    if (d.weekday !== 'mon') check(`${tag}: exactly one fold reaches par`, d.folds.filter((f) => f.role === 'par').length === 1 && d.folds.length === (d.sheet === 'square' ? 3 : 2));
    for (const f of d.folds) {
      check(`${tag}/${f.id}: legal flag matches foldConflicts`, f.legal === foldConflicts(f.id, d.lamps, d.pins).legal);
      if (f.id === d.solution.fold || quick) continue;
      const res = solvePar({ fold: f.id, lamps: d.lamps, pins: d.pins }, { maxPar: d.par + 2 });
      const ok = res.proven && (f.par == null ? res.par == null : res.par === f.par) && (f.role === 'decoy' ? f.par > d.par && f.par <= d.par + 2 : f.role === 'trap' ? f.par == null || f.par > d.par + 2 : false);
      check(`${tag}/${f.id}: role ${f.role} re-proved (par ${f.par ?? 'none within ' + (d.par + 2)})`, ok, `fresh ${res.par}`);
    }
  }
  console.log(`  ${dailies.length} dailies, ${reproved} re-proved in ${((performance.now() - t0) / 1000).toFixed(0)}s${quick ? ' (quick: other folds not re-proved)' : ''}`);
  const days = {};
  for (const d of dailies) days[d.weekday] = (days[d.weekday] || 0) + 1;
  check('the queue covers Monday to Saturday', ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'].every((w) => days[w] >= 2), JSON.stringify(days));
}

// ---------------------------------------------------------------------------
section('5. derivePuzzles on the 14 fixtures');
{
  let worst = 0, total = 0, provenCount = 0;
  for (const fx of getFixtures()) {
    const t = performance.now();
    const res = derivePuzzles(fx.fold, fx.snips, fx.seed);
    const ms = performance.now() - t;
    worst = Math.max(worst, ms);
    check(`${fx.name}: three versions`, res.reason === null && res.puzzles.length === 3, `${res.puzzles.length} ${res.reason}`);
    const flake = unfold(fx.fold, applySnips(fx.fold, fx.snips));
    for (const v of res.puzzles) {
      total++;
      if (v.proven) provenCount++;
      check(`${fx.name} v${v.version}: its solution solves it (real geometry)`, realSolved(v.fold, v.solution.snips, v.lamps, v.pins));
      check(`${fx.name} v${v.version}: the maker's own snips solve it`, realSolved(fx.fold, fx.snips, v.lamps, v.pins));
      check(`${fx.name} v${v.version}: every lamp sits in an enclosed hole of the maker's flake`, evaluate(flake, v.lamps, []).lamps.every((l) => l.lit && l.through === 'hole'));
      check(`${fx.name} v${v.version}: par / parUpper are consistent`, v.proven ? v.solution.snips.length === v.par && v.par <= v.parUpper : v.par === null && v.solution.snips.length === v.parUpper);
      if (v.proven && v.par > 0) {
        const below = solvePar({ fold: v.fold, lamps: v.lamps, pins: v.pins }, { maxPar: v.par - 1, timeLimitMs: 30000 });
        check(`${fx.name} v${v.version}: fresh search proves nothing below par ${v.par}`, below.proven && below.par == null);
      }
    }
  }
  check('derive: worst case for all three versions is far below the 30 s request limit', worst < 10000, worst.toFixed(0) + ' ms');
  console.log(`  ${provenCount}/${total} versions proven; slowest fixture ${worst.toFixed(0)} ms for its three versions`);
  const apart = derivePuzzles('quarter', [['g1_0', 'g1_4']], 1);
  check('derive: a flake that fell apart gives no puzzles and says so', apart.puzzles.length === 0 && apart.reason === 'fell-apart' && !!apart.message);
  const uncut = derivePuzzles('eighth', [], 1);
  check('derive: an uncut sheet has no holes to light', uncut.puzzles.length === 0 && uncut.reason === 'no-holes' && /No holes to light/.test(uncut.message));
  const trims = derivePuzzles('quarter', [['g4_2', 'g2_4'], ['g4_1', 'g3_2'], ['g3_2', 'g4_3']], 1);
  check('derive: a flake with only edge trims and rim notches has no holes to light', trims.puzzles.length === 0 && trims.reason === 'no-holes');
  const one = derivePuzzles('quarter', [['g1_0', 'g2_1'], ['g2_1', 'g3_0'], ['g4_2', 'g2_4']], 3);
  check('derive: lamps come from the hole, never from the trimmed corner', one.puzzles.length > 0 && one.puzzles.every((v) => v.lamps.every((l) => Math.abs(l[1]) < 0.3)), JSON.stringify(one.puzzles.map((v) => v.lamps)));
}

// ---------------------------------------------------------------------------
for (const f of failures) console.error('FAIL  ' + f);
console.log(`\nsolver tests: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
