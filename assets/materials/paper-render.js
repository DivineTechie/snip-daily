/**
 * SNIP — paper-render.js
 * Cut paper, the board, lamps, pins, offcuts and the brass scissors, drawn in code.
 *
 * HOW IT WORKS
 *   Every picture is first described as a small display list ("scene"): flat
 *   nodes holding SVG path data in pixel space plus a paint. Two back-ends
 *   consume the same list:
 *     paintScene(ctx, nodes)      Canvas 2D   (the game)
 *     sceneToSVG(nodes, opts)     SVG string  (static exports, runs in Node)
 *   so the canvas flake and the exported SVG flake are the same drawing.
 *
 *   Paper texture on canvas is ONE pre-rendered 256 px tile per seed (grain +
 *   mottle in an ImageData pass, fibres stroked on top, all wrap-around),
 *   cached and laid down with a repeating pattern fill clipped to the paper.
 *   The tile is neutral (black/white with alpha) so every sheet colour shares
 *   it. In SVG the same fibres go into a <pattern> and the grain/mottle come
 *   from feTurbulence.
 *
 * COORDINATES
 *   Geometry comes from flake-geometry.js in sheet units (origin at the sheet
 *   centre, y down). A `view` {cx, cy, scale, rotation} maps sheet units to
 *   CSS pixels. The canvas context may be pre-scaled for devicePixelRatio;
 *   shadows and texture resolution read the scale back from the context.
 *   Light comes from the top-left everywhere.
 */

import {
  getFold, applySnips, unfold, evaluate, mapToWedge, edgeKind, DEFAULT_CLEARANCE,
} from './flake-geometry.js';

// ---------------------------------------------------------------------------
// tokens (hard-coded from the design spec, section 6)
// ---------------------------------------------------------------------------

export const TOKENS = Object.freeze({
  board: '#1B2330', boardRaised: '#26303F', ink: '#1B2330', label: '#F6F1E7', labelShade: '#E4DCCB',
  lampCore: '#FFD166', lampHalo: '#FF9F1C', pin: '#101622', accent: '#E4553B', brass: '#C9A227',
  ok: '#3E8E6A', warn: '#C2452D',
});

export const SHEETS = Object.freeze({
  oat: '#EFE6D2', marigold: '#F0B63A', poppy: '#E4553B', sage: '#9DB89A', sky: '#8FC1DC', blush: '#F2B5B0', lilac: '#B9A7DD',
});

/** Default object sizes in sheet units. */
export const SIZES = Object.freeze({ lamp: 0.05, pin: 0.044 });

