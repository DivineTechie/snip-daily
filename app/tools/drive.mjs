/**
 * Drive the local harness in headless Chrome at phone size, over the DevTools protocol.
 * No dependencies (Node 24 has WebSocket and fetch).
 *
 *   npm run local            # in another terminal
 *   node tools/drive.mjs <scenario> [outDir]
 *
 * Scenarios live at the bottom of this file. Screenshots land in outDir (default /tmp/snip-shots).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://127.0.0.1:5792';
const PORT = 9400 + Math.floor(Math.random() * 300);
const scenario = process.argv[2] || 'monday';
const out = process.argv[3] || '/tmp/snip-shots';
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'snip-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });

let page;
for (let i = 0; i < 60 && !page; i++) {
  await sleep(150);
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ }
}
if (!page) { chrome.kill(); throw new Error('Chrome did not start'); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map(), events = [], logs = [];
/** Set while a scenario is filming: called with every frame Chrome paints. */
let onFrame = null;
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
  if (d.method === 'Page.screencastFrame') { send('Page.screencastFrameAck', { sessionId: d.params.sessionId }); onFrame?.(d.params); return; }
  events.push(d);
  if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  if (d.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text };
  return r.result?.result?.value;
};
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
// a returning player unless the run asks to be new (?coach): the first-visit callout stays out of the way
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (!/[?&]coach/.test(location.search)) localStorage.setItem('snip:coach:new', '1'); } catch {}` });
await send('Network.setCacheDisabled', { cacheDisabled: true });

const size = async (w, h, dpr = 2.625) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
};
// each run plays as its own made-up player, so a day finished in an earlier run does not stand in the way
const RUN = 'r' + Date.now().toString(36);
const go = async (path, settle = 900) => {
  events.length = 0;
  if (!/[?&]as=/.test(path)) path += (path.includes('?') ? '&' : '?') + 'as=' + RUN;
  await send('Page.navigate', { url: BASE + path });
  const t0 = Date.now();
  while (!events.some((e) => e.method === 'Page.loadEventFired') && Date.now() - t0 < 20000) await sleep(60);
  await sleep(settle);
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, name + '.png'), Buffer.from(r.result.data, 'base64'));
  console.log('shot', join(out, name + '.png'));
};
/** A finger tap at CSS pixel (x, y). */
const tap = async (x, y, holdMs = 40) => {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await sleep(holdMs);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(60);
};
/** Centre of the first element matching the selector (optionally containing text). */
const where = (selector, text = '') => ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent !== null && (!${JSON.stringify(text)} || e.textContent.includes(${JSON.stringify(text)}))); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
const tapOn = async (selector, text = '') => {
  // bring it on screen first: a finger cannot tap what is below the fold
  await ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent !== null && (!${JSON.stringify(text)} || e.textContent.includes(${JSON.stringify(text)}))); if (el) { const r = el.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'center' }); } })()`);
  await sleep(80);
  const p = await where(selector, text);
  if (!p) throw new Error(`nothing to tap: ${selector} ${text}`);
  await tap(p.x, p.y);
  return p;
};
/** While How to play is open, the marks that count are its own, not the sheet's underneath. */
const scope = () => ev(`document.querySelector('.howto') ? '.howto ' : ''`);
const tick = async (idv) => where(`${await scope()}.tick[data-id="${idv}"]`);
const snip = async (a, b) => {
  const pa = await tick(a), pb = await tick(b);
  if (!pa || !pb) throw new Error(`no tick ${a} / ${b}`);
  await tap(pa.x, pa.y); await sleep(120); await tap(pb.x, pb.y);
};
/** The ids of the marks that are pulsing right now (the hinted snip). */
const pulsing = async () => ev(`[...document.querySelectorAll('${await scope()}.tick--pulse')].map((t) => t.dataset.id)`);
const state = () => ev(`(() => { const m = document.querySelector('main, .post'); return { phase: m?.dataset.phase ?? m?.className, posed: m?.classList.contains('post--posed') ?? false, title: document.querySelector('.t-title, .t-display, .ctl-title')?.textContent ?? '', buttons: [...document.querySelectorAll('button.btn, button.card')].filter((b) => b.offsetParent).map((b) => b.textContent.trim().replace(/\\s+/g, ' ') + (b.disabled ? ' (off)' : '')), note: document.querySelector('.hintline, .post__hint')?.textContent ?? '', saved: Object.keys(localStorage).filter((k) => k.startsWith('snip:game')).map((k) => JSON.parse(localStorage[k]).game.sheets.map((s) => s.snips.length + (s.lockedAt !== null ? 'L' + s.lockedAt : '') + (s.apart ? 'A' : '')).join('|')) }; })()`);
/** Wait until the page's state satisfies `test` (so the script follows the game, not a stopwatch). */
const until = async (test, ms = 15000) => {
  const t0 = Date.now();
  for (;;) {
    const s = await state();
    if (s && !s.error && test(s)) return s;
    if (Date.now() - t0 > ms) throw new Error('timed out waiting; last state ' + JSON.stringify(s));
    await sleep(120);
  }
};
// a button greyed on purpose (spent sheets, used flourishes) is not the page being busy
const ready = (s) => s.buttons.length > 0 && s.buttons.every((b) => !b.endsWith('(off)') || /^(Flourish|Fresh|Restart|Start over|No sheets left|None left)/.test(b));
const say = async (label) => console.log(label.padEnd(26), JSON.stringify(await state()));

