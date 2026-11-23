/**
 * SNIP solver — lib.mjs
 * Shared pieces for the par solver: candidate snips, a small planar arrangement
 * of the wedge, a fast evaluation of one face, and the bridge to the real
 * geometry module (which stays the only judge of "solved").
 *
 * WHY AN ARRANGEMENT OF OUR OWN
 *   applySnips keeps the largest piece after every snip, so the result depends
 *   on the order of the snips. What does not depend on order: the piece that is
 *   left at the end is always exactly one face of the arrangement of ALL the
 *   snip segments inside the wedge (paper that survives was cut by every snip
 *   passing through it, so no snip crosses it; and it is bounded only by snips
 *   and the wedge edge). The pins say which face: the one that contains them.
 *   Everything else in the wedge is gone, and a lamp is lit only if the gone region around it is
 *   walled in by paper (an enclosed hole), i.e. does not reach the rim.
 *   So a set of snips can only solve a puzzle if that face passes, and the
 *   search can work on sets instead of sequences. Whether some order really
 *   leaves that face is then asked of the real geometry.
 */

import {
  getFold, applySnips, unfold, evaluate, mapToWedge, pointInRing, DEFAULT_CLEARANCE,
} from '../assets/materials/flake-geometry.js';

export const TOL = 1e-7;
export const LAMP_CLEAR = DEFAULT_CLEARANCE.lamp;
export const PIN_CLEAR = DEFAULT_CLEARANCE.pin;

// ---------------------------------------------------------------------------
// small geometry
// ---------------------------------------------------------------------------

export function distPointSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Inclusive segment/segment test: true whenever the two closed segments touch (errs towards true). */
export function segTouch(ax, ay, bx, by, cx, cy, dx, dy, E = 1e-9) {
  const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const o2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  if ((o1 > E && o2 > E) || (o1 < -E && o2 < -E)) return false;
  const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  if ((o3 > E && o4 > E) || (o3 < -E && o4 < -E)) return false;
  if (Math.abs(o1) <= E && Math.abs(o2) <= E && Math.abs(o3) <= E && Math.abs(o4) <= E) {
    const t = 1e-7;
    if (Math.max(ax, bx) < Math.min(cx, dx) - t || Math.max(cx, dx) < Math.min(ax, bx) - t) return false;
    if (Math.max(ay, by) < Math.min(cy, dy) - t || Math.max(cy, dy) < Math.min(ay, by) - t) return false;
  }
  return true;
}

function ringDist(p, ring) {
  let d = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    d = Math.min(d, distPointSeg(p[0], p[1], a[0], a[1], b[0], b[1]));
  }
  return d;
}

// ---------------------------------------------------------------------------
// bitsets over candidate snips
// ---------------------------------------------------------------------------

export const bsNew = (words) => new Uint32Array(words);
export const bsSet = (b, i) => { b[i >>> 5] |= 1 << (i & 31); };
export const bsClear = (b, i) => { b[i >>> 5] &= ~(1 << (i & 31)); };
export const bsHas = (b, i) => (b[i >>> 5] >>> (i & 31)) & 1;
export function bsCountAnd(a, b) {
  let c = 0;
  for (let i = 0; i < a.length; i++) { let v = a[i] & b[i]; v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); c += (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; }
  return c;
}
export function bsAnyAnd(a, b) { for (let i = 0; i < a.length; i++) if (a[i] & b[i]) return true; return false; }
export function bsSubset(a, b) { for (let i = 0; i < a.length; i++) if (a[i] & ~b[i]) return false; return true; }
export function bsList(a, mask) {
  const out = [];
  for (let w = 0; w < a.length; w++) {
    let v = mask ? a[w] & mask[w] : a[w];
    while (v) { const low = v & -v; out.push((w << 5) + 31 - Math.clz32(low)); v ^= low; }
  }
  return out;
}

// ---------------------------------------------------------------------------
// per-fold tables
// ---------------------------------------------------------------------------