const LIGHT = (() => { const l = Math.hypot(0.55, 0.83); return [-0.55 / l, -0.83 / l]; })(); // unit vector pointing AT the light

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = (seed | 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const f2 = (n) => String(Math.round(n * 100) / 100);

function hexRgb(hex) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const rgbHex = (c) => '#' + c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const rgba = (hex, a) => { const c = hexRgb(hex); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
/** amt in [-1, 1]: negative mixes toward black, positive toward white. */
function shade(hex, amt) {
  const c = hexRgb(hex), t = amt < 0 ? 0 : 255, k = Math.abs(amt);
  return rgbHex(c.map((v) => v + (t - v) * k));
}
const WHITE = (a) => `rgba(255,255,255,${a})`;
const BLACK = (a) => `rgba(0,0,0,${a})`;

/** Sheet colour by name ('marigold') or hex. */
export function sheetColour(ref) {
  if (!ref) return SHEETS.oat;
  const k = String(ref).toLowerCase();
  return SHEETS[k] || String(ref);
}

// path data ---------------------------------------------------------------
const ringD = (ring) => 'M' + ring.map((p) => f2(p[0]) + ' ' + f2(p[1])).join('L') + 'Z';
const ringsD = (rings) => rings.map(ringD).join('');
const lineD = (a, b) => `M${f2(a[0])} ${f2(a[1])}L${f2(b[0])} ${f2(b[1])}`;
const circD = (x, y, r) => `M${f2(x - r)} ${f2(y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`;
const rectD = (x, y, w, h) => `M${f2(x)} ${f2(y)}h${f2(w)}v${f2(h)}h${f2(-w)}Z`;
function ellipseD(cx, cy, rx, ry, rot = 0, T = (p) => p) {
  const k = 0.5522847498, c = Math.cos(rot), s = Math.sin(rot);
  const P = (x, y) => { const q = T([cx + x * c - y * s, cy + x * s + y * c]); return f2(q[0]) + ' ' + f2(q[1]); };
  return `M${P(rx, 0)}C${P(rx, k * ry)} ${P(k * rx, ry)} ${P(0, ry)}C${P(-k * rx, ry)} ${P(-rx, k * ry)} ${P(-rx, 0)}` +
    `C${P(-rx, -k * ry)} ${P(-k * rx, -ry)} ${P(0, -ry)}C${P(k * rx, -ry)} ${P(rx, -k * ry)} ${P(rx, 0)}Z`;
}
const arcD = (x, y, r, a0, a1) => {
  const p0 = [x + r * Math.cos(a0), y + r * Math.sin(a0)], p1 = [x + r * Math.cos(a1), y + r * Math.sin(a1)];
  return `M${f2(p0[0])} ${f2(p0[1])}A${f2(r)} ${f2(r)} 0 ${Math.abs(a1 - a0) > Math.PI ? 1 : 0} 1 ${f2(p1[0])} ${f2(p1[1])}`;
};

// ---------------------------------------------------------------------------
// view
// ---------------------------------------------------------------------------

/**
 * Fit a set of sheet points into a width x height box.
 * Returns {cx, cy, scale, rotation, toPx(p), toSheet(q)}.
 */
export function makeView({ width, height, points, padding = 0, rotation = 0, scale, cx, cy }) {
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const rot = (p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { const q = rot(p); x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  const sc = scale ?? Math.min((width - 2 * padding) / (x1 - x0), (height - 2 * padding) / (y1 - y0));
  const ox = cx ?? width / 2 - ((x0 + x1) / 2) * sc, oy = cy ?? height / 2 - ((y0 + y1) / 2) * sc;
  return {
    cx: ox, cy: oy, scale: sc, rotation,
    toPx: (p) => { const q = rot(p); return [ox + q[0] * sc, oy + q[1] * sc]; },
    toSheet: (q) => { const x = (q[0] - ox) / sc, y = (q[1] - oy) / sc; return [x * c + y * s, -x * s + y * c]; },
  };
}

// ---------------------------------------------------------------------------
// procedural texture: shared fibre list, canvas tiles
// ---------------------------------------------------------------------------

const TILE = 256;

/** Deterministic fibre strokes for one 256-unit wrap-around tile. */
export function fibreList(seed) {
  const r = mulberry32(seed * 7919 + 13);
  const out = [];
  for (let i = 0; i < 64; i++) {
    const x = r() * TILE, y = r() * TILE;
    const a = r() * Math.PI * 2;
    const len = 7 + r() * r() * 44;
    const bend = (r() - 0.5) * len * 0.5;
    const dx = Math.cos(a) * len, dy = Math.sin(a) * len;
    const light = r() < 0.55;
    out.push({
      x0: x, y0: y, x1: x + dx, y1: y + dy,
      cx: x + dx / 2 - Math.sin(a) * bend, cy: y + dy / 2 + Math.cos(a) * bend,
      w: 0.4 + r() * 0.55, light, a: light ? 0.12 + r() * 0.16 : 0.06 + r() * 0.08,
    });
  }
  return out;
}

function valueNoise(seed, cells) {
  const r = mulberry32(seed);
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = r() * 2 - 1;
  const sm = (t) => t * t * (3 - 2 * t);
  return (u, v) => { // u, v in [0,1), periodic
    const x = u * cells, y = v * cells;
    const xi = Math.floor(x), yi = Math.floor(y), tx = sm(x - xi), ty = sm(y - yi);
    const a = g[(yi % cells) * cells + (xi % cells)], b = g[(yi % cells) * cells + ((xi + 1) % cells)];
    const c = g[((yi + 1) % cells) * cells + (xi % cells)], d = g[((yi + 1) % cells) * cells + ((xi + 1) % cells)];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

const tileCache = new Map();

/**
 * Pre-rendered texture tile (canvas). kind: 'paper' | 'board'. `res` is the
 * pixel density of the tile (1 or 2); the tile always represents 256 units.
 */
export function makeTile(kind, seed = 1, res = 1) {
  const key = kind + ':' + seed + ':' + res;
  if (tileCache.has(key)) return tileCache.get(key);
  const size = TILE * res;
  const cv = typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: size, height: size }) : new OffscreenCanvas(size, size);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const r = mulberry32(seed * 104729 + (kind === 'paper' ? 1 : 2));
  const n1 = valueNoise(seed + 31, 5), n2 = valueNoise(seed + 57, 13);
  const grainAmp = kind === 'paper' ? 0.05 : 0.06, mottleAmp = kind === 'paper' ? 0.032 : 0.035;
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 4) {
    const u = x / size, v = y / size;
    const tone = (r() * 2 - 1) * grainAmp * (0.6 + 0.4 * r()) + (n1(u, v) * 0.65 + n2(u, v) * 0.35) * mottleAmp;
    const c = tone > 0 ? 255 : 0;
    img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c;
    img.data[i + 3] = Math.min(255, Math.abs(tone) * 255);
  }
  ctx.putImageData(img, 0, 0);
  ctx.scale(res, res);
  ctx.lineCap = 'round';
  if (kind === 'paper') {
    for (const f of fibreList(seed)) {
      ctx.strokeStyle = f.light ? WHITE(f.a) : BLACK(f.a);
      ctx.lineWidth = f.w;
      for (let ox = -TILE; ox <= TILE; ox += TILE) for (let oy = -TILE; oy <= TILE; oy += TILE) {
        if (Math.max(f.x0, f.x1, f.cx) + ox < -2 || Math.min(f.x0, f.x1, f.cx) + ox > TILE + 2) continue;
        if (Math.max(f.y0, f.y1, f.cy) + oy < -2 || Math.min(f.y0, f.y1, f.cy) + oy > TILE + 2) continue;
        ctx.beginPath(); ctx.moveTo(f.x0 + ox, f.y0 + oy); ctx.quadraticCurveTo(f.cx + ox, f.cy + oy, f.x1 + ox, f.y1 + oy); ctx.stroke();
      }
    }
  } else {
    for (let i = 0; i < 46; i++) { // sparse dust flecks on the board
      ctx.fillStyle = WHITE(0.04 + r() * 0.07);
      ctx.beginPath(); ctx.arc(r() * TILE, r() * TILE, 0.4 + r() * 0.7, 0, 7); ctx.fill();
    }
  }
  tileCache.set(key, cv);
  return cv;
}

// ---------------------------------------------------------------------------
// scene nodes
//   {t:'path', d, rule?, fill?, stroke?, w?, cap?, join?, dash?}
//   {t:'group', clip?, clipRule?, blend?, dx?, dy?, children}
//   {t:'shadow', d, rule?, strokeW?, blur, dx, dy, colour}     blurred silhouette only
//   {t:'texture', kind, seed, x, y, w, h, scale, alpha}        must sit inside a clip
//   paint = colour string | {lin:[x1,y1,x2,y2], stops:[[offset, colour], ...]} | {rad:[cx,cy,r], stops}
// ---------------------------------------------------------------------------

const path = (d, props) => ({ t: 'path', d, ...props });
const group = (props, children) => ({ t: 'group', ...props, children });

/** The board: flat matte colour with fine grain and dust. No gradients. */
export function boardNodes(x, y, w, h, { seed = 3, scale = 1, grid = 0 } = {}) {
  const nodes = [path(rectD(x, y, w, h), { fill: TOKENS.board })];
  nodes.push(group({ clip: rectD(x, y, w, h) }, [{ t: 'texture', kind: 'board', seed, x, y, w, h, scale, alpha: 1 }]));
  if (grid > 0) { // optional cutting-mat rules
    let d = '';
    for (let gx = x + grid; gx < x + w; gx += grid) d += `M${f2(gx)} ${f2(y)}v${f2(h)}`;
    for (let gy = y + grid; gy < y + h; gy += grid) d += `M${f2(x)} ${f2(gy)}h${f2(w)}`;
    nodes.push(path(d, { stroke: WHITE(0.035), w: 1 }));
  }
  return nodes;
}

/**
 * Generic cut-paper shape. d is the silhouette (pixel space).
 *   opts: {colour, seed, unit (px per sheet unit, sets edge/shadow sizes), bbox:[x,y,w,h],
 *          rule, inner: nodes drawn on the paper (clipped), shadow: 'contact'|'loose'|'stack'|'none',
 *          liftClip: path (extra-offset shadow only inside this region), edgeD: path for the edge core,
 *          texture: true, texScale}
 */
export function paperNodes(d, opts) {
  const { colour, seed = 1, unit = 160, bbox, rule = 'evenodd', inner = [], shadow = 'contact', liftClip = null, texture = true } = opts;
  const texScale = opts.texScale ?? clamp(unit / 170, 0.45, 1.3);
  const u = unit, nodes = [];
  if (shadow !== 'none') {
    const k = shadow === 'loose' ? 1.9 : shadow === 'stack' ? 1.5 + (opts.thickness || 0) : 1;
    nodes.push({ t: 'shadow', d, rule, blur: Math.max(1.5, 0.03 * u * k), dx: 0.01 * u * k, dy: 0.017 * u * k, colour: BLACK(0.3) });
    if (liftClip) nodes.push(group({ clip: liftClip }, [{ t: 'shadow', d, rule, blur: Math.max(1.2, 0.02 * u), dx: 0.02 * u, dy: 0.033 * u, colour: BLACK(0.4) }]));
    nodes.push({ t: 'shadow', d, rule, blur: Math.max(0.7, 0.007 * u * k), dx: 0.004 * u * k, dy: 0.007 * u * k, colour: BLACK(0.55) });
  }
  nodes.push(path(d, { fill: colour, rule }));
  const bev = clamp(u * 0.0045, 0.7, 1.6);
  const on = [];
  if (texture) on.push({ t: 'texture', kind: 'paper', seed, x: bbox[0], y: bbox[1], w: bbox[2], h: bbox[3], scale: texScale, alpha: 1 });
  on.push(...inner);
  // paper thickness: the edge facing the light catches it, the far edge falls into shade
  on.push(group({ dx: bev, dy: bev }, [path(d, { stroke: WHITE(0.5), w: bev * 1.3, join: 'round' })]));
  on.push(group({ dx: -bev, dy: -bev }, [path(d, { stroke: BLACK(0.2), w: bev * 1.3, join: 'round' })]));
  nodes.push(group({ clip: d, clipRule: rule }, on));
  // the cut edge itself: a hair of lighter paper core
  nodes.push(path(opts.edgeD || d, { stroke: rgba(shade(colour, 0.5), 0.75), w: clamp(u * 0.0035, 0.6, 1.2), join: 'round', cap: 'round' }));
  return nodes;
}

/**
 * Lamp. state: 'lit' (hollow glowing ring with rays, on the board),
 * 'dim' (unlit ring, faint stubs) or 'covered' (warm bloom seen through paper;
 * draw it clipped to the paper).
 */
export function lampNodes(x, y, r, state = 'lit') {
  const core = TOKENS.lampCore, halo = TOKENS.lampHalo;
  const rays = (r0, r1a, r1b) => {
    let d = '';
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * (Math.PI / 4), r1 = i % 2 ? r1b : r1a;
      d += lineD([x + Math.cos(a) * r0, y + Math.sin(a) * r0], [x + Math.cos(a) * r1, y + Math.sin(a) * r1]);
    }
    return d;
  };
  if (state === 'covered') {
    return [
      group({ blend: 'screen' }, [path(circD(x, y, 2.9 * r), { fill: { rad: [x, y, 2.9 * r], stops: [[0, rgba(core, 0.6)], [0.4, rgba(core, 0.32)], [1, rgba(core, 0)]] } })]),
      path(circD(x, y, 2.6 * r), { fill: { rad: [x, y, 2.6 * r], stops: [[0, rgba(halo, 0.2)], [0.3, rgba(halo, 0.17)], [0.385, rgba('#F08A00', 0.34)], [0.47, rgba(halo, 0.14)], [1, rgba(halo, 0)]] } }),
    ];
  }
  if (state === 'dim') {
    return [
      path(rays(1.55 * r, 1.85 * r, 1.85 * r), { stroke: rgba(core, 0.3), w: 0.2 * r, cap: 'round' }),
      path(circD(x, y, r), { stroke: rgba(core, 0.45), w: 0.28 * r }),
    ];
  }
  // lit: glow first, then tapered rays, then the hollow ring with a hot inner line
  let taper = '';
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) * (Math.PI / 4), r0 = 1.5 * r, r1 = (i % 2 ? 2.05 : 2.4) * r, hw = 0.15 * r;
    const c = Math.cos(a), sn = Math.sin(a);
    taper += ringD([[x + c * r0 - sn * hw, y + sn * r0 + c * hw], [x + c * r1, y + sn * r1], [x + c * r0 + sn * hw, y + sn * r0 - c * hw]]);
  }
  return [
    path(circD(x, y, 4.2 * r), { fill: { rad: [x, y, 4.2 * r], stops: [[0, rgba(core, 0.62)], [0.2, rgba(halo, 0.6)], [0.48, rgba(halo, 0.22)], [1, rgba(halo, 0)]] } }),
    path(rays(1.55 * r, 2.3 * r, 1.95 * r), { stroke: rgba(halo, 0.4), w: 0.5 * r, cap: 'round' }),
    path(taper, { fill: core, stroke: core, w: 0.08 * r, join: 'round' }),
    path(circD(x, y, r), { stroke: rgba(halo, 0.5), w: 0.78 * r }),
    path(circD(x, y, r), { stroke: core, w: 0.42 * r }),
    path(circD(x, y, 0.96 * r), { stroke: '#FFF6DC', w: 0.13 * r }),
  ];
}

