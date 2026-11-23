#!/usr/bin/env node
/**
 * SNIP solver — generate.mjs
 * Daily puzzle generator. For each day: design a set of HOLES on one fold (V-notches on the
 * fold lines, a tip cut, closed triangles), unfold it, put a lamp in each kind of hole, place
 * guard pins until the designed number of snips is the PROVEN minimum on that fold, then prove
 * par on the other folds of the same sheet and give each fold a role.
 * A lamp is lit only through an enclosed hole (geometry `evaluate`, strict reading).
 *
 *   node solver/generate.mjs                     7 weeks (42 dailies) -> solver/out/dailies.json
 *   node solver/generate.mjs --weeks 2           fewer
 *   node solver/generate.mjs --seed 7 --quiet
 *   node solver/generate.mjs --monday            only the first Monday -> solver/out/monday-01.json
 *   node solver/generate.mjs --fill              keep the stored dailies that meet the rules, make the rest
 *
 * Exports makePuzzle(day, seed) for tests.
 */

import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getFold, applySnips, unfold, evaluate, foldConflicts, mapToWedge, edgeKind, DEFAULT_CLEARANCE,
} from '../assets/materials/flake-geometry.js';
import { prepFold, realSolved, distPointSeg } from './lib.mjs';
import { solvePar } from './par.mjs';
import { rng, dist, lampPlaces, pinPool, guardPins, sheetCopies, MARGIN } from './kit.mjs';

export const FAMILY = { square: ['half', 'quarter', 'eighth'], round: ['sixth', 'twelfth'] };
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * The week (spec section 3). k = designed snip count = par on the designed fold. Under the
 * enclosed-hole rule a hole costs 1 snip (tip cut), 2 (V-notch on a fold line) or 3 (triangle),
 * so par runs higher than a count of lamps would suggest.
 * tight: lamps sit closer to the cut edges and guard pins hug them.
 * maxPins is the total on the board (guard pins + at most the pins that settle other folds).
 */
export const RAMP = {
  mon: { k: [2, 3], ghosts: true, tight: false, fixed: true, minPins: 2, maxPins: 3, minLamps: 2, maxLamps: 4 },
  tue: { k: [3], ghosts: true, tight: false, fixed: false, minPins: 2, maxPins: 4, minLamps: 2, maxLamps: 5 },
  wed: { k: [3, 4], ghosts: true, tight: false, fixed: false, minPins: 2, maxPins: 5, minLamps: 2, maxLamps: 5 },
  thu: { k: [4], ghosts: true, tight: true, fixed: false, minPins: 2, maxPins: 5, minLamps: 2, maxLamps: 6 },
  fri: { k: [4, 5], ghosts: false, tight: false, fixed: false, minPins: 2, maxPins: 5, minLamps: 3, maxLamps: 6 },
  sat: { k: [5, 6], ghosts: false, tight: true, fixed: false, minPins: 3, maxPins: 6, minLamps: 3, maxLamps: 7 },
};

// ---------------------------------------------------------------------------
// a designed cut set
// ---------------------------------------------------------------------------

/**
 * Ways to split k snips into hole-making motifs:
 *   1 = tip cut (fold line to fold line: the centre hole; not possible on Half, whose two
 *       "edges" are one line), 2 = V-notch on a fold line (unfolds to a diamond or kite),
 *   3 = closed triangle in the middle of the wedge, or a three-snip notch on a fold line.
 * At most one tip cut per design.
 */
const COMPOSITIONS = { 2: [[2]], 3: [[1, 2], [3], [1, 2]], 4: [[2, 2], [1, 3], [2, 2]], 5: [[1, 2, 2], [2, 3], [1, 2, 2]], 6: [[2, 2, 2], [3, 3], [1, 2, 3]] };

const ringGap = (A, B) => {
  let d = Infinity;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
    const a0 = A[i], a1 = A[(i + 1) % A.length], b0 = B[j], b1 = B[(j + 1) % B.length];
    d = Math.min(d, distPointSeg(a0[0], a0[1], b0[0], b0[1], b1[0], b1[1]), distPointSeg(b0[0], b0[1], a0[0], a0[1], a1[0], a1[1]));
  }
  return d;
};

