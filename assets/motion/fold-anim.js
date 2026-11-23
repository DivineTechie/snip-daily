/**
 * SNIP — fold-anim.js
 * The in-between renderer: fold, unfold, snip, lamps, pins, confetti, fresh sheet, score lock.
 * Canvas 2D, no dependencies beyond the two materials modules. See motion-spec.md.
 *
 *   const motion = createMotion(canvas, { width, height });
 *   motion.setScene({ fold, snips, sheet, seed, lamps, pins });
 *   motion.unfold();                 // builds a sequence, loads it on motion.timeline and plays it
 *   motion.timeline.seek(0.6);       // any moment, exactly — every frame is a pure function of t
 *   motion.timeline.on('cue', (e) => …);   // {name, t, data} — sound hooks (see bindAudio)
 *
 * CACHING. Paper is never re-rendered while it moves. Per scene (fold + snips + sheet) the
 * materials renderer runs once into offscreen sprites, all in the unfolded "home" view:
 *   board · shadow (the renderer's own three passes) · paper (front) · back (underside) ·
 *   dark (paper silhouette in black, for flap shading) · soft (zero-offset blurred silhouette,
 *   half resolution, for lifted flaps) · final (the complete static render) · folded (static wedge).
 * A flap is the paper sprite drawn through an affine transform and clipped to its sectors'
 * angular wedge, so the snipped holes travel with it for free. A frame is 10–40 drawImage calls.
 */

import { getFold, applySnips, unfold as unfoldFlake, flakeContains } from '../materials/flake-geometry.js';
import {
  buildFlakeScene, paintScene, boardNodes, lampNodes, pinNodes, offcutNodes, scissorsNodes,
  sheetColour, TOKENS, SIZES,
} from '../materials/paper-render.js';

// ───────────────────────────── maths ─────────────────────────────

const PI = Math.PI, TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const inv = (m) => {
  const d = m[0] * m[3] - m[1] * m[2];
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
const det = (m) => m[0] * m[3] - m[1] * m[2];
const apply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const mkey = (m) => m.map((v) => Math.round(v * 1e5) + 0).join(',');
const IDENT_KEY = mkey([1, 0, 0, 1, 0, 0]);
const rot2 = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };

function mulberry(seed) {
  let a = (seed | 0) || 1;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** CSS-style cubic-bezier(x1, y1, x2, y2) as a function of x in [0,1]. */
export function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const fx = (t) => ((ax * t + bx) * t + cx) * t, fy = (t) => ((ay * t + by) * t + cy) * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 24; i++) { const v = fx(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return fy(t);
  };
}

/** The easing vocabulary. Nothing in SNIP moves linearly. Numbers are quoted in motion-spec.md. */
export const EASE = {
  paper: bezier(0.2, 0.7, 0.2, 1),    // --ease-paper: arrives fast, lands soft
  swing: bezier(0.5, 0, 0.35, 1),     // a flap about its crease: peels slowly, falls, lands with a little speed left
  fold: bezier(0.45, 0, 0.3, 1),      // the hand-driven fold: deliberate both ends
  out: bezier(0.16, 0.8, 0.3, 1),
  in: bezier(0.5, 0, 0.9, 0.45),
  inOut: bezier(0.6, 0, 0.3, 1),
  cut: bezier(0.3, 0, 0.45, 1),
};
/** One overshoot, no rebound: rises to 1 at y = 1/3 and dies away. Paper settles; it does not bounce. */
const hump = (y) => (y <= 0 || y >= 1 ? 0 : (4 * y * (1 - y) * (1 - y)) / 0.5926);

/** All timing constants in one place (seconds unless noted). */
export const TIMING = {
  unfoldTotal: [0.70, 0.95, 1.20, 1.30],   // by number of fold steps (1…4)
  unfoldLead: 0.05, unfoldStepGrowth: 0.22, // later (bigger) flaps take longer
  swing: 0.76,                              // share of a step spent swinging; the rest is settle
  lagMax: 0.16, lagUnit: 0.045,             // per-layer delay, as a share of the step
  overshoot: 0.03,                          // 3 % past flat along the crease normal
  oblique: 0.16, shadowThrow: 0.5,          // fake camera tilt / shadow travel per unit of height
  foldStep: 0.36, foldLead: 0.12, foldTail: 0.14,
  camera: 0.45,                             // share of the unfold spent pulling back from the wedge
  lampGap: 0.24, lampRise: 0.2, lampBloom: 0.55, lampLead: 0.1, lampTail: 0.5,
  pinGap: 0.09, pinTick: 0.22, pinDrop: 0.6,
  reduced: 0.3,
};

const LIGHT_AWAY = [0.55, 0.83]; // screen direction shadows travel (light is top-left)
const TO_LIGHT = (() => { const l = Math.hypot(0.55, 0.83); return [-0.55 / l, -0.83 / l]; })();

// ───────────────────────────── timeline ─────────────────────────────

/**
 * One deterministic clock. A sequence is {name, duration, events:[{t, name, data}], draw(ctx, t)}.
 * seek(t) renders exactly that moment and fires nothing; play() advances with rAF and emits
 * each event once as the playhead crosses it ('cue' for all of them, plus the event's own name).
 */
export function createTimeline(render, env = {}) {
  const raf = env.raf || ((cb) => globalThis.requestAnimationFrame(cb));
  const caf = env.caf || ((id) => globalThis.cancelAnimationFrame(id));
  const now = env.now || (() => globalThis.performance.now());
  const listeners = new Map();
  let seq = null, t = 0, playing = false, speed = 1, id = 0, last = 0, fired = -1;
  const waiters = [];   // every play() promise settles when the sequence ends (or is replaced), even across a pause
  const settle = (v) => { for (const r of waiters.splice(0)) r(v); };
  const emit = (type, payload) => { for (const fn of listeners.get(type) || []) fn(payload); };
  const fire = (to) => {
    if (!seq) return;
    for (const e of seq.events) if (e.t > fired && e.t <= to) { emit('cue', e); emit(e.name, e); }
    fired = to;
  };
  const draw = () => { if (seq) render(seq, t); emit('tick', { t, duration: seq ? seq.duration : 0 }); };
  const frame = () => {
    const n = now(), dt = Math.min(0.1, (n - last) / 1000) * speed;
    last = n;
    t = Math.min(seq.duration, t + dt);
    fire(t); draw();
    if (t >= seq.duration) { playing = false; emit('end', seq); settle(seq); return; }
    id = raf(frame);
  };
  const api = {
    load(s) { api.pause(); settle(null); seq = s; t = 0; fired = -1; emit('load', s); draw(); return api; },
    seek(time) { if (!seq) return api; t = clamp(+time || 0, 0, seq.duration); fired = t - 1e-9; draw(); return api; },   // a cue sitting exactly at t fires when play() resumes
    play() {
      if (!seq) return Promise.resolve(null);
      const p = new Promise((r) => waiters.push(r));
      if (playing) return p;
      if (seq.duration <= 0) { fire(0); draw(); emit('end', seq); settle(seq); return p; }
      if (t >= seq.duration) { t = 0; fired = -1; }
      playing = true; last = now();
      fire(t); draw();
      id = raf(frame);
      return p;
    },
    pause() { if (playing) { playing = false; caf(id); emit('pause', { t }); } return api; },
    on(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type).delete(fn); },
    get time() { return t; },
    get duration() { return seq ? seq.duration : 0; },
    get playing() { return playing; },
    get sequence() { return seq; },
    get speed() { return speed; },
    set speed(v) { speed = Math.max(0.05, +v || 1); },
  };
  return api;
}

// moving(t): true while the whole sheet is in flight, when a softer frame cannot be seen and a cheaper one can be felt
const makeSeq = (name, duration, draw, events = [], marks = {}, moving = null) =>
  ({ name, duration, draw, events: events.slice().sort((a, b) => a.t - b.t), marks, moving });
const ev = (t, name, data = {}) => ({ t, name, data });

/** Play sequences back to back on one clock. Each part draws whole frames. */
function chain(name, parts) {
  let off = 0;
  const offs = [], events = [], marks = {};
  for (const p of parts) {
    offs.push(off);
    for (const e of p.events) events.push({ ...e, t: e.t + off });
    marks[p.name] = { start: off, end: off + p.duration, ...p.marks };
    off += p.duration;
  }
  const at = (t) => { let i = parts.length - 1; while (i > 0 && t < offs[i]) i--; return i; };
  const draw = (ctx, t) => { const i = at(t); parts[i].draw(ctx, Math.min(t - offs[i], parts[i].duration)); };
  const moving = (t) => { const i = at(t); return !!(parts[i].moving && parts[i].moving(t - offs[i])); };
  return makeSeq(name, off, draw, events, marks, moving);
}