/** Warm light a lit lamp throws onto nearby paper. Draw clipped to the paper. */
export function lampSpillNodes(x, y, r) {
  return [group({ blend: 'screen' }, [path(circD(x, y, 3.6 * r), { fill: { rad: [x, y, 3.6 * r], stops: [[0, rgba(TOKENS.lampHalo, 0.75)], [0.45, rgba(TOKENS.lampHalo, 0.34)], [1, rgba(TOKENS.lampHalo, 0)]] } })])];
}

/**
 * Pin. state: 'holding' (round head pressed into paper, tight shadow),
 * 'dropped' (lying on its side with the needle showing, plus a broken ring
 * where it should have been) or 'ghost' (pencil dot for the wedge).
 */
export function pinNodes(x, y, r, state = 'holding') {
  const pin = TOKENS.pin;
  if (state === 'ghost') return [path(circD(x, y, r * 0.8), { fill: rgba(TOKENS.ink, 0.55) })];
  if (state === 'dropped') {
    const hx = x + 1.25 * r, hy = y + 1.2 * r, ca = Math.cos(-0.42), sa = Math.sin(-0.42);
    const tip = [hx + ca * 3.0 * r, hy + sa * 3.0 * r];
    return [
      path(circD(x, y, 1.05 * r), { stroke: TOKENS.warn, w: Math.max(1.2, 0.2 * r), dash: [0.5 * r, 0.42 * r], cap: 'butt' }),
      path(circD(x, y, 0.16 * r), { fill: TOKENS.warn }),
      path(lineD([hx + 0.18 * r, hy + 0.3 * r], [tip[0] + 0.12 * r, tip[1] + 0.22 * r]), { stroke: BLACK(0.4), w: 0.3 * r, cap: 'round' }),
      path(ellipseD(hx + 0.2 * r, hy + 0.32 * r, 1.0 * r, 0.7 * r, -0.42), { fill: BLACK(0.4) }),
      path(lineD([hx, hy], tip), { stroke: '#C3CBD8', w: 0.17 * r, cap: 'round' }),
      path(lineD([hx + ca * 1.1 * r, hy + sa * 1.1 * r - 0.04 * r], [tip[0] - ca * 0.3 * r, tip[1] - sa * 0.3 * r - 0.04 * r]), { stroke: WHITE(0.6), w: 0.05 * r, cap: 'round' }),
      path(ellipseD(hx, hy, 0.98 * r, 0.66 * r, -0.42), { fill: pin, stroke: WHITE(0.3), w: Math.max(0.6, 0.09 * r) }),
      path(ellipseD(hx - 0.3 * r, hy - 0.2 * r, 0.3 * r, 0.14 * r, -0.42), { fill: WHITE(0.3) }),
    ];
  }
  return [
    path(circD(x + 0.3 * r, y + 0.46 * r, 1.55 * r), { fill: { rad: [x + 0.3 * r, y + 0.46 * r, 1.55 * r], stops: [[0, BLACK(0.55)], [0.55, BLACK(0.3)], [1, BLACK(0)]] } }),
    path(circD(x, y, 1.16 * r), { stroke: BLACK(0.1), w: 0.14 * r }),
    path(circD(x, y, r), { fill: pin }),
    path(arcD(x, y, 0.88 * r, Math.PI * 0.95, Math.PI * 1.6), { stroke: WHITE(0.24), w: 0.1 * r, cap: 'round' }),
    path(arcD(x, y, 0.88 * r, Math.PI * 0.1, Math.PI * 0.45), { stroke: WHITE(0.08), w: 0.08 * r, cap: 'round' }),
    path(ellipseD(x - 0.34 * r, y - 0.38 * r, 0.3 * r, 0.19 * r, -0.6), { fill: WHITE(0.3) }),
  ];
}

/** A loose scrap of paper. ring: pixel-space polygon. */
export function offcutNodes(ring, { colour, seed = 1, unit = 160 }) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ring) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const bbox = [x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4];
  // a scrap never lies flat: one soft band of light across it
  const curl = path(rectD(...bbox), { fill: { lin: [x0, y0, x1, y1], stops: [[0, WHITE(0.16)], [0.45, WHITE(0)], [0.55, BLACK(0)], [1, BLACK(0.12)]] } });
  return paperNodes(ringD(ring), { colour: sheetColour(colour), seed, unit, bbox, shadow: 'loose', inner: [curl] });
}

/**
 * The brass scissors. (x, y) is the pivot, `size` the overall length in px,
 * `open` the blade opening in radians, `angle` the direction the blades point.
 */
