#!/usr/bin/env node
/**
 * SNIP sound — objective render check.
 *
 * Renders every cue of snip-audio.js through an OfflineAudioContext in headless Chrome
 * (the real Web Audio implementation, not a re-implementation) and measures it.
 *
 *   node render-check.mjs                 render + measure, print table, write render-results.{json,md}
 *   node render-check.mjs --serve [port]  serve this folder so soundboard.html can be opened by hand
 *   node render-check.mjs --screenshot out.png [--size 900x1500]   full-page screenshot of the soundboard
 *   node render-check.mjs --live          drive the real-time engine in headless Chrome: unlock, signal
 *                                         on the analyser, mute, scroll-away suspend, polyphony cap
 *
 * Environment: CHROME=/path/to/chrome   TMPDIR=/where/the/throwaway/profile/goes
 * No network access is used: a loopback HTTP server exists only because ES modules cannot be
 * imported from file:// URLs.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.md': 'text/markdown', '.png': 'image/png' };

// ───────────────────────── the page that runs inside Chrome ─────────────────────────
// (No template literals inside, so it can live in one.)
const PAGE = `<!doctype html><meta charset="utf-8"><title>SNIP render check</title>
<pre id="out">running</pre>
<script type="module">
import { createEngine, sessionScript } from './snip-audio.js';

const SR = 48000, SEEDS = 8, N = 2048, HOP = 512;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// name, how to fire it, render window (s), longest acceptable length (s),
// loudness target in dB relative to snip(4) (null = not checked)
const CASES = [
  { name: 'snip(2)',            run: (e) => e.snip(2),            win: 1.0, max: 0.30, target: -0.5 },
  { name: 'snip(4)',            run: (e) => e.snip(4),            win: 1.0, max: 0.32, target: 0, ref: true },
  { name: 'snip(8)',            run: (e) => e.snip(8),            win: 1.0, max: 0.36, target: 0.5 },
  { name: 'snip(12)',           run: (e) => e.snip(12),           win: 1.0, max: 0.40, target: 0.5 },
  { name: 'foldCrease(1)',      run: (e) => e.foldCrease(1),      win: 1.0, max: 0.35, target: -3 },
  { name: 'foldCrease(4)',      run: (e) => e.foldCrease(4),      win: 1.0, max: 0.35, target: -3 },
  { name: 'unfoldRustle(1)',    run: (e) => e.unfoldRustle(1),    win: 2.0, max: 1.45, target: -1.5 },
  { name: 'unfoldRustle(3)',    run: (e) => e.unfoldRustle(3),    win: 2.0, max: 1.45, target: -1.5 },
  { name: 'unfoldRustle(4)',    run: (e) => e.unfoldRustle(4),    win: 2.0, max: 1.45, target: -1.5 },
  { name: 'offcutFlutter()',    run: (e) => e.offcutFlutter(),    win: 1.2, max: 0.70, target: -11 },
  { name: 'lampCatch(0,5)',     run: (e) => e.lampCatch(0, 5),    win: 2.0, max: 1.50, target: 0 },
  { name: 'lampCatch(4,5)',     run: (e) => e.lampCatch(4, 5),    win: 2.0, max: 1.50, target: 1 },
  { name: 'lampCatch(0,6) C5',  run: (e) => e.lampCatch(0, 6),    win: 2.0, max: 1.50, target: 0 },
  { name: 'lampCatch(10,11) C7',run: (e) => e.lampCatch(10, 11),  win: 2.0, max: 1.50, target: 1 },
  { name: 'perfectChord()',     run: (e) => e.perfectChord(),     win: 4.5, max: 3.20, target: 3.5 },
  { name: 'pinTick()',          run: (e) => e.pinTick(),          win: 1.0, max: 0.20, target: -5 },
  { name: 'pinDrop()',          run: (e) => e.pinDrop(),          win: 1.2, max: 0.70, target: -2.5 },
  { name: 'confetti()',         run: (e) => e.confetti(),         win: 2.2, max: 1.50, target: -0.5 },
  { name: 'freshSheet()',       run: (e) => e.freshSheet(),       win: 1.0, max: 0.45, target: -3.5 },
  { name: 'tap(first)',         run: (e) => e.tap(false),         win: 1.0, max: 0.20, target: -6 },
  { name: 'tap(second)',        run: (e) => e.tap(true),          win: 1.0, max: 0.20, target: -5 },
  { name: 'parChime()',         run: (e) => e.parChime(),         win: 2.5, max: 1.50, target: 2 },
  { name: 'underParFlourish()', run: (e) => e.underParFlourish(), win: 2.5, max: 1.50, target: 2.5 },
  { name: 'streakTick(12)',     run: (e) => e.streakTick(12),     win: 1.5, max: 0.90, target: -5 },
  { name: 'reduced: snip(8)',       reduced: true, run: (e) => e.snip(8),          win: 1.0, max: 0.20, target: null },
  { name: 'reduced: lampCatch(4,5)',reduced: true, run: (e) => e.lampCatch(4, 5),  win: 2.0, max: 1.50, target: null },
  { name: 'reduced: perfectChord()',reduced: true, run: (e) => e.perfectChord(),   win: 3.5, max: 2.20, target: null },
  { name: 'reduced: confetti()',    reduced: true, run: (e) => e.confetti(),       win: 2.0, max: 1.20, target: null },
  { name: 'lamps 5 + chord',    seeds: 3, mix: true, run: (e) => { for (let i = 0; i < 5; i++) e.lampCatch(i, 5, { when: i * 0.24, perfect: i === 4 }); }, win: 6.0, max: 4.80, target: null },
  { name: 'full session',       seeds: 3, mix: true, run: (e) => { for (const s of sessionScript()) { const a = s.args.slice(); const last = a[a.length - 1]; if (last && typeof last === 'object') a[a.length - 1] = Object.assign({}, last, { when: s.t }); else { while (a.length < e[s.cue].length) a.push(undefined); a.push({ when: s.t }); } e[s.cue].apply(e, a); } }, win: 16.5, max: 16.0, target: null },
];

async function render(c, seed, limiter) {
  const off = new OfflineAudioContext(1, Math.ceil(SR * c.win), SR);
  const eng = createEngine({ context: off, random: mulberry32(seed), limiter: limiter });
  eng.setMasterVolume(1);
  if (c.reduced) eng.setReducedSound(true);
  c.run(eng);
  const buf = await off.startRendering();
  return buf.getChannelData(0);
}

// in-place radix-2 FFT
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
const HANN = new Float32Array(N); let HANN_E = 0;
for (let i = 0; i < N; i++) { HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); HANN_E += HANN[i] * HANN[i]; }
const AW = new Float32Array(N / 2);
for (let k = 1; k < N / 2; k++) {
  const f = k * SR / N, f2 = f * f;
  const a = (148693636 * f2 * f2) / ((f2 + 424.36) * Math.sqrt((f2 + 11599.29) * (f2 + 544496.41)) * (f2 + 148693636));
  AW[k] = Math.pow(a * 1.2589, 2);
}
// A small phone speaker, roughly: second-order high-pass at 650 Hz.
const PHONE = new Float32Array(N / 2);
for (let k = 1; k < N / 2; k++) { const r4 = Math.pow(k * SR / N / 650, 4); PHONE[k] = r4 / (1 + r4); }
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));

function analyse(x) {
  let peak = 0, first = -1, last = -1;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
    if (a > 0.001) { if (first < 0) first = i; last = i; }
  }
  if (first < 0) return { silent: true, peak: 0 };
  let sq = 0;
  for (let i = first; i <= last; i++) sq += x[i] * x[i];
  const rms = Math.sqrt(sq / (last - first + 1));
  const spec = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N);
  let maxA = 0, maxP = 0, maxPh = 0;
  for (let s = Math.max(0, first - N / 2); s < last; s += HOP) {
    for (let i = 0; i < N; i++) { re[i] = (s + i < x.length ? x[s + i] : 0) * HANN[i]; im[i] = 0; }
    fft(re, im);
    let pa = 0, pp = 0, ph = 0;
    for (let k = 1; k < N / 2; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * 2 / (N * HANN_E);
      spec[k] += p; pp += p; pa += p * AW[k]; ph += p * AW[k] * PHONE[k];
    }
    if (pa > maxA) maxA = pa;
    if (ph > maxPh) maxPh = ph;
    if (pp > maxP) maxP = pp;
  }
  let tot = 0, cen = 0, lo = 0, hi = 0, band = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = k * SR / N, p = spec[k];
    tot += p; cen += f * p;
    if (f < 300) lo += p;
    if (f > 6000) hi += p;
    if (f >= 400 && f <= 8000) band += p;
  }
  return {
    silent: false, peak: peak, dur: (last - first + 1) / SR, onset: first / SR, rms: rms,
    laMax: Math.sqrt(maxA), lMax: Math.sqrt(maxP), phMax: Math.sqrt(maxPh), centroid: cen / tot, lo: lo / tot, hi: hi / tot, band: band / tot,
  };
}

async function main() {
  const rows = [];
  for (const c of CASES) {
    const seeds = c.seeds || SEEDS, runs = [];
    for (let s = 0; s < seeds; s++) runs.push(analyse(await render(c, 1000 + s * 7919, false)));
    const lim = analyse(await render(c, 1000, true));
    const ok = runs.filter((r) => !r.silent);
    const mean = (k) => ok.reduce((a, r) => a + r[k], 0) / Math.max(1, ok.length);
    const max = (k) => ok.reduce((a, r) => Math.max(a, r[k]), 0);
    const meanDb = (k) => ok.reduce((a, r) => a + db(r[k]), 0) / Math.max(1, ok.length);
    rows.push({
      name: c.name, seeds: seeds, silentRuns: runs.length - ok.length, maxAllowed: c.max, target: c.target, ref: !!c.ref, mix: !!c.mix,
      durMean: mean('dur'), durMax: max('dur'),
      peakMaxDb: db(max('peak')), peakMax: max('peak'), rmsDb: meanDb('rms'), laMaxDb: meanDb('laMax'), phoneDb: meanDb('phMax'),
      centroid: mean('centroid'), centroidMax: max('centroid'), lo: mean('lo'), hi: mean('hi'), band: mean('band'),
      limitedPeakDb: lim.silent ? -200 : db(lim.peak),
    });
    document.getElementById('out').textContent = 'rendered ' + rows.length + ' / ' + CASES.length;
  }
  document.getElementById('out').textContent = JSON.stringify(rows);
  document.title = 'done';
  await fetch('/__result', { method: 'POST', body: JSON.stringify({ sampleRate: SR, rows: rows }) });
}
main().catch(async (e) => {
  document.getElementById('out').textContent = 'ERROR ' + (e && e.stack || e);
  await fetch('/__result', { method: 'POST', body: JSON.stringify({ error: String(e && e.stack || e) }) });
});
</script>`;

// ───────────────────────── node side ─────────────────────────

function startServer(onResult, port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'POST' && url.pathname === '/__result') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => { res.writeHead(204).end(); onResult && onResult(JSON.parse(body)); });
        return;
      }
      if (url.pathname === '/__check.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAGE);
        return;
      }
      const rel = decodeURIComponent(url.pathname === '/' ? '/soundboard.html' : url.pathname);
      const file = path.join(HERE, rel);
      if (!file.startsWith(HERE + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function chrome(args) {
  if (!fs.existsSync(CHROME)) throw new Error('Chrome not found at ' + CHROME + ' (set CHROME=/path/to/chrome)');
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snip-render-'));
  const child = spawn(CHROME, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--mute-audio',
    '--user-data-dir=' + profile, ...args,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const cleanup = () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* ignore */ } };
  return { child, cleanup, profile, stderr: () => err };
}