// ───────────────────────────── the motion system ─────────────────────────────

export function createMotion(canvas, options = {}) {
  const doc = canvas.ownerDocument || globalThis.document;
  const dpr = Math.min(options.maxDpr ?? 2, options.dpr ?? globalThis.devicePixelRatio ?? 1);
  const W = options.width ?? (canvas.clientWidth || 480), H = options.height ?? (canvas.clientHeight || W);
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  const mkCanvas = (w, h) => { const c = doc.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
  const layer = (paint, res = 1) => {
    const c = mkCanvas(Math.round(W * dpr * res), Math.round(H * dpr * res)), g = c.getContext('2d');
    g.scale(dpr * res, dpr * res); paint(g); return c;
  };
  let rs = 1;   // render scale of the current target: 1 on the visible canvas, below 1 on the motion buffer
  const base = (g) => g.setTransform(dpr * rs, 0, 0, dpr * rs, 0, 0);
  const setT = (g, m) => { const k = dpr * rs; g.setTransform(k * m[0], k * m[1], k * m[2], k * m[3], k * m[4], k * m[5]); };
  const blit = (g, sprite, M, clip, alpha = 1) => {
    if (alpha <= 0.004 || !sprite) return;
    g.save();
    if (M) setT(g, M); else base(g);
    if (clip) g.clip(clip);
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(sprite, 0, 0, W, H);
    g.restore();
  };

  let reduced = options.reducedMotion ?? !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let scene = { fold: 'eighth', snips: [], sheet: 'oat', seed: 1, lamps: [], pins: [], ...(options.scene || {}) };

  // ── flight resolution ──
  // Measured on a Pixel 7 emulator (Chrome 124): script time per frame is ~0.1 ms and the cost is fill: a dozen
  // blits of full-resolution paper. So while a sequence says the sheet is in flight AND the clock is playing, the
  // canvas itself drops to a lower backing resolution and the browser scales it up; seek() and every resting frame
  // are full resolution and exact. (Drawing into a second, smaller canvas and copying it across was tried first
  // and was far slower there: copying a canvas that changes every frame costs more than it saves.)
  // The scale starts from a pixel budget, drops when the device shows it cannot keep up, and only climbs back
  // after a clean run.
  const clock = (options.env && options.env.now) || (() => globalThis.performance.now());
  const fullW = canvas.width, fullH = canvas.height;
  const fixedScale = Number.isFinite(options.motionScale) ? clamp(options.motionScale, 0.2, 1) : null;
  const minScale = options.minMotionScale ?? 0.5;
  const snap = (s) => Math.round(clamp(s, 0.2, 1) * 20) / 20;
  let mscale = fixedScale ?? snap(clamp(Math.sqrt((options.motionPixels ?? 330000) / (fullW * fullH)), minScale, 1));
  let ceiling = 1, slow = 0, sawSlow = false, flew = false, lastFrame = 0, pinned = false;
  const resize = (s) => {
    const w = Math.round(fullW * s), h = Math.round(fullH * s);
    if (canvas.width === w && canvas.height === h) return;
    if (!pinned && canvas.style) {   // the layout size must not follow the backing size
      if (!canvas.style.width) canvas.style.width = W + 'px';
      if (!canvas.style.height) canvas.style.height = H + 'px';
      pinned = true;
    }
    canvas.width = w; canvas.height = h;   // clears the canvas and resets its state; the frame is redrawn at once
  };
  const govern = () => {
    const n = clock(), dt = n - lastFrame; lastFrame = n;
    if (fixedScale != null || !(dt > 0 && dt < 150)) return;
    if (dt > 24) { sawSlow = true; if (++slow >= 3 && mscale > minScale) { ceiling = mscale; mscale = Math.max(minScale, snap(mscale * 0.8)); slow = 0; } }
    else slow = 0;
  };

  const timeline = createTimeline((seq, t) => {
    const flying = timeline.playing && !!(seq.moving && seq.moving(t));
    if (flying) { govern(); flew = true; }
    rs = flying ? mscale : 1;
    resize(rs);
    rs = canvas.width / fullW;
    try {
      base(ctx); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, W, H);
      seq.draw(ctx, t);
    } finally { rs = 1; }
  }, options.env);
  timeline.on('end', () => {   // a clean run earns a little resolution back, but never past a scale that already failed
    if (fixedScale == null && flew && !sawSlow && mscale < 1) mscale = snap(Math.min(1, ceiling < 1 ? ceiling * 0.92 : 1, mscale * 1.12));
    flew = false; sawSlow = false; slow = 0;
  });
  const fullRes = () => { if (canvas.width !== fullW) { resize(1); if (timeline.sequence) timeline.seek(timeline.time); } };
  timeline.on('pause', fullRes);   // a paused frame is looked at: give it every pixel

  // ── assets: everything the renderer has to paint, painted once ──

  const viewMat = (v) => { const c = Math.cos(v.rotation) * v.scale, s = Math.sin(v.rotation) * v.scale; return [c, s, -s, c, v.cx, v.cy]; };
  const assetCache = new Map(), planCache = new Map(), boardCache = new Map();
  const lazy = (obj, key, make) => Object.defineProperty(obj, key, { configurable: true, get() { const v = make(); Object.defineProperty(obj, key, { value: v }); return v; } });
  const mixHex = (hex, to, k) => {
    const h = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
    const a = h(hex), b = h(to);
    return '#' + a.map((v, i) => Math.round(lerp(v, b[i], k)).toString(16).padStart(2, '0')).join('');
  };

  function assets(spec = scene) {
    const key = JSON.stringify([spec.fold, spec.snips, spec.sheet, spec.seed, spec.lamps, spec.pins, spec.creases !== false, spec.ghosts !== false, spec.wedgeRotation ?? null]);
    let A = assetCache.get(key);
    if (A) { assetCache.delete(key); assetCache.set(key, A); return A; }
    const fold = getFold(spec.fold);
    const wedge = applySnips(fold, spec.snips || []);
    const flake = unfoldFlake(fold, wedge);
    const common = { fold: fold.id, snips: spec.snips, wedge, flake, sheetColour: spec.sheet, seed: spec.seed, width: W, height: H, creases: spec.creases !== false };
    const full = buildFlakeScene({ ...common, lamps: spec.lamps, pins: spec.pins, state: 'unfolded' });
    const V0 = full.view, u = V0.scale, colour = sheetColour(spec.sheet);
    const bare = buildFlakeScene({ ...common, lamps: [], pins: [], board: false, state: 'unfolded' }).nodes;
    const cut = bare.findIndex((n) => n.t === 'path');
    const shadowNodes = cut < 0 ? [] : bare.slice(0, cut), paperNodes = cut < 0 ? [] : bare.slice(cut);
    const sil = cut < 0 ? null : bare[cut];
    A = {
      spec, fold, wedge, flake, ev: full.evaluation, V0, V0m: viewMat(V0), u, colour,
      lr: SIZES.lamp * u, pr: SIZES.pin * u,
      lampPx: (spec.lamps || []).map((p) => V0.toPx(Array.isArray(p) ? p : [p.x, p.y])),
      pinPx: (spec.pins || []).map((p) => V0.toPx(Array.isArray(p) ? p : [p.x, p.y])),
      patches: [], pinSprites: new Map(), foldedBy: new Map(),
    };
    A.invV0 = inv(A.V0m);
    const bk = Math.round(u * 100);
    if (!boardCache.has(bk)) boardCache.set(bk, layer((g) => paintScene(g, boardNodes(0, 0, W, H, { seed: 3, scale: clamp(u / 170, 0.6, 1.5) }))));
    A.board = boardCache.get(bk);
    lazy(A, 'final', () => layer((g) => paintScene(g, full.nodes)));
    lazy(A, 'shadow', () => layer((g) => paintScene(g, shadowNodes)));
    lazy(A, 'paper', () => layer((g) => paintScene(g, paperNodes)));
    lazy(A, 'flat', () => layer((g) => { g.drawImage(A.board, 0, 0, W, H); drawDimLamps(g, A, null, 1); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1; g.drawImage(A.shadow, 0, 0, W, H); g.drawImage(A.paper, 0, 0, W, H); }));
    lazy(A, 'dark', () => layer((g) => { g.drawImage(A.paper, 0, 0, W, H); g.globalCompositeOperation = 'source-in'; g.fillStyle = mixHex(colour, '#000000', 0.64);   /* the sheet's own colour, darker: shade stays warm */ g.fillRect(0, 0, W, H); }));
    lazy(A, 'back', () => layer((g) => paintScene(g, buildFlakeScene({ ...common, sheetColour: mixHex(colour, '#ffffff', 0.16), lamps: [], pins: [], board: false, shadow: false, creases: false, state: 'unfolded' }).nodes)));
    lazy(A, 'soft', () => layer((g) => { if (sil) paintScene(g, [{ t: 'shadow', d: sil.d, rule: sil.rule, blur: 0.045 * u, dx: 0, dy: 0, colour: 'rgba(0,0,0,0.42)' }]); }, 0.5));
    A.folded = (lattice = false) => {
      const k = JSON.stringify(lattice);
      if (!A.foldedBy.has(k)) {
        const sc = buildFlakeScene({ ...common, lamps: spec.lamps, pins: spec.pins, state: 'folded', lattice, board: false, ghosts: spec.ghosts !== false, rotation: spec.wedgeRotation });   // ghosts off: Friday and Saturday. wedgeRotation: stand the wedge on its tip in a portrait stage (undefined = the renderer's own pose)
        A.foldedBy.set(k, { sprite: layer((g) => paintScene(g, sc.nodes)), view: sc.view, m: viewMat(sc.view) });
      }
      return A.foldedBy.get(k);
    };
    assetCache.set(key, A);
    while (assetCache.size > (options.cacheSize ?? 4)) assetCache.delete(assetCache.keys().next().value);
    return A;
  }

  /** A lit (or covered) lamp as a soft-edged patch cut from the final render, so intensity is one alpha. */
  function lampPatch(A, i) {
    if (A.patches[i]) return A.patches[i];
    const R = Math.ceil(3.7 * A.lr), size = Math.round(2 * R * dpr);
    const x = Math.round((A.lampPx[i][0] - R) * dpr), y = Math.round((A.lampPx[i][1] - R) * dpr);
    const c = mkCanvas(size, size), g = c.getContext('2d');
    g.drawImage(A.final, -x, -y);
    g.globalCompositeOperation = 'destination-in';
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, '#000'); grad.addColorStop(0.72, '#000'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(0, 0, size, size);
    return (A.patches[i] = { c, x: x / dpr, y: y / dpr, s: size / dpr });
  }
  function pinSprite(A, state) {
    if (!A.pinSprites.has(state)) {
      const S = Math.ceil(6 * A.pr), c = mkCanvas(Math.round(2 * S * dpr), Math.round(2 * S * dpr)), g = c.getContext('2d');
      g.scale(dpr, dpr); paintScene(g, pinNodes(S, S, A.pr, state));
      A.pinSprites.set(state, { c, S });
    }
    return A.pinSprites.get(state);
  }

  // ── fold plan: who moves at each step, in what order, clipped to what ──

  function plan(A) {
    const fold = A.fold;
    if (planCache.has(fold.id)) return planCache.get(fold.id);
    const n2 = fold.sectors.length, m = fold.steps.length, V0 = A.V0;
    const T = [];
    for (let s = 0; s <= m; s++) T.push(fold.sectors.map((sec) => mul(sec.stages[s], inv(sec.matrix))));
    const order = [fold.sectors.map((s) => s.index)];
    for (let k = 0; k < m; k++) {
      const mv = new Set(fold.steps[k].moves);
      order.push([...order[k].filter((j) => !mv.has(j)), ...order[k].filter((j) => mv.has(j)).reverse()]);
    }
    // clip for a set of sectors: angular wedges in home pixels, a hair oversize so neighbours never show a seam
    const clipOf = (set) => {
      if (set.length >= n2) return null;
      const has = new Array(n2).fill(false);
      for (const j of set) has[j] = true;
      const p = new Path2D();
      for (let j = 0; j < n2; j++) {
        if (!has[j] || has[(j - 1 + n2) % n2]) continue;
        let e = j;
        while (has[(e + 1) % n2] && (e + 1) % n2 !== j) e = (e + 1) % n2;
        const A0 = fold.sectors[j].angle0 - 0.004;
        let A1 = fold.sectors[e].angle1 + 0.004;
        while (A1 < A0) A1 += TAU;
        const mid = (A0 + A1) / 2, o = V0.toPx([-Math.cos(mid) * 0.004, -Math.sin(mid) * 0.004]);
        p.moveTo(o[0], o[1]);
        const seg = Math.max(1, Math.ceil((A1 - A0) / (PI / 6)));
        for (let i = 0; i <= seg; i++) { const a = lerp(A0, A1, i / seg), q = V0.toPx([4 * Math.cos(a), 4 * Math.sin(a)]); p.lineTo(q[0], q[1]); }
        p.closePath();
      }
      return p;
    };
    const steps = fold.steps.map((st, a) => {
      const mv = new Set(st.moves);
      const stat = order[a].filter((j) => !mv.has(j));
      // coincident stationary layers: only the top one is ever seen
      const groups = new Map();
      for (const j of stat) { const k = mkey(fold.sectors[j].stages[a]); const g = groups.get(k) || { count: 0, top: j }; g.count++; g.top = j; groups.set(k, g); }
      const byT = new Map();
      for (const g of groups.values()) {
        const k = mkey(T[a][g.top]) + (g.count > 1 ? '|s' : '');
        if (!byT.has(k)) byT.set(k, { T: T[a][g.top], sectors: [], stacked: g.count > 1 });
        byT.get(k).sectors.push(g.top);
      }
      const panels = [...byT.values()].map((p) => ({ ...p, clip: clipOf(p.sectors) })).sort((p, q) => p.stacked - q.stacked);
      const home = stat.filter((j) => mkey(T[a][j]) === IDENT_KEY);
      const layers = new Map();
      for (const j of order[a]) if (mv.has(j)) {
        const k = mkey(T[a][j]);
        if (!layers.has(k)) layers.set(k, { T: T[a][j], sectors: [], home: k === IDENT_KEY });
        layers.get(k).sectors.push(j);
      }
      const L = [...layers.values()].map((l, i) => ({ ...l, index: i, clip: clipOf(l.sectors) }));
      return {
        normal: st.normal, crease: st.crease, panels, homeClip: clipOf(home), hasHome: home.length > 0,
        layers: L, lagUnit: L.length > 1 ? Math.min(TIMING.lagUnit, TIMING.lagMax / (L.length - 1)) : 0,
      };
    });
    const mid = fold.a0 + fold.wedgeAngle / 2;
    const P = { m, steps, pivot: [0.55 * Math.cos(mid), 0.55 * Math.sin(mid)] };
    planCache.set(fold.id, P);
    return P;
  }

  const camOf = (v) => ({ m: viewMat(v), rot: v.rotation, scale: v.scale });
  function mixCam(va, vb, p, pivot) {
    if (p <= 0) return camOf(va);
    if (p >= 1) return camOf(vb);
    const s = va.scale * Math.pow(vb.scale / va.scale, p);
    let dr = vb.rotation - va.rotation;
    while (dr > PI) dr -= TAU;
    while (dr < -PI) dr += TAU;
    const rot = va.rotation + dr * p, a = va.toPx(pivot), b = vb.toPx(pivot);
    const c = Math.cos(rot) * s, sn = Math.sin(rot) * s;
    return { m: [c, sn, -sn, c, lerp(a[0], b[0], p) - (c * pivot[0] - sn * pivot[1]), lerp(a[1], b[1], p) - (sn * pivot[0] + c * pivot[1])], rot, scale: s };
  }

  function drawDimLamps(g, A, cam, alpha) {
    if (alpha <= 0.004 || !A.lampPx.length) return;
    g.save(); base(g); g.globalAlpha = alpha;
    const k = cam ? cam.scale / A.u : 1;
    A.spec.lamps.forEach((l, i) => {
      const p = cam ? apply(cam.m, Array.isArray(l) ? l : [l.x, l.y]) : A.lampPx[i];
      paintScene(g, lampNodes(p[0], p[1], A.lr * k, 'dim'));
    });
    g.restore();
  }

  /**
   * The paper mid-fold. Step `a` is in flight (its movers at angle phi: PI = folded onto the
   * stack, 0 = lying open); every earlier step is still folded, every later one already open.
   * pose(layer) -> {phi, bump}. fx: {sweep: 0..1 position of the crease highlight, glint: its strength}.
   */
  function drawStack(g, A, P, a, pose, cam, fx = {}) {
    const st = P.steps[a], n = st.normal;
    const toPx = (Tm) => mul(cam.m, mul(Tm, A.invV0));
    const up = rot2([0, -TIMING.oblique], -cam.rot), throwV = rot2([LIGHT_AWAY[0] * TIMING.shadowThrow, LIGHT_AWAY[1] * TIMING.shadowThrow], -cam.rot);
    const nScreen = rot2(n, cam.rot);
    // 1. everything that is not moving: baked contact shadow for sectors lying at home, then the visible layers
    if (st.hasHome) blit(g, A.shadow, toPx([1, 0, 0, 1, 0, 0]), st.homeClip, 1);
    for (const p of st.panels) {
      const M = toPx(p.T);
      if (p.stacked) blit(g, A.soft, M, p.clip, 0.85);
      blit(g, det(p.T) > 0 ? A.paper : A.back, M, p.clip, 1);
    }
    // 2. the flaps
    const flying = st.layers.map((l) => {
      const { phi, bump } = pose(l);
      const c = Math.cos(phi) * (1 + bump), s = Math.sin(phi);
      const F = (gx, gy) => [1 + (gx - n[0]) * n[0], (gy - n[1]) * n[0], (gx - n[0]) * n[1], 1 + (gy - n[1]) * n[1], 0, 0];
      const Fp = F(n[0] * c + up[0] * s, n[1] * c + up[1] * s), Fs = F(n[0] * c + throwV[0] * s, n[1] * c + throwV[1] * s);
      // Lambert-ish: the visible side tilts towards or away from the top-left light as it turns
      const side = phi < PI / 2 ? -1 : 1;
      const lit = Math.abs(Math.cos(phi)) * 0.75 + side * s * (nScreen[0] * TO_LIGHT[0] + nScreen[1] * TO_LIGHT[1]) * 0.66;
      return { l, lift: s, open: det(Fp) > 0, T: mul(Fp, l.T), Ts: mul(Fs, l.T), dark: clamp((0.75 - lit) * 0.75 + 0.08 * s + bump * 1.5, 0, 0.62) };
    });
    // landed-side flaps first (leaders at the bottom), then those still over the stack (leader on top)
    const ordered = [...flying.filter((f) => f.open), ...flying.filter((f) => !f.open).reverse()];
    for (const f of ordered) {
      const M = toPx(f.T);
      const bake = f.l.home && f.open ? Math.pow(1 - f.lift, 3) : 0;
      blit(g, A.soft, toPx(f.Ts), f.l.clip, ((f.l.index === 0 ? 0.85 : 0.3) - 0.3 * f.lift) * (1 - bake));
      blit(g, A.shadow, M, f.l.clip, bake);
      blit(g, det(f.T) > 0 ? A.paper : A.back, M, f.l.clip, 1);
      blit(g, A.dark, M, f.l.clip, f.dark);
    }
    // 3. the crease: a hinge shadow while the flap is up, and a highlight that runs along it
    const lead = flying[0];
    if (lead && (lead.lift > 0.01 || fx.glint > 0.01)) {
      const pa = apply(cam.m, st.crease.a), pb = apply(cam.m, st.crease.b);
      g.save(); base(g); g.lineCap = 'round';
      g.strokeStyle = `rgba(0,0,0,${(0.22 * lead.lift).toFixed(3)})`; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(pa[0], pa[1]); g.lineTo(pb[0], pb[1]); g.stroke();
      const s = fx.sweep ?? 0.5, al = fx.glint ?? lead.lift * 0.85;
      if (al > 0.01) {
        const gr = g.createLinearGradient(pa[0], pa[1], pb[0], pb[1]);
        gr.addColorStop(clamp(s - 0.26), 'rgba(255,255,255,0)'); gr.addColorStop(clamp(s), `rgba(255,255,255,${al.toFixed(3)})`); gr.addColorStop(clamp(s + 0.26), 'rgba(255,255,255,0)');
        g.strokeStyle = gr; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(pa[0], pa[1]); g.lineTo(pb[0], pb[1]); g.stroke();
      }
      g.restore();
    }
  }

  /**
   * The flat sheet on the board. s: {lamp(i) -> 0..1, bloom(i) -> {r, a} | null,
   * pin(i) -> {state, alpha, scale, dx, dy, rot, ring:{r,a}} | null, finalMix 0..1}
   */
  function drawFlat(g, A, s = {}) {
    if (s.finalMix >= 1) { blit(g, A.final, null, null, 1); return; }
    blit(g, A.flat, null, null, 1);   // board, covered lamps, contact shadow and paper, composited once
    g.save(); base(g);
    A.lampPx.forEach((p, i) => {
      const lv = s.lamp ? s.lamp(i) : 0;
      if (lv > 0.004) { const q = lampPatch(A, i); g.globalAlpha = Math.min(1, lv); g.drawImage(q.c, q.x, q.y, q.s, q.s); }
    });
    g.globalAlpha = 1;
    A.lampPx.forEach((p, i) => {
      const b = s.bloom && s.bloom(i);
      if (!b || b.a <= 0.004) return;
      g.globalCompositeOperation = 'lighter';
      const gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], b.r);
      gr.addColorStop(0, `rgba(255,209,102,${(b.a * 0.9).toFixed(3)})`); gr.addColorStop(0.35, `rgba(255,159,28,${(b.a * 0.5).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,159,28,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(p[0], p[1], b.r, 0, TAU); g.fill();
      g.globalCompositeOperation = 'source-over';
    });
    A.pinPx.forEach((p, i) => {
      const q = s.pin ? s.pin(i) : null;
      if (!q || q.alpha <= 0.004) return;
      if (q.ring && q.ring.a > 0.004) {
        g.globalAlpha = q.ring.a; g.strokeStyle = TOKENS.label; g.lineWidth = 1.5;
        g.beginPath(); g.arc(p[0], p[1], q.ring.r, 0, TAU); g.stroke();
      }
      const sp = pinSprite(A, q.state), k = q.scale ?? 1;
      g.save(); g.globalAlpha = Math.min(1, q.alpha);
      g.translate(p[0] + (q.dx || 0), p[1] + (q.dy || 0)); if (q.rot) g.rotate(q.rot); g.scale(k, k);
      g.drawImage(sp.c, -sp.S, -sp.S, 2 * sp.S, 2 * sp.S);
      g.restore();
    });
    g.restore();
    if (s.finalMix > 0) blit(g, A.final, null, null, s.finalMix);
  }

  const pinStateOf = (A, i) => (A.ev.pins[i] && A.ev.pins[i].holding ? 'holding' : 'dropped');
  const pinRest = (A) => (i) => ({ state: pinStateOf(A, i), alpha: 1 });
  /** Reading order for lamps and pins: clockwise from twelve o'clock, inside before outside. */
  function clockOrder(points) {
    return points.map((p, i) => {
      const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y, r = Math.hypot(x, y);
      return { i, a: r < 0.08 ? -1 : (Math.atan2(x, -y) + TAU) % TAU, r };
    }).sort((p, q) => p.a - q.a || p.r - q.r).map((p) => p.i);
  }

  // ── reduced motion: any sequence as a cross-fade from its first frame to its last ──

  function crossfade(seq, dur = TIMING.reduced) {
    let a = null, b = null;
    const k = dur / Math.max(seq.duration, 1e-6);
    const grab = (t) => layer((g) => { seq.draw(g, t); });
    return makeSeq(seq.name, dur, (g, t) => {
      a = a || grab(0); b = b || grab(seq.duration);
      const x = clamp(t / dur);
      if (x < 1) blit(g, a, null, null, 1);
      blit(g, b, null, null, x * x * (3 - 2 * x));
    }, seq.events.map((e) => ({ ...e, t: e.t * k, data: { ...e.data, reduced: true, duration: e.data.duration ? dur : undefined } })), { reduced: true });
  }

  // ───────────────────────────── sequences ─────────────────────────────

  function unfoldCore(A, o = {}) {
    const P = plan(A), m = P.m, D = o.duration ?? TIMING.unfoldTotal[m - 1] ?? 1.2;
    const fd = A.folded(o.lattice ?? false), Vf = fd.view, invF = inv(fd.m);
    const lead = TIMING.unfoldLead;
    const w = Array.from({ length: m }, (_, i) => 1 + TIMING.unfoldStepGrowth * i), sum = w.reduce((x, y) => x + y, 0);
    const win = []; let t0 = lead;
    for (let i = 0; i < m; i++) { const d = ((D - lead) * w[i]) / sum; win.push({ a: m - 1 - i, start: t0, dur: d }); t0 += d; }
    const events = [ev(0, 'unfold:start', { steps: m, duration: D })];
    win.forEach((x, i) => {
      const st = P.steps[x.a], swing = TIMING.swing - st.lagUnit * (st.layers.length - 1);
      x.swing = swing;
      events.push(ev(x.start, 'unfold:step', { index: i, step: x.a, layers: st.layers.length }));
      events.push(ev(x.start + x.dur * swing, 'unfold:land', { index: i, step: x.a }));
    });
    events.push(ev(D, 'unfold:end', {}));
    const draw = (g, t) => {
      if (t >= D) { drawFlat(g, A, o.rest || {}); return; }
      const camP = EASE.inOut(clamp(t / (TIMING.camera * D)));
      const cam = mixCam(Vf, A.V0, camP, P.pivot);
      blit(g, A.board, null, null, 1);
      drawDimLamps(g, A, cam, camP);
      let cur = win[0];
      for (const x of win) if (t >= x.start) cur = x;
      const st = P.steps[cur.a], x = clamp((t - cur.start) / cur.dur);
      drawStack(g, A, P, cur.a, (l) => {
        const lag = l.index * st.lagUnit, land = lag + cur.swing;
        const e = EASE.swing(clamp((x - lag) / cur.swing));
        return { phi: PI * (1 - e), bump: x > land ? TIMING.overshoot * hump((x - land) / (1 - land)) : 0 };
      }, cam, { sweep: EASE.out(clamp(x / cur.swing)) });
      const fa = 1 - clamp(t / lead);
      if (fa > 0) blit(g, fd.sprite, mul(cam.m, invF), null, fa);
    };
    return makeSeq('unfold', D, draw, events, { steps: win.map((x) => ({ step: x.a, start: x.start, land: x.start + x.dur * x.swing, end: x.start + x.dur })) }, (t) => t < D);
  }

  function foldCore(A, o = {}) {
    const P = plan(A), m = P.m, lead = TIMING.foldLead, tail = TIMING.foldTail;
    const fd = A.folded(o.lattice ?? false), Vf = fd.view, invF = inv(fd.m);
    const fresh = assets({ ...A.spec, creases: false });   // the sheet as it lay before the first crease
    const win = []; let t0 = lead;
    for (let a = 0; a < m; a++) { const d = TIMING.foldStep * (1 - 0.06 * a); win.push({ a, start: t0, dur: d }); t0 += d; }
    const D = t0 + tail, camStart = win[m - 1].start + (m > 1 ? 0 : win[0].dur * 0.5);
    const events = [ev(0, 'fold:start', { steps: m, duration: D })];
    for (const x of win) {
      const st = P.steps[x.a];
      x.swing = 0.72 - st.lagUnit * (st.layers.length - 1);
      events.push(ev(x.start, 'fold:step', { step: x.a + 1 }), ev(x.start + x.dur * 0.72, 'fold:crease', { step: x.a + 1, layers: A.fold.steps[x.a].layersAfter }));
    }
    events.push(ev(D, 'fold:end', {}));
    const draw = (g, t) => {
      if (t <= 0) { blit(g, fresh.final, null, null, 1); return; }
      if (t >= D) { blit(g, A.board, null, null, 1); blit(g, fd.sprite, null, null, 1); return; }
      const camP = EASE.inOut(clamp((t - camStart) / (D - tail * 0.4 - camStart)));
      const cam = mixCam(A.V0, Vf, camP, P.pivot);
      blit(g, A.board, null, null, 1);
      drawDimLamps(g, A, cam, 1 - camP);
      let cur = win[0];
      for (const x of win) if (t >= x.start) cur = x;
      const st = P.steps[cur.a], x = clamp((t - cur.start) / cur.dur), L = st.layers.length;
      const press = clamp((x - 0.72) / 0.28);
      drawStack(g, A, P, cur.a, (l) => {
        const lag = (L - 1 - l.index) * st.lagUnit;
        return { phi: PI * EASE.fold(clamp((x - lag) / cur.swing)), bump: 0.02 * hump(press) };
      }, cam, { sweep: EASE.out(press), glint: press > 0 ? 0.8 * Math.sin(PI * press) : 0 });
      const a0 = 1 - clamp(t / lead);            // pins lift and the lamp glow under the paper goes out
      if (a0 > 0) blit(g, fresh.final, null, null, a0);
      const a1 = clamp((t - (D - tail * 0.7)) / (tail * 0.7));
      if (a1 > 0) blit(g, fd.sprite, mul(cam.m, invF), null, a1);
    };
    return makeSeq('fold', D, draw, events, { steps: win.map((x) => ({ step: x.a, start: x.start, crease: x.start + x.dur * 0.72, end: x.start + x.dur })) }, (t) => t > 0 && t < D);
  }

  function lampsSeq(A, o = {}) {
    const lit = clockOrder(A.spec.lamps).filter((i) => A.ev.lamps[i].lit), n = lit.length;
    const rank = new Map(lit.map((i, k) => [i, k]));
    const perfect = !!A.ev.solved;
    const at = (k) => TIMING.lampLead + TIMING.lampGap * k;
    const D = at(Math.max(0, n - 1)) + TIMING.lampBloom + (o.finish ? 0.15 : 0);
    const events = lit.map((i, k) => ev(at(k), 'lamp:catch', { index: k, total: n, lamp: i, perfect }));
    if (perfect && n) events.push(ev(at(n - 1) + 0.45, 'lamps:perfect', { total: n }));
    events.push(ev(D, 'lamps:end', { lit: n, total: A.spec.lamps.length }));
    const pins = o.pins === 'rest' ? pinRest(A) : null;
    const draw = (g, t) => drawFlat(g, A, {
      lamp: (i) => (rank.has(i) ? EASE.out(clamp((t - at(rank.get(i))) / TIMING.lampRise)) : EASE.out(clamp(t / 0.3))), // covered lamps warm up together, dully
      bloom: reduced ? null : (i) => {
        if (!rank.has(i)) return null;
        const y = (t - at(rank.get(i))) / TIMING.lampBloom;
        if (y <= 0 || y >= 1) return null;
        return { r: A.lr * (2.2 + 3.4 * EASE.out(y)), a: 0.6 * (1 - y) * (1 - y) * clamp(y / 0.08) };
      },
      pin: pins, finalMix: o.finish ? clamp((t - (D - 0.15)) / 0.15) : 0,
    });
    return makeSeq('lamps', D, draw, events, { order: lit, at: lit.map((_, k) => at(k)) });
  }

  function pinsSeq(A, o = {}) {
    const all = clockOrder(A.spec.pins);
    const which = o.only != null ? [o.only] : [...all.filter((i) => pinStateOf(A, i) === 'holding'), ...all.filter((i) => pinStateOf(A, i) === 'dropped')];
    const start = new Map(); let t0 = 0.05; const events = [];
    for (const i of which) {
      const hold = (o.force || pinStateOf(A, i)) === 'holding';
      start.set(i, { t: t0, hold });
      if (hold) { events.push(ev(t0 + TIMING.pinTick * 0.6, 'pin:tick', { pin: i })); t0 += TIMING.pinGap; }
      else { events.push(ev(t0 + TIMING.pinDrop * 0.3, 'pin:drop', { pin: i })); t0 += 0.16; }
    }
    const lastDur = which.length && !start.get(which[which.length - 1]).hold ? TIMING.pinDrop : TIMING.pinTick;
    const D = t0 + lastDur + 0.15;
    const pin = (t) => (i) => {
      const s = start.get(i);
      if (!s) return o.only != null ? { state: pinStateOf(A, i), alpha: 1 } : null;
      if (t < s.t) return null;
      if (reduced) return { state: s.hold ? 'holding' : 'dropped', alpha: EASE.out(clamp((t - s.t) / 0.2)) };
      if (s.hold) {
        const y = clamp((t - s.t) / TIMING.pinTick), z = clamp((y - 0.6) / 0.4);
        return {
          state: 'holding', alpha: clamp(y / 0.25), dy: -3 * (1 - clamp(y / 0.6)),
          scale: y < 0.6 ? lerp(1.22, 0.95, EASE.in(y / 0.6)) : lerp(0.95, 1, EASE.out(z)),
          ring: y > 0.6 ? { r: A.pr * (1.3 + 1.5 * EASE.out(z)), a: 0.45 * (1 - z) } : null,
        };
      }
      const y = clamp((t - s.t) / TIMING.pinDrop);
      if (y < 0.3) { const q = y / 0.3; return { state: 'holding', alpha: clamp(y / 0.08), rot: 0.32 * Math.sin(q * 9) * q, dy: -1 }; } // nothing to hold: it wobbles…
      const z = (y - 0.3) / 0.7;                                                                                                   // …tips over and takes two small hops (metal may bounce; paper may not)
      return { state: 'dropped', alpha: 1, dy: -5 * Math.abs(Math.sin(TAU * z)) * (1 - z) * (1 - z), rot: 0.1 * (1 - z) * Math.cos(TAU * z) };
    };
    const draw = (g, t) => drawFlat(g, A, { lamp: () => 1, pin: pin(t), finalMix: clamp((t - (D - 0.15)) / 0.15) });
    return makeSeq('pins', D, draw, events, { order: which });
  }

  function lockSeq(A, o = {}) {
    const D = 0.7, hit = 0.14;
    const text = o.text ?? `${A.spec.snips.length} snip${A.spec.snips.length === 1 ? '' : 's'}`, note = o.note ?? 'LOCKED';
    const lit = A.spec.lamps.map((_, i) => i).filter((i) => A.ev.lamps[i].lit);
    // The card sits at the foot of the canvas, unless a pin or a lamp is there: then at the head, where it hides
    // fewer of them. A card over a pin reads as a pin that is gone.
    const placeCard = (w, h) => {
      const pad = 6;
      const covered = (cy) => [...A.pinPx.map((p) => [p, A.pr]), ...A.lampPx.map((p) => [p, A.lr])].filter(([p, r]) =>
        p[0] + r + pad > W / 2 - w / 2 && p[0] - r - pad < W / 2 + w / 2 && p[1] + r + pad > cy - h / 2 && p[1] - r - pad < cy + h / 2).length;
      const foot = H - h * 0.95, head = h * 0.95;
      return covered(foot) > 0 && covered(head) < covered(foot) ? head : foot;
    };
    const draw = (g, t) => {
      blit(g, A.final, null, null, 1);
      g.save(); base(g);
      const y = (t - hit) / 0.5;                       // every lit lamp answers the stamp, once
      if (!reduced && y > 0 && y < 1) for (const i of lit) {
        const p = A.lampPx[i], r = A.lr * (2.4 + 2.2 * EASE.out(y)), al = 0.3 * (1 - y) * (1 - y);
        g.globalCompositeOperation = 'lighter';
        const gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
        gr.addColorStop(0, `rgba(255,209,102,${al.toFixed(3)})`); gr.addColorStop(1, 'rgba(255,159,28,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(p[0], p[1], r, 0, TAU); g.fill();
        g.globalCompositeOperation = 'source-over';
      }
      const fs = Math.max(18, Math.round(W * 0.05));
      g.font = `600 ${fs}px Fraunces, "Iowan Old Style", Palatino, Georgia, serif`;
      const tw = g.measureText(text).width;
      g.font = `700 ${Math.round(fs * 0.42)}px "Atkinson Hyperlegible", Verdana, sans-serif`;
      const nw = g.measureText(note).width + note.length * 1.2;
      const w = tw + nw + fs * 1.9, h = fs * 1.75, sn = fs * 0.5, cx = W / 2, cy = placeCard(w, h);
      const down = reduced ? 1 : clamp(t / hit), set = reduced ? 1 : clamp((t - hit) / 0.2);
      const k = reduced ? 1 : t < hit ? lerp(1.35, 0.96, EASE.in(down)) : lerp(0.96, 1, EASE.out(set));
      const lift = reduced ? 0 : 1 - EASE.in(down);
      g.globalAlpha = reduced ? EASE.out(clamp(t / 0.25)) : clamp(t / (hit * 0.6));
      g.translate(cx, cy); g.scale(k, k);
      const tag = new Path2D(`M${-w / 2} ${-h / 2}H${w / 2 - sn}L${w / 2} ${-h / 2 + sn}V${h / 2}H${-w / 2}Z`);
      g.save(); g.translate(2 + 9 * lift, 3 + 14 * lift); g.fillStyle = `rgba(0,0,0,${(0.5 - 0.25 * lift).toFixed(3)})`; g.fill(tag); g.restore();
      g.fillStyle = TOKENS.label; g.fill(tag);
      g.fillStyle = TOKENS.labelShade; g.fillRect(-w / 2, h / 2 - 2, w, 2);
      g.fillStyle = TOKENS.ink; g.textBaseline = 'middle'; g.textAlign = 'left';
      g.font = `600 ${fs}px Fraunces, "Iowan Old Style", Palatino, Georgia, serif`;
      g.fillText(text, -w / 2 + fs * 0.6, 1);
      g.font = `700 ${Math.round(fs * 0.42)}px "Atkinson Hyperlegible", Verdana, sans-serif`;
      let x = -w / 2 + fs * 0.6 + tw + fs * 0.5;
      for (const ch of note) { g.fillText(ch, x, 2); x += g.measureText(ch).width + 1.2; }
      const rule = reduced ? 1 : EASE.out(clamp((t - hit) / 0.3));   // a brass rule is drawn under the number as it locks
      g.fillStyle = TOKENS.brass; g.fillRect(-w / 2 + fs * 0.6, fs * 0.56, tw * rule, 2.5);
      g.restore();
    };
    return makeSeq('lock', D, draw, [ev(reduced ? 0 : hit, 'score:lock', { underPar: !!o.underPar, text })], { hit });
  }

  function confettiSeq(A) {
    const rnd = mulberry(A.spec.seed * 977 + 13), u = A.u, D = 2.05;
    const cols = [A.colour, mixHex(A.colour, '#ffffff', 0.3), mixHex(A.colour, '#1B2330', 0.18), TOKENS.label];
    const scraps = [];
    for (let tries = 0; scraps.length < 46 && tries < 6000; tries++) {
      const p = [rnd() * 2 - 1, rnd() * 2 - 1];
      if (!flakeContains(A.flake, p)) continue;
      const nv = rnd() < 0.5 ? 3 : 4, shape = [];
      for (let k = 0; k < nv; k++) { const a = (k / nv) * TAU + rnd() * 0.7, r = 0.6 + rnd() * 0.5; shape.push([Math.cos(a) * r, Math.sin(a) * r]); }
      const ang = Math.atan2(p[1], p[0]) + (rnd() - 0.5) * 1.3;
      scraps.push({
        p0: A.V0.toPx(p), dir: [Math.cos(ang), Math.sin(ang)], dist: u * (0.05 + 0.24 * rnd()), size: u * (0.02 + 0.035 * rnd()), shape,
        col: cols[Math.floor(rnd() * cols.length)], t0: 0.06 + rnd() * 0.2, life: 0.6 + rnd() * 0.5, r0: rnd() * TAU, spin: (rnd() - 0.5) * 7,
        flips: 1 + Math.floor(rnd() * 3), hop: u * (0.03 + 0.07 * rnd()), sway: 0,
      });
    }
    // the punchline: one big scrap that lets everyone else finish, then zig-zags down on its own
    const late = { p0: A.V0.toPx([0.02, -0.5]), dir: [0.06, 1], dist: u * 0.55, size: u * 0.075, shape: [[-1, -0.7], [1, -0.5], [0.8, 0.8], [-0.9, 0.6]], col: A.colour, t0: 0.95, life: 0.95, r0: 0.3, spin: 1.4, flips: 3, hop: u * 0.1, sway: u * 0.13 };
    scraps.push(late);
    const draw = (g, t) => {
      blit(g, A.board, null, null, 1);
      drawDimLamps(g, A, null, 1);
      const x = clamp((t - 0.05) / 0.26), a = 1 - EASE.out(x);
      if (a > 0.004) {  // a shiver, then the sheet lets go
        const c = A.V0.toPx([0, 0]), k = 1 + 0.035 * EASE.out(x), r = t < 0.05 ? 0.008 * Math.sin(t * 150) : 0;
        const cs = Math.cos(r) * k, sn = Math.sin(r) * k, M = [cs, sn, -sn, cs, c[0] - (cs * c[0] - sn * c[1]), c[1] - (sn * c[0] + cs * c[1])];
        blit(g, A.shadow, M, null, a); blit(g, A.paper, M, null, a);
      }
      g.save(); base(g);
      for (const pass of [0, 1]) for (const s of scraps) {
        if (t < s.t0) continue;
        const y = clamp((t - s.t0) / s.life), e = s === late ? y * y * (3 - 2 * y) : EASE.out(y);
        const h = Math.sin(PI * Math.pow(y, 0.7)) * s.hop * (s === late ? 1 - 0.6 * y : 1);
        const sw = s.sway * Math.sin(y * TAU * 2.25) * (1 - y);
        const px = clamp(s.p0[0] + s.dir[0] * s.dist * e + sw, 10, W - 10), py = clamp(s.p0[1] + s.dir[1] * s.dist * e, 10, H - 10);
        const flip = Math.cos(PI * s.flips * e), rot = s.r0 + s.spin * e;
        g.save();
        if (pass === 0) { g.translate(px + h * 0.45, py + h * 0.7); g.fillStyle = `rgba(0,0,0,${(0.36 * (1 - 0.5 * h / s.hop)).toFixed(3)})`; }
        else { g.translate(px, py - h * 0.5); g.fillStyle = flip < 0 ? mixHex(s.col, '#ffffff', 0.2) : s.col; }
        g.rotate(rot); g.scale(s.size * (Math.abs(flip) * 0.85 + 0.15), s.size);
        g.beginPath(); s.shape.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath(); g.fill();
        g.restore();
      }
      g.restore();
    };
    return makeSeq('confetti', D, draw, [ev(0.05, 'confetti:burst', { pieces: A.flake.pieces }), ev(late.t0, 'confetti:straggler', {}), ev(late.t0 + late.life, 'confetti:last', {})], { burst: 0.05, straggler: late.t0 });
  }

  function sheetInSeq(A) {
    const D = 0.55, landX = 0.78, u = A.u;
    const from = [W * 0.95, -H * 0.62], tl = Math.hypot(from[0], from[1]), dir = [-from[0] / tl, -from[1] / tl];
    const draw = (g, t) => {
      const x = clamp(t / D), e = EASE.paper(clamp(x / landX)), over = 0.012 * u * hump((x - landX) / (1 - landX));
      const h = Math.pow(1 - e, 0.7), r = -0.13 * (1 - e);
      const c = A.V0.toPx([0, 0]), ox = from[0] * (1 - e) + dir[0] * over, oy = from[1] * (1 - e) + dir[1] * over;
      const cs = Math.cos(r), sn = Math.sin(r), M = [cs, sn, -sn, cs, c[0] + ox - (cs * c[0] - sn * c[1]), c[1] + oy - (sn * c[0] + cs * c[1])];
      blit(g, A.board, null, null, 1);
      drawDimLamps(g, A, null, 1);
      const Ms = M.slice(); Ms[4] += LIGHT_AWAY[0] * h * 0.16 * u; Ms[5] += LIGHT_AWAY[1] * h * 0.16 * u;
      blit(g, A.soft, Ms, null, 0.9 * Math.min(1, h * 3 + 0.25) * (1 - Math.pow(1 - h, 3) * 0.7));   // high: far, soft shadow
      blit(g, A.shadow, M, null, Math.pow(1 - h, 3));                                                  // down: the contact shadow takes over
      blit(g, A.paper, M, null, 1);
      blit(g, A.final, null, null, clamp((x - 0.82) / 0.18));                                           // patted flat: pins in, lamps glow through
    };
    return makeSeq('sheetIn', D, draw, [ev(0, 'sheet:in', {}), ev(D * landX, 'sheet:land', {})], { land: D * landX }, (t) => t < D * landX);
  }

  function snipSeq(a, b, layers, o = {}) {
    const B = assets(scene), fold = B.fold;
    const A2 = assets({ ...scene, snips: [...scene.snips, [a, b]] });
    const lat = o.lattice ?? true, fb = B.folded(lat), fa = A2.folded(lat), view = fb.view, u = view.scale;
    const pt = (id) => { if (Array.isArray(id)) return id; const p = fold.latticeById.get(id); if (!p) throw new Error('snipCut: unknown lattice point ' + id); return [p.x, p.y]; };
    const pa = view.toPx(pt(a)), pb = view.toPx(pt(b));
    const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1, dir = [(pb[0] - pa[0]) / len, (pb[1] - pa[1]) / len], nrm = [-dir[1], dir[0]], ang = Math.atan2(dir[1], dir[0]);
    const L = layers ?? fold.layers;
    const size = clamp(u * 0.5, 90, 200), k = size / 2.05, bite = 0.55 * k;
    const tArr = 0.14, tCut = clamp(0.24 + 0.16 * (len / u) + 0.012 * L, 0.3, 0.62), tThru = tArr + tCut, tExit = 0.18;
    const chomps = Math.max(1, Math.round(len / (0.5 * k)));
    // the offcut(s) this snip frees, one fluttering copy per layer (capped: more reads as noise)
    const fresh = A2.wedge.offcuts.slice(B.wedge.offcuts.length);
    const rnd = mulberry(scene.seed * 131 + scene.snips.length * 17 + 5);
    const centre = view.toPx(plan(B).pivot), pieces = [];
    for (const oc of fresh) {
      const ring = oc.outer.map(view.toPx);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx = 0, cy = 0;
      for (const p of ring) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); cx += p[0] / ring.length; cy += p[1] / ring.length; }
      const pad = Math.ceil(0.08 * u) + 4, w = x1 - x0 + 2 * pad, h = y1 - y0 + 2 * pad;
      const local = ring.map((p) => [p[0] - x0 + pad, p[1] - y0 + pad]);
      const mk = (paint) => { const c = mkCanvas(Math.round(w * dpr), Math.round(h * dpr)), g = c.getContext('2d'); g.scale(dpr, dpr); paint(g); return c; };
      const d = 'M' + local.map((p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';
      const sprite = mk((g) => paintScene(g, offcutNodes(local, { colour: B.colour, seed: scene.seed, unit: u }).filter((n) => n.t !== 'shadow')));
      const shadow = mk((g) => paintScene(g, [{ t: 'shadow', d, blur: Math.max(1.5, 0.02 * u), dx: 0, dy: 0, colour: 'rgba(0,0,0,0.55)' }]));
      let out = [cx - centre[0], cy - centre[1]]; const ol = Math.hypot(out[0], out[1]) || 1; out = [out[0] / ol, out[1] / ol];
      const copies = Math.min(L, 4);
      for (let i = 0; i < copies && pieces.length < 8; i++) {
        const d2 = rot2(out, (rnd() - 0.5) * 1.1);
        pieces.push({ sprite, shadow, w, h, cx: cx - x0 + pad, cy: cy - y0 + pad, x: cx, y: cy, dir: d2, dist: u * (0.1 + 0.1 * rnd()), fall: u * (0.14 + 0.12 * rnd()), delay: i * 0.045, life: 0.72 + 0.22 * rnd(), spin: (rnd() - 0.5) * 2.8, flips: 2 + Math.floor(rnd() * 2), sway: u * 0.03 * (rnd() - 0.5), mirror: i % 2 ? -1 : 1 });
      }
    }
    const flutter = pieces.length ? Math.max(...pieces.map((p) => p.delay + p.life)) + 0.4 : 0;
    const D = tThru + Math.max(tExit + 0.06, flutter);
    const events = [ev(0, 'snip:arrive', {}), ev(tArr, 'snip:cut', { layers: L, duration: tCut }), ev(tThru, 'snip:through', { offcuts: fresh.length })];
    if (pieces.length) events.push(ev(tThru, 'offcut:detach', { pieces: pieces.length }), ev(tThru + pieces[0].life, 'offcut:land', {}));
    const draw = (g, t) => {
      blit(g, B.board, null, null, 1);
      if (t >= tThru) blit(g, fa.sprite, null, null, 1);
      else {
        blit(g, fb.sprite, null, null, 1);
        const p = EASE.cut(clamp((t - tArr) / tCut));
        if (p > 0) {   // the cut opens behind the blades: a sliver of the "after" state, widest where the scissors have been longest
          const cur = [pa[0] + dir[0] * len * p, pa[1] + dir[1] * len * p], w0 = Math.max(3, 0.03 * u * Math.min(1, p * 3)), s = [pa[0] - dir[0] * 3, pa[1] - dir[1] * 3];
          g.save(); base(g);
          g.beginPath(); g.moveTo(s[0] + nrm[0] * w0, s[1] + nrm[1] * w0); g.lineTo(cur[0] + nrm[0], cur[1] + nrm[1]); g.lineTo(cur[0] - nrm[0], cur[1] - nrm[1]); g.lineTo(s[0] - nrm[0] * w0, s[1] - nrm[1] * w0); g.closePath(); g.clip();
          g.drawImage(fa.sprite, 0, 0, W, H);
          g.restore();
        }
      }
      for (const pc of pieces) {
        const y = (t - tThru - pc.delay) / pc.life;
        if (y < 0) { if (t >= tThru) { g.save(); base(g); g.drawImage(pc.sprite, pc.x - pc.cx, pc.y - pc.cy, pc.w, pc.h); g.restore(); } continue; }
        const fade = 1 - clamp((y - 1 - 0.15 / pc.life) / (0.25 / pc.life));
        if (fade <= 0) continue;
        const yy = clamp(y), e = EASE.out(yy), h = Math.sin(PI * Math.pow(yy, 0.55));
        const px = pc.x + pc.dir[0] * pc.dist * e + pc.sway * Math.sin(yy * TAU * 1.5) * (1 - yy), py = pc.y + pc.dir[1] * pc.dist * e + pc.fall * yy * yy;
        const flip = Math.cos(PI * pc.flips * e) * pc.mirror, rot = pc.spin * e, fx = Math.sign(flip || 1) * (Math.abs(flip) * 0.88 + 0.12);
        g.save(); base(g); g.globalAlpha = fade * 0.62 * (1 - 0.6 * h);   // high: wide, faint shadow far from the scrap; it tightens and darkens on the way down
        g.translate(px + LIGHT_AWAY[0] * h * 0.1 * u, py + LIGHT_AWAY[1] * h * 0.1 * u); g.rotate(rot); g.scale(fx * (1 + 0.5 * h), 1 + 0.5 * h);
        g.drawImage(pc.shadow, -pc.cx, -pc.cy, pc.w, pc.h); g.restore();
        g.save(); base(g); g.globalAlpha = fade;
        g.translate(px, py - h * 0.04 * u); g.rotate(rot); g.scale(fx * (1 + 0.06 * h), 1 + 0.06 * h);
        g.drawImage(pc.sprite, -pc.cx, -pc.cy, pc.w, pc.h); g.restore();
      }
      if (t < tThru + tExit) {
        const arr = EASE.out(clamp(t / tArr)), p = EASE.cut(clamp((t - tArr) / tCut)), ex = EASE.in(clamp((t - tThru) / tExit));
        const along = -0.5 * k * (1 - arr) + len * p + 0.3 * k * ex;
        const open = t < tArr ? 0.72 * arr : t < tThru ? 0.14 + 0.58 * (0.5 + 0.5 * Math.cos(PI * (2 * chomps - 1) * clamp((t - tArr) / tCut))) : 0.14 + 0.3 * ex;
        g.save(); base(g); g.globalAlpha = Math.min(arr, 1 - ex);
        paintScene(g, scissorsNodes(pa[0] + dir[0] * (along - bite), pa[1] + dir[1] * (along - bite), size, { open, angle: ang, shadow: options.scissorShadow !== false }));
        g.restore();
      }
    };
    return { seq: makeSeq('snip', D, draw, events, { arrive: tArr, through: tThru, chomps }), after: A2 };
  }

  // ───────────────────────────── public API ─────────────────────────────

  let prepToken = 0;
  const prepJobs = (A) => [
    () => void A.paper, () => void A.shadow, () => void A.flat, () => void A.back, () => void A.dark, () => void A.soft, () => void A.final,
    () => { plan(A); A.folded(false); },
    () => { A.lampPx.forEach((_, i) => lampPatch(A, i)); for (const s of new Set(A.pinPx.map((_, i) => pinStateOf(A, i)))) pinSprite(A, s); },
  ];
  const run = (seq, o = {}) => { timeline.load(seq); if (o.autoplay !== false) timeline.play(); return seq; };
  const soften = (seq) => (reduced ? crossfade(seq) : seq);

  const motion = {
    timeline, canvas, width: W, height: H, dpr,
    get reducedMotion() { return reduced; },
    set reducedMotion(v) { reduced = !!v; },
    get scene() { return scene; },
    setScene(s) { scene = { ...scene, ...s }; return motion; },
    /** Build the sprites for the current scene ahead of time (call when a snip commits, not when Unfold is tapped). */
    prepare() { for (const job of prepJobs(assets())) job(); return assets(); },
    /**
     * The same work, one sprite per idle slice, so nothing blocks a frame. Resolves when the scene is warm.
     * Call it whenever the scene changes; a newer call supersedes an older one.
     */
    prepareIdle() {
      const A = assets(), jobs = prepJobs(A), token = ++prepToken;
      const idle = globalThis.requestIdleCallback ? (fn) => globalThis.requestIdleCallback(fn, { timeout: 120 }) : (fn) => setTimeout(fn, 0);
      return new Promise((resolve) => {
        const step = () => {
          if (token !== prepToken) return resolve(false);
          const job = jobs.shift();
          if (!job) return resolve(true);
          job(); idle(step);
        };
        idle(step);
      });
    },
    /** Resolution the next in-flight frame will be drawn at, as a fraction of the canvas (1 = full). */
    get motionScale() { return mscale; },
    /** Redraw the current moment at full resolution (after pausing mid-flight, before a screenshot). */
    sharpen() { fullRes(); return motion; },
    evaluation() { return assets().ev; },

    /** Flat sheet -> folded wedge, fold by fold. Ends on the renderer's static folded view. */
    fold(foldId, o = {}) {
      if (foldId) motion.setScene({ fold: typeof foldId === 'string' ? foldId : foldId.id });
      return run(soften(foldCore(assets(), o)), o);
    },
    /**
     * Folded wedge -> open flake, then (tail, default on) lamps catch and pins tick, or confetti if it
     * fell apart. The paper motion itself is marks.unfold (≈1.2 s); the last frame is the static render.
     */
    unfold(foldId, snips, o = {}) {
      if (foldId) motion.setScene({ fold: typeof foldId === 'string' ? foldId : foldId.id });
      if (snips) motion.setScene({ snips });
      const A = assets();
      const core = soften(unfoldCore(A, o));
      if (o.tail === false) return run(core, o);
      if (!A.flake.connected) return run(chain('unfold', [core, soften(confettiSeq(A))]), o);
      const parts = [core, lampsSeq(A, {}), pinsSeq(A, {})];
      if (o.lock && A.ev.solved) parts.push(soften(lockSeq(A, o)));
      return run(chain('unfold', parts), o);
    },
    /** Scissors travel a -> b (lattice ids or sheet points) on the folded wedge; commits the snip to the scene. */
    snipCut(a, b, layers, o = {}) {
      const { seq } = snipSeq(a, b, layers, o);
      scene = { ...scene, snips: [...scene.snips, [a, b]] };
      return run(soften(seq), o);
    },
    lampsCatch(lamps, o = {}) { if (lamps) motion.setScene({ lamps }); return run(lampsSeq(assets(), { pins: 'rest', finish: true }), o); },
    pinTick(i = 0, o = {}) { return run(pinsSeq(assets(), { only: i, force: 'holding' }), o); },
    pinDrop(i = 0, o = {}) { return run(pinsSeq(assets(), { only: i, force: 'dropped' }), o); },
    pinsCheck(o = {}) { return run(pinsSeq(assets(), {}), o); },
    confetti(o = {}) { return run(soften(confettiSeq(assets())), o); },
    sheetIn(o = {}) { motion.setScene({ snips: [] }); return run(soften(sheetInSeq(assets({ ...scene, creases: false }))), o); },
    scoreLock(o = {}) { return run(lockSeq(assets(), o), o); },
    /** The static renderer's own output, through the same sprite path ('unfolded' | 'folded'). */
    still(state = 'unfolded', o = {}) {
      const A = assets();
      return run(makeSeq('still', 0, (g) => { if (state === 'folded') { blit(g, A.board, null, null, 1); blit(g, A.folded(o.lattice ?? false).sprite, null, null, 1); } else blit(g, A.final, null, null, 1); }), { autoplay: false });
    },
    /** Wire timeline events to snip-audio.js cue functions. Safe to call with a muted or missing engine. */
    bindAudio(audio) {
      if (!audio) return () => {};
      const safe = (fn) => (e) => { try { fn(e.data || {}); } catch (err) { /* sound must never break motion */ } };
      const offs = [
        timeline.on('unfold:start', safe((d) => audio.unfoldRustle(d.steps, { duration: d.duration }))),
        timeline.on('fold:crease', safe((d) => audio.foldCrease(d.step))),
        timeline.on('snip:cut', safe((d) => audio.snip(d.layers))),
        timeline.on('offcut:detach', safe(() => audio.offcutFlutter())),
        timeline.on('lamp:catch', safe((d) => audio.lampCatch(d.index, d.total, { perfect: d.perfect }))),
        timeline.on('pin:tick', safe(() => audio.pinTick())),
        timeline.on('pin:drop', safe(() => audio.pinDrop())),
        timeline.on('confetti:burst', safe(() => audio.confetti())),
        timeline.on('sheet:in', safe(() => audio.freshSheet())),
        timeline.on('score:lock', safe((d) => (d.underPar ? audio.underParFlourish() : audio.parChime()))),
      ];
      return () => offs.forEach((f) => f());
    },
  };
  return motion;
}

export default createMotion;