/**
 * Random hole-making motifs totalling k snips. Every piece that falls must be walled in (no
 * stretch of rim on it), compact, and clear of the other holes, so the finished flake has
 * several separate holes rather than one large one.
 */
export function makeDesign(fold, k, r, composition = null) {
  const P = prepFold(fold);
  const pts = fold.lattice;
  const foldPts = pts.filter((p) => p.kind === 'fold' || p.kind === 'tip');
  const isCand = (a, b) => P.candIndex.has(a + '|' + b);
  const options = COMPOSITIONS[k].filter((c) => fold.mirrors > 1 || !c.includes(1));
  if (!composition && !options.length) return null;
  const parts = r.shuffle(composition || r.pick(options));
  let snips = [];
  let wedge = applySnips(fold, snips);
  for (const size of parts) {
    let placed = false;
    for (let attempt = 0; attempt < 150 && !placed; attempt++) {
      // a chain of points: notch = fold point, (size - 1) free points, fold point; closed = a ring of `size` free points
      const closed = size >= 3 && r() < 0.6;
      let chain;
      if (closed) chain = Array.from({ length: size }, () => r.pick(pts).id);
      else chain = [r.pick(foldPts).id, ...Array.from({ length: size - 1 }, () => r.pick(pts).id), r.pick(foldPts).id];
      if (new Set(chain).size !== chain.length) continue;
      const motif = [];
      for (let i = 0; i + 1 < chain.length; i++) motif.push([chain[i], chain[i + 1]]);
      if (closed) motif.push([chain[chain.length - 1], chain[0]]);
      if (motif.length !== size || motif.some((m) => !isCand(m[0], m[1]))) continue;
      const trial = snips.concat(motif);
      const w = applySnips(fold, trial);
      const tail = w.log.slice(-size);
      if (tail[size - 1].effect !== 'cut' || tail[size - 1].fell !== 1) continue;
      if (tail.slice(0, -1).some((l) => l.effect !== 'slit')) continue;
      if (w.slits.length || w.offcuts.length !== wedge.offcuts.length + 1) continue;
      const oc = w.offcuts[w.offcuts.length - 1];
      const frac = oc.area / P.wedgeArea;
      if (frac < 0.012 || frac > 0.22 || oc.holes.length) continue;
      // walled in: no edge of the fallen piece lies on the rim
      let perim = 0, onRim = false;
      for (let i = 0; i < oc.outer.length; i++) {
        const u = oc.outer[i], v = oc.outer[(i + 1) % oc.outer.length];
        perim += Math.hypot(v[0] - u[0], v[1] - u[1]);
        if (edgeKind(fold, u, v) === 'rim') onRim = true;
      }
      if (onRim) continue;
      // no slivers (isoperimetric quotient), and clear of the holes already there
      if ((4 * Math.PI * oc.area) / (perim * perim) < 0.4) continue;
      if (wedge.offcuts.some((o) => ringGap(o.outer, oc.outer) < 0.06)) continue;
      if (!unfold(fold, w).connected) continue;
      snips = trial; wedge = w; placed = true;
    }
    if (!placed) return null;
  }
  // every snip has to matter
  for (let i = 0; i < snips.length; i++) {
    const w = applySnips(fold, snips.slice(0, i).concat(snips.slice(i + 1)));
    if (Math.abs(w.area - wedge.area) < 1e-9) return null;
  }
  const flake = unfold(fold, wedge);
  return { snips, wedge, flake, holes: flake.polygons.reduce((n, p) => n + p.holes.length, 0) };
}

// ---------------------------------------------------------------------------
// one puzzle
// ---------------------------------------------------------------------------

/**
 * Try to build one puzzle for a weekday. Returns the puzzle object or null (caller retries with
 * another seed). Nothing is returned unless every number in it is proven.
 */
