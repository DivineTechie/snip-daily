/**
 * SNIP solver — par.mjs
 * solvePar({fold, lamps, pins}, opts) -> the fewest snips that solve a puzzle on one fold, PROVEN.
 *
 * Method (see lib.mjs for why sets and not sequences):
 *   - Iterative deepening on the number of snips k.
 *   - A pin (plus the paper within its clearance) must stay; a lamp (plus the gap within its
 *     clearance) must go, and the gap must be an enclosed hole. The wedge is convex, so the
 *     straight line between a "keep" point and a "remove" point must be touched by at least one
 *     snip, and so must the straight line from a "remove" point to any point of the rim (or the
 *     gap would run out to the edge). Those lines give hitting-set constraints over the candidate
 *     snips, and the search branches on the smallest unhit one. Each set of snips is visited once
 *     (later branches forbid the earlier branch's snip).
 *   - Every node builds the arrangement of its snips and looks at the face that holds the pins.
 *     Paper only shrinks as snips are added, so a pin that has dropped, a face that no longer
 *     reaches the fold lines (the flake would be in pieces), or a lamp uncovered into a gap that
 *     reaches the rim (it is in a notch, not a hole, and more cutting only widens the gap) ends
 *     that branch for good.
 *   - When all straight-line constraints are hit but a lamp is still covered (the paper reaches
 *     it round the end of a slit) a bent witness path is used; if none is found every remaining
 *     snip is tried. Same when the face is right but no order of the snips leaves it standing.
 *   - A set whose face passes is handed to the real geometry (applySnips -> unfold -> evaluate),
 *     trying orders until one is solved. Only that verdict makes a solution.
 *   All pruning is sound: it never discards a set that the real geometry could accept, as long
 *   as this file's face test agrees with evaluate() away from the clearance thresholds
 *   (test.mjs cross-checks both against brute force).
 */

import { getFold, foldConflicts, pointInRing } from '../assets/materials/flake-geometry.js';
import {
  prepFold, arrange, faceConnects, marginTo, images, wedgePoint, touching, findOrder, snipIds, segTouch, distPointSeg,
  bsNew, bsSet, bsClear, bsHas, bsCountAnd, bsAnyAnd, bsSubset, bsList, LAMP_CLEAR, PIN_CLEAR,
} from './lib.mjs';

const BAND = 1e-6;          // inside this distance of a clearance threshold the real geometry decides
const PIN_SAMPLE_R = 0.03;  // < pin clearance: these points must stay paper
const LAMP_SAMPLE_R = 0.045; // < lamp clearance: these points must be cut away

class TimeUp extends Error {}

const xy = (p) => (Array.isArray(p) ? [p[0], p[1]] : [p.x, p.y]);

/**
 * @param puzzle {fold, lamps:[[x,y]], pins:[[x,y]]}
 * @param opts   {maxPar=6, timeLimitMs=Infinity, known=null, countSolutions=0, only=null, minPar=0}
 *               minPar: a lower bound the caller has already proven (the search starts there);
 *               known: an ordered snip list already known to solve it (used as the upper bound
 *                      if the proof runs out of time); countSolutions: after the proof, count
 *                      up to this many distinct snip SETS at par; only: restrict the lattice (tests).
 * @returns {par, solution, proven, lowerBound, illegal, nodes, ms, solutions?}
 *   par: number, or null when no solution exists within maxPar (then lowerBound = maxPar + 1,
 *        or Infinity when the fold is illegal / cannot be solved at all).
 *   proven: true when par is the proven minimum (or the absence of a solution is proven).
 */
