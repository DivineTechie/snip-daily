/**
 * SNIP — flake-geometry.js
 * Single source of truth for the paper geometry. Dependency-free ES module,
 * runs unchanged in the browser and in Node (client + server replay).
 *
 *   node flake-geometry.js --test      run the self-test at the bottom
 *
 * COORDINATES ("sheet units")
 *   Origin at the centre of the sheet, x to the right, y DOWN (canvas
 *   convention). The square sheet is [-1,1] x [-1,1]. The round sheet is a
 *   unit disc, polygonised as a regular 72-gon (circumradius 1, a vertex
 *   every 5 degrees). Angles are measured from +x towards +y (clockwise on
 *   screen). Polygons are arrays of [x, y]. "Outer" rings have positive
 *   shoelace area, holes negative, so paper is always on the left of a
 *   directed boundary edge (in the abstract x/y plane).
 *
 * WHY A 72-GON AND NOT A HEXAGON OR A TRUE DISC
 *   The spec calls the Sixth/Twelfth sheet "round", and a round silhouette is
 *   what tells the two sheet families apart at a glance. A true disc would put
 *   arcs into every boolean; a hexagon would make the Sixth wedge a plain
 *   triangle that reads like an Eighth. A 72-gon is visually a circle (0.1 %
 *   sagitta), is invariant under both D3 and D6, puts a vertex on every mirror
 *   line and every 10-degree rim tick, and keeps all cutting on straight
 *   segments - so the same splitter proves par on the server.
 */

// ---------------------------------------------------------------------------
// numbers, vectors, affine maps
// ---------------------------------------------------------------------------

export const EPS = 1e-9;
/** Two points closer than this (sheet units) are the same vertex. */
export const TOL = 1e-7;
const RIM_SIDES = 72;
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** Clean float noise off values that are meant to be exact (multiples of 1/2); leave everything else at full precision. */
const snapNum = (v) => {
  const r = Math.round(v * 2) / 2;
  if (Math.abs(v - r) < 1e-12) return r === 0 ? 0 : r;
  return v;
};
const pt = (x, y) => [snapNum(x), snapNum(y)];
const polar = (r, a) => pt(r * Math.cos(a), r * Math.sin(a));

/** Affine map as [a,b,c,d,e,f]: x' = a*x + c*y + e, y' = b*x + d*y + f (same layout as canvas setTransform). */
export const IDENTITY = [1, 0, 0, 1, 0, 0];
const rotation = (phi) => [snapNum(Math.cos(phi)), snapNum(Math.sin(phi)), snapNum(-Math.sin(phi)), snapNum(Math.cos(phi)), 0, 0];
const reflection = (alpha) => {
  const c = snapNum(Math.cos(2 * alpha)), s = snapNum(Math.sin(2 * alpha));
  return [c, s, s, -c, 0, 0];
};
/** m after n (apply n first). */
export const compose = (m, n) => [
  snapNum(m[0] * n[0] + m[2] * n[1]), snapNum(m[1] * n[0] + m[3] * n[1]),
  snapNum(m[0] * n[2] + m[2] * n[3]), snapNum(m[1] * n[2] + m[3] * n[3]),
  snapNum(m[0] * n[4] + m[2] * n[5] + m[4]), snapNum(m[1] * n[4] + m[3] * n[5] + m[5]),
];
export const applyMatrix = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const det = (m) => m[0] * m[3] - m[1] * m[2];
const matEq = (m, n) => m.every((v, i) => Math.abs(v - n[i]) < 1e-9);

// ---------------------------------------------------------------------------
// polygon utilities
// ---------------------------------------------------------------------------

/** Signed shoelace area of a ring. */
export function ringArea(ring) {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const c = p[0] * q[1] - q[0] * p[1];
    a += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c;
  }
  if (Math.abs(a) < 1e-14) return ring[0].slice();
  return [cx / (3 * a), cy / (3 * a)];
}

/** Even-odd point-in-ring. Points exactly on the boundary are unspecified. */
export function pointInRing(p, ring) {
  let inside = false;
  const x = p[0], y = p[1];
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function distPointSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function distPointRing(p, ring) {
  let d = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) d = Math.min(d, distPointSeg(p, ring[i], ring[(i + 1) % n]));
  return d;
}

/** Drop vertices that sit on a straight run (or on a zero-width spike). */
function removeCollinear(ring) {
  let pts = ring.slice();
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (l < 1e-18 || Math.abs(cr) <= 1e-9 * Math.max(1e-6, l) + 1e-12) {
        pts.splice(i, 1); i--; changed = true;
      }
    }
  }
  return pts;
}

/** A point strictly inside a simple ring (works for concave rings). */
function interiorPoint(ring) {
  const n = ring.length;
  let k = 0;
  for (let i = 1; i < n; i++) if (ring[i][0] < ring[k][0] || (ring[i][0] === ring[k][0] && ring[i][1] < ring[k][1])) k = i;
  const v = ring[k], a = ring[(k - 1 + n) % n], b = ring[(k + 1) % n];
  const sign = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  let best = null, bestD = -1;
  for (let i = 0; i < n; i++) {
    const q = ring[i];
    if (q === v || q === a || q === b) continue;
    const d1 = sign(q, a, v), d2 = sign(q, v, b), d3 = sign(q, b, a);
    const neg = d1 < -1e-14 || d2 < -1e-14 || d3 < -1e-14, pos = d1 > 1e-14 || d2 > 1e-14 || d3 > 1e-14;
    if (neg && pos) continue; // outside triangle a-v-b
    const d = distPointSeg(q, a, b);
    if (d > bestD) { bestD = d; best = q; }
  }
  if (!best) return [(a[0] + v[0] + b[0]) / 3, (a[1] + v[1] + b[1]) / 3];
  return [(v[0] + best[0]) / 2, (v[1] + best[1]) / 2];
}

/** Vertex pool that merges points closer than TOL (grid hash with neighbour lookup). */
class VertexPool {
  constructor(tol = TOL) { this.tol = tol; this.cell = tol * 4; this.grid = new Map(); this.pts = []; }
  id(x, y) {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const bucket = this.grid.get((cx + dx) + ',' + (cy + dy));
      if (!bucket) continue;
      for (const i of bucket) {
        const p = this.pts[i];
        if (Math.abs(p[0] - x) <= this.tol && Math.abs(p[1] - y) <= this.tol) return i;
      }
    }
    const i = this.pts.length;
    this.pts.push([x, y]);
    const key = cx + ',' + cy;
    const bucket = this.grid.get(key);
    if (bucket) bucket.push(i); else this.grid.set(key, [i]);
    return i;
  }
}

function makeUF(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  return { find, union };
}

/** Split a closed vertex-id walk wherever it revisits a vertex (pinch points). */
function splitPinches(loop) {
  const out = [], stack = [], pos = new Map();
  for (const v of loop) {
    if (pos.has(v)) {
      const sub = stack.splice(pos.get(v));
      for (const s of sub) pos.delete(s);
      out.push(sub);
    }
    pos.set(v, stack.length);
    stack.push(v);
  }
  if (stack.length) out.push(stack);
  return out;
}

/** Turn a soup of signed loops into [{outer, holes}] (holes go to the smallest outer that contains them). */
function assemblePolygons(loops) {
  const outers = [], holes = [];
  for (const raw of loops) {
    const ring = removeCollinear(raw);
    if (ring.length < 3) continue;
    const a = ringArea(ring);
    if (Math.abs(a) < 1e-12) continue;
    if (a > 0) outers.push({ outer: ring, holes: [], area: a });
    else holes.push(ring);
  }
  outers.sort((p, q) => q.area - p.area);
  for (const h of holes) {
    let target = null;
    if (outers.length === 1) target = outers[0];
    else {
      const probe = interiorPoint(h);
      for (const o of outers) if (pointInRing(probe, o.outer) && (!target || o.area < target.area)) target = o;
    }
    if (target) target.holes.push(h);
  }
  return outers.map((o) => ({ outer: o.outer, holes: o.holes }));
}