const scenarios = {
  /** Monday from the feed: the snip made in the post carries into the game, the second snip solves it. */
  async monday() {
    await size(390, 512);
    await go('/splash.html?date=2026-11-16&fresh');
    await say('feed, fresh'); await shot('01-feed-monday');
    await snip('g2_0', 'g3_1'); await sleep(450); await shot('02a-feed-cutting');
    await until((s) => s.saved.includes('1') && !s.posed && ready(s));
    await say('feed, after snip'); await shot('02-feed-monday-snipped');
    await size(390, 760);
    await go('/game.html?date=2026-11-16', 1200);
    await until((s) => s.phase === 'cut' && ready(s));
    await say('game, opened'); await shot('03-game-carried');
    await snip('g3_1', 'g4_0'); await sleep(1900); await shot('04-game-unfolding');
    await until((s) => s.phase === 'locked' && ready(s));
    await say('game, locked'); await shot('05-game-locked');
    await tapOn('button.btn', 'Flourish');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('game, flourish'); await shot('06-game-flourish');
    await snip('g5_5', 'g6_4');
    await until((s) => s.saved[0] === '3L2' && ready(s)); await sleep(1300);
    await say('flourish snip');
    await snip('g5_0', 'g6_1'); await sleep(400);
    await say('refused snip'); await shot('07-game-refused');
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result');
    await sleep(500);
    await say('result'); await shot('08-result');
    await tapOn('button.replay'); await sleep(2400); await shot('09-result-replay');
    await sleep(5000); await shot('09b-result-after-replay');
  },
  /** Monday played badly: nothing from the feed, wrong cuts, unfold to check, fresh sheet, confetti. */
  async stumble() {
    // 30 November: a Monday on the eighth fold that is hinted but not walked through, so any mark can be cut
    await size(390, 760);
    await go('/game.html?date=2026-11-30&fresh', 400);
    await shot('10a-sheet-arriving');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('game, fresh'); await shot('10-game-fresh');
    const [h0, h1] = await pulsing();
    const a = await tick(h0); await tap(a.x, a.y); await sleep(250);
    await say('one mark'); await shot('11-one-mark');
    const b = await tick(h1); await tap(b.x, b.y);
    await until((s) => s.saved[0] === '1' && ready(s));
    await say('first snip');
    await snip('g5_0', 'g6_1');
    await until((s) => s.saved[0] === '2' && ready(s)); await sleep(1400);
    await say('corner cut'); await shot('12-two-snips');
    await tapOn('button.btn', 'Unfold'); await sleep(700); await shot('13a-unfolding');
    await until((s) => s.phase === 'check' && ready(s));
    await sleep(400);
    await say('check'); await shot('13-check');
    await tapOn('button.btn', 'Start over');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('fresh sheet'); await shot('14-fresh-sheet');
    await snip('g1_0', 'g6_5'); await sleep(2600); await shot('15a-confetti');
    await until((s) => s.phase === 'check' && ready(s));
    await say('fell apart'); await shot('15-apart');
  },
  /** The starter sheet only takes the pulsing marks; a tap elsewhere gets a nudge and cuts nothing. */
  async guided() {
    await size(390, 760);
    await go('/game.html?date=2026-11-16&fresh', 400);
    await until((s) => s.phase === 'cut' && ready(s));
    const stray = await tick('g5_3'); await tap(stray.x, stray.y); await sleep(300);
    await say('tap on a stray mark'); await shot('70-guided-stray');
    const [h0, h1] = await pulsing();
    await snip(h0, h1);
    await until((s) => s.saved[0] === '1' && ready(s)); await sleep(1500);
    const stray2 = await tick('g5_5'); await tap(stray2.x, stray2.y); await sleep(300);
    await say('stray again, second step');
    const [k0, k1] = await pulsing();
    await snip(k0, k1);
    await until((s) => s.phase === 'locked' && ready(s));
    await say('solved by following the marks');
    await size(390, 512);
    await go('/splash.html?date=2026-11-16&fresh&as=g' + Date.now().toString(36));
    const box = await where('.stage__host');
    await tap(box.x + 40, box.y + 70); await sleep(300);
    await say('feed, stray tap'); await shot('71-feed-stray');
  },
  /** A choose-a-fold day: tile in the feed, picker in the game. */
  async choose() {
    await size(390, 512);
    await go('/splash.html?date=2026-11-21&fresh');
    await say('feed, choose'); await shot('20-feed-choose');
    await size(390, 760);
    await go('/game.html?date=2026-11-21&fresh', 1400);
    await until((s) => s.phase === 'pick' && ready(s));
    await say('picker'); await shot('21-picker');
    await tapOn('button.fold', 'Eighth'); await sleep(800); await shot('22-folding');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('cut'); await shot('23-cut');
    await tapOn('button.btn', 'Change the fold');
    await until((s) => s.phase === 'pick' && ready(s));
    await say('back to picker');
    await tapOn('button.fold', 'Half');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('half'); await shot('24-half');
  },
  /** Monday's guidance after the first snip: the next pair pulses and one line says why. */
  async guide() {
    await size(390, 760);
    await go('/game.html?date=2026-11-16&fresh', 400);
    await until((s) => s.phase === 'cut' && ready(s));
    await snip('g2_0', 'g3_1');
    await until((s) => s.saved[0] === '1' && ready(s)); await sleep(1600);
    await say('after first snip'); await shot('60-guide-second');
    console.log('pulsing:', await ev(`[...document.querySelectorAll('.tick--pulse')].map((t) => t.dataset.id).join(' ')`));
    await go('/game.html?date=2026-11-23&fresh', 400);
    await until((s) => s.phase === 'cut' && ready(s));
    await say('second Monday'); await shot('61-guide-week2');
    console.log('pulsing:', await ev(`[...document.querySelectorAll('.tick--pulse')].map((t) => t.dataset.id).join(' ')`));
  },
  /** One more: after the day's sheet, the next extra house sheet opens and plays. */
  async more() {
    await size(390, 760);
    await go('/game.html?date=2026-11-16&fresh', 400);
    await until((s) => s.phase === 'cut' && ready(s));
    await snip('g2_0', 'g3_1');
    await until((s) => s.saved.includes('1') && ready(s));
    await snip('g3_1', 'g4_0');
    await until((s) => s.phase === 'locked' && ready(s));
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && s.title.length > 0);
    await sleep(400); await shot('80-result-one-more');
    await say('result with One more');
    console.log('one more row:', await ev(`[...document.querySelectorAll('.more button')].map((b) => b.innerText.replace(/\\s+/g, ' ')).join(' | ')`));
    await tapOn('.more button.btn', 'Easy');
    await until((s) => (s.phase === 'cut' || s.phase === 'pick') && ready(s));
    await sleep(600);
    await say('extra sheet, easy'); await shot('81-extra-1');
    console.log('bar tag:', await ev(`document.querySelector('.bar .tag')?.textContent`));
    await snip('p1_0', 'p2_0').catch(() => {});
    await sleep(600);
    await tapOn('button.btn', 'Unfold');
    await until((s) => s.phase === 'check' && ready(s));
    await say('extra, unfolded');
  },
  /** The whole day in the feed post: first move, play, unfold, lock, result, without opening full size. */
  async inline() {
    await size(390, 512);
    await go('/splash.html?date=2026-11-16&fresh');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('feed, posed'); await shot('100-inline-posed');
    let [a, b] = await pulsing();
    await snip(a, b);
    await until((s) => s.saved.includes('1') && !s.posed && ready(s)); await sleep(500);
    await say('feed, playing'); await shot('101-inline-playing');
    const fit = await ev(`(() => { const post = document.querySelector('.post').getBoundingClientRect(); const low = Math.max(...[...document.querySelectorAll('.post *')].filter((e) => e.getBoundingClientRect().height > 0 && !e.closest('.stage__host')).map((e) => e.getBoundingClientRect().bottom)); return { post: Math.round(post.height), lowest: Math.round(low), scrolls: document.documentElement.scrollHeight > innerHeight + 1 }; })()`);
    console.log('fit:', JSON.stringify(fit));
    [a, b] = await pulsing();
    await snip(a, b); await sleep(1500); await shot('102-inline-unfolding');
    await until((s) => s.phase === 'locked' && ready(s));
    await say('feed, locked'); await shot('103-inline-locked');
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && /par|flake/.test(s.title));
    await sleep(300);
    await say('feed, result'); await shot('104-inline-result');
    // an unguided Monday: wrong cut, unfold, check, fresh sheet, all in the feed
    await go('/splash.html?date=2026-11-30&fresh');
    await until((s) => s.phase === 'cut' && ready(s));
    [a, b] = await pulsing();
    await snip(a, b);
    await until((s) => !s.posed && ready(s)); await sleep(400);
    await snip('g5_0', 'g6_1');
    await until((s) => s.saved.includes('2') && ready(s)); await sleep(1300);
    await tapOn('button.btn', 'Unfold');
    await until((s) => s.phase === 'check' && ready(s)); await sleep(300);
    await say('feed, check'); await shot('105-inline-check');
    await tapOn('button.btn', 'Restart');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('feed, fresh sheet'); await shot('106-inline-fresh');
    // a choose-a-fold day: a tile folds the sheet right here
    await go('/splash.html?date=2026-11-17&fresh');
    await until((s) => s.phase === 'pick' && ready(s));
    await shot('107-inline-pick');
    await tapOn('button.fold-tile', '×4');
    await until((s) => s.phase === 'cut' && ready(s)); await sleep(300);
    await say('feed, quarter folded'); await shot('108-inline-quarter');
    await tapOn('[data-help]'); await sleep(300); await tapOn('.hintcard button.btn', 'A hint for this sheet'); await sleep(200); await shot('109-inline-hint');
    // a round day: the twelfth's marks are too close for the feed, so its tile opens full size
    await go('/splash.html?date=2026-11-20&fresh');
    await until((s) => s.phase === 'pick' && ready(s));
    await tapOn('button.fold-tile', '×12'); await sleep(1500);
    console.log('after ×12 tile, page is:', await ev('location.pathname'));
  },
  async debug() {
    await size(390, 512);
    await go('/splash.html?date=2026-11-16&fresh');
    await until((s) => s.phase === 'cut' && ready(s));
    await ev(`(() => { window.__log = []; for (const t of ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend']) document.addEventListener(t, (e) => window.__log.push([t, e.target.className || e.target.tagName, e.pointerType, e.detail, Math.round(e.clientX || 0), Math.round(e.clientY || 0)]), true); })()`);
    const [a, b] = await pulsing();
    const pa = await tick(a);
    await tap(pa.x, pa.y); await sleep(300);
    console.log(JSON.stringify(await ev('window.__log')));
    console.log(JSON.stringify(await state()));
  },
  /** The feed post at every width Reddit can give it, posed and in play. */
  async inlinewidths() {
    for (const [w, h] of [[288, 512], [320, 512], [360, 512], [412, 512], [600, 512], [720, 512], [880, 512], [390, 320]]) {
      await size(w, h, 2);
      await go('/splash.html?date=2026-11-30&fresh');
      await until((s) => s.phase === 'cut' && ready(s));
      await shot(`iw-${w}x${h}-posed`);
      const [a, b] = await pulsing();
      await snip(a, b);
      await until((s) => s.saved.includes('1') && ready(s)); await sleep(1600);
      const st = await state();
      const out = await ev(`(() => { const post = document.querySelector('.post').getBoundingClientRect(); const bad = [...document.querySelectorAll('.post__ctl *, .post__tools *, .post__tag')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > post.right + 0.5 || r.bottom > post.bottom + 0.5 || r.left < post.left - 0.5); }).map((e) => (e.className && e.className.baseVal === undefined ? e.className : e.tagName)).slice(0, 4); const host = document.querySelector('.stage__host').getBoundingClientRect(); return { stage: Math.round(host.width) + 'x' + Math.round(host.height), outside: bad, scrolls: document.documentElement.scrollHeight > innerHeight + 1 }; })()`);
      console.log(`${w}x${h}`, 'posed:', st.posed, 'buttons:', JSON.stringify(st.buttons), JSON.stringify(out));
      await shot(`iw-${w}x${h}-play`);
    }
  },
  /** The starter post: its own name, guided, and a way on to today's sheet. */
  async starter() {
    await size(390, 512);
    await go('/splash.html?starter&fresh');
    await say('starter in the feed'); await shot('90-starter-feed');
    await size(390, 760);
    await go('/game.html?starter&fresh', 400);
    await until((s) => s.phase === 'cut' && ready(s));
    console.log('bar tag:', await ev(`document.querySelector('.bar .tag')?.textContent`));
    for (let i = 0; i < 2; i++) {
      const [a, b] = await pulsing();
      await snip(a, b);
      if (i === 0) { await until((s) => s.saved.includes('1') && ready(s)); await sleep(1500); }
    }
    await until((s) => s.phase === 'locked' && ready(s));
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && s.title.length > 0);
    await sleep(400);
    await say('starter result'); await shot('91-starter-result');
    console.log('crowd line:', await ev(`document.querySelector('.crowd')?.textContent`));
  },
  /** Hint, then one shown cut, on a choose-a-fold day. */
  async hint() {
    await size(390, 760);
    await go('/game.html?date=2026-11-17&fresh', 600);
    await until((s) => s.phase === 'pick' && ready(s));
    await tapOn('[data-help]'); await sleep(300); await tapOn('.hintcard button.btn', 'A hint for this sheet'); await sleep(200);
    await shot('95-hint-ask');
    await tapOn('.hintcard button.btn', 'Show the hint');
    await until(async () => (await ev(`!!document.querySelector('.hintcard__lines')`)) === true);
    console.log('hint:', await ev(`document.querySelector('.hintcard').innerText.replace(/\\n+/g, ' | ')`));
    await shot('96-hint-shown');
    await tapOn('.hintcard button.btn', 'Show me one cut'); await sleep(900);
    console.log('after reveal:', await ev(`(document.querySelector('.hintcard')?.innerText ?? '(card closed)').replace(/\\n+/g, ' | ')`));
    await shot('97-reveal');
    const closeBtn = await where('.hintcard__close');
    if (closeBtn) await tap(closeBtn.x, closeBtn.y);
    await sleep(200);
    const fold = await ev(`(async () => (await (await fetch('/api/hint' + location.search, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ puzzleId: 'd-2026-11-17', want: 2 }) })).json()).reveal.fold)()`);
    // the sheet was uncut, so it has gone to the shown cut's fold by itself
    await until((s) => s.phase === 'cut' && ready(s));
    await sleep(300);
    console.log('fold', fold, 'pulsing:', (await pulsing()).join(' '));
    await shot('98-reveal-on-sheet');
  },
  /** Records: solve as one player, see the stored result in the feed, then a second player sees the day's stat. */
  async records() {
    const who = 'p' + Date.now().toString(36);
    const q = (extra = '') => `?date=2026-11-16&as=${who}${extra}`;
    await size(390, 760);
    await go('/game.html' + q('&fresh'), 400);
    await until((s) => s.phase === 'cut' && ready(s));
    await snip('g2_0', 'g3_1');
    await until((s) => s.saved[0] === '1' && ready(s));
    await snip('g3_1', 'g4_0');
    await until((s) => s.phase === 'locked' && ready(s));
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && s.title.length > 0);
    await sleep(500);
    await say('result, first player'); await shot('50-result-first');
    for (const w of [320, 360, 375, 430]) {
      await size(w, 760); await sleep(250);
      const over = await ev(`(() => { const card = document.querySelector('.result').getBoundingClientRect(); return [...document.querySelectorAll('.result *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > card.right + 0.5 || r.left < card.left - 0.5); }).map((e) => e.className || e.tagName).slice(0, 5); })()`);
      console.log(`result card at ${w}px: ${over.length ? 'OVERFLOW ' + JSON.stringify(over) : 'nothing outside the card'}`);
      if (over.length) throw new Error(`result card overflows at ${w}px: ${JSON.stringify(over)}`);
      if (w === 375) await shot('50b-result-375');
    }
    await size(390, 760);
    console.log('crowd line:', await ev(`document.querySelector('.crowd')?.textContent`), '| facts:', await ev(`document.querySelector('.facts')?.textContent`));
    // the result card's actions: comment (once), board, share
    await shot('53-result-actions');
    await tapOn('button.btn', 'Comment my score');
    await until((s) => s.buttons.some((b) => b.startsWith('Score posted')));
    await say('comment posted');
    await tapOn('button.btn', 'Board, flakes');
    await sleep(700);
    console.log('board rows:', await ev(`[...document.querySelectorAll('.board__row')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 4).join(' | ')`));
    await shot('54-board');
    await tapOn('button.btn', 'Back to your result'); await sleep(300);
    await size(390, 512);
    await go('/splash.html' + q());
    await say('feed after finishing'); await shot('51-feed-finished');
    // the same player on a clean device: the server's copy decides
    await go('/game.html' + q('&fresh'), 900);
    await until((s) => s.phase === 'result' && s.title.length > 0);
    await say('same player, clean device');
    // a second player
    await size(390, 512);
    await go(`/splash.html?date=2026-11-16&as=${who}b&fresh`);
    await say('feed, second player'); await shot('52-feed-second-player');
    console.log('feed stat:', await ev(`document.querySelector('.post__stat')?.textContent`));
  },
  /** Two players: one leaves a finished flake as a puzzle, the other is handed it, plays it and can report it. */
  async flakes() {
    const t = Date.now().toString(36);
    const ada = ('adapapercut_' + t).slice(0, 20), ben = 'ben' + t;      // a name as long as Reddit allows
    const offEdge = async (label) => {
      await size(320, 700); await sleep(300);
      const over = await ev(`(() => { const w = innerWidth; return [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && e.offsetParent && (r.right > w + 0.5 || r.left < -0.5); }).map((e) => (e.className && e.className.baseVal === undefined ? e.className : e.tagName) + ':' + e.textContent.trim().slice(0, 24)).slice(0, 5); })()`);
      await shot('6x-320-' + label);
      await size(390, 760); await sleep(200);
      if (over.length) throw new Error(`${label} runs off a 320px screen: ${JSON.stringify(over)}`);
      console.log(`${label} at 320px: nothing off the edge`);
    };
    const q = (who, extra = '') => `?date=2026-11-16&as=${who}${extra}`;
    const solveMonday = async (who) => {
      await go('/game.html' + q(who, '&fresh'), 400);
      await until((s) => s.phase === 'cut' && ready(s));
      await snip('g2_0', 'g3_1');
      await until((s) => s.saved[0] === '1' && ready(s));
      await snip('g3_1', 'g4_0');
      await until((s) => s.phase === 'locked' && ready(s));
      await tapOn('button.btn', 'Done');
      await until((s) => s.phase === 'result' && s.title.length > 0);
      await sleep(500);
    };
    await size(390, 760);
    await solveMonday(ada);
    await say('maker, result'); await shot('60-maker-result');
    await tapOn('button.btn', 'Leave it as a puzzle');
    await until((s) => s.phase === 'trap' && s.buttons.some((b) => b.includes('Par')), 20000);
    await sleep(400);
    await say('leave your trap'); await shot('61-leave-your-trap');
    await offEdge('trap');
    const over = await ev(`(() => { const w = innerWidth; return [...document.querySelectorAll('.trap *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w; }).map((e) => e.className || e.tagName).slice(0, 5); })()`);
    if (over.length) throw new Error('trap card runs off the screen: ' + JSON.stringify(over));
    await tapOn('button.card.trap');
    await until((s) => s.phase === 'result' && s.buttons.some((b) => b.startsWith('Take my flake back')));
    console.log('maker told:', await ev(`[...document.querySelectorAll('.result__trap')].map((e) => e.textContent).join(' | ')`));
    await shot('62-maker-left');

    await solveMonday(ben);
    await until((s) => s.buttons.some((b) => b.startsWith('One more')));
    await say('second player, result'); await shot('63-one-more-offered');
    await offEdge('one-more');
    await tapOn('button.btn', 'One more');
    await until((s) => s.phase === 'cut' && ready(s));
    console.log('bar says:', await ev(`document.querySelector('.bar .tag')?.textContent`));
    await shot('64-playing-a-flake');
    await offEdge('playing');
    await snip('g2_0', 'g3_1'); await sleep(900);
    await snip('g3_1', 'g4_0');
    await until((s) => s.phase === 'locked' && ready(s));
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && s.title.length > 0);
    await sleep(500);
    await say('flake result'); await shot('65-flake-result');
    await offEdge('flake-result');
    console.log('flake line:', await ev(`document.querySelector('.result .t-body')?.textContent`));

    // the maker comes back: the numbers are real
    await go('/game.html' + q(ada), 900);
    await until((s) => s.phase === 'result' && s.title.length > 0);
    console.log('maker now told:', await ev(`[...document.querySelectorAll('.result__trap')].map((e) => e.textContent).join(' | ')`));
    await shot('66-maker-stats');

    // the second player reports it: hidden at once, and the maker's next visitor is not handed it
    await go('/game.html' + q(ben), 900);
    await until((s) => s.phase === 'result' && s.title.length > 0);
    await say('second player, back');
  },
  /** A practice post in the feed: the card says what it is, at each level and at the narrowest width. */
  async practice() {
    for (const [n, w] of [[1, 390], [5, 390], [9, 390], [1, 288], [9, 720]]) {
      await size(w, 512, 2);
      await go(`/splash.html?practice=${n}&fresh`, 900);
      await until((s) => s.buttons.length > 0);
      await say(`practice ${n} at ${w}px`);
      console.log('card:', await ev(`[document.querySelector('.post__title')?.textContent, document.querySelector('.post__credit')?.textContent].join(' | ')`));
      const over = await ev(`(() => { const w = innerWidth; return [...document.querySelectorAll('.post *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && e.offsetParent && (r.right > w + 0.5 || r.left < -0.5); }).map((e) => (typeof e.className === 'string' ? e.className : e.tagName) + ':' + e.textContent.trim().slice(0, 20)).slice(0, 4); })()`);
      if (over.length) throw new Error(`practice ${n} runs off a ${w}px post: ${JSON.stringify(over)}`);
      await shot(`70-practice-${n}-${w}`);
    }
  },
  /**
   * Films the starter sheet being solved, at 1080x1920, between two title cards made from the
   * game's own type and wordmark. Writes numbered JPEG frames and a list ffmpeg can join:
   *   node tools/drive.mjs reel /tmp/reel
   *   ffmpeg -f concat -safe 0 -i /tmp/reel/frames.txt -f s16le -ar 48000 -ac 1 -i /tmp/reel/sound.s16le -t <length> \
   *     -vf "fps=30,scale=1080:1920,format=yuv420p" -c:v libx264 -crf 17 -c:a aac -b:a 192k -ac 2 -movflags +faststart reel.mp4
   * (<length> is the number of seconds the run prints; leave the second input out for a silent film.)
   * The starter is the sheet filmed because its answer is already shown to everyone who opens it.
   */
  async reel() {
    // Chrome films in CSS pixels, so the window is 1080x1920 at 1:1 and the page is told to lay
    // itself out 405 wide: the browser scales it up, and canvases are told the true pixel ratio.
    const W = 405, K = 1080 / W;
    await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      Object.defineProperty(window, 'devicePixelRatio', { get: () => ${K} });
      const fix = () => { const m = document.querySelector('meta[name=viewport]'); if (m && !m.dataset.reel) { m.dataset.reel = '1'; m.content = 'width=${W}'; } };
      new MutationObserver(fix).observe(document, { childList: true, subtree: true }); document.addEventListener('DOMContentLoaded', fix);` });
    const card = (id, big, small, extra = '') => `(() => {
      const mark = document.querySelector('.bar__mark')?.src ?? '';
      const el = document.createElement('div');
      el.id = ${JSON.stringify(id)};
      el.className = 'screen';
      const ground = [document.body, document.documentElement].map((n) => getComputedStyle(n)).find((c) => c.backgroundColor !== 'rgba(0, 0, 0, 0)' || c.backgroundImage !== 'none');
      el.style.background = ground ? ground.background : '#1B2233';
      el.style.cssText += ';position:fixed;inset:0;z-index:999;display:flex;flex-direction:column;justify-content:center;gap:18px;padding:36px;opacity:1;transition:opacity .45s ease;height:100%;';
      el.innerHTML = '<img src="' + mark + '" alt="" style="width:132px;display:block">'
        + '<h1 class="t-display" style="margin:0;font-size:52px;line-height:1.02">' + ${JSON.stringify(big)} + '</h1>'
        + '<p class="t-body soft" style="margin:0;font-size:19px;line-height:1.35">' + ${JSON.stringify(small)} + '</p>' + ${JSON.stringify(extra)};
      document.body.appendChild(el);
    })()`;
    await go('/game.html?starter&fresh&as=reel' + Date.now().toString(36), 300);
    await until((s) => s.phase === 'cut' && ready(s));
    await ev(card('reel-in', 'Fold.<br>Snip.<br>Unfold.', 'A daily paper-cutting puzzle, played right in your Reddit feed.'));
    // a ring where the finger lands, so a viewer can see the two taps that make a snip
    await ev(`(() => {
      const st = document.createElement('style');
      st.textContent = '@keyframes reel-tap { from { transform: translate(-50%,-50%) scale(.35); opacity: .95 } to { transform: translate(-50%,-50%) scale(1.5); opacity: 0 } } .reel-tap { position: fixed; z-index: 998; width: 46px; height: 46px; border-radius: 50%; border: 3px solid #F6F1E7; pointer-events: none; animation: reel-tap .6s ease-out forwards; }';
      document.head.appendChild(st);
      window.__tapDot = (x, y) => { const d = document.createElement('div'); d.className = 'reel-tap'; d.style.left = x + 'px'; d.style.top = y + 'px'; document.body.appendChild(d); setTimeout(() => d.remove(), 700); };
    })()`);
    // note every sound cue the game asks for and when, so the same cues can be rendered
    // afterwards from the game's own synthesiser and laid under the film
    const audioUrl = await ev(`(async () => {
      const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('snip-audio.js'));
      const m = await import(url);
      window.__cues = [];
      for (const name of m.CUE_NAMES) {
        const real = m.default[name];
        m.default[name] = function (...a) { window.__cues.push({ cue: name, args: a, at: performance.timeOrigin + performance.now() }); return real.apply(this, a); };
      }
      return url;
    })()`);
    if (typeof audioUrl !== 'string') throw new Error('could not reach the sound module: ' + JSON.stringify(audioUrl));
    await sleep(500);
    const frames = [];
    // Chrome only sends a frame when something moved, so each frame is held until the next one's time
    let lastAt = Date.now();
    onFrame = (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); lastAt = Date.now(); };
    await send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: 1080, maxHeight: 1920, everyNthFrame: 1 });
    const seen = async (x, y) => { await ev(`window.__tapDot(${x}, ${y})`); await tap(x, y); };
    const fade = async (id, to) => { await ev(`document.getElementById(${JSON.stringify(id)}).style.opacity = ${to}`); await sleep(500); };

    await sleep(1900);
    await fade('reel-in', 0);
    await ev(`document.getElementById('reel-in').remove()`);
    await sleep(1100);
    for (let i = 0; i < 2; i++) {
      const [a, b] = await pulsing();
      const pa = await tick(a), pb = await tick(b);
      await seen(pa.x, pa.y); await sleep(520); await seen(pb.x, pb.y);
      if (i === 0) { await until((s) => s.saved.includes('1') && ready(s)); await sleep(1300); }
    }
    await until((s) => s.phase === 'locked' && ready(s), 20000);
    await sleep(2600);
    await ev(card('reel-out', 'A new sheet every day.', 'Fewest snips wins. Then leave your flake as a puzzle for everyone else.', '<p class="t-display" style="margin:8px 0 0;font-size:34px">r/SnipDaily</p>').replace("opacity:1;", 'opacity:0;'));
    await sleep(60);
    const outAt = Date.now() / 1000;      // when the closing card starts to arrive
    await fade('reel-out', 1);
    await sleep(2400);
    const tail = (Date.now() - lastAt) / 1000;     // how long the last frame stood still on screen
    await send('Page.stopScreencast');
    onFrame = null;

    // ── the sound: the cues the game fired, at the moments it fired them, plus three
    // music-box notes under the opening card and the chord under the closing one. Rendered offline by assets/sound/snip-audio.js.
    const t0 = frames[0].t, length = frames.at(-1).t - t0 + tail;
    const fired = (await ev(`window.__cues`)).map((c) => ({ t: c.at / 1000 - t0, cue: c.cue, args: c.args })).filter((c) => c.t >= 0 && c.t < length);
    const score = [
      { t: 0.15, cue: 'freshSheet', args: [] },
      { t: 0.50, cue: 'lampCatch', args: [0, 3] }, { t: 0.92, cue: 'lampCatch', args: [1, 3] }, { t: 1.34, cue: 'lampCatch', args: [2, 3] },
      ...fired,
      { t: outAt - t0 + 0.35, cue: 'perfectChord', args: [{ gain: 0.8 }] },     // the closing card lands on the music box's chord
    ].sort((a, b) => a.t - b.t);
    for (const c of score) console.log(`  ${c.t.toFixed(2).padStart(6)} s  ${c.cue}(${c.args.map((a) => JSON.stringify(a)).join(', ')})`);
    const pcm = await ev(`(async () => {
      const m = await import(${JSON.stringify(audioUrl)});
      const SR = 48000, score = ${JSON.stringify(score)};
      const off = new OfflineAudioContext(1, Math.ceil(SR * ${length.toFixed(3)}), SR);
      let seed = 20261117; const random = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
      const eng = m.createEngine({ context: off, random });
      eng.setMasterVolume(1);
      for (const s of score) {
        const a = s.args.slice(), last = a[a.length - 1];
        if (last && typeof last === 'object') a[a.length - 1] = { ...last, when: s.t + (last.when || 0) };
        else { while (a.length < eng[s.cue].length) a.push(undefined); a.push({ when: s.t }); }
        eng[s.cue].apply(eng, a);
      }
      const ch = (await off.startRendering()).getChannelData(0);
      const bytes = new Uint8Array(ch.length * 2), view = new DataView(bytes.buffer);
      let peak = 0;
      for (let i = 0; i < ch.length; i++) { const v = Math.max(-1, Math.min(1, ch[i])); peak = Math.max(peak, Math.abs(v)); view.setInt16(i * 2, Math.round(v * 32767), true); }
      let b64 = ''; for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { peak, data: btoa(b64) };
    })()`);
    if (!pcm?.data) throw new Error('the sound did not render: ' + JSON.stringify(pcm));
    writeFileSync(join(out, 'sound.s16le'), Buffer.from(pcm.data, 'base64'));
    console.log(`sound: ${score.length} cues, peak ${(20 * Math.log10(pcm.peak || 1e-9)).toFixed(1)} dBFS, 48 kHz mono 16-bit at ${join(out, 'sound.s16le')}`);

    const { width, height } = await ev(`({ width: innerWidth, height: innerHeight })`);
    let list = '';
    frames.forEach((f, i) => {
      const name = `f${String(i).padStart(5, '0')}.jpg`;
      writeFileSync(join(out, name), Buffer.from(f.data, 'base64'));
      const hold = i + 1 < frames.length ? frames[i + 1].t - f.t : tail;
      list += `file '${name}'\nduration ${hold.toFixed(4)}\n`;
    });
    list += `file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'\n`;
    writeFileSync(join(out, 'frames.txt'), list);
    console.log(`filmed ${frames.length} frames over ${(frames.at(-1).t - frames[0].t + tail).toFixed(1)} s; page laid out at ${Math.round(width)}x${Math.round(height)}; list at ${join(out, 'frames.txt')}`);
  },
  /**
   * The submission film, under a minute, at 1080x1920: the starter teaching itself, a Winter Lights
   * daily unfolding into its ring of lights, a flake left as a puzzle for others, festive days in
   * quick cuts, and a closing card. Captions are set in the game's own type; the sound is the
   * game's own cues, noted as they fire and rendered offline, as in `reel`.
   * Needs the server's answers, so run it with type stripping:
   *   node --experimental-strip-types tools/drive.mjs showcase /tmp/showcase
   * then join the frames and the sound with the ffmpeg line in `reel` (the run prints the length).
   */
  async showcase() {
    const { dailyFor } = await import('../src/server/schedule.ts');
    const W = 405, K = 1080 / W;
    await send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1920, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      Object.defineProperty(window, 'devicePixelRatio', { get: () => ${K} });
      const fix = () => { const m = document.querySelector('meta[name=viewport]'); if (m && !m.dataset.reel) { m.dataset.reel = '1'; m.content = 'width=${W}'; } };
      new MutationObserver(fix).observe(document, { childList: true, subtree: true }); document.addEventListener('DOMContentLoaded', fix);` });
    // one player on a fresh server (restart `npm run local` first): no leftover test names, no borrowed counts
    const who = process.env.FILM_AS || 'you';

    // festive days, already solved at par by the filming player, so their result cards show the shape
    const FEST = [
      { date: '2026-12-25', line: 'Christmas: a snowflake.' },
      { date: '2027-02-14', line: 'Valentine’s Day: a heart.' },
      { date: '2027-10-31', line: 'Halloween: a lantern face.' },
      { date: '2027-07-04', line: 'Fourth of July: a firework.' },
    ];
    for (const f of FEST) {
      const k = dailyFor(f.date).key;
      const r = await fetch(`${BASE}/api/result?date=${f.date}&as=${who}`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ puzzleId: 'd-' + f.date, record: { sheets: [{ fold: k.solution.fold, snips: k.solution.snips }] } }) });
      const j = await r.json();
      if (!j.solved) throw new Error('could not hand in ' + f.date + ': ' + JSON.stringify(j));
    }
    const lights = dailyFor('2026-12-09').key.solution;

    // ── the page dressing: title cards, a caption band over the bar, and a ring where the finger lands
    const dress = () => ev(`(() => {
      if (window.__dressed) return; window.__dressed = true;
      const st = document.createElement('style');
      st.textContent = '@keyframes reel-tap { from { transform: translate(-50%,-50%) scale(.35); opacity: .95 } to { transform: translate(-50%,-50%) scale(1.5); opacity: 0 } }'
        + ' .reel-tap { position: fixed; z-index: 998; width: 46px; height: 46px; border-radius: 50%; border: 3px solid #F6F1E7; pointer-events: none; animation: reel-tap .6s ease-out forwards; }'
        + ' #reel-cap { position: fixed; left: 12px; right: 12px; top: 8px; z-index: 997; padding: 12px 16px 13px; transition: opacity .35s ease, transform .35s ease; pointer-events: none; }'
        + ' #reel-cap p { margin: 0; font: 600 21px/1.18 var(--font-display); color: var(--ink); }'
        + ' #reel-cap.off { opacity: 0; transform: translateY(-8px); }';
      document.head.appendChild(st);
      window.__tapDot = (x, y) => { const d = document.createElement('div'); d.className = 'reel-tap'; d.style.left = x + 'px'; d.style.top = y + 'px'; document.body.appendChild(d); setTimeout(() => d.remove(), 700); };
    })()`);
    const caption = (text) => ev(`(() => {
      let c = document.getElementById('reel-cap');
      if (!c) { c = document.createElement('div'); c.id = 'reel-cap'; c.className = 'card off'; c.innerHTML = '<p></p>'; document.body.appendChild(c); }
      if (${JSON.stringify(text)} === '') { c.classList.add('off'); return; }
      c.querySelector('p').textContent = ${JSON.stringify(text)};
      requestAnimationFrame(() => c.classList.remove('off'));
    })()`);
    const card = (cid, big, small, extra = '', shown = true) => ev(`(() => {
      const mark = document.querySelector('.bar__mark')?.src ?? '';
      const el = document.createElement('div');
      el.id = ${JSON.stringify(cid)};
      el.className = 'screen';
      el.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;flex-direction:column;justify-content:center;gap:18px;padding:36px;transition:opacity .45s ease;height:100%;background:var(--board) var(--mat, none);opacity:${shown ? 1 : 0}';
      el.innerHTML = (mark ? '<img src="' + mark + '" alt="" style="width:132px;display:block">' : '')
        + '<h1 class="t-display" style="margin:0;font-size:50px;line-height:1.02">' + ${JSON.stringify(big)} + '</h1>'
        + '<p class="t-body soft" style="margin:0;font-size:19px;line-height:1.35">' + ${JSON.stringify(small)} + '</p>' + ${JSON.stringify(extra)};
      document.body.appendChild(el);
    })()`);
    const fade = async (cid, to, ms = 500) => { await ev(`(() => { const e = document.getElementById(${JSON.stringify(cid)}); if (e) e.style.opacity = ${to}; })()`); await sleep(ms); };
    const drop = (cid) => ev(`document.getElementById(${JSON.stringify(cid)})?.remove()`);
    const seen = async (x, y) => { await ev(`window.__tapDot(${x}, ${y})`); await tap(x, y); };
    const cutSeen = async (a, b) => { const pa = await tick(a), pb = await tick(b); if (!pa || !pb) throw new Error(`no tick ${a} / ${b}`); await seen(pa.x, pa.y); await sleep(480); await seen(pb.x, pb.y); };

    // ── sound: every cue the game fires, on every page, noted with its wall-clock time
    let audioUrl = null;
    const cues = [];
    const hookCues = async () => {
      const url = await ev(`(async () => {
        const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('snip-audio.js'));
        if (!url) return null;
        const m = await import(url);
        if (!window.__cues) {
          window.__cues = [];
          for (const name of m.CUE_NAMES) { const real = m.default[name]; m.default[name] = function (...a) { window.__cues.push({ cue: name, args: a, at: performance.timeOrigin + performance.now() }); return real.apply(this, a); }; }
        }
        return url;
      })()`);
      if (typeof url === 'string') audioUrl = url;
    };
    const keepCues = async () => { const c = await ev(`window.__cues ?? []`); if (Array.isArray(c)) cues.push(...c); };

    // ── film: frames are held until the next one; while a page is changing, frames are not kept
    const frames = [];
    let lastAt = Date.now(), keep = false;
    onFrame = (f) => { if (!keep) return; frames.push({ t: f.metadata.timestamp, data: f.data }); lastAt = Date.now(); };
    /** Change page behind a card: the card that covered the old page covers the new one, so the cut is seamless. */
    const turn = async (path, cid, big, small, test) => {
      await keepCues();
      keep = false;
      await go(path, 200);
      await dress(); await card(cid, big, small);
      await until(test, 20000);
      await hookCues();
      await sleep(250);
      keep = true;
    };

    // 1. the title card, over the starter sheet
    await go('/game.html?starter&fresh&as=' + who, 300);
    await dress();
    await card('c1', 'Fold.<br>Snip.<br>Unfold.', 'A daily paper-cutting puzzle, played right in your Reddit feed.');
    await until((s) => s.phase === 'cut' && ready(s));
    await hookCues();
    await sleep(400);
    keep = true;
    await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1080, maxHeight: 1920, everyNthFrame: 1 });
    const t0wall = Date.now() / 1000;
    await sleep(1900);
    await fade('c1', 0, 450); await drop('c1');

    // 2. the starter teaches itself: lamps want a hole, pins want paper
    await caption('Lamps want a hole. Pins want paper.');
    await sleep(1300);
    await caption('Tap two marks: that’s one snip, through every layer.');
    for (let i = 0; i < 2; i++) {
      const [a, b] = await pulsing();
      await cutSeen(a, b);
      if (i === 0) { await until((s) => s.saved.includes('1') && ready(s)); await sleep(650); await caption('Two cuts that meet free a piece.'); await sleep(350); }
    }
    await until((s) => s.phase === 'locked' && ready(s), 20000);
    await caption('Every lamp lit, every pin holding. Fewest snips wins.');
    await sleep(2000);

    // 3. a daily: Winter Lights, the week the judges play
    await card('c2', 'A new sheet<br>every day.', 'Each one has a par, proven by exhaustive search.', '', false);
    await fade('c2', 1, 500);
    await turn(`/game.html?date=2026-12-09&fresh&as=${who}`, 'c2', 'A new sheet<br>every day.', 'Each one has a par, proven by exhaustive search.', (s) => s.phase === 'cut' && ready(s));
    await sleep(500);
    await fade('c2', 0, 450); await drop('c2');
    await caption('Winter Lights, 9 December. Six layers.');
    await sleep(650);
    for (const [i, [a, b]] of lights.snips.entries()) {
      await cutSeen(a, b);
      if (i < lights.snips.length - 1) { await until((s) => s.phase === 'cut' && ready(s), 20000); await sleep(420); }
      if (i === 1) await caption('Four snips. Then unfold…');
    }
    await until((s) => s.phase === 'locked' && ready(s), 25000);
    await caption('…into a ring of windows, a light in each.');
    await sleep(2200);
    await caption('');
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && s.title.length > 0, 20000);
    await sleep(1700);

    // 4. the community: your flake, everyone's puzzle
    await caption('Leave your flake as a puzzle for everyone else.');
    await sleep(600);
    await tapOn('button.btn', 'Leave it as a puzzle');
    await until((s) => s.phase === 'trap' && s.buttons.some((b) => b.includes('Par')), 25000);
    await sleep(1200);
    await tapOn('button.card.trap');
    await until((s) => s.phase === 'result' && s.buttons.some((b) => b.startsWith('Take my flake back')), 20000);
    await ev(`document.querySelector('.result__trap')?.scrollIntoView({ block: 'center', behavior: 'smooth' })`);
    await caption('It goes out with your name on it.');
    await sleep(1700);

    // 5. festive days, all year
    await card('c3', 'Festive days<br>are cut for the day.', 'On the holidays, par unfolds into the day’s shape.', '', false);
    await fade('c3', 1, 500);
    for (const [i, f] of FEST.entries()) {
      const cid = 'c3';
      // the first change happens behind the chapter card; the rest behind a plain board, the same on both sides
      const [big, small] = i === 0 ? ['Festive days<br>are cut for the day.', 'On the holidays, par unfolds into the day’s shape.'] : ['', ''];
      await turn(`/game.html?date=${f.date}&as=${who}`, cid, big, small, (s) => s.phase === 'result' && s.title.length > 0);
      if (i > 0) await ev(`(() => { const e = document.getElementById('c3'); if (e) e.innerHTML = ''; })()`);
      if (i === 0) await sleep(600);
      await caption(f.line);
      await fade(cid, 0, i === 0 ? 450 : 200); await drop(cid);
      // each a glance at the finished shape (a par replay folds it back up first, and runs past a glance)
      await sleep(i === 0 ? 2100 : 1700);
      // a hard cut: the plain board goes up at once, so no half-faded frame is filmed
      if (i < FEST.length - 1) { await card(cid, '', '', '', true); await ev(`(() => { const e = document.getElementById('c3'); if (e) e.innerHTML = ''; })()`); await sleep(60); }
    }

    // 6. the closing card, on the music box's chord
    await caption('');
    await card('c4', 'See you<br>tomorrow.', 'A new sheet every day. Fold it, snip it, leave it for the next person.', '<p class="t-display" style="margin:8px 0 0;font-size:34px">r/SnipDaily</p>', false);
    const outAt = Date.now() / 1000;
    await fade('c4', 1, 600);
    await sleep(2500);
    const tail = (Date.now() - lastAt) / 1000;
    await keepCues();
    await send('Page.stopScreencast');
    onFrame = null;

    // ── the sound, as in reel: the fired cues at their moments, the music box under the cards
    const t0 = frames[0].t, length = frames.at(-1).t - t0 + tail;
    const fired = cues.map((c) => ({ t: c.at / 1000 - t0, cue: c.cue, args: c.args })).filter((c) => c.t >= 0 && c.t < length);
    const score = [
      { t: 0.15, cue: 'freshSheet', args: [] },
      { t: 0.50, cue: 'lampCatch', args: [0, 3] }, { t: 0.92, cue: 'lampCatch', args: [1, 3] }, { t: 1.34, cue: 'lampCatch', args: [2, 3] },
      ...fired,
      { t: outAt - t0 + 0.35, cue: 'perfectChord', args: [{ gain: 0.8 }] },
    ].sort((a, b) => a.t - b.t);
    console.log(`film started ${(t0 - t0wall).toFixed(2)} s after the screencast call; ${score.length} cues`);
    const pcm = await ev(`(async () => {
      const m = await import(${JSON.stringify(audioUrl)});
      const SR = 48000, score = ${JSON.stringify(score)};
      const off = new OfflineAudioContext(1, Math.ceil(SR * ${length.toFixed(3)}), SR);
      let seed = 20261209; const random = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
      const eng = m.createEngine({ context: off, random });
      eng.setMasterVolume(1);
      for (const s of score) {
        if (typeof eng[s.cue] !== 'function') continue;
        const a = s.args.slice(), last = a[a.length - 1];
        if (last && typeof last === 'object') a[a.length - 1] = { ...last, when: s.t + (last.when || 0) };
        else { while (a.length < eng[s.cue].length) a.push(undefined); a.push({ when: s.t }); }
        eng[s.cue].apply(eng, a);
      }
      const ch = (await off.startRendering()).getChannelData(0);
      const bytes = new Uint8Array(ch.length * 2), view = new DataView(bytes.buffer);
      let peak = 0;
      for (let i = 0; i < ch.length; i++) { const v = Math.max(-1, Math.min(1, ch[i])); peak = Math.max(peak, Math.abs(v)); view.setInt16(i * 2, Math.round(v * 32767), true); }
      let b64 = ''; for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { peak, data: btoa(b64) };
    })()`);
    if (!pcm?.data) throw new Error('the sound did not render: ' + JSON.stringify(pcm));
    writeFileSync(join(out, 'sound.s16le'), Buffer.from(pcm.data, 'base64'));
    let list = '';
    frames.forEach((f, i) => {
      const name = `f${String(i).padStart(5, '0')}.jpg`;
      writeFileSync(join(out, name), Buffer.from(f.data, 'base64'));
      const hold = i + 1 < frames.length ? frames[i + 1].t - f.t : tail;
      list += `file '${name}'\nduration ${hold.toFixed(4)}\n`;
    });
    list += `file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'\n`;
    writeFileSync(join(out, 'frames.txt'), list);
    console.log(`sound peak ${(20 * Math.log10(pcm.peak || 1e-9)).toFixed(1)} dBFS; filmed ${frames.length} frames over ${length.toFixed(2)} s; list at ${join(out, 'frames.txt')}`);
  },
  /**
   * How to play from the middle of a sheet: the steps forward and back, then "Back to No. 2" must
   * land on the same sheet, snips and all. Then the guided sheet from the last step, skipped;
   * and the starter post's own Skip.
   */
  async howto() {
    const offEdge = async (label) => {
      const over = await ev(`(() => { const w = innerWidth, h = innerHeight; return [...document.querySelectorAll('.howto *, .hintcard *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && e.offsetParent && (r.right > w + 0.5 || r.left < -0.5 || r.bottom > h + 0.5); }).map((e) => (typeof e.className === 'string' ? e.className : e.tagName) + ':' + e.textContent.trim().slice(0, 20)).slice(0, 4); })()`);
      if (over.length) throw new Error(`${label} runs off the screen: ${JSON.stringify(over)}`);
    };
    const words = () => ev(`document.querySelector('.howto__words')?.innerText.replace(/\\n+/g, ' | ')`);
    const stepOf = () => ev(`Number(document.querySelector('.howto')?.dataset.step ?? -1)`);
    const waitStep = async (k) => { const t0 = Date.now(); while ((await stepOf()) !== k || (await ev(`!!document.querySelector('.howto__next:disabled')`))) { if (Date.now() - t0 > 15000) throw new Error('step ' + k + ' never settled'); await sleep(120); } await sleep(250); };
    const openHowTo = async () => { await tapOn('[data-help]'); await sleep(300); await tapOn('.hintcard button.btn', 'How to play'); await waitStep(0); };
    const toEnd = async (place, shots) => {
      for (let k = 1; k <= 5; k++) {
        if (k === 3 || k === 4) { const [a, b] = await pulsing(); await snip(a, b); } else await tapOn('.howto__next');
        await waitStep(k);
        if (shots) { console.log(`${place} step ${k}:`, await words()); await shot(`121-${place}-step-${k}`); await offEdge(`${place} step ${k}`); }
      }
    };
    const sheet = () => ev(`JSON.stringify(Object.values(localStorage).filter((v) => v.includes('"sheets"')).map((v) => JSON.parse(v).game.sheets.map((s) => [s.fold, s.snips.length])))`);
    for (const [place, w, h, path] of [['full', 390, 760, '/game.html?date=2026-11-16&fresh'], ['feed', 288, 512, '/splash.html?date=2026-11-16&fresh']]) {
      await size(w, h, 2);
      await go(path, 900);
      await until((s) => s.buttons.length > 0 && ready(s));
      // one snip into Monday, then How to play
      if (place === 'feed') { await tapOn('button.btn', 'Snip'); await until((s) => !s.posed && ready(s)); }
      else { await snip('g2_0', 'g3_1'); await until((s) => s.saved[0] === '1' && ready(s)); }
      const before = await sheet();
      await openHowTo();
      console.log(`${place} step 0:`, await words()); await shot(`121-${place}-step-0`); await offEdge(`${place} step 0`);
      await tapOn('.howto__arrow').catch(() => {});      // nothing to go back to on the first step
      await toEnd(place, true);
      await tapOn('.howto__arrow'); await waitStep(4); await tapOn('.howto__arrow'); await waitStep(3);
      console.log(`${place} back to step 3, pulsing:`, (await pulsing()).join(' '));
      await tapOn('.howto__next'); await waitStep(4); await tapOn('.howto__next'); await waitStep(5);
      const label = await ev(`document.querySelector('.howto__next').textContent`);
      await tapOn('.howto__next');
      await until((s) => s.phase === 'cut' && ready(s));
      const after = await sheet();
      console.log(`${place} "${label}" -> back on the sheet: before ${before}, after ${after}`);
      if (before !== after || (await ev(`!!document.querySelector('.howto')`))) throw new Error(`${place}: the sheet was not left as it was`);
      // Skip from the middle of the steps closes it too
      await openHowTo(); await tapOn('.howto__next'); await waitStep(1);
      await tapOn('.howto__skip'); await sleep(300);
      if (await ev(`!!document.querySelector('.howto')`)) throw new Error(`${place}: Skip did not close how to play`);
      // the guided sheet from the last step, then Skip straight back
      await openHowTo(); await toEnd(place, false);
      await tapOn('.howto__try');
      await until((s) => s.phase === 'cut' && ready(s));
      console.log(`${place} guided sheet:`, await ev(`document.querySelector('.bar .tag, .post__tag')?.textContent`));
      const [a] = await pulsing(); const pa = await tick(a); await tap(pa.x, pa.y); await sleep(200);
      const letGo = await where('button.btn', 'Let go');
      if (!letGo) throw new Error('no let-go button after one mark');
      await tap(letGo.x, letGo.y); await sleep(200);
      await shot(`123-${place}-guided`);
      await tapOn('button.btn', 'Skip');
      await until((s) => s.phase === 'cut' && ready(s));
      console.log(`${place} skipped the guide: on ${await ev(`(document.querySelector('.bar .tag, .post__tag')?.textContent ?? '')`)}, sheet ${await sheet()}`);
    }
    // the standing starter post: Skip goes on to today's sheet
    await size(288, 512, 2);
    await go('/splash.html?starter&fresh', 900);
    await until((s) => s.buttons.length > 0 && ready(s));
    await shot('124-starter-skip');
    const skip = await where('button.btn', 'Skip');
    console.log('starter post: Skip', skip ? `shown (${Math.round(skip.w)}x${Math.round(skip.h)})` : 'MISSING');
    if (!skip || skip.h < 44) throw new Error('starter post needs a Skip of at least 44px');
    events.length = 0; await tap(skip.x, skip.y); await sleep(300);
    console.log('starter post Skip ->', logs.filter((l) => l.includes('[navigate]')).at(-1) ?? 'no navigation');
  },
  /** Start over: the same puzzle on a fresh sheet; the first tap only asks, the second spends a sheet. */
  async restart() {
    const tally = () => ev(`document.querySelector('.tally__n')?.textContent`);
    const sheets = () => ev(`JSON.stringify(Object.values(localStorage).filter((v) => v.includes('"sheets"')).map((v) => JSON.parse(v).game.sheets.map((s) => s.snips.length)))`);
    const fits = async (label) => {
      const over = await ev(`(() => { const w = innerWidth; return [...document.querySelectorAll('.post__ctl *, .actions *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && e.offsetParent && (r.right > w + 0.5 || r.left < -0.5); }).map((e) => (typeof e.className === 'string' ? e.className : e.tagName)).slice(0, 4); })()`);
      if (over.length) throw new Error(`${label}: off the edge ${JSON.stringify(over)}`);
    };
    const t = Date.now().toString(36);
    for (const [place, w, h, path, btn] of [
      ['full', 390, 760, `/game.html?date=2026-11-23&fresh&as=r${t}`, 'button.btn[aria-label*="tart over"]'],
      ['feed', 360, 512, `/splash.html?date=2026-11-23&fresh&as=s${t}`, 'button.btn[aria-label*="tart over"]'],
      ['narrow', 320, 512, `/splash.html?date=2026-11-23&fresh&as=n${t}`, 'button.btn[aria-label*="tart over"]'],
    ]) {
      await size(w, h, 2);
      await go(path, 900);
      await until((s) => s.buttons.length > 0 && ready(s));
      if (place !== 'full') { await tapOn('button.btn', 'Snip'); await until((s) => !s.posed && ready(s)); }
      else { const [a, b] = await pulsing(); await snip(a, b); await until((s) => s.saved[0] === '1' && ready(s)); }
      await sleep(400);
      console.log(`${place} one snip in: tally ${await tally()}, buttons ${JSON.stringify((await state()).buttons)}`);
      await fits(`${place} with Start over`);
      await shot(`150-${place}-restart`);
      await tapOn(btn); await sleep(300);
      console.log(`${place} first tap: "${await ev(`document.querySelector('${btn}')?.textContent ?? ''`)}", sheets ${await sheets()}`);
      await shot(`151-${place}-armed`); await fits(`${place} armed`);
      if ((await sheets()) !== '[[1]]') throw new Error(`${place}: the first tap spent a sheet`);
      await tapOn(btn);
      await until((s) => s.phase === 'cut' && ready(s) && s.saved[0] === '1|0', 15000);
      console.log(`${place} second tap: tally ${await tally()}, sheets ${await sheets()}`);
      // a first tap left alone goes quiet again
      const [a2, b2] = await pulsing(); if (a2) { await snip(a2, b2); await until((s) => ready(s)); }
      await tapOn(btn); await sleep(3400);
      console.log(`${place} after waiting: "${await ev(`document.querySelector('${btn}')?.getAttribute('aria-label') ?? ''`)}"`);
    }
  },
  /** The last sheet: Start over stays in sight and says no sheets are left; a lost last sheet leads to the result. */
  async lastsheet() {
    const t = Date.now().toString(36);
    for (const [place, w, h, path] of [['full', 390, 760, `/game.html?date=2026-11-30&fresh&as=l${t}`], ['feed', 360, 512, `/splash.html?date=2026-11-30&fresh&as=k${t}`]]) {
      await size(w, h, 2);
      await go(path, 900);
      await until((s) => s.buttons.length > 0 && ready(s));
      if (place === 'feed') { await tapOn('button.btn', 'Snip'); await until((s) => !s.posed && ready(s)); }
      // two sheets that fall apart, each started over from the check screen
      for (let k = 0; k < 2; k++) {
        if (k === 0 && place === 'feed') { await tapOn('button.btn', 'Unfold'); await until((s) => s.phase === 'check' && ready(s)); }
        else { await snip('g1_0', 'g6_5'); await until((s) => s.phase === 'check' && ready(s), 20000); }
        console.log(`${place} sheet ${k + 1} check: ${JSON.stringify((await state()).buttons)}`);
        await tapOn('button.btn', place === 'feed' ? 'Restart' : 'Start over');
        await until((s) => s.phase === 'cut' && ready(s));
      }
      // the last sheet: one snip in, Start over is there but spent
      const [h0, h1] = await pulsing(); await snip(h0, h1); await until((s) => ready(s)); await sleep(600);
      console.log(`${place} sheet 3, one snip: ${JSON.stringify((await state()).buttons)}`);
      await shot(`160-${place}-last-cut`);
      await snip('g5_0', 'g6_1'); await until((s) => ready(s)); await sleep(1400);
      await tapOn('button.btn', 'Unfold'); await until((s) => s.phase === 'check' && ready(s)); await sleep(400);
      console.log(`${place} sheet 3 check (${await ev(`document.querySelector('.verdict__title, .t-title, .ctl-title')?.textContent ?? ''`)}): ${JSON.stringify((await state()).buttons)}`);
      await shot(`161-${place}-last-check`);
      // and the sheet lost outright: the result leads, Start over shows it is spent
      await tapOn('button.btn', 'Keep cutting'); await until((s) => s.phase === 'cut' && ready(s));
      await snip('g1_0', 'g6_5'); await until((s) => s.phase === 'check' && ready(s), 20000); await sleep(400);
      console.log(`${place} sheet 3 lost: ${JSON.stringify((await state()).buttons)}`);
      await shot(`162-${place}-last-lost`);
    }
  },
  /** A shown cut on another fold: an uncut sheet moves to that fold by itself; a cut one is offered Start over on it. */
  async hintfold() {
    await size(390, 760);
    const foldNow = () => ev(`(() => { const v = Object.values(localStorage).find((x) => x.includes('"sheets"')); return v ? JSON.parse(v).game.sheets.map((s) => (s.fold ?? '-') + ':' + s.snips.length).join(' ') : ''; })()`);
    const reveal = async () => (await ev(`(async () => (await (await fetch('/api/hint' + location.search, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ puzzleId: 'x-5', want: 2 }) })).json()).reveal.fold)()`));
    const showCut = async () => {
      await tapOn('[data-help]'); await sleep(300);
      if (await where('.hintcard button.btn', 'A hint for this sheet')) { await tapOn('.hintcard button.btn', 'A hint for this sheet'); await sleep(200); }
      if (await where('.hintcard button.btn', 'Show the hint')) { await tapOn('.hintcard button.btn', 'Show the hint'); await until(async () => !!(await where('.hintcard button.btn', 'Show me one cut'))); }
      await tapOn('.hintcard button.btn', 'Show me one cut');
    };
    for (const cutFirst of [false, true]) {
      await go(`/game.html?practice=5&fresh&as=h${cutFirst ? 'c' : 'u'}${Date.now().toString(36)}`, 900);
      await until((s) => s.phase === 'pick' && ready(s));
      const target = await reveal();
      const folds = await ev(`[...document.querySelectorAll('button.fold')].map((b) => b.textContent)`);
      const other = ['Half', 'Quarter', 'Eighth', 'Sixth', 'Twelfth'].find((f) => f.toLowerCase() !== target && folds.some((t) => t.includes(f)));
      await tapOn('button.fold', other);
      await until((s) => s.phase === 'cut' && ready(s));
      if (cutFirst) {
        const ids = await ev(`[...document.querySelectorAll('.tick')].map((t) => t.dataset.id)`);
        for (let k = 1; k < ids.length && !(await foldNow()).endsWith(':1'); k++) { await snip(ids[0], ids[k]); await sleep(900); }
      }
      console.log(`${cutFirst ? 'cut' : 'uncut'} sheet on ${other}, shown cut is on ${target}: before ${await foldNow()}, Start over ${JSON.stringify((await state()).buttons.filter((b) => b.startsWith('Start') || b.startsWith('No sheets')))}`);
      await showCut();
      await sleep(400);
      if (!cutFirst) {
        await until((s) => s.phase === 'cut' && ready(s));
        await sleep(400);
        console.log(`  after the hint: ${await foldNow()}, glowing ${(await pulsing()).join(' ') || 'NOTHING'}, card ${await ev(`document.querySelector('.hintcard') ? 'open' : 'closed'`)}`);
        await shot('170-hint-switched');
      } else {
        console.log(`  card: ${await ev(`document.querySelector('.hintcard')?.innerText.replace(/\\n+/g, ' | ') ?? 'closed'`)}`);
        await shot('171-hint-offer');
        await tapOn('.hintcard button.btn', 'Start over on');
        await until((s) => s.phase === 'cut' && ready(s), 20000);
        await sleep(400);
        console.log(`  after Start over on it: ${await foldNow()}, glowing ${(await pulsing()).join(' ') || 'NOTHING'}`);
        await shot('172-hint-fresh-on-fold');
      }
    }
  },
  /** A cut that takes a pin's paper: said at once, and the pin's mark is ringed on the folded sheet. */
  async pinwarn() {
    for (const [place, w, h, path] of [['full', 390, 760, `/game.html?practice=5&fresh&as=pw${Date.now().toString(36)}`], ['feed', 390, 512, `/splash.html?practice=5&fresh&as=pf${Date.now().toString(36)}`]]) {
      await size(w, h, 2);
      await go(path, 900);
      await until((s) => s.phase === 'pick' && ready(s));
      if (place === 'full') await tapOn('button.fold', 'Quarter'); else await tapOn('button.fold-tile[aria-label*="quarters"]');
      await until((s) => s.phase === 'cut' && ready(s)); await sleep(400);
      console.log(`${place} legend: ${await ev(`document.querySelector('.legend--wedge')?.textContent ?? 'none'`)}`);
      await snip('g1_0', 'g3_4');
      await until((s) => ready(s)); await sleep(1500);
      console.log(`${place} after the cut: note "${await ev(`document.querySelector('.hintline, .post__hint')?.textContent ?? ''`)}"`);
      await shot(`180-${place}-pin-warned`);
      // unfold with the pin gone, then keep cutting anyway: back on the folded sheet, the ring still there
      await tapOn('button.btn', 'Unfold'); await until((s) => s.phase === 'check' && ready(s)); await sleep(400);
      console.log(`${place} check: ${JSON.stringify((await state()).buttons)}`);
      await shot(`181-${place}-pin-check`);
      await tapOn('button.btn', 'Keep cutting'); await until((s) => s.phase === 'cut' && ready(s), 15000); await sleep(400);
      console.log(`${place} kept cutting: phase cut, buttons ${JSON.stringify((await state()).buttons)}`);
    }
  },
  /** Extra 10 played for real: only the Half fold can work, so the sheet starts on it, and four snips solve it. */
  async trap() {
    const t = Date.now().toString(36);
    await size(390, 760);
    await go(`/game.html?practice=10&fresh&as=t${t}`, 900);
    await until((s) => s.phase === 'cut' && ready(s)); await sleep(500);
    console.log(`starts on: ${await ev(`(() => { const v = Object.values(localStorage).find((x) => x.includes('"sheets"')); return v ? JSON.parse(v).game.sheets[0].fold : '?'; })()`)}, warning "${await ev(`document.querySelector('.hintline')?.textContent`)}", buttons ${JSON.stringify((await state()).buttons)}`);
    await shot('190-trap-starts-folded');
    const sol = [['g0_3', 'g3_-1'], ['g3_-1', 'g0_0'], ['g0_-2', 'g1_-2'], ['g1_-2', 'g0_-1']];
    for (const [i, [a, b]] of sol.entries()) {
      await snip(a, b);
      if (i < sol.length - 1) { await until((s) => s.saved[0] === String(i + 1) && ready(s)); await sleep(900); }
    }
    await until((s) => s.phase === 'locked' && ready(s), 20000); await sleep(600);
    await shot('191-trap-solved');
    await tapOn('button.btn', 'Done');
    await until((s) => s.phase === 'result' && s.title.length > 0); await sleep(600);
    console.log('result:', await ev(`document.querySelector('.result .t-title, .result h1')?.textContent`));
    // Extra 5 keeps a real choice: Half and Quarter both work
    await go(`/game.html?practice=5&fresh&as=v${t}`, 900);
    await until((s) => s.phase === 'pick' && ready(s));
    console.log('Extra 5 offers:', JSON.stringify(await ev(`[...document.querySelectorAll('button.fold')].map((b) => b.querySelector('.fold__name')?.textContent)`)));
  },
  /** Festive days: the garland, the paper and the name, in the feed and full size. */
  async festive() {
    for (const date of ['2026-11-26', '2026-12-24', '2026-12-25', '2027-01-01']) {
      for (const [place, w, h, path] of [['feed', 390, 512, `/splash.html?date=${date}&fresh`], ['full', 390, 760, `/game.html?date=${date}&fresh`]]) {
        await size(w, h, 2);
        await go(path, 1200);
        await until((s) => s.buttons.length > 0 && ready(s));
        console.log(`${date} ${place}: ${await ev(`(document.querySelector('.post__title, .bar .tag')?.textContent ?? '').replace(/\\s+/g, ' ')`)} | garland ${await ev(`document.querySelectorAll('.garland__item').length`)}`);
        await shot(`200-${date}-${place}`);
      }
    }
  },
  /** The calendar: the week behind (with results) and the week ahead (folded, no layout), from the bar, the result and the feed. */
  async calendar() {
    const t = Date.now().toString(36);
    const offEdge = async (label) => {
      const over = await ev(`(() => { const w = innerWidth, h = innerHeight; return [...document.querySelectorAll('.calendar *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && e.offsetParent && (r.right > w + 0.5 || r.left < -0.5 || r.bottom > h + 0.5); }).map((e) => (typeof e.className === 'string' ? e.className : e.tagName)).slice(0, 4); })()`);
      if (over.length) throw new Error(`${label}: calendar runs off the screen ${JSON.stringify(over)}`);
    };
    const detail = () => ev(`document.querySelector('.caldetail')?.innerText.replace(/\\n+/g, ' | ')`);
    // play 24 November first, so the calendar has a result to show for it
    await size(390, 760);
    await go(`/game.html?date=2026-11-24&fresh&as=c${t}`, 900);
    await until((s) => s.phase === 'cut' && ready(s));
    await go(`/game.html?date=2026-11-25&fresh&as=c${t}`, 900);
    await until((s) => s.phase === 'pick' && ready(s));
    await tapOn('button.iconbtn[aria-label^="Calendar"]'); await until(async () => !!(await where('.caldetail')));
    console.log('tiles:', await ev(`[...document.querySelectorAll('.caltile')].map((b) => b.innerText.replace(/\\n+/g, ' ')).join(' | ')`));
    console.log('today:', await detail());
    await shot('210-calendar-today'); await offEdge('full');
    await tapOn('.caltile--soon', 'Thu'); await sleep(200);
    console.log('soon:', await detail());
    await shot('211-calendar-thanksgiving');
    await tapOn('.caltile--past', 'Tue'); await sleep(200);
    console.log('past:', await detail());
    await tapOn('.howto__skip'); await sleep(200);
    // the result card's way in
    await go(`/game.html?date=2026-11-16&fresh&as=d${t}`, 900);
    await until((s) => s.phase === 'cut' && ready(s));
    await snip('g2_0', 'g3_1'); await until((s) => s.saved[0] === '1' && ready(s)); await sleep(800);
    await snip('g3_1', 'g4_0'); await until((s) => s.phase === 'locked' && ready(s));
    await tapOn('button.btn', 'Done'); await until((s) => s.phase === 'result' && s.title.length > 0); await sleep(900);
    console.log('result teaser:', await ev(`document.querySelector('.result__soon')?.innerText.replace(/\\s+/g, ' ') ?? 'NONE'`));
    await tapOn('.result__soon'); await until(async () => !!(await where('.caldetail')));
    await shot('212-calendar-from-result');
    // full size on the narrowest phones, from the bar (Help is only help now: the calendar is not in it)
    for (const w of [360, 320]) {
      await size(w, 640, 2);
      await go(`/game.html?date=2026-11-25&fresh&as=e${t}`, 900);
      await until((s) => s.phase === 'pick' && ready(s));
      await tapOn('button.iconbtn[aria-label^="Calendar"]'); await until(async () => !!(await where('.caldetail')));
      await shot(`213-calendar-narrow-${w}`); await offEdge(`full ${w}`);
      console.log(`full ${w}: ok`);
    }
  },
  /** Today's flakes and the Window: a flake left, seen folded behind the gate, tried from the gallery, then opened; the Window. */
  async gallery() {
    const t = Date.now().toString(36);
    const maker = ('mk' + t).slice(0, 12);
    const q = (who, extra = '') => `/game.html?date=2026-11-16&as=${who}${extra}`;
    const solveDay = async (who) => {
      await go(q(who, '&fresh'), 300); await ev(`localStorage.clear()`);   // one browser, many players
      await go(q(who, '&fresh'), 700);
      await until((s) => s.phase === 'cut' && ready(s));
      await snip('g2_0', 'g3_1'); await until((s) => s.saved[0] === '1' && ready(s)); await sleep(700);
      await snip('g3_1', 'g4_0'); await until((s) => s.phase === 'locked' && ready(s));
      await tapOn('button.btn', 'Done'); await until((s) => s.phase === 'result' && s.title.length > 0); await sleep(700);
    };
    await size(390, 760);
    await solveDay(maker);
    await tapOn('button.btn', 'Leave it as a puzzle'); await until((s) => s.phase === 'trap' && s.buttons.some((b) => b.includes('Par')), 20000);
    await tapOn('button.card.trap'); await until((s) => s.phase === 'result' && s.buttons.some((b) => b.startsWith('Take my flake back')));
    // three players finish, open the gallery from the result card (through the board), and try the maker's flake from it
    for (const k of [1, 2, 3]) {
      const who = `pl${k}${t}`;
      await solveDay(who);
      await tapOn('button.btn', 'Board, flakes'); await until(async () => !!(await where('.board__more')), 15000);
      await tapOn('button.btn', 'Today’s flakes'); await until(async () => !!(await where(`button.spec__flake[aria-label="Try u/${maker}'s flake"]`)), 15000);
      if (k === 1) { await sleep(600); await shot('221-gallery-open-folded'); }
      await tapOn(`button.spec__flake[aria-label="Try u/${maker}'s flake"]`);
      await until((s) => s.phase === 'cut' && ready(s));
      await snip('g2_0', 'g3_1'); await sleep(1300); await snip('g3_1', 'g4_0');
      await until((s) => s.phase === 'locked' && ready(s), 20000);
      await tapOn('button.btn', 'Done'); await until((s) => s.phase === 'result' && s.title.length > 0); await sleep(500);
      console.log(`player ${k}:`, await ev(`document.querySelector('.result .t-body')?.textContent`));
    }
    await tapOn('button.btn', 'Board, flakes'); await until(async () => !!(await where('.board__more')), 15000);
    await tapOn('button.btn', 'Today’s flakes'); await until(async () => !!(await where('.overlay .spec')), 15000); await sleep(800);
    console.log('after trying:', await ev(`[...document.querySelectorAll('.overlay .spec')].slice(0, 3).map((e) => e.innerText.replace(/\\n+/g, ' ')).join(' | ')`));
    await shot('222-gallery-opened');
    await tapOn('.overlay button[aria-label="Back"]'); await sleep(300);
    await tapOn('button.btn', 'The Window'); await until(async () => !!(await where('.overlay .week')), 15000); await sleep(800);
    console.log('window:', await ev(`[...document.querySelectorAll('.overlay .day')].slice(0, 14).map((e) => e.innerText.replace(/\\n+/g, ' ')).join(' | ')`));
    console.log('sundays:', await ev(`[...document.querySelectorAll('.overlay .crown')].map((e) => e.innerText.replace(/\\n+/g, ' ')).join(' | ')`));
    await shot('223-window');
    await size(390, 760); await ev(`document.querySelector('.overlay').scrollTop = 600`); await sleep(300); await shot('224-window-older');
  },
  /** The postcard and the challenge: a picture of the flake, a link that carries the count, and the verdict for whoever opens it. */
  async postcard() {
    const t = Date.now().toString(36);
    const solve = async (path) => {
      await go(path, 300); await ev(`localStorage.clear()`); await go(path, 800);
      await until((s) => s.phase === 'cut' && ready(s));
      await snip('g2_0', 'g3_1'); await until((s) => s.saved.includes('1') && ready(s)); await sleep(700);
      await snip('g3_1', 'g4_0'); await until((s) => s.phase === 'locked' && ready(s));
      await tapOn('button.btn', 'Done'); await until((s) => s.phase === 'result' && s.title.length > 0); await sleep(700);
    };
    await size(390, 760);
    await solve(`/game.html?date=2026-11-16&fresh&as=pc${t}`);
    await tapOn('button.btn', 'Share');
    await until(async () => !!(await ev(`document.querySelector('.postcard__pic img')?.naturalWidth`)), 15000);
    console.log('postcard:', await ev(`(() => { const i = document.querySelector('.postcard__pic img'); return i.naturalWidth + 'x' + i.naturalHeight + ' ' + i.alt; })()`));
    await shot('230-postcard');
    for (const [w, h] of [[390, 760], [360, 640], [320, 568], [430, 932]]) {
      await size(w, h); await sleep(300);
      const fit = await ev(`(() => { const i = document.querySelector('.postcard__pic img').getBoundingClientRect(); const a = document.querySelector('.postcard__acts').getBoundingClientRect(); const box = document.querySelector('.postcard__pic').getBoundingClientRect(); const k = Math.min(box.width / 1080, box.height / 1350); const drawn = 1350 * k; const top = box.top + (box.height - drawn) / 2; return { gap: Math.round(a.top - (top + drawn)), shown: Math.round(drawn) }; })()`);
      console.log(`postcard at ${w}x${h}: picture ${fit.shown}px tall, ${fit.gap}px clear of the buttons`);
      if (fit.gap < 0) throw new Error(`postcard picture runs under the buttons at ${w}x${h}`);
      await shot(`230-postcard-${w}x${h}`);
    }
    await size(390, 760);
    // the picture itself, full size
    const png = await ev(`document.querySelector('.postcard__pic img').src`);
    writeFileSync(join(out, '231-postcard-picture.png'), Buffer.from(png.split(',')[1], 'base64'));
    logs.length = 0;
    await tapOn('button.btn', 'Send it as a challenge'); await sleep(600);
    console.log('sent:', logs.find((l) => l.includes('[share]')) ?? 'nothing logged');
    // a friend opens the link
    const share = encodeURIComponent(JSON.stringify({ by: `pc${t}`.slice(0, 20), d: '2026-11-16', s: 2, f: null }));
    await size(390, 512, 2);
    await go(`/splash.html?date=2026-11-16&fresh&as=fr${t}&share=${share}`, 900);
    console.log('friend, feed card:', await ev(`document.querySelector('.post__desc')?.textContent`));
    await shot('232-challenge-feed');
    await size(390, 760);
    await solve(`/game.html?date=2026-11-16&fresh&as=fs${t}&share=${share}`);
    console.log('friend, result:', await ev(`document.querySelector('.challenge-card')?.innerText.replace(/\\n+/g, ' | ') ?? 'NONE'`));
  },
  /** Badges: a first solve at par earns two; they show on the result card. */
  async badges() {
    await size(390, 760);
    await go(`/game.html?date=2026-11-16&fresh&as=bd${Date.now().toString(36)}`, 300); await ev(`localStorage.clear()`);
    await go(`/game.html?date=2026-11-16&fresh&as=bd${Date.now().toString(36)}`, 800);
    await until((s) => s.phase === 'cut' && ready(s));
    await snip('g2_0', 'g3_1'); await until((s) => s.saved.includes('1') && ready(s)); await sleep(700);
    await snip('g3_1', 'g4_0'); await until((s) => s.phase === 'locked' && ready(s));
    await tapOn('button.btn', 'Done'); await until((s) => s.phase === 'result' && s.title.length > 0); await sleep(1200);
    console.log('badges:', await ev(`document.querySelector('.badges')?.innerText.replace(/\\n+/g, ' | ') ?? 'NONE'`));
    await ev(`document.querySelector('.badges')?.scrollIntoView({ block: 'center' })`); await sleep(300);
    await shot('240-badges');
  },
  /** The Help callouts: once for a newcomer, and when a sheet keeps coming up short. */
  async coach() {
    for (const [place, w, h, path] of [['full', 390, 760, '/game.html?date=2026-11-17&fresh&coach'], ['feed', 288, 512, '/splash.html?date=2026-11-17&fresh&coach'], ['feed-wide', 700, 512, '/splash.html?date=2026-11-17&fresh&coach'], ['feed-wide-play', 640, 512, '/splash.html?date=2026-11-23&fresh&coach']]) {
      await size(w, h, 2);
      await go(path, 900);
      await sleep(2200);
      const text = await ev(`document.querySelector('.coach')?.innerText.replace(/\\n+/g, ' | ') ?? 'NONE'`);
      console.log(`${place} newcomer callout: ${text}`);
      if (text === 'NONE') throw new Error(`${place}: no callout for a newcomer`);
      const over = await ev(`(() => { const r = document.querySelector('.coach').getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight; })()`);
      if (over) throw new Error(`${place}: callout off the screen`);
      const hidden = await ev(`(() => { const c = document.querySelector('.coach').getBoundingClientRect(); return [...document.querySelectorAll('button, a')].filter((b) => b.offsetParent && !b.closest('.coach') && !b.closest('[data-help]')).filter((b) => { const o = b.getBoundingClientRect(); return !(o.right <= c.left || o.left >= c.right || o.bottom <= c.top || o.top >= c.bottom); }).map((b) => b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 4); })()`);
      console.log(`${place} callout covers: ${hidden.length ? JSON.stringify(hidden) : 'nothing'}`);
      if (hidden.length) throw new Error(`${place}: callout hides ${JSON.stringify(hidden)}`);
      await shot(`140-${place}-newcomer`);
      console.log(`${place} sizes:`, await ev(`(() => { const hb = [...document.querySelectorAll('[data-help]')].find((e) => e.offsetParent); const f = { height: hb?.querySelector('.helpbtn__face')?.offsetHeight }; const b = hb?.getBoundingClientRect(); const t = [...document.querySelectorAll('.tag--sheet')].find((e) => e.offsetParent)?.getBoundingClientRect(); return JSON.stringify({ helpLabel: f && Math.round(f.height), sheetTag: t && Math.round(t.height), tapArea: b && [Math.round(b.width), Math.round(b.height)] }); })()`));
      await tapOn('.coach__close'); await sleep(300);
      await go(path, 900); await sleep(2200);
      console.log(`${place} second visit callout: ${await ev(`document.querySelector('.coach') ? 'SHOWN AGAIN' : 'none'`)}`);
      await ev(`localStorage.clear()`);
    }
    // coming up short twice on Monday
    await size(390, 760, 2);
    await go('/game.html?date=2026-11-23&fresh', 900);    // week two's Monday: fixed fold, not guided
    await until((s) => s.phase === 'cut' && ready(s));
    { const [a, b] = await pulsing(); await snip(a, b); } await until((s) => s.saved[0] === '1' && ready(s));
    await tapOn('button.btn', 'Unfold'); await until((s) => s.phase === 'check' && ready(s));
    await tapOn('button.btn', 'Keep cutting'); await until((s) => s.phase === 'cut' && ready(s));
    await tapOn('button.btn', 'Unfold'); await until((s) => s.phase === 'check' && ready(s)); await sleep(500);
    console.log('short twice:', await ev(`document.querySelector('.coach')?.innerText.replace(/\\n+/g, ' | ') ?? 'NONE'`));
    await shot('141-stuck-check');
    // forty seconds with nothing done on a choose-a-fold day, in the feed
    await size(390, 512, 2);
    await go('/splash.html?date=2026-11-17&fresh', 900);
    console.log('waiting 41 s untouched…'); await sleep(41_500);
    console.log('untouched:', await ev(`document.querySelector('.coach')?.innerText.replace(/\\n+/g, ' | ') ?? 'NONE'`));
    await shot('142-stuck-idle');
    await tapOn('.coach .coach__go, .coach button.btn'); await sleep(400);
    console.log('callout button opened:', await ev(`document.querySelector('.hintcard')?.innerText.replace(/\\n+/g, ' | ') ?? 'nothing'`));
  },
  /** Back in the feed after cutting in the game: the post must draw every snip it counts. */
  async back() {
    await size(700, 512, 2);
    await go('/splash.html?date=2026-11-30&fresh');
    const [h0, h1] = await pulsing();
    await snip(h0, h1);
    await until((s) => s.saved.includes('1') && !s.posed && ready(s));
    await size(390, 760);
    await go('/game.html?date=2026-11-30', 1200);
    await until((s) => s.phase === 'cut' && ready(s));
    await snip('g5_2', 'g6_3');
    await until((s) => s.saved[0] === '2' && ready(s)); await sleep(1500);
    await size(700, 512, 2);
    await go('/splash.html?date=2026-11-30', 1200);
    await say('feed, two snips'); await shot('40-feed-two-snips');
    const drawn = await ev(`(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('snip:game')); return JSON.parse(localStorage[k]).game.sheets[0].snips.length; })()`);
    console.log('saved snips', drawn);
  },
  /** A round-sheet day (two fold tiles) and a ghosts-off Saturday. */
  async round() {
    await size(390, 512);
    await go('/splash.html?date=2026-11-20&fresh');
    await say('feed, round'); await shot('30-feed-round');
    await size(390, 760);
    await go('/game.html?date=2026-11-20&fresh', 1400);
    await until((s) => s.phase === 'pick' && ready(s));
    await shot('31-picker-round');
    await tapOn('button.fold', 'Twelfth');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('twelfth'); await shot('32-twelfth');
    await tapOn('button.btn', 'Unfold');
    await until((s) => s.phase === 'check' && ready(s));
    await sleep(400); await shot('33-round-check');
    await go('/game.html?date=2026-11-21&fresh', 1400);
    await until((s) => s.phase === 'pick' && ready(s));
    await shot('34-picker-saturday');
    await tapOn('button.fold', 'Eighth');
    await until((s) => s.phase === 'cut' && ready(s));
    await say('saturday, no ghosts'); await shot('35-saturday-eighth');
  },
  /** A short phone (and Reddit's own header takes room too): nothing may fall off the bottom. */
  async short() {
    for (const [w, h] of [[360, 600], [320, 568], [412, 700]]) {
      await size(w, h);
      await go('/game.html?date=2026-11-16&fresh', 400);
      await until((s) => s.phase === 'cut' && ready(s));
      await shot(`short-${w}x${h}-cut`);
      await snip('g2_0', 'g3_1');
      await until((s) => s.saved[0] === '1' && ready(s));
      await tapOn('button.btn', 'Unfold');
      await until((s) => s.phase === 'check' && ready(s));
      await sleep(400);
      await shot(`short-${w}x${h}-check`);
      const fit = await ev(`(() => { const b = [...document.querySelectorAll('button.btn')].filter((x) => x.offsetParent).map((x) => Math.round(x.getBoundingClientRect().bottom)); const t = [...document.querySelectorAll('.tick')].length; const st = document.querySelector('.stage').getBoundingClientRect(); return { viewport: innerHeight, lowestButton: Math.max(...b), scrolls: document.documentElement.scrollHeight > innerHeight + 1, stage: Math.round(st.width) + 'x' + Math.round(st.height) }; })()`);
      console.log(`${w}x${h}`, JSON.stringify(fit));
    }
  },
  /** The feed post at the widths Reddit can give it. */
  async widths() {
    for (const w of [288, 320, 360, 412, 520, 720, 880]) {
      await size(w, 512, 2);
      await go('/splash.html?date=2026-11-16&fresh');
      await shot(`w-mon-${w}`);
      await go('/splash.html?date=2026-11-19&fresh');
      await shot(`w-thu-${w}`);
    }
  },
};

try {
  if (!scenarios[scenario]) throw new Error(`unknown scenario ${scenario}: ${Object.keys(scenarios).join(', ')}`);
  await scenarios[scenario]();
} catch (err) {
  console.error('FAILED:', err.message);
  await shot('failed').catch(() => {});
  process.exitCode = 1;
} finally {
  if (logs.length) console.log('--- page console ---\n' + logs.slice(-30).join('\n'));
  ws.close();
  chrome.kill();
}