export function solvePar(puzzle, opts = {}) {
  const { maxPar = 6, timeLimitMs = Infinity, known = null, countSolutions = 0, only = null, minPar = 0 } = opts;
  const t0 = performance.now();
  const fold = getFold(puzzle.fold);
  const P = prepFold(fold, only);
  const lamps = (puzzle.lamps || []).map(xy), pins = (puzzle.pins || []).map(xy);
  const stats = { nodes: 0, orderChecks: 0, bentNodes: 0, allNodes: 0, rootBound: 0 };
  const done = (r) => ({ fold: fold.id, illegal: false, solutions: undefined, ...r, ...stats, ms: performance.now() - t0 });

  if (!foldConflicts(fold, lamps, pins).legal) return done({ par: null, solution: null, proven: true, lowerBound: Infinity, illegal: true });

  const W = P.words, NC = P.cands.length;
  const inWedge = (p) => pointInRing(p, P.ring);
  // A goal exactly on a fold line folds onto the wedge's edge, where "which face" has no answer.
  // The paper (or gap) around it reaches inside the wedge, so look a hair inside instead.
  const mid = [P.ring.reduce((s, p) => s + p[0], 0) / P.ring.length, P.ring.reduce((s, p) => s + p[1], 0) / P.ring.length];
  const edgeDist = (w) => { let d = Infinity; for (const e of P.bnd) d = Math.min(d, distPointSeg(w[0], w[1], e[0], e[1], e[2], e[3])); return d; };
  const inward = (w) => (edgeDist(w) < 1e-6 ? [w[0] + (mid[0] - w[0]) * 2e-5, w[1] + (mid[1] - w[1]) * 2e-5] : w);
  const pinW = pins.map((p) => inward(wedgePoint(P, p))), lampW = lamps.map((p) => inward(wedgePoint(P, p)));
  const pinImgs = pins.map((p) => images(P, p)), lampImgs = lamps.map((p) => images(P, p));
  const ringSamples = (c, r, n) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const q = wedgePoint(P, [c[0] + r * Math.cos((k * 2 * Math.PI) / n + 0.4), c[1] + r * Math.sin((k * 2 * Math.PI) / n + 0.4)]);
      if (inWedge(q)) out.push(q);
    }
    return out;
  };
  const lampPts = lamps.map((l, i) => [lampW[i], ...ringSamples(l, LAMP_SAMPLE_R, 6)].filter(inWedge));

  // anchors: the point that names "the face". A pin if there is one; otherwise the face must
  // touch a fold line (or the flake is in pieces), so try each elementary stretch of it.
  let anchorSets;
  if (pins.length) anchorSets = [{ p0: pinW[0], keep: pins.flatMap((p, i) => [pinW[i], ...ringSamples(p, PIN_SAMPLE_R, 4)]).filter(inWedge) }];
  else {
    const onRay = (p, ang) => { const dx = Math.cos(ang), dy = Math.sin(ang); return Math.abs(dx * p.y - dy * p.x) < 1e-7 && dx * p.x + dy * p.y > -1e-7; };
    anchorSets = [];
    const rays = P.n === 1 ? [fold.a0, fold.a1] : [fold.a0];
    const mid = fold.a0 + fold.wedgeAngle / 2;
    for (const ang of rays) {
      const on = fold.lattice.filter((p) => onRay(p, ang)).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
      for (let i = 0; i + 1 < on.length; i++) {
        const m = [(on[i].x + on[i + 1].x) / 2, (on[i].y + on[i + 1].y) / 2];
        // nudge into the wedge
        let q = [m[0] + 1.2345e-4 * Math.cos(mid), m[1] + 1.2345e-4 * Math.sin(mid)];
        if (!inWedge(q)) q = [m[0] + 1.2345e-4 * (P.ring.reduce((s, p) => s + p[0], 0) / P.ring.length - m[0]), m[1] + 1.2345e-4 * (P.ring.reduce((s, p) => s + p[1], 0) / P.ring.length - m[1])];
        anchorSets.push({ p0: q, keep: [q] });
      }
    }
  }

  const full = bsNew(W);
  for (let i = 0; i < NC; i++) bsSet(full, i);

  /** Straight-line constraints for one anchor set, smallest first, supersets dropped. */
  const buildConstraints = (keep) => {
    const raw = [];
    for (const a of keep) for (const pts of lampPts) for (const b of pts) raw.push(touching(P, a, b));
    // a lamp must end up in a hole: the gap around it may not run out to the rim, so every straight
    // line from the lamp (or a point within its clearance) to the rim has to be touched by a snip too
    for (const pts of lampPts) for (const b of pts) for (const q of P.rim) raw.push(touching(P, b, q));
    const sized = raw.map((b) => ({ b, c: bsCountAnd(b, full) })).sort((x, y) => x.c - y.c);
    const kept = [];
    for (const s of sized) { if (!kept.some((k) => bsSubset(k.b, s.b))) kept.push(s); }
    return kept.map((s) => s.b);
  };

  let best = null;          // {idx, order}
  let solutionSets = 0;
  let limit = 0, counting = false;
  const deadline = t0 + timeLimitMs;

  const search = (A0) => {
    const { p0, keep, cons } = A0;
    const nearCut = (A, p) => {
      // p lies on a snip: fine if the same face is on both sides (a slit), fatal otherwise
      let f = -2;
      for (const d of [[1e-5, 3e-6], [-1e-5, -3e-6], [3e-6, -1e-5], [-3e-6, 1e-5]]) {
        const g = A.faceOf([p[0] + d[0], p[1] + d[1]]);
        if (f === -2) f = g; else if (g !== f) return -1;
      }
      return f;
    };
    const faceAt = (A, p) => (A.onCut(p) ? nearCut(A, p) : A.faceOf(p));

    const dfs = (T, allowed, unhit) => {
      stats.nodes++;
      if ((stats.nodes & 255) === 0 && performance.now() > deadline) throw new TimeUp();
      const r = limit - T.length;
      const A = arrange(P, T);
      const f = faceAt(A, p0);
      if (f < 0) return false;
      for (let j = 0; j < pinW.length; j++) if (faceAt(A, pinW[j]) !== f) return false;
      const F = A.face(f);
      if (!faceConnects(P, F)) return false;
      // a lamp already uncovered into a region that reaches the rim can never be walled in again
      const isOpen = A.openTest(f);
      const lampFace = lampPts.map((pts) => pts.map((b) => (A.onCut(b) ? -2 : A.faceOf(b))));
      for (const faces of lampFace) for (const g of faces) if (g >= 0 && g !== f && isOpen(g)) return false;
      let pinBand = false;
      for (let j = 0; j < pins.length; j++) {
        const m = marginTo(F, pinImgs[j], false);
        if (m < PIN_CLEAR - BAND) return false;
        if (m < PIN_CLEAR + BAND) pinBand = true;
      }

      let branch = null; // bitset to branch on
      if (unhit.length) {
        if (r <= 0) return false;
        if (r === 1) {
          // the last snip has to hit everything that is left
          const acc = allowed.slice();
          for (const c of unhit) for (let w = 0; w < W; w++) acc[w] &= cons[c][w];
          branch = acc;
        } else {
          let bi = -1, bc = Infinity;
          const counts = new Array(unhit.length);
          for (let i = 0; i < unhit.length; i++) {
            const c = bsCountAnd(cons[unhit[i]], allowed);
            if (c === 0) return false;
            counts[i] = c;
            if (c < bc) { bc = c; bi = i; }
          }
          // packing bound: constraints that share no allowed snip each need their own snip
          const order = unhit.map((_, i) => i).sort((x, y) => counts[x] - counts[y]);
          const used = bsNew(W);
          let pack = 0;
          for (const i of order) {
            const c = cons[unhit[i]];
            let clash = false;
            for (let w = 0; w < W; w++) if (c[w] & allowed[w] & used[w]) { clash = true; break; }
            if (clash) continue;
            for (let w = 0; w < W; w++) used[w] |= c[w] & allowed[w];
            if (++pack > r) return false;
          }
          branch = cons[unhit[bi]];
        }
      } else {
        // every straight line is cut: look at the lamps on the real face
        let target = null; // a point of the face that has to go
        let lampBand = false;
        for (let i = 0; i < lamps.length && !target; i++) {
          for (let j = 0; j < lampPts[i].length; j++) { const b = lampPts[i][j]; if ((lampFace[i][j] === -2 ? faceAt(A, b) : lampFace[i][j]) === f) { target = b; break; } }
          if (target) break;
          const m = marginTo(F, lampImgs[i], true);
          if (m < LAMP_CLEAR - BAND) target = paperNear(A, f, F, lampImgs[i]) || 'unknown';
          else if (m < LAMP_CLEAR + BAND) lampBand = true;
        }
        if (!target) {
          stats.orderChecks++;
          const order = findOrder(P, T, lamps, pins, pinW);
          if (order) {
            if (counting) { if (++solutionSets >= countSolutions) throw new TimeUp(); return false; }
            best = { idx: T.slice(), order };
            return true;
          }
          if (r <= 0) return false;
          stats.allNodes++;
          branch = full; // right face, but no order leaves it (or a threshold call): try everything
        } else {
          if (r <= 0) return false;
          branch = target === 'unknown' ? null : bentWitness(A, T, f, keep, target, allowed);
          if (branch) stats.bentNodes++; else { stats.allNodes++; branch = full; }
        }
        void lampBand; void pinBand;
      }

      const list = bsList(branch, allowed);
      if (!list.length) return false;
      const rest = allowed.slice();
      for (const e of list) {
        bsClear(rest, e);
        const nextUnhit = unhit.length ? unhit.filter((c) => !bsHas(cons[c], e)) : unhit;
        T.push(e);
        const found = dfs(T, rest.slice(), nextUnhit);
        T.pop();
        if (found) return true;
      }
      return false;
    };

    return dfs([], full.slice(), cons.map((_, i) => i));
  };

  /** A point of face f that is closer than the lamp clearance to the lamp (so it must be cut away). */
  function paperNear(A, f, F, imgs) {
    let bd = Infinity, bq = null;
    for (const e of F.edges) for (const q of imgs) {
      const dx = e[2] - e[0], dy = e[3] - e[1], l2 = dx * dx + dy * dy;
      let t = l2 === 0 ? 0 : ((q[0] - e[0]) * dx + (q[1] - e[1]) * dy) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const c = [e[0] + t * dx, e[1] + t * dy];
      const d = Math.hypot(q[0] - c[0], q[1] - c[1]);
      if (d < bd) { bd = d; bq = c; }
    }
    if (!bq) return null;
    for (let k = 0; k < 8; k++) {
      const q = [bq[0] + 1e-3 * Math.cos((k * Math.PI) / 4 + 0.2), bq[1] + 1e-3 * Math.sin((k * Math.PI) / 4 + 0.2)];
      if (!inWedge(q) || A.onCut(q) || A.faceOf(q) !== f) continue;
      let d = Infinity;
      for (const im of imgs) d = Math.min(d, Math.hypot(im[0] - q[0], im[1] - q[1]));
      if (d < LAMP_CLEAR - 1e-4) return q;
    }
    return null;
  }

  /** A path inside the face from a kept point to `target`, straight or with one bend; returns the snips touching it. */
  function bentWitness(A, T, f, keep, target, allowed) {
    const cuts = T.map((i) => P.cands[i]);
    const free = (a, b) => { for (const c of cuts) if (segTouch(a[0], a[1], b[0], b[1], c.ax, c.ay, c.bx, c.by)) return false; return true; };
    let bestSet = null, bestCount = Infinity;
    const offer = (set) => { const c = bsCountAnd(set, allowed); if (c < bestCount) { bestCount = c; bestSet = set; } };
    for (const a of keep) {
      if (A.onCut(a) || A.faceOf(a) !== f) continue;
      if (free(a, target)) offer(touching(P, a, target));
    }
    if (bestSet) return bestSet;
    let tried = 0;
    for (const a of keep.slice(0, 6)) {
      if (A.onCut(a) || A.faceOf(a) !== f) continue;
      const ways = P.way.map((w) => ({ w, d: Math.hypot(a[0] - w[0], a[1] - w[1]) + Math.hypot(w[0] - target[0], w[1] - target[1]) })).sort((x, y) => x.d - y.d);
      let ok = 0;
      for (const { w } of ways) {
        if (!free(a, w) || !free(w, target)) continue;
        const s = touching(P, a, w), s2 = touching(P, w, target);
        for (let i = 0; i < s.length; i++) s[i] |= s2[i];
        offer(s);
        if (++ok >= 4) break;
      }
      if (++tried >= 3) break;
    }
    return bestSet;
  }

  // ---- drive: iterative deepening over every anchor ------------------------
  for (const A0 of anchorSets) A0.cons = buildConstraints(A0.keep);
  // a keep point and a remove point that no snip can separate: unsolvable on this fold
  const live = anchorSets.filter((A0) => A0.cons.every((c) => bsAnyAnd(c, full)));
  if (!live.length && lamps.length) return done({ par: null, solution: null, proven: true, lowerBound: Infinity });

  // A lower bound before any search: constraints that share no snip each need a snip of their own.
  // Any such family is a valid bound, so try many greedy orders and keep the largest.
  const packing = (cons) => {
    const m = cons.length;
    if (!m) return 0;
    // conflict graph: two constraints clash when some snip touches both lines
    const adj = Array.from({ length: m }, () => []);
    for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) if (bsAnyAnd(cons[i], cons[j])) { adj[i].push(j); adj[j].push(i); }
    let seed = 12345, bestPack = 0;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const state = new Int8Array(m), deg = new Int32Array(m);
    for (let attempt = 0; attempt < 40; attempt++) {
      // independent set, fewest live neighbours first (ties and a little noise at random)
      state.fill(0);
      for (let i = 0; i < m; i++) deg[i] = adj[i].length;
      let pack = 0, left = m;
      while (left > 0) {
        let pick = -1, key = Infinity;
        for (let i = 0; i < m; i++) {
          if (state[i]) continue;
          const kk = deg[i] + (attempt ? rnd() * (1 + attempt * 0.15) : 0);
          if (kk < key) { key = kk; pick = i; }
        }
        state[pick] = 1; left--; pack++;
        for (const j of adj[pick]) {
          if (state[j]) continue;
          state[j] = 2; left--;
          for (const q of adj[j]) if (!state[q]) deg[q]--;
        }
      }
      if (pack > bestPack) bestPack = pack;
    }
    return bestPack;
  };
  const sets = lamps.length ? live : anchorSets;
  for (const A0 of sets) A0.root = packing(A0.cons);
  stats.rootBound = Math.min(...sets.map((A0) => A0.root));

  let lowerBound = 0;
  try {
    for (limit = Math.min(Math.max(stats.rootBound, minPar), maxPar + 1); limit <= maxPar; limit++) {
      lowerBound = limit;
      for (const A0 of sets) {
        if (limit < A0.root) continue;
        if (search(A0)) break;
      }
      if (best) break;
    }
    if (!best && stats.rootBound > maxPar) lowerBound = stats.rootBound;
  } catch (err) {
    if (!(err instanceof TimeUp)) throw err;
    if (known) return done({ par: known.length, solution: known, proven: false, lowerBound });
    return done({ par: null, solution: null, proven: false, lowerBound });
  }
  if (!best) return done({ par: null, solution: null, proven: true, lowerBound: Math.max(maxPar + 1, stats.rootBound) });

  let solutions;
  if (countSolutions > 0) {
    counting = true; solutionSets = 0;
    try { for (const A0 of live.length ? live : anchorSets) search(A0); } catch (err) { if (!(err instanceof TimeUp)) throw err; if (solutionSets < countSolutions) solutionSets = null; }
    solutions = solutionSets; // a number below countSolutions is exact; equal means "at least"; null = ran out of time
    counting = false;
  }
  return done({ par: best.order.length, solution: best.order, proven: true, lowerBound: best.order.length, solutions });
}

/** Par across several folds. Returns {par, fold, perFold: {id: result}}. */
export function solveFolds(puzzle, foldIds, opts = {}) {
  const perFold = {};
  let par = null, fold = null;
  for (const id of foldIds) {
    const r = solvePar({ ...puzzle, fold: id }, opts);
    perFold[id] = r;
    if (r.par != null && r.proven && (par == null || r.par < par)) { par = r.par; fold = id; }
  }
  return { par, fold, perFold };
}

export { snipIds };