const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—');
const pct = (x) => Math.round(x * 100) + '%';

function judge(rows) {
  const ref = rows.find((r) => r.ref);
  for (const r of rows) {
    const flags = [];
    r.rel = ref ? r.laMaxDb - ref.laMaxDb : NaN;
    if (r.silentRuns === r.seeds) { r.flags = ['SILENT']; r.fail = true; continue; }
    if (r.silentRuns) flags.push('SILENT in ' + r.silentRuns + ' runs');
    if (r.peakMax >= 1.0) flags.push('CLIPS');
    else if (!r.mix && r.peakMax > 0.6) flags.push('hot (limiter engages)');
    if (r.limitedPeakDb > -0.3) flags.push('CLIPS after limiter');
    if (r.laMaxDb < -45) flags.push('INAUDIBLE');
    if (r.durMax > r.maxAllowed) flags.push('LONG');
    if (r.centroid > 6000 || r.hi > 0.35) flags.push('HARSH');
    if (r.centroid < 500 || r.lo > 0.25) flags.push('BOOMY');
    r.phoneLoss = r.phoneDb - r.laMaxDb;
    if (r.phoneLoss < -6) flags.push('THIN on phone');
    if (r.target !== null && Math.abs(r.rel - r.target) > 2.5) flags.push('level off target by ' + f1(r.rel - r.target) + ' dB');
    r.flags = flags;
    r.fail = flags.some((f) => /CLIPS|INAUDIBLE|LONG|HARSH|BOOMY|SILENT|THIN/.test(f));
    r.warn = flags.length > 0 && !r.fail;
  }
  return rows;
}

