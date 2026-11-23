import { writeFileSync } from 'node:fs';
const out = process.argv[2];
const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const events = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else events.push(d); };
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text } : r.result?.result?.value; };
const go = async (url, settle = 2500) => { events.length = 0; await send('Page.navigate', { url }); const t0 = Date.now(); while (!events.some((e) => e.method === 'Page.loadEventFired') && Date.now() - t0 < 30000) await sleep(80); await sleep(settle); };
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true }); await send('Log.enable');
const B = 'http://10.0.2.2:8792/assets/';
for (const fold of ['eighth', 'twelfth']) {
  await go(`${B}motion/motion-demo.html?seq=unfold&fold=${fold}`);
  const r = await ev(`(async () => { const c = document.getElementById('stage'); const frames = []; let last = performance.now(), run = true; const tick = (t) => { frames.push(t - last); last = t; if (run) requestAnimationFrame(tick); }; requestAnimationFrame(tick); document.getElementById('play').click(); await new Promise((r) => setTimeout(r, 3200)); run = false; const f = frames.slice(2).sort((a, b) => a - b); const mean = f.reduce((s, x) => s + x, 0) / f.length; return { canvas: c.width + 'x' + c.height + ' css ' + Math.round(c.getBoundingClientRect().width), frames: f.length, meanMs: +mean.toFixed(1), p95: +f[Math.floor(f.length * .95)].toFixed(1), maxMs: +f[f.length - 1].toFixed(1), over33: f.filter((x) => x > 33.4).length, time: document.getElementById('time').textContent, log: document.getElementById('log').textContent.slice(0, 120) }; })()`);
  console.log('unfold ' + fold, JSON.stringify(r));
}
await shot('motion-end');
// touch: can a finger make a snip in the materials sheet's interactive panel?
await go(`${B}materials/materials-sheet.html`, 4000);
console.log('materials', JSON.stringify(await ev(`(() => ({ vw: innerWidth, docW: document.documentElement.scrollWidth, hscroll: document.documentElement.scrollWidth > innerWidth + 1, canvases: document.querySelectorAll('canvas').length }))()`)));
console.log('errors', JSON.stringify(events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error')).map((e) => (e.params.entry?.text || e.params.exceptionDetails?.text || '').slice(0, 120)).slice(0, 5)));
ws.close();