export function makePuzzle(weekday, seed, opts = {}) {
  // opts.ramp: a day's own rules (festive days); opts.design: a cut set made elsewhere (a festive motif)
  const ramp = opts.ramp || RAMP[weekday];
  const why = (reason) => { if (opts.why) opts.why(reason); return null; };
  const r = rng(seed);
  const sheet = opts.sheet || (r() < 0.5 ? 'square' : 'round');
  const family = FAMILY[sheet];
  const foldId = opts.fold || r.pick(family);
  const fold = getFold(foldId);
  const k = opts.design ? opts.design.snips.length : opts.composition ? opts.composition.reduce((a, b) => a + b, 0) : r.pick(ramp.k);
  const t0 = performance.now();

  const design = opts.design || makeDesign(fold, k, r, opts.composition);
  if (!design) return why('design');

  // lamps: one spot per removed piece, then some of its mirror copies
  const places = lampPlaces(fold, design.wedge, design.flake);
  if (places.some((p) => !p.length)) return why('no-lamp-place');
  const need = DEFAULT_CLEARANCE.lamp + MARGIN;
  const spots = places.map((list) => {
    const tightOnes = list.filter((s) => s.margin < need + 0.03), roomy = list.slice(0, Math.max(1, Math.ceil(list.length * 0.3)));
    return r.pick(ramp.tight && tightOnes.length ? tightOnes : roomy);
  });
  const lamps = [];
  let budget = ramp.maxLamps - spots.length;
  if (budget < 0) return why('lamp-budget');
  for (const s of r.shuffle(spots)) {
    const copies = r.shuffle(s.copies);
    const want = 1 + Math.min(copies.length - 1, budget, r.int(Math.min(copies.length, 4)));
    let got = 0;
    for (const c of copies) {
      if (got >= want) break;
      if (lamps.some((l) => dist(l, c) < 0.16)) continue;
      lamps.push(c); got++;
    }
    if (!got) return why('lamp-copies');
    budget -= got - 1;
  }
  // too few lamps for the day: light more mirror copies of the same holes
  for (const sp of r.shuffle(spots)) for (const c of r.shuffle(sp.copies)) {
    if (lamps.length >= (ramp.minLamps || 1)) break;
    if (!lamps.some((l) => dist(l, c) < 0.16)) lamps.push(c);
  }
  if (lamps.length < (ramp.minLamps || 1)) return why('few-lamps');
  // rounding must not have cost the designed solution its margins
  const evL = evaluate(design.flake, lamps, []);
  if (evL.lamps.some((l) => !l.lit || l.through !== 'hole' || l.margin < need - 1e-4)) return why('lamp-margin');

  // pins: guards against every cheaper way on the designed fold
  const pool = pinPool(fold, design.flake, lamps, r, 450);
  if (pool.length < 20) return why('pool');
  const guarded = guardPins(fold, lamps, pool, k, r, { maxPins: ramp.fixed ? ramp.maxPins : ramp.maxPins - 1, minPins: ramp.minPins, timeLimitMs: opts.guardMs ?? 6000, prefer: ramp.tight ? 'tight' : 'deep' });
  if (!guarded) return why('guard');
  const pins = guarded.pins;
  if (!realSolved(fold, design.snips, lamps, pins)) return why('design-unsolved');

  // par on every fold offered. On choose-a-fold days the designed fold has to be the one right
  // answer, so while another fold ties or beats it, add a pin that spoils that fold's cheap way:
  // either a "clash" pin (that fold lays a lamp on top of it: the fold becomes impossible) or a
  // guard pin on paper its solution destroys.
  const offered = ramp.fixed ? [foldId] : family;
  const proofMs = opts.proofMs ?? 4000;
  const budgetMs = opts.budgetMs ?? 20000;
  let state = classify(foldId, k, design, offered, lamps, pins, proofMs);
  if (!state) return why('classify-timeout');
  const trapPins = [];
  let crossPins = 0;
  if (!ramp.fixed) {
    for (let round = 0; round < 8; round++) {
      const others = state.folds.filter((f) => f.id !== foldId);
      const offender = others.find((f) => f.par != null && f.par <= k);
      const decoys = others.filter((f) => f.role === 'decoy');
      // two decoys and no trap: turn a decoy with more mirrors into the trap
      const reshape = !offender && others.length === 2 && decoys.length === 2 ? decoys.find((f) => getFold(f.id).layers > fold.layers) : null;
      const target = offender || reshape;
      if (!target) break;
      if (pins.length >= ramp.maxPins) { if (offender) return why('pin-cap'); break; }
      const bigger = getFold(target.id).layers > fold.layers;
      let pin = null;
      if (bigger) pin = trapPin(fold, target.id, design.flake, lamps, pins, r); // one clash pin settles a fold with more mirrors
      if (pin) trapPins.push(pin);
      else if (offender) {
        const cheap = unfold(target.id, applySnips(target.id, state.per[target.id].solution));
        const blockers = pool.filter((c) => !pins.some((q) => dist(q, c.p) < 0.12) && !evaluate(cheap, [], [c.p]).pins[0].holding);
        if (!blockers.length) return why('no-blocker');
        pin = r.pick(blockers).p; crossPins++;
      } else break;
      pins.push(pin);
      if (performance.now() - t0 > budgetMs) return why('budget');
      state = classify(foldId, k, design, offered, lamps, pins, proofMs, state);
      if (!state) return why('classify-timeout-2');
    }
    if (state.parFold !== foldId || state.folds.filter((f) => f.role === 'par').length !== 1) return why('not-unique');
  }
  const { par, parFold, folds, per } = state;
  if (!realSolved(fold, design.snips, lamps, pins)) return null;
  const solution = { fold: parFold, snips: parFold === foldId ? design.snips : per[parFold].solution };
  if (!realSolved(parFold, solution.snips, lamps, pins) || solution.snips.length !== par) return null;
  const count = solvePar({ fold: parFold, lamps, pins }, { maxPar: par, timeLimitMs: proofMs, countSolutions: 300 });
  if (!count.proven || count.par !== par) return null;

  // features
  const ev = evaluate(unfold(parFold, applySnips(parFold, solution.snips)), lamps, pins);
  const decoys = folds.filter((f) => f.role === 'decoy');
  const stacks = foldConflicts(parFold, lamps, pins).stacks.length;
  const features = {
    lamps: lamps.length, pins: pins.length, par,
    designedFold: foldId, designedSnips: k,
    lampSpotsOnParFold: stacks,
    holesInSolution: unfold(parFold, applySnips(parFold, solution.snips)).polygons.reduce((n, p) => n + p.holes.length, 0),
    minLampMargin: +Math.min(...ev.lamps.map((l) => l.margin - DEFAULT_CLEARANCE.lamp)).toFixed(4),
    minPinMargin: +Math.min(...ev.pins.map((p) => p.margin - DEFAULT_CLEARANCE.pin)).toFixed(4),
    parGap: decoys.length ? Math.min(...decoys.map((f) => f.par)) - par : null,
    legalFolds: folds.filter((f) => f.legal).length,
    parFolds: folds.filter((f) => f.role === 'par').length,
    solutionSetsAtPar: count.solutions, // distinct snip sets at par; 300 means "300 or more"
    tight: ramp.tight,
    guardPins: pins.length - trapPins.length - crossPins, crossFoldPins: crossPins, clashPins: trapPins.length,
    proofNodes: Object.fromEntries(offered.map((id) => [id, per[id].nodes])),
    proofMs: +(performance.now() - t0).toFixed(0),
  };
  return {
    weekday, sheet, lamps, pins, folds,
    fixedFold: ramp.fixed ? foldId : null,
    ghosts: ramp.ghosts,
    par, solution, features, proven: true, seed,
  };
}