export function scissorsNodes(x, y, size, { open = 0.5, angle = 0, shadow = true } = {}) {
  const k = size / 2.05;
  const brass = TOKENS.brass, hi = shade(brass, 0.38), lo = shade(brass, -0.3), under = shade(brass, -0.14);
  const half = (sign, base) => {
    const a = angle - sign * open / 2, c = Math.cos(a), s = Math.sin(a);
    const T = (p) => [x + (p[0] * c - p[1] * sign * s) * k, y + (p[0] * s + p[1] * sign * c) * k];
    const P = (px, py) => { const q = T([px, py]); return f2(q[0]) + ' ' + f2(q[1]); };
    const blade = `M${P(1.08, 0.012)}L${P(0.5, -0.09)}Q${P(0.1, -0.135)} ${P(-0.07, -0.1)}L${P(-0.1, 0.03)}L${P(0.02, 0.05)}Z`;
    const facet = `M${P(1.08, 0.012)}L${P(0.03, 0.048)}L${P(0.06, -0.012)}Z`;
    const shank = `M${P(-0.04, -0.03)}Q${P(-0.3, 0.02)} ${P(-0.56, 0.2)}`;
    const loop = ellipseD(-0.8, 0.3, 0.25, 0.18, -0.38, T);
    const gleam = `M${P(-1.0, 0.24)}Q${P(-0.96, 0.13)} ${P(-0.8, 0.1)}`;
    const nodes = [];
    if (shadow) {
      const sh = { blur: Math.max(1.2, 0.03 * k), dx: 0.03 * k, dy: 0.055 * k, colour: BLACK(0.4) };
      nodes.push({ t: 'shadow', d: blade, ...sh }, { t: 'shadow', d: shank, strokeW: 0.1 * k, ...sh }, { t: 'shadow', d: loop, strokeW: 0.085 * k, ...sh });
    }
    nodes.push(
      path(shank, { stroke: base, w: 0.105 * k, cap: 'round' }),
      path(loop, { stroke: base, w: 0.085 * k }),
      path(gleam, { stroke: rgba(hi, 0.9), w: 0.022 * k, cap: 'round' }),
      path(blade, { fill: base, stroke: rgba(lo, 0.7), w: Math.max(0.5, 0.008 * k), join: 'round' }),
      path(facet, { fill: rgba(hi, 0.85) }),
      path(`M${P(0.95, -0.006)}L${P(0.5, -0.082)}`, { stroke: rgba(lo, 0.55), w: Math.max(0.5, 0.012 * k), cap: 'round' }),
    );
    return nodes;
  };
  return [
    ...half(-1, under), ...half(1, brass),
    path(circD(x, y, 0.062 * k), { fill: lo }),
    path(circD(x - 0.012 * k, y - 0.014 * k, 0.03 * k), { fill: hi }),
  ];
}

/** Lattice ticks for a view. Returns nodes; `selected` (ids) and `hover` (id) are highlighted in brass. */
export function latticeNodes(foldRef, view, { selected = [], hover = null } = {}) {
  const fold = getFold(foldRef), s = view.scale, nodes = [];
  const sel = new Set(selected);
  for (const p of fold.lattice) {
    const q = view.toPx([p.x, p.y]);
    const edge = p.kind !== 'interior';
    const r = edge ? clamp(s * 0.013, 2.4, 4.6) : clamp(s * 0.009, 1.7, 3.2);
    if (sel.has(p.id) || hover === p.id) {
      nodes.push(path(circD(q[0], q[1], r * 2.3), { fill: sel.has(p.id) ? TOKENS.brass : rgba(TOKENS.brass, 0.55), stroke: TOKENS.ink, w: 1.4 }));
      nodes.push(path(circD(q[0], q[1], r * 0.7), { fill: TOKENS.ink }));
    } else if (edge) {
      nodes.push(path(circD(q[0], q[1], r), { fill: rgba(TOKENS.ink, 0.82), stroke: WHITE(0.55), w: 1 }));
    } else {
      nodes.push(path(circD(q[0], q[1], r), { fill: rgba(TOKENS.ink, 0.42) }));
    }
  }
  return nodes;
}

/** Brass dashed preview line between two pixel points (the cut about to be made). */
export function previewNodes(a, b) {
  return [path(lineD(a, b), { stroke: rgba(TOKENS.ink, 0.5), w: 3.4, cap: 'round' }), path(lineD(a, b), { stroke: TOKENS.brass, w: 2, dash: [7, 5], cap: 'round' })];
}

// ---------------------------------------------------------------------------
// flake scenes
// ---------------------------------------------------------------------------

const unit2 = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const bboxOf = (rings, pad) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) for (const p of ring) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
};
const xyOf = (p) => (Array.isArray(p) ? p : [p.x, p.y]);

function slitNodes(slitsPx, u) {
  if (!slitsPx.length) return [];
  const d = slitsPx.map((s) => lineD(s[0], s[1])).join('');
  const w = clamp(u * 0.0045, 0.9, 1.8);
  return [group({ dx: w * 0.8, dy: w * 0.8 }, [path(d, { stroke: WHITE(0.4), w, cap: 'round' })]), path(d, { stroke: BLACK(0.55), w, cap: 'round' })];
}

function creaseNodes(fold, flake, view, strength) {
  const u = view.scale, nodes = [];
  const O = view.toPx([0, 0]);
  const creasesPx = flake.creases.map((c) => { const b = view.toPx(c.b); return { ...c, pb: b, dir: unit2([b[0] - O[0], b[1] - O[1]]) }; });
  // facets: every sector keeps a slight tilt, set by the two creases that bound it
  const n = creasesPx.length;
  for (let j = 0; j < n; j++) {
    const c0 = creasesPx[j], c1 = creasesPx[(j + 1) % n];
    const midA = fold.a0 + (j + 0.5) * fold.wedgeAngle;
    const mp = view.toPx([Math.cos(midA), Math.sin(midA)]);
    const md = unit2([mp[0] - O[0], mp[1] - O[1]]);
    let tone = 0;
    for (const c of [c0, c1]) {
      let nx = -c.dir[1], ny = c.dir[0];
      if (nx * md[0] + ny * md[1] < 0) { nx = -nx; ny = -ny; }
      tone -= (c.type === 'valley' ? 1 : -1) * (nx * LIGHT[0] + ny * LIGHT[1]);
    }
    tone = clamp(tone / 1.4, -1, 1);
    const a = Math.abs(tone) * (tone > 0 ? 0.085 : 0.062) * strength;
    if (a < 0.004) continue;
    const R = u * 3;
    const ring = [O, [O[0] + c0.dir[0] * R, O[1] + c0.dir[1] * R], [O[0] + md[0] * R * 1.6, O[1] + md[1] * R * 1.6], [O[0] + c1.dir[0] * R, O[1] + c1.dir[1] * R]];
    nodes.push(path(ringD(ring), { fill: tone > 0 ? WHITE(f2(a)) : BLACK(f2(a)) }));
  }
  // creases: a soft band either side, then the crease line itself
  for (const c of creasesPx) {
    const soft = 1 + 0.18 * (c.step - 1); // later folds went through more layers: rounder, wider
    const W = u * 0.075 * soft, nx = -c.dir[1], ny = c.dir[0], nl = nx * LIGHT[0] + ny * LIGHT[1];
    for (const side of [1, -1]) {
      const tone = (c.type === 'valley' ? -side : side) * nl;
      const a = ((tone > 0 ? 0.2 : 0.14) * Math.abs(tone) + 0.03) * strength / Math.sqrt(soft);
      const q = [O[0] + nx * W * side, O[1] + ny * W * side], q2 = [c.pb[0] + nx * W * side, c.pb[1] + ny * W * side];
      const col = tone > 0 ? WHITE : BLACK;
      nodes.push(path(ringD([O, c.pb, q2, q]), { fill: { lin: [O[0], O[1], q[0], q[1]], stops: [[0, col(f2(a))], [0.35, col(f2(a * 0.45))], [1, col(0)]] } }));
    }
    const lw = clamp(u * 0.004, 0.7, 1.5);
    if (c.type === 'valley') {
      nodes.push(path(lineD(O, c.pb), { stroke: BLACK(f2(0.2 * strength)), w: lw, cap: 'round' }));
    } else {
      const off = nl > 0 ? -1 : 1;
      nodes.push(group({ dx: nx * lw * off, dy: ny * lw * off }, [path(lineD(O, c.pb), { stroke: BLACK(f2(0.13 * strength)), w: lw, cap: 'round' })]));
      nodes.push(path(lineD(O, c.pb), { stroke: WHITE(f2(0.5 * strength)), w: lw, cap: 'round' }));
    }
  }
  return { nodes, creasesPx, O };
}