const PREP = new Map();

/**
 * Everything about a fold the solver needs, built once.
 *   cands[i] = {a, b, ax, ay, bx, by}   every snip that can do anything: an unordered pair of
 *              lattice points, minus the pairs that lie along the wedge edge (fold line or rim),
 *              which the geometry treats as no-ops.
 *   `only` (optional) restricts the lattice to a list of point ids (used by the tests).
 */
export function prepFold(foldRef, only = null) {
  const fold = getFold(foldRef);
  const key = fold.id + (only ? ':' + only.join(',') : '');
  if (PREP.has(key)) return PREP.get(key);
  const ring = fold.wedge.map((p) => [p[0], p[1]]);
  const pts = fold.lattice.filter((p) => !only || only.includes(p.id));
  const onEdge = (p) => ringDist(p, ring) < 1e-9;
  const cands = [], noops = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const a = pts[i], b = pts[j];
    const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    const c = { a: a.id, b: b.id, ax: a.x, ay: a.y, bx: b.x, by: b.y };
    if (onEdge([a.x, a.y]) && onEdge([b.x, b.y]) && onEdge(mid)) noops.push(c); else cands.push(c);
  }
  const candIndex = new Map();
  cands.forEach((c, i) => { candIndex.set(c.a + '|' + c.b, i); candIndex.set(c.b + '|' + c.a, i); });
  // wedge boundary edges with their kind: 1 rim, 2 fold line at a0, 3 fold line at a1
  const bnd = [];
  const onRay = (p, ang) => { const dx = Math.cos(ang), dy = Math.sin(ang); return Math.abs(dx * p[1] - dy * p[0]) < 1e-7 && dx * p[0] + dy * p[1] > -1e-7; };
  const kindOfMid = (m) => (onRay(m, fold.a0) ? 2 : onRay(m, fold.a1) ? 3 : 1);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    bnd.push([a[0], a[1], b[0], b[1]]);
  }
  // inverse sector matrices (orthogonal, no translation): sheet point -> its image for every layer
  const inv = fold.sectors.map((s) => { const m = s.matrix; return [m[0], m[2], m[1], m[3]]; });
  // way-points for bent witness paths: every lattice point nudged in 8 directions
  const way = [];
  for (const p of pts) for (let k = 0; k < 8; k++) {
    const q = [p.x + 0.02 * Math.cos((k * Math.PI) / 4 + 0.3), p.y + 0.02 * Math.sin((k * Math.PI) / 4 + 0.3)];
    if (pointInRing(q, ring) && ringDist(q, ring) > 1e-3) way.push(q);
  }
  // points on the rim, away from the lattice points (a snip ending exactly there would touch every line to them)
  const rim = [];
  for (const e of bnd) {
    if (kindOfMid([(e[0] + e[2]) / 2, (e[1] + e[3]) / 2]) !== 1) continue;
    const len = Math.hypot(e[2] - e[0], e[3] - e[1]);
    const n = Math.max(1, Math.round(len / 0.085));
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n + 0.013; rim.push([e[0] + (e[2] - e[0]) * t, e[1] + (e[3] - e[1]) * t]); }
  }
  const P = {
    fold, id: fold.id, ring, cands, noops, candIndex, bnd, kindOfMid, inv, way, rim,
    words: Math.ceil(cands.length / 32), n: fold.mirrors, layers: fold.layers,
    wedgeArea: Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2),
  };
  PREP.set(key, P);
  return P;
}

/** All layer images of a sheet point, as seen from the wedge: [[x, y], ...] (one per sector). */
export function images(P, pt) {
  return P.inv.map((m) => [m[0] * pt[0] + m[1] * pt[1], m[2] * pt[0] + m[3] * pt[1]]);
}

export function wedgePoint(P, pt) { const m = mapToWedge(P.fold, pt); return [m.x, m.y]; }

