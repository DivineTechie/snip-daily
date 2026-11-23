/**
 * SNIP solver — kit.mjs
 * Pieces shared by the daily generator and the player-flake deriver: seeded random numbers,
 * where a lamp can sit in a removed piece, where a pin can sit on the paper, and the loop that
 * places pins by counter-example ("guard pins").
 *
 * All coordinates that leave this file are rounded to 4 decimals BEFORE anything is solved, so
 * the numbers that are proven are the numbers that ship.
 */

import {
  getFold, applySnips, unfold, evaluate, mapToWedge, pointInRing, DEFAULT_CLEARANCE,
} from '../assets/materials/flake-geometry.js';
import { prepFold, distPointSeg } from './lib.mjs';
import { solvePar } from './par.mjs';

export const MARGIN = 0.02; // extra room beyond the clearance for everything the intended solution relies on
export const RIM_GAP = 0.09; // lamps stay this far inside the sheet's outline
export const r4 = (v) => Math.round(v * 1e4) / 1e4;
export const round4 = (p) => [r4(p[0]), r4(p[1])];

export function rng(seed) {
  let a = seed | 0;
  const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.int = (n) => Math.floor(f() * n);
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.shuffle = (arr) => { const o = arr.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(f() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
  return f;
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Distance from a wedge point to the nearest candidate snip line that passes close by. */
function nearestSnipLine(P, w) {
  let d = Infinity;
  for (const c of P.cands) { const v = distPointSeg(w[0], w[1], c.ax, c.ay, c.bx, c.by); if (v < d) d = v; }
  return d;
}

function distToFoldLines(fold, w) {
  let d = Infinity;
  for (const a of [fold.a0, fold.a1]) d = Math.min(d, Math.abs(Math.cos(a) * w[1] - Math.sin(a) * w[0]));
  return d;
}

const insideSheet = (fold, p) => (fold.sheet === 'square' ? Math.max(Math.abs(p[0]), Math.abs(p[1])) < 1 : Math.hypot(p[0], p[1]) < Math.cos(Math.PI / 72));

/** Copies of a wedge point on the sheet, one per layer, coincident ones merged, rounded. */
export function sheetCopies(foldRef, w) {
  const fold = getFold(foldRef);
  const out = [];
  for (const s of fold.sectors) {
    const m = s.matrix;
    const q = round4([m[0] * w[0] + m[2] * w[1], m[1] * w[0] + m[3] * w[1]]);
    if (!out.some((o) => dist(o, q) < 1e-3)) out.push(q);
  }
  return out;
}

/**
 * Places for a lamp inside each piece that the snips removed.
 * Returns one list per offcut: [{w: [x, y] wedge point, margin, copies}], best margin first. A
 * place qualifies when every one of its sheet copies (after rounding) is lit on the finished
 * flake, i.e. sits in an ENCLOSED HOLE, with at least lampClearance + MARGIN of air around it.
 * An offcut that only notches the outline gets an empty list.
 */
export function lampPlaces(foldRef, wedge, flake, step = 0.02) {
  const fold = getFold(foldRef);
  const need = DEFAULT_CLEARANCE.lamp + MARGIN;
  return wedge.offcuts.map((oc) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of oc.outer) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const spots = [];
    const consider = (w) => {
      if (!pointInRing(w, oc.outer) && distRing(w, oc.outer) > 1e-9) return;
      if (oc.holes.some((h) => pointInRing(w, h))) return;
      const copies = sheetCopies(fold, w);
      // a lamp is drawn about 0.05 wide: keep the whole of it inside the sheet's outline
      if (copies.some((c) => (fold.sheet === 'square' ? Math.max(Math.abs(c[0]), Math.abs(c[1])) : Math.hypot(c[0], c[1])) > 1 - RIM_GAP)) return;
      let margin = Infinity;
      for (const c of copies) {
        const l = evaluate(flake, [c], []).lamps[0];
        if (!l.lit) return; // lit = uncovered AND inside an enclosed hole; a notch in the outline does not count
        margin = Math.min(margin, l.margin);
      }
      if (margin >= need) spots.push({ w, margin, copies });
    };
    for (let y = y0; y <= y1 + 1e-9; y += step) for (let x = x0; x <= x1 + 1e-9; x += step) consider([x + 0.0037, y + 0.0029]);
    // also along the wedge's fold lines, where a notch unfolds into a hole centred on the line
    for (const a of [fold.a0, fold.a1]) for (let t = 0.02; t < 1.42; t += step / 2) consider([t * Math.cos(a), t * Math.sin(a)]);
    spots.sort((p, q) => q.margin - p.margin);
    return spots;
  });
}

function distRing(p, ring) {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; d = Math.min(d, distPointSeg(p[0], p[1], a[0], a[1], b[0], b[1])); }
  return d;
}

