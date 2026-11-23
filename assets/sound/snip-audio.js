/**
 * SNIP — synthesised sound engine.
 *
 * Dependency-free ES module. Every sound is built from Web Audio oscillators and one
 * shared noise buffer: no samples, no network. A craft table: paper, brass scissors,
 * a tiny music box.
 *
 * Quick start
 *   import * as snd from './snip-audio.js';
 *   snd.unlockOn(document);                 // silent until the first tap / key
 *   snd.observeVisibility(rootElement);     // mutes + suspends when scrolled away
 *   snd.snip(8);                            // one cut through an eight-layer wedge
 *   snd.lampCatch(0, 5);                    // first of five lamps
 *
 * Every cue takes a trailing options object: { when: seconds from now, gain: linear trim }.
 * Every cue returns its length in seconds (0 when nothing was played), so animation can
 * be timed against it. Cues are silent no-ops before init(), while muted and while hidden.
 *
 * For offline rendering / tests: createEngine({ context: offlineCtx, random: seededFn }).
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dB = (d) => Math.pow(10, d / 20);
const cents = (c) => Math.pow(2, c / 1200);

/** Polyphony cap: voices (one per cue layer / music-box note) sounding at once. */
export const MAX_VOICES = 12;

/** Major pentatonic ladder, semitones above C5. Any subset is consonant (no semitone, no tritone). */
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const C5 = 523.2511;

/** Per-cue output trim in dB, tuned against render-check.mjs (see sound-spec.md). */
const TRIM = {
  snip: 1,
  foldCrease: 5.5,
  unfoldRustle: 4.5,
  offcutFlutter: 1.5,
  tine: -16.8,
  pinTick: -8,
  pinDrop: -8,
  confettiPaper: 5,
  freshSheet: 7.5,
  tap: -12,
  ratchet: -5,
  swish: 0,
};

/** Four scissor gestures. slide in seconds; f0→f1 is the blade-slide band sweep in Hz. */
const SNIP_VARIANTS = [
  { name: 'crisp',  slide: 0.058, f0: 2100, f1: 4300, q: 1.6, env: [[0, 0], [0.25, 0.35], [0.92, 1], [1, 0.25]] },
  { name: 'draw',   slide: 0.084, f0: 1700, f1: 3700, q: 1.4, env: [[0, 0], [0.15, 0.5], [0.55, 0.4], [0.93, 1], [1, 0.25]] },
  { name: 'double', slide: 0.070, f0: 1900, f1: 3950, q: 1.6, env: [[0, 0], [0.3, 0.8], [0.46, 0.15], [0.92, 1], [1, 0.2]] },
  { name: 'short',  slide: 0.050, f0: 2400, f1: 4600, q: 1.8, env: [[0, 0], [0.5, 0.5], [0.95, 1], [1, 0.3]] },
];

/** Optional haptic patterns (ms) for navigator.vibrate; see buzz(). */
export const HAPTICS = {
  snip: [10],
  snipThick: [16],
  tapSecond: [6],
  lampCatch: [8],
  perfectChord: [12, 60, 12, 60, 24],
  pinDrop: [20, 50, 10],
  confetti: [8, 40, 8, 40, 8],
  parChime: [10, 50, 16],
};

/** Names of the cue functions, for tools that enumerate them. */
export const CUE_NAMES = [
  'snip', 'foldCrease', 'unfoldRustle', 'offcutFlutter', 'lampCatch', 'perfectChord',
  'pinTick', 'pinDrop', 'confetti', 'freshSheet', 'tap', 'parChime', 'underParFlourish', 'streakTick',
];

/**
 * A realistic round as data: [{ t, cue, args }]. Used by the soundboard (timers) and by
 * render-check.mjs (scheduled offline) so both exercise the same mix.
 */
export function sessionScript() {
  const s = [];
  const add = (t, cue, ...args) => s.push({ t, cue, args });
  add(0.0, 'freshSheet');
  add(0.6, 'foldCrease', 1);
  add(1.0, 'foldCrease', 2);
  add(1.4, 'foldCrease', 3);
  let t = 2.0;
  for (let i = 0; i < 4; i++) {
    add(t, 'tap', false);
    add(t + 0.26, 'tap', true);
    add(t + 0.42, 'snip', 8);
    if (i !== 1) add(t + 0.62, 'offcutFlutter');
    t += 1.0;
  }
  add(6.1, 'unfoldRustle', 3);
  add(7.45, 'pinTick');
  add(7.58, 'pinTick');
  add(7.71, 'pinTick');
  for (let i = 0; i < 5; i++) add(8.0 + i * 0.24, 'lampCatch', i, 5, i === 4 ? { perfect: true } : {});
  add(12.0, 'parChime');
  add(13.3, 'streakTick', 12);
  return s;
}

/** Ladder index for lamp `index` of `total`: a rising line that always lands on the tonic. */
export function lampDegree(index, total) {
  const n = Math.max(1, total | 0);
  const i = clamp(index | 0, 0, n - 1);
  if (n === 1) return 5;                    // C6
  if (n === 2) return [3, 5][i];            // G5 → C6
  if (n <= 6) return 5 - (n - 1) + i;       // … A5 → C6
  if (n <= 11) return 10 - (n - 1) + i;     // … A6 → C7
  return Math.round((i * 10) / (n - 1));    // more than 11 lamps: spread over the ladder
}