/** Bitset of the candidates that touch the segment a-b. */
export function touching(P, a, b) {
  const out = bsNew(P.words);
  const c = P.cands;
  for (let i = 0; i < c.length; i++) if (segTouch(a[0], a[1], b[0], b[1], c[i].ax, c[i].ay, c[i].bx, c[i].by)) bsSet(out, i);
  return out;
}

// ---------------------------------------------------------------------------
// planar arrangement of the wedge edge + a set of snips
// ---------------------------------------------------------------------------

/**
 * Faces of (wedge boundary + the given candidate segments).
 * Returns an object with:
 *   faceOf(p)        -> face id of a point (or -1 if it is outside every face)
 *   onCut(p)         -> true when p lies on one of the snips (within 1e-7)
 *   face(id)         -> {area, edges: [[ax, ay, bx, by, kind]], touch0, touch1}
 *                       kind 0 = cut edge, 1 = rim, 2 / 3 = fold line (a0 / a1). Slits are left out.
 *   faces()          -> ids of all faces
 */
export function arrange(P, cutIdx) {
  const nB = P.bnd.length;
  const S = P.bnd.slice();
  for (const i of cutIdx) { const c = P.cands[i]; S.push([c.ax, c.ay, c.bx, c.by]); }
  const n = S.length;
  const splits = S.map(() => [0, 1]);
  for (let i = 0; i < n; i++) {
    const A = S[i];
    const px = A[0], py = A[1], rx = A[2] - px, ry = A[3] - py, rl = Math.hypot(rx, ry);
    for (let j = Math.max(i + 1, nB); j < n; j++) {
      const B = S[j];
      const qx = B[0], qy = B[1], sx = B[2] - qx, sy = B[3] - qy, sl = Math.hypot(sx, sy);
      const rxs = rx * sy - ry * sx, qpx = qx - px, qpy = qy - py;
      if (Math.abs(rxs) <= 1e-11 * rl * sl) {
        if (Math.abs(qpx * ry - qpy * rx) / rl > TOL) continue;
        const t0 = (qpx * rx + qpy * ry) / (rl * rl), t1 = t0 + (sx * rx + sy * ry) / (rl * rl);
        if (t0 > 0 && t0 < 1) splits[i].push(t0);
        if (t1 > 0 && t1 < 1) splits[i].push(t1);
        const u0 = -(qpx * sx + qpy * sy) / (sl * sl), u1 = u0 + (rx * sx + ry * sy) / (sl * sl);
        if (u0 > 0 && u0 < 1) splits[j].push(u0);
        if (u1 > 0 && u1 < 1) splits[j].push(u1);
      } else {
        const t = (qpx * sy - qpy * sx) / rxs, u = (qpx * ry - qpy * rx) / rxs;
        const et = TOL / rl, eu = TOL / sl;
        if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) continue;
        if (t > et && t < 1 - et) splits[i].push(t);
        if (u > eu && u < 1 - eu) splits[j].push(u);
      }
    }
  }
  // vertices (merged within TOL) and unique undirected edges
  const vx = [], vy = [];
  const vid = (x, y) => {
    for (let k = 0; k < vx.length; k++) if (Math.abs(vx[k] - x) <= TOL && Math.abs(vy[k] - y) <= TOL) return k;
    vx.push(x); vy.push(y); return vx.length - 1;
  };
  const eU = [], eV = [], eB = [];
  const eKey = new Map();
  for (let i = 0; i < n; i++) {
    const A = S[i], ts = splits[i].sort((a, b) => a - b);
    let prev = vid(A[0], A[1]);
    for (let k = 1; k < ts.length; k++) {
      const t = ts[k];
      const cur = t === 1 ? vid(A[2], A[3]) : vid(A[0] + (A[2] - A[0]) * t, A[1] + (A[3] - A[1]) * t);
      if (cur === prev) continue;
      const lo = Math.min(prev, cur), hi = Math.max(prev, cur), key = lo * 4096 + hi;
      let e = eKey.get(key);
      if (e === undefined) { e = eU.length; eKey.set(key, e); eU.push(lo); eV.push(hi); eB.push(0); }
      if (i < nB) eB[e] = 1;
      prev = cur;
    }
  }
  const E = eU.length, H = 2 * E, V = vx.length;
  const org = (h) => (h & 1 ? eV[h >> 1] : eU[h >> 1]);
  const dst = (h) => (h & 1 ? eU[h >> 1] : eV[h >> 1]);
  const out = Array.from({ length: V }, () => []);
  const ang = new Float64Array(H);
  for (let h = 0; h < H; h++) { const a = org(h), b = dst(h); ang[h] = Math.atan2(vy[b] - vy[a], vx[b] - vx[a]); out[a].push(h); }
  const slot = new Int32Array(H), next = new Int32Array(H);
  for (const list of out) { list.sort((p, q) => ang[p] - ang[q]); for (let i = 0; i < list.length; i++) slot[list[i]] = i; }
  for (let h = 0; h < H; h++) { const list = out[dst(h)]; next[h] = list[(slot[h ^ 1] - 1 + list.length) % list.length]; }

  const cyc = new Int32Array(H).fill(-1);
  const cArea = [], cStart = [];
  for (let h0 = 0; h0 < H; h0++) {
    if (cyc[h0] >= 0) continue;
    const id = cArea.length;
    let area = 0, h = h0;
    do { cyc[h] = id; const a = org(h), b = dst(h); area += vx[a] * vy[b] - vx[b] * vy[a]; h = next[h]; } while (h !== h0);
    cArea.push(area / 2); cStart.push(h0);
  }
  const C = cArea.length;
  // components; the most negative cycle of each is its outer contour
  const par = new Int32Array(V); for (let i = 0; i < V; i++) par[i] = i;
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (let e = 0; e < E; e++) { const a = find(eU[e]), b = find(eV[e]); if (a !== b) par[a] = b; }
  const compOuter = new Map();
  const cComp = new Int32Array(C);
  for (let c = 0; c < C; c++) {
    const k = find(org(cStart[c])); cComp[c] = k;
    const cur = compOuter.get(k);
    if (cur === undefined || cArea[c] < cArea[cur]) compOuter.set(k, c);
  }
  const isOuter = new Uint8Array(C);
  for (const c of compOuter.values()) isOuter[c] = 1;
  const rings = new Array(C);
  const ringOf = (c) => {
    if (rings[c]) return rings[c];
    const r = []; let h = cStart[c];
    do { const a = org(h); r.push([vx[a], vy[a]]); h = next[h]; } while (h !== cStart[c]);
    rings[c] = r; return r;
  };
  // faces = union of a bounded cycle with the outer contours of the islands inside it
  const fpar = new Int32Array(C + 1); for (let i = 0; i <= C; i++) fpar[i] = i;
  const ffind = (i) => { while (fpar[i] !== i) { fpar[i] = fpar[fpar[i]]; i = fpar[i]; } return i; };
  const mainComp = find(0);
  const smallestAround = (p, skipComp) => {
    let best = -1;
    for (let c = 0; c < C; c++) {
      if (isOuter[c] || cArea[c] <= 1e-12 || cComp[c] === skipComp) continue;
      if (best >= 0 && cArea[c] >= cArea[best]) continue;
      if (pointInRing(p, ringOf(c))) best = c;
    }
    return best;
  };
  for (const [k, c] of compOuter) {
    if (k === mainComp) { fpar[ffind(c)] = ffind(C); continue; }
    const a = org(cStart[c]);
    const parent = smallestAround([vx[a], vy[a]], k);
    fpar[ffind(c)] = ffind(parent >= 0 ? parent : C);
  }
  const UNB = () => ffind(C);
  const faceCache = new Map(), openCache = new Map();

  return {
    cuts: cutIdx,
    faceOf(p) {
      const c = smallestAround(p, -1);
      if (c < 0) return -1;
      const f = ffind(c);
      return f === UNB() ? -1 : f;
    },
    onCut(p) {
      for (let i = nB; i < n; i++) if (distPointSeg(p[0], p[1], S[i][0], S[i][1], S[i][2], S[i][3]) <= TOL) return true;
      return false;
    },
    faces() {
      const set = new Set();
      for (let c = 0; c < C; c++) { const f = ffind(c); if (f !== UNB()) set.add(f); }
      return [...set];
    },
    /**
     * With face f kept, everything else in the wedge is gone. Returns isOpen(g): does the removed
     * region that contains face g reach the rim along a stretch of positive length? Removed faces
     * join across the snips between them; touching at a point does not join. A lamp in an open
     * region sits in a notch or outside the outline once unfolded (copies of a removed region only
     * ever join their own mirror images across a fold line, so the rim test on the wedge is the
     * whole story), and it stays open whatever is cut later, because paper only shrinks.
     */
    openTest(f) {
      if (openCache.has(f)) return openCache.get(f);
      const up = new Map();
      const root = (x) => { let r = x; while (up.has(r)) r = up.get(r); return r; };
      const unb = UNB();
      const rimFaces = [];
      for (let e = 0; e < E; e++) {
        const fa = ffind(cyc[2 * e]), fb = ffind(cyc[2 * e + 1]);
        if (eB[e]) {
          const inner = fa === unb ? fb : fa;
          if (inner === f || inner === unb) continue;
          const a = eU[e], b = eV[e];
          if (P.kindOfMid([(vx[a] + vx[b]) / 2, (vy[a] + vy[b]) / 2]) === 1) rimFaces.push(inner);
        } else if (fa !== f && fb !== f && fa !== fb && fa !== unb && fb !== unb) {
          const ra = root(fa), rb = root(fb);
          if (ra !== rb) up.set(ra, rb);
        }
      }
      const open = new Set(rimFaces.map(root));
      const test = (g) => open.has(root(g));
      openCache.set(f, test);
      return test;
    },
    face(f) {
      if (faceCache.has(f)) return faceCache.get(f);
      let area = 0, touch0 = false, touch1 = false;
      const edges = [];
      for (let c = 0; c < C; c++) if (ffind(c) === f) area += cArea[c];
      for (let h = 0; h < H; h++) {
        if (ffind(cyc[h]) !== f) continue;
        if (ffind(cyc[h ^ 1]) === f) continue; // slit: the same face on both sides
        const a = org(h), b = dst(h);
        let kind = 0;
        if (eB[h >> 1]) kind = P.kindOfMid([(vx[a] + vx[b]) / 2, (vy[a] + vy[b]) / 2]);
        if (kind === 2 || kind === 3) {
          if (Math.hypot(vx[b] - vx[a], vy[b] - vy[a]) > 1e-7) { if (kind === 2) touch0 = true; else touch1 = true; }
        }
        edges.push([vx[a], vy[a], vx[b], vy[b], kind]);
      }
      const out2 = { area, edges, touch0, touch1 };
      faceCache.set(f, out2);
      return out2;
    },
  };
}