/**
 * Prove par on each offered fold and name the roles. The designed fold needs no search here:
 * the guard pins were placed until fewer than k snips was proven impossible, and the design
 * solves it in k. The other folds are searched to k + 2 (anything dearer is a trap whatever its
 * true cost). Pins only ever get added, and paper that must stay never makes a fold cheaper, so
 * earlier results are reused: "nothing within k + 2" stays true, and a known solution that
 * still works is still the minimum.
 * Returns null if any proof ran out of time: nothing unproven ships.
 */
function classify(foldId, k, design, offered, lamps, pins, proofMs, prev = null) {
  const per = {};
  per[foldId] = { par: k, proven: true, solution: design.snips, nodes: 0, lowerBound: k };
  for (const id of offered) {
    if (id === foldId) continue;
    const old = prev && prev.per[id];
    if (old && old.par == null) { per[id] = old; continue; }
    if (old && realSolved(id, old.solution, lamps, pins)) { per[id] = old; continue; }
    per[id] = solvePar({ fold: id, lamps, pins }, { maxPar: k + 2, timeLimitMs: proofMs, minPar: old ? old.par : 0 });
    if (!per[id].proven) return null;
  }
  let par = Infinity, parFold = null;
  for (const id of offered) if (per[id].par != null && per[id].par < par) { par = per[id].par; parFold = id; }
  if (per[foldId].par === par) parFold = foldId;
  const folds = offered.map((id) => {
    const res = per[id];
    const role = res.par === par ? 'par' : res.par != null && res.par <= par + 2 ? 'decoy' : 'trap';
    const legal = foldConflicts(id, lamps, pins).legal;
    const f = { id, par: res.par, role, legal };
    if (res.par == null) { f.unsolvable = res.lowerBound === Infinity; f.parAtLeast = res.lowerBound === Infinity ? null : res.lowerBound; }
    return f;
  });
  return { par, parFold, folds, per };
}