function unfoldedScene(o) {
  const { fold, width, height, colour, seed } = o;
  const wedge = o.wedge || applySnips(fold, o.snips || []);
  const flake = o.flake || unfold(fold, wedge);
  const lamps = (o.lamps || []).map(xyOf), pins = (o.pins || []).map(xyOf);
  const evaluation = evaluate(flake, lamps, pins, o.clearance);
  const view = o.view || makeView({ width, height, points: [[-1, -1], [1, 1]], padding: o.padding ?? Math.min(width, height) * 0.06, rotation: o.rotation || 0 });
  const u = view.scale;
  const nodes = [];
  if (o.board !== false) nodes.push(...boardNodes(0, 0, width, height, { seed: 3, scale: clamp(u / 170, 0.6, 1.5), grid: o.grid || 0 }));

  const lr = (o.lampRadius ?? SIZES.lamp) * u, pr = (o.pinRadius ?? SIZES.pin) * u;
  const lampPx = lamps.map((l) => view.toPx(l)), pinPx = pins.map((p) => view.toPx(p));
  evaluation.lamps.forEach((l, i) => nodes.push(...lampNodes(lampPx[i][0], lampPx[i][1], lr, l.lit ? 'lit' : 'dim')));

  const rings = [];
  for (const poly of flake.polygons) { rings.push(poly.outer.map(view.toPx)); for (const h of poly.holes) rings.push(h.map(view.toPx)); }
  if (rings.length) {
    const d = ringsD(rings);
    const inner = [];
    let liftClip = null;
    if (o.creases !== false) {
      const cr = creaseNodes(fold, flake, view, o.creaseStrength ?? 1);
      inner.push(...cr.nodes);
      // the paper stands a little proud along mountain folds: longer shadow there
      const W = u * 0.2;
      const quads = cr.creasesPx.filter((c) => c.type === 'mountain').map((c) => {
        const nx = -c.dir[1] * W, ny = c.dir[0] * W, e = [c.pb[0] + c.dir[0] * W, c.pb[1] + c.dir[1] * W];
        return [[cr.O[0] + nx, cr.O[1] + ny], [e[0] + nx, e[1] + ny], [e[0] - nx, e[1] - ny], [cr.O[0] - nx, cr.O[1] - ny]];
      });
      if (quads.length) liftClip = quads.map(ringD).join('');
    }
    inner.push(...slitNodes(flake.slits.map((s) => [view.toPx(s[0]), view.toPx(s[1])]), u));
    evaluation.lamps.forEach((l, i) => {
      if (l.lit) inner.push(...lampSpillNodes(lampPx[i][0], lampPx[i][1], lr));
      else inner.push(...lampNodes(lampPx[i][0], lampPx[i][1], lr, 'covered'));
    });
    nodes.push(...paperNodes(d, { colour, seed, unit: u, bbox: bboxOf(rings, 2), inner, liftClip, texture: o.texture !== false, shadow: o.shadow === false ? 'none' : 'contact' }));
  }
  evaluation.pins.forEach((p, i) => nodes.push(...pinNodes(pinPx[i][0], pinPx[i][1], pr, p.holding ? 'holding' : 'dropped')));
  return { nodes, view, width, height, fold, wedge, flake, evaluation, state: 'unfolded' };
}

function foldedScene(o) {
  const { fold, width, height, colour, seed } = o;
  const wedge = o.wedge || applySnips(fold, o.snips || []);
  const mid = fold.a0 + fold.wedgeAngle / 2;
  const rotation = o.rotation ?? (fold.sheet === 'round' ? -Math.PI / 2 - mid : 0);
  const view = o.view || makeView({ width, height, points: fold.wedge, padding: o.padding ?? Math.min(width, height) * 0.1, rotation });
  const u = view.scale, toPx = view.toPx;
  const nodes = [];
  if (o.board !== false) nodes.push(...boardNodes(0, 0, width, height, { seed: 3, scale: clamp(u / 170, 0.6, 1.5), grid: o.grid || 0 }));

  const O = toPx([0, 0]);
  const bp = toPx([Math.cos(mid), Math.sin(mid)]);
  const bis = unit2([bp[0] - O[0], bp[1] - O[1]]);
  const cen = toPx([0.55 * Math.cos(mid), 0.55 * Math.sin(mid)]);
  const rings = [], foldSegs = [], openSegs = [];
  for (const poly of wedge.polys) for (const ring of [poly.outer, ...poly.holes]) {
    const px = ring.map(toPx);
    rings.push(px);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      (edgeKind(fold, ring[i], ring[j]) === 'fold' ? foldSegs : openSegs).push([px[i], px[j]]);
    }
  }
  const under = fold.layers - 1;
  // total fan of the stack towards the open rim; grows with the layer count but stays a sliver
  const thick = clamp(u * (0.014 + 0.0058 * under), 3, Math.max(4, u * 0.066));
  const jit = mulberry32(seed * 31 + 5);
  const offs = [];
  for (let i = 1; i <= under; i++) offs.push((thick * (i + (i < under ? (jit() - 0.5) * 0.5 : 0))) / under);
  const shifted = (off) => ringsD(rings.map((r) => r.map((p) => [p[0] + bis[0] * off, p[1] + bis[1] * off])));

  // ghost lamps also sit on the board, so they stay readable once the paper over them is cut away
  if (o.ghosts !== false) {
    const seen = [];
    for (const l of (o.lamps || []).map(xyOf)) {
      const m = mapToWedge(fold, l);
      if (seen.some((g) => Math.hypot(g[0] - m.x, g[1] - m.y) < 1e-6)) continue;
      seen.push([m.x, m.y]);
      const q = toPx([m.x, m.y]);
      nodes.push(...lampNodes(q[0], q[1], (o.lampRadius ?? SIZES.lamp) * u, 'dim'));
    }
  }

  // shadow of the whole stack (thicker than a single sheet)
  const dBottom = shifted(thick);
  const k = 1.4 + under * 0.07;
  nodes.push({ t: 'shadow', d: dBottom, rule: 'evenodd', blur: Math.max(2, 0.034 * u * k), dx: 0.014 * u * k, dy: 0.024 * u * k, colour: BLACK(0.34) });
  nodes.push({ t: 'shadow', d: dBottom, rule: 'evenodd', blur: Math.max(0.8, 0.008 * u), dx: 0.005 * u, dy: 0.009 * u, colour: BLACK(0.55) });

  // the layers below, fanned towards the open rim so each edge shows. Origami
  // paper is white on the back, so every other exposed edge is pale.
  const back = shade(colour, 0.62);
  for (let i = under - 1; i >= 0; i--) {
    const depth = (i + 1) / under;
    const base = i % 2 === 0 ? back : colour;
    nodes.push(path(shifted(offs[i]), { fill: shade(base, -(0.05 + 0.2 * depth)), rule: 'evenodd', stroke: rgba(shade(colour, -0.62), 0.6), w: clamp(u * 0.0026, 0.6, 1), join: 'round' }));
  }

  // folded edges: the rounded spine of the stack shows just outside the top layer
  const spineW = clamp(1.6 + under * 0.55, 2.2, 7);
  const segInfo = foldSegs.map(([a, b]) => {
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    if (nx * (m[0] - cen[0]) + ny * (m[1] - cen[1]) < 0) { nx = -nx; ny = -ny; }
    return { a, b, nx, ny, nl: nx * LIGHT[0] + ny * LIGHT[1] };
  });
  for (const sgm of segInfo) {
    nodes.push(path(lineD(sgm.a, sgm.b), { stroke: shade(colour, sgm.nl > 0 ? 0.16 : -0.3), w: spineW, cap: 'round' }));
  }

  // top layer
  const inner = [];
  const W = u * 0.06;
  for (const sgm of segInfo) {
    const { a, b, nx, ny, nl } = sgm;
    const qa = [a[0] - nx * W, a[1] - ny * W], qb = [b[0] - nx * W, b[1] - ny * W];
    const col = nl > 0 ? WHITE : BLACK, al = nl > 0 ? 0.05 + 0.13 * nl : 0.04 - 0.1 * nl;
    inner.push(path(ringD([a, b, qb, qa]), { fill: { lin: [a[0], a[1], qa[0], qa[1]], stops: [[0, col(f2(al))], [0.4, col(f2(al * 0.4))], [1, col(0)]] } }));
  }
  // faint memory of being handled: a diagonal wash from the light
  const bb = bboxOf(rings, 2);
  inner.push(path(rectD(...bb), { fill: { lin: [bb[0], bb[1], bb[0] + bb[2], bb[1] + bb[3]], stops: [[0, WHITE(0.04)], [0.5, WHITE(0)], [1, BLACK(0.035)]] } }));
  inner.push(...slitNodes(wedge.slits.map((s) => [toPx(s[0]), toPx(s[1])]), u));

  // ghost markers: where lamps and pins land on the wedge (pencil marks: ring vs solid dot)
  const ghosts = { lamps: [], pins: [] };
  if (o.ghosts !== false) {
    const lr = (o.lampRadius ?? SIZES.lamp) * u, pr = (o.pinRadius ?? SIZES.pin) * u;
    const fold1 = (list, bucket) => {
      for (const p of list.map(xyOf)) {
        const m = mapToWedge(fold, p);
        const hit = bucket.find((g) => Math.hypot(g.x - m.x, g.y - m.y) < 1e-6);
        if (hit) hit.count++; else bucket.push({ x: m.x, y: m.y, count: 1 });
      }
    };
    fold1(o.lamps || [], ghosts.lamps); fold1(o.pins || [], ghosts.pins);
    const ink = TOKENS.ink;
    for (const g of ghosts.lamps) {
      const q = toPx([g.x, g.y]);
      let rays = '';
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4; rays += lineD([q[0] + Math.cos(a) * lr * 1.55, q[1] + Math.sin(a) * lr * 1.55], [q[0] + Math.cos(a) * lr * 2.05, q[1] + Math.sin(a) * lr * 2.05]); }
      inner.push(path(circD(q[0], q[1], lr), { stroke: rgba(ink, 0.62), w: Math.max(1.2, 0.26 * lr), dash: [lr * 0.5, lr * 0.28] }));
      inner.push(path(rays, { stroke: rgba(ink, 0.5), w: Math.max(1, 0.2 * lr), cap: 'round' }));
      for (let c = 1; c < g.count && c < 4; c++) inner.push(path(circD(q[0], q[1], lr * (1 - 0.3 * c)), { stroke: rgba(ink, 0.5), w: Math.max(0.8, 0.14 * lr) }));
    }
    for (const g of ghosts.pins) { const q = toPx([g.x, g.y]); inner.push(...pinNodes(q[0], q[1], pr, 'ghost')); }
  }
  if (o.lattice) inner.push(...latticeNodes(fold, view, typeof o.lattice === 'object' ? o.lattice : {}));

  const d = ringsD(rings);
  const edgeD = openSegs.map((sg) => lineD(sg[0], sg[1])).join('') || 'M0 0';
  nodes.push(...paperNodes(d, { colour, seed, unit: u, bbox: bb, inner, shadow: 'none', edgeD, texture: o.texture !== false }));
  // the fold itself: a thin bright or dark lip where the top layer rolls over
  for (const sgm of segInfo) nodes.push(path(lineD(sgm.a, sgm.b), { stroke: sgm.nl > 0 ? WHITE(0.5) : BLACK(0.28), w: clamp(u * 0.004, 0.8, 1.4), cap: 'round' }));

  const latticePx = fold.lattice.map((p) => { const q = toPx([p.x, p.y]); return { id: p.id, kind: p.kind, x: q[0], y: q[1] }; });
  return { nodes, view, width, height, fold, wedge, ghosts, lattice: latticePx, state: 'folded' };
}