/** Would the unfolded copy of this face be one piece? (Copies join only along fold lines the face touches.) */
export function faceConnects(P, F) { return P.n === 1 ? (F.touch0 || F.touch1) : (F.touch0 && F.touch1); }

/** Distance from the nearest layer image of a sheet point to the edges of a face. foldEdges: include fold-line edges. */
export function marginTo(F, imgs, foldEdges) {
  let d = Infinity;
  for (const e of F.edges) {
    if (!foldEdges && e[4] >= 2) continue;
    for (const q of imgs) { const v = distPointSeg(q[0], q[1], e[0], e[1], e[2], e[3]); if (v < d) d = v; }
  }
  return d;
}

// ---------------------------------------------------------------------------
// the real geometry as judge
// ---------------------------------------------------------------------------

export const snipIds = (P, idx) => idx.map((i) => [P.cands[i].a, P.cands[i].b]);

function inPolys(polys, p) {
  for (const poly of polys) {
    if (!pointInRing(p, poly.outer)) continue;
    let hole = false;
    for (const h of poly.holes) if (pointInRing(p, h)) { hole = true; break; }
    if (!hole) return true;
  }
  return false;
}

/** Plain check of one ordered snip list with the real geometry. */
export function realSolved(foldRef, snips, lamps, pins) {
  const fold = getFold(foldRef);
  const flake = unfold(fold, applySnips(fold, snips));
  return evaluate(flake, lamps, pins).solved;
}

