// After a real playback on the device (which lowers the canvas resolution in flight), is the final frame
// still pixel-identical to the static render, and is a paused frame back at full resolution?
//   node tools/android/check-unfold.mjs [outDir]      (needs: adb forward tcp:9333 localabstract:chrome_devtools_remote)
import { writeFileSync } from 'node:fs';
const out = process.argv[2];
const pages = (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((t) => t.type === 'page');
const page = pages.find((t) => /motion-demo/.test(t.url)) || pages[0];
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const events = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else events.push(d); };
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.delete(i)) rej(new Error('timeout: ' + method)); }, 40000); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? { error: r.result.exceptionDetails.exception?.description } : r.result?.result?.value; };
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
const B = process.env.SNIP_URL || 'http://10.0.2.2:8792/assets/motion/motion-demo.html';
let bad = 0;
for (const fold of ['half', 'quarter', 'eighth', 'sixth', 'twelfth']) {
  events.length = 0; await send('Page.navigate', { url: `${B}?seq=unfold&fold=${fold}&check&checkplay` });
  const t0 = Date.now(); let rep = null;
  while (Date.now() - t0 < 30000) { await sleep(400); rep = await ev(`document.documentElement.dataset.played ? document.getElementById('report').textContent : null`); if (rep) break; }
  if (!rep) { console.log(fold.padEnd(8), 'did not finish'); bad++; continue; }
  const lines = rep.split('\n');
  const play = lines.find((l) => l.startsWith('after real playback')) || '', paused = lines.find((l) => l.startsWith('paused')) || '';
  const ok = /max channel diff 0,/.test(play) && /canvas (\d+)px \(must/.test(paused) && new RegExp('canvas ' + (/canvas (\d+)px,/.exec(play) || [])[1] + 'px').test(paused);
  if (!ok) bad++;
  console.log(fold.padEnd(8), ok ? 'OK  ' : 'FAIL', play.replace('after real playback ', '').slice(0, 140), '|', paused);
}
if (out) {   // one frame caught mid-flight, to look at the softness
  events.length = 0; await send('Page.navigate', { url: `${B}?seq=unfold&fold=eighth&shot=1` }); await sleep(3500);
  await ev(`(async () => { const { tl } = window.snipDemo; tl.seek(0); tl.speed = 0.25; tl.play(); await new Promise((r) => setTimeout(r, 2300)); return document.getElementById('stage').width; })()`);
  const s1 = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${out}/flight.png`, Buffer.from(s1.result.data, 'base64'));
  await ev(`window.snipDemo.tl.pause()`); await sleep(300);
  const s2 = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${out}/paused.png`, Buffer.from(s2.result.data, 'base64'));
  console.log('screenshots: flight.png (in flight), paused.png (same moment, paused)');
}
console.log(bad ? `${bad} failed` : 'all folds identical after playback');
ws.close(); process.exit(bad ? 1 : 0);