/**
 * Build the display list for a flake.
 *   opts: {fold, snips, sheetColour, lamps, pins, seed, state: 'folded' | 'unfolded',
 *          width, height, padding, rotation, view, board (default true), grid,
 *          creases (default true), creaseStrength, texture (default true), ghosts (folded, default true),
 *          lattice (folded: true | {selected, hover}), lampRadius, pinRadius, clearance,
 *          wedge, flake (pre-computed geometry, to skip recomputing)}
 * Returns {nodes, view, wedge, flake?, evaluation?, lattice?, ghosts?, width, height}.
 */
export function buildFlakeScene(opts) {
  const fold = getFold(opts.fold);
  const o = { ...opts, fold, colour: sheetColour(opts.sheetColour), seed: opts.seed ?? 1, width: opts.width ?? 512, height: opts.height ?? 512 };
  return o.state === 'folded' ? foldedScene(o) : unfoldedScene(o);
}

// ---------------------------------------------------------------------------
// Canvas 2D back-end
// ---------------------------------------------------------------------------

const patternCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

function canvasPaint(ctx, p) {
  if (typeof p === 'string') return p;
  const g = p.lin ? ctx.createLinearGradient(p.lin[0], p.lin[1], p.lin[2], p.lin[3]) : ctx.createRadialGradient(p.rad[0], p.rad[1], 0, p.rad[0], p.rad[1], p.rad[2]);
  for (const s of p.stops) g.addColorStop(s[0], s[1]);
  return g;
}

function ctxScale(ctx) {
  if (!ctx.getTransform) return 1;
  const m = ctx.getTransform();
  return Math.hypot(m.a, m.b) || 1;
}

function paintNode(ctx, n) {
  if (n.t === 'path') {
    const p = new Path2D(n.d);
    if (n.fill) { ctx.fillStyle = canvasPaint(ctx, n.fill); ctx.fill(p, n.rule || 'nonzero'); }
    if (n.stroke) {
      ctx.strokeStyle = canvasPaint(ctx, n.stroke); ctx.lineWidth = n.w || 1;
      ctx.lineCap = n.cap || 'butt'; ctx.lineJoin = n.join || 'miter'; ctx.setLineDash(n.dash || []);
      ctx.stroke(p);
    }
  } else if (n.t === 'group') {
    ctx.save();
    if (n.clip) ctx.clip(new Path2D(n.clip), n.clipRule || 'nonzero');
    if (n.dx || n.dy) ctx.translate(n.dx || 0, n.dy || 0);
    if (n.blend) ctx.globalCompositeOperation = n.blend;
    for (const c of n.children) paintNode(ctx, c);
    ctx.restore();
  } else if (n.t === 'shadow') {
    // draw the shape far off-canvas and let only its blurred shadow land in view
    const k = ctxScale(ctx), OFF = 20000;
    ctx.save();
    ctx.shadowColor = n.colour; ctx.shadowBlur = n.blur * 2 * k;
    ctx.shadowOffsetX = (n.dx + OFF) * k; ctx.shadowOffsetY = n.dy * k;
    ctx.translate(-OFF, 0);
    const p = new Path2D(n.d);
    if (n.strokeW) { ctx.strokeStyle = '#000'; ctx.lineWidth = n.strokeW; ctx.lineCap = 'round'; ctx.setLineDash([]); ctx.stroke(p); }
    else { ctx.fillStyle = '#000'; ctx.fill(p, n.rule || 'nonzero'); }
    ctx.restore();
  } else if (n.t === 'texture') {
    const k = ctxScale(ctx);
    const res = k * n.scale > 1.25 ? 2 : 1;
    const tile = makeTile(n.kind, n.seed, res);
    let perCtx = patternCache && patternCache.get(ctx);
    if (!perCtx) { perCtx = new Map(); if (patternCache) patternCache.set(ctx, perCtx); }
    let pat = perCtx.get(tile);
    if (!pat) { pat = ctx.createPattern(tile, 'repeat'); perCtx.set(tile, pat); }
    const s = n.scale / res;
    ctx.save();
    ctx.globalAlpha = n.alpha ?? 1;
    ctx.scale(s, s);
    ctx.fillStyle = pat;
    ctx.fillRect(n.x / s, n.y / s, n.w / s, n.h / s);
    ctx.restore();
  }
}