/**
 * Is there an order of these snips that the real geometry calls solved?
 * Depth-first over orders; a prefix is dropped as soon as the piece it keeps has lost a pin
 * (paper never comes back). Returns the ordered [[idA, idB], ...] or null.
 */
export function findOrder(P, idx, lamps, pins, pinW) {
  const k = idx.length;
  if (k === 0) return realSolved(P.fold, [], lamps, pins) ? [] : null;
  const ids = snipIds(P, idx);
  const used = new Array(k).fill(false);
  const seq = [];
  const rec = () => {
    if (seq.length === k) {
      const flake = unfold(P.fold, applySnips(P.fold, seq));
      return evaluate(flake, lamps, pins).solved;
    }
    for (let i = 0; i < k; i++) {
      if (used[i]) continue;
      used[i] = true; seq.push(ids[i]);
      let alive = true;
      if (seq.length < k && pinW.length) {
        const w = applySnips(P.fold, seq);
        for (const p of pinW) if (!inPolys(w.polys, p)) { alive = false; break; }
      }
      if (alive && rec()) return true;
      used[i] = false; seq.pop();
    }
    return false;
  };
  return rec() ? seq.slice() : null;
}

// ---------------------------------------------------------------------------
// the solver's own verdict on one set of snips (used by tests to cross-check it against evaluate)
// ---------------------------------------------------------------------------