/**
 * A pin that makes `trapId` impossible: it sits where that fold would lay a lamp on top of it,
 * on paper the designed flake keeps. (With ghosts on, the clash shows on the wedge; with ghosts
 * off it shows on unfold.) Returns a sheet point or null.
 */
function trapPin(fold, trapId, flake, lamps, pins, r) {
  const trap = getFold(trapId);
  const P = prepFold(fold);
  const need = DEFAULT_CLEARANCE.pin + MARGIN;
  const options = [];
  for (const l of lamps) {
    const lw = mapToWedge(trap, l);
    for (const q of sheetCopies(trap, [lw.x, lw.y])) {
      if (lamps.some((x) => dist(x, q) < 0.13) || pins.some((x) => dist(x, q) < 0.12)) continue;
      const e = evaluate(flake, [], [q]).pins[0];
      if (!e.holding || e.margin < need) continue;
      const w = mapToWedge(fold, q);
      if (Math.min(...[fold.a0, fold.a1].map((a) => Math.abs(Math.cos(a) * w.y - Math.sin(a) * w.x))) < 0.03) continue;
      if (lamps.some((x) => { const xw = mapToWedge(fold, x); return Math.hypot(xw.x - w.x, xw.y - w.y) < DEFAULT_CLEARANCE.lamp + DEFAULT_CLEARANCE.pin + MARGIN; })) continue;
      let onLine = false;
      for (const c of P.cands) if (distPointSeg(w.x, w.y, c.ax, c.ay, c.bx, c.by) < 2e-4) { onLine = true; break; }
      if (onLine) continue;
      options.push(q);
    }
  }
  return options.length ? r.pick(options) : null;
}

/** How well a puzzle fits its day. Higher is better; -1 = do not use. */
export function fit(pz) {
  const ramp = RAMP[pz.weekday];
  if (ramp.fixed) return 10;
  const roles = pz.folds.map((f) => f.role);
  const pars = roles.filter((x) => x === 'par').length, decoys = roles.filter((x) => x === 'decoy').length, traps = roles.filter((x) => x === 'trap').length;
  if (pars !== 1) return -1;                      // the day's question needs one right answer
  if (pz.folds.length === 3) return decoys === 1 && traps === 1 ? 10 : decoys === 2 ? 6 : 5;
  return 7; // round sheet: two tiles, par + decoy or par + trap
}