/** Paint a display list onto a Canvas 2D context. */
export function paintScene(ctx, nodes) {
  ctx.save();
  for (const n of nodes) paintNode(ctx, n);
  ctx.restore();
}

/**
 * Draw a flake (folded wedge or unfolded) onto a canvas.
 *   renderFlake(ctx, {fold, snips, sheetColour, lamps, pins, seed, state, ...})
 * Width/height default to the canvas size divided by the context's current
 * scale, so a context pre-scaled by devicePixelRatio just works.
 * See buildFlakeScene for every option. Returns the scene (view, flake,
 * evaluation, lattice pixel positions...) for hit-testing and HUDs.
 */
export function renderFlake(ctx, opts) {
  const k = ctxScale(ctx);
  const scene = buildFlakeScene({ ...opts, width: opts.width ?? ctx.canvas.width / k, height: opts.height ?? ctx.canvas.height / k });
  if (opts.clear !== false) ctx.clearRect(0, 0, scene.width, scene.height);
  paintScene(ctx, scene.nodes);
  return scene;
}

// thin canvas wrappers for the single materials ---------------------------------
export const drawBoard = (ctx, x, y, w, h, opts) => paintScene(ctx, boardNodes(x, y, w, h, opts));
export const drawPaper = (ctx, d, opts) => paintScene(ctx, paperNodes(d, opts));
export const drawLamp = (ctx, x, y, r, state) => paintScene(ctx, lampNodes(x, y, r, state));
export const drawPin = (ctx, x, y, r, state) => paintScene(ctx, pinNodes(x, y, r, state));
export const drawOffcut = (ctx, ring, opts) => paintScene(ctx, offcutNodes(ring, opts));
export const drawScissors = (ctx, x, y, size, opts) => paintScene(ctx, scissorsNodes(x, y, size, opts));
export const drawLattice = (ctx, fold, view, opts) => paintScene(ctx, latticeNodes(fold, view, opts));

// ---------------------------------------------------------------------------
// SVG back-end
// ---------------------------------------------------------------------------

function parseColour(c) {
  const m = /^rgba?\(([^)]+)\)$/.exec(c);
  if (!m) return { hex: c, a: 1 };
  const v = m[1].split(',').map((x) => parseFloat(x));
  return { hex: rgbHex(v.slice(0, 3)), a: v.length > 3 ? v[3] : 1 };
}