function table(rows) {
  const head = '| Cue | Length s (max) | Limit s | Peak dBFS | RMS dBFS | Loudness dBA(FS) | vs snip(4) dB (target) | Centroid Hz | <300 Hz | >6 kHz | 0.4–8 kHz | Phone loss dB | Verdict |';
  const sep = '|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const lines = rows.map((r) => [
    '', r.name, r.durMax.toFixed(2), r.maxAllowed.toFixed(2), f1(r.peakMaxDb), f1(r.rmsDb), f1(r.laMaxDb),
    (r.rel >= 0 ? '+' : '') + f1(r.rel) + (r.target === null ? '' : ' (' + (r.target >= 0 ? '+' : '') + r.target + ')'),
    Math.round(r.centroid), pct(r.lo), pct(r.hi), pct(r.band), f1(r.phoneLoss),
    r.flags.length ? r.flags.join('; ') : 'ok', '',
  ].join(' | ').trim());
  return [head, sep, ...lines].join('\n');
}

async function runCheck() {
  let done;
  const result = new Promise((resolve) => { done = resolve; });
  const server = await startServer(done);
  const port = server.address().port;
  const c = chrome(['http://127.0.0.1:' + port + '/__check.html']);
  const timer = setTimeout(() => done({ error: 'timed out after 120 s\n' + c.stderr() }), 120000);
  const data = await result;
  clearTimeout(timer);
  c.child.kill('SIGKILL');
  server.close();
  setTimeout(c.cleanup, 300);
  if (data.error) { console.error('Render failed:\n' + data.error); process.exit(2); }
  const rows = judge(data.rows);
  const md = table(rows);
  console.log('Sample rate ' + data.sampleRate + ' Hz · master volume 1.0 · limiter bypassed for Peak/RMS/Loudness · ' + rows[0].seeds + ' seeded renders per cue\n');
  console.log(md);
  console.log('\nPeak after limiter (seed 0): ' + rows.map((r) => r.name + ' ' + f1(r.limitedPeakDb)).join(' · '));
  fs.writeFileSync(path.join(HERE, 'render-results.json'), JSON.stringify({ generated: new Date().toISOString(), sampleRate: data.sampleRate, rows }, null, 1));
  fs.writeFileSync(path.join(HERE, 'render-results.md'), md + '\n');
  const fails = rows.filter((r) => r.fail), warns = rows.filter((r) => r.warn);
  console.log('\n' + (fails.length ? 'FAIL: ' + fails.map((r) => r.name).join(', ') : 'No failures.') + (warns.length ? '  Warnings: ' + warns.map((r) => r.name).join(', ') : ''));
  setTimeout(() => process.exit(fails.length ? 1 : 0), 400);
}