/**
 * What the solver believes about the face holding pins[0] (or `anchor`) after the snips in idx.
 * Returns null when that point is on a cut or outside; otherwise
 * {area, connected, pins: [{inFace, margin}], lamps: [{covered, margin, open}], solved, nearThreshold}.
 */
export function modelVerdict(P, idx, lamps, pins, anchor = null) {
  const A = arrange(P, idx);
  const p0 = anchor || wedgePoint(P, pins[0]);
  if (A.onCut(p0)) return null;
  const f = A.faceOf(p0);
  if (f < 0) return null;
  const F = A.face(f);
  const connected = faceConnects(P, F);
  let solved = connected, near = false;
  const pinsOut = pins.map((p) => {
    const w = wedgePoint(P, p);
    const inFace = !A.onCut(w) && A.faceOf(w) === f;
    const margin = marginTo(F, images(P, p), false);
    if (!inFace || margin < PIN_CLEAR) solved = false;
    if (Math.abs(margin - PIN_CLEAR) < 1e-6 || A.onCut(w)) near = true;
    return { inFace, margin };
  });
  const isOpen = A.openTest(f);
  const lampsOut = lamps.map((l) => {
    const w = wedgePoint(P, l);
    const g = A.onCut(w) ? -1 : A.faceOf(w);
    const covered = g === f;
    const margin = marginTo(F, images(P, l), true);
    const open = !covered && (g < 0 || isOpen(g));
    if (covered || open || margin < LAMP_CLEAR) solved = false;
    if (Math.abs(margin - LAMP_CLEAR) < 1e-6 || A.onCut(w) || g < 0) near = true;
    return { covered, margin, open };
  });
  return { area: F.area, connected, pins: pinsOut, lamps: lampsOut, solved, nearThreshold: near };
}