// ---------------------------------------------------------------------------
// the queue
// ---------------------------------------------------------------------------

/**
 * Which sheet and which designed fold each day gets. The designed fold is the day's right
 * answer, so it rotates: a week should not teach "always pick x4".
 */
function plan(weeks) {
  const days = [];
  const monFolds = ['quarter', 'sixth', 'eighth', 'half', 'twelfth', 'quarter', 'sixth', 'eighth'];
  const squareTurn = ['quarter', 'half', 'eighth', 'quarter', 'half', 'quarter', 'eighth'], roundTurn = ['sixth', 'twelfth'];
  let sq = 0, rd = 0;
  for (let w = 0; w < weeks; w++) {
    WEEKDAYS.forEach((d, i) => {
      if (d === 'mon') { const f = monFolds[w % monFolds.length]; days.push({ weekday: d, week: w, fold: f, sheet: getFold(f).sheet }); return; }
      const sheet = (i + w) % 2 === 1 ? 'square' : 'round';
      const fold = sheet === 'square' ? squareTurn[sq++ % squareTurn.length] : roundTurn[rd++ % roundTurn.length];
      days.push({ weekday: d, week: w, sheet, fold });
    });
  }
  return days;
}

export const dayId = (day) => `w${String(day.week + 1).padStart(2, '0')}-${day.weekday}`;

/** Does a stored puzzle still meet the day's rules? (Used by --fill to keep what is good.) */
export function acceptable(pz) {
  const ramp = RAMP[pz.weekday];
  return !!ramp && pz.lamps.length >= ramp.minLamps && pz.lamps.length <= ramp.maxLamps && pz.pins.length >= ramp.minPins && pz.pins.length <= ramp.maxPins && ramp.k.includes(pz.par) && fit(pz) >= 0;
}

/** Where in the spread of "how many ways are there at par" each day picks from: 1 = most ways. */
const EASE = { mon: 1, tue: 0.8, wed: 0.55, thu: 0.35, fri: 0.2, sat: 0 };
/** Proof time allowed per fold, by day: the later days have deeper proofs on the folds with few mirrors. */
const PROOF_MS = { mon: 4000, tue: 4000, wed: 6000, thu: 10000, fri: 15000, sat: 20000 };

/**
 * Build the queue. For each day, gather a few candidates on the planned fold (any fold of the
 * sheet if that runs dry), then pick by how many distinct par solutions they have (Monday the
 * most forgiving, Saturday the least).
 */