// ---------------------------------------------------------------------------
// folds
// ---------------------------------------------------------------------------

/**
 * Each fold is a dihedral group D_n generated by n mirror lines through the
 * centre. The wedge (fundamental domain) is the sheet clipped to the angular
 * range [a0, a0 + 180/n] degrees. `steps` is the physical folding order: each
 * step has a crease line through the centre at `angle`, and `side` picks which
 * half-plane moves (reflected across the crease onto the rest of the stack).
 *
 * `grid` (square sheets) / `rings` (round sheets) set the snapped lattice.
 * Spacing is chosen so neighbouring ticks stay >= ~44 px apart when the wedge
 * fills a 360 px wide phone screen.
 */
const FOLD_DEFS = [
  { id: 'half', name: 'Half', glyph: '◐', sheet: 'square', mirrors: 1, a0: -90, grid: 4,
    steps: [{ angle: 90, side: 1 }] },
  { id: 'quarter', name: 'Quarter', glyph: '◔', sheet: 'square', mirrors: 2, a0: 0, grid: 4,
    steps: [{ angle: 90, side: 1 }, { angle: 0, side: -1 }] },
  { id: 'eighth', name: 'Eighth', glyph: '✳', sheet: 'square', mirrors: 4, a0: 0, grid: 6,
    steps: [{ angle: 90, side: 1 }, { angle: 0, side: -1 }, { angle: 45, side: 1 }] },
  { id: 'sixth', name: 'Sixth', glyph: '✻', sheet: 'round', mirrors: 3, a0: 0, rings: 6,
    steps: [{ angle: 0, side: -1 }, { angle: 120, side: 1 }, { angle: 60, side: 1 }] },
  { id: 'twelfth', name: 'Twelfth', glyph: '❋', sheet: 'round', mirrors: 6, a0: 0, rings: 6,
    steps: [{ angle: 0, side: -1 }, { angle: 120, side: 1 }, { angle: 60, side: 1 }, { angle: 30, side: 1 }] },
];

function sheetRadius(sheet, angle) {
  if (sheet === 'round') return 1;
  return 1 / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
}