export function createEngine(options = {}) {
  const rand = options.random || Math.random;
  const useLimiter = options.limiter !== false;
  let ctx = options.context || null;
  const offline = !!ctx && typeof ctx.startRendering === 'function';
  const persistKey = offline || options.persist === false ? null : (options.persistKey || 'snip:sound');

  const state = { muted: false, volume: 0.9, inView: true, pageVisible: true, reduced: false, key: 0 };
  let nodes = null;
  let noiseBuf = null;
  let voices = [];
  let lastFire = Object.create(null);
  let lastSnipVariant = -1;
  let duckEnd = -1;
  let suspendTimer = null;
  let resumeAskedAt = -1e9;
  let pageListener = null;
  const listeners = new Set();

  if (persistKey) {
    try {
      const saved = JSON.parse(globalThis.localStorage.getItem(persistKey) || 'null');
      if (saved && typeof saved === 'object') {
        if (typeof saved.muted === 'boolean') state.muted = saved.muted;
        if (typeof saved.volume === 'number') state.volume = clamp(saved.volume, 0, 1);
        if (typeof saved.reduced === 'boolean') state.reduced = saved.reduced;
      }
    } catch (_) { /* storage unavailable: defaults stand */ }
  }
  if (offline) build();

  // ───────────────────────────── plumbing ─────────────────────────────

  function persist() {
    if (!persistKey) return;
    try {
      globalThis.localStorage.setItem(persistKey, JSON.stringify({ muted: state.muted, volume: state.volume, reduced: state.reduced }));
    } catch (_) { /* ignore */ }
  }
  function emit() { listeners.forEach((fn) => { try { fn(getState()); } catch (_) { /* ignore */ } }); }

  function build() {
    const sr = ctx.sampleRate;
    // One shared two-second white-noise buffer feeds every paper, click and pluck layer.
    noiseBuf = ctx.createBuffer(1, Math.floor(sr * 2), sr);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1;

    const gain = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const paper = gain(1), tone = gain(1), ui = gain(1), sum = gain(1);

    // The music box sits on a small wooden soundboard: a broad mid lift.
    const box = ctx.createBiquadFilter();
    box.type = 'peaking'; box.frequency.value = 1500; box.Q.value = 0.8; box.gain.value = 2.5;
    tone.connect(box); box.connect(sum);
    paper.connect(sum); ui.connect(sum);

    // Phone-speaker manners: nothing below ~170 Hz (wasted excursion), gentle roll-off above 9 kHz.
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 170; hp.Q.value = 0.707;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9000; lp.Q.value = 0.5;
    sum.connect(hp); hp.connect(lp);

    const master = gain(offline ? 1 : 0);
    if (useLimiter) {
      // Safety net: transparent below 0.6 (−4.4 dBFS), tanh knee above, never past 0.95.
      const pre = gain(0.5);
      const shaper = ctx.createWaveShaper();
      const N = 2049, curve = new Float32Array(N), K = 0.6, C = 0.95;
      for (let i = 0; i < N; i++) {
        const x = ((i / (N - 1)) * 2 - 1) * 2, a = Math.abs(x);
        const y = a <= K ? a : K + (C - K) * Math.tanh((a - K) / (C - K));
        curve[i] = x < 0 ? -y : y;
      }
      shaper.curve = curve; shaper.oversample = '2x';
      lp.connect(pre); pre.connect(shaper); shaper.connect(master);
    } else {
      lp.connect(master);
    }
    master.connect(ctx.destination);

    let analyser = null;
    if (!offline && ctx.createAnalyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.5;
      master.connect(analyser);
    }
    nodes = { paper, tone, ui, sum, master, analyser };
    applyMaster();
  }

  const audible = () => !state.muted && state.inView && state.pageVisible;
  const clock = () => (globalThis.performance ? globalThis.performance.now() : Date.now());
  function wake() {
    if (!ctx || offline || ctx.state === 'running' || ctx.state === 'closed') return;
    resumeAskedAt = clock();
    ctx.resume().catch(() => {});
  }

  function applyMaster() {
    if (!ctx || !nodes) return;
    if (offline) { nodes.master.gain.value = state.muted ? 0 : state.volume * state.volume; return; }
    const now = ctx.currentTime;
    const target = audible() ? state.volume * state.volume : 0;
    nodes.master.gain.cancelScheduledValues(now);
    nodes.master.gain.setTargetAtTime(target, now, 0.02);
    clearTimeout(suspendTimer);
    if (audible()) {
      wake();
    } else {
      // Let the 20 ms fade finish, then stop the audio thread entirely.
      suspendTimer = setTimeout(() => {
        if (!audible() && ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
      }, 160);
    }
  }

  /**
   * Create the AudioContext. Must be called from inside a user gesture the first time
   * (or use unlockOn). Safe to call repeatedly. Returns true when audio is available.
   */
  function init() {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return false;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch (_) { return false; }
      build();
      if (typeof document !== 'undefined' && !pageListener) {
        state.pageVisible = !document.hidden;
        pageListener = () => { state.pageVisible = !document.hidden; applyMaster(); emit(); };
        document.addEventListener('visibilitychange', pageListener);
        globalThis.addEventListener && globalThis.addEventListener('pagehide', () => { state.pageVisible = false; applyMaster(); });
        globalThis.addEventListener && globalThis.addEventListener('pageshow', pageListener);
      }
      emit();
    }
    applyMaster();
    return true;
  }

  /** Install one-shot gesture listeners that call init(). Returns a function that removes them. */
  function unlockOn(target = globalThis.document) {
    if (!target || !target.addEventListener) return () => {};
    const events = ['pointerdown', 'touchend', 'click', 'keydown'];
    const off = () => events.forEach((e) => target.removeEventListener(e, handler, true));
    // Listeners stay until the context is really running: iOS only honours some gesture types.
    function handler() {
      if (!init()) { off(); return; }
      if (ctx.state === 'running') off();
      else ctx.resume().then(() => { if (ctx && ctx.state === 'running') off(); }).catch(() => {});
    }
    events.forEach((e) => target.addEventListener(e, handler, { capture: true, passive: true }));
    return off;
  }

  function setMuted(m) { state.muted = !!m; persist(); applyMaster(); emit(); }
  function toggleMuted() { setMuted(!state.muted); return state.muted; }
  /** 0…1 slider position; applied with a squared taper so the slider feels even. */
  function setMasterVolume(v) { state.volume = clamp(Number(v) || 0, 0, 1); persist(); applyMaster(); emit(); }
  /** Call with false when the post leaves the viewport; observeVisibility() does this for you. */
  function setVisible(v) { state.inView = !!v; applyMaster(); emit(); }
  /** Reduced-sound mode: fewer, softer, shorter cues (see sound-spec.md). */
  function setReducedSound(r) { state.reduced = !!r; persist(); emit(); }
  /** Transpose the music box by −5…+5 semitones (for example one key per weekday). */
  function setKey(semitones) { state.key = clamp(Math.round(semitones) || 0, -5, 5); }

  /** Watch an element; audio is muted and suspended while less than `threshold` of it is on screen. */
  function observeVisibility(element, { threshold = 0.25 } = {}) {
    if (!element || typeof IntersectionObserver === 'undefined') return () => {};
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      setVisible(e.isIntersecting && e.intersectionRatio >= threshold);
    }, { threshold: [0, threshold, Math.min(1, threshold + 0.01)] });
    io.observe(element);
    return () => io.disconnect();
  }

  function getState() {
    return {
      ready: !!ctx && !!nodes,
      contextState: ctx ? ctx.state : 'none',
      muted: state.muted, volume: state.volume, reduced: state.reduced,
      visible: state.inView && state.pageVisible, key: state.key,
      // voices sounding right now (scheduled-ahead voices and the 30 ms fade of a stolen one are not counted)
      voices: ctx ? voices.filter((v) => v.start <= ctx.currentTime && ctx.currentTime < (v.stolen ? v.end - 0.03 : v.end)).length : 0,
    };
  }
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function getAnalyser() { return nodes ? nodes.analyser : null; }
  function getContext() { return ctx; }
  function dispose() {
    clearTimeout(suspendTimer);
    if (pageListener && typeof document !== 'undefined') document.removeEventListener('visibilitychange', pageListener);
    if (ctx && !offline && ctx.state !== 'closed') ctx.close().catch(() => {});
    ctx = null; nodes = null; voices = [];
  }

  /** Fire a haptic pattern from HAPTICS where the platform has navigator.vibrate. */
  function buzz(name) {
    if (state.muted && options.hapticsFollowMute) return false;
    const p = HAPTICS[name];
    const nav = globalThis.navigator;
    if (!p || !nav || typeof nav.vibrate !== 'function') return false;
    try { return nav.vibrate(p); } catch (_) { return false; }
  }

  // ───────────────────────────── synthesis helpers ─────────────────────────────

  const jit = (x, pct) => x * (1 + (rand() * 2 - 1) * pct);
  const jdb = (range) => dB((rand() * 2 - 1) * range);
  const trim = (name) => dB(TRIM[name] || 0);

  /** Start time for a cue, or −1 when it must not play (muted, hidden, locked, retriggered too fast). */
  function begin(name, o, minGap) {
    if (!ctx || !nodes || state.muted) return -1;
    if (!offline) {
      if (!audible()) return -1;
      if (ctx.state !== 'running') {
        // A context created in this very gesture is still starting: schedule anyway (its clock
        // is frozen, so the cue plays the moment it wakes). Otherwise drop the cue rather than
        // let a backlog burst out later.
        const fresh = clock() - resumeAskedAt < 400;
        if (!fresh) { wake(); return -1; }
      }
    }
    const t = (offline ? 0.01 : ctx.currentTime + 0.012) + Math.max(0, (o && o.when) || 0);
    const last = lastFire[name];
    if (last !== undefined && Math.abs(t - last) < minGap) return -1;
    lastFire[name] = t;
    return t;
  }

  function voice(bus, t, dur, gain = 1) {
    const now = offline ? -1 : ctx.currentTime;
    voices = voices.filter((v) => {
      if (v.end >= now) return true;
      try { v.out.disconnect(); } catch (_) { /* already gone */ }
      return false;
    });
    const live = voices.filter((v) => !v.stolen && v.end > t && v.start <= t);
    if (live.length >= MAX_VOICES) {
      // Steal the oldest overlapping voice with a 6 ms fade: no click, no pile-up.
      const old = live.reduce((a, b) => (a.start <= b.start ? a : b));
      old.out.gain.setTargetAtTime(0, t, 0.006);
      old.end = t + 0.03;
      old.stolen = true;
    }
    const out = ctx.createGain();
    out.gain.value = gain;
    out.connect(nodes[bus]);
    const v = { out, start: t, end: t + dur + 0.03 };
    voices.push(v);
    return v;
  }

  /** Tonal cues push the paper bus down 5 dB so a note is never fighting a rustle. */
  function duckPaper(t, dur, depthDb = -5) {
    const g = nodes.paper.gain;
    const end = Math.max(duckEnd, t + dur);
    g.cancelScheduledValues(t);
    g.setTargetAtTime(dB(depthDb), t, 0.015);
    g.setTargetAtTime(1, end, 0.12);
    duckEnd = end;
  }

  function env(param, t, pts) {
    param.setValueAtTime(pts[0][1], t + pts[0][0]);
    for (let i = 1; i < pts.length; i++) param.linearRampToValueAtTime(pts[i][1], t + pts[i][0]);
  }
  function strike(param, t, peak, attack, tau) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.setTargetAtTime(0, t + attack, tau);
  }

  /** Random amplitude curve: the fibre / crackle texture that makes noise read as paper. */
  function grainCurve(dur, g) {
    const n = Math.max(3, Math.round(dur * g.rate));
    const c = new Float32Array(n);
    const floor = g.floor ?? 0.2;
    for (let i = 0; i < n; i++) {
      if (g.sparse) c[i] = rand() < g.sparse ? 0.5 + 0.5 * rand() : floor * rand();
      else c[i] = floor + (1 - floor) * rand();
    }
    return c;
  }

  /**
   * Filtered noise layer.
   * p: { dur, type, f, f1, Q, gain, env:[[0..1, 0..1]…] | (attack, tau), grain:{rate, floor, sparse} }
   */
  function hiss(v, t, p) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const flt = ctx.createBiquadFilter();
    flt.type = p.type || 'bandpass';
    flt.Q.value = p.Q ?? 1;
    flt.frequency.setValueAtTime(p.f, t);
    if (p.f1) flt.frequency.exponentialRampToValueAtTime(p.f1, t + p.dur);
    const amp = ctx.createGain();
    let stop = t + p.dur + 0.008;
    if (p.env) {
      env(amp.gain, t, p.env.map(([x, y]) => [x * p.dur, y * p.gain]));
      amp.gain.linearRampToValueAtTime(0, t + p.dur + 0.006);
    } else {
      const a = p.attack ?? 0.0008;
      strike(amp.gain, t, p.gain, a, p.tau);
      stop = t + Math.max(p.dur, a + p.tau * 7);
    }
    src.connect(flt); flt.connect(amp);
    let tail = amp;
    if (p.grain) {
      const gr = ctx.createGain();
      gr.gain.setValueCurveAtTime(grainCurve(p.dur, p.grain), t, p.dur);
      amp.connect(gr); tail = gr;
    }
    tail.connect(v.out);
    src.start(t, rand() * 1.9);
    src.stop(stop);
  }

  /** Decaying oscillator partial. p: { f, f1, glideAt, glideTau, gain, attack, tau, type } */
  function ping(v, t, p) {
    const o = ctx.createOscillator();
    o.type = p.type || 'sine';
    o.frequency.setValueAtTime(p.f, t);
    if (p.f1) o.frequency.setTargetAtTime(p.f1, t + (p.glideAt || 0), p.glideTau || p.tau);
    const a = ctx.createGain();
    const attack = p.attack ?? 0.001;
    strike(a.gain, t, p.gain, attack, p.tau);
    o.connect(a); a.connect(v.out);
    o.start(t);
    o.stop(t + attack + p.tau * 7);
  }

  const noteHz = (degree) => C5 * Math.pow(2, (LADDER[clamp(degree, 0, LADDER.length - 1)] + state.key) / 12);

  /**
   * One music-box comb tine, plucked by a cylinder pin.
   * A tine is a clamped–free steel bar: its overtones are not harmonics but sit at
   * 6.27× and 17.55× the fundamental and die within tens of milliseconds — that brief
   * glassy "tink" over a pure, fast-decaying fundamental is the music-box signature.
   * p: { gain, sustain (decay multiplier), bright, droop (cents the pitch sags) }
   */
  function tine(t, f, p = {}) {
    const bright = (p.bright ?? 1) * (state.reduced ? 0.35 : 1);
    const f0 = f * cents((rand() * 2 - 1) * 4);                 // no comb is perfectly tuned
    const tau = clamp(0.17 * Math.sqrt(784 / f0), 0.085, 0.24) * (p.sustain ?? 1);
    const life = 0.002 + tau * 7;
    // Low tines are compensated upward: the ear and a phone speaker both favour the high ones.
    const g = (p.gain ?? 1) * trim('tine') * jdb(0.8) * clamp(Math.pow(784 / f0, f0 < 784 ? 0.8 : 0.25), 0.6, 1.45);
    const v = voice('tone', t, life, g);
    const sag = p.droop ? cents(-p.droop) : 0;
    const part = (ratio, gain, tauK, detCents = 0) => {
      const fp = f0 * ratio * cents(detCents);
      const q = { f: fp, gain, attack: 0.0015, tau: tau * tauK };
      if (sag) { q.f1 = fp * sag; q.glideAt = 0.06; q.glideTau = tau * 0.9; }
      ping(v, t, q);
    };
    part(1, 1, 1);                                              // fundamental
    part(1, 0.28, 0.9, 3 + rand() * 3);                         // twin a few cents sharp → slow shimmer
    // Soundboard harmonics. Tines below G5 get more of them so their pitch survives a phone
    // speaker that barely reproduces the fundamental.
    const low = clamp((784 - f0) / 261, 0, 1);
    part(2, 0.09 + 0.14 * low, 0.45);
    if (low > 0) part(3, 0.05 * low, 0.3);
    if (f0 * 6.267 < 10500) ping(v, t, { f: f0 * 6.267 * jit(1, 0.004), gain: 0.16 * bright, attack: 0.001, tau: 0.03 });
    if (f0 * 17.55 < 9500) ping(v, t, { f: f0 * 17.55, gain: 0.045 * bright, attack: 0.0008, tau: 0.01 });
    // The pin letting go of the tine: 4 ms of band-limited noise.
    hiss(v, t, { dur: 0.02, f: clamp(f0 * 4, 2500, 5200), Q: 1.2, gain: 0.5 * bright, tau: 0.003 });
    return life;
  }

  // ───────────────────────────── cues ─────────────────────────────

  /**
   * Scissors through the wedge: blade slide, then the closing click.
   * @param layers 2–12 sheets under the blades. More layers = lower, crunchier, a touch longer.
   * @param o { when, gain, variant: 0–3 to force a gesture }
   */
  function snip(layers = 2, o = {}) {
    const t = begin('snip', o, 0.035);
    if (t < 0) return 0;
    const k = (clamp(Math.round(layers) || 2, 2, 12) - 2) / 10;   // 0 thin … 1 thick
    const pitch = jit(1, 0.06) * (1 - 0.3 * k);
    const level = trim('snip') * jdb(1.2) * (o.gain ?? 1);

    if (state.reduced) {
      // Reduced sound: the click alone, softer.
      const v = voice('paper', t, 0.08, level * dB(-4));
      closeClick(v, t, pitch, k, 1);
      return 0.08;
    }

    let vr = o.variant;
    if (vr == null || !SNIP_VARIANTS[vr]) {
      do { vr = Math.floor(rand() * SNIP_VARIANTS.length); } while (vr === lastSnipVariant);
    }
    lastSnipVariant = vr;
    const V = SNIP_VARIANTS[vr];
    const slide = jit(V.slide, 0.1) * (1 + 0.55 * k);
    const tc = t + slide;
    const total = slide + 0.09 + 0.06 * k;
    const v = voice('paper', t, total, level);

    // 1 — blade slide: steel on steel, a rising hiss that crescendos into the click.
    hiss(v, t, { dur: slide, f: V.f0 * pitch, f1: V.f1 * pitch, Q: V.q, gain: 0.5, env: V.env });
    // 2 — paper shear: fibres parting under the edge.
    hiss(v, t, {
      dur: slide, f: 1500 * pitch, f1: 2300 * pitch, Q: 0.8, gain: 0.36 + 0.15 * k, env: V.env,
      grain: { rate: 230 - 90 * k, floor: 0.15 },
    });
    // 3 — stack crunch: only audible on thick wedges, coarser grain as layers add up.
    if (k > 0.05) {
      hiss(v, t, {
        dur: slide, f: 1050 * (1 - 0.2 * k), Q: 0.8, gain: 0.5 * k, env: V.env,
        grain: { rate: 150 - 60 * k, floor: 0.08 },
      });
      hiss(v, tc, { dur: 0.05, f: 1150 * (1 - 0.2 * k), Q: 0.7, gain: 0.22 * k, tau: 0.007 + 0.009 * k });
    }
    if (V.name === 'double') {
      // Blade chatter: a faint tick just before the blades meet.
      hiss(v, tc - jit(0.016, 0.15), { dur: 0.01, f: 3600 * pitch, Q: 1.2, gain: 0.3, tau: 0.0015 });
    }
    closeClick(v, tc, pitch, k, 1);
    if (V.name === 'short') {
      // The blades spring back open a hair.
      const tr = tc + jit(0.024, 0.15);
      hiss(v, tr, { dur: 0.01, f: 2900 * pitch, Q: 1.5, gain: 0.16, tau: 0.002 });
      ping(v, tr, { f: 2480 * pitch, gain: 0.035, tau: 0.008 });
    }
    return total;
  }

  /** The blades meeting: transient, a short brass ring, and the pivot knock. */
  function closeClick(v, tc, pitch, k, amt) {
    hiss(v, tc, { dur: 0.02, f: 3300 * pitch, Q: 0.9, gain: 0.3 * amt, attack: 0.0005, tau: 0.003 });
    const ring = [[2480, 0.1, 0.016], [3950, 0.06, 0.010], [5730, 0.025, 0.006]];
    for (const [f, g, tau] of ring) {
      ping(v, tc, { f: f * pitch * jit(1, 0.03), gain: g * amt, attack: 0.0006, tau: tau * (1 + 0.5 * k) });
    }
    // Kept above 380 Hz even for a twelve-layer wedge: anything lower is lost on a phone.
    const fk = 620 * (1 - 0.18 * k) * jit(1, 0.04);
    ping(v, tc, { f: fk, f1: fk * 0.75, glideTau: 0.01, gain: (0.12 + 0.06 * k) * amt, attack: 0.0008, tau: 0.011 * (1 + 0.7 * k) });
  }

  /**
   * A thumbnail run down a fold, then the crease setting.
   * @param step 1 for the first fold, 2 for the second … pitch rises ~7% per step as the wedge stiffens.
   */
  function foldCrease(step = 1, o = {}) {
    const t = begin('foldCrease', o, 0.06);
    if (t < 0) return 0;
    const s = clamp(Math.round(step) || 1, 1, 5) - 1;
    const up = Math.pow(1.07, s) * jit(1, 0.04);
    const dur = 0.2 - 0.012 * s;
    const level = trim('foldCrease') * jdb(1) * (o.gain ?? 1);
    const tk = t + dur * 0.84;
    if (state.reduced) {
      const v = voice('paper', t, 0.08, level * dB(-5));
      hiss(v, t, { dur: 0.025, f: 2000 * up, Q: 2.2, gain: 0.3, tau: 0.004 });
      return 0.08;
    }
    const v = voice('paper', t, dur + 0.1, level);
    hiss(v, t, {
      dur, f: 1350 * up, f1: 2500 * up, Q: 1.1, gain: 0.3,
      env: [[0, 0], [0.3, 1], [0.7, 0.55], [1, 0]], grain: { rate: 180, floor: 0.55 },
    });
    hiss(v, tk, { dur: 0.025, f: 2000 * up, Q: 2.2, gain: 0.3, tau: 0.004 });
    ping(v, tk, { f: 470 * up, f1: 350 * up, glideTau: 0.012, gain: 0.09 + 0.012 * s, tau: 0.016 });
    return dur + 0.1;
  }

  /**
   * The hero moment: the wedge opening fold by fold.
   * @param steps number of folds to open (1–4)
   * @param o { duration: total seconds, default 1.2 }
   */
  function unfoldRustle(steps = 3, o = {}) {
    const t = begin('unfoldRustle', o, 0.2);
    if (t < 0) return 0;
    const n = clamp(Math.round(steps) || 1, 1, 6);
    const total = clamp(o.duration ?? 1.2, 0.3, 1.4);
    const d = total / n;
    const level = trim('unfoldRustle') * (o.gain ?? 1);
    if (state.reduced) {
      // Reduced sound: one soft flap as the sheet lands open.
      const v = voice('paper', t, total + 0.1, level * dB(-5));
      hiss(v, t + total - 0.08, { dur: 0.08, type: 'lowpass', f: 900, Q: 0.6, gain: 0.3, attack: 0.004, tau: 0.014 });
      return total + 0.05;
    }
    const v = voice('paper', t, total + 0.12, level);
    for (let i = 0; i < n; i++) {
      const ts = t + i * d;
      const open = Math.pow(0.86, i) * jit(1, 0.05);          // the sheet grows, the pitch drops
      const r = d * 0.7;
      // The layer lifting and swinging over: a swell with crackle.
      hiss(v, ts, {
        dur: r, f: 2300 * open, f1: 1400 * open, Q: 0.8, gain: 0.34 * jdb(1),
        env: [[0, 0], [0.4, 1], [1, 0]], grain: { rate: 70, floor: 0.2 },
      });
      // Sparse bright ticks: stiff paper flexing.
      hiss(v, ts, {
        dur: r, f: 3800, Q: 0.8, gain: 0.14,
        env: [[0, 0.3], [0.5, 1], [1, 0]], grain: { rate: 110, floor: 0.05, sparse: 0.22 },
      });
      // The layer landing flat.
      hiss(v, ts + d * 0.74, {
        dur: 0.07, type: 'lowpass', f: 950 * Math.pow(0.9, i), Q: 0.6,
        gain: (0.26 + 0.04 * i) * (i === n - 1 ? 1.25 : 1), attack: 0.003, tau: i === n - 1 ? 0.016 : 0.011,
      });
    }
    return total + 0.1;
  }

  /** An offcut spinning down: a handful of barely-there ticks, then it lands. */
  function offcutFlutter(o = {}) {
    if (state.reduced) return 0;
    const t = begin('offcutFlutter', o, 0.08);
    if (t < 0) return 0;
    const n = 3 + Math.floor(rand() * 3);
    const v = voice('paper', t, 0.7, trim('offcutFlutter') * (o.gain ?? 1));
    let at = 0.02;
    for (let j = 0; j < n; j++) {
      hiss(v, t + at, {
        dur: 0.03, f: jit(3000, 0.25) * Math.pow(0.93, j), Q: 1.4,
        gain: 0.3 * Math.pow(0.85, j) * jdb(2), attack: 0.002, tau: 0.004,
      });
      at += 0.05 + rand() * 0.05 + j * 0.012;                 // the spin slows
    }
    at += 0.03;
    hiss(v, t + at, { dur: 0.04, f: 1500, Q: 1, gain: 0.3, attack: 0.002, tau: 0.006 });
    return at + 0.05;
  }

  /**
   * A lamp catching the light: one music-box note.
   * The notes for `total` lamps form a rising pentatonic line that lands on the tonic, so an
   * incomplete flake audibly stops short and a complete one resolves.
   * @param index 0-based order in which this lamp lights
   * @param total lamps in the puzzle
   * @param o { perfect: true on the last lamp of a perfect flake → adds the rolled chord }
   */
  function lampCatch(index = 0, total = 1, o = {}) {
    const t = begin('lampCatch', o, 0.03);
    if (t < 0) return 0;
    const n = Math.max(1, total | 0);
    const i = clamp(index | 0, 0, n - 1);
    const f = noteHz(lampDegree(i, n));
    const rise = n > 1 ? i / (n - 1) : 1;
    const g = (0.88 + 0.12 * rise) * (state.reduced ? dB(-3) : 1) * (o.gain ?? 1);
    const life = tine(t, f, { gain: g });
    duckPaper(t, 0.3);
    if (o.perfect && i === n - 1) return 0.45 + chordAt(t + 0.45, o.gain ?? 1);
    return life;
  }

  /** The perfect-flake chord: C add9, rolled low to high with a slight ritardando. */
  function perfectChord(o = {}) {
    const t = begin('perfectChord', o, 0.3);
    if (t < 0) return 0;
    return chordAt(t, o.gain ?? 1);
  }
  function chordAt(t, gain) {
    if (state.reduced) {
      // Reduced sound: root and fifth together, short.
      tine(t, noteHz(0), { gain: 0.6 * gain, sustain: 1.2 });
      tine(t, noteHz(3), { gain: 0.5 * gain, sustain: 1.2 });
      duckPaper(t, 0.6);
      return 1.2;
    }
    const notes = [[0, 1.0], [3, 0.88], [5, 0.97], [6, 0.62], [7, 0.88], [8, 0.75]];   // C5 G5 C6 D6 E6 G6
    let at = 0, life = 0;
    notes.forEach(([deg, g], j) => {
      life = Math.max(life, at + tine(t + at, noteHz(deg), { gain: g * gain, sustain: 1.9, bright: 0.8 }));
      at += jit(0.058 + j * 0.011, 0.12);
    });
    duckPaper(t, 1.2);
    return life;
  }

  /** A pin holding: one small, sure tick of a steel head on board. */
  function pinTick(o = {}) {
    const t = begin('pinTick', o, 0.03);
    if (t < 0) return 0;
    const v = voice('ui', t, 0.12, trim('pinTick') * jdb(1) * (state.reduced ? dB(-4) : 1) * (o.gain ?? 1));
    const f = jit(1850, 0.04);
    hiss(v, t, { dur: 0.012, f: 2600, Q: 1.5, gain: 0.9, attack: 0.0005, tau: 0.0018 });
    ping(v, t, { f, gain: 0.3, tau: 0.016 });
    ping(v, t, { f: f * 2.71, gain: 0.07, tau: 0.007 });
    ping(v, t, { f: 640, f1: 520, glideTau: 0.01, gain: 0.3, tau: 0.014 });
    return 0.12;
  }

  /** A pin with nothing left to hold: it tips over and bounces on the board. */
  function pinDrop(o = {}) {
    const t = begin('pinDrop', o, 0.08);
    if (t < 0) return 0;
    const v = voice('ui', t, 0.6, trim('pinDrop') * (state.reduced ? dB(-4) : 1) * (o.gain ?? 1));
    const f = jit(2700, 0.04);
    const bounces = state.reduced ? 1 : 5;
    let at = 0, gap = jit(0.135, 0.08);
    for (let j = 0; j < bounces; j++) {
      const a = Math.pow(0.62, j);
      const fj = f * jit(1, 0.012);
      hiss(v, t + at, { dur: 0.012, f: 1700, Q: 1.2, gain: 0.7 * a, attack: 0.0005, tau: 0.002 });
      ping(v, t + at, { f: fj, gain: 0.36 * a, tau: 0.03 * Math.pow(0.85, j) });          // steel rod, first mode
      ping(v, t + at, { f: fj * 2.76, gain: 0.05 * a, tau: 0.008 });                     // second free-bar mode
      ping(v, t + at, { f: 600, f1: 480, glideTau: 0.01, gain: 0.2 * a, tau: 0.012 });   // the board answering
      at += gap; gap *= 0.64;
    }
    return at + 0.1;
  }

  /**
   * The flake fell apart. Funny, not punishing: scraps patter down while the music box
   * runs out of spring — four slowing notes down the scale, the last one sagging flat.
   */
  function confetti(o = {}) {
    const t = begin('confetti', o, 0.3);
    if (t < 0) return 0;
    const gain = o.gain ?? 1;
    if (!state.reduced) {
      const v = voice('paper', t, 1.0, trim('confettiPaper') * gain);
      hiss(v, t, {
        dur: 0.1, f: 1300, f1: 750, Q: 0.8, gain: 0.3,
        env: [[0, 0], [0.15, 1], [1, 0]], grain: { rate: 140, floor: 0.1 },
      });
      const n = 14 + Math.floor(rand() * 5);
      for (let j = 0; j < n; j++) {
        const x = j / n;
        hiss(v, t + 0.04 + 0.82 * Math.pow(x, 1.5) + rand() * 0.02, {
          dur: 0.03, f: 1800 + rand() * 2400, Q: 1.5,
          gain: 0.34 * (1 - 0.55 * x) * jdb(2.5), attack: 0.0015, tau: 0.0035,
        });
      }
    }
    const fall = state.reduced
      ? [[5, 0.0, 0.6, 0.5, 0], [3, 0.16, 0.6, 0.6, 50]]
      : [[7, 0.05, 0.78, 0.45, 0], [6, 0.16, 0.74, 0.45, 0], [5, 0.3, 0.7, 0.5, 0], [4, 0.47, 0.7, 0.55, 0], [3, 0.67, 0.78, 0.62, 70]];
    let life = 0;
    for (const [deg, at, g, sustain, droop] of fall) {
      life = Math.max(life, at + tine(t + at, noteHz(deg), { gain: g * gain, sustain, droop, bright: 0.7 }));
    }
    return life;
  }

  /** A new sheet slid onto the board and patted flat. */
  function freshSheet(o = {}) {
    if (state.reduced) return 0;
    const t = begin('freshSheet', o, 0.15);
    if (t < 0) return 0;
    const v = voice('paper', t, 0.4, trim('freshSheet') * jdb(1) * (o.gain ?? 1));
    const dur = jit(0.25, 0.08);
    hiss(v, t, {
      dur, f: 850, f1: 2400, Q: 0.9, gain: 0.2,
      env: [[0, 0], [0.6, 1], [1, 0]], grain: { rate: 160, floor: 0.6 },
    });
    hiss(v, t + dur - 0.01, { dur: 0.07, type: 'lowpass', f: 800, Q: 0.6, gain: 0.3, attack: 0.003, tau: 0.012 });
    hiss(v, t + dur - 0.01, { dur: 0.012, f: 2400, Q: 1.2, gain: 0.25, tau: 0.002 });
    return dur + 0.09;
  }

  /**
   * A lattice point under the finger. The second tap is a fourth higher (G5 → C6):
   * "sol – do", the cut is armed.
   * @param second true (or 2) for the second point of a snip
   */
  function tap(second = false, o = {}) {
    const t = begin('tap', o, 0.025);
    if (t < 0) return 0;
    const two = second === true || second === 2 || second === 'second';
    const f = noteHz(two ? 5 : 3) * jit(1, 0.004);
    const v = voice('ui', t, 0.12, trim('tap') * jdb(0.8) * (state.reduced ? dB(-3) : 1) * (o.gain ?? 1));
    // A pencil point on paper over board: a short pitched knock, no ring.
    ping(v, t, { f: f * 1.22, f1: f, glideTau: 0.004, gain: 0.6, attack: 0.001, tau: 0.02 });
    ping(v, t, { f: f * 2.0, gain: 0.1, attack: 0.001, tau: 0.008 });
    hiss(v, t, { dur: 0.012, f: 2800, Q: 1.2, gain: 0.5, attack: 0.0005, tau: 0.002 });
    return 0.12;
  }

  /** Par reached: three tines up the triad and a soft fifth on top. */
  function parChime(o = {}) {
    const t = begin('parChime', o, 0.3);
    if (t < 0) return 0;
    const gain = o.gain ?? 1;
    const fig = state.reduced
      ? [[3, 0, 0.6, 0.8], [5, 0.1, 0.7, 0.9]]
      : [[3, 0, 0.78, 0.8], [5, 0.09, 0.88, 0.9], [7, 0.18, 1.0, 1.1], [8, 0.31, 0.54, 1.2]];
    let life = 0;
    for (const [deg, at, g, sustain] of fig) {
      life = Math.max(life, at + tine(t + at + (at ? (rand() - 0.5) * 0.008 : 0), noteHz(deg), { gain: g * gain, sustain }));
    }
    duckPaper(t, 0.6);
    return life;
  }

  /** Under par: a quick accelerating run up the comb, a flick of the wrist, and a bright top dyad. */
  function underParFlourish(o = {}) {
    const t = begin('underParFlourish', o, 0.3);
    if (t < 0) return 0;
    const gain = o.gain ?? 1;
    if (state.reduced) {
      let life = 0;
      [[5, 0, 0.6], [7, 0.09, 0.66], [8, 0.18, 0.7]].forEach(([deg, at, g]) => {
        life = Math.max(life, at + tine(t + at, noteHz(deg), { gain: g * gain, sustain: 0.9 }));
      });
      return life;
    }
    let at = 0, gap = 0.062;
    for (let j = 0; j < 8; j++) {
      tine(t + at, noteHz(j), { gain: (0.54 + 0.055 * j) * gain, sustain: 0.4, bright: 0.8 });
      at += gap; gap = Math.max(0.036, gap * 0.9);
    }
    const sw = voice('paper', t, at + 0.1, trim('swish') * gain);
    hiss(sw, t, { dur: at + 0.04, f: 1800, f1: 4200, Q: 1.3, gain: 0.07, env: [[0, 0], [0.8, 1], [1, 0]], grain: { rate: 120, floor: 0.5 } });
    const top = at + 0.03;
    const life = top + Math.max(
      tine(t + top, noteHz(10), { gain: 0.8 * gain, sustain: 1.5 }),
      tine(t + top + 0.012, noteHz(8), { gain: 0.8 * gain, sustain: 1.3 }),
      tine(t + top + 0.02, noteHz(5), { gain: 0.68 * gain, sustain: 1.2 }),
    );
    duckPaper(t, 0.8);
    return life;
  }

  /**
   * The streak counter advancing: two clicks of the winding key and one small tine.
   * @param count the new streak length; the tine steps through the pentatonic with it
   */
  function streakTick(count = 1, o = {}) {
    if (state.reduced) return 0;
    const t = begin('streakTick', o, 0.15);
    if (t < 0) return 0;
    const gain = o.gain ?? 1;
    const v = voice('ui', t, 0.2, trim('ratchet') * gain);
    [[0, 2200, 1250, 0.8], [0.072, 2600, 1480, 1]].forEach(([at, fn, fp, a]) => {
      hiss(v, t + at, { dur: 0.012, f: fn, Q: 2, gain: 0.8 * a, attack: 0.0005, tau: 0.002 });
      ping(v, t + at, { f: jit(fp, 0.02), gain: 0.28 * a, tau: 0.01 });
    });
    const deg = 3 + (((Math.round(count) || 1) - 1) % 5 + 5) % 5;      // G5 … E6
    return 0.15 + tine(t + 0.15, noteHz(deg), { gain: 0.5 * gain, sustain: 0.55 });
  }

  return {
    init, unlockOn, setMuted, toggleMuted, setMasterVolume, setVisible, observeVisibility,
    setReducedSound, setKey, getState, onChange, getAnalyser, getContext, dispose, buzz,
    snip, foldCrease, unfoldRustle, offcutFlutter, lampCatch, perfectChord, pinTick, pinDrop,
    confetti, freshSheet, tap, parChime, underParFlourish, streakTick,
  };
}

// ───────────────────────────── default engine ─────────────────────────────

const engine = createEngine();

export const {
  init, unlockOn, setMuted, toggleMuted, setMasterVolume, setVisible, observeVisibility,
  setReducedSound, setKey, getState, onChange, getAnalyser, getContext, dispose, buzz,
  snip, foldCrease, unfoldRustle, offcutFlutter, lampCatch, perfectChord, pinTick, pinDrop,
  confetti, freshSheet, tap, parChime, underParFlourish, streakTick,
} = engine;

export default engine;