function turbulenceFilter(id, { fGrain, fMottle, kGrain, kMottle, seed }) {
  const dark = (k) => `0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${-k} 0 0 0 ${k / 2}`;
  const light = (k) => `0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 ${k} 0 0 0 ${-k / 2}`;
  return `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
    `<feTurbulence type="fractalNoise" baseFrequency="${fGrain}" numOctaves="2" seed="${seed}" result="g"/>` +
    `<feColorMatrix in="g" type="matrix" values="${dark(kGrain)}" result="gd"/><feColorMatrix in="g" type="matrix" values="${light(kGrain)}" result="gl"/>` +
    `<feTurbulence type="fractalNoise" baseFrequency="${fMottle}" numOctaves="3" seed="${seed + 11}" result="m"/>` +
    `<feColorMatrix in="m" type="matrix" values="${dark(kMottle)}" result="md"/><feColorMatrix in="m" type="matrix" values="${light(kMottle)}" result="ml"/>` +
    `<feMerge><feMergeNode in="md"/><feMergeNode in="ml"/><feMergeNode in="gd"/><feMergeNode in="gl"/></feMerge></filter>`;
}

function fibrePattern(id, seed, scale) {
  let s = `<pattern id="${id}" width="${TILE}" height="${TILE}" patternUnits="userSpaceOnUse" patternTransform="scale(${f2(scale)})"><g fill="none" stroke-linecap="round">`;
  for (const f of fibreList(seed)) {
    for (let ox = -TILE; ox <= TILE; ox += TILE) for (let oy = -TILE; oy <= TILE; oy += TILE) {
      if (Math.max(f.x0, f.x1, f.cx) + ox < -2 || Math.min(f.x0, f.x1, f.cx) + ox > TILE + 2) continue;
      if (Math.max(f.y0, f.y1, f.cy) + oy < -2 || Math.min(f.y0, f.y1, f.cy) + oy > TILE + 2) continue;
      s += `<path d="M${f2(f.x0 + ox)} ${f2(f.y0 + oy)}Q${f2(f.cx + ox)} ${f2(f.cy + oy)} ${f2(f.x1 + ox)} ${f2(f.y1 + oy)}" stroke="${f.light ? '#fff' : '#000'}" stroke-opacity="${f2(f.a)}" stroke-width="${f2(f.w)}"/>`;
    }
  }
  return s + '</g></pattern>';
}

/**
 * Serialise a display list to a standalone SVG string (works in Node).
 *   opts: {width, height, idPrefix, title, desc, metadata (object, embedded as JSON)}
 */
export function sceneToSVG(nodes, { width, height, idPrefix = 'snip', title, desc, metadata } = {}) {
  const defs = [], ids = new Map();
  let counter = 0;
  const def = (key, make) => {
    if (!ids.has(key)) { const id = `${idPrefix}-${(counter++).toString(36)}`; ids.set(key, id); defs.push(make(id)); }
    return ids.get(key);
  };
  const paintAttr = (name, p) => {
    if (typeof p === 'string') { const c = parseColour(p); return ` ${name}="${c.hex}"` + (c.a < 1 ? ` ${name}-opacity="${f2(c.a)}"` : ''); }
    const stops = p.stops.map((s) => { const c = parseColour(s[1]); return `<stop offset="${f2(s[0])}" stop-color="${c.hex}"${c.a < 1 ? ` stop-opacity="${f2(c.a)}"` : ''}/>`; }).join('');
    const key = JSON.stringify(p);
    const id = def(key, (i) => p.lin
      ? `<linearGradient id="${i}" gradientUnits="userSpaceOnUse" x1="${f2(p.lin[0])}" y1="${f2(p.lin[1])}" x2="${f2(p.lin[2])}" y2="${f2(p.lin[3])}">${stops}</linearGradient>`
      : `<radialGradient id="${i}" gradientUnits="userSpaceOnUse" cx="${f2(p.rad[0])}" cy="${f2(p.rad[1])}" r="${f2(p.rad[2])}">${stops}</radialGradient>`);
    return ` ${name}="url(#${id})"`;
  };
  const emit = (n) => {
    if (n.t === 'path') {
      let s = `<path d="${n.d}"` + (n.fill ? paintAttr('fill', n.fill) + (n.rule === 'evenodd' ? ' fill-rule="evenodd"' : '') : ' fill="none"');
      if (n.stroke) {
        s += paintAttr('stroke', n.stroke) + ` stroke-width="${f2(n.w || 1)}"`;
        if (n.cap && n.cap !== 'butt') s += ` stroke-linecap="${n.cap}"`;
        if (n.join && n.join !== 'miter') s += ` stroke-linejoin="${n.join}"`;
        if (n.dash) s += ` stroke-dasharray="${n.dash.map(f2).join(' ')}"`;
      }
      return s + '/>';
    }
    if (n.t === 'group') {
      let a = '';
      if (n.clip) a += ` clip-path="url(#${def('clip:' + (n.clipRule || '') + n.clip, (i) => `<clipPath id="${i}"><path d="${n.clip}"${n.clipRule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`)})"`;
      if (n.blend) a += ` style="mix-blend-mode:${n.blend}"`;
      const inner = n.children.map(emit).join('');
      if (n.dx || n.dy) return `<g${a}><g transform="translate(${f2(n.dx || 0)} ${f2(n.dy || 0)})">${inner}</g></g>`;
      return `<g${a}>${inner}</g>`;
    }
    if (n.t === 'shadow') {
      const sd = f2(n.blur);
      const id = def('blur:' + sd, (i) => `<filter id="${i}" filterUnits="userSpaceOnUse" x="${f2(-width * 0.1)}" y="${f2(-height * 0.1)}" width="${f2(width * 1.2)}" height="${f2(height * 1.2)}"><feGaussianBlur stdDeviation="${sd}"/></filter>`);
      const c = parseColour(n.colour);
      const shape = n.strokeW
        ? `<path d="${n.d}" fill="none" stroke="#000" stroke-opacity="${f2(c.a)}" stroke-width="${f2(n.strokeW)}" stroke-linecap="round"/>`
        : `<path d="${n.d}" fill="#000" fill-opacity="${f2(c.a)}"${n.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>`;
      return `<g filter="url(#${id})"><g transform="translate(${f2(n.dx)} ${f2(n.dy)})">${shape}</g></g>`;
    }
    if (n.t === 'texture') {
      const sc = n.scale, rect = `x="${f2(n.x)}" y="${f2(n.y)}" width="${f2(n.w)}" height="${f2(n.h)}"`;
      if (n.kind === 'board') {
        const id = def(`tex:board:${n.seed}:${f2(sc)}`, (i) => turbulenceFilter(i, { fGrain: f2(0.9 / sc), fMottle: f2(0.02 / sc), kGrain: 0.3, kMottle: 0.16, seed: n.seed }));
        return `<rect ${rect} filter="url(#${id})"/>`;
      }
      const fid = def(`tex:paper:${n.seed}:${f2(sc)}`, (i) => turbulenceFilter(i, { fGrain: f2(0.8 / sc), fMottle: f2(0.016 / sc), kGrain: 0.26, kMottle: 0.19, seed: n.seed }));
      const pid = def(`fib:${n.seed}:${f2(sc)}`, (i) => fibrePattern(i, n.seed, sc));
      return `<rect ${rect} filter="url(#${fid})"/><rect ${rect} fill="url(#${pid})"/>`;
    }
    return '';
  };
  const body = nodes.map(emit).join('\n');
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${title ? ' role="img"' : ''}>\n` +
    (title ? `<title>${esc(title)}</title>\n` : '') + (desc ? `<desc>${esc(desc)}</desc>\n` : '') +
    (metadata ? `<metadata>${esc(JSON.stringify(metadata))}</metadata>\n` : '') +
    `<defs>${defs.join('')}</defs>\n${body}\n</svg>\n`;
}

/** Flake straight to an SVG string. Same options as renderFlake, plus {title, desc, metadata, idPrefix}. */
export function flakeSVG(opts) {
  const scene = buildFlakeScene(opts);
  return sceneToSVG(scene.nodes, { width: scene.width, height: scene.height, idPrefix: opts.idPrefix, title: opts.title, desc: opts.desc, metadata: opts.metadata });
}

/**
 * Stand-alone SVG <defs> content for hand-built static SVGs (tags, cards, posters).
 * Tuned for artwork at roughly 1 user unit = 1 CSS px.
 *
 *   #{p}-paper     one-shot: apply to any flat-coloured shape -> grain, mottle,
 *                  fibre streaks, lit/shaded cut edge and a contact shadow.
 *   #{p}-grain     grain + mottle only (apply to a rect clipped to the paper).
 *   #{p}-fibres    <pattern> of fibre strokes; fill a rect with it over the paper.
 *   #{p}-board     matte board grain (apply to a rect over the board colour).
 *   #{p}-shadow    contact shadow only.      #{p}-lift   longer shadow for raised paper.
 *   #{p}-lamp-glow radial gradient for a lit lamp halo (objectBoundingBox units).
 */
export function svgFilterDefs({ prefix = 'snip', seed = 7 } = {}) {
  const p = prefix;
  const dark = (k) => `0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${-k} 0 0 0 ${k / 2}`;
  const light = (k) => `0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 ${k} 0 0 0 ${-k / 2}`;
  return [
    `<filter id="${p}-paper" x="-15%" y="-15%" width="135%" height="140%" color-interpolation-filters="sRGB">`,
    `<feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="${seed}" result="g"/>`,
    `<feColorMatrix in="g" type="matrix" values="${dark(0.26)}" result="gd"/><feColorMatrix in="g" type="matrix" values="${light(0.26)}" result="gl"/>`,
    `<feTurbulence type="fractalNoise" baseFrequency="0.016" numOctaves="3" seed="${seed + 11}" result="m"/>`,
    `<feColorMatrix in="m" type="matrix" values="${dark(0.19)}" result="md"/><feColorMatrix in="m" type="matrix" values="${light(0.19)}" result="ml"/>`,
    `<feTurbulence type="fractalNoise" baseFrequency="0.02 0.5" numOctaves="2" seed="${seed + 23}" result="f"/>`,
    `<feColorMatrix in="f" type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1.5 0 0 0 -0.9" result="fl"/>`,
    `<feMerge result="tex"><feMergeNode in="md"/><feMergeNode in="ml"/><feMergeNode in="gd"/><feMergeNode in="gl"/><feMergeNode in="fl"/></feMerge>`,
    `<feComposite in="tex" in2="SourceAlpha" operator="in" result="texIn"/>`,
    `<feOffset in="SourceAlpha" dx="1" dy="1" result="o1"/><feComposite in="SourceAlpha" in2="o1" operator="out" result="hiMask"/>`,
    `<feFlood flood-color="#fff" flood-opacity="0.5"/><feComposite in2="hiMask" operator="in" result="hi"/>`,
    `<feOffset in="SourceAlpha" dx="-1" dy="-1" result="o2"/><feComposite in="SourceAlpha" in2="o2" operator="out" result="loMask"/>`,
    `<feFlood flood-color="#000" flood-opacity="0.2"/><feComposite in2="loMask" operator="in" result="lo"/>`,
    `<feGaussianBlur in="SourceAlpha" stdDeviation="2.2"/><feOffset dx="1.5" dy="2.6"/><feComponentTransfer result="sh"><feFuncA type="linear" slope="0.5"/></feComponentTransfer>`,
    `<feMerge><feMergeNode in="sh"/><feMergeNode in="SourceGraphic"/><feMergeNode in="texIn"/><feMergeNode in="hi"/><feMergeNode in="lo"/></feMerge>`,
    `</filter>`,
    turbulenceFilter(`${p}-grain`, { fGrain: 0.8, fMottle: 0.016, kGrain: 0.26, kMottle: 0.19, seed }),
    fibrePattern(`${p}-fibres`, seed, 1),
    turbulenceFilter(`${p}-board`, { fGrain: 0.9, fMottle: 0.02, kGrain: 0.3, kMottle: 0.16, seed: 3 }),
    `<filter id="${p}-shadow" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.2"/><feOffset dx="1.5" dy="2.6"/><feComponentTransfer result="s"><feFuncA type="linear" slope="0.5"/></feComponentTransfer><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`,
    `<filter id="${p}-lift" x="-25%" y="-25%" width="150%" height="165%"><feGaussianBlur in="SourceAlpha" stdDeviation="5"/><feOffset dx="4" dy="7"/><feComponentTransfer result="s"><feFuncA type="linear" slope="0.42"/></feComponentTransfer><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`,
    `<radialGradient id="${p}-lamp-glow"><stop offset="0" stop-color="${TOKENS.lampCore}" stop-opacity="0.5"/><stop offset="0.26" stop-color="${TOKENS.lampHalo}" stop-opacity="0.46"/><stop offset="0.55" stop-color="${TOKENS.lampHalo}" stop-opacity="0.16"/><stop offset="1" stop-color="${TOKENS.lampHalo}" stop-opacity="0"/></radialGradient>`,
  ].join('\n');
}

/** The filter definitions as a ready string: drop inside <defs> of any static SVG. */
export const SVG_FILTER_DEFS = svgFilterDefs();