async function runServe(port) {
  const server = await startServer(null, port);
  console.log('SNIP soundboard: http://127.0.0.1:' + server.address().port + '/soundboard.html   (Ctrl-C to stop)');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Minimal Chrome DevTools Protocol client (Node 22 global WebSocket; no dependencies). */
async function cdp(extraArgs = []) {
  const c = chrome(['--remote-debugging-port=0', ...extraArgs, 'about:blank']);
  const portFile = path.join(c.profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) { c.child.kill('SIGKILL'); throw new Error('Chrome did not open a debugging port\n' + c.stderr()); }
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    page = list.find((t) => t.type === 'page');
    if (!page) await sleep(100);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.reject(new Error(d.error.message)) : w.resolve(d.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
    return r.result.value;
  };
  const close = () => { try { ws.close(); } catch (_) { /* ignore */ } c.child.kill('SIGKILL'); setTimeout(c.cleanup, 300); };
  return { send, evaluate, close };
}

async function runScreenshot(out, size) {
  const [w, h] = size.split('x').map(Number);
  const server = await startServer(null);
  const b = await cdp(['--hide-scrollbars']);
  let ok = false;
  try {
    await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
    await b.send('Page.enable');
    await b.send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/soundboard.html' });
    let state = '';
    for (let i = 0; i < 300 && state !== 'done'; i++) { await sleep(100); state = await b.evaluate('document.documentElement.dataset.thumbs || ""').catch(() => ''); }
    const overflow = await b.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    const m = await b.send('Page.getLayoutMetrics');
    const shot = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: Math.ceil(m.cssContentSize.height), scale: 1 } });
    fs.writeFileSync(path.resolve(out), Buffer.from(shot.data, 'base64'));
    console.log('wrote ' + path.resolve(out) + ' · ' + w + ' px wide · thumbnails ' + (state === 'done' ? 'all rendered' : 'NOT finished') + ' · horizontal overflow ' + overflow + ' px');
    ok = true;
  } finally { b.close(); server.close(); }
  setTimeout(() => process.exit(ok ? 0 : 2), 500);
}