function sheetOutline(sheet) {
  if (sheet === 'square') return [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const out = [];
  for (let i = 0; i < RIM_SIDES; i++) out.push(polar(1, (i * TAU) / RIM_SIDES));
  return out;
}

function buildFold(def) {
  const n = def.mirrors;
  const w = Math.PI / n;
  const a0 = def.a0 * DEG;
  const a1 = a0 + w;
  const e0 = polar(sheetRadius(def.sheet, a0), a0);
  const e1 = polar(sheetRadius(def.sheet, a1), a1);

  // wedge polygon (fundamental domain), positive orientation
  const wedge = [];
  if (n > 1) wedge.push([0, 0]);
  wedge.push(e0);
  if (def.sheet === 'square') {
    for (let k = -4; k <= 8; k++) {
      const ca = (45 + 90 * k) * DEG;
      if (ca > a0 + 1e-9 && ca < a1 - 1e-9) wedge.push(polar(Math.SQRT2, ca));
    }
  } else {
    const stepA = TAU / RIM_SIDES;
    for (let a = a0 + stepA; a < a1 - 1e-9; a += stepA) wedge.push(polar(1, a));
  }
  wedge.push(e1);

  // the 2n sectors: sector j covers [a0 + j*w, a0 + (j+1)*w]
  const sectors = [];
  for (let j = 0; j < 2 * n; j++) {
    const mirrored = j % 2 === 1;
    const matrix = mirrored ? reflection(a0 + ((j + 1) * w) / 2) : rotation(j * w);
    sectors.push({ index: j, mirrored, matrix, angle0: a0 + j * w, angle1: a0 + (j + 1) * w, stages: [matrix] });
  }

  // physical fold steps -> per-sector stage matrices (wedge -> stack position after k steps)
  const probe = polar(0.5, a0 + w / 2);
  const steps = def.steps.map((s, k) => {
    const ang = s.angle * DEG;
    const dir = polar(1, ang);
    const normal = pt(-Math.sin(ang) * s.side, Math.cos(ang) * s.side);
    const R = reflection(ang);
    const moves = [];
    let lo = 0, hi = 0; // extent of the crease inside the stack, along dir
    for (const sec of sectors) {
      const A = sec.stages[k];
      for (const e of [e0, e1]) {
        const q = applyMatrix(A, e);
        if (Math.abs(q[0] * normal[0] + q[1] * normal[1]) < 1e-9) {
          const t = q[0] * dir[0] + q[1] * dir[1];
          lo = Math.min(lo, t); hi = Math.max(hi, t);
        }
      }
      const p = applyMatrix(A, probe);
      if (p[0] * normal[0] + p[1] * normal[1] > 1e-9) { moves.push(sec.index); sec.stages.push(compose(R, A)); }
      else sec.stages.push(A);
    }
    return {
      index: k, angle: ang, dir, normal, reflection: R, moves,
      crease: { a: pt(dir[0] * lo, dir[1] * lo), b: pt(dir[0] * hi, dir[1] * hi) },
      layersBefore: 0, layersAfter: 0,
    };
  });
  for (const sec of sectors) {
    if (!matEq(sec.stages[steps.length], IDENTITY)) throw new Error(`fold ${def.id}: sector ${sec.index} does not land on the wedge`);
  }
  steps.forEach((s, k) => {
    // thickest part of the stack before / after this step
    const count = (stage) => {
      const seen = new Map();
      for (const sec of sectors) { const key = sec.stages[stage].map((v) => Math.round(v * 1e6)).join(','); seen.set(key, (seen.get(key) || 0) + 1); }
      return Math.max(...seen.values());
    };
    s.layersBefore = count(k); s.layersAfter = count(k + 1);
  });

  // crease rays left in the unfolded sheet, with the fold step that made them
  // and whether they read as valley or mountain from the face-up side.
  const creases = [];
  for (let j = 0; j < 2 * n; j++) {
    const A = sectors[(j - 1 + 2 * n) % (2 * n)], B = sectors[j];
    let step = -1;
    for (let k = 1; k <= steps.length; k++) {
      if (!matEq(A.stages[k - 1], B.stages[k - 1]) && matEq(A.stages[k], B.stages[k])) { step = k; break; }
    }
    if (step < 0) throw new Error(`fold ${def.id}: ray ${j} is never creased`);
    const faceUp = det(B.stages[step - 1]) * det(B.matrix) > 0;
    const ang = a0 + j * w;
    creases.push({ a: [0, 0], b: polar(sheetRadius(def.sheet, ang), ang), angle: ang, step, type: faceUp ? 'valley' : 'mountain' });
  }

  const fold = {
    id: def.id, name: def.name, glyph: def.glyph, sheet: def.sheet,
    mirrors: n, layers: 2 * n, wedgeAngle: w, a0, a1,
    wedge, edgeEnds: [e0, e1], outline: sheetOutline(def.sheet),
    sectors, steps, creases, grid: def.grid || 0, rings: def.rings || 0,
    lattice: [], latticeById: new Map(),
  };
  fold.lattice = buildLattice(fold);
  for (const p of fold.lattice) fold.latticeById.set(p.id, p);
  return fold;
}

/** Is p on one of the two mirror edges of the wedge? */
function onFoldLine(fold, p, tol = 1e-7) {
  for (const a of [fold.a0, fold.a1]) {
    const dx = Math.cos(a), dy = Math.sin(a);
    if (Math.abs(dx * p[1] - dy * p[0]) < tol && dx * p[0] + dy * p[1] > -tol) return true;
  }
  return false;
}

function onRim(fold, p, tol = 1e-7) {
  if (fold.sheet === 'square') return Math.max(Math.abs(p[0]), Math.abs(p[1])) > 1 - tol;
  return Math.hypot(p[0], p[1]) > Math.cos(Math.PI / RIM_SIDES) - tol;
}

/**
 * Classify a wedge edge: 'fold' (lies on a mirror line: closed, joins layers),
 * 'rim' (original sheet edge) or 'cut' (made by scissors).
 */
export function edgeKind(foldRef, a, b) {
  const fold = getFold(foldRef);
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (onFoldLine(fold, a) && onFoldLine(fold, b) && onFoldLine(fold, mid)) return 'fold';
  if (onRim(fold, a) && onRim(fold, b) && onRim(fold, mid)) return 'rim';
  return 'cut';
}

function wedgeContains(fold, p, tol = 1e-7) {
  if (pointInRing(p, fold.wedge)) return true;
  return distPointRing(p, fold.wedge) < tol;
}

function buildLattice(fold) {
  const pts = [];
  const kindOf = (p) => {
    const f = onFoldLine(fold, p), r = onRim(fold, p);
    if (Math.abs(p[0]) < 1e-9 && Math.abs(p[1]) < 1e-9) return 'tip';
    return f && r ? 'corner' : f ? 'fold' : r ? 'rim' : 'interior';
  };
  if (fold.sheet === 'square') {
    const g = fold.grid;
    for (let j = -g; j <= g; j++) for (let i = -g; i <= g; i++) {
      const p = pt(i / g, j / g);
      if (!wedgeContains(fold, p)) continue;
      pts.push({ id: `g${i}_${j}`, x: p[0], y: p[1], kind: kindOf(p), i, j });
    }
  } else {
    const K = fold.rings;
    pts.push({ id: 'p0_0', x: 0, y: 0, kind: 'tip', k: 0, j: 0 });
    for (let k = 1; k <= K; k++) {
      // arc spacing stays near 1/K: Sixth divides ring k into k parts, Twelfth into round(k/2)
      const m = Math.max(1, Math.round((k * fold.wedgeAngle) / (Math.PI / 3)));
      for (let j = 0; j <= m; j++) {
        const p = polar(k / K, fold.a0 + (fold.wedgeAngle * j) / m);
        pts.push({ id: `p${k}_${j}`, x: p[0], y: p[1], kind: kindOf(p), k, j });
      }
    }
  }
  return pts;
}

/** The five folds, in spec order. Frozen data; treat as read-only. */
export const FOLDS = FOLD_DEFS.map(buildFold);
const FOLD_BY_ID = new Map(FOLDS.map((f) => [f.id, f]));

/** Accepts a fold object or an id ('half' | 'quarter' | 'eighth' | 'sixth' | 'twelfth'). */
export function getFold(ref) {
  if (ref && typeof ref === 'object' && ref.wedge) return ref;
  const f = FOLD_BY_ID.get(String(ref).toLowerCase());
  if (!f) throw new Error(`unknown fold: ${ref}`);
  return f;
}

/** Lattice of a fold: [{id, x, y, kind: 'tip'|'fold'|'rim'|'corner'|'interior', ...}] with stable ids. */
export function lattice(foldRef) { return getFold(foldRef).lattice; }

/** Nearest lattice point to a wedge-space point (for tap snapping). */
export function nearestLatticePoint(foldRef, p) {
  let best = null, bd = Infinity;
  for (const q of getFold(foldRef).lattice) {
    const d = Math.hypot(q.x - p[0], q.y - p[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return { point: best, distance: bd };
}

// ---------------------------------------------------------------------------
// symmetry maps
// ---------------------------------------------------------------------------

/**
 * Fold a sheet point into the wedge (for ghost markers).
 * Returns {x, y, sector, mirrored}: sector is the index of the sector the
 * point came from, so applyMatrix(fold.sectors[sector].matrix, [x, y]) gives
 * the original point back.
 */
export function mapToWedge(foldRef, point) {
  const fold = getFold(foldRef);
  const x = Array.isArray(point) ? point[0] : point.x, y = Array.isArray(point) ? point[1] : point.y;
  const r = Math.hypot(x, y);
  if (r < 1e-12) return { x: 0, y: 0, sector: 0, mirrored: false };
  const w = fold.wedgeAngle;
  let t = (Math.atan2(y, x) - fold.a0) % TAU;
  if (t < 0) t += TAU;
  let j = Math.floor(t / w + 1e-12);
  if (j >= fold.layers) j = fold.layers - 1;
  let local = t - j * w;
  if (local < 0) local = 0;
  const mirrored = j % 2 === 1;
  if (mirrored) local = w - local;
  const a = fold.a0 + local;
  return { x: snapNum(r * Math.cos(a)), y: snapNum(r * Math.sin(a)), sector: j, mirrored };
}

/** All mirror copies of a wedge point on the sheet (one per layer; duplicates on mirror lines are kept). */
export function wedgeToSheet(foldRef, point) {
  const fold = getFold(foldRef);
  const p = Array.isArray(point) ? point : [point.x, point.y];
  return fold.sectors.map((s) => applyMatrix(s.matrix, p));
}

/**
 * Affine map taking the wedge to where sector `sectorIndex` sits while
 * folding. progress = 0 is the flat sheet, progress = fold.steps.length is the
 * finished wedge; the fractional part animates the step in flight as an
 * orthographic view of the flap rotating about its crease.
 * Returns {matrix, lift, moving}: lift in [0,1] peaks when the flap stands upright.
 */
export function stageMatrix(foldRef, sectorIndex, progress) {
  const fold = getFold(foldRef);
  const sec = fold.sectors[sectorIndex];
  const m = fold.steps.length;
  const p = Math.max(0, Math.min(m, progress));
  const k = Math.min(m - 1, Math.floor(p));
  const tau = p - k;
  const base = sec.stages[k];
  if (tau <= 0) return { matrix: base, lift: 0, moving: false };
  if (tau >= 1 || !fold.steps[k].moves.includes(sectorIndex)) return { matrix: sec.stages[k + 1], lift: 0, moving: false };
  const nrm = fold.steps[k].normal;
  const s = 1 - Math.cos(Math.PI * tau); // 0 -> flat, 2 -> fully reflected
  const F = [1 - s * nrm[0] * nrm[0], -s * nrm[0] * nrm[1], -s * nrm[0] * nrm[1], 1 - s * nrm[1] * nrm[1], 0, 0];
  return { matrix: compose(F, base), lift: Math.sin(Math.PI * tau), moving: true };
}

// ---------------------------------------------------------------------------
// planar arrangement -> faces   (the polygon splitter)
// ---------------------------------------------------------------------------

/**
 * Build the planar subdivision induced by a set of straight segments and
 * report its bounded faces.
 *   segments: [{a, b, boundary}] - boundary segments are directed with paper on
 *   their left; non-boundary segments are cuts (paper, or nothing, on both sides).
 * Returns {pts, faces}: each face = {area, paper, loops (vertex-id rings), slits}.
 */
function planarFaces(segments) {
  const pool = new VertexPool();
  const segs = segments.filter((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) > TOL);
  const n = segs.length;
  const splits = segs.map(() => [0, 1]);

  // 1. every pairwise intersection becomes a split point
  for (let i = 0; i < n; i++) {
    const A = segs[i];
    const px = A.a[0], py = A.a[1], rx = A.b[0] - px, ry = A.b[1] - py;
    const rl = Math.hypot(rx, ry);
    for (let j = i + 1; j < n; j++) {
      const B = segs[j];
      const qx = B.a[0], qy = B.a[1], sx = B.b[0] - qx, sy = B.b[1] - qy;
      const sl = Math.hypot(sx, sy);
      const rxs = rx * sy - ry * sx;
      const qpx = qx - px, qpy = qy - py;
      if (Math.abs(rxs) <= 1e-11 * rl * sl) {
        if (Math.abs(qpx * ry - qpy * rx) / rl > TOL) continue; // parallel, apart
        const t0 = (qpx * rx + qpy * ry) / (rl * rl);
        const t1 = t0 + (sx * rx + sy * ry) / (rl * rl);
        if (t0 > 0 && t0 < 1) splits[i].push(t0);
        if (t1 > 0 && t1 < 1) splits[i].push(t1);
        const u0 = -(qpx * sx + qpy * sy) / (sl * sl);
        const u1 = u0 + (rx * sx + ry * sy) / (sl * sl);
        if (u0 > 0 && u0 < 1) splits[j].push(u0);
        if (u1 > 0 && u1 < 1) splits[j].push(u1);
      } else {
        const t = (qpx * sy - qpy * sx) / rxs;
        const u = (qpx * ry - qpy * rx) / rxs;
        const et = TOL / rl, eu = TOL / sl;
        if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) continue;
        if (t > et && t < 1 - et) splits[i].push(t);
        if (u > eu && u < 1 - eu) splits[j].push(u);
      }
    }
  }

  // 2. unique undirected edges
  const eU = [], eV = [], eDir = [], eSeen = [];
  const eKey = new Map();
  segs.forEach((S, i) => {
    const ts = splits[i].sort((a, b) => a - b);
    let prev = pool.id(S.a[0], S.a[1]);
    for (let k = 1; k < ts.length; k++) {
      const t = ts[k];
      const cur = t === 1 ? pool.id(S.b[0], S.b[1]) : pool.id(S.a[0] + (S.b[0] - S.a[0]) * t, S.a[1] + (S.b[1] - S.a[1]) * t);
      if (cur === prev) continue;
      const lo = Math.min(prev, cur), hi = Math.max(prev, cur);
      const key = lo + '_' + hi;
      let e = eKey.get(key);
      if (e === undefined) { e = eU.length; eKey.set(key, e); eU.push(lo); eV.push(hi); eDir.push(0); eSeen.push(false); }
      if (S.boundary) {
        const d = prev === lo ? 1 : -1;
        if (!eSeen[e]) { eSeen[e] = true; eDir[e] = d; }
        else if (eDir[e] !== d) eDir[e] = 0; // paper on both sides: a zero-width seam, i.e. a slit
      }
      prev = cur;
    }
  });
  const E = eU.length, H = 2 * E, P = pool.pts;
  const org = (h) => (h & 1 ? eV[h >> 1] : eU[h >> 1]);
  const dst = (h) => (h & 1 ? eU[h >> 1] : eV[h >> 1]);

  // 3. rotation system: next(h) = the half-edge leaving dst(h) just clockwise of twin(h)
  const out = P.map(() => []);
  for (let h = 0; h < H; h++) out[org(h)].push(h);
  const ang = new Float64Array(H);
  for (let h = 0; h < H; h++) { const a = P[org(h)], b = P[dst(h)]; ang[h] = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  const slot = new Int32Array(H);
  for (const list of out) { list.sort((p, q) => ang[p] - ang[q]); list.forEach((h, i) => { slot[h] = i; }); }
  const next = new Int32Array(H);
  for (let h = 0; h < H; h++) {
    const list = out[dst(h)];
    next[h] = list[(slot[h ^ 1] - 1 + list.length) % list.length];
  }

  // 4. face cycles
  const cyc = new Int32Array(H).fill(-1);
  const cycles = [];
  for (let h0 = 0; h0 < H; h0++) {
    if (cyc[h0] >= 0) continue;
    const id = cycles.length, hs = [];
    let area = 0, h = h0;
    do {
      cyc[h] = id; hs.push(h);
      const a = P[org(h)], b = P[dst(h)];
      area += a[0] * b[1] - b[0] * a[1];
      h = next[h];
    } while (h !== h0);
    cycles.push({ id, hs, area: area / 2 });
  }

  // 5. connected components; the most negative cycle of each is its outer contour
  const comp = makeUF(P.length);
  for (let e = 0; e < E; e++) comp.union(eU[e], eV[e]);
  const compOuter = new Map();
  for (const c of cycles) {
    const k = comp.find(org(c.hs[0]));
    c.comp = k;
    const cur = compOuter.get(k);
    if (!cur || c.area < cur.area) compOuter.set(k, c);
  }
  for (const c of cycles) c.outer = compOuter.get(c.comp) === c;
  const bounded = cycles.filter((c) => !c.outer);

  // 6. nest components: an outer contour is a hole of the smallest bounded cycle around it
  const UNBOUNDED = cycles.length;
  const faceUF = makeUF(cycles.length + 1);
  const ringOf = (c) => c.hs.map((h) => P[org(h)]);
  for (const oc of compOuter.values()) {
    const probe = P[org(oc.hs[0])];
    let parent = null;
    for (const b of bounded) {
      if (b.comp === oc.comp) continue;
      if ((!parent || b.area < parent.area) && pointInRing(probe, ringOf(b))) parent = b;
    }
    faceUF.union(oc.id, parent ? parent.id : UNBOUNDED);
  }

  // 7. paper / not paper. Boundary edges say it directly; cuts carry it across.
  const statUF = makeUF(cycles.length + 1);
  for (let c = 0; c <= cycles.length; c++) statUF.union(c, faceUF.find(c));
  for (let e = 0; e < E; e++) if (eDir[e] === 0) statUF.union(cyc[2 * e], cyc[2 * e + 1]);
  const status = new Map();
  status.set(statUF.find(UNBOUNDED), -1);
  for (let e = 0; e < E; e++) {
    if (eDir[e] === 0) continue;
    const hp = eDir[e] > 0 ? 2 * e : 2 * e + 1;
    const kp = statUF.find(cyc[hp]), kn = statUF.find(cyc[hp ^ 1]);
    if (!status.has(kp)) status.set(kp, 1);
    if (!status.has(kn)) status.set(kn, -1);
  }

  // 8. assemble faces
  const groups = new Map();
  for (const c of cycles) {
    const k = faceUF.find(c.id);
    if (k === faceUF.find(UNBOUNDED)) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const faces = [];
  for (const group of groups.values()) {
    const inFace = new Uint8Array(H);
    let area = 0;
    for (const c of group) { area += c.area; for (const h of c.hs) inFace[h] = 1; }
    const isSlit = (h) => inFace[h] === 1 && inFace[h ^ 1] === 1;
    const slits = [];
    const seen = new Uint8Array(H);
    const loops = [];
    for (const c of group) for (const h0 of c.hs) {
      if (isSlit(h0)) { if (!(h0 & 1)) slits.push([P[org(h0)].slice(), P[dst(h0)].slice()]); continue; }
      if (seen[h0]) continue;
      const loop = [];
      let h = h0, guard = 0;
      do {
        seen[h] = 1; loop.push(org(h));
        let nx = next[h];
        while (isSlit(nx)) nx = next[nx ^ 1];
        h = nx;
      } while (h !== h0 && ++guard < 4 * H + 8);
      for (const sub of splitPinches(loop)) loops.push(sub.map((v) => P[v].slice()));
    }
    const polys = assemblePolygons(loops);
    faces.push({ area, paper: status.get(statUF.find(group[0].id)) === 1, polys, slits });
  }
  return faces;
}

// ---------------------------------------------------------------------------
// applySnips
// ---------------------------------------------------------------------------

function resolvePoint(fold, ref) {
  if (typeof ref === 'string') {
    const p = fold.latticeById.get(ref);
    return p ? [p.x, p.y] : null;
  }
  if (Array.isArray(ref) && ref.length === 2 && typeof ref[0] === 'number') return [ref[0], ref[1]];
  if (ref && typeof ref.x === 'number') return [ref.x, ref.y];
  return null;
}

function slitLength(slits) {
  let l = 0;
  for (const s of slits) l += Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]);
  return l;
}

function polysArea(polys) {
  let a = 0;
  for (const p of polys) { a += ringArea(p.outer); for (const h of p.holes) a += ringArea(h); }
  return a;
}

/**
 * Apply straight snips to the folded wedge.
 *
 *   snips: [[idA, idB], ...] - pairs of lattice point ids ({a, b} objects and
 *          raw [x, y] wedge points are also accepted, e.g. for previews).
 *
 * Rule implemented: a snip is a straight slit through every layer. Whenever
 * the slits made so far (together with the paper's edge) close off a region,
 * the paper falls into pieces and only the LARGEST piece is kept; everything
 * else drops away as offcuts. Ties go to the piece nearer the centre of the
 * sheet. A V-notch is therefore two snips: the first leaves a slit, the second
 * frees the triangle.
 *
 * Returns {
 *   fold,                 fold id
 *   polys: [{outer, holes}],   the remaining wedge piece (normally exactly one)
 *   slits: [[p, q], ...],      cuts that have not closed anything yet
 *   offcuts: [{snip, outer, holes, area}],   pieces that fell, in order
 *   log: [{snip, a, b, effect: 'cut'|'slit'|'none'|'invalid', fell}],
 *   area                   remaining wedge area
 * }
 *
 * LIMITS (also in README): straight segments only; points merge within 1e-7
 * units, so features thinner than that collapse; a snip running exactly along
 * a fold edge is a no-op (it does not separate the layers); O(n^2) segment
 * intersection per snip, fine for the tens of snips a puzzle can hold.
 */
export function applySnips(foldRef, snips = []) {
  const fold = getFold(foldRef);
  let polys = [{ outer: fold.wedge.map((p) => p.slice()), holes: [] }];
  let slits = [];
  const offcuts = [], log = [];

  snips.forEach((snip, index) => {
    const ra = Array.isArray(snip) ? snip[0] : snip && snip.a;
    const rb = Array.isArray(snip) ? snip[1] : snip && snip.b;
    const a = resolvePoint(fold, ra), b = resolvePoint(fold, rb);
    if (!a || !b || Math.hypot(a[0] - b[0], a[1] - b[1]) <= TOL) {
      log.push({ snip: index, a, b, effect: 'invalid', fell: 0 });
      return;
    }
    const segs = [];
    for (const poly of polys) for (const ring of [poly.outer, ...poly.holes]) {
      for (let i = 0; i < ring.length; i++) segs.push({ a: ring[i], b: ring[(i + 1) % ring.length], boundary: true });
    }
    for (const s of slits) segs.push({ a: s[0], b: s[1], boundary: false });
    segs.push({ a, b, boundary: false });

    const faces = planarFaces(segs).filter((f) => f.paper && f.polys.length);
    if (!faces.length) { log.push({ snip: index, a, b, effect: 'none', fell: 0 }); return; }
    const centreDist = (f) => { const c = ringCentroid(f.polys[0].outer); return Math.hypot(c[0], c[1]); };
    faces.sort((p, q) => (Math.abs(q.area - p.area) > 1e-9 ? q.area - p.area : centreDist(p) - centreDist(q)));
    const keep = faces[0];
    const before = slitLength(slits);
    let fell = 0;
    for (const f of faces.slice(1)) {
      if (f.area < 1e-10) continue;
      for (const p of f.polys) { offcuts.push({ snip: index, outer: p.outer, holes: p.holes, area: polysArea([p]) }); fell++; }
    }
    polys = keep.polys;
    slits = keep.slits;
    const effect = fell ? 'cut' : slitLength(slits) > before + 1e-9 ? 'slit' : 'none';
    log.push({ snip: index, a, b, effect, fell });
  });

  return { fold: fold.id, polys, slits, offcuts, log, area: polysArea(polys) };
}

// ---------------------------------------------------------------------------
// unfold
// ---------------------------------------------------------------------------

/**
 * Unfold a cut wedge into the full flake by applying the fold's symmetry group.
 *
 *   wedge: the object returned by applySnips, or a bare [{outer, holes}] array.
 *
 * Mirror copies are welded along the fold lines (coincident opposite edges
 * cancel exactly because neighbouring copies are mirror images), the remaining
 * boundary edges are stitched into loops, and loops are sorted into outlines
 * and holes. Pieces that only touch at a single point count as separate.
 *
 * Returns {
 *   fold, sheet,
 *   polygons: [{outer, holes}],   the flake (several entries = it fell apart)
 *   slits:    [[p, q], ...],      unclosed cuts, repeated in every layer
 *   creases:  [{a, b, angle, step, type: 'valley'|'mountain'}],  full rays centre -> rim
 *   pieces, connected, area
 * }
 */
export function unfold(foldRef, wedge) {
  const fold = getFold(foldRef);
  const polys = Array.isArray(wedge) ? wedge : wedge.polys;
  const slitsIn = Array.isArray(wedge) ? [] : wedge.slits || [];
  const pool = new VertexPool();
  const edges = new Map();

  for (const sec of fold.sectors) {
    for (const poly of polys) for (const ring of [poly.outer, ...poly.holes]) {
      const ids = ring.map((p) => { const q = applyMatrix(sec.matrix, p); return pool.id(q[0], q[1]); });
      if (sec.mirrored) ids.reverse();
      for (let i = 0; i < ids.length; i++) {
        const u = ids[i], v = ids[(i + 1) % ids.length];
        if (u === v) continue;
        const rk = v + '_' + u;
        if (edges.has(rk)) edges.delete(rk); else edges.set(u + '_' + v, [u, v]);
      }
    }
  }

  const P = pool.pts;
  const out = new Map();
  for (const e of edges.values()) { if (!out.has(e[0])) out.set(e[0], []); out.get(e[0]).push(e); }
  const used = new Set();
  const loops = [];
  for (const e0 of edges.values()) {
    if (used.has(e0)) continue;
    const loop = [];
    let e = e0, guard = 0;
    while (e && !used.has(e) && guard++ < edges.size + 8) {
      used.add(e); loop.push(e[0]);
      const u = P[e[0]], v = P[e[1]];
      const cand = out.get(e[1]) || [];
      const back = Math.atan2(u[1] - v[1], u[0] - v[0]);
      let best = null, bd = Infinity;
      for (const c of cand) {
        const w = P[c[1]];
        let d = back - Math.atan2(w[1] - v[1], w[0] - v[0]);
        while (d <= 1e-12) d += TAU;
        while (d > TAU + 1e-12) d -= TAU;
        if (d < bd) { bd = d; best = c; }
      }
      e = best;
    }
    for (const sub of splitPinches(loop)) loops.push(sub.map((v) => P[v].slice()));
  }
  const polygons = assemblePolygons(loops);

  const slits = [], slitSeen = new Set();
  for (const sec of fold.sectors) for (const s of slitsIn) {
    const a = applyMatrix(sec.matrix, s[0]), b = applyMatrix(sec.matrix, s[1]);
    const ia = pool.id(a[0], a[1]), ib = pool.id(b[0], b[1]);
    const key = Math.min(ia, ib) + '_' + Math.max(ia, ib);
    if (slitSeen.has(key)) continue;
    slitSeen.add(key); slits.push([a, b]);
  }

  return {
    fold: fold.id, sheet: fold.sheet, polygons, slits,
    creases: fold.creases.map((c) => ({ ...c })),
    pieces: polygons.length, connected: polygons.length === 1, area: polysArea(polygons),
  };
}

// ---------------------------------------------------------------------------
// evaluate
// ---------------------------------------------------------------------------

const xy = (p) => (Array.isArray(p) ? p : [p.x, p.y]);

/** Is the sheet point under paper? */
export function flakeContains(flake, point) {
  const p = xy(point);
  for (const poly of flake.polygons) {
    if (!pointInRing(p, poly.outer)) continue;
    let inHole = false;
    for (const h of poly.holes) if (pointInRing(p, h)) { inHole = true; break; }
    if (!inHole) return true;
  }
  return false;
}

/** Distance from a sheet point to the nearest paper edge. */
export function flakeEdgeDistance(flake, point) {
  const p = xy(point);
  let d = Infinity;
  for (const poly of flake.polygons) {
    d = Math.min(d, distPointRing(p, poly.outer));
    for (const h of poly.holes) d = Math.min(d, distPointRing(p, h));
  }
  return d;
}

export const DEFAULT_CLEARANCE = { lamp: 0.05, pin: 0.035 };

/**
 * Judge a flake against lamps and pins (sheet coordinates, [x, y] or {x, y}).
 *
 *   lamp lit      <=> it shines through a HOLE: no paper within `lampClearance`
 *                     of the lamp centre, and paper all the way round it.
 *                     `through` says whether an uncovered lamp sits in an
 *                     enclosed 'hole' or in the 'open' (a notch in the outline,
 *                     or the space outside it). A lamp in the open is uncovered
 *                     but NOT lit: trimming the sheet's edge is not a hole.
 *                     Pass {allowOpen: true} for the loose reading (uncovered =
 *                     lit), which the game does not use.
 *   pin holding   <=> paper under the pin, at least `pinClearance` from any edge.
 *   connected     <=> the flake is one piece (point contacts do not count).
 *
 * Returns {lamps: [{x, y, lit, covered, margin, through}], pins: [{x, y, holding, margin}],
 *          connected, pieces, litCount, holdingCount, solved}.
 */
export function evaluate(flake, lamps = [], pins = [], opts = {}) {
  const lampClear = opts.lampClearance ?? DEFAULT_CLEARANCE.lamp;
  const pinClear = opts.pinClearance ?? DEFAULT_CLEARANCE.pin;
  const allowOpen = opts.allowOpen === true;
  const L = lamps.map((l) => {
    const p = xy(l);
    const covered = flakeContains(flake, p);
    const d = flakeEdgeDistance(flake, p);
    const enclosed = !covered && flake.polygons.some((poly) => pointInRing(p, poly.outer));
    return { x: p[0], y: p[1], covered, margin: covered ? -d : d, lit: !covered && d >= lampClear - 1e-9 && (enclosed || allowOpen), through: covered ? null : enclosed ? 'hole' : 'open' };
  });
  const Pn = pins.map((q) => {
    const p = xy(q);
    const covered = flakeContains(flake, p);
    const d = flakeEdgeDistance(flake, p);
    return { x: p[0], y: p[1], covered, margin: covered ? d : -d, holding: covered && d >= pinClear - 1e-9 };
  });
  const litCount = L.filter((l) => l.lit).length, holdingCount = Pn.filter((p) => p.holding).length;
  return {
    lamps: L, pins: Pn, connected: flake.connected, pieces: flake.pieces, litCount, holdingCount,
    solved: flake.connected && litCount === L.length && holdingCount === Pn.length,
  };
}

/**
 * Why a fold is illegal or cheap for a puzzle: lamps and pins folded onto the
 * wedge. `conflicts` lists lamp/pin pairs that land within `tol` of each other
 * (that fold can never be solved); `stacks` groups lamps sharing one wedge spot.
 */
export function foldConflicts(foldRef, lamps = [], pins = [], tol = DEFAULT_CLEARANCE.lamp + DEFAULT_CLEARANCE.pin) {
  const fold = getFold(foldRef);
  const wl = lamps.map((l) => mapToWedge(fold, xy(l))), wp = pins.map((p) => mapToWedge(fold, xy(p)));
  const conflicts = [];
  wl.forEach((l, i) => wp.forEach((p, j) => { if (Math.hypot(l.x - p.x, l.y - p.y) < tol) conflicts.push({ lamp: i, pin: j }); }));
  const stacks = [];
  wl.forEach((l, i) => {
    const s = stacks.find((g) => Math.hypot(g.x - l.x, g.y - l.y) < 1e-6);
    if (s) s.lamps.push(i); else stacks.push({ x: l.x, y: l.y, lamps: [i] });
  });
  return { legal: conflicts.length === 0, conflicts, stacks };
}

/** Convenience: snips -> wedge -> flake -> evaluation in one call. */
export function cutAndUnfold(foldRef, snips, lamps = [], pins = [], opts) {
  const wedge = applySnips(foldRef, snips);
  const flake = unfold(foldRef, wedge);
  return { wedge, flake, evaluation: evaluate(flake, lamps, pins, opts) };
}

// ---------------------------------------------------------------------------
// self-test:  node flake-geometry.js --test
// ---------------------------------------------------------------------------

function selfTest() {
  let pass = 0, fail = 0;
  const failures = [];
  const check = (name, cond, extra = '') => {
    if (cond) pass++;
    else { fail++; failures.push(name + (extra ? ` (${extra})` : '')); }
  };
  const near = (a, b, e = 1e-7) => Math.abs(a - b) <= e;
  const holesOf = (flake) => flake.polygons.reduce((acc, p) => acc.concat(p.holes), []);
  const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // --- every fold: group, wedge, lattice, plain unfold ----------------------
  const expectLattice = { half: 45, quarter: 25, eighth: 28, sixth: 28, twelfth: 19 };
  const expectLayers = { half: 2, quarter: 4, eighth: 8, sixth: 6, twelfth: 12 };
  const roundArea = (RIM_SIDES / 2) * Math.sin(TAU / RIM_SIDES);
  for (const fold of FOLDS) {
    const id = fold.id;
    const sheetArea = fold.sheet === 'square' ? 4 : roundArea;
    check(`${id}: layer count`, fold.layers === expectLayers[id] && fold.sectors.length === fold.layers);
    check(`${id}: wedge area x layers = sheet area`, near(ringArea(fold.wedge) * fold.layers, sheetArea));
    check(`${id}: every sector folds onto the wedge`, fold.sectors.every((s) => matEq(s.stages[fold.steps.length], IDENTITY)));
    check(`${id}: fold steps double up to the layer count`, fold.steps[fold.steps.length - 1].layersAfter === fold.layers);
    check(`${id}: lattice size`, fold.lattice.length === expectLattice[id], String(fold.lattice.length));
    check(`${id}: lattice ids unique`, new Set(fold.lattice.map((p) => p.id)).size === fold.lattice.length);
    check(`${id}: lattice inside wedge`, fold.lattice.every((p) => wedgeContains(fold, [p.x, p.y])));
    check(`${id}: lattice has tip, fold, rim and interior points`, ['tip', 'fold', 'rim', 'interior'].every((k) => fold.lattice.some((p) => p.kind === k)));
    check(`${id}: creases = one ray per sector`, fold.creases.length === fold.layers);
    check(`${id}: first fold is all valley`, fold.creases.filter((c) => c.step === 1).every((c) => c.type === 'valley'));
    if (fold.mirrors > 1) check(`${id}: later folds leave mountains too`, fold.creases.some((c) => c.type === 'mountain'));

    const flake = unfold(fold, applySnips(fold, []));
    check(`${id}: uncut unfold is one piece without holes`, flake.pieces === 1 && flake.polygons[0].holes.length === 0);
    check(`${id}: uncut unfold area`, near(flake.area, sheetArea, 1e-6), String(flake.area));
    check(`${id}: uncut outline vertex count`, flake.polygons[0].outer.length === (fold.sheet === 'square' ? 4 : RIM_SIDES), String(flake.polygons[0].outer.length));

    const r = rng(7 + fold.layers);
    let mapOk = true, backOk = true;
    for (let i = 0; i < 200; i++) {
      const p = fold.sheet === 'square' ? [r() * 2 - 1, r() * 2 - 1] : (() => { const a = r() * TAU, d = Math.sqrt(r()) * 0.98; return [d * Math.cos(a), d * Math.sin(a)]; })();
      const m = mapToWedge(fold, p);
      if (!wedgeContains(fold, [m.x, m.y], 1e-6)) mapOk = false;
      const q = applyMatrix(fold.sectors[m.sector].matrix, [m.x, m.y]);
      if (!near(q[0], p[0], 1e-9) || !near(q[1], p[1], 1e-9)) backOk = false;
    }
    check(`${id}: mapToWedge lands in the wedge`, mapOk);
    check(`${id}: mapToWedge sector maps back to the point`, backOk);
    check(`${id}: stageMatrix(0) is the flat sheet`, fold.sectors.every((s) => matEq(stageMatrix(fold, s.index, 0).matrix, s.matrix)));
    check(`${id}: stageMatrix(end) is the wedge`, fold.sectors.every((s) => matEq(stageMatrix(fold, s.index, fold.steps.length).matrix, IDENTITY)));
  }
  const vm = (id) => { const c = getFold(id).creases; return [c.filter((x) => x.type === 'valley').length, c.filter((x) => x.type === 'mountain').length].join('/'); };
  check('half creases valley/mountain = 2/0', vm('half') === '2/0', vm('half'));
  check('quarter creases valley/mountain = 3/1', vm('quarter') === '3/1', vm('quarter'));
  check('eighth creases valley/mountain = 5/3', vm('eighth') === '5/3', vm('eighth'));
  check('sixth creases valley/mountain = 4/2', vm('sixth') === '4/2', vm('sixth'));
  check('twelfth creases valley/mountain = 7/5', vm('twelfth') === '7/5', vm('twelfth'));

  // --- V-notch on a fold edge -> diamond / kite hole ------------------------
  {
    const w1 = applySnips('quarter', [['g1_0', 'g2_1']]);
    check('quarter V-notch: first snip is only a slit', w1.log[0].effect === 'slit' && w1.offcuts.length === 0 && w1.slits.length === 1);
    const w = applySnips('quarter', [['g1_0', 'g2_1'], ['g2_1', 'g3_0']]);
    check('quarter V-notch: second snip frees the triangle', w.log[1].effect === 'cut' && w.offcuts.length === 1 && near(w.offcuts[0].area, 0.0625));
    check('quarter V-notch: wedge area', near(w.area, 1 - 0.0625) && w.slits.length === 0);
    const f = unfold('quarter', w);
    const hs = holesOf(f);
    check('quarter V-notch: two diamond holes', hs.length === 2 && hs.every((h) => h.length === 4 && near(Math.abs(ringArea(h)), 0.125)), JSON.stringify(hs.map((h) => h.length)));
    check('quarter V-notch: flake stays one piece', f.connected && f.pieces === 1);
    const ev = evaluate(f, [[0.5, 0], [-0.5, 0], [0.5, 0.5], [0.5, 0.21]], [[0.5, 0.5], [0.5, 0.02], [0, 0], [0.5, 0.26]]);
    check('evaluate: lamp in a diamond is lit', ev.lamps[0].lit && ev.lamps[1].lit && ev.lamps[0].through === 'hole');
    check('evaluate: lamp under paper is not lit', !ev.lamps[2].lit && ev.lamps[2].covered);
    check('evaluate: lamp too close to the cut edge is not lit', !ev.lamps[3].lit && !ev.lamps[3].covered);
    check('evaluate: pin on paper holds', ev.pins[0].holding && ev.pins[2].holding);
    check('evaluate: pin over a hole drops', !ev.pins[1].holding);
    check('evaluate: pin hugging a cut edge drops', !ev.pins[3].holding && ev.pins[3].covered);
    check('evaluate: counts and solved flag', ev.litCount === 2 && ev.holdingCount === 2 && ev.solved === false);
    check('evaluate: solved when every goal is met', evaluate(f, [[0.5, 0], [-0.5, 0]], [[0, 0], [0.5, 0.5]]).solved === true);
  }
  for (const [id, a, apex, b, count] of [['eighth', 'g2_0', 'g3_1', 'g4_0', 4], ['sixth', 'p2_0', 'p3_1', 'p4_0', 3], ['twelfth', 'p2_0', 'p3_1', 'p4_0', 6], ['half', 'g0_-1', 'g1_0', 'g0_1', 1]]) {
    const f = unfold(id, applySnips(id, [[a, apex], [apex, b]]));
    const hs = holesOf(f);
    check(`${id} V-notch on a fold edge: ${count} kite holes`, hs.length === count && hs.every((h) => h.length === 4) && f.connected, JSON.stringify(hs.map((h) => h.length)));
  }
  {
    const f = unfold('eighth', applySnips('eighth', [['g3_3', 'g5_3'], ['g5_3', 'g5_5']]));
    const hs = holesOf(f);
    check('eighth V-notch on the diagonal fold: 4 square holes', hs.length === 4 && hs.every((h) => h.length === 4 && near(Math.abs(ringArea(h)), 1 / 9)));
  }

  // --- corner cut ------------------------------------------------------------
  {
    const w = applySnips('quarter', [['g4_2', 'g2_4']]);
    check('corner cut: one snip, one offcut', w.log[0].effect === 'cut' && w.offcuts.length === 1 && near(w.offcuts[0].area, 0.125));
    const f = unfold('quarter', w);
    check('corner cut: octagon outline, no holes', f.pieces === 1 && f.polygons[0].outer.length === 8 && f.polygons[0].holes.length === 0 && near(f.area, 3.5));
    const ev = evaluate(f, [[0.9, 0.9]], [[0.9, 0.9]]);
    check('corner cut: lamp past the cut is in the open and NOT lit, pin there drops', !ev.lamps[0].lit && !ev.lamps[0].covered && ev.lamps[0].through === 'open' && !ev.pins[0].holding);
  }

  // --- tip cut -> centre hole -----------------------------------------------
  {
    const f = unfold('eighth', applySnips('eighth', [['g2_0', 'g2_2']]));
    const hs = holesOf(f);
    check('eighth tip cut: one square centre hole', hs.length === 1 && hs[0].length === 4 && near(Math.abs(ringArea(hs[0])), 4 / 9) && pointInRing([0, 0], hs[0]));
    check('eighth tip cut: centre lamp lit, flake connected', evaluate(f, [[0, 0]], []).solved);
    const f12 = unfold('twelfth', applySnips('twelfth', [['p2_0', 'p2_1']]));
    const h12 = holesOf(f12);
    check('twelfth tip cut: 12-gon centre hole', h12.length === 1 && h12[0].length === 12 && f12.connected);
    const f6 = unfold('sixth', applySnips('sixth', [['p2_0', 'p2_2']]));
    check('sixth tip cut: hexagon centre hole', holesOf(f6).length === 1 && holesOf(f6)[0].length === 6);
    const f2 = unfold('half', applySnips('half', [['g0_-1', 'g1_0'], ['g1_0', 'g0_1']]));
    check('half centre notch: diamond around the centre', holesOf(f2).length === 1 && pointInRing([0, 0], holesOf(f2)[0]));
  }

  // --- a cut that disconnects the flake -------------------------------------
  {
    const w = applySnips('quarter', [['g1_0', 'g1_4']]);
    check('disconnect: the smaller strip falls', w.offcuts.length === 1 && near(w.area, 0.75));
    const f = unfold('quarter', w);
    check('disconnect: flake is two pieces', f.pieces === 2 && !f.connected, String(f.pieces));
    check('disconnect: evaluate refuses to call it solved', evaluate(f, [], [[0.5, 0.5]]).solved === false && evaluate(f, [], []).connected === false);
    const f8 = unfold('eighth', applySnips('eighth', [['g1_1', 'g6_1']]));
    check('disconnect (eighth, losing one fold edge): four pieces', f8.pieces === 4, String(f8.pieces));
    const f12 = unfold('twelfth', applySnips('twelfth', [['p3_0', 'p3_2']]));
    check('ring cut keeps the larger outer band, connected, with a centre hole', f12.connected && holesOf(f12).length === 1);
  }

  // --- interior cuts, slits, no-ops ----------------------------------------
  {
    const w2 = applySnips('quarter', [['g2_2', 'g3_2'], ['g3_2', 'g2_3']]);
    check('interior: two open cuts are slits', w2.slits.length === 2 && w2.polys[0].holes.length === 0 && near(w2.area, 1));
    const w3 = applySnips('quarter', [['g2_2', 'g3_2'], ['g3_2', 'g2_3'], ['g2_3', 'g2_2']]);
    check('interior: closing the triangle drops it', w3.log[2].effect === 'cut' && w3.polys[0].holes.length === 1 && w3.slits.length === 0 && near(w3.area, 1 - 1 / 32));
    const f = unfold('quarter', w3);
    check('interior: four triangular holes after unfolding', holesOf(f).length === 4 && holesOf(f).every((h) => h.length === 3));
    const fs = unfold('eighth', applySnips('eighth', [['g3_1', 'g5_2']]));
    check('slit: repeated in every layer, paper untouched', fs.slits.length === 8 && near(fs.area, 4) && holesOf(fs).length === 0);
    const wn = applySnips('quarter', [['g1_0', 'g3_0'], ['g4_1', 'g4_3'], ['g2_2', 'g2_2'], ['zz', 'g1_1']]);
    check('no-op: snips along fold edge / rim change nothing', wn.log[0].effect === 'none' && wn.log[1].effect === 'none' && near(wn.area, 1) && wn.slits.length === 0);
    check('invalid: zero-length and unknown ids are reported', wn.log[2].effect === 'invalid' && wn.log[3].effect === 'invalid');
    const wx = applySnips('quarter', [['g1_1', 'g3_3'], ['g1_3', 'g3_1']]);
    check('crossing slits stay slits', wx.offcuts.length === 0 && near(wx.area, 1) && near(slitLength(wx.slits), 2 * Math.SQRT2 * 0.5));
    const wc = applySnips('quarter', [['g1_1', 'g3_1'], ['g3_1', 'g3_3'], ['g3_3', 'g1_3'], ['g1_3', 'g1_1']]);
    check('interior square: island drops, hole remains', wc.offcuts.length === 1 && near(wc.area, 0.75) && wc.polys[0].holes.length === 1);
    const wb = applySnips('quarter', [['g0_2', 'g2_2'], ['g2_2', 'g2_4']]);
    check('L-cut frees the smaller corner block', wb.offcuts.length === 1 && near(wb.area, 0.75) && wb.polys[0].outer.length === 6);
    const wbig = applySnips('quarter', [['g3_0', 'g3_4']]);
    check('the smaller side always falls', near(wbig.area, 0.75) && wbig.polys[0].outer.every((p) => p[0] <= 0.75 + 1e-9));
    const wt = applySnips('quarter', [['g0_2', 'g2_0'], ['g2_0', 'g4_2']]);
    check('pieces meeting at a point: both cuts resolve', wt.offcuts.length === 2 && near(wt.area, 1 - 0.125 - 0.125));
  }

  // --- fold legality helper ---------------------------------------------------
  {
    const c = foldConflicts('quarter', [[0.5, 0.25], [-0.5, 0.25]], [[0.5, -0.25], [0.8, 0.8]]);
    check('foldConflicts: mirrored lamp landing on a pin is illegal', !c.legal && c.conflicts.length === 2 && c.stacks.length === 1 && c.stacks[0].lamps.length === 2);
    check('foldConflicts: same puzzle is legal under Half', foldConflicts('half', [[0.5, 0.25], [-0.5, 0.25]], [[0.5, -0.25], [0.8, 0.8]]).legal);
  }

  // --- fuzz: random snips keep every invariant -------------------------------
  for (const fold of FOLDS) {
    const r = rng(1000 + fold.layers);
    let ok = true, why = '';
    const ids = fold.lattice.map((p) => p.id);
    const wedgeArea = ringArea(fold.wedge);
    for (let trial = 0; trial < 300 && ok; trial++) {
      const snips = [];
      let lastArea = wedgeArea;
      for (let k = 0; k < 7 && ok; k++) {
        snips.push([ids[Math.floor(r() * ids.length)], ids[Math.floor(r() * ids.length)]]);
        try {
          const w = applySnips(fold, snips);
          const fell = w.offcuts.reduce((s, o) => s + o.area, 0);
          if (w.polys.length !== 1) { ok = false; why = `polys=${w.polys.length}`; }
          else if (w.area > lastArea + 1e-9 || w.area <= 0) { ok = false; why = 'area not monotone'; }
          else if (!near(w.area + fell, wedgeArea, 1e-7)) { ok = false; why = `area leak ${w.area + fell - wedgeArea}`; }
          else if (w.area < fell / Math.max(1, w.offcuts.length) - 1e-9 && w.offcuts.length === 1) { ok = false; why = 'kept the smaller piece'; }
          else {
            const f = unfold(fold, w);
            if (!near(f.area, w.area * fold.layers, 1e-6)) { ok = false; why = `unfold area ${f.area} vs ${w.area * fold.layers}`; }
            else if (f.pieces < 1) { ok = false; why = 'no pieces'; }
          }
          lastArea = w.area;
        } catch (err) { ok = false; why = String(err && err.message); }
        if (!ok) why += ' @ ' + JSON.stringify(snips);
      }
    }
    check(`${fold.id}: fuzz, 300 random 7-snip sequences`, ok, why);
  }

  return { pass, fail, failures };
}

const isNodeMain = typeof process !== 'undefined' && process.argv && /flake-geometry\.js$/.test(process.argv[1] || '');
if (isNodeMain && process.argv.includes('--test')) {
  const { pass, fail, failures } = selfTest();
  for (const f of failures) console.error('FAIL  ' + f);
  console.log(`flake-geometry self-test: ${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

export { selfTest as __selfTest };
