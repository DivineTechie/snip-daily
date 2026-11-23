// Frame cost of the unfold in Chrome on the emulator (adb forward tcp:9333 localabstract:chrome_devtools_remote).
//   node tools/android/bench-unfold.mjs "fold=eighth" "fold=eighth&maxDpr=1.5" ...
// For each query string: the device's idle frame interval, the first frame, real rAF intervals
// while the paper moves, script time per frame, and script + raster time (forced by a 1px readback).
const pages = (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((t) => t.type === 'page');
const page = pages.find((t) => /motion-demo/.test(t.url)) || pages[0];   // background tabs get no animation frames: keep one tab open
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const events = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else events.push(d); };
// every call gives up after 40 s, so a dead emulator ends the run instead of hanging it
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.delete(i)) rej(new Error('timeout: ' + method)); }, 40000); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text } : r.result?.result?.value; };
const go = async (url) => { events.length = 0; await send('Page.navigate', { url }); const t0 = Date.now(); while (!events.some((e) => e.method === 'Page.loadEventFired') && Date.now() - t0 < 30000) await sleep(80); await sleep(2500); };
await send('Page.enable'); await send('Runtime.enable');
await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });   // always measure the code on disk
const B = process.env.SNIP_URL || 'http://10.0.2.2:8792/assets/motion/motion-demo.html';
const runs = process.argv.slice(2).length ? process.argv.slice(2) : ['fold=eighth'];
const stat = (f) => { const s = f.slice().sort((a, b) => a - b); const mean = s.reduce((x, y) => x + y, 0) / s.length; return { n: s.length, mean: +mean.toFixed(1), p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1) }; };
for (const qs of runs) {
  await go(`${B}?seq=unfold&${qs}`);
  const r = await ev(`(async () => {
    const { tl } = window.snipDemo, c = document.getElementById('stage'), g = c.getContext('2d');
    const fullPx = c.width; let flightPx = c.width;
    const D = tl.duration, paper = tl.sequence.marks && tl.sequence.marks.unfold ? tl.sequence.marks.unfold.end : Math.min(D, 1.3);
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    // 0. what this device gives an empty page: the floor no drawing code can beat
    const idle = []; { let last = await raf(); for (let i = 0; i < 45; i++) { const n = await raf(); idle.push(n - last); last = n; } }
    // 1. first frame after load: includes any sprite building the page did not do ahead of time
    let t0 = performance.now(); tl.seek(0.05); await raf(); await raf(); const first = performance.now() - t0;
    // 2. real playback (before any readback: repeated getImageData makes Chrome move a canvas to the CPU)
    tl.seek(0); const iv = []; let last = 0, run = true;
    const tick = (now) => { if (last) iv.push({ dt: now - last, t: tl.time }); last = now; flightPx = Math.min(flightPx, c.width); if (run) requestAnimationFrame(tick); };
    requestAnimationFrame(tick); await tl.play(); run = false;
    // 3. script time per frame (no readback): what the main thread spends issuing the drawing
    const js = []; for (let i = 0; i < 24; i++) { const t = 0.06 + (paper - 0.1) * i / 23; t0 = performance.now(); tl.seek(t); js.push(performance.now() - t0); }
    // 4. the same with a 1px readback, which forces the raster to finish
    const sync = []; for (let i = 0; i < 12; i++) { const t = 0.06 + (paper - 0.1) * i / 11; t0 = performance.now(); tl.seek(t); g.getImageData(0, 0, 1, 1); sync.push(performance.now() - t0); }
    const scale = window.snipDemo.motion.motionScale;
    return { scale, canvas: fullPx + '>' + flightPx, duration: +D.toFixed(2), paperEnds: +paper.toFixed(2), first: +first.toFixed(0), idle, js, sync, play: iv.filter((x) => x.t > 0.02 && x.t <= paper).map((x) => x.dt), tail: iv.filter((x) => x.t > paper).map((x) => x.dt) };
  })()`);
  if (r.error) { console.log(qs.padEnd(34), 'ERROR', r.error.slice(0, 200)); continue; }
  const p = stat(r.play), s = stat(r.sync), j = stat(r.js), i = stat(r.idle), tl2 = r.tail.length ? stat(r.tail) : null;
  console.log(qs.padEnd(40), r.canvas.padEnd(7), `scale ${(r.scale ?? 1).toFixed(2)} | idle ${i.mean} | first ${String(r.first).padStart(4)}ms | play mean ${p.mean} (${(1000 / p.mean).toFixed(0)}fps) p95 ${p.p95} max ${p.max} n=${p.n} | js ${j.mean} | js+raster ${s.mean}` + (tl2 ? ` | lamps+pins ${tl2.mean}` : ''));
}
ws.close(); process.exit(0);