export function buildQueue({ weeks = 7, seed = 20261116, quiet = false, only = null, candidates = 3, maxMsPerDay = 120000, salt = 0, plannedShare = 0.6 } = {}) {
  const out = [];
  const days = plan(weeks).filter((d) => !only || only(d));
  days.forEach((day) => {
    const n = day.week * 6 + WEEKDAYS.indexOf(day.weekday);
    const found = [];
    let tries = 0;
    const t0 = performance.now();
    const proofMs = PROOF_MS[day.weekday];
    for (; performance.now() - t0 < maxMsPerDay; tries++) {
      const s = (seed + n * 7919 + tries * 104729 + salt * 15485863) | 0;
      let pz = null;
      // the planned fold for the first 60% of the time, then whatever the sheet offers
      const planned = day.weekday === 'mon' || performance.now() - t0 < maxMsPerDay * plannedShare || found.length > 0;
      const opts = { sheet: day.sheet, fold: planned ? day.fold : undefined, proofMs, budgetMs: proofMs * 4 };
      if (day.weekday === 'mon' && day.week === 0) opts.composition = [1, 2]; // the very first puzzle: one snip across the tip (the centre hole), then one V-notch
      try { pz = makePuzzle(day.weekday, s, opts); } catch (err) { if (!quiet) console.error('  generator error', err.message); }
      if (!pz) continue;
      const f = fit(pz);
      if (f < 0) continue;
      found.push({ pz, f });
      if (found.length >= candidates) break;
    }
    if (!found.length) { if (!quiet) console.log(`week ${day.week + 1} ${day.weekday}: no puzzle in ${tries} tries`); return; }
    const bestFit = Math.max(...found.map((c) => c.f));
    const pick = found.filter((c) => c.f >= bestFit).sort((a, b) => a.pz.features.solutionSetsAtPar - b.pz.features.solutionSetsAtPar);
    const chosen = pick[Math.round(EASE[day.weekday] * (pick.length - 1))];
    const pz = chosen.pz;
    const id = dayId(day);
    out.push({ id, ...pz });
    if (!quiet) {
      console.log(`${id}  ${pz.sheet.padEnd(6)} par ${pz.par}  lamps ${pz.lamps.length} pins ${pz.pins.length}  holes ${String(pz.features.holesInSolution).padStart(2)}  ways ${String(pz.features.solutionSetsAtPar).padStart(3)}  ` +
        pz.folds.map((f) => `${f.id}:${f.par ?? (f.unsolvable ? 'x' : '>' + (f.parAtLeast - 1))}/${f.role}`).join('  ').padEnd(50) +
        `  fit ${chosen.f}  ${pick.length} cand  ${tries + 1} tries  ${((performance.now() - t0) / 1000).toFixed(1)}s`);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// cli
// ---------------------------------------------------------------------------

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i < 0 ? def : process.argv[i + 1]; };
  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = join(here, 'out');
  mkdirSync(outDir, { recursive: true });
  const quiet = process.argv.includes('--quiet');
  const seed = Number(arg('seed', 20261116));
  if (process.argv.includes('--fill')) {
    // keep every stored daily that still meets the day's rules; make only the missing ones
    const weeks = Number(arg('weeks', 7));
    const path = join(outDir, 'dailies.json');
    const have = new Map(JSON.parse(readFileSync(path, 'utf8')).filter(acceptable).map((p) => [p.id, p]));
    for (let pass = 1; pass <= 4; pass++) {
      const missing = plan(weeks).filter((d) => !have.has(dayId(d)));
      if (!missing.length) break;
      console.log(`pass ${pass}: ${missing.length} to make: ${missing.map(dayId).join(' ')}`);
      for (const p of buildQueue({ weeks, seed, quiet, salt: pass, only: (d) => !have.has(dayId(d)), maxMsPerDay: 240000, plannedShare: 0.35 })) have.set(p.id, p);
    }
    const q = plan(weeks).map((d) => have.get(dayId(d))).filter(Boolean);
    writeFileSync(path, JSON.stringify(q, null, 1) + '\n');
    const mon = q.find((p) => p.weekday === 'mon');
    if (mon) writeFileSync(join(outDir, 'monday-01.json'), JSON.stringify(mon, null, 2) + '\n');
    console.log(`wrote ${q.length} of ${weeks * 6} dailies to solver/out/dailies.json`);
  } else if (process.argv.includes('--monday')) {
    const q = buildQueue({ weeks: 1, seed, quiet, only: (d) => d.weekday === 'mon' });
    if (!q.length) { console.error('no Monday puzzle'); process.exit(1); }
    writeFileSync(join(outDir, 'monday-01.json'), JSON.stringify(q[0], null, 2) + '\n');
    console.log('wrote solver/out/monday-01.json');
  } else {
    const weeks = Number(arg('weeks', 7));
    const t0 = performance.now();
    const q = buildQueue({ weeks, seed, quiet });
    writeFileSync(join(outDir, 'dailies.json'), JSON.stringify(q, null, 1) + '\n');
    const mon = q.find((p) => p.weekday === 'mon');
    if (mon) writeFileSync(join(outDir, 'monday-01.json'), JSON.stringify(mon, null, 2) + '\n');
    console.log(`wrote ${q.length} dailies to solver/out/dailies.json in ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  }
}
