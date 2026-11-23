/**
 * SNIP solver — motif.mjs
 * How much an unfolded flake looks like a festive day's motif, measured on its holes. Higher is
 * better; -1 means "not this motif". Used by festive.mjs to pick the cut set a sheet is built around.
 *   star       a star of evenly spaced points at the heart of the flake (twelfths)
 *   snowflake  a star at the heart and arms of holes reaching out in more than one band (twelfths)
 *   burst      a star at the heart and a ring of sparks around it: a firework (twelfths)
 *   lights     a ring of windows, six or more in one band, none at the heart
 *   trefoil    three even lobes at the heart: a shamrock (sixths)
 *   blossom    four or eight even petals at the heart (eighths)
 *   heart, leaf, face   shapes drawn across the half fold's mirror (x = 0, y down)
 */
import { pointInRing } from '../assets/materials/flake-geometry.js';
const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
const centroid = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
function holesOf(flake) { return flake.polygons.flatMap((p) => p.holes); }
export function metrics(flake) {
  const holes = holesOf(flake);
  const centre = holes.find((h) => pointInRing([0, 0], h)) || null;
  let star = null;
  if (centre) {
    const rad = centre.map((p) => Math.hypot(p[0], p[1]));
    const ratio = Math.min(...rad) / Math.max(...rad);
    const max = Math.max(...rad);
    // the star's points: corners reaching (almost) the full radius, evenly spaced around the heart
    const tips = centre.filter((p, i) => rad[i] > max * 0.9).map((p) => Math.atan2(p[1], p[0])).sort((x, y) => x - y);
    const merged = []; for (const a of tips) if (!merged.length || a - merged[merged.length - 1] > 0.15) merged.push(a);
    if (merged.length > 1 && merged[0] + 2 * Math.PI - merged[merged.length - 1] < 0.15) merged.pop();
    const n = merged.length, gaps = merged.map((a, i) => ((merged[(i + 1) % n] - a) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI);
    const even = n >= 5 && Math.max(...gaps) - Math.min(...gaps) < 0.2;
    // lobes: the same tips grouped loosely (a shamrock has three, each perhaps forked)
    const lobes = []; for (const a of tips) if (!lobes.length || a - lobes[lobes.length - 1] > 0.7) lobes.push(a);
    if (lobes.length > 1 && lobes[0] + 2 * Math.PI - lobes[lobes.length - 1] < 0.7) lobes.pop();
    const lg = lobes.map((a, i) => ((lobes[(i + 1) % lobes.length] - a) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI);
    star = { ratio, points: n, even, size: max, lobes: lobes.length, lobesEven: lobes.length >= 3 && Math.max(...lg) - Math.min(...lg) < 0.35 };
  }
  const others = holes.filter((h) => h !== centre).map((h) => ({ r: Math.hypot(...centroid(h)), a: area(h) }));
  const radii = others.map((o) => o.r).sort((x, y) => x - y);
  const bands = []; for (const r of radii) { if (!bands.length || r - bands[bands.length - 1].r > 0.08) bands.push({ r, n: 1 }); else bands[bands.length - 1].n++; }
  return { holes: holes.length, centre: !!centre, star, outer: others.length, bands: bands.length, bandList: bands };
}
/** Higher is better; -1 = not this motif. */
export const SCORE = {
  // a six- or twelve-pointed star at the heart of the flake
  star: (m) => (m.star && m.star.even && m.star.points >= 6 && m.star.ratio < 0.72 && m.star.size > 0.18 ? 10 + (0.72 - m.star.ratio) * 20 + Math.min(m.outer, 12) * 0.3 : -1),
  // a snowflake: a star at the heart and arms of holes reaching out in more than one band
  snowflake: (m) => (m.star && m.star.even && m.star.ratio < 0.8 && m.bands >= 2 && m.outer >= 12 ? 10 + m.bands * 3 + Math.min(m.outer, 24) * 0.2 + (m.star && m.star.even ? 6 : 0) : -1),
  // a shamrock: three even lobes at the heart, deeply cut between them
  trefoil: (m) => (m.star && m.star.lobes === 3 && m.star.lobesEven && m.star.ratio < 0.55 && m.star.size > 0.25 ? 10 + (0.55 - m.star.ratio) * 20 - m.outer * 0.2 : -1),
  // a blossom: four or eight even petals at the heart
  blossom: (m) => (m.star && m.star.lobesEven && (m.star.lobes === 4 || m.star.lobes === 8) && m.star.ratio < 0.65 && m.star.size > 0.22 ? 10 + (0.65 - m.star.ratio) * 15 + Math.min(m.outer, 8) * 0.3 : -1),
  // a firework: a star at the heart and a ring of sparks around it
  burst: (m) => (m.star && m.star.even && m.star.points >= 6 && m.star.ratio < 0.8 && m.outer >= 12 ? 10 + m.outer * 0.3 + (0.8 - m.star.ratio) * 10 : -1),
  // lights: a ring of windows, no hole at the heart, at least six in one band
  lights: (m) => { if (m.centre) return -1; const big = Math.max(0, ...m.bandList.map((b) => b.n)); return big >= 6 ? 10 + big * 0.5 - (m.bands - 1) * 2 : -1; },
};

const onAxis = (p) => Math.abs(p[0]) < 1e-6;
const area2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
/** A hole the mirror runs through: its top and bottom points on the axis, and whether each is a point or a notch. */
function axisHole(h) {
  const idx = h.map((p, i) => (onAxis(p) ? i : -1)).filter((i) => i >= 0);
  if (idx.length !== 2) return null;
  const [i, j] = h[idx[0]][1] < h[idx[1]][1] ? idx : [idx[1], idx[0]];
  const nb = (k) => [h[(k - 1 + h.length) % h.length], h[(k + 1) % h.length]];
  const top = h[i], bot = h[j];
  const topNotch = nb(i).every((q) => q[1] < top[1] - 1e-6);       // lobes rise above it: a heart's dip
  const topPoint = nb(i).every((q) => q[1] > top[1] + 1e-6);
  const botPoint = nb(j).every((q) => q[1] < bot[1] - 1e-6);
  const w = 2 * Math.max(...h.map((p) => Math.abs(p[0]))), ys = h.map((p) => p[1]);
  return { top, bot, topNotch, topPoint, botPoint, w, hgt: Math.max(...ys) - Math.min(...ys), minY: Math.min(...ys), n: h.length, area: area2(h) };
}
const SHAPE = {
  heart: (flake) => {
    let best = -1;
    for (const h of holesOf(flake)) {
      const a = axisHole(h);
      if (!a || !a.topNotch || !a.botPoint || a.minY > a.top[1] - 0.04) continue;
      const ratio = a.w / a.hgt;
      // full, not a thin V: lobes well above the dip, and the hole filling most of its box
      if (ratio < 0.7 || ratio > 1.5 || a.area < 0.05 || a.area / (a.w * a.hgt) < 0.5 || a.n < 6 || a.minY > a.top[1] - 0.08) continue;
      // widest near the top, then tapering to the point: no corner in the lower half as wide as the shoulders
      const low = h.filter((p) => p[1] > a.minY + a.hgt * 0.5 && !onAxis(p));
      if (low.some((p) => Math.abs(p[0]) > a.w / 2 * 0.75)) continue;
      // a heart has shoulders: six corners (dip, two lobe tops, two shoulders, the point) read best; and it stands alone
      best = Math.max(best, 10 + a.area * 20 - Math.abs(ratio - 1.05) * 4 + (a.n === 6 ? 4 : 0) - (holesOf(flake).length - 1) * 2);
    }
    return best;
  },
  leaf: (flake) => {
    let best = -1;
    for (const h of holesOf(flake)) {
      const a = axisHole(h);
      if (!a || !a.topPoint || !a.botPoint || a.n < 6) continue;
      const long = a.hgt / a.w;
      if (long < 1.2 || a.area < 0.04) continue;
      best = Math.max(best, 10 + a.n * 0.5 + a.area * 10);
    }
    return best;
  },
  face: (flake) => {
    const hs = holesOf(flake);
    const mouths = hs.map(axisHole).filter((a) => a && a.w > a.hgt * 1.2 && a.area > 0.02);
    const eyes = hs.filter((h) => Math.min(...h.map((p) => Math.abs(p[0]))) > 0.05);
    if (!mouths.length || eyes.length < 2) return -1;
    const mouth = mouths.sort((x, y) => y.area - x.area)[0];
    const eyeY = eyes.map((h) => h.reduce((s, p) => s + p[1], 0) / h.length);
    const above = eyeY.filter((y) => y < mouth.minY - 0.05).length;
    if (above < 2 || eyes.length > 4 || hs.length > 6) return -1;
    return 10 + mouth.w * 5 + (hs.length === 3 ? 3 : 0);
  },
};

/** Score a flake for a motif. */
export function scoreMotif(motif, flake) {
  return SHAPE[motif] ? SHAPE[motif](flake) : SCORE[motif](metrics(flake));
}
export const MOTIFS = [...Object.keys(SCORE), ...Object.keys(SHAPE)];