// Runs inside the soundboard page. Uses the page's own engine instance (same module URL).
const LIVE = `(async () => {
  const snd = await import('./snip-audio.js');
  const out = [];
  const add = (name, pass, detail) => out.push({ name, pass: !!pass, detail: String(detail) });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const listen = async (ms) => { const an = snd.getAnalyser(); const b = new Float32Array(an.fftSize); let p = 0; const end = performance.now() + ms; while (performance.now() < end) { an.getFloatTimeDomainData(b); for (let i = 0; i < b.length; i++) { const a = Math.abs(b[i]); if (a > p) p = a; } await wait(8); } return p; };
  const until = async (fn, ms) => { const end = performance.now() + ms; while (performance.now() < end) { if (fn()) return true; await wait(20); } return fn(); };
  const state = () => snd.getState().contextState;

  add('no AudioContext before init', snd.getState().ready === false && snd.getContext() === null, 'ready=' + snd.getState().ready);
  add('cue before init is a silent no-op', snd.snip(8) === 0, 'returned ' + snd.snip(8));
  snd.setMuted(false); snd.setMasterVolume(1);
  snd.init();
  const first = snd.lampCatch(4, 5);
  add('first cue in the unlocking gesture is scheduled', first > 0, 'returned ' + first.toFixed(2) + ' s');
  add('context runs after init', await until(() => state() === 'running', 3000), state());
  await wait(900);
  const d = snd.lampCatch(4, 5); const p1 = await listen(350);
  add('lampCatch reaches the output', d > 0 && p1 > 0.02, 'peak ' + p1.toFixed(3));
  snd.snip(8); const p2 = await listen(300);
  add('snip reaches the output', p2 > 0.02, 'peak ' + p2.toFixed(3));
  await wait(600);
  snd.setMasterVolume(0.5); await wait(150); snd.lampCatch(4, 5); const pv = await listen(350);
  add('master volume scales output (0.5 → ×0.25)', pv > 0.004 && pv < p1 * 0.5, 'peak ' + pv.toFixed(3) + ' vs ' + p1.toFixed(3));
  snd.setMasterVolume(1); await wait(700);

  snd.lampCatch(0, 5); await wait(60); snd.setMuted(true); await wait(140);
  const pm = await listen(200);
  add('mute silences a ringing note within 140 ms', pm < 0.002, 'peak ' + pm.toFixed(4));
  add('cue while muted returns 0', snd.snip(4) === 0, '');
  add('context suspends while muted', await until(() => state() === 'suspended', 1500), state());
  snd.setMuted(false);
  add('context resumes on unmute', await until(() => state() === 'running', 2000), state());
  await wait(150); snd.pinDrop(); const p3 = await listen(300);
  add('sound returns after unmute', p3 > 0.01, 'peak ' + p3.toFixed(3));

  snd.setVisible(false);
  add('cue while scrolled away returns 0', snd.snip(4) === 0, '');
  add('context suspends when scrolled away', await until(() => state() === 'suspended', 1500), state());
  snd.setVisible(true);
  add('context resumes when back in view', await until(() => state() === 'running', 2000), state());

  const board = document.getElementById('board'); const keep = board.style.cssText;
  window.scrollTo(0, 0); await wait(200);
  board.style.cssText = 'margin-top:300vh';
  const gone = await until(() => snd.getState().visible === false, 2000);
  add('IntersectionObserver hook mutes when the post leaves the viewport', gone, 'visible=' + snd.getState().visible);
  board.style.cssText = keep;
  add('…and restores it on return', await until(() => snd.getState().visible === true, 2000), 'visible=' + snd.getState().visible);
  await until(() => state() === 'running', 2000); await wait(100);

  for (let i = 0; i < 40; i++) snd.lampCatch(i % 11, 11, { when: i * 0.031 });
  let voices = 0; const lp = listen(1300);
  for (let q = 0; q < 26; q++) { await wait(50); voices = Math.max(voices, snd.getState().voices); }
  const pp = await lp;
  add('polyphony capped at ' + snd.MAX_VOICES + ' under a 40-note burst', voices <= snd.MAX_VOICES && voices >= 8, 'most voices sounding at once: ' + voices);
  add('burst stays under full scale', pp < 0.96, 'peak ' + pp.toFixed(3));
  await wait(1500);
  snd.setReducedSound(true);
  add('reduced sound drops offcutFlutter, freshSheet, streakTick', snd.offcutFlutter() === 0 && snd.freshSheet() === 0 && snd.streakTick(3) === 0, '');
  add('reduced sound keeps snip and lampCatch', snd.snip(8) > 0 && snd.lampCatch(0, 3) > 0, '');
  snd.setReducedSound(false);
  return out;
})()`;