/**
 * Places for a pin on the finished flake: sheet points (rounded) that hold with MARGIN to spare,
 * keep away from the fold lines and the lamps, and do not sit on a line a snip can run along.
 * Returns [{p, w, margin}].
 */
export function pinPool(foldRef, flake, lamps, r, count = 500, opts = {}) {
  const fold = getFold(foldRef);
  const P = prepFold(fold);
  const need = DEFAULT_CLEARANCE.pin + MARGIN;
  const lampGap = opts.lampGap ?? 0.13;
  const out = [];
  for (let i = 0; i < count * 6 && out.length < count; i++) {
    const p = round4(fold.sheet === 'square' ? [r() * 1.9 - 0.95, r() * 1.9 - 0.95] : (() => { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.95; return [d * Math.cos(a), d * Math.sin(a)]; })());
    if (!insideSheet(fold, p)) continue;
    const e = evaluate(flake, [], [p]).pins[0];
    if (!e.holding || e.margin < need) continue;
    if (lamps.some((l) => dist(l, p) < lampGap)) continue;
    const mw = mapToWedge(fold, p), w = [mw.x, mw.y];
    if (distToFoldLines(fold, w) < 0.03) continue;
    if (nearestSnipLine(P, w) < 2e-4) continue;
    // on this fold a lamp copy must not land on the pin
    if (lamps.some((l) => { const lw = mapToWedge(fold, l); return Math.hypot(lw.x - w[0], lw.y - w[1]) < DEFAULT_CLEARANCE.lamp + DEFAULT_CLEARANCE.pin + MARGIN; })) continue;
    out.push({ p, w, margin: e.margin });
  }
  return out;
}

/**
 * Guard pins by counter-example. Start from `pins` (none by default); while the solver finds a
 * way to light the lamps in fewer than `target` snips (typically one big hole that swallows
 * several lamps), drop a pin on paper that the cheap way destroys but the intended flake keeps.
 * Stops when fewer than `target` snips is proven impossible. Every pin placed this way is paper
 * that has to stay to make the puzzle what it is.
 *
 *   prefer: 'deep' (pin far inside what the cheap cut removed: blocks most, loosest puzzle)
 *           'tight' (pin close to the intended cut edges: tightest puzzle)
 *   minPins: if the proof needs fewer pins than this, add pins next to the intended holes
 *            (they cap how far a hole may grow) until there are this many.
 * Returns {pins, proven, rounds, ms} or null when it cannot be done within maxPins / the time limit.
 */
export function guardPins(foldRef, lamps, pool, target, r, opts = {}) {
  const { maxPins = 6, timeLimitMs = 8000, prefer = 'deep', pins: start = [], minGap = 0.12, minPins = 0 } = opts;
  const fold = getFold(foldRef);
  const pins = start.map((p) => p.slice());
  const t0 = performance.now();
  const finish = (round) => {
    if (pins.length < minPins) {
      const near = pool.slice().sort((a, b) => a.margin - b.margin);
      for (let i = 0; i < near.length && pins.length < minPins; i++) {
        const c = near[Math.min(near.length - 1, i + r.int(6))];
        if (pins.some((q) => dist(q, c.p) < Math.max(minGap, 0.2))) continue;
        pins.push(c.p);
      }
      if (pins.length < minPins) return null;
    }
    return { pins, proven: true, rounds: round, ms: performance.now() - t0 };
  };
  for (let round = 0; round < 40; round++) {
    const left = timeLimitMs - (performance.now() - t0);
    if (left <= 0) return null;
    const res = solvePar({ fold, lamps, pins }, { maxPar: target - 1, timeLimitMs: left });
    if (!res.proven) return null;
    if (res.par == null) return finish(round);
    if (pins.length >= maxPins) return null;
    const cheap = unfold(fold, applySnips(fold, res.solution));
    const scored = [];
    for (const c of pool) {
      if (pins.some((q) => dist(q, c.p) < minGap)) continue;
      const e = evaluate(cheap, [], [c.p]).pins[0];
      if (e.holding) continue;
      const depth = 0.035 - e.margin; // how far inside the destroyed paper
      scored.push({ c, key: prefer === 'tight' ? -c.margin + r() * 0.02 : depth + r() * 0.03 });
    }
    if (!scored.length) return null;
    scored.sort((a, b) => b.key - a.key);
    pins.push(scored[0].c.p);
  }
  return null;
}

/** Shortest prefix-preserving sub-list of `snips` that still solves the puzzle (greedy; an upper bound on par). */
export function trimSolution(foldRef, snips, lamps, pins) {
  const fold = getFold(foldRef);
  const solved = (s) => evaluate(unfold(fold, applySnips(fold, s)), lamps, pins).solved;
  let cur = snips.slice();
  if (!solved(cur)) return null;
  for (let i = cur.length - 1; i >= 0; i--) {
    const t = cur.slice(0, i).concat(cur.slice(i + 1));
    if (solved(t)) cur = t;
  }
  return cur;
}