async function runLive() {
  const server = await startServer(null);
  const b = await cdp(['--autoplay-policy=no-user-gesture-required']);
  let fails = 1;
  try {
    await b.send('Page.enable');
    await b.send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/soundboard.html' });
    for (let i = 0; i < 100; i++) { await sleep(100); if (await b.evaluate('!!window.__snipLoaded').catch(() => false)) break; }
    const rows = await b.evaluate(LIVE);
    const md = ['| Live check (real-time AudioContext, headless Chrome) | Result | Detail |', '|---|---|---|', ...rows.map((r) => '| ' + r.name + ' | ' + (r.pass ? 'pass' : 'FAIL') + ' | ' + r.detail + ' |')].join('\n');
    console.log(md);
    fs.writeFileSync(path.join(HERE, 'live-results.md'), md + '\n');
    fails = rows.filter((r) => !r.pass).length;
    console.log('\n' + (fails ? fails + ' live check(s) FAILED' : 'All live checks passed.'));
  } finally { b.close(); server.close(); }
  setTimeout(() => process.exit(fails ? 1 : 0), 500);
}

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : fallback; };
if (argv.includes('--serve')) runServe(Number(opt('--serve', 0)) || 0);
else if (argv.includes('--screenshot')) runScreenshot(opt('--screenshot'), String(opt('--size', '900x1500')));
else if (argv.includes('--live')) runLive();
else runCheck();
